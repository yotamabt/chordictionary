// Host bridge for MCP Apps (protocol 2026-01-26): JSON-RPC 2.0 over postMessage with the chat host
// (Claude, ChatGPT, …). Falls back to ChatGPT's window.openai API if the standard handshake fails.

export const PROTOCOL_VERSION = '2026-01-26';

export function createBridge({ onToolInput, onToolResult, onContext, onTeardown } = {}) {
  let nextId = 1;
  const pending = new Map();
  let mode = 'mcp-apps'; // or 'openai' after fallback
  const post = (msg) => window.parent.postMessage(msg, '*');

  function request(method, params, timeout = 20000) {
    const id = nextId++;
    post({ jsonrpc: '2.0', id, method, params });
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      setTimeout(() => {
        if (pending.delete(id)) reject(new Error(`No answer from the chat app (${method})`));
      }, timeout);
    });
  }
  const notify = (method, params = {}) => post({ jsonrpc: '2.0', method, params });

  window.addEventListener('message', (e) => {
    if (e.source !== window.parent) return;
    const m = e.data;
    if (!m || m.jsonrpc !== '2.0') return;
    if (m.id != null && !m.method) { // a response to one of our requests
      const p = pending.get(m.id);
      if (!p) return;
      pending.delete(m.id);
      if (m.error) p.reject(new Error(m.error.message || 'Request failed'));
      else p.resolve(m.result);
      return;
    }
    switch (m.method) {
      case 'ui/notifications/tool-input': onToolInput?.(m.params?.arguments || {}); break;
      case 'ui/notifications/tool-input-partial': break;
      case 'ui/notifications/tool-result': onToolResult?.(m.params || {}); break;
      case 'ui/notifications/tool-cancelled': break;
      case 'ui/notifications/host-context-changed': onContext?.(m.params || {}); break;
      case 'ui/resource-teardown':
        onTeardown?.();
        if (m.id != null) post({ jsonrpc: '2.0', id: m.id, result: {} });
        break;
      default:
        if (m.id != null) post({ jsonrpc: '2.0', id: m.id, error: { code: -32601, message: `Method not found: ${m.method}` } });
    }
  });

  /** ChatGPT's own API, used only if the standard bridge does not answer. */
  function useOpenAI() {
    const oa = window.openai;
    if (!oa) return false;
    mode = 'openai';
    if (oa.theme) onContext?.({ theme: oa.theme, displayMode: oa.displayMode });
    if (oa.toolInput) onToolInput?.(oa.toolInput);
    if (oa.toolOutput) onToolResult?.({ structuredContent: oa.toolOutput });
    window.addEventListener('openai:set_globals', (e) => {
      const g = e.detail?.globals || {};
      if (g.theme) onContext?.({ theme: g.theme });
      if (g.toolOutput) onToolResult?.({ structuredContent: g.toolOutput });
    });
    return true;
  }

  return {
    get mode() { return mode; },

    /** Handshake: ui/initialize → host context; then ui/notifications/initialized. */
    async connect() {
      try {
        const result = await request('ui/initialize', {
          appInfo: { name: 'chordictionary-view', version: '1.0.0' },
          appCapabilities: { availableDisplayModes: ['inline', 'fullscreen'] },
          protocolVersion: PROTOCOL_VERSION,
        }, 4000);
        notify('ui/notifications/initialized');
        if (result?.hostContext) onContext?.(result.hostContext);
        return result;
      } catch (e) {
        if (useOpenAI()) return { hostContext: {} };
        throw e;
      }
    },

    async callTool(name, args) {
      if (mode === 'openai') {
        const r = await window.openai.callTool(name, args);
        return { structuredContent: r?.structuredContent ?? r, content: r?.content };
      }
      return request('tools/call', { name, arguments: args });
    },

    openLink(url) {
      if (mode === 'openai') return window.openai.openExternal?.({ href: url });
      return request('ui/open-link', { url }).catch(() => window.open(url, '_blank', 'noopener'));
    },

    sendMessage(text) {
      if (mode === 'openai') return window.openai.sendFollowUpMessage?.({ prompt: text });
      return request('ui/message', { role: 'user', content: [{ type: 'text', text }] });
    },

    requestDisplayMode(displayMode) {
      if (mode === 'openai') return window.openai.requestDisplayMode?.({ mode: displayMode });
      return request('ui/request-display-mode', { mode: displayMode });
    },

    sizeChanged(height) {
      if (mode === 'openai') return window.openai.notifyIntrinsicHeight?.(height);
      return notify('ui/notifications/size-changed', { height });
    },
  };
}
