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
  log(`engine: ${MOCK ? '(mock mode)' : ENGINE || '(unset!)'}`);
  log(`workdir: ${WORKDIR}`);
  fs.mkdirSync(WORKDIR, { recursive: true });

  while (true) {
    try {
      await hub('/api/runner/heartbeat', { method: 'POST', body: '{}' }).catch(() => {});
      const { job } = await hub('/api/runner/jobs');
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
      } else if (ONCE) {
        log('queue empty — exiting (--once)');
        break;
      } else {
        await new Promise((r) => setTimeout(r, 3000));
      }
    } catch (err) {
      log('poll error:', String(err.message || err));
      await new Promise((r) => setTimeout(r, 5000));
    }
  }
}

main();
