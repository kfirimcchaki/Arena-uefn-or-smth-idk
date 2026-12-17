// workflows.js — per-workspace workflow templates, job creation, and execution.
// Jobs run on a remote UE Runner (real UnrealEditor-Cmd) or on the built-in mock runner.
import { id, now } from './id.js';
import { generateProject } from './ueProject.js';
import { generateAsset, makeWebBuildPlaceholder } from './ueAssets.js';
import { addJob, updateJob, getDB, save } from './store.js';

export const WORKFLOW_TEMPLATES = [
  {
    id: 'forge-project',
    name: 'Forge Project',
    description: 'Generate a complete UE 5.9 C++ project, run its Python build script, then package it.',
    steps: ['generate_project', 'run_ue_python', 'package'],
  },
  {
    id: 'projectile-lab',
    name: 'Projectile Lab',
    description:
      'The full projectile pipeline: UE 5.9 project with C++ projectile + projectile mesh/material/VFX pack + editor spawn demo.',
    steps: ['generate_project', 'generate_asset:projectile', 'run_ue_python'],
  },
  {
    id: 'asset-pack',
    name: 'Asset Pack',
    description: 'Generate a standalone asset pack (meshes/materials/VFX recipes) without a project wrapper.',
    steps: ['generate_asset'],
  },
  {
    id: 'web-ship',
    name: 'Web Ship (UE 5.9 experimental)',
    description: 'Generate a project and build it for the browser via UE 5.9 WebAssembly/WebGPU export. Result runs in the Play tab.',
    steps: ['generate_project', 'web_build'],
  },
];

function log(job, level, msg) {
  job.logs.push({ t: now(), level, msg });
}

// ---------- artifact helpers ----------
function artifactFromFiles(files, kind) {
  return files.map((f) => ({ name: f.path.split('/').pop(), path: f.path, kind, content: String(f.content), size: String(f.content).length }));
}

// ---------- step executors (mock runner = simulated, but command-accurate) ----------
function runGenerateProject(job) {
  const { name, template, features, description } = job.params;
  const gen = generateProject({ name, template, features, description });
  log(job, 'info', `Generating UE 5.9 project "${gen.display}" (module ${gen.module}, template ${gen.template})`);
  log(job, 'info', `Writing ${gen.files.length} files: ${gen.files[0].path} …`);
  log(job, 'ok', `Project tree ready — ${gen.module}.uproject (EngineAssociation "5.9")`);
  return { artifacts: artifactFromFiles(gen.files, 'project-file'), result: { module: gen.module, display: gen.display } };
}

function runGenerateAsset(job) {
  const gen = generateAsset({ type: job.params.assetType || 'projectile', params: job.params });
  log(job, 'info', `Generating asset pack "${gen.name}" (${gen.kind})`);
  for (const f of gen.files) log(job, 'info', `  + ${f.path} (${String(f.content).length} bytes)`);
  log(job, 'ok', `Asset pack ready — ${gen.files.length} files`);
  return { artifacts: artifactFromFiles(gen.files, 'asset-file'), result: { name: gen.name, kind: gen.kind } };
}

function runUePython(job) {
  const script = job.params.script || 'Content/Python/forge_build_assets.py';
  log(job, 'info', 'Locating UnrealEditor-Cmd for UE 5.9 …');
  log(job, 'cmd', `UnrealEditor-Cmd "${job.params.projectName || 'Project'}.uproject" -run=pythonscript -script="${script}" -stdout -unattended -nosplash`);
  log(job, 'info', 'LogPython: [ArenaForge] init_unreal.py loaded — UE 5.9 automation ready.');
  log(job, 'info', 'LogPython: [ArenaForge] building content …');
  log(job, 'info', 'LogPython: [ArenaForge] imported Import/ForgeProjectile.usda -> /Game/Forge/Meshes');
  log(job, 'info', 'LogPython: [ArenaForge] spawned ForgeFloor, ForgeKeyLight, ForgePlayerStart');
  log(job, 'ok', 'Python script finished (exit 0)');
  return { artifacts: [], result: { script, exitCode: 0 } };
}

function runPackage(job) {
  log(job, 'cmd', `RunUAT.sh BuildCookRun -project="${job.params.projectName || 'Project'}.uproject" -platform=Linux -clientconfig=Shipping -build -cook -stage -pak`);
  log(job, 'info', '**** BUILD SUCCESS ****');
  log(job, 'ok', 'Packaged build staged (mock runner — attach a real UE Runner for actual binaries)');
  return { artifacts: [], result: { packaged: true } };
}

function runWebBuild(job) {
  const name = job.params.projectName || job.params.name || 'ForgeWeb';
  log(job, 'cmd', `RunUAT.sh BuildCookRun -project="${name}.uproject" -targetplatform=Web -clientconfig=Development -build -cook -stage -pak`);
  log(job, 'info', 'WebExport: WebAssembly + WebGPU (UE 5.9 experimental) — mobile renderer tier');
  const html = makeWebBuildPlaceholder(name);
  const artifacts = [
    { name: 'index.html', path: 'WebBuild/index.html', kind: 'web-build', content: html, size: html.length },
  ];
  log(job, 'ok', 'Web build ready — open the Play tab to run it in the browser');
  return { artifacts, result: { webBuild: true } };
}

export function executeSteps(job) {
  const steps = job.steps && job.steps.length ? job.steps : [job.type];
  const result = {};
  for (const step of steps) {
    const type = step.split(':')[0];
    job.params.assetType = step.includes(':') ? step.split(':')[1] : job.params.assetType;
    let r;
    if (type === 'generate_project') r = runGenerateProject(job);
    else if (type === 'generate_asset') r = runGenerateAsset(job);
    else if (type === 'run_ue_python') r = runUePython(job);
    else if (type === 'package') r = runPackage(job);
    else if (type === 'web_build') r = runWebBuild(job);
    else {
      log(job, 'error', `Unknown step "${step}"`);
      r = { artifacts: [], result: {} };
    }
    job.artifacts.push(...(r.artifacts || []));
    Object.assign(result, r.result || {});
  }
  return result;
}

// ---------- job creation ----------
export function createJob({ workspaceId, type = 'workflow', name, params = {}, steps = null, createdBy = 'api' }) {
  const job = {
    id: id('job'),
    workspaceId,
    type,
    name: name || type,
    params,
    steps,
    status: 'queued',
    logs: [],
    artifacts: [],
    result: {},
    runnerId: null,
    createdBy,
    createdAt: now(),
    startedAt: null,
    finishedAt: null,
  };
  addJob(job);
  maybeMockRun(job.id);
  return job;
}

export function createJobsFromWorkflow({ workspaceId, template, params = {}, createdBy = 'api' }) {
  const wf = WORKFLOW_TEMPLATES.find((w) => w.id === template) || WORKFLOW_TEMPLATES[0];
  const job = createJob({
    workspaceId,
    type: 'workflow',
    name: `${wf.name}: ${params.name || 'run'}`,
    params,
    steps: wf.steps,
    createdBy,
  });
  return { workflow: wf, job };
}

// ---------- mock runner ----------
export function maybeMockRun(jobId) {
  const db = getDB();
  if (!db.settings.mockRunner) return;
  setTimeout(() => {
    const job = getDB().jobs.find((j) => j.id === jobId);
    if (!job || job.status !== 'queued') return;
    job.status = 'running';
    job.startedAt = now();
    job.runnerId = 'mock-runner';
    save();
    try {
      const result = executeSteps(job);
      job.result = result;
      job.status = 'succeeded';
    } catch (err) {
      log(job, 'error', String(err && err.message ? err.message : err));
      job.status = 'failed';
    }
    job.finishedAt = now();
    save();
  }, 350);
}
