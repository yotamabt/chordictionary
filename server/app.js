// Fastify app: REST API for progressions, MCP endpoint, public pages and static assets.
import Fastify from 'fastify';
import fastifyStatic from '@fastify/static';
import rateLimit from '@fastify/rate-limit';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { createStore, ID_RE } from './store.js';
import { registerMcpRoutes } from './mcp.js';
import { buildView } from './view.js';
import { loadIndex, progressionPage } from './page.js';
import { progressionToTrack } from '../js/model/progression.js';
import { trackToMidi } from '../js/model/midi.js';

const root = fileURLToPath(new URL('..', import.meta.url));

export const LIMITS = {
  read: { max: 300, timeWindow: '1 minute' },
  write: { max: 30, timeWindow: '1 minute' },
  mcp: { max: 120, timeWindow: '1 minute' },
};

/**
 * @param {object} opts
 * @param {import('mongodb').Db} opts.db
 * @param {string} opts.publicUrl  e.g. https://chords.example.com (no trailing slash)
 */
export async function buildApp({ db, publicUrl, logger = false, limits = LIMITS, trustProxy = false }) {
  // trustProxy only behind a reverse proxy: otherwise clients could fake X-Forwarded-For to dodge rate limits
  const app = Fastify({ logger, bodyLimit: 512 * 1024, trustProxy });
  const store = createStore(db);
  await store.init();
  const indexHtml = await loadIndex(join(root, 'index.html'));

  await app.register(rateLimit, { global: true, ...limits.read });

  app.setErrorHandler((err, req, reply) => {
    const status = err.statusCode && err.statusCode < 500 ? err.statusCode : 500;
    if (status === 500) req.log.error(err);
    reply.code(status).send({ error: status === 500 ? 'Something went wrong' : err.message });
  });

  // static assets: only the front-end folders, never server code or data
  await app.register(fastifyStatic, { root: join(root, 'css'), prefix: '/css/', decorateReply: false });
  await app.register(fastifyStatic, { root: join(root, 'js'), prefix: '/js/', decorateReply: false });
  const html = (reply, body) => reply.type('text/html; charset=utf-8').header('Cache-Control', 'no-cache').send(body);
  app.get('/', (req, reply) => html(reply, indexHtml));

  app.get('/p/:id', async (req, reply) => {
    const p = ID_RE.test(req.params.id) ? await store.get(req.params.id) : null;
    if (!p) return reply.code(404).type('text/html').send(indexHtml.replace('<head>', '<head>\n  <base href="../">'));
    return html(reply, progressionPage(indexHtml, p, `${publicUrl}/p/${p.id}`));
  });

  /* ------------------------------------------------------------ REST */

  const editKey = (req) => req.headers['x-edit-key'];
  const writeCfg = { config: { rateLimit: limits.write } };

  app.get('/api/health', async () => ({ ok: true }));

  app.get('/api/progressions', async (req) => store.search({ q: req.query.q, limit: req.query.limit, offset: req.query.offset }));

  app.post('/api/progressions', writeCfg, async (req, reply) => {
    const { forkedFrom = null, ...input } = req.body || {};
    const result = await store.create(input, { source: 'web', forkedFrom });
    return reply.code(201).send(result);
  });

  app.get('/api/progressions/:id', async (req, reply) => {
    const p = await store.get(req.params.id);
    return p || reply.code(404).send({ error: 'Progression not found' });
  });

  app.put('/api/progressions/:id', writeCfg, async (req) => store.update(req.params.id, editKey(req), req.body || {}));

  // does this edit key still grant access? (keys can be reset by anyone holding the current one)
  app.get('/api/progressions/:id/access', async (req) => {
    try {
      await store.verify(req.params.id, editKey(req));
      return { canEdit: true };
    } catch (e) {
      if (e.statusCode === 403) return { canEdit: false };
      throw e;
    }
  });

  app.post('/api/progressions/:id/rotate-key', writeCfg, async (req) => {
    const rotated = await store.rotateKey(req.params.id, editKey(req));
    return { editKey: rotated.editKey };
  });

  app.delete('/api/progressions/:id', writeCfg, async (req, reply) => {
    await store.remove(req.params.id, editKey(req));
    return reply.code(204).send();
  });

  app.get('/api/progressions/:id/midi', async (req, reply) => {
    const p = await store.get(req.params.id);
    if (!p) return reply.code(404).send({ error: 'Progression not found' });
    const bytes = trackToMidi(progressionToTrack(p), { tempo: p.tempo, sound: p.sound, title: p.title, drums: p.drums });
    const name = p.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'progression';
    return reply.type('audio/midi').header('Content-Disposition', `attachment; filename="${name}.mid"`).send(Buffer.from(bytes));
  });

  // v2 share links (#s=<id>) were imported with the same ids
  app.get('/api/share/:id', async (req, reply) => {
    const p = await store.get(req.params.id);
    return p || reply.code(404).send({ error: 'Not found' });
  });

  // the in-chat view for MCP hosts (Claude, ChatGPT…), built once at startup
  const view = await buildView();
  registerMcpRoutes(app, { store, publicUrl, rateLimit: limits.mcp, view });

  return app;
}
