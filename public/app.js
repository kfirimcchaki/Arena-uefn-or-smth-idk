// Arena UE Forge — frontend SPA (vanilla JS, hash router)
const $ = (sel, el = document) => el.querySelector(sel);
const app = $('#app');

const state = {
  catalog: null,
  workspaces: [],
  keys: JSON.parse(localStorage.getItem('arena-forge.keys') || '{}'), // wsId -> apiKey
  lastProject: null,
};

// ---------- api ----------
async function api(path, opts = {}) {
  const headers = { 'Content-Type': 'application/json', ...(opts.headers || {}) };
  if (opts.workspaceId) headers['X-Workspace-Key'] = state.keys[opts.workspaceId] || '';
  const res = await fetch(path, { ...opts, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `${res.status} ${res.statusText}`);
  return data;
}

function toast(msg, err = false) {
  const el = document.createElement('div');
  el.className = `toast${err ? ' err' : ''}`;
  el.textContent = msg;
  $('#toasts').appendChild(el);
  setTimeout(() => el.remove(), 4200);
}

function fmtTime(iso) {
  if (!iso) return '—';
  return new Date(iso).toLocaleString();
}

function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// ---------- shared UI ----------
function workspacePicker(selectedId) {
  const opts = state.workspaces.map((w) => `<option value="${w.id}" ${w.id === selectedId ? 'selected' : ''}>${esc(w.name)} (${w.id})</option>`).join('');
  return `<div class="field"><label>Workspace (agent / user isolation)</label>
    <select id="ws-picker">${opts || '<option value="">— create one in Workspaces first —</option>'}</select></div>`;
}

async function refreshWorkspaces() {
  state.workspaces = await api('/api/workspaces');
}

// ---------- pages ----------
function pageOverview() {
  return `
  <section class="hero">
    <img class="hero-img" src="/public/hero.jpg" alt="" onerror="this.style.display='none'"/>
    <div class="hero-body">
      <h1>Run <span class="grad">Unreal Engine 5.9</span> workflows remotely.<br/>Built for AI agents.</h1>
      <p>Arena UE Forge turns this repo into a control plane for real UE&nbsp;5.9: generate actual C++ projects &amp; assets,
      queue jobs, and execute them on any machine with the engine — while every agent and user keeps their own isolated workspace and workflows.</p>
      <div class="hero-badges">
        <span class="badge">UE 5.9.0 · released 2026-12-10</span>
        <span class="badge v">Unreal MCP /mcp</span>
        <span class="badge g">WebAssembly + WebGPU export</span>
        <span class="badge">real .uproject + C++ + USD/glTF</span>
      </div>
      <div class="btn-row">
        <a class="btn primary" href="#/factory">⚡ Generate a UE 5.9 project</a>
        <a class="btn" href="#/studio">Projectile lab</a>
        <a class="btn" href="#/api">Agent API docs</a>
      </div>
    </div>
  </section>

  <div class="grid cols-4" id="stats-grid">
    <div class="card stat"><div class="num" id="st-ws">–</div><div class="lbl">Workspaces (agents/users)</div></div>
    <div class="card stat"><div class="num" id="st-prj">–</div><div class="lbl">UE 5.9 projects generated</div></div>
    <div class="card stat"><div class="num" id="st-job">–</div><div class="lbl">Jobs executed</div></div>
    <div class="card stat"><div class="num" id="st-run">–</div><div class="lbl">Remote UE runners</div></div>
  </div>

  <div class="section-title"><h2>How it runs UE 5.9</h2><span class="sub">hub · runners · agents</span></div>
  <div class="card">
    <div class="arch">
      <div class="node"><b>🧑‍🚀 Arena.ai agents / users</b><span>REST API + workspace keys<br/>own projects, assets, workflows</span></div>
      <div class="arrow">⇄</div>
      <div class="node"><b>◆ Arena UE Forge hub</b><span>project &amp; asset factory · job queue<br/>workflow engine · play slot</span></div>
      <div class="arrow">⇄</div>
      <div class="node"><b>⚙️ UE 5.9 runners</b><span>UnrealEditor-Cmd · Python automation<br/>Unreal MCP · package · web export</span></div>
    </div>
    <div class="pill-note"><b>One hard truth, handled:</b> the engine binary itself (≈100&nbsp;GB, Epic EULA) can't run inside this web sandbox —
    nothing can game-simulate UE in a CI container. So this hub generates <i>real</i> UE 5.9 project trees and executes them through
    <b>runners</b> — any machine with UE 5.9 installed runs <code>runner/ue-runner.js</code> and becomes a build executor.
    A built-in <b>mock runner</b> simulates the same command lines end-to-end so the pipeline is fully demoable right now.</div>
  </div>

  <div class="section-title"><h2>Quick start</h2><span class="sub">3 steps</span></div>
  <div class="grid cols-3">
    <div class="card"><h3>1 · Create a workspace</h3><p>Each agent or user gets isolated projects, assets, jobs and an API key.</p><div class="btn-row" style="margin-top:12px"><a class="btn small" href="#/workspaces">Workspaces</a></div></div>
    <div class="card"><h3>2 · Forge a project or asset</h3><p>Real <code>.uproject</code> + C++ module + projectile classes + editor Python — or USD/glTF asset packs.</p><div class="btn-row" style="margin-top:12px"><a class="btn small" href="#/factory">Project Factory</a><a class="btn small" href="#/studio">Asset Studio</a></div></div>
    <div class="card"><h3>3 · Run it on a UE 5.9 machine</h3><p>Attach a runner for real <code>UnrealEditor-Cmd</code> execution, Unreal MCP control, packaging and web export.</p><div class="btn-row" style="margin-top:12px"><a class="btn small" href="#/runners">Runners</a></div></div>
  </div>`;
}

async function mountOverview() {
  const s = await api('/api/stats');
  $('#st-ws').textContent = s.workspaces;
  $('#st-prj').textContent = s.projects;
  $('#st-job').textContent = s.jobs;
  $('#st-run').textContent = s.runners;
}

async function pageWorkspaces() {
  await refreshWorkspaces();
  const rows = state.workspaces.map((w) => `
    <tr>
      <td><b>${esc(w.name)}</b><div class="dim mono" style="font-size:11px">${w.id}</div></td>
      <td>${esc(w.ownerType)}</td>
      <td>${esc(w.description || '—')}</td>
      <td class="mono" style="font-size:11.5px">${state.keys[w.id] ? 'key cached in browser' : '—'}</td>
      <td>${fmtTime(w.createdAt)}</td>
      <td>
        <button class="btn small" data-act="rotate" data-id="${w.id}">Rotate key</button>
        <button class="btn small danger" data-act="del" data-id="${w.id}">Delete</button>
      </td>
    </tr>`).join('');
  return `
  <div class="section-title"><h2>Workspaces</h2><span class="sub">each agent / user gets their own UE 5.9 workflow space</span></div>
  <div class="grid cols-2">
    <div class="card">
      <h3>Create workspace</h3>
      <div class="field"><label>Name</label><input class="input" id="ws-name" placeholder="e.g. Claude-Code-Alpha / Jamie / UEFN-team" /></div>
      <div class="field"><label>Owner type</label>
        <select id="ws-owner"><option value="agent">AI agent</option><option value="human">Human user</option><option value="team">Team</option></select>
      </div>
      <div class="field"><label>Description</label><input class="input" id="ws-desc" placeholder="what this workspace builds" /></div>
      <button class="btn primary" id="ws-create">Create + issue API key</button>
      <div id="ws-key-box"></div>
    </div>
    <div class="card">
      <h3>Why workspaces?</h3>
      <p>Isolation for parallel agents: separate project registries, asset packs, workflow runs and job queues.
      The API key authenticates programmatic calls — drop it into any Arena agent's environment as
      <code>ARENA_UE_FORGE_KEY</code>. Keys are shown once and cached in this browser; rotate if lost.</p>
      <div class="pill-note" style="margin-top:14px">Try the API right now:
      <code>curl -X POST $ORIGIN/api/projects -H 'Content-Type: application/json' -H 'X-Workspace-Key: &lt;key&gt;' -d '{"workspaceId":"&lt;ws&gt;","name":"MyGame"}'</code></div>
    </div>
  </div>
  <div class="section-title"><h2>All workspaces</h2></div>
  <div class="card" style="overflow:auto">
    <table class="table">
      <thead><tr><th>Workspace</th><th>Owner</th><th>Description</th><th>API key</th><th>Created</th><th></th></tr></thead>
      <tbody>${rows || '<tr><td colspan="6" class="dim">No workspaces yet — create the first one.</td></tr>'}</tbody>
    </table>
  </div>`;
}

function mountWorkspaces() {
  $('#ws-create').onclick = async () => {
    try {
      const ws = await api('/api/workspaces', { method: 'POST', body: JSON.stringify({
        name: $('#ws-name').value || 'Agent Workspace',
        ownerType: $('#ws-owner').value,
        description: $('#ws-desc').value,
      }) });
      state.keys[ws.id] = ws.apiKey;
      localStorage.setItem('arena-forge.keys', JSON.stringify(state.keys));
      $('#ws-key-box').innerHTML = `<div class="pill-note"><b>API key for ${esc(ws.name)} — shown once.</b></div>
        <div class="keyreveal">${ws.apiKey}</div>
        <div class="dim" style="margin-top:6px">Workspace id: <code>${ws.id}</code></div>`;
      toast(`Workspace "${ws.name}" created`);
      setTimeout(render, 600);
    } catch (e) { toast(e.message, true); }
  };
  app.addEventListener('click', async (ev) => {
    const b = ev.target.closest('button[data-act]');
    if (!b) return;
    const id = b.dataset.id;
    if (b.dataset.act === 'del') {
      if (!confirm('Delete this workspace?')) return;
      await api(`/api/workspaces/${id}`, { method: 'DELETE' });
      toast('Workspace deleted'); render();
    }
    if (b.dataset.act === 'rotate') {
      const ws = await api(`/api/workspaces/${id}/rotate-key`, { method: 'POST' });
      state.keys[id] = ws.apiKey;
      localStorage.setItem('arena-forge.keys', JSON.stringify(state.keys));
      $('#ws-key-box').innerHTML = `<div class="pill-note"><b>New key — shown once.</b></div><div class="keyreveal">${ws.apiKey}</div>`;
      toast('API key rotated');
    }
  });
}

function pageFactory() {
  return `
  <div class="section-title"><h2>Project Factory</h2><span class="sub">real UE 5.9 C++ projects — .uproject, Source/, Config/, Content/Python/</span></div>
  <div class="split">
    <div class="card">
      <h3>New project</h3>
      ${workspacePicker()}
      <div class="field"><label>Project name</label><input class="input" id="pf-name" placeholder="ForgeStrike" value="ForgeStrike" /></div>
      <div class="field"><label>Template</label>
        <select id="pf-template">
          <option value="projectile-arena">Projectile Arena — projectile C++ + weapon + pawn</option>
          <option value="agent-lab">Agent Lab — automation-first (MCP + Python)</option>
          <option value="blank">Blank C++ Project</option>
        </select>
      </div>
      <div class="field"><label>Features</label>
        <div class="chips" id="pf-features"></div>
      </div>
      <button class="btn primary" id="pf-generate">⚡ Generate UE 5.9 project</button>
      <div class="pill-note warn" style="margin-top:14px"><b>Downloadable as a .zip</b> that opens directly in UE 5.9 — or push it through a workflow job so a remote runner builds it with real UnrealEditor-Cmd.</div>
    </div>
    <div class="card" id="pf-result"><h3>Project output</h3><p>Generate a project to inspect every file here. The tree is the real deal: UnrealBuildTool C++ module, game mode, projectile actor with <code>UProjectileMovementComponent</code>, editor Python automation, MCP-enabled <code>.uproject</code>.</p></div>
  </div>`;
}

async function mountFactory() {
  await refreshWorkspaces();
  if (!state.catalog) state.catalog = await api('/api/catalog');
  const featWrap = $('#pf-features');
  featWrap.innerHTML = state.catalog.features.map((f) =>
    `<div class="chip on" data-f="${f.id}"><b>${esc(f.name)}</b><span class="chip-sub">${esc(f.description)}</span></div>`).join('');
  featWrap.addEventListener('click', (ev) => {
    const chip = ev.target.closest('.chip');
    if (chip) chip.classList.toggle('on');
  });

  $('#pf-generate').onclick = async () => {
    const wsId = $('#ws-picker').value;
    if (!wsId) return toast('Create a workspace first', true);
    const features = [...featWrap.querySelectorAll('.chip.on')].map((c) => c.dataset.f);
    try {
      const rec = await api('/api/projects', {
        method: 'POST',
        workspaceId: wsId,
        body: JSON.stringify({ workspaceId: wsId, name: $('#pf-name').value || 'ForgeProject', template: $('#pf-template').value, features }),
      });
      toast(`Project ${rec.name} generated (${rec.fileCount} files)`);
      const full = await api(`/api/projects/${rec.id}`);
      state.lastProject = full;
      renderProjectResult(full);
    } catch (e) { toast(e.message, true); }
  };
}

function renderProjectResult(pr) {
  const byDir = {};
  for (const f of pr.files) {
    const dir = f.path.includes('/') ? f.path.split('/').slice(0, -1).join('/') : '.';
    (byDir[dir] = byDir[dir] || []).push(f);
  }
  const tree = Object.keys(byDir).sort().map((dir) => `
    <div class="dir">📁 ${esc(dir)}</div>
    ${byDir[dir].map((f) => `<div class="file" data-path="${esc(f.path)}">◦ ${esc(f.path.split('/').pop())}</div>`).join('')}
  `).join('');
  $('#pf-result').innerHTML = `
    <div class="card-top">
      <h3>${esc(pr.name)} <span class="dim mono" style="font-size:12px">module ${esc(pr.module)} · EngineAssociation "5.9"</span></h3>
      <div class="btn-row">
        <a class="btn small primary" href="/api/projects/${pr.id}/download">⬇ Download .zip</a>
        <button class="btn small" id="pf-copycurl">Copy agent curl</button>
      </div>
    </div>
    <div class="split" style="grid-template-columns: minmax(200px,260px) 1fr">
      <div class="filetree" id="pf-tree">${tree}</div>
      <div><div class="code" id="pf-code" style="max-height:460px"></div></div>
    </div>`;
  const code = $('#pf-code');
  const show = (p) => {
    const f = pr.files.find((x) => x.path === p);
    code.textContent = f ? f.content : '';
  };
  show(pr.files[0].path);
  $('#pf-tree').addEventListener('click', (ev) => {
    const el = ev.target.closest('.file');
    if (!el) return;
    $('#pf-tree').querySelectorAll('.file').forEach((n) => n.classList.remove('on'));
    el.classList.add('on');
    show(el.dataset.path);
  });
  $('#pf-copycurl').onclick = () => {
    const curl = `curl -X POST ${location.origin}/api/projects -H 'Content-Type: application/json' -H 'X-Workspace-Key: <key>' -d '{"workspaceId":"${pr.workspaceId}","name":"${pr.name}","template":"${pr.template}"}'`;
    navigator.clipboard.writeText(curl);
    toast('curl copied');
  };
}

function pageStudio() {
  return `
  <div class="section-title"><h2>Asset Studio</h2><span class="sub">USD · glTF · material &amp; Niagara recipes · Verse · projectile packs</span></div>
  <div class="split">
    <div class="card">
      <h3>New asset</h3>
      ${workspacePicker()}
      <div class="field"><label>Asset type</label>
        <select id="as-type">
          <option value="projectile">Projectile Pack (mesh + material + VFX + spawn script)</option>
          <option value="mesh">Mesh — USD + glTF</option>
          <option value="material">Material recipe</option>
          <option value="niagara">Niagara VFX recipe</option>
          <option value="verse">Verse snippet (UEFN)</option>
        </select>
      </div>
      <div class="field"><label>Name</label><input class="input" id="as-name" value="PlasmaBolt" /></div>
      <div class="field"><label>Shape (mesh / projectile)</label>
        <select id="as-shape">
          <option value="projectile">projectile (dart + fins)</option>
          <option value="sphere">sphere (icosphere)</option>
          <option value="cube">cube</option>
          <option value="octahedron">octahedron</option>
          <option value="cone">cone</option>
          <option value="cylinder">cylinder</option>
        </select>
      </div>
      <div class="grid cols-2" style="gap:10px">
        <div class="field"><label>Damage</label><input class="input" id="as-damage" type="number" value="35" /></div>
        <div class="field"><label>Speed (cm/s)</label><input class="input" id="as-speed" type="number" value="4200" /></div>
      </div>
      <button class="btn primary" id="as-generate">✨ Generate asset pack</button>
    </div>
    <div class="card" id="as-result">
      <h3>Asset output</h3>
      <p>Meshes export as <b>.usda</b> (USD) and <b>.gltf</b> — both import natively in UE 5.9 (drag into Content Browser or run the generated Python importer).
      Material/Niagara recipes are consumed by the generated <code>forge_materials.py</code> and by agent toolsets via Unreal MCP.</p>
    </div>
  </div>`;
}

function mountStudio() {
  refreshWorkspaces();
  $('#as-generate').onclick = async () => {
    const wsId = $('#ws-picker').value;
    if (!wsId) return toast('Create a workspace first', true);
    try {
      const rec = await api('/api/assets', {
        method: 'POST',
        workspaceId: wsId,
        body: JSON.stringify({
          workspaceId: wsId,
          type: $('#as-type').value,
          params: {
            name: $('#as-name').value || 'PlasmaBolt',
            shape: $('#as-shape').value,
            damage: Number($('#as-damage').value) || 25,
            speed: Number($('#as-speed').value) || 3000,
          },
        }),
      });
      toast(`Asset "${rec.name}" generated (${rec.fileCount} files)`);
      const full = await api(`/api/assets/${rec.id}`);
      $('#as-result').innerHTML = `
        <div class="card-top">
          <h3>${esc(rec.name)} <span class="dim" style="font-size:12px">${esc(rec.kind)}</span></h3>
          <a class="btn small primary" href="/api/assets/${rec.id}/download">⬇ Download .zip</a>
        </div>
        <div class="split" style="grid-template-columns: minmax(200px,260px) 1fr">
          <div class="filetree" id="as-tree">${full.files.map((f, i) => `<div class="file ${i === 0 ? 'on' : ''}" data-i="${i}">◦ ${esc(f.path)}</div>`).join('')}</div>
          <div><div class="code" id="as-code" style="max-height:460px"></div></div>
        </div>`;
      const code = $('#as-code');
      code.textContent = full.files[0].content;
      $('#as-tree').addEventListener('click', (ev) => {
        const el = ev.target.closest('.file');
        if (!el) return;
        $('#as-tree').querySelectorAll('.file').forEach((n) => n.classList.remove('on'));
        el.classList.add('on');
        code.textContent = full.files[Number(el.dataset.i)].content;
      });
    } catch (e) { toast(e.message, true); }
  };
}

function pageWorkflows() {
  return `
  <div class="section-title"><h2>Workflows</h2><span class="sub">composable job pipelines — each workspace keeps its own runs</span></div>
  <div class="grid cols-2" id="wf-grid"></div>
  <div class="pill-note">Workflows expand into jobs on the queue. With the <b>mock runner</b> on, they execute instantly with realistic logs;
  attach a real UE runner and the same workflow runs <code>UnrealEditor-Cmd</code> for real.</div>`;
}

async function mountWorkflows() {
  await refreshWorkspaces();
  const wfs = await api('/api/workflows');
  $('#wf-grid').innerHTML = wfs.map((w) => `
    <div class="card">
      <div class="card-top"><h3>${esc(w.name)}</h3><span class="badge">${w.steps.length} steps</span></div>
      <p>${esc(w.description)}</p>
      <div class="code" style="margin:12px 0;font-size:11.5px">${w.steps.map((s) => `→ ${esc(s)}`).join('\n')}</div>
      ${workspacePicker()}
      <div class="field"><label>Run name</label><input class="input" id="wf-name-${w.id}" value="${esc(w.id)}-run" /></div>
      <button class="btn primary" data-wf="${w.id}">▶ Run workflow</button>
    </div>`).join('');
  $('#wf-grid').addEventListener('click', async (ev) => {
    const b = ev.target.closest('button[data-wf]');
    if (!b) return;
    const card = b.closest('.card');
    const wsId = card.querySelector('#ws-picker').value;
    if (!wsId) return toast('Create a workspace first', true);
    try {
      const { job } = await api('/api/workflows/run', {
        method: 'POST', workspaceId: wsId,
        body: JSON.stringify({ workspaceId: wsId, template: b.dataset.wf, params: { name: card.querySelector('input').value } }),
      });
      toast(`Workflow started — job ${job.id}`);
      location.hash = '#/jobs';
    } catch (e) { toast(e.message, true); }
  });
}

function pageJobs() {
  return `
  <div class="section-title"><h2>Jobs</h2><span class="sub">generation · python · package · web builds</span>
    <button class="btn small" id="jobs-refresh">↻ refresh</button></div>
  <div class="card" style="overflow:auto">
    <table class="table">
      <thead><tr><th>Job</th><th>Type</th><th>Status</th><th>Artifacts</th><th>Created</th><th></th></tr></thead>
      <tbody id="jobs-body"><tr><td colspan="6" class="dim">loading…</td></tr></tbody>
    </table>
  </div>
  <div id="job-detail"></div>`;
}

async function mountJobs() {
  const load = async () => {
    const jobs = (await api('/api/jobs')).slice().reverse();
    $('#jobs-body').innerHTML = jobs.map((j) => `
      <tr>
        <td><b>${esc(j.name)}</b><div class="dim mono" style="font-size:11px">${j.id}</div></td>
        <td class="mono" style="font-size:12px">${esc(j.type)}${j.steps ? ` <span class="dim">(${j.steps.length} steps)</span>` : ''}</td>
        <td><span class="status-pill ${j.status}">${j.status}</span></td>
        <td>${j.artifacts.length} files</td>
        <td>${fmtTime(j.createdAt)}</td>
        <td>
          <button class="btn small" data-view="${j.id}">Logs</button>
          ${j.artifacts.length ? `<a class="btn small" href="/api/jobs/${j.id}/download">⬇</a>` : ''}
          ${j.artifacts.some((a) => a.kind === 'web-build') ? `<a class="btn small primary" href="#/play?job=${j.id}">▶ Play</a>` : ''}
        </td>
      </tr>`).join('') || '<tr><td colspan="6" class="dim">No jobs yet — run a workflow.</td></tr>';
    $('#jobs-body').querySelectorAll('button[data-view]').forEach((b) => {
      b.onclick = () => showJob(jobs.find((j) => j.id === b.dataset.view));
    });
  };
  $('#jobs-refresh').onclick = load;
  await load();
  setInterval(() => { if (location.hash.startsWith('#/jobs')) load(); }, 2500);
}

function showJob(j) {
  if (!j) return;
  const logs = j.logs.map((l) => `<span class="t-${l.level}">${esc(l.msg)}</span>`).join('\n');
  $('#job-detail').innerHTML = `
    <div class="section-title"><h2>${esc(j.name)}</h2><span class="sub mono">${j.id} · ${esc(j.status)}</span></div>
    <div class="grid cols-2">
      <div class="card">
        <h3>Execution log</h3>
        <div class="terminal">${logs || '—'}</div>
      </div>
      <div class="card">
        <h3>Artifacts (${j.artifacts.length})</h3>
        <div class="filetree">${j.artifacts.map((a) => `<div class="file">◦ ${esc(a.path)} <span class="dim">(${a.size || 0}B)</span></div>`).join('') || '—'}</div>
        <div class="kv" style="margin-top:12px">
          <div class="k">runner</div><div class="mono">${esc(j.runnerId || '—')}</div>
          <div class="k">started</div><div>${fmtTime(j.startedAt)}</div>
          <div class="k">finished</div><div>${fmtTime(j.finishedAt)}</div>
        </div>
      </div>
    </div>`;
}

function pageRunners() {
  return `
  <div class="section-title"><h2>UE Runners</h2><span class="sub">machines that execute jobs with a real UE 5.9 install</span></div>
  <div class="grid cols-2">
    <div class="card">
      <h3>Mock runner</h3>
      <p>Simulates runner execution with accurate command lines (<code>UnrealEditor-Cmd -run=pythonscript</code>, <code>RunUAT BuildCookRun</code>, web export) — so everything is demoable without a local engine.</p>
      <div class="btn-row" style="margin-top:12px">
        <button class="btn" id="mock-toggle">…</button>
      </div>
    </div>
    <div class="card">
      <h3>Register a real UE 5.9 runner</h3>
      <div class="field"><label>Runner name</label><input class="input" id="rn-name" value="my-ue59-box" /></div>
      <div class="field"><label>Engine path</label><input class="input" id="rn-path" placeholder="C:\\Program Files\\Epic Games\\UE_5.9 or /opt/UnrealEngine-5.9" /></div>
      <button class="btn primary" id="rn-register">Register + get token</button>
      <div id="rn-token-box"></div>
    </div>
  </div>
  <div class="section-title"><h2>Runner CLI</h2><span class="sub">run this on any machine with UE 5.9 installed</span></div>
  <div class="card">
    <div class="code"># 1. get UE 5.9 (Epic Games Launcher, or source: git clone --depth 1 https://github.com/UnrealEngine/UnrealEngine.git)
# 2. open your project in the editor, with Unreal MCP enabled (auto in 5.9):
#      UnrealEditor MyProject.uproject -ModelContextProtocolStartServer -ModelContextProtocolPort=8765
# 3. fetch this repo's runner and point it at the hub + your engine + the editor's MCP endpoint:
node runner/ue-runner.js \\
  --hub ${location.origin} \\
  --token &lt;runner-token-from-above&gt; \\
  --engine "/path/to/UE_5.9" \\
  --mcp-url http://127.0.0.1:8765/mcp

# the runner now does BOTH:
#   • executes jobs: UnrealEditor-Cmd -run=pythonscript / RunUAT BuildCookRun / web export
#   • bridges the LIVE editor: MCP tools/call, ue_py remote Python, viewport screenshots</div>
    <div class="pill-note"><b>Unreal MCP:</b> the runner can also launch the editor with
    <code>-ModelContextProtocolStartServer -ModelContextProtocolPort=8765</code> so Arena agents drive the live editor over
    <code>http://localhost:8765/mcp</code> (the native UE 5.9 MCP endpoint).</div>
  </div>
  <div class="section-title"><h2>Registered runners</h2></div>
  <div class="card" style="overflow:auto">
    <table class="table">
      <thead><tr><th>Runner</th><th>Engine</th><th>Platform</th><th>Jobs done</th><th>Status</th><th>Last heartbeat</th></tr></thead>
      <tbody id="rn-body">loading…</tbody>
    </table>
  </div>`;
}

async function mountRunners() {
  const loadRunners = async () => {
    const runners = await api('/api/runners');
    $('#rn-body').innerHTML = runners.map((r) => `
      <tr>
        <td><b>${esc(r.name)}</b><div class="dim mono" style="font-size:11px">${r.id}</div></td>
        <td class="mono" style="font-size:12px">${esc(r.engineVersion)} ${r.enginePath ? `· ${esc(r.enginePath)}` : ''}</td>
        <td>${esc(r.platform)}</td>
        <td>${r.jobsDone}</td>
        <td><span class="status-pill ${r.status === 'online' ? 'succeeded' : 'canceled'}">${esc(r.status)}</span></td>
        <td>${fmtTime(r.lastHeartbeat)}</td>
      </tr>`).join('') || '<tr><td colspan="6" class="dim">No runners yet.</td></tr>';
    const s = await api('/api/settings');
    $('#mock-toggle').textContent = s.mockRunner ? '🟢 Mock runner: ON — click to disable' : '⚪ Mock runner: OFF — click to enable';
    $('#mock-toggle').onclick = async () => {
      await api('/api/settings', { method: 'POST', body: JSON.stringify({ mockRunner: !s.mockRunner }) });
      loadRunners();
    };
  };
  $('#rn-register').onclick = async () => {
    try {
      const r = await api('/api/runners/register', {
        method: 'POST',
        body: JSON.stringify({ name: $('#rn-name').value, enginePath: $('#rn-path').value, engineVersion: '5.9.0' }),
      });
      $('#rn-token-box').innerHTML = `<div class="pill-note"><b>Runner token — shown once.</b></div>
        <div class="keyreveal">${r.token}</div>
        <div class="dim" style="margin-top:6px">Runner id: <code>${r.id}</code> — pass to <code>ue-runner.js --token</code></div>`;
      toast(`Runner "${r.name}" registered`);
      loadRunners();
    } catch (e) { toast(e.message, true); }
  };
  await loadRunners();
}

function pagePlay(query) {
  return `
  <div class="section-title"><h2>Play — UE 5.9 in the browser</h2><span class="sub">WebAssembly + WebGPU builds (5.9 experimental) run right here</span></div>
  <div class="pill-note">UE 5.9 re-introduced web builds: package a C++ project (all projects generated here qualify) with
  <code>-targetplatform=Web</code> and the hub serves the result in this slot. Until a real runner uploads a build, the
  <code>web-ship</code> workflow drops a stand-in preview so you can see the full pipeline.</div>
  <div class="card">
    <div class="field"><label>Web build</label><select id="play-select">loading…</select></div>
    <iframe class="play-frame" id="play-frame" title="UE 5.9 web build"></iframe>
    <div class="btn-row" style="margin-top:12px"><a class="btn small" href="#/workflows">Run the web-ship workflow</a></div>
  </div>`;
}

async function mountPlay(query) {
  const builds = await api('/api/play');
  const sel = $('#play-select');
  sel.innerHTML = builds.map((b) => `<option value="${b.jobId}">${esc(b.name)} — ${fmtTime(b.createdAt)}</option>`).join('') || '<option value="">no builds yet</option>';
  const load = () => {
    const b = builds.find((x) => x.jobId === sel.value);
    $('#play-frame').src = b ? b.url : 'about:blank';
  };
  sel.onchange = load;
  const want = query.get('job');
  if (want && builds.some((b) => b.jobId === want)) sel.value = want;
  load();
}

function pageEditor() {
  return `
  <div class="section-title"><h2>Live Editor</h2><span class="sub">drive the REAL Unreal Editor 5.9 remotely — MCP tools, in-editor Python, viewport screenshots</span></div>
  <div class="pill-note">A runner with <code>--mcp-url</code> bridges to the editor on its machine:
  <b>Unreal MCP</b> (<code>http://localhost:8000/mcp</code>, streamable HTTP JSON-RPC) and <b>Python remote execution</b>
  (the <code>ue_py</code> UDP protocol). Requests below are queued to the hub, forwarded by the runner, and answered by the live editor.</div>

  <div class="section-title"><h2>Editor sessions</h2><span class="sub">runners reporting a live editor</span>
    <button class="btn small" id="ed-refresh">↻ refresh</button></div>
  <div class="grid cols-3" id="ed-sessions">loading…</div>

  <div class="section-title"><h2>Command console</h2><span class="sub">everything an agent can do in-editor</span></div>
  <div class="grid cols-2">
    <div class="card">
      <h3>Run Python in the editor</h3>
      <p class="dim" style="margin-bottom:8px">Executed inside the live editor via UE remote execution — full <code>unreal</code> module available.</p>
      <textarea class="mono" id="ed-py" style="min-height:130px">import unreal
print("hello from the Arena agent")
print("engine:", unreal.SystemLibrary.get_engine_version())</textarea>
      <div class="btn-row" style="margin-top:10px"><button class="btn primary" id="ed-run-py">▶ Run in editor</button></div>
    </div>
    <div class="card">
      <h3>Call an MCP tool</h3>
      <div class="field"><label>Tool</label><select id="ed-tool"><option value="">— run "discover" or "list tools" first —</option></select></div>
      <div class="field"><label>Arguments (JSON)</label><textarea class="mono" id="ed-args" style="min-height:80px">{}</textarea></div>
      <div class="btn-row">
        <button class="btn" id="ed-discover">🔍 Discover editor</button>
        <button class="btn" id="ed-list-tools">🧰 List tools</button>
        <button class="btn primary" id="ed-call-tool">⚡ Call tool</button>
        <button class="btn" id="ed-screenshot">📷 Screenshot</button>
      </div>
    </div>
  </div>

  <div id="ed-result"></div>

  <div class="section-title"><h2>Request history</h2><span class="sub">latest first</span></div>
  <div class="card" style="overflow:auto">
    <table class="table">
      <thead><tr><th>Request</th><th>Kind</th><th>Status</th><th>Runner</th><th>Time</th><th></th></tr></thead>
      <tbody id="ed-history">loading…</tbody>
    </table>
  </div>`;
}

function renderEditorResult(req) {
  const box = $('#ed-result');
  if (!box) return;
  const r = req.result || {};
  let media = '';
  const contents = (r.response && r.response.content) || (r.probe && r.probe.tools ? [] : []);
  for (const c of contents) {
    if (c.type === 'image') {
      media += `<img src="data:${c.mimeType || 'image/png'};base64,${c.data}" style="max-width:100%;border-radius:10px;border:1px solid var(--line);margin:10px 0" alt="editor capture"/>`;
    }
  }
  box.innerHTML = `
    <div class="section-title"><h2>Result — ${esc(req.kind)}</h2><span class="sub mono">${req.id} · ${esc(req.status)}</span></div>
    <div class="card">
      ${req.error ? `<div class="pill-note warn"><b>error:</b> ${esc(req.error)}</div>` : ''}
      ${media}
      <div class="terminal" style="max-height:300px">${esc(JSON.stringify(r, null, 2))}</div>
    </div>`;
}

async function mountEditor() {
  const loadSessions = async () => {
    const sessions = await api('/api/editor/sessions');
    $('#ed-sessions').innerHTML = sessions.map((s) => {
      const e = s.editor || {};
      return `
      <div class="card">
        <div class="card-top">
          <h3>${esc(s.runnerName)}</h3>
          <span class="status-pill ${e.online ? 'succeeded' : 'canceled'}">${e.online ? 'editor online' : 'no editor'}</span>
        </div>
        <div class="kv">
          <div class="k">MCP</div><div class="mono" style="font-size:12px">${esc(e.url || '—')}</div>
          <div class="k">protocol</div><div class="mono" style="font-size:12px">${esc(e.protocolVersion || '—')}</div>
          <div class="k">server</div><div class="mono" style="font-size:12px">${esc((e.serverInfo && e.serverInfo.name) || '—')} ${(e.serverInfo && e.serverInfo.version) || ''}</div>
          <div class="k">tools</div><div>${e.toolCount ?? (e.tools ? e.tools.length : '—')}</div>
          <div class="k">remote exec</div><div>${e.remoteExec && e.remoteExec.available ? '🟢 ue_py connected' : '—'}</div>
        </div>
      </div>`;
    }).join('') || '<div class="card"><p>No runners yet — register one in <a href="#/runners">Runners</a> and start <code>ue-runner.js --mcp-url</code>.</p></div>';
  };

  const loadHistory = async () => {
    const reqs = await api('/api/editor/requests');
    $('#ed-history').innerHTML = reqs.slice(0, 30).map((q) => `
      <tr>
        <td class="mono" style="font-size:11px">${q.id}</td>
        <td>${esc(q.kind)}</td>
        <td><span class="status-pill ${q.status}">${esc(q.status)}</span></td>
        <td class="mono" style="font-size:11px">${esc(q.runnerId || '—')}</td>
        <td>${fmtTime(q.createdAt)}</td>
        <td><button class="btn small" data-ed="${q.id}">View</button></td>
      </tr>`).join('') || '<tr><td colspan="6" class="dim">No editor requests yet.</td></tr>';
    $('#ed-history').querySelectorAll('button[data-ed]').forEach((b) => {
      b.onclick = async () => renderEditorResult(await api(`/api/editor/requests/${b.dataset.ed}`));
    });
    // fill tool select from the newest mcp-list-tools result
    const toolsReq = reqs.find((q) => q.kind === 'mcp-list-tools' && q.result && q.result.tools);
    if (toolsReq) {
      const sel = $('#ed-tool');
      const cur = sel.value;
      sel.innerHTML = toolsReq.result.tools.map((t) => `<option value="${esc(t.name)}">${esc(t.name)}</option>`).join('');
      if (cur) sel.value = cur;
    }
  };

  const send = async (kind, payload = {}) => {
    try {
      let req = await api('/api/editor/request', { method: 'POST', body: JSON.stringify({ kind, payload }) });
      toast(`editor request ${req.kind} queued`);
      // poll until done
      for (let i = 0; i < 40; i++) {
        await new Promise((r) => setTimeout(r, 750));
        req = await api(`/api/editor/requests/${req.id}`);
        if (['succeeded', 'failed', 'canceled'].includes(req.status)) break;
      }
      renderEditorResult(req);
      loadHistory();
      loadSessions();
    } catch (e) { toast(e.message, true); }
  };

  $('#ed-refresh').onclick = () => { loadSessions(); loadHistory(); };
  $('#ed-discover').onclick = () => send('discover');
  $('#ed-list-tools').onclick = () => send('mcp-list-tools');
  $('#ed-screenshot').onclick = () => send('screenshot');
  $('#ed-run-py').onclick = () => send('python', { code: $('#ed-py').value });
  $('#ed-call-tool').onclick = () => {
    let args = {};
    try { args = JSON.parse($('#ed-args').value || '{}'); } catch { return toast('arguments must be valid JSON', true); }
    send('mcp-call', { tool: $('#ed-tool').value, arguments: args });
  };

  loadSessions();
  loadHistory();
  setInterval(() => { if (location.hash.startsWith('#/editor')) loadSessions(); }, 5000);
}

function pageApi() {
  return `
  <div class="section-title"><h2>Agent API</h2><span class="sub">REST for Arena agents · Unreal MCP for the live editor</span></div>
  <div class="pill-note">Every Arena agent gets a workspace + API key and drives real UE 5.9 work over plain HTTP.
  Base URL: <code>${location.origin}</code> · auth header: <code>X-Workspace-Key</code> · runner header: <code>X-Runner-Token</code></div>

  <div class="card">
    <h3>Endpoints</h3>
    <div class="code">GET    /api/health                     liveness
GET    /api/engine                    UE 5.9 facts + download channels + MCP details
GET    /api/catalog                   templates, features, asset types, workflows

POST   /api/workspaces                {name, ownerType, description} → workspace + apiKey (once)
GET    /api/workspaces                list
DELETE /api/workspaces/:id
POST   /api/workspaces/:id/rotate-key

POST   /api/projects                  {workspaceId, name, template, features[]} → project
GET    /api/projects/:id              full file tree with contents
GET    /api/projects/:id/download     .zip (opens in UE 5.9)
POST   /api/assets                    {workspaceId, type, params} → asset pack
GET    /api/assets/:id/download       .zip

POST   /api/workflows/run             {workspaceId, template, params} → job
POST   /api/jobs                      {workspaceId, type, params, steps[]} → job
GET    /api/jobs/:id                  status + logs + artifacts
GET    /api/jobs/:id/download         .zip of artifacts

POST   /api/runners/register          {name, enginePath, engineVersion} → runner + token (once)
GET    /api/runner/jobs               (X-Runner-Token) poll next job
POST   /api/runner/jobs/:id/result    (X-Runner-Token) {status, logs[], artifacts[]}
GET    /api/play                      browser-runnable web builds

— live editor bridge (the REAL Unreal Editor, via runners) —
GET    /api/editor/sessions           runners reporting a live editor (MCP + ue_py status)
GET    /api/editor/kinds              request kinds: discover, mcp-list-tools, mcp-call, python, screenshot
POST   /api/editor/request            {kind, payload, runnerId?} → queued; runner forwards to the editor
GET    /api/editor/requests/:id       status + result (screenshot results carry base64 image content)</div>
  </div>

  <div class="grid cols-2">
    <div class="card">
      <h3>curl — generate a projectile project</h3>
      <div class="code">curl -X POST ${location.origin}/api/projects \\
  -H 'Content-Type: application/json' \\
  -H 'X-Workspace-Key: &lt;your-key&gt;' \\
  -d '{
    "workspaceId": "&lt;your-ws&gt;",
    "name": "PlasmaWars",
    "template": "projectile-arena",
    "features": ["mcp","python","niagara","web-target"]
  }'</div>
    </div>
    <div class="card">
      <h3>Python — arena agent client</h3>
      <div class="code">from examples.arena_agent import ArenaUEForge

forge = ArenaUEForge("${location.origin}", api_key="&lt;key&gt;", workspace="&lt;ws&gt;")
project = forge.generate_project("PlasmaWars", template="projectile-arena")
pack    = forge.generate_asset("projectile", name="PlasmaBolt", damage=40)
job     = forge.run_workflow("projectile-lab", name="balance-test")
forge.wait(job["id"])

# drive the LIVE Unreal Editor remotely:
forge.editor_discover()
forge.run_python_in_editor('import unreal\\nprint(unreal.SystemLibrary.get_engine_version())')
forge.call_editor_tool("EditorToolset.spawn_actor",
                       {"class": "ForgeProjectile", "location": [200, 0, 120]})
shot = forge.editor_screenshot()   # base64 PNG from the real viewport</div>
    </div>
  </div>

  <div class="section-title"><h2>Unreal MCP — native agent bridge</h2><span class="sub">UE 5.9 ships an MCP server in-editor</span></div>
  <div class="card">
    <p>UE 5.9's <b>ModelContextProtocol</b> plugin ("Unreal MCP") starts an HTTP MCP server inside the editor
    (<code>http://localhost:&lt;port&gt;/mcp</code>, port via <code>-ModelContextProtocolPort=N</code> or Editor Preferences → Plugins → Model Context Protocol).
    Connect any MCP-capable agent (Claude Code, Codex, Cursor, OpenCode…) to it and the agent gets the ~50 engine toolsets
    (Niagara, Geometry, Physics, Blueprint, Sequencer, PCG, Shell, Automation…). The hub's runner wires this up with:</p>
    <div class="code">// agent-side MCP config (generated by the engine too, via ModelContextProtocolEngine "WriteAll")
{
  "mcpServers": {
    "unreal": { "url": "http://localhost:8765/mcp" }
  }
}</div>
    <div class="pill-note"><b>Two layers, by design:</b> the hub REST API creates <i>workflows & artifacts</i> (projects, meshes, jobs);
    Unreal MCP drives the <i>live editor</i> on a runner. Arena agents can use either — or both.</div>
  </div>`;
}

function pageEngine() {
  return `
  <div class="section-title"><h2>Get Unreal Engine 5.9</h2><span class="sub">released 2026-12-10 · verified against engine source</span></div>
  <div class="grid cols-3">
    <div class="card">
      <div class="card-top"><h3>Epic Games Launcher</h3><span class="badge g">easiest</span></div>
      <p>Launcher → Unreal Engine → Library → <b>5.9.0</b> → Install. Watch the 5.9 known issue: installs from launcher &lt; 0.132.0 may include only Core Components — use a current launcher.</p>
    </div>
    <div class="card">
      <div class="card-top"><h3>GitHub source</h3><span class="badge">new public repo</span></div>
      <p>The <b>new</b> upstream since the Dec 10 2026 EULA — source distribution now allowed:</p>
      <div class="code" style="margin-top:8px">git clone --depth 1 --branch release \\
  https://github.com/UnrealEngine/UnrealEngine.git</div>
    </div>
    <div class="card">
      <div class="card-top"><h3>Developer Portal / Linux</h3><span class="badge v">subscribers</span></div>
      <p>Prebuilt Linux binaries from Epic's Linux download page, or via the Developer Portal for subscribers.</p>
    </div>
  </div>

  <div class="section-title"><h2>What 5.9 changes for agent workflows</h2></div>
  <div class="grid cols-2">
    <div class="card">
      <h3>🤖 Agent-native editor</h3>
      <p><b>Unreal MCP</b> (experimental) auto-starts with the editor and survives restarts; <b>Unreal Assistant</b> connects Claude Code / Codex / Cursor / OpenCode with deep links to modified nodes; <b>AllToolsets</b> is on by default; expanded <b>Python APIs</b> span Niagara, materials, physics, PCG, sequencer, UI and more.</p>
    </div>
    <div class="card">
      <h3>🌐 UE in the browser</h3>
      <p>Experimental <b>WebAssembly + WebGPU</b> export brings UE experiences to the web with no install (source build + C++, mobile renderer, Chrome best). That's exactly what the <a href="#/play">Play tab</a> hosts.</p>
    </div>
    <div class="card">
      <h3>📜 New license (2026-12-10)</h3>
      <p>Free-use revenue threshold raised $1M → <b>$10M</b>; engine source (including modified forks) may be distributed publicly with the EULA attached. Royalties unchanged: 5% after $1M (3.5% Launch Everywhere).</p>
    </div>
    <div class="card">
      <h3>🎨 Unreal Canvas + animation</h3>
      <p>In-editor generative canvas for images/meshes/video (BYO API keys), MetaHuman Animator automation, Guided Animation in Sequencer (NVIDIA Kimodo), experimental Gaussian splats, faster Nanite culling.</p>
    </div>
  </div>

  <div class="section-title"><h2>Sparse source snapshot (what this sandbox fetched)</h2></div>
  <div class="card">
    <p class="dim">Verified live from <code>github.com/UnrealEngine/UnrealEngine</code> @ <b>5.9.0 release</b> — <code>Build.version</code> reads
    Major 5 / Minor 9 / Patch 0, branch <code>UE5</code>. Reproduce the exact engine subset used to build this platform:</p>
    <div class="code" style="margin-top:10px">git clone --depth 1 --filter=blob:none --sparse \\
  https://github.com/UnrealEngine/UnrealEngine.git
cd UnrealEngine
git sparse-checkout set Engine/Build Engine/Config \\
  Engine/Plugins/Experimental/ModelContextProtocol \\
  Engine/Plugins/Experimental/Toolsets \\
  Engine/Plugins/Experimental/PythonScriptPlugin</div>
    <div class="pill-note warn"><b>Why not the whole engine here?</b> A full 5.9 tree is tens of GB and the editor needs a GPU + ~200 GB to build —
    impossible in a web sandbox, and unnecessary: the hub + runner split keeps real engine execution on real machines while this site stays fast.</div>
  </div>`;
}

// ---------- router ----------
const routes = {
  '/': { page: pageOverview, mount: mountOverview },
  '/workspaces': { page: pageWorkspaces, mount: mountWorkspaces },
  '/factory': { page: pageFactory, mount: mountFactory },
  '/studio': { page: pageStudio, mount: mountStudio },
  '/workflows': { page: pageWorkflows, mount: mountWorkflows },
  '/jobs': { page: pageJobs, mount: mountJobs },
  '/runners': { page: pageRunners, mount: mountRunners },
  '/editor': { page: pageEditor, mount: mountEditor },
  '/play': { page: pagePlay, mount: mountPlay },
  '/api': { page: pageApi },
  '/engine': { page: pageEngine },
};

async function render() {
  const hash = location.hash.replace(/^#/, '') || '/';
  const [routePath, qs] = hash.split('?');
  const route = routes[routePath] || routes['/'];
  document.querySelectorAll('#nav a').forEach((a) => {
    a.classList.toggle('active', a.dataset.route === routePath);
  });
  const query = new URLSearchParams(qs || '');
  app.innerHTML = typeof route.page === 'function' ? route.page(query) : route.page;
  if (route.mount) await route.mount(query);
}

window.addEventListener('hashchange', render);

// top status + initial load
(async function init() {
  try {
    const h = await api('/api/health');
    $('#top-status').innerHTML = `<span class="dot"></span> hub online · engine UE ${h.engine} · ${location.host}`;
  } catch {
    $('#top-status').innerHTML = `<span class="dot warn"></span> hub unreachable`;
  }
  render();
})();
