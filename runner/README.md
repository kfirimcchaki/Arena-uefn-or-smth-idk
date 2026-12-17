# UE Runner

The **runner** pairs any machine that has Unreal Engine 5.9 installed with the Arena UE Forge hub
and executes queued jobs for real.

## 1. Get Unreal Engine 5.9

- **Epic Games Launcher** → Library → add engine → **5.9.0**
- **Source** (public since the 2026-12-10 EULA):
  `git clone --depth 1 --branch release https://github.com/UnrealEngine/UnrealEngine.git`
  then build per Epic's Linux/Windows instructions.
- Prebuilt Linux: Epic's Linux download page.

## 2. Register the runner on the hub

Web UI → **Runners** → *Register a real UE 5.9 runner* → copy the one-time token.

Or via API:

```bash
curl -X POST $HUB/api/runners/register \
  -H 'Content-Type: application/json' \
  -d '{"name":"my-ue59-box","enginePath":"/opt/UnrealEngine-5.9","engineVersion":"5.9.0"}'
```

## 3. Start the runner

```bash
node ue-runner.js --hub https://<hub-host> --token <runner-token> \
  --engine "/path/to/UE_5.9" --workdir ./runner-work
```

Flags:

| Flag | Meaning |
| --- | --- |
| `--hub` | hub base URL |
| `--token` | runner token from registration |
| `--engine` | UE 5.9 install root (contains `Engine/Binaries/...`) |
| `--workdir` | where project trees are materialized (default `./runner-work`) |
| `--once` | process a single job then exit (CI mode) |
| `--mock` | simulate execution without an engine (dry run) |

## What it executes

| Job step | Command |
| --- | --- |
| `generate_project` / `generate_asset` | writes the hub-generated file tree to disk |
| `run_ue_python` | `UnrealEditor-Cmd <proj>.uproject -run=pythonscript -script=... -stdout -unattended -nosplash` |
| `package` | `RunUAT BuildCookRun -platform=... -clientconfig=Shipping -build -cook -stage -pak` |
| `web_build` | `RunUAT BuildCookRun -targetplatform=Web ...` — UE 5.9 experimental WebAssembly/WebGPU export; uploads `index.html` to the hub Play slot |

## Unreal MCP + live editor bridge

To let Arena agents drive the *live* editor on this machine, launch it with the native UE 5.9 MCP server
(the plugin auto-starts by default on port 8000; force it with):

```bash
UnrealEditor <proj>.uproject -ModelContextProtocolStartServer -ModelContextProtocolPort=8765
```

Then start the runner with `--mcp-url http://127.0.0.1:8765/mcp` (default `http://127.0.0.1:8000/mcp`).
The runner bridges **live editor requests** from the hub to the editor:

| Request kind | Channel to the real editor |
| --- | --- |
| `discover` | MCP `initialize` + `tools/list`, plus `ue_py` remote-exec discovery |
| `mcp-list-tools` | MCP `tools/list` — the real ~50 toolsets (Niagara, Geometry, Physics, Blueprint, Sequencer, Shell, …) |
| `mcp-call` | MCP `tools/call` — anything an agent can do in-editor |
| `python` | UE Python remote execution (UDP `magic: "ue_py"` → TCP command channel) — full `unreal` module |
| `screenshot` | viewport/scene-capture MCP tools — image content returned to the agent |

All traffic is outbound from your machine (runner polls the hub, dials the editor on localhost) —
no firewall changes needed.

### No real editor handy?

```bash
node tools/mock-editor-mcp.js --port 8000        # protocol-accurate test double
node runner/ue-runner.js --hub <hub> --token <token> --mcp-url http://127.0.0.1:8000/mcp
```
