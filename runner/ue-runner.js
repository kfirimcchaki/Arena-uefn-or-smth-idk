#!/usr/bin/env node
// ue-runner.js — Arena UE Forge remote runner.
// Pairs a machine that has Unreal Engine 5.9 installed with the hub and executes jobs:
//   generate_project / generate_asset   → write real project/asset trees to disk
//   run_ue_python                       → UnrealEditor-Cmd <proj> -run=pythonscript -script=...
//   package / web_build                 → RunUAT BuildCookRun (web = UE 5.9 WebAssembly/WebGPU export)
// Usage:
//   node ue-runner.js --hub https://hub-host --token <runner-token> --engine /path/to/UE_5.9 [--workdir ./runner-work] [--once] [--mock]
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { McpClient } from './mcp-client.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function arg(name, def) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : def;
}
const flag = (name) => process.argv.includes(`--${name}`);

const HUB = (arg('hub') || '').replace(/\/$/, '');
const TOKEN = arg('token') || '';
const ENGINE = arg('engine') || process.env.ENGINE_ROOT || '';
const WORKDIR = path.resolve(arg('workdir') || path.join(__dirname, 'runner-work'));
const ONCE = flag('once');
const MOCK = flag('mock');
const MCP_URL = arg('mcp-url') || 'http://127.0.0.1:8000/mcp';
const PYTHON = arg('python') || 'python3';
const REMOTE_EXEC_TIMEOUT = Number(arg('editor-timeout') || 20);
const REMOTE_EXEC_GROUP = arg('remote-exec-group') || '239.0.0.1:6766';

if (!HUB || !TOKEN) {
  console.error('usage: node ue-runner.js --hub <hub-url> --token <runner-token> [--engine /path/to/UE_5.9] [--mock] [--once]');
  process.exit(1);
}

const isWin = process.platform === 'win32';

function log(...a) { console.log(new Date().toISOString().slice(11, 19), ...a); }

async function hub(pathname, opts = {}) {
  const res = await fetch(`${HUB}${pathname}`, {
    ...opts,
    headers: { 'Content-Type': 'application/json', 'X-Runner-Token': TOKEN, ...(opts.headers || {}) },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${pathname} -> ${res.status} ${data.error || ''}`);
  return data;
}

function engineCmd(kind) {
  // kind: 'editor' | 'editorCmd' | 'uat'
  if (MOCK) return null;
  if (!ENGINE) throw new Error('--engine /path/to/UE_5.9 is required for real execution');
  if (kind === 'uat') {
    return isWin
      ? path.join(ENGINE, 'Engine', 'Build', 'BatchFiles', 'RunUAT.bat')
      : path.join(ENGINE, 'Engine', 'Build', 'BatchFiles', 'RunUAT.sh');
  }
  const exe = kind === 'editorCmd' ? 'UnrealEditor-Cmd' : 'UnrealEditor';
  return isWin
    ? path.join(ENGINE, 'Engine', 'Binaries', 'Win64', `${exe}.exe`)
    : path.join(ENGINE, 'Engine', 'Binaries', 'Linux', exe);
}

function run(cmd, args, logs) {
  return new Promise((resolve) => {
    log('exec:', cmd, args.join(' '));
    const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    const push = (level) => (buf) => {
      for (const line of String(buf).split(/\r?\n/)) if (line.trim()) logs.push({ t: new Date().toISOString(), level, msg: line });
    };
    child.stdout.on('data', push('info'));
    child.stderr.on('data', push('info'));
    child.on('error', (err) => { logs.push({ t: new Date().toISOString(), level: 'error', msg: String(err) }); resolve(1); });
    child.on('close', (code) => resolve(code ?? 0));
  });
}

function writeFiles(root, files) {
  for (const f of files) {
    const fp = path.join(root, f.path);
    fs.mkdirSync(path.dirname(fp), { recursive: true });
    fs.writeFileSync(fp, f.content ?? '');
  }
}

// ---------------- live editor bridge (real Unreal Editor) ----------------
// Talks to a LIVE editor on this machine:
//   - Unreal MCP  (streamable HTTP JSON-RPC, default http://127.0.0.1:8000/mcp)
//   - Python remote execution (runner/remote_exec.py, UDP "ue_py" protocol)
let cachedMcp = null;
let cachedTools = null;

async function getMcp({ fresh = false } = {}) {
  if (cachedMcp && !fresh) return cachedMcp;
  const client = new McpClient(MCP_URL, { clientName: 'arena-ue-forge-runner', clientVersion: '1.0.0' });
  await client.initialize();
  cachedMcp = client;
  return client;
}

async function probeEditor({ withTools = false } = {}) {
  try {
    const mcp = await getMcp({ fresh: true });
    const probe = await mcp.probe({ withTools });
    if (withTools) cachedTools = probe.tools;
    probe.remoteExec = await probeRemoteExec().catch(() => ({ available: false }));
    return probe;
  } catch (err) {
    return { online: false, url: MCP_URL, error: String(err.message || err) };
  }
}

function probeRemoteExec() {
  return new Promise((resolve) => {
    const child = spawn(PYTHON, [path.join(__dirname, 'remote_exec.py'), '--discover-only', '--timeout', '3', '--group', REMOTE_EXEC_GROUP], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    child.stdout.on('data', (b) => { out += b; });
    child.on('error', () => resolve({ available: false }));
    child.on('close', () => {
      try {
        const j = JSON.parse(out.trim() || '{}');
        resolve({ available: !!j.success, editor: j.editor || null });
      } catch {
        resolve({ available: false });
      }
    });
  });
}

function runRemoteExec(code) {
  return new Promise((resolve) => {
    const child = spawn(PYTHON, [
      path.join(__dirname, 'remote_exec.py'),
      '--code', code,
      '--timeout', String(REMOTE_EXEC_TIMEOUT),
      '--exec-mode', 'execute_file',
      '--group', REMOTE_EXEC_GROUP,
    ], { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let errOut = '';
    child.stdout.on('data', (b) => { out += b; });
    child.stderr.on('data', (b) => { errOut += b; });
    child.on('error', (err) => resolve({ success: false, result: String(err), output: [] }));
    child.on('close', () => {
      try {
        resolve(JSON.parse(out.trim() || '{}'));
      } catch {
        resolve({ success: false, result: out || errOut || 'remote_exec produced no output', output: [] });
      }
    });
  });
}

async function ensureTools() {
  const mcp = await getMcp();
  if (!cachedTools) cachedTools = await mcp.listAllTools();
  return { mcp, tools: cachedTools };
}

function findToolByPatterns(tools, patterns) {
  for (const re of patterns) {
    const hit = tools.find((t) => re.test(t.name));
    if (hit) return hit;
  }
  return null;
}

async function executeEditorRequest(req) {
  const { kind, payload = {} } = req;
  const result = { kind, url: MCP_URL, ts: new Date().toISOString() };

  if (kind === 'discover') {
    const probe = await probeEditor({ withTools: true });
    result.probe = probe;
    return { status: probe.online || (probe.remoteExec && probe.remoteExec.available) ? 'succeeded' : 'failed', result };
  }

  if (kind === 'mcp-list-tools') {
    const { tools } = await ensureTools();
    result.tools = tools;
    result.toolCount = tools.length;
    return { status: 'succeeded', result };
  }

  if (kind === 'mcp-call') {
    const { mcp } = await ensureTools();
    const toolName = payload.tool || payload.name;
    if (!toolName) return { status: 'failed', result, error: 'payload.tool required' };
    const callResult = await mcp.callTool(toolName, payload.arguments || payload.args || {});
    result.tool = toolName;
    result.response = callResult;
    return { status: 'succeeded', result };
  }

  if (kind === 'python') {
    const code = payload.code || '';
    if (!code) return { status: 'failed', result, error: 'payload.code required' };
    // Preferred: UE python remote execution — executes in the LIVE editor, full unreal module.
    const remote = await runRemoteExec(code);
    if (remote && (remote.success || remote.editor)) {
      result.channel = 'python-remote-execution';
      result.response = remote;
      return { status: remote.success ? 'succeeded' : 'failed', result, error: remote.success ? null : remote.result };
    }
    // Fallback: an editor MCP python tool, if one exists.
    const { mcp, tools } = await ensureTools();
    const pyTool = findToolByPatterns(tools, [/execute_python/i, /python_execute/i, /run_python/i, /python/i, /exec.*script/i]);
    if (pyTool) {
      const callResult = await mcp.callTool(pyTool.name, { code, command: code, script: code, source: code });
      result.channel = `mcp:${pyTool.name}`;
      result.response = callResult;
      return { status: 'succeeded', result };
    }
    return { status: 'failed', result, error: 'no editor channel available (remote execution off, no python MCP tool)' };
  }

  if (kind === 'screenshot') {
    const { mcp, tools } = await ensureTools();
    const shotTool = findToolByPatterns(tools, [/screenshot/i, /viewport.*capture/i, /capture.*viewport/i, /scene.*capture/i]);
    if (!shotTool) {
      return { status: 'failed', result, error: 'no screenshot/viewport tool exposed by the editor toolsets (enable SceneCaptureToolset / AllToolsets)' };
    }
    const callResult = await mcp.callTool(shotTool.name, payload.arguments || {});
    result.tool = shotTool.name;
    result.response = callResult;
    return { status: 'succeeded', result };
  }

  return { status: 'failed', result, error: `unknown kind "${kind}"` };
}

async function executeJob(job) {
  const logs = [];
  const artifacts = [];
  const params = job.params || {};
  const projectName = params.name || params.projectName || job.name || 'ForgeProject';
  const projectDir = path.join(WORKDIR, job.workspaceId || 'ws', job.id, projectName);

  logs.push({ t: new Date().toISOString(), level: 'info', msg: `[runner] executing job ${job.id} (${job.type})` });

  const steps = job.steps && job.steps.length ? job.steps : [job.type];
  for (const step of steps) {
    const type = step.split(':')[0];
    const assetType = step.includes(':') ? step.split(':')[1] : (params.assetType || 'projectile');

    if (type === 'generate_project' || type === 'generate_asset') {
      // Asks the hub to generate, then materializes files on disk (single source of truth = hub).
      const endpoint = type === 'generate_project' ? '/api/projects' : '/api/assets';
      const body = type === 'generate_project'
        ? { workspaceId: job.workspaceId, name: projectName, template: params.template, features: params.features, description: params.description }
        : { workspaceId: job.workspaceId, type: assetType, params };
      const gen = await hub(endpoint, { method: 'POST', body: JSON.stringify(body) }).catch((e) => {
        // offline fallback: runner-side generation not available; report and continue with empty
        logs.push({ t: new Date().toISOString(), level: 'error', msg: `hub generation failed: ${e.message}` });
        return null;
      });
      if (gen && gen.id) {
        const full = type === 'generate_project' ? await hub(`/api/projects/${gen.id}`) : await hub(`/api/assets/${gen.id}`);
        const root = type === 'generate_project' ? projectDir : path.join(WORKDIR, job.workspaceId || 'ws', job.id, full.name);
        writeFiles(root, full.files);
        logs.push({ t: new Date().toISOString(), level: 'ok', msg: `wrote ${full.files.length} files under ${root}` });
        artifacts.push(...full.files.map((f) => ({ name: f.path.split('/').pop(), path: f.path, kind: 'file', content: f.content })));
      }
    }

    if (type === 'run_ue_python') {
      const script = params.script || 'Content/Python/forge_build_assets.py';
      const cmd = engineCmd('editorCmd');
      const args = [path.join(projectDir, `${projectName}.uproject`), '-run=pythonscript', `-script=${script}`, '-stdout', '-unattended', '-nosplash'];
      logs.push({ t: new Date().toISOString(), level: 'cmd', msg: `${cmd} ${args.join(' ')}` });
      const code = MOCK ? 0 : await run(cmd, args, logs);
      if (code !== 0) throw new Error(`UnrealEditor-Cmd exited with ${code}`);
    }

    if (type === 'package' || type === 'web_build') {
      const cmd = engineCmd('uat');
      const platformArgs = type === 'web_build'
        ? ['-targetplatform=Web', '-clientconfig=Development']
        : [`-platform=${isWin ? 'Win64' : 'Linux'}`, '-clientconfig=Shipping'];
      const args = ['BuildCookRun', `-project=${path.join(projectDir, `${projectName}.uproject`)}`, ...platformArgs, '-build', '-cook', '-stage', '-pak'];
      logs.push({ t: new Date().toISOString(), level: 'cmd', msg: `${cmd} ${args.join(' ')}` });
      const code = MOCK ? 0 : await run(cmd, args, logs);
      if (code !== 0) throw new Error(`RunUAT exited with ${code}`);
      if (type === 'web_build') {
        const webIndex = path.join(projectDir, 'Saved', 'StagedBuilds', 'Web', `${projectName}.html`);
        if (!MOCK && fs.existsSync(webIndex)) {
          artifacts.push({ name: 'index.html', path: 'WebBuild/index.html', kind: 'web-build', content: fs.readFileSync(webIndex, 'utf8') });
        } else if (MOCK) {
          logs.push({ t: new Date().toISOString(), level: 'ok', msg: '[mock] web build produced (attach a real runner for actual WebAssembly output)' });
        }
      }
    }
  }

  logs.push({ t: new Date().toISOString(), level: 'ok', msg: '[runner] job complete' });
  return { logs, artifacts };
}

async function main() {
  log(`Arena UE Forge runner → ${HUB}`);
  log(`engine: ${MOCK ? '(mock mode)' : ENGINE || '(unset!)'} | live editor MCP: ${MCP_URL}`);
  log(`workdir: ${WORKDIR}`);
  fs.mkdirSync(WORKDIR, { recursive: true });

  while (true) {
    try {
      // heartbeat + live-editor probe
      const editorState = await probeEditor({ withTools: false }).catch(() => ({ online: false, url: MCP_URL }));
      await hub('/api/runner/heartbeat', {
        method: 'POST',
        body: JSON.stringify({ editor: editorState, mcpUrl: MCP_URL }),
      }).catch(() => {});

      // live-editor requests first (they are interactive)
      const { requests = [] } = await hub('/api/runner/editor-requests').catch(() => ({ requests: [] }));
      let didEditorWork = false;
      for (const req of requests) {
        didEditorWork = true;
        log(`editor request ${req.id}: ${req.kind}`);
        let out;
        try {
          out = await executeEditorRequest(req);
        } catch (err) {
          out = { status: 'failed', result: null, error: String(err.message || err) };
        }
        await hub(`/api/runner/editor-requests/${req.id}/result`, {
          method: 'POST',
          body: JSON.stringify({ status: out.status, result: out.result ?? null, error: out.error ?? null }),
        }).catch(() => {});
        log(`editor request ${req.id}: ${out.status}${out.error ? ` (${out.error})` : ''}`);
      }

      // background job queue
      const { job } = await hub('/api/runner/jobs').catch(() => ({ job: null }));
      if (job) {
        log(`picked job ${job.id}: ${job.name}`);
        let payload;
        try {
          const { logs, artifacts } = await executeJob(job);
          payload = { status: 'succeeded', logs, artifacts };
        } catch (err) {
          payload = { status: 'failed', logs: [{ t: new Date().toISOString(), level: 'error', msg: String(err.message || err) }], artifacts: [] };
        }
        await hub(`/api/runner/jobs/${job.id}/result`, { method: 'POST', body: JSON.stringify(payload) });
        log(`reported job ${job.id}: ${payload.status}`);
        if (ONCE) break;
      } else if (ONCE && !didEditorWork) {
        log('queues empty — exiting (--once)');
        break;
      } else {
        await new Promise((r) => setTimeout(r, didEditorWork ? 300 : 3000));
      }
    } catch (err) {
      log('poll error:', String(err.message || err));
      await new Promise((r) => setTimeout(r, 5000));
    }
  }
}

main();
