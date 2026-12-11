// Thin client for the Chordictionary REST API. Paths resolve from the app root, so they keep
// working when the page URL changes to /p/<id>.
export const ROOT = new URL('.', document.baseURI).href;

async function request(method, path, { body, key, signal } = {}) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (key) headers['X-Edit-Key'] = key;
  const r = await fetch(ROOT + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal });
  if (r.status === 204) return null;
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(data.error || `Request failed (${r.status})`), { status: r.status });
  return data;
}

export const api = {
  async available() {
    try {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 3000);
      const r = await request('GET', 'api/health', { signal: ctrl.signal });
      clearTimeout(t);
      return !!r?.ok;
    } catch {
      return false;
    }
  },
  create: (progression, forkedFrom = null) => request('POST', 'api/progressions', { body: { ...progression, forkedFrom } }),
  get: (id) => request('GET', `api/progressions/${encodeURIComponent(id)}`),
  update: (id, key, progression) => request('PUT', `api/progressions/${encodeURIComponent(id)}`, { body: progression, key }),
  remove: (id, key) => request('DELETE', `api/progressions/${encodeURIComponent(id)}`, { key }),
  canEdit: (id, key) => request('GET', `api/progressions/${encodeURIComponent(id)}/access`, { key }).then((r) => r.canEdit),
  rotateKey: (id, key) => request('POST', `api/progressions/${encodeURIComponent(id)}/rotate-key`, { key }),
  search: (q = '', offset = 0) => request('GET', `api/progressions?q=${encodeURIComponent(q)}&offset=${offset}&limit=20`),
};

export const progressionUrl = (id) => `${ROOT}p/${id}`;
