// Turning a chord into concrete MIDI notes.
import { mod12, pcOf } from './notes.js';
import { chordTones } from './chords.js';

export const RANGE = { lo: 36, hi: 84 }; // C2 … C6, matches the on-screen keyboard
export const VOICINGS = [
  ['standard', 'Stacked'],
  ['close', 'Close'],
  ['drop2', 'Drop 2'],
  ['spread', 'Spread'],
];

/** Index (in chord-tone order 1-3-5-7-9…) of the tone in the bass. */
export function bassToneIndex(chord, inversion = 0) {
  const tones = chordTones(chord);
  if (chord.bass) {
    const i = tones.findIndex((t) => t.pc === pcOf(chord.bass));
    if (i >= 0) return i;
  }
  return ((inversion % tones.length) + tones.length) % tones.length;
}

/**
 * Realise a chord as notes: [{ midi, note, deg }] sorted low → high.
 * voicing: standard (stacked as written) | close (within an octave) | drop2 | spread (bass + open upper).
 */
export function realize(chord, { voicing = 'standard', inversion = 0 } = {}) {
  const tones = chordTones(chord);
  const b = bassToneIndex(chord, inversion);
  const bassTone = tones[b];
  const bassMidi = 48 + bassTone.pc; // C3 … B3
  const rootMidi = bassMidi - mod12(bassTone.semis);
  let notes;

  if (voicing === 'spread') {
    // bass note low, the remaining tones in close position an octave and a bit higher
    notes = [{ midi: bassMidi - 12, ...pick(bassTone) }];
    const top = tones.filter((_, i) => i !== b || tones.length <= 3);
    let floor = bassMidi + 3;
    for (const t of top) {
      notes.push({ midi: floor + mod12(t.pc - mod12(floor)), ...pick(t) });
    }
  } else {
    notes = tones.map((t, i) => {
      if (i === b) return { midi: bassMidi, ...pick(t) };
      let m;
      if (voicing === 'standard') {
        m = rootMidi + t.semis;
        while (m <= bassMidi) m += 12;
      } else {
        m = bassMidi + (mod12(t.pc - bassTone.pc) || 12);
      }
      return { midi: m, ...pick(t) };
    });
    notes.sort((x, y) => x.midi - y.midi);
    if (voicing === 'drop2' && notes.length >= 4) {
      const i = notes.length - 2;
      notes[i] = { ...notes[i], midi: notes[i].midi - 12 };
    }
  }

  // explicit bass that is not a chord tone (D/C): put it below everything
  if (chord.bass && !tones.some((t) => t.pc === pcOf(chord.bass))) {
    const low = Math.min(...notes.map((n) => n.midi));
    let m = low - mod12(low - pcOf(chord.bass));
    if (m === low) m -= 12;
    notes.push({ midi: m, note: chord.bass, deg: null });
  }
  return fitRange(notes.sort((x, y) => x.midi - y.midi));
}

const pick = (t) => ({ note: t.note, deg: t.deg });

function fitRange(notes) {
  let shift = 0;
  const lo = notes[0].midi;
  const hi = notes[notes.length - 1].midi;
  while (hi + shift > RANGE.hi && lo + shift - 12 >= RANGE.lo) shift -= 12;
  while (lo + shift < RANGE.lo) shift += 12;
  return notes.map((n) => ({ ...n, midi: n.midi + shift }));
}

/* -------------------------------------------------------------- voice lead */

function distance(a, b) {
  if (!a.length || !b.length) return 0;
  let d = 0;
  for (const x of a) d += Math.min(...b.map((y) => Math.abs(x - y)));
  for (const y of b) d += Math.min(...a.map((x) => Math.abs(x - y)));
  return d;
}

/**
 * Voice a sequence of chords like a pianist: bass note in the left hand, upper tones
 * in close position, choosing each inversion to move as little as possible.
 * Returns arrays of MIDI numbers.
 */
export function voiceLead(chords) {
  let prev = null;
  return chords.map((chord) => {
    const tones = chordTones(chord);
    const bassPc = chord.bass ? pcOf(chord.bass) : pcOf(chord.root);
    const bass = 40 + mod12(bassPc - 4); // E2 … D#3
    // with 5+ tones, the root is already in the bass; drop it (and the 5th if still crowded)
    let upper = tones;
    if (upper.length > 4) upper = upper.filter((t) => t.deg !== '1');
    if (upper.length > 4) upper = upper.filter((t) => t.deg !== '5');
    const pcs = upper.map((t) => t.pc);
    const candidates = [];
    for (let i = 0; i < pcs.length; i++) {
      for (const floor of [52, 57, 62]) {
        const low = floor + mod12(pcs[i] - floor);
        const v = pcs.map((pc) => low + mod12(pc - pcs[i])).sort((x, y) => x - y);
        if (v[v.length - 1] <= 81 && v[0] > bass) candidates.push(v);
      }
    }
    let best = candidates[0];
    let bestScore = Infinity;
    for (const v of candidates) {
      const centre = v.reduce((s, x) => s + x, 0) / v.length;
      const score = prev ? distance(prev, v) + Math.abs(centre - 66) * 0.15 : Math.abs(centre - 66);
      if (score < bestScore) { bestScore = score; best = v; }
    }
    prev = best;
    return [bass, ...best];
  });
}
