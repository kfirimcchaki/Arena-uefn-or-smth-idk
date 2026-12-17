#!/usr/bin/env python3
"""arena_agent.py — client library for Arena.ai agents driving the Arena UE Forge hub.

Zero dependencies (stdlib only). Gives an agent everything it needs to create
real Unreal Engine 5.9 projects and assets remotely, run workflows, and fetch results.

    from arena_agent import ArenaUEForge

    forge = ArenaUEForge("http://localhost:3000", api_key="afk_...", workspace="ws_...")
    project = forge.generate_project("PlasmaWars", template="projectile-arena")
    pack    = forge.generate_asset("projectile", name="PlasmaBolt", damage=40)
    job     = forge.run_workflow("projectile-lab", name="balance-test")
    forge.wait(job["id"])
    forge.download_project(project["id"], "PlasmaWars-UE5.9.zip")
"""
from __future__ import annotations

import json
import time
import urllib.request
from pathlib import Path


class ArenaUEForge:
    def __init__(self, hub: str, api_key: str = "", workspace: str = "", timeout: float = 60.0):
        self.hub = hub.rstrip("/")
        self.api_key = api_key
        self.workspace = workspace
        self.timeout = timeout

    # ---- low level ----
    def _req(self, method: str, path: str, body: dict | None = None, raw: bool = False):
        data = json.dumps(body).encode() if body is not None else None
        req = urllib.request.Request(self.hub + path, data=data, method=method)
        req.add_header("Content-Type", "application/json")
        if self.api_key:
            req.add_header("X-Workspace-Key", self.api_key)
        with urllib.request.urlopen(req, timeout=self.timeout) as resp:
            payload = resp.read()
            return payload if raw else json.loads(payload or b"{}")

    # ---- workspaces ----
    def create_workspace(self, name: str, owner_type: str = "agent", description: str = "") -> dict:
        """Creates a workspace; the response contains the one-time API key."""
        ws = self._req("POST", "/api/workspaces", {"name": name, "ownerType": owner_type, "description": description})
        self.workspace = ws["id"]
        self.api_key = ws["apiKey"]
        return ws

    # ---- projects & assets ----
    def generate_project(self, name: str, template: str = "projectile-arena", features: list | None = None, description: str = "") -> dict:
        return self._req("POST", "/api/projects", {
            "workspaceId": self.workspace, "name": name, "template": template,
            "features": features or ["mcp", "python", "niagara"], "description": description,
        })

    def generate_asset(self, asset_type: str = "projectile", **params) -> dict:
        return self._req("POST", "/api/assets", {
            "workspaceId": self.workspace, "type": asset_type, "params": params,
        })

    def get_project(self, project_id: str) -> dict:
        return self._req("GET", f"/api/projects/{project_id}")

    def download_project(self, project_id: str, dest: str | Path) -> Path:
        data = self._req("GET", f"/api/projects/{project_id}/download", raw=True)
        dest = Path(dest)
        dest.write_bytes(data)
        return dest

    def download_asset(self, asset_id: str, dest: str | Path) -> Path:
        data = self._req("GET", f"/api/assets/{asset_id}/download", raw=True)
        dest = Path(dest)
        dest.write_bytes(data)
        return dest

    # ---- workflows & jobs ----
    def run_workflow(self, template: str = "projectile-lab", name: str = "run", **params) -> dict:
        res = self._req("POST", "/api/workflows/run", {
            "workspaceId": self.workspace, "template": template, "params": {"name": name, **params},
        })
        return res["job"]

    def create_job(self, job_type: str, **params) -> dict:
        return self._req("POST", "/api/jobs", {
            "workspaceId": self.workspace, "type": job_type, "params": params,
        })

    def job(self, job_id: str) -> dict:
        return self._req("GET", f"/api/jobs/{job_id}")

    def wait(self, job_id: str, poll: float = 1.5, timeout: float = 600.0) -> dict:
        deadline = time.time() + timeout
        while time.time() < deadline:
            j = self.job(job_id)
            if j["status"] in ("succeeded", "failed", "canceled"):
                return j
            time.sleep(poll)
        raise TimeoutError(f"job {job_id} did not finish in {timeout}s")

    def engine_info(self) -> dict:
        return self._req("GET", "/api/engine")


if __name__ == "__main__":
    import os, sys

    hub = os.environ.get("ARENA_UE_FORGE_HUB") or (sys.argv[1] if len(sys.argv) > 1 else "http://localhost:3000")
    forge = ArenaUEForge(hub)

    print("== Arena UE Forge demo agent ==")
    ws = forge.create_workspace("demo-agent", "agent", "arena_agent.py demo")
    print(f"workspace: {ws['id']}  key: {ws['apiKey'][:12]}…")

    project = forge.generate_project("PlasmaWars", template="projectile-arena",
                                     features=["mcp", "python", "niagara", "web-target"])
    print(f"project:   {project['name']} ({project['fileCount']} files, module {project['module']})")

    pack = forge.generate_asset("projectile", name="PlasmaBolt", damage=40, speed=4200)
    print(f"asset:     {pack['name']} ({pack['fileCount']} files, {pack['kind']})")

    job = forge.run_workflow("projectile-lab", name="agent-demo")
    done = forge.wait(job["id"])
    print(f"workflow:  {done['id']} -> {done['status']} ({len(done['artifacts'])} artifacts)")

    out = forge.download_project(project["id"], f"{project['module']}-UE5.9.zip")
    print(f"downloaded {out} ({out.stat().st_size} bytes) — open it in UE 5.9!")
