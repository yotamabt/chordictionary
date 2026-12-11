// Recompute the derived fields (chords, key, numerals, meter, length) of every stored progression,
// e.g. after the key analysis improves. Only derived fields change; your content stays as it is.
import { MongoClient } from 'mongodb';
import { summarize } from '../js/model/progression.js';

const client = await MongoClient.connect(process.env.MONGO_URL || 'mongodb://127.0.0.1:27017');
const col = client.db(process.env.MONGO_DB || 'chordictionary').collection('progressions');
let changed = 0;
let total = 0;
for await (const doc of col.find({})) {
  total++;
  const s = summarize(doc);
  if (s.key !== doc.key || JSON.stringify(s.numerals) !== JSON.stringify(doc.numerals) || s.meter !== doc.meter) {
    await col.updateOne({ _id: doc._id }, { $set: s });
    console.log(`${doc._id}  ${doc.title}: ${doc.key ?? '—'} → ${s.key}`);
    changed++;
  }
}
console.log(`Updated ${changed} of ${total} progressions`);
await client.close();
