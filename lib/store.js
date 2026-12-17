// store.js — JSON file persistence for workspaces, projects, assets, jobs, runners.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { id, token, now } from './id.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(__dirname, '..');
export const DATA_DIR = path.join(ROOT, 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');

const EMPTY = {
  workspaces: [],
  projects: [],
  assets: [],
  jobs: [],
  runners: [],
  editorRequests: [],
  settings: { mockRunner: true },
};

let db = null;

function load() {
  if (db) return db;
  try {
    db = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
  } catch {
    db = structuredClone(EMPTY);
  }
  for (const k of Object.keys(EMPTY)) if (db[k] === undefined) db[k] = structuredClone(EMPTY[k]);
  return db;
}

export function save() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(DB_FILE, JSON.stringify(load(), null, 2));
}

export function getDB() {
  return load();
}

export function resetDB() {
  db = structuredClone(EMPTY);
  save();
}

// ---------- workspaces ----------
export function createWorkspace({ name, ownerType = 'agent', description = '' }) {
  const d = load();
  const ws = {
    id: id('ws'),
    name: name || 'Untitled Workspace',
    ownerType,
    description,
    apiKey: `afk_${token(18)}`,
    createdAt: now(),
  };
  d.workspaces.push(ws);
  save();
  return ws;
}

export function findWorkspaceByKey(key) {
  return load().workspaces.find((w) => w.apiKey === key) || null;
}

export function findWorkspace(wsId) {
  return load().workspaces.find((w) => w.id === wsId) || null;
}

// ---------- projects ----------
export function addProject(rec) {
  const d = load();
  d.projects.push(rec);
  save();
  return rec;
}

export function findProject(pId) {
  return load().projects.find((p) => p.id === pId) || null;
}

// ---------- assets ----------
export function addAsset(rec) {
  const d = load();
  d.assets.push(rec);
  save();
  return rec;
}

export function findAsset(aId) {
  return load().assets.find((a) => a.id === aId) || null;
}

// ---------- jobs ----------
export function addJob(rec) {
  const d = load();
  d.jobs.push(rec);
  save();
  return rec;
}

export function findJob(jId) {
  return load().jobs.find((j) => j.id === jId) || null;
}

export function updateJob(jId, patch) {
  const job = findJob(jId);
  if (!job) return null;
  Object.assign(job, patch);
  save();
  return job;
}

// ---------- runners ----------
export function registerRunner({ name, enginePath, engineVersion, platform }) {
  const d = load();
  const runner = {
    id: id('run'),
    name: name || 'UE Runner',
    enginePath: enginePath || '',
    engineVersion: engineVersion || '5.9',
    platform: platform || process.platform,
    token: `urt_${token(18)}`,
    status: 'online',
    lastHeartbeat: now(),
    jobsDone: 0,
    createdAt: now(),
  };
  d.runners.push(runner);
  save();
  return runner;
}

export function findRunnerByToken(tok) {
  return load().runners.find((r) => r.token === tok) || null;
}

export function findRunner(rId) {
  return load().runners.find((r) => r.id === rId) || null;
}
