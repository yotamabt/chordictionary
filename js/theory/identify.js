// Pitch set → ranked chord interpretations.
import { mod12, pcOf, defaultSpelling, isAwkward } from './notes.js';
import {
  getCatalog, bestRootSpelling, chordTones, spellRelative, parseDegree, chordSymbol,
} from './chords.js';

const SLASH_COST = 3;
const FOREIGN_BASS_COST = 5.5;

const rotateMask = (mask, root) => {
  let m = 0;
  for (let pc = 0; pc < 12; pc++) if (mask & (1 << pc)) m |= 1 << mod12(pc - root);
  return m;
};

const INVERSION_LABEL = { 3: '1st inversion', 5: '2nd inversion', 7: '3rd inversion' };
const ORDINAL = { 2: '2nd', 4: '4th', 6: '6th', 9: '9th', 11: '11th', 13: '13th' };
const OMIT_LABEL = { 3: 'no 3rd', 5: 'no 5th', 9: 'no 9th', 11: 'no 11th', 1: 'rootless' };

function buildResult(rootPc, entry, bassPc, foreign) {
  const root = bestRootSpelling(rootPc, entry.s, bassPc);
  const chord = { root, s: entry.s, bass: null };
  const tones = chordTones(chord);
  const tags = [];
  let cost = entry.cost;
  let inversion = 0;
  if (bassPc !== rootPc) {
    const t = tones.find((x) => x.pc === bassPc);
    const spelled = t && !foreign ? t.note : spellRelative(root, bassPc);
    // a bass like B# or Fb is correct but hard to read; slash basses use plain spellings
    chord.bass = isAwkward(spelled) ? defaultSpelling(bassPc) : spelled;
    if (foreign) {
      cost += FOREIGN_BASS_COST;
      tags.push('slash chord');
    } else {
      cost += SLASH_COST;
      const num = parseDegree(t.deg).num;
      inversion = tones.findIndex((x) => x.pc === bassPc);
      tags.push(INVERSION_LABEL[num] || `${ORDINAL[num] || num} in bass`);
    }
  }
  for (const o of entry.omitted) tags.push(OMIT_LABEL[o]);
  return {
    chord, omitted: entry.omitted, tags, cost, inversion, foreign,
    key: `${rootPc}|${entry.symbol}|${bassPc}`,
  };
}

/**
 * Identify chords from MIDI note numbers (lowest = bass).
 * Returns results sorted best-first: { chord: {root, s, bass}, tags, omitted, cost, ... }.
 */
export function identify(midis) {
  const sorted = [...new Set(midis)].sort((a, b) => a - b);
  if (!sorted.length) return [];
  const pcs = [...new Set(sorted.map(mod12))];
  if (pcs.length < 2) return [];
  const bassPc = mod12(sorted[0]);
  let mask = 0;
  for (const pc of pcs) mask |= 1 << pc;
  const { byMask } = getCatalog();
  const results = [];

  for (const root of pcs) {
    const entries = byMask.get(rotateMask(mask, root));
    if (entries) results.push(buildResult(root, entries[0], bassPc, false));
  }
  // Upper structure over a foreign bass (e.g. D/C), only if the bass note isn't doubled above.
  if (pcs.length === 2) return results; // only power chords make sense for dyads
  const bassDoubled = sorted.slice(1).some((m) => mod12(m) === bassPc);
  if (!bassDoubled && pcs.length >= 4) {
    const upper = mask & ~(1 << bassPc);
    for (const root of pcs) {
      if (root === bassPc) continue;
      const entries = byMask.get(rotateMask(upper, root));
      if (entries) results.push(buildResult(root, entries[0], bassPc, true));
    }
  }
  results.sort((a, b) => a.cost - b.cost);
  const seen = new Set();
  return results.filter((r) => {
    const k = chordSymbol(r.chord);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

const INTERVALS = [
  'Unison / octave', 'Minor 2nd', 'Major 2nd', 'Minor 3rd', 'Major 3rd', 'Perfect 4th', 'Tritone',
  'Perfect 5th', 'Minor 6th', 'Major 6th', 'Minor 7th', 'Major 7th',
];

/** Name the interval between two MIDI notes (for 2-note selections). */
export function intervalName(a, b) {
  const semis = Math.abs(b - a);
  const simple = INTERVALS[semis % 12];
  if (semis === 0) return 'Unison';
  if (semis === 12) return 'Octave';
  if (semis > 12) return `Compound ${simple.toLowerCase()} (${semis} semitones)`;
  return `${simple} (${semis} semitone${semis === 1 ? '' : 's'})`;
}

export { pcOf };
