#!/usr/bin/env python3
"""remote_exec.py — execute Python inside a LIVE Unreal Editor via UE's native
Python Remote Execution protocol (PythonScriptPlugin).

Protocol implemented faithfully from the real UE 5.9 source
(Engine/Plugins/Experimental/PythonScriptPlugin/.../PythonScriptRemoteExecution.cpp):

  * JSON messages: {"magic": "ue_py", "version": 1, "type": ..., "source": ..., "dest": ..., "data": {...}}
  * UDP multicast control channel (default group 239.0.0.1:6766):
      - we broadcast  "ping"
      - editor answers "ping" (we learn its node id from "source")
      - we broadcast  "open_connection" with data {"command_ip", "command_port"}
      - the EDITOR connects out to OUR TCP command endpoint
  * TCP command channel (editor dialed us):
      - we send   {"type":"command","data":{"command": <python>, "unattended": true, "exec_mode": "execute_file"}}
      - editor replies {"type":"command_result","data":{"success": bool, "result": str, "output": [{"type","output"}]}}
      - we send   {"type":"close_connection"} when done

Usage:
  python3 remote_exec.py --code "print('hello from the real editor')"
  python3 remote_exec.py --file script.py --timeout 30
  python3 remote_exec.py --discover-only

Stdout: one JSON object {"success": ..., "result": ..., "output": [...], "editor": {...}}
Exit code 0 on success, 1 on failure, 2 on no editor found.
"""
from __future__ import annotations

import argparse
import json
import socket
import struct
import sys
import threading
import time
import uuid

PROTOCOL_MAGIC = "ue_py"
PROTOCOL_VERSION = 1
DEFAULT_GROUP = ("239.0.0.1", 6766)


def make_message(msg_type: str, source: str, dest: str = "", data: dict | None = None) -> bytes:
    return json.dumps({
        "magic": PROTOCOL_MAGIC,
        "version": PROTOCOL_VERSION,
        "type": msg_type,
        "source": source,
        "dest": dest,
        "data": data or {},
    }).encode("utf-8")


def parse_message(raw: bytes) -> dict | None:
    try:
        msg = json.loads(raw.decode("utf-8", errors="replace"))
    except Exception:  # noqa: BLE001
        return None
    if not isinstance(msg, dict):
        return None
    if msg.get("magic") != PROTOCOL_MAGIC or msg.get("version") != PROTOCOL_VERSION:
        return None
    return msg


class RemoteExecClient:
    def __init__(self, group=DEFAULT_GROUP, timeout=10.0, verbose=False):
        self.group = group
        self.timeout = timeout
        self.verbose = verbose
        self.node_id = f"arena-forge-{uuid.uuid4().hex[:12]}"
        self.editor_node = None
        self.editor_info = {}

    def _log(self, *a):
        if self.verbose:
            print("[remote_exec]", *a, file=sys.stderr)

    def _udp_socket(self) -> socket.socket:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        # Ephemeral source port: replies come back to the sender (and multicast
        # group traffic is still delivered via the membership below).
        s.bind(("0.0.0.0", 0))
        try:
            mreq = struct.pack("=4s4s", socket.inet_aton(self.group[0]), socket.inet_aton("0.0.0.0"))
            s.setsockopt(socket.IPPROTO_IP, socket.IP_ADD_MEMBERSHIP, mreq)
        except OSError as exc:
            self._log("multicast join failed (unicast fallback):", exc)
        s.settimeout(0.4)
        return s

    def discover(self) -> bool:
        """Broadcast pings until a live editor answers."""
        udp = self._udp_socket()
        deadline = time.time() + self.timeout
        ping = make_message("ping", self.node_id)
        try:
            while time.time() < deadline and not self.editor_node:
            # nolint
                try:
                    udp.sendto(ping, self.group)
                except OSError:
                    udp.sendto(ping, (self.group[0], self.group[1]))
                end = time.time() + 0.4
                while time.time() < end and not self.editor_node:
                    try:
                        raw, addr = udp.recvfrom(65536)
                    except socket.timeout:
                        break
                    msg = parse_message(raw)
                    if msg and msg.get("type") == "ping" and msg.get("source") != self.node_id:
                        self.editor_node = msg["source"]
                        self.editor_info = {"node": self.editor_node, "addr": list(addr), **(msg.get("data") or {})}
                        self._log("found editor", self.editor_node, "at", addr)
        finally:
            udp.close()
        return bool(self.editor_node)

    def execute(self, code: str, exec_mode: str = "execute_file") -> dict:
        """Run Python code in the discovered editor. Returns {success, result, output, editor}."""
        if not self.editor_node and not self.discover():
            return {"success": False, "result": "no live editor found (remote execution not enabled?)",
                    "output": [], "editor": None}

        # Command endpoint: a TCP server the EDITOR dials into.
        tcp = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        tcp.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        tcp.bind(("0.0.0.0", 0))
        tcp.listen(1)
        host = "127.0.0.1"  # editor is co-located; loopback is always reachable
        port = tcp.getsockname()[1]
        self._log(f"command endpoint {host}:{port}, inviting editor {self.editor_node}")

        udp = self._udp_socket()
        open_msg = make_message("open_connection", self.node_id, self.editor_node,
                                {"command_ip": host, "command_port": port})
        for _ in range(3):
            try:
                udp.sendto(open_msg, self.group)
            except OSError:
                udp.sendto(open_msg, (self.group[0], self.group[1]))
            time.sleep(0.05)
        udp.close()

        tcp.settimeout(self.timeout)
        try:
            conn, addr = tcp.accept()
        except socket.timeout:
            tcp.close()
            return {"success": False, "result": f"editor {self.editor_node} did not open the command channel",
                    "output": [], "editor": self.editor_info}

        self._log("editor connected from", addr)
        conn.settimeout(self.timeout)
        result_payload = None
        try:
            cmd = make_message("command", self.node_id, self.editor_node, {
                "command": code,
                "unattended": True,
                "exec_mode": exec_mode,  # execute_file | execute_statement | evaluate_statement
            })
            conn.sendall(cmd)

            buf = b""
            deadline = time.time() + self.timeout
            while time.time() < deadline:
                try:
                    chunk = conn.recv(65536)
                except socket.timeout:
                    break
                if not chunk:
                    break
                buf += chunk
                # one JSON message per Send() from the editor; tolerate partials
                while buf:
                    decoder = json.JSONDecoder()
                    try:
                        text = buf.decode("utf-8", errors="replace").lstrip()
                        obj, end = decoder.raw_decode(text)
                    except Exception:  # noqa: BLE001 — incomplete JSON, keep buffering
                        break
                    consumed = len(buf) - len(text) + len(text[:end].encode("utf-8", errors="ignore"))
                    # approximate consumed bytes; simpler: accept first message and stop
                    msg = obj if isinstance(obj, dict) else None
                    if msg and msg.get("magic") == PROTOCOL_MAGIC:
                        if msg.get("type") == "command_result":
                            result_payload = msg.get("data") or {}
                            buf = b""
                            break
                    buf = b""
                    break
                if result_payload is not None:
                    break

            try:
                conn.sendall(make_message("close_connection", self.node_id, self.editor_node))
            except OSError:
                pass
        finally:
            conn.close()
            tcp.close()

        if result_payload is None:
            return {"success": False, "result": "no command_result received", "output": [], "editor": self.editor_info}

        return {
            "success": bool(result_payload.get("success")),
            "result": result_payload.get("result", ""),
            "output": result_payload.get("output", []),
            "editor": self.editor_info,
        }


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--code", help="Python code to execute in the live editor")
    ap.add_argument("--file", help="Python file to execute in the live editor")
    ap.add_argument("--group", default=f"{DEFAULT_GROUP[0]}:{DEFAULT_GROUP[1]}", help="UDP multicast group ip:port")
    ap.add_argument("--timeout", type=float, default=15.0)
    ap.add_argument("--exec-mode", default="execute_file",
                    choices=["execute_file", "execute_statement", "evaluate_statement"])
    ap.add_argument("--discover-only", action="store_true")
    ap.add_argument("--verbose", action="store_true")
    args = ap.parse_args()

    ip, _, port = args.group.partition(":")
    client = RemoteExecClient(group=(ip, int(port or DEFAULT_GROUP[1])), timeout=args.timeout, verbose=args.verbose)

    if args.discover_only:
        ok = client.discover()
        print(json.dumps({"success": ok, "editor": client.editor_info if ok else None}))
        sys.exit(0 if ok else 2)

    code = args.code
    if args.file:
        with open(args.file, encoding="utf-8") as fh:
            code = fh.read()
    if not code:
        ap.error("--code or --file required")

    out = client.execute(code, exec_mode=args.exec_mode)
    print(json.dumps(out))
    sys.exit(0 if out["success"] else (2 if out["editor"] is None else 1))


if __name__ == "__main__":
    main()
