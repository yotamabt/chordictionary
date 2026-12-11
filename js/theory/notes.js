// Notes, pitch classes and degree-based spelling. Pure functions, no DOM.

export const LETTERS = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];
export const LETTER_PC = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

export const mod12 = (n) => ((n % 12) + 12) % 12;

/** A note is { letter: 'C'..'B', acc: -2..2 } */
export function note(letter, acc = 0) {
  return { letter, acc };
}

const ACC_IN = {
  '': 0, '#': 1, '##': 2, x: 2, b: -1, bb: -2,
  '♯': 1, '♯♯': 2, '𝄪': 2, '♭': -1, '♭♭': -2, '𝄫': -2,
};

/** Parse "C", "c#", "Db", "F♯", "Bbb", "Cx" → note or null. */
export function parseNote(str) {
  if (typeof str !== 'string') return null;
  const m = str.trim().match(/^([A-Ga-g])(##|#|x|bb|b|♯♯|♯|𝄪|♭♭|♭|𝄫)?$/u);
  if (!m) return null;
  return note(m[1].toUpperCase(), ACC_IN[m[2] || '']);
}

export function pcOf(n) {
  return mod12(LETTER_PC[n.letter] + n.acc);
}

const ACC_ASCII = { '-2': 'bb', '-1': 'b', 0: '', 1: '#', 2: '##' };
const ACC_UNI = { '-2': '𝄫', '-1': '♭', 0: '', 1: '♯', 2: '𝄪' };

export function noteName(n, unicode = false) {
  return n.letter + (unicode ? ACC_UNI[n.acc] : ACC_ASCII[n.acc]);
}

export function accidentalSymbol(acc, unicode = true) {
  return unicode ? ACC_UNI[acc] : ACC_ASCII[acc];
}

export function sameNote(a, b) {
  return !!a && !!b && a.letter === b.letter && a.acc === b.acc;
}

/**
 * Spell the note that is `semitones` above `root`, written as degree number `deg`
 * (1..13; 9 ≡ 2, 11 ≡ 4, 13 ≡ 6). Returns null if it would need more than a double accidental.
 */
export function spellInterval(root, deg, semitones) {
  const idx = LETTERS.indexOf(root.letter);
  const letter = LETTERS[(idx + ((deg - 1) % 7)) % 7];
  const target = mod12(pcOf(root) + semitones);
  let acc = mod12(target - LETTER_PC[letter]);
  if (acc > 6) acc -= 12;
  if (acc < -2 || acc > 2) return null;
  return note(letter, acc);
}

/** Every reasonable spelling of a pitch class (no double accidentals). */
export function spellingsOfPc(pc) {
  const out = [];
  for (const letter of LETTERS) {
    let acc = mod12(pc - LETTER_PC[letter]);
    if (acc > 6) acc -= 12;
    if (Math.abs(acc) <= 1) out.push(note(letter, acc));
  }
  return out;
}

/** Common root spellings per pitch class (first = default). */
export const ROOT_SPELLINGS = [
  ['C'], ['Db', 'C#'], ['D'], ['Eb', 'D#'], ['E'], ['F'],
  ['F#', 'Gb'], ['G'], ['Ab', 'G#'], ['A'], ['Bb', 'A#'], ['B'],
].map((arr) => arr.map(parseNote));

/** Default spelling of a bare pitch class. */
export function defaultSpelling(pc) {
  return ROOT_SPELLINGS[mod12(pc)][0];
}

/** Octave number of a spelled note sounding at `midi` (C4 = 60). B#3 sounds as midi 60. */
export function octaveOf(n, midi) {
  return Math.floor((midi - n.acc - LETTER_PC[n.letter]) / 12) - 1;
}

/** Diatonic step index (C4 = 28) for staff placement. */
export function diatonicIndex(n, midi) {
  return LETTERS.indexOf(n.letter) + 7 * octaveOf(n, midi);
}

/** Transpose a note by semitones, choosing the simplest spelling. */
export function transposeNote(n, semis, preferFlat = null) {
  const pc = mod12(pcOf(n) + semis);
  const opts = ROOT_SPELLINGS[pc];
  if (opts.length === 1) return opts[0];
  if (preferFlat === true) return opts.find((o) => o.acc < 0) || opts[0];
  if (preferFlat === false) return opts.find((o) => o.acc > 0) || opts[0];
  return opts[0];
}

export function midiToFreq(midi) {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

/** Compact name for a midi number with default spelling, e.g. 61 → "C#4"? uses default (Db4). */
export function midiName(midi, unicode = true) {
  const n = defaultSpelling(midi);
  return noteName(n, unicode) + octaveOf(n, midi);
}

/** Correct but hard-to-read spellings: double accidentals, B#, Cb, E#, Fb. */
export function isAwkward(n) {
  if (!n) return true;
  if (Math.abs(n.acc) === 2) return true;
  return (n.acc === 1 && (n.letter === 'B' || n.letter === 'E')) || (n.acc === -1 && (n.letter === 'C' || n.letter === 'F'));
}

/** Parse a note with octave ("C4", "Eb3", "F#5", "B#3") into { note, midi }, or null. */
export function parseNoteWithOctave(str) {
  const m = /^\s*([A-Ga-g](?:##|#|x|bb|b|♯|♭)?)(-?\d)\s*$/u.exec(String(str));
  if (!m) return null;
  const n = parseNote(m[1]);
  if (!n) return null;
  const midi = (Number(m[2]) + 1) * 12 + LETTER_PC[n.letter] + n.acc;
  return midi >= 0 && midi <= 127 ? { note: n, midi } : null;
}
