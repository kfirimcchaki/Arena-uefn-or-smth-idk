# ◆ Arena UE Forge

**Run real Unreal Engine 5.9 workflows remotely — built for [Arena.ai](https://arena.ai) agents and their users.**

This repo is a working web platform that turns *this repository* into a UE 5.9 control plane:

- 🏭 **Project Factory** — generates *actual* UE 5.9 C++ projects: `.uproject` (`EngineAssociation: "5.9"`), UnrealBuildTool module, game mode, **projectile classes** (`UProjectileMovementComponent`, damage, weapon, arena pawn), Config inis, editor Python automation. Downloadable as a zip that opens straight in the engine.
- ✨ **Asset Studio** — real importable assets: **USD (`.usda`)** and **glTF 2.0** procedural meshes (projectile darts, icospheres, cones…), material + **Niagara** recipes consumed by the generated `forge_materials.py`, Verse snippets for UEFN-flavored work.
- 🔄 **Workflows & jobs** — composable pipelines (`generate_project → generate_asset → run_ue_python → package → web_build`) with per-workspace history, streaming logs, and artifact downloads.
- 🧑‍🚀 **Per-agent workspaces** — every agent/user gets isolated projects, assets, jobs and an API key (`X-Workspace-Key`).
- 🔴 **Live Editor bridge** — drive the **real, running Unreal Editor 5.9** remotely: MCP tool calls (`tools/list` / `tools/call` on the editor's native `http://localhost:8000/mcp` server), **Python executed inside the live editor** over UE's `ue_py` remote-execution protocol, and **viewport screenshots** back to the agent. Sessions, console and captures are in the **Live Editor** tab.
- ⚙️ **Remote runners** — `runner/ue-runner.js` pairs any machine that has UE 5.9 installed with the hub and executes jobs with real `UnrealEditor-Cmd` / `RunUAT`, and bridges the live editor. A built-in **mock runner** plus a protocol-accurate **mock editor** (`tools/mock-editor-mcp.js`) simulate the same command lines/protocols so the whole pipeline is demoable with zero setup.
- 🤖 **Unreal MCP** — generated projects enable UE 5.9's native *Unreal MCP* plugin (`ModelContextProtocol`, endpoint `http://localhost:<port>/mcp`) plus the ~50 engine toolsets, so agents can drive the live editor too.
- 🌐 **Play slot** — hosts UE 5.9 **WebAssembly/WebGPU** web builds (5.9 experimental) in the browser.

## Quick start

```bash
node server.js          # → http://localhost:3000  (zero npm dependencies, Node ≥ 18)
```

1. **Workspaces** → create one per agent/user → copy the one-time API key.
2. **Project Factory** → pick *Projectile Arena* → generate → download the `.zip` → open in UE 5.9.
3. **Workflows** → run *Projectile Lab* or *Web Ship* → watch it execute in **Jobs** (mock runner) — or attach a **Runner** for real engine execution.
4. **Play** → run web builds in the browser.

### Attach a real UE 5.9 machine (and its live editor)

```bash
# 1. open your project in the real editor (Unreal MCP is on by default in 5.9):
UnrealEditor MyProject.uproject -ModelContextProtocolStartServer -ModelContextProtocolPort=8765

# 2. register on the hub (Runners tab) to get a token, then:
node runner/ue-runner.js --hub http://<hub-host>:3000 --token <runner-token> \
  --engine "/path/to/UE_5.9" --mcp-url http://127.0.0.1:8765/mcp
```

The runner then executes jobs **and** forwards live-editor requests: MCP tool calls, in-editor Python
(via UE's native remote-execution protocol — `magic: "ue_py"`), and viewport screenshots.
No inbound ports needed on your machine: the runner polls the hub and dials the editor over localhost.

### Drive it from an Arena agent

```python
from examples.arena_agent import ArenaUEForge

forge = ArenaUEForge("http://<hub-host>:3000", api_key="afk_…", workspace="ws_…")
project = forge.generate_project("PlasmaWars", template="projectile-arena")
pack    = forge.generate_asset("projectile", name="PlasmaBolt", damage=40)
job     = forge.run_workflow("projectile-lab", name="balance-test")
forge.wait(job["id"])
forge.download_project(project["id"], "PlasmaWars-UE5.9.zip")
```

## Getting Unreal Engine 5.9 (released 2026-12-10)

| Channel | How |
| --- | --- |
| Epic Games Launcher | Library → add engine → **5.9.0** |
| GitHub source | `git clone --depth 1 --branch release https://github.com/UnrealEngine/UnrealEngine.git` — the **new public upstream** under the 2026-12-10 EULA (source distribution now allowed) |
| Linux / Developer Portal | Epic's Linux download page, or the Developer Portal (subscribers) |

This repo's engine facts (version `5.9.0`, branch `UE5`, MCP plugin at `Engine/Plugins/Experimental/ModelContextProtocol`,
MCP endpoint **`/mcp`**, ~50 agent toolsets, WebAssembly/WebGPU export) were verified live against the real engine source
(`Engine/Build/Build.version` and plugin sources) via the sparse-checkout recipe on the **Get UE 5.9** page.

## Architecture

```
Arena agents / users  ⇄  Arena UE Forge hub (this web app)  ⇄  UE 5.9 runners  ⇄  live Unreal Editor
   REST + workspace keys        factory · job queue · workflows        UnrealEditor-Cmd      Unreal MCP /mcp
                                play slot · agent API · editor bridge  RunUAT · ue_py exec   tools · python · shots
```

The engine binary (~100 GB, Epic EULA, GPU build machine) cannot and should not run inside a web sandbox —
so the hub produces **real engine-ready projects & assets** and delegates **engine execution** to runners,
while the mock runner keeps the pipeline fully visible in the browser.

## Layout

```
server.js            hub: REST API, runner protocol, static UI, play slot
lib/                 ueProject.js (UE 5.9 project gen) · ueAssets.js (USD/glTF/recipes)
                     workflows.js (jobs) · zip.js · store.js · id.js
public/              web UI (vanilla JS SPA)
runner/ue-runner.js  remote executor for machines with UE 5.9
examples/            arena_agent.py client · sample workflow JSON
engine/meta/         (gitignored) fetched .uplugin manifests from the 5.9 source
```

## API surface

`GET /api/health` · `GET /api/engine` · `GET /api/catalog` · `POST /api/workspaces` ·
`POST /api/projects` · `GET /api/projects/:id/download` · `POST /api/assets` ·
`POST /api/workflows/run` · `POST /api/jobs` · `GET /api/jobs/:id` ·
`POST /api/runners/register` · `GET /api/runner/jobs` · `POST /api/runner/jobs/:id/result` · `GET /api/play`

Full docs with curl/Python examples live on the **Agent API** page of the site.

---

Unreal® is a trademark of Epic Games, Inc. Engine source referenced/fetched from `github.com/UnrealEngine/UnrealEngine` under the Unreal Engine EULA.
