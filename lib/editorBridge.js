// editorBridge.js — hub side of the live-editor bridge.
// Editors live on runner machines; the hub queues "editor requests" that runners
// forward to the real Unreal Editor (via Unreal MCP or Python remote execution)
// and post results back. This is what makes the REAL editor remotely drivable.
import { id, now } from './id.js';
import { getDB, save, findRunner } from './store.js';

export const EDITOR_REQUEST_KINDS = [
  { id: 'discover', name: 'Discover editor', description: 'Probe the runner machine for a live Unreal Editor (MCP initialize + tools/list, plus Python remote-exec discovery).' },
  { id: 'mcp-list-tools', name: 'List MCP tools', description: 'tools/list on the live editor — the real toolsets (Niagara, Geometry, Physics, Blueprint, Sequencer, Shell…).' },
  { id: 'mcp-call', name: 'Call MCP tool', description: 'tools/call on the live editor: {tool, arguments}. Anything an agent can do in-editor.' },
  { id: 'python', name: 'Run Python in editor', description: 'Execute Python inside the live editor via UE remote execution (magic "ue_py") or the editor MCP python tool.' },
  { id: 'screenshot', name: 'Viewport screenshot', description: 'Grab the editor viewport via the scene-capture/viewport MCP tools (image content comes back base64).' },
];

const PENDING = 'queued';
const DONE = ['succeeded', 'failed', 'canceled'];

export function createEditorRequest({ runnerId = null, kind, payload = {}, workspaceId = null, createdBy = 'api' }) {
  const req = {
    id: id('edq'),
    runnerId, // null = any available runner
    kind,
    payload,
    workspaceId,
    status: PENDING,
    result: null,
    error: null,
    createdBy,
    createdAt: now(),
    startedAt: null,
    finishedAt: null,
  };
  const db = getDB();
  db.editorRequests.push(req);
  save();
  return req;
}

export function findEditorRequest(reqId) {
  return getDB().editorRequests.find((r) => r.id === reqId) || null;
}

export function updateEditorRequest(reqId, patch) {
  const req = findEditorRequest(reqId);
  if (!req) return null;
  Object.assign(req, patch);
  save();
  return req;
}

/** Pending requests for a runner (its own, or unassigned ones). */
export function pendingForRunner(runnerId, limit = 5) {
  return getDB().editorRequests
    .filter((r) => r.status === PENDING && (!r.runnerId || r.runnerId === runnerId))
    .slice(0, limit);
}

/** Live editor sessions = runners whose last heartbeat carries an editor probe. */
export function editorSessions() {
  return getDB().runners
    .map((r) => ({
      runnerId: r.id,
      runnerName: r.name,
      engineVersion: r.engineVersion,
      platform: r.platform,
      runnerOnline: r.status === 'online',
      editor: r.lastEditor || null,
      lastHeartbeat: r.lastHeartbeat,
    }))
    .sort((a, b) => (a.editor && a.editor.online ? -1 : 1) - (b.editor && b.editor.online ? -1 : 1));
}

export function markRunnerEditor(runnerId, editorState) {
  const r = findRunner(runnerId);
  if (!r) return;
  r.lastEditor = editorState;
  save();
}

/** Convenience kinds → helper for agents. */
export function requestForRunner(runnerId, reqId) {
  return findEditorRequest(reqId) && findEditorRequest(reqId).runnerId === runnerId ? findEditorRequest(reqId) : findEditorRequest(reqId);
}

export { DONE, PENDING };
