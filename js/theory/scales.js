// Scales, chord-scale relationships, keys and Roman numerals.
import { mod12, pcOf, parseNote, spellInterval } from './notes.js';
import { parseDegree, chordTones, formatQuality } from './chords.js';

export const SCALES = [
  { id: 'ionian', name: 'Major (Ionian)', degs: ['1', '2', '3', '4', '5', '6', '7'] },
  { id: 'dorian', name: 'Dorian', degs: ['1', '2', 'b3', '4', '5', '6', 'b7'] },
  { id: 'phrygian', name: 'Phrygian', degs: ['1', 'b2', 'b3', '4', '5', 'b6', 'b7'] },
  { id: 'lydian', name: 'Lydian', degs: ['1', '2', '3', '#4', '5', '6', '7'] },
  { id: 'mixolydian', name: 'Mixolydian', degs: ['1', '2', '3', '4', '5', '6', 'b7'] },
  { id: 'aeolian', name: 'Natural minor (Aeolian)', degs: ['1', '2', 'b3', '4', '5', 'b6', 'b7'] },
  { id: 'locrian', name: 'Locrian', degs: ['1', 'b2', 'b3', '4', 'b5', 'b6', 'b7'] },
  { id: 'harmonic-minor', name: 'Harmonic minor', degs: ['1', '2', 'b3', '4', '5', 'b6', '7'] },
  { id: 'melodic-minor', name: 'Melodic minor', degs: ['1', '2', 'b3', '4', '5', '6', '7'] },
  { id: 'phrygian-dominant', name: 'Phrygian dominant', degs: ['1', 'b2', '3', '4', '5', 'b6', 'b7'] },
  { id: 'lydian-dominant', name: 'Lydian dominant', degs: ['1', '2', '3', '#4', '5', '6', 'b7'] },
  { id: 'mixolydian-b6', name: 'Mixolydian ♭6', degs: ['1', '2', '3', '4', '5', 'b6', 'b7'] },
  { id: 'altered', name: 'Altered (Super Locrian)', degs: ['1', 'b2', '#2', '3', 'b5', '#5', 'b7'] },
  { id: 'locrian-2', name: 'Locrian ♮2', degs: ['1', '2', 'b3', '4', 'b5', 'b6', 'b7'] },
  { id: 'lydian-aug', name: 'Lydian augmented', degs: ['1', '2', '3', '#4', '#5', '6', '7'] },
  { id: 'whole-tone', name: 'Whole tone', degs: ['1', '2', '3', '#4', '#5', 'b7'] },
  { id: 'dim-hw', name: 'Diminished (half–whole)', degs: ['1', 'b2', '#2', '3', '#4', '5', '6', 'b7'] },
  { id: 'dim-wh', name: 'Diminished (whole–half)', degs: ['1', '2', 'b3', '4', 'b5', '#5', '6', '7'] },
  { id: 'major-pent', name: 'Major pentatonic', degs: ['1', '2', '3', '5', '6'] },
  { id: 'minor-pent', name: 'Minor pentatonic', degs: ['1', 'b3', '4', '5', 'b7'] },
  { id: 'blues', name: 'Blues', degs: ['1', 'b3', '4', 'b5', '5', 'b7'] },
];

export function scaleNotes(root, scale) {
  return scale.degs.map((d) => {
    const p = parseDegree(d);
    return { deg: d, note: spellInterval(root, p.step, p.semis), pc: mod12(pcOf(root) + p.semis) };
  });
}

const pcsOfChord = (chord) => new Set(chordTones(chord).map((t) => t.pc));

/** Scales built on the chord's root that contain every chord tone. */
export function scalesForChord(chord) {
  const pcs = pcsOfChord(chord);
  const out = [];
  for (const scale of SCALES) {
    const notes = scaleNotes(chord.root, scale);
    const set = new Set(notes.map((n) => n.pc));
    if ([...pcs].every((pc) => set.has(pc))) out.push({ scale, notes });
  }
  return out;
}

/* -------------------------------------------------------------------- keys */

// The 30 key signatures (up to 7 sharps or flats), so enharmonic keys follow the spelling used.
const MAJOR_TONICS = ['C', 'G', 'D', 'A', 'E', 'B', 'F#', 'C#', 'F', 'Bb', 'Eb', 'Ab', 'Db', 'Gb', 'Cb'].map(parseNote);
const MINOR_TONICS = ['A', 'E', 'B', 'F#', 'C#', 'G#', 'D#', 'A#', 'D', 'G', 'C', 'F', 'Bb', 'Eb', 'Ab'].map(parseNote);
const MAJOR = SCALES[0];
const NAT_MINOR = SCALES[5];
const HARM_MINOR = SCALES[7];

export const KEYS = [
  ...MAJOR_TONICS.map((tonic) => ({ tonic, mode: 'major' })),
  ...MINOR_TONICS.map((tonic) => ({ tonic, mode: 'minor' })),
];

export const keyName = (k, fmt = (n) => n.letter + (n.acc < 0 ? '♭' : n.acc > 0 ? '♯' : '')) =>
  `${fmt(k.tonic)} ${k.mode}`;

/** A key's scales, spelled: major → major scale; minor → natural and harmonic minor. */
const scaleCache = new Map();
function keyScales(key) {
  const id = `${key.tonic.letter}${key.tonic.acc}${key.mode}`;
  if (!scaleCache.has(id)) {
    const scales = key.mode === 'major' ? [MAJOR] : [NAT_MINOR, HARM_MINOR];
    scaleCache.set(id, scales.map((scale) => {
      const notes = scaleNotes(key.tonic, scale);
      return { scale, byPc: new Map(notes.map((n) => [n.pc, n.note])) };
    }));
  }
  return scaleCache.get(id);
}

/** Number of sharps/flats in a key signature (to prefer simpler keys on ties). */
const signatureSize = (key) => keyScales(key)[0].byPc.size && [...keyScales(key)[0].byPc.values()].filter((n) => n.acc !== 0).length;

/** The notes a chord sounds, spelled (a slash bass that isn't a chord tone counts too). */
function spelledChord(chord) {
  const notes = chordTones(chord).map((t) => ({ pc: t.pc, note: t.note }));
  if (chord.bass && !notes.some((n) => n.pc === pcOf(chord.bass))) notes.push({ pc: pcOf(chord.bass), note: chord.bass });
  return notes;
}

const sameSpelling = (a, b) => a && b && a.letter === b.letter && a.acc === b.acc;

/**
 * How a chord belongs to a key:
 * - 'diatonic'   every note is in the key's scale, spelled the same (A♭ in C minor, G♯ in A harmonic minor)
 * - 'borrowed'   it is diatonic to the parallel key instead (Fm in C major, from C minor)
 * - 'enharmonic' the pitches fit but the spelling doesn't (A♭ heard as G♯): a weak match
 * - 'chromatic'  none of the above
 * Returns { fit, harmonic } (harmonic: needs the harmonic minor's raised 7th).
 */
export function chordFit(key, chord) {
  const notes = spelledChord(chord);
  let pitchOnly = false;
  for (const { scale, byPc } of keyScales(key)) {
    if (!notes.every((n) => byPc.has(n.pc))) continue;
    if (notes.every((n) => sameSpelling(byPc.get(n.pc), n.note))) return { fit: 'diatonic', harmonic: scale === HARM_MINOR };
    pitchOnly = true;
  }
  const parallel = { tonic: key.tonic, mode: key.mode === 'major' ? 'minor' : 'major' };
  for (const { byPc } of keyScales(parallel)) {
    if (notes.every((n) => sameSpelling(byPc.get(n.pc), n.note))) return { fit: 'borrowed', harmonic: false };
  }
  return { fit: pitchOnly ? 'enharmonic' : 'chromatic', harmonic: false };
}

const NUMERALS = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII'];
// chromatic numeral relative to the major scale of the tonic
const CHROMATIC = [
  [0, ''], [1, 'b'], [1, ''], [2, 'b'], [2, ''], [3, ''], [3, '#'], [4, ''], [5, 'b'], [5, ''], [6, 'b'], [6, ''],
];

/** Roman numeral for a chord in a key, e.g. ii7, V7♭9, ♭VIImaj7, viiø7. */
export function romanNumeral(key, chord) {
  const interval = mod12(pcOf(chord.root) - pcOf(key.tonic));
  const [idx, acc] = CHROMATIC[interval];
  const degs = chordTones(chord).map((t) => t.deg);
  const minorish = degs.includes('b3') && !degs.includes('3');
  let numeral = NUMERALS[idx];
  if (minorish) numeral = numeral.toLowerCase();
  let q = formatQuality(chord.s);
  if (minorish) q = q.replace(/^m(?!aj)/, '');
  q = q.replace(/^dim7/, '°7').replace(/^dim/, '°').replace(/^(\d+)b5/, 'ø$1').replace(/^aug/, '+');
  const accidental = acc === 'b' ? '♭' : acc === '#' ? '♯' : '';
  return accidental + numeral + q.replace(/b(?=\d)/g, '♭').replace(/#/g, '♯');
}

/** Keys (major, natural/harmonic minor) the chord is diatonic to, spelled as written. */
export function keysForChord(chord) {
  const out = [];
  for (const key of KEYS) {
    const { fit, harmonic } = chordFit(key, chord);
    if (fit === 'diatonic') out.push({ key, numeral: romanNumeral(key, chord), harmonic });
  }
  // tonic/dominant functions first, then circle-of-fifths-ish by degree
  const order = { I: 0, i: 0, V: 1, v: 1, IV: 2, iv: 2, ii: 3, II: 3, vi: 4, VI: 4, iii: 5, III: 5, vii: 6, VII: 6 };
  const rank = (r) => order[r.numeral.replace(/^[♭♯]/, '').match(/^[ivxIVX]+/)[0]] ?? 9;
  return out.sort((a, b) => rank(a) - rank(b) || (a.key.mode === 'major' ? -1 : 1));
}

const FIT_SCORE = { diatonic: 1, enharmonic: 0.4, borrowed: 0.35, chromatic: 0 };

/**
 * Most likely key for a list of chords: { key, diatonic, numerals, fits }.
 * Each chord scores by how it fits (see chordFit); a tonic chord at the start or end of the
 * sequence adds weight; ties go to the major key, then to the simpler key signature.
 */
export function detectKey(chords) {
  if (!chords.length) return null;
  let best = null;
  for (const key of KEYS) {
    let score = 0;
    const fits = chords.map((c, i) => {
      const { fit } = chordFit(key, c);
      score += FIT_SCORE[fit];
      if (pcOf(c.root) === pcOf(key.tonic) && c.root.letter === key.tonic.letter) {
        const minorish = chordTones(c).some((t) => t.deg === 'b3');
        if (minorish === (key.mode === 'minor')) score += i === 0 || i === chords.length - 1 ? 0.6 : 0.3;
      }
      return fit;
    });
    if (key.mode === 'minor') score -= 0.05; // prefer the relative major on ties
    score -= signatureSize(key) * 0.001; // then the simpler key signature
    if (!best || score > best.score) best = { key, score, fits };
  }
  return {
    key: best.key,
    diatonic: best.fits.filter((f) => f === 'diatonic').length,
    fits: best.fits,
    numerals: chords.map((c) => romanNumeral(best.key, c)),
  };
}

const DIATONIC = {
  major: [0, 2, 4, 5, 7, 9, 11],
  minor: [0, 2, 3, 5, 7, 8, 10, 11], // natural + harmonic (raised 7th)
};

/** Scale degree of a chord's root in a key: { idx 0–6, chromatic } — used for colour coding. */
export function degreeOf(key, chord) {
  const interval = mod12(pcOf(chord.root) - pcOf(key.tonic));
  return { idx: CHROMATIC[interval][0], chromatic: !DIATONIC[key.mode].includes(interval) };
}
