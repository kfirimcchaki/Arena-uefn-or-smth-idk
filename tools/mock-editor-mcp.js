#!/usr/bin/env node
// mock-editor-mcp.js — protocol-accurate test double for a live UE 5.9 editor.
//
// Speaks the SAME protocols as the real Unreal Editor 5.9 (verified against the engine source):
//   1. Unreal MCP  — streamable HTTP JSON-RPC at /mcp (initialize/session/tools/list/tools/call)
//   2. Python remote execution — UDP "ue_py" (magic) discovery + TCP command channel
//
// It is NOT the real editor: tool calls are simulated (fake level state, fake logs) so the
// whole bridge can be exercised in CI or before you attach a machine that has UE 5.9.
// For the real thing: run the actual editor (Scripts/forge.sh mcp) and point the runner at it.
import http from 'node:http';
import dgram from 'node:dgram';
import net from 'node:net';
import zlib from 'node:zlib';
import { randomUUID } from 'node:crypto';

function arg(name, def) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : def;
}
const MCP_PORT = Number(arg('port', '8000'));
const RE_PORT = Number(arg('remote-exec-port', '6766'));
const RE_GROUP = arg('remote-exec-group', '239.0.0.1');
const NODE_ID = `mock-ue59-editor-${randomUUID().slice(0, 8)}`;

// ---------- tiny PNG writer (for the fake viewport screenshot) ----------
const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();
const crc32 = (buf) => {
  let c = -1;
  for (let i = 0; i < buf.length; i++) c = (c >>> 8) ^ CRC_TABLE[(c ^ buf[i]) & 0xff];
  return (c ^ -1) >>> 0;
};
function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
function fakeViewportPng() {
  const W = 480, H = 270;
  const raw = Buffer.alloc((W * 3 + 1) * H);
  for (let y = 0; y < H; y++) {
    const row = y * (W * 3 + 1);
    raw[row] = 0; // filter none
    for (let x = 0; x < W; x++) {
      const o = row + 1 + x * 3;
      const grid = (x % 48 < 2 || y % 48 < 2) ? 40 : 0;
      const cx = x - W / 2, cy = y - H / 2;
      const dart = Math.abs(cx) + Math.abs(cy * 1.6) < 60; // diamond "projectile"
      raw[o] = dart ? 230 : 18 + grid + Math.floor((x / W) * 30);
      raw[o + 1] = dart ? 90 : 28 + grid + Math.floor((y / H) * 24);
      raw[o + 2] = dart ? 70 : 46 + grid;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

// ---------- fake level state ----------
const level = {
  actors: [
    { label: 'ForgeFloor', class: 'StaticMeshActor', location: [0, 0, 0] },
    { label: 'ForgeKeyLight', class: 'PointLight', location: [0, 0, 320] },
    { label: 'ForgePlayerStart', class: 'PlayerStart', location: [-420, 0, 120] },
  ],
  pythonLog: [],
};

// ---------- MCP tool catalog (mirrors real 5.9 toolset names) ----------
const TOOLS = [
  { name: 'EditorToolset.spawn_actor', description: 'Spawn an actor in the editor level.', inputSchema: { type: 'object', properties: { class: { type: 'string' }, label: { type: 'string' }, location: { type: 'array', items: { type: 'number' } } }, required: ['class'] } },
  { name: 'EditorToolset.list_actors', description: 'List actors in the current level.', inputSchema: { type: 'object', properties: {} } },
  { name: 'SceneCaptureToolset.viewport_screenshot', description: 'Capture the editor viewport as an image.', inputSchema: { type: 'object', properties: { width: { type: 'number' }, height: { type: 'number' } } } },
  { name: 'PythonScriptPlugin.execute_python', description: 'Execute Python inside the editor (unreal module available).', inputSchema: { type: 'object', properties: { code: { type: 'string' } }, required: ['code'] } },
  { name: 'NiagaraToolsets.create_system', description: 'Create a Niagara system.', inputSchema: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] } },
  { name: 'GeometryToolset.create_mesh', description: 'Create a static mesh asset.', inputSchema: { type: 'object', properties: { name: { type: 'string' }, shape: { type: 'string' } }, required: ['name'] } },
  { name: 'PhysicsToolsets.set_simulate_physics', description: 'Toggle physics simulation on an actor.', inputSchema: { type: 'object', properties: { actor: { type: 'string' }, enabled: { type: 'boolean' } } } },
  { name: 'BlueprintToolsets.create_blueprint', description: 'Create a Blueprint asset.', inputSchema: { type: 'object', properties: { name: { type: 'string' }, parentClass: { type: 'string' } }, required: ['name'] } },
  { name: 'SequencerAnimMixerToolset.create_sequence', description: 'Create a Level Sequence.', inputSchema: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] } },
  { name: 'ShellToolset.run_command', description: 'Run a console command in the editor.', inputSchema: { type: 'object', properties: { command: { type: 'string' } }, required: ['command'] } },
  { name: 'AutomationTestToolset.run_tests', description: 'Run automation tests.', inputSchema: { type: 'object', properties: { filter: { type: 'string' } } } },
  { name: 'PerfToolset.capture_stat', description: 'Capture a performance stat.', inputSchema: { type: 'object', properties: { stat: { type: 'string' } } } },
];

function textResult(text, isError = false) {
  return { content: [{ type: 'text', text }], isError };
}

function callTool(name, args = {}) {
  if (name === 'EditorToolset.spawn_actor') {
    const label = args.label || `${args.class}_${level.actors.length}`;
    level.actors.push({ label, class: args.class || 'Actor', location: args.location || [0, 0, 0] });
    return textResult(`spawned ${args.class} "${label}" at ${JSON.stringify(args.location || [0, 0, 0])}`);
  }
  if (name === 'EditorToolset.list_actors') {
    return textResult(JSON.stringify(level.actors, null, 2));
  }
  if (name === 'SceneCaptureToolset.viewport_screenshot') {
    return {
      content: [{
        type: 'image',
        data: fakeViewportPng().toString('base64'),
        mimeType: 'image/png',
      }],
    };
  }
  if (name === 'PythonScriptPlugin.execute_python') {
    const code = String(args.code || '');
    level.pythonLog.push(code);
    // Simulated editor-python output; the REAL editor runs this against the unreal module.
    const prints = [...code.matchAll(/print\((['"])(.*?)\1\)/g)].map((m) => `LogPython: ${m[2]}`);
    return textResult([...prints, `LogPython: [mock-editor] executed ${code.split('\n').length} line(s), ${level.actors.length} actor(s) in level`].join('\n'));
  }
  if (name === 'NiagaraToolsets.create_system') {
    return textResult(`created Niagara system /Game/Forge/Niagara/${args.name}.${args.name}`);
  }
  if (name === 'GeometryToolset.create_mesh') {
    return textResult(`created static mesh /Game/Forge/Meshes/${args.name}.${args.name} (${args.shape || 'projectile'})`);
  }
  if (name === 'ShellToolset.run_command') {
    return textResult(`LogConsole: ${args.command} -> ok`);
  }
  return textResult(`tool "${name}" executed with ${JSON.stringify(args)}`);
}

// ---------- MCP server (streamable HTTP, /mcp) ----------
const sessions = new Map(); // sessionId -> {protocolVersion, clientInfo, initialized}

function rpcResult(id, result) {
  return JSON.stringify({ jsonrpc: '2.0', id, result });
}
function rpcError(id, code, message) {
  return JSON.stringify({ jsonrpc: '2.0', id, error: { code, message } });
}

const mcpServer = http.createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  if (url.pathname !== '/mcp') {
    res.writeHead(404).end();
    return;
  }
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Accept, Mcp-Session-Id, Mcp-Protocol-Version, Origin',
      'Access-Control-Expose-Headers': 'Mcp-Session-Id',
    });
    return res.end();
  }

  const send = (code, body, headers = {}) => {
    res.writeHead(code, {
      'Content-Type': 'application/json',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Expose-Headers': 'Mcp-Session-Id',
      ...headers,
    });
    res.end(body);
  };

  if (req.method === 'DELETE') {
    const sid = req.headers['mcp-session-id'];
    if (sid) sessions.delete(String(sid));
    return send(200, JSON.stringify({ ok: true }));
  }

  if (req.method !== 'POST') {
    return send(405, JSON.stringify({ error: 'POST only' }));
  }

  let data = '';
  req.on('data', (c) => { data += c; });
  req.on('end', () => {
    let msg;
    try { msg = JSON.parse(data); } catch { return send(400, rpcError(null, -32700, 'parse error')); }

    const handle = (m) => {
      const { id, method, params } = m;
      const notification = id === undefined || id === null;
      const sidHeader = req.headers['mcp-session-id'];

      if (method === 'initialize') {
        const sessionId = randomUUID();
        sessions.set(sessionId, {
          protocolVersion: (params && params.protocolVersion) || '2025-11-25',
          clientInfo: (params && params.clientInfo) || {},
          initialized: false,
        });
        return {
          body: rpcResult(id, {
            protocolVersion: '2025-11-25',
            capabilities: { tools: {}, resources: {} },
            serverInfo: { name: 'MockUE59Editor', version: '5.9.0-mock' },
          }),
          headers: { 'Mcp-Session-Id': sessionId },
        };
      }

      const session = sessions.get(String(sidHeader));
      if (!notification && method !== 'ping' && !session) {
        return { body: rpcError(id, -32000, 'Missing required Mcp-Session-Id header'), headers: {} };
      }

      if (method === 'notifications/initialized') {
        if (session) session.initialized = true;
        return { body: '', headers: {} };
      }
      if (method === 'ping') return { body: rpcResult(id, {}), headers: {} };
      if (method === 'tools/list') {
        return { body: rpcResult(id, { tools: TOOLS }), headers: {} };
      }
      if (method === 'tools/call') {
        const name = params && params.name;
        const tool = TOOLS.find((t) => t.name === name);
        if (!tool) return { body: rpcResult(id, { content: [{ type: 'text', text: `unknown tool ${name}` }], isError: true }), headers: {} };
        let result;
        try {
          result = callTool(name, (params && params.arguments) || {});
        } catch (err) {
          result = textResult(String(err), true);
        }
        return { body: rpcResult(id, result), headers: {} };
      }
      if (method === 'resources/list') return { body: rpcResult(id, { resources: [] }), headers: {} };
      if (notification) return { body: '', headers: {} };
      return { body: rpcError(id, -32601, `method not found: ${method}`), headers: {} };
    };

    const out = handle(msg);
    send(200, out.body, out.headers);
  });
});

mcpServer.listen(MCP_PORT, '0.0.0.0', () => {
  console.log(`[mock-editor] Unreal MCP (protocol-accurate) → http://0.0.0.0:${MCP_PORT}/mcp`);
});

// ---------- Python remote execution editor side ("ue_py" protocol) ----------
const reSocket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
reSocket.on('error', (err) => console.log('[mock-editor] remote-exec udp error:', err.message));
reSocket.on('message', (raw, rinfo) => {
  let msg;
  try { msg = JSON.parse(raw.toString('utf8')); } catch { return; }
  if (!msg || msg.magic !== 'ue_py' || msg.version !== 1) return;
  if (msg.type === 'ping' && msg.source !== NODE_ID) {
    const reply = Buffer.from(JSON.stringify({
      magic: 'ue_py', version: 1, type: 'ping', source: NODE_ID, dest: msg.source,
      data: { user: 'mock', pid: process.pid, exe: 'MockUE59Editor', project: 'MockProject' },
    }));
    reSocket.send(reply, rinfo.port, rinfo.address);
  }
  if (msg.type === 'open_connection' && (!msg.dest || msg.dest === NODE_ID)) {
    const { command_ip, command_port } = msg.data || {};
    if (!command_ip || !command_port) return;
    const sock = net.connect(command_port, command_ip, () => {
      console.log(`[mock-editor] remote-exec command channel open → ${command_ip}:${command_port}`);
    });
    sock.on('error', (err) => console.log('[mock-editor] remote-exec tcp error:', err.message));
    sock.on('data', (buf) => {
      let m;
      try { m = JSON.parse(buf.toString('utf8')); } catch { return; }
      if (!m || m.magic !== 'ue_py') return;
      if (m.type === 'command') {
        const code = (m.data && m.data.command) || '';
        const prints = [...code.matchAll(/print\((['"])(.*?)\1\)/g)].map((x) => ({ type: 'Info', output: `LogPython: ${x[2]}` }));
        const result = Buffer.from(JSON.stringify({
          magic: 'ue_py', version: 1, type: 'command_result', source: NODE_ID, dest: m.source,
          data: {
            success: true,
            command: code,
            result: `[mock-editor] executed ${code.split('\n').length} line(s)`,
            output: [...prints, { type: 'Info', output: `LogPython: [mock-editor] unreal module OK, ${level.actors.length} actor(s) in level` }],
          },
        }));
        sock.write(result);
        console.log(`[mock-editor] remote-exec ran ${code.split('\n').length} line(s)`);
      }
      if (m.type === 'close_connection') sock.end();
    });
    sock.on('close', () => console.log('[mock-editor] remote-exec channel closed'));
  }
});
reSocket.bind(RE_PORT, '0.0.0.0', () => {
  try {
    reSocket.addMembership(RE_GROUP);
    reSocket.setMulticastLoopback(true);
  } catch (e) {
    console.log('[mock-editor] multicast join failed (unicast still works):', e.message);
  }
  console.log(`[mock-editor] Python remote execution ("ue_py") → udp 0.0.0.0:${RE_PORT} group ${RE_GROUP}`);
  console.log(`[mock-editor] node id: ${NODE_ID}`);
});
