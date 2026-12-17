// server.js — Arena UE Forge hub. Zero-dependency Node HTTP server.
// Serves the web UI, the agent REST API, the UE-runner protocol, and the Play slot
// for UE 5.9 WebAssembly/WebGPU builds. Run: node server.js
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  getDB, save, createWorkspace, findWorkspace, findWorkspaceByKey, findProject, addProject,
  findAsset, addAsset, findJob, updateJob, addJob, registerRunner, findRunnerByToken, findRunner, DATA_DIR,
} from './lib/store.js';
import { id, now, slugify, token as genToken } from './lib/id.js';
import { makeZip } from './lib/zip.js';
import { generateProject, TEMPLATES, FEATURES } from './lib/ueProject.js';
import { generateAsset, ASSET_TYPES, makeWebBuildPlaceholder } from './lib/ueAssets.js';
import { WORKFLOW_TEMPLATES, createJob, createJobsFromWorkflow, maybeMockRun, executeSteps } from './lib/workflows.js';
import {
  EDITOR_REQUEST_KINDS, createEditorRequest, findEditorRequest, updateEditorRequest,
  pendingForRunner, editorSessions, markRunnerEditor,
} from './lib/editorBridge.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, 'public');
const PORT = Number(process.env.PORT || 3000);

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.wasm': 'application/wasm',
  '.usda': 'text/plain; charset=utf-8', '.gltf': 'model/gltf+json', '.zip': 'application/zip',
  '.verse': 'text/plain; charset=utf-8', '.md': 'text/plain; charset=utf-8', '.data': 'application/octet-stream',
};

function json(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
  res.end(body);
}

function text(res, code, str, type = 'text/plain; charset=utf-8') {
  res.writeHead(code, { 'Content-Type': type });
  res.end(str);
}

function notFound(res) { json(res, 404, { error: 'not found' }); }

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (c) => { data += c; if (data.length > 64 * 1024 * 1024) req.destroy(); });
    req.on('end', () => {
      if (!data) return resolve({});
      try { resolve(JSON.parse(data)); } catch (e) { reject(e); }
    });
    req.on('error', reject);
  });
}

function serveFile(res, filePath, cache = true) {
  fs.readFile(filePath, (err, buf) => {
    if (err) return notFound(res);
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': cache ? 'public, max-age=60' : 'no-store',
    });
    res.end(buf);
  });
}

function sanitize(p) {
  const clean = path.normalize(p).replace(/^(\.\.[/\\])+/, '');
  return clean;
}

// workspace auth for mutating endpoints
function requireWorkspace(body, req) {
  const key = req.headers['x-workspace-key'] || body.apiKey || body.workspaceKey;
  const wsId = body.workspaceId;
  if (!wsId) return { error: 'workspaceId required' };
  const ws = findWorkspace(wsId);
  if (!ws) return { error: 'workspace not found' };
  if (key && key !== ws.apiKey) return { error: 'bad workspace API key' };
  return { ws };
}

const ENGINE_INFO = {
  product: 'Unreal Engine',
  version: '5.9.0',
  released: '2026-12-10',
  engineAssociation: '5.9',
  verifiedFromSource: 'Engine/Build/Build.version (MajorVersion 5, MinorVersion 9, PatchVersion 0, BranchName "UE5")',
  download: {
    launcher: 'Epic Games Launcher → Unreal Engine → 5.9.0',
    github: {
      repo: 'https://github.com/UnrealEngine/UnrealEngine',
      note: 'NEW public upstream (since the 2026-12-10 EULA). Old EpicGames/UnrealEngine repo remains under the previous EULA. Source distribution is now permitted with the EULA attached.',
      clone: 'git clone --depth 1 --branch release https://github.com/UnrealEngine/UnrealEngine.git',
      sparse: 'git clone --depth 1 --filter=blob:none --sparse https://github.com/UnrealEngine/UnrealEngine.git && cd UnrealEngine && git sparse-checkout set Engine/Build Engine/Config Engine/Plugins/Experimental/ModelContextProtocol Engine/Plugins/Experimental/Toolsets',
    },
    linux: 'Epic Developer Community Linux download page',
    developerPortal: 'https://dev.epicgames.com (subscribers)',
  },
  licensing: {
    freeRevenueThreshold: 10_000_000,
    royalty: '5% after $1M lifetime gross (3.5% Launch Everywhere with Epic)',
    sourceDistribution: 'Allowed publicly since 2026-12-10 EULA (include EULA, no extra restrictions, label modifications)',
  },
  mcp: {
    plugin: 'ModelContextProtocol ("Unreal MCP")',
    path: 'Engine/Plugins/Experimental/ModelContextProtocol/ModelContextProtocol.uplugin',
    transport: 'HTTP (FHttpServerModule) — streamable MCP (POST/GET/DELETE /mcp)',
    endpoint: 'http://localhost:<port>/mcp',
    defaultPort: 8000,
    defaultUrlPath: '/mcp',
    protocolVersions: ['2024-11-05', '2025-06-18', '2025-11-25', '2026-07-28'],
    defaultProtocolVersion: '2025-11-25',
    sessionHeader: 'Mcp-Session-Id',
    flags: ['-ModelContextProtocolStartServer', '-ModelContextProtocolPort=<n>'],
    originPolicy: 'localhost / 127.0.0.1 / [::1] + configured entries',
    methods: ['initialize', 'notifications/initialized', 'ping', 'tools/list', 'tools/call', 'resources/list', 'resources/read', 'tasks/get'],
    clientConfig: 'The engine can generate MCP client configs for agents (Python: ModelContextProtocolEngine module, "WriteAll")',
    toolsets: 'Engine/Plugins/Experimental/Toolsets — ~50 toolsets (Niagara, Geometry, Physics, Blueprint, Sequencer, PCG, Automation, Shell, Editor, SceneCapture, MetaSound, MovieRenderPipeline, …). AllToolsets enables them together; released with 5.9.',
  },
  pythonRemoteExecution: {
    plugin: 'PythonScriptPlugin',
    protocol: 'UDP multicast control (default group 239.0.0.1:6766) + TCP command channel (editor dials the client)',
    envelope: '{magic: "ue_py", version: 1, type, source, dest, data}',
    types: ['ping', 'open_connection', 'close_connection', 'command', 'command_result'],
    commandData: '{command, unattended, exec_mode: "execute_file"|"execute_statement"|"evaluate_statement"}',
    client: 'runner/remote_exec.py (Arena UE Forge) — executes code in the LIVE editor',
  },
  webExport: {
    status: 'Experimental (5.9)',
    tech: 'WebAssembly + WebGPU, mobile renderer',
    requires: 'Source build of UE 5.9 + C++ project (generated projects qualify)',
    browser: 'Chrome recommended',
  },
};

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const p = url.pathname;
  const method = req.method || 'GET';

  if (method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET,POST,DELETE,OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type,X-Workspace-Key,X-Runner-Token',
    });
    return res.end();
  }

  try {
    // ---------------- API ----------------
    if (p === '/api/health') return json(res, 200, { ok: true, service: 'arena-ue-forge', engine: '5.9.0', time: now() });

    if (p === '/api/engine' && method === 'GET') return json(res, 200, ENGINE_INFO);

    if (p === '/api/stats' && method === 'GET') {
      const db = getDB();
      return json(res, 200, {
        workspaces: db.workspaces.length,
        projects: db.projects.length,
        assets: db.assets.length,
        jobs: db.jobs.length,
        runners: db.runners.length,
        jobsByStatus: db.jobs.reduce((acc, j) => { acc[j.status] = (acc[j.status] || 0) + 1; return acc; }, {}),
        mockRunner: db.settings.mockRunner,
      });
    }

    // ---- catalog ----
    if (p === '/api/catalog' && method === 'GET') {
      return json(res, 200, { templates: TEMPLATES, features: FEATURES, assetTypes: ASSET_TYPES, workflows: WORKFLOW_TEMPLATES });
    }

    // ---- workspaces ----
    if (p === '/api/workspaces' && method === 'GET') {
      const db = getDB();
      return json(res, 200, db.workspaces.map((w) => ({ ...w, apiKey: undefined, hasKey: true })));
    }
    if (p === '/api/workspaces' && method === 'POST') {
      const body = await readBody(req);
      const ws = createWorkspace(body);
      return json(res, 201, ws); // API key returned once, here
    }
    if (p.startsWith('/api/workspaces/') && method === 'DELETE') {
      const wsId = p.split('/')[3];
      const db = getDB();
      db.workspaces = db.workspaces.filter((w) => w.id !== wsId);
      save();
      return json(res, 200, { ok: true });
    }
    if (p.match(/^\/api\/workspaces\/[^/]+\/rotate-key$/) && method === 'POST') {
      const wsId = p.split('/')[3];
      const ws = findWorkspace(wsId);
      if (!ws) return notFound(res);
      ws.apiKey = `afk_${genToken(18)}`;
      save();
      return json(res, 200, ws);
    }

    // ---- projects ----
    if (p === '/api/projects' && method === 'GET') {
      const db = getDB();
      const wsFilter = url.searchParams.get('workspace');
      const list = db.projects.filter((pr) => !wsFilter || pr.workspaceId === wsFilter)
        .map((pr) => ({ ...pr, files: undefined, fileCount: pr.files.length }));
      return json(res, 200, list);
    }
    if (p === '/api/projects' && method === 'POST') {
      const body = await readBody(req);
      const auth = requireWorkspace(body, req);
      if (auth.error) return json(res, 401, { error: auth.error });
      const gen = generateProject(body);
      const rec = {
        id: id('prj'),
        workspaceId: auth.ws.id,
        name: gen.display,
        module: gen.module,
        template: gen.template,
        features: gen.features,
        projectId: gen.projectId,
        files: gen.files,
        createdAt: now(),
      };
      addProject(rec);
      return json(res, 201, { ...rec, files: undefined, fileCount: rec.files.length });
    }
    if (p.match(/^\/api\/projects\/[^/]+$/) && method === 'GET') {
      const pr = findProject(p.split('/')[3]);
      return pr ? json(res, 200, pr) : notFound(res);
    }
    if (p.match(/^\/api\/projects\/[^/]+\/download$/) && method === 'GET') {
      const pr = findProject(p.split('/')[3]);
      if (!pr) return notFound(res);
      const zip = makeZip(pr.files, pr.module);
      res.writeHead(200, { 'Content-Type': 'application/zip', 'Content-Disposition': `attachment; filename="${pr.module}-UE5.9.zip"` });
      return res.end(zip);
    }
    if (p.match(/^\/api\/projects\/[^/]+$/) && method === 'DELETE') {
      const db = getDB();
      db.projects = db.projects.filter((pr) => pr.id !== p.split('/')[3]);
      save();
      return json(res, 200, { ok: true });
    }

    // ---- assets ----
    if (p === '/api/assets' && method === 'GET') {
      const db = getDB();
      const wsFilter = url.searchParams.get('workspace');
      const list = db.assets.filter((a) => !wsFilter || a.workspaceId === wsFilter)
        .map((a) => ({ ...a, files: undefined, fileCount: a.files.length }));
      return json(res, 200, list);
    }
    if (p === '/api/assets' && method === 'POST') {
      const body = await readBody(req);
      const auth = requireWorkspace(body, req);
      if (auth.error) return json(res, 401, { error: auth.error });
      const gen = generateAsset({ type: body.type || 'projectile', params: body.params || body });
      const rec = {
        id: id('ast'),
        workspaceId: auth.ws.id,
        name: gen.name,
        kind: gen.kind,
        files: gen.files,
        meta: gen.meta,
        createdAt: now(),
      };
      addAsset(rec);
      return json(res, 201, { ...rec, files: undefined, fileCount: rec.files.length });
    }
    if (p.match(/^\/api\/assets\/[^/]+$/) && method === 'GET') {
      const a = findAsset(p.split('/')[3]);
      return a ? json(res, 200, a) : notFound(res);
    }
    if (p.match(/^\/api\/assets\/[^/]+\/download$/) && method === 'GET') {
      const a = findAsset(p.split('/')[3]);
      if (!a) return notFound(res);
      const zip = makeZip(a.files, a.name);
      res.writeHead(200, { 'Content-Type': 'application/zip', 'Content-Disposition': `attachment; filename="${a.name}-assets.zip"` });
      return res.end(zip);
    }

    // ---- workflows ----
    if (p === '/api/workflows' && method === 'GET') return json(res, 200, WORKFLOW_TEMPLATES);
    if (p === '/api/workflows/run' && method === 'POST') {
      const body = await readBody(req);
      const auth = requireWorkspace(body, req);
      if (auth.error) return json(res, 401, { error: auth.error });
      const { job, workflow } = createJobsFromWorkflow({
        workspaceId: auth.ws.id,
        template: body.template || 'projectile-lab',
        params: body.params || {},
        createdBy: body.apiKey ? 'api' : 'ui',
      });
      return json(res, 201, { workflow: workflow.id, job });
    }

    // ---- jobs ----
    if (p === '/api/jobs' && method === 'GET') {
      const db = getDB();
      const wsFilter = url.searchParams.get('workspace');
      let list = db.jobs.filter((j) => !wsFilter || j.workspaceId === wsFilter);
      return json(res, 200, list);
    }
    if (p === '/api/jobs' && method === 'POST') {
      const body = await readBody(req);
      const auth = requireWorkspace(body, req);
      if (auth.error) return json(res, 401, { error: auth.error });
      const job = createJob({
        workspaceId: auth.ws.id,
        type: body.type || 'generate_project',
        name: body.name,
        params: body.params || {},
        steps: body.steps || null,
        createdBy: body.apiKey ? 'api' : 'ui',
      });
      return json(res, 201, job);
    }
    if (p.match(/^\/api\/jobs\/[^/]+$/) && method === 'GET') {
      const j = findJob(p.split('/')[3]);
      return j ? json(res, 200, j) : notFound(res);
    }
    if (p.match(/^\/api\/jobs\/[^/]+\/cancel$/) && method === 'POST') {
      const j = findJob(p.split('/')[3]);
      if (!j) return notFound(res);
      if (j.status === 'queued' || j.status === 'running') updateJob(j.id, { status: 'canceled', finishedAt: now() });
      return json(res, 200, findJob(j.id));
    }
    if (p.match(/^\/api\/jobs\/[^/]+\/download$/) && method === 'GET') {
      const j = findJob(p.split('/')[3]);
      if (!j) return notFound(res);
      const zip = makeZip(j.artifacts.map((a) => ({ path: a.path, content: a.content })), j.id);
      res.writeHead(200, { 'Content-Type': 'application/zip', 'Content-Disposition': `attachment; filename="${j.id}.zip"` });
      return res.end(zip);
    }

    // ---- live editor bridge (real Unreal Editor via runners) ----
    if (p === '/api/editor/sessions' && method === 'GET') {
      return json(res, 200, editorSessions());
    }
    if (p === '/api/editor/kinds' && method === 'GET') {
      return json(res, 200, EDITOR_REQUEST_KINDS);
    }
    if (p === '/api/editor/requests' && method === 'GET') {
      const db = getDB();
      const wsFilter = url.searchParams.get('workspace');
      let list = db.editorRequests.filter((r) => !wsFilter || r.workspaceId === wsFilter);
      return json(res, 200, list.slice().reverse());
    }
    if (p === '/api/editor/request' && method === 'POST') {
      const body = await readBody(req);
      const kind = body.kind || 'discover';
      if (!EDITOR_REQUEST_KINDS.some((k) => k.id === kind)) return json(res, 400, { error: `unknown kind "${kind}"` });
      const reqRec = createEditorRequest({
        runnerId: body.runnerId || null,
        kind,
        payload: body.payload || {},
        workspaceId: body.workspaceId || null,
        createdBy: body.apiKey ? 'api' : 'ui',
      });
      return json(res, 201, reqRec);
    }
    if (p.match(/^\/api\/editor\/requests\/[^/]+$/) && method === 'GET') {
      const r = findEditorRequest(p.split('/')[4]);
      return r ? json(res, 200, r) : notFound(res);
    }
    if (p === '/api/runner/editor-requests' && method === 'GET') {
      const r = findRunnerByToken(req.headers['x-runner-token']);
      if (!r) return json(res, 401, { error: 'bad runner token' });
      const requests = pendingForRunner(r.id);
      for (const reqRec of requests) {
        reqRec.status = 'running';
        reqRec.startedAt = now();
        reqRec.runnerId = r.id;
      }
      save();
      return json(res, 200, { requests });
    }
    if (p.match(/^\/api\/runner\/editor-requests\/[^/]+\/result$/) && method === 'POST') {
      const r = findRunnerByToken(req.headers['x-runner-token']);
      if (!r) return json(res, 401, { error: 'bad runner token' });
      const reqRec = findEditorRequest(p.split('/')[4]);
      if (!reqRec) return notFound(res);
      const body = await readBody(req);
      updateEditorRequest(reqRec.id, {
        status: body.status || 'succeeded',
        result: body.result ?? null,
        error: body.error ?? null,
        runnerId: r.id,
        startedAt: reqRec.startedAt || now(),
        finishedAt: now(),
      });
      return json(res, 200, findEditorRequest(reqRec.id));
    }

    // ---- runners ----
    if (p === '/api/runners' && method === 'GET') {
      const db = getDB();
      return json(res, 200, db.runners.map((r) => ({ ...r, token: undefined })));
    }
    if (p === '/api/runners/register' && method === 'POST') {
      const body = await readBody(req);
      const r = registerRunner(body);
      return json(res, 201, r); // runner token returned once
    }
    if (p === '/api/runner/heartbeat' && method === 'POST') {
      const r = findRunnerByToken(req.headers['x-runner-token']);
      if (!r) return json(res, 401, { error: 'bad runner token' });
      const body = await readBody(req);
      r.lastHeartbeat = now();
      r.status = 'online';
      if (body && body.editor !== undefined) r.lastEditor = body.editor;
      if (body && body.mcpUrl) r.mcpUrl = body.mcpUrl;
      save();
      return json(res, 200, { ok: true });
    }
    if (p === '/api/runner/jobs' && method === 'GET') {
      const r = findRunnerByToken(req.headers['x-runner-token']);
      if (!r) return json(res, 401, { error: 'bad runner token' });
      const db = getDB();
      const next = db.jobs.find((j) => j.status === 'queued' && (!j.runnerId || j.runnerId === r.id));
      return json(res, 200, next ? { job: next } : { job: null });
    }
    if (p.match(/^\/api\/runner\/jobs\/[^/]+\/result$/) && method === 'POST') {
      const r = findRunnerByToken(req.headers['x-runner-token']);
      if (!r) return json(res, 401, { error: 'bad runner token' });
      const j = findJob(p.split('/')[4]);
      if (!j) return notFound(res);
      const body = await readBody(req);
      const artifacts = (body.artifacts || []).map((a) => ({
        name: a.name || a.path, path: a.path, kind: a.kind || 'file',
        content: a.contentEncoding === 'base64' ? Buffer.from(a.content, 'base64').toString('utf8') : a.content,
        size: (a.content || '').length,
      }));
      const patch = {
        status: body.status || 'succeeded',
        logs: [...(j.logs || []), ...(body.logs || [])],
        artifacts: [...(j.artifacts || []), ...artifacts],
        result: body.result || j.result,
        runnerId: r.id,
        finishedAt: now(),
      };
      if (!j.startedAt) patch.startedAt = now();
      updateJob(j.id, patch);
      r.jobsDone += 1;
      save();
      return json(res, 200, findJob(j.id));
    }

    // ---- settings ----
    if (p === '/api/settings' && method === 'GET') return json(res, 200, getDB().settings);
    if (p === '/api/settings' && method === 'POST') {
      const body = await readBody(req);
      Object.assign(getDB().settings, body);
      save();
      return json(res, 200, getDB().settings);
    }

    // ---- play slot: UE 5.9 web builds ----
    if (p === '/api/play' && method === 'GET') {
      const db = getDB();
      const builds = db.jobs
        .filter((j) => j.artifacts.some((a) => a.kind === 'web-build'))
        .map((j) => ({ jobId: j.id, name: j.params.projectName || j.params.name || j.name, workspaceId: j.workspaceId, createdAt: j.createdAt, url: `/play/${j.id}/` }));
      return json(res, 200, builds);
    }
    if (p.startsWith('/play/')) {
      const parts = p.split('/'); // '', 'play', jobId, ...rest
      const jobId = parts[2];
      const restPath = parts.slice(3).join('/') || 'index.html';
      const j = findJob(jobId);
      if (!j) return notFound(res);
      const art = j.artifacts.find((a) => a.kind === 'web-build' && (a.path.endsWith(restPath) || restPath === 'index.html' && a.path.endsWith('index.html')));
      if (!art) return notFound(res);
      return text(res, 200, art.content, MIME[path.extname(restPath)] || 'text/html; charset=utf-8');
    }

    // ---------------- frontend ----------------
    if (p === '/' || p === '/index.html') return serveFile(res, path.join(PUBLIC_DIR, 'index.html'), false);
    if (p.startsWith('/public/')) {
      const rel = sanitize(p.slice('/public/'.length));
      const fp = path.join(PUBLIC_DIR, rel);
      if (!fp.startsWith(PUBLIC_DIR)) return notFound(res);
      return serveFile(res, fp);
    }

    notFound(res);
  } catch (err) {
    json(res, 500, { error: String(err && err.message ? err.message : err) });
  }
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`\n  ▲ Arena UE Forge — Unreal Engine 5.9 workflow hub`);
  console.log(`  http://0.0.0.0:${PORT}`);
  console.log(`  engine: UE 5.9.0 | mock runner: ${getDB().settings.mockRunner}\n`);
});
