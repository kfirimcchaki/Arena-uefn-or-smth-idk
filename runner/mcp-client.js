// mcp-client.js — faithful client for UE 5.9's Unreal MCP server (ModelContextProtocol plugin).
// Protocol facts taken from the real 5.9 source (ModelContextProtocolServer.cpp / Utils.h / Version.h):
//   - streamable HTTP at <base>/mcp : POST (JSON-RPC), GET (SSE), DELETE (end session)
//   - headers: Mcp-Session-Id, Mcp-Protocol-Version
//   - methods: initialize, notifications/initialized, ping, tools/list, tools/call,
//              resources/list, resources/read
//   - protocol versions: 2024-11-05, 2025-06-18, 2025-11-25, 2026-07-28 (default "2025-11-25")

const PROTOCOL_VERSION = '2025-11-25';

export class McpClient {
  constructor(baseUrl, { clientName = 'arena-ue-forge-runner', clientVersion = '1.0.0' } = {}) {
    this.baseUrl = String(baseUrl).replace(/\/$/, '');
    this.clientName = clientName;
    this.clientVersion = clientVersion;
    this.sessionId = null;
    this.negotiatedVersion = null;
    this.serverInfo = null;
    this.capabilities = null;
    this._id = 0;
  }

  _headers(extra = {}) {
    const h = {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      // The real server allowlists localhost origins; harmless for non-browser clients.
      Origin: 'http://localhost',
      ...extra,
    };
    if (this.sessionId) h['Mcp-Session-Id'] = this.sessionId;
    if (this.negotiatedVersion) h['Mcp-Protocol-Version'] = this.negotiatedVersion;
    return h;
  }

  // Parse a response body that may be plain JSON or an SSE stream (data: lines).
  static parseBody(text, contentType = '') {
    if (contentType.includes('text/event-stream')) {
      const messages = [];
      for (const line of text.split(/\r?\n/)) {
        if (line.startsWith('data:')) {
          const payload = line.slice(5).trim();
          if (payload) {
            try { messages.push(JSON.parse(payload)); } catch { /* partial event */ }
          }
        }
      }
      return messages.length === 1 ? messages[0] : messages;
    }
    return JSON.parse(text || '{}');
  }

  async rpc(method, params = {}, { notification = false, id = null } = {}) {
    const body = notification
      ? { jsonrpc: '2.0', method, params }
      : { jsonrpc: '2.0', id: id ?? ++this._id, method, params };
    const res = await fetch(this.baseUrl, {
      method: 'POST',
      headers: this._headers(),
      body: JSON.stringify(body),
    });
    const sessionHeader = res.headers.get('mcp-session-id');
    if (sessionHeader && !this.sessionId) this.sessionId = sessionHeader;
    const text = await res.text();
    if (!res.ok && !text) throw new Error(`MCP ${method} -> HTTP ${res.status}`);
    const msg = McpClient.parseBody(text, res.headers.get('content-type') || '');
    if (notification) return null;
    const single = Array.isArray(msg) ? msg.find((m) => m && m.id === body.id) || msg[msg.length - 1] : msg;
    if (single && single.error) {
      const e = new Error(single.error.message || `MCP error ${single.error.code}`);
      e.code = single.error.code;
      e.data = single.error.data;
      throw e;
    }
    return single ? single.result : null;
  }

  async initialize() {
    const result = await this.rpc('initialize', {
      protocolVersion: PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: this.clientName, version: this.clientVersion },
    });
    this.negotiatedVersion = (result && result.protocolVersion) || PROTOCOL_VERSION;
    this.serverInfo = (result && result.serverInfo) || null;
    this.capabilities = (result && result.capabilities) || null;
    await this.rpc('notifications/initialized', {}, { notification: true });
    return result;
  }

  async ping() {
    return this.rpc('ping', {});
  }

  async listTools(cursor = null) {
    const result = await this.rpc('tools/list', cursor ? { cursor } : {});
    return result && result.tools ? result.tools : [];
  }

  async listAllTools() {
    let tools = [];
    let cursor = null;
    do {
      const result = await this.rpc('tools/list', cursor ? { cursor } : {});
      tools = tools.concat((result && result.tools) || []);
      cursor = result && result.nextCursor ? result.nextCursor : null;
    } while (cursor);
    return tools;
  }

  async callTool(name, args = {}) {
    return this.rpc('tools/call', { name, arguments: args });
  }

  async close() {
    if (this.sessionId) {
      try {
        await fetch(this.baseUrl, { method: 'DELETE', headers: this._headers() });
      } catch { /* editor may be gone */ }
    }
    this.sessionId = null;
  }

  /** Full health probe: initialize + optional tool listing. */
  async probe({ withTools = false } = {}) {
    const init = await this.initialize();
    const probe = {
      online: true,
      url: this.baseUrl,
      protocolVersion: this.negotiatedVersion,
      serverInfo: this.serverInfo,
      capabilities: this.capabilities,
      sessionId: this.sessionId,
    };
    if (withTools) {
      const tools = await this.listAllTools();
      probe.tools = tools;
      probe.toolCount = tools.length;
    }
    return probe;
  }
}
