// Checks the chord engine against the original app's export (chords.csv).
// Each row: notes, semitone offsets, id, spelled notes, name, name. We feed the
// offsets (as MIDI notes) to identify() and report how many sets get a name.
import { readFileSync } from 'node:fs';
import { identify } from '../js/theory/identify.js';
import { chordSymbol } from '../js/theory/chords.js';

const file = new URL('../chords.csv', import.meta.url);
const rows = readFileSync(file, 'utf8').trim().split('\n');
let named = 0;
let rootMatches = 0;
const misses = new Map();
const seen = new Set();
for (const line of rows) {
  const m = line.match(/^"\[.*?\]","\[([\d, ]+)\]","[^"]*","\[.*?\]","([^"]*)"/);
  if (!m) continue;
  const offsets = m[1].split(',').map(Number);
  const key = offsets.join(',');
  if (seen.has(key)) continue;
  seen.add(key);
  const midis = offsets.map((o) => 48 + o);
  const res = identify(midis);
  if (new Set(midis.map((x) => x % 12)).size < 3) { named++; continue; }
  if (res.length) {
    named++;
    const oldRoot = m[2].match(/^[A-G][b#]?/)[0];
    if (res.some((r) => chordSymbol(r.chord).startsWith(oldRoot))) rootMatches++;
  } else {
    const q = m[2].replace(/^[A-G][b#]?/, '').replace(/\/[A-G][b#]?$/, '/X');
    misses.set(q, (misses.get(q) || 0) + 1);
  }
}
const total = seen.size;
console.log(`unique note sets in CSV: ${total}`);
console.log(`named by new engine:     ${named} (${((named / total) * 100).toFixed(1)}%)`);
console.log(`…with the CSV's root among the interpretations: ${rootMatches}`);
if (misses.size) {
  console.log('\nunnamed, by original quality (top 25):');
  [...misses.entries()].sort((a, b) => b[1] - a[1]).slice(0, 25).forEach(([q, n]) => console.log(`  ${q.padEnd(22)} ${n}`));
}
