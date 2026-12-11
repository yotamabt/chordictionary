// One-off: import v2 share links (data/shares/<id>.json) into MongoDB, keeping their ids so
// old #s=<id> links keep working. Imported loops have no edit key: they are read-only
// (opening one and editing it saves a copy).
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MongoClient } from 'mongodb';
import { readPayload } from '../js/model/share.js';
import { decodeTrack } from '../js/model/track.js';
import { validateProgression, summarize, trackToProgression } from '../js/model/progression.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const dir = process.env.DATA_DIR || join(root, 'data', 'shares');
const client = await MongoClient.connect(process.env.MONGO_URL || 'mongodb://127.0.0.1:27017');
const col = client.db(process.env.MONGO_DB || 'chordictionary').collection('progressions');

let files = [];
try { files = (await readdir(dir)).filter((f) => f.endsWith('.json')); } catch { /* none */ }
let imported = 0;
for (const f of files) {
  const id = f.slice(0, -5);
  const payload = readPayload(JSON.parse(await readFile(join(dir, f), 'utf8')));
  if (!payload) { console.warn(`skipping ${f}: not a valid loop`); continue; }
  const p = validateProgression(trackToProgression(decodeTrack(payload.track), {
    title: payload.title, tempo: payload.tempo, sound: payload.sound, listed: false,
  }));
  const now = new Date();
  const res = await col.updateOne(
    { _id: id },
    { $setOnInsert: { ...p, ...summarize(p), source: 'v2-share', createdAt: now, updatedAt: now, editKeyHash: null } },
    { upsert: true },
  );
  if (res.upsertedCount) imported++;
}
console.log(`Imported ${imported} of ${files.length} shared loops from ${dir}`);
await client.close();
