// MongoDB persistence for progressions. Documents are public; editing needs the edit key,
// which is only ever stored as a SHA-256 hash.
import { randomBytes, createHash, timingSafeEqual } from 'node:crypto';
import { validateProgression, summarize, ValidationError } from '../js/model/progression.js';

const ID_ALPHABET = 'abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const ID_RE = /^[A-Za-z0-9_-]{6,20}$/;

export class HttpError extends Error {
  constructor(statusCode, message) {
    super(message);
    this.statusCode = statusCode;
  }
}

function newId(len = 10) {
  const bytes = randomBytes(len);
  let s = '';
  for (const b of bytes) s += ID_ALPHABET[b % ID_ALPHABET.length];
  return s;
}
const newKey = () => randomBytes(24).toString('base64url');
const hashKey = (key) => createHash('sha256').update(String(key)).digest();

function keyMatches(doc, key) {
  if (!doc.editKeyHash || !key || typeof key !== 'string' || key.length > 100) return false;
  const a = hashKey(key);
  const b = Buffer.from(doc.editKeyHash.buffer ?? doc.editKeyHash);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Public shape of a stored progression (never includes the key hash). */
export function publicView(doc) {
  const { _id, editKeyHash, ...rest } = doc;
  return { id: _id, editable: !!editKeyHash, ...rest };
}

/** Compact listing shape. */
export function listView(doc) {
  return {
    id: doc._id, title: doc.title, chords: doc.chords, key: doc.key, tempo: doc.tempo,
    meter: doc.meter ?? `${doc.beatsPerBar ?? 4}/4`, bars: doc.bars, tags: doc.tags, updatedAt: doc.updatedAt,
  };
}

export function createStore(db) {
  const col = db.collection('progressions');

  return {
    collection: col,

    async init() {
      await col.createIndex({ listed: 1, updatedAt: -1 });
      await col.createIndex({ forkedFrom: 1 }, { sparse: true });
      await col.createIndex(
        { title: 'text', tags: 'text', chords: 'text', description: 'text' },
        { name: 'search', weights: { title: 6, tags: 4, chords: 2, description: 1 } },
      );
    },

    async create(input, { source = 'web', forkedFrom = null } = {}) {
      const p = validateProgression(input);
      if (forkedFrom !== null && !ID_RE.test(forkedFrom)) throw new ValidationError('forkedFrom is not a valid id');
      const editKey = newKey();
      const now = new Date();
      const doc = {
        ...p, ...summarize(p), source, createdAt: now, updatedAt: now, editKeyHash: hashKey(editKey),
        ...(forkedFrom ? { forkedFrom } : {}),
      };
      for (let attempt = 0; ; attempt++) {
        try {
          doc._id = newId();
          await col.insertOne(doc);
          break;
        } catch (e) {
          if (e.code !== 11000 || attempt > 4) throw e; // duplicate id: try another
        }
      }
      return { progression: publicView(doc), editKey };
    },

    async get(id) {
      if (!ID_RE.test(String(id))) return null;
      const doc = await col.findOne({ _id: id });
      return doc ? publicView(doc) : null;
    },

    /** Replace or patch fields. `patch` is merged over the stored progression, then re-validated. */
    async update(id, key, patch) {
      if (!ID_RE.test(String(id))) throw new HttpError(404, 'Progression not found');
      const doc = await col.findOne({ _id: id });
      if (!doc) throw new HttpError(404, 'Progression not found');
      if (!keyMatches(doc, key)) throw new HttpError(403, 'Wrong or missing edit key');
      const current = {
        title: doc.title, description: doc.description, tags: doc.tags, listed: doc.listed, tempo: doc.tempo,
        sound: doc.sound, grid: doc.grid, bars: doc.bars, events: doc.events,
        ...(doc.meters ? { meters: doc.meters } : { beatsPerBar: doc.beatsPerBar }),
        drums: doc.drums,
      };
      const p = validateProgression({ ...current, ...patch });
      const set = { ...p, ...summarize(p), updatedAt: new Date() };
      await col.updateOne({ _id: id }, { $set: set });
      return publicView({ ...doc, ...set });
    },

    /** Check an edit key without changing anything. */
    async verify(id, key) {
      if (!ID_RE.test(String(id))) throw new HttpError(404, 'Progression not found');
      const doc = await col.findOne({ _id: id });
      if (!doc) throw new HttpError(404, 'Progression not found');
      if (!keyMatches(doc, key)) throw new HttpError(403, 'Wrong or missing edit key');
      return publicView(doc);
    },

    /** Replace the edit key: every older edit link stops working. Returns the new key. */
    async rotateKey(id, key) {
      const p = await this.verify(id, key);
      const editKey = newKey();
      const res = await col.updateOne(
        { _id: id, editKeyHash: hashKey(key) }, // only if nobody rotated it in the meantime
        { $set: { editKeyHash: hashKey(editKey), keyRotatedAt: new Date() } },
      );
      if (!res.modifiedCount) throw new HttpError(409, 'The edit key changed while you were doing this, try again');
      return { progression: p, editKey };
    },

    async remove(id, key) {
      if (!ID_RE.test(String(id))) throw new HttpError(404, 'Progression not found');
      const doc = await col.findOne({ _id: id }, { projection: { editKeyHash: 1 } });
      if (!doc) throw new HttpError(404, 'Progression not found');
      if (!keyMatches(doc, key)) throw new HttpError(403, 'Wrong or missing edit key');
      await col.deleteOne({ _id: id });
    },

    /** Public library: listed progressions, text search or most recently updated. */
    async search({ q = '', limit = 20, offset = 0 } = {}) {
      const lim = Math.min(50, Math.max(1, Number(limit) || 20));
      const off = Math.min(1000, Math.max(0, Number(offset) || 0));
      const query = String(q).trim().slice(0, 100);
      const filter = { listed: true };
      let cursor;
      if (query) {
        filter.$text = { $search: query };
        cursor = col.find(filter, { projection: { score: { $meta: 'textScore' } } })
          .sort({ score: { $meta: 'textScore' }, updatedAt: -1 });
      } else {
        cursor = col.find(filter).sort({ updatedAt: -1 });
      }
      const docs = await cursor.skip(off).limit(lim + 1).toArray();
      return { items: docs.slice(0, lim).map(listView), nextOffset: docs.length > lim ? off + lim : null };
    },
  };
}
