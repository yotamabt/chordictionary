import test from 'node:test';
import assert from 'node:assert/strict';
import { parseNote, noteName, pcOf, spellInterval } from '../js/theory/notes.js';
import {
  parseChord, chordSymbol, chordTones, getCatalog, parseQuality, formatQuality, degreesOf,
  transposeChord, enharmonicChord, describeChord,
} from '../js/theory/chords.js';
import { identify, intervalName } from '../js/theory/identify.js';
import { realize, voiceLead } from '../js/theory/voicing.js';
import { keysForChord, scalesForChord, detectKey, keyName } from '../js/theory/scales.js';
import { fretVoicings } from '../js/theory/guitar.js';

const notesOf = (sym) => chordTones(parseChord(sym)).map((t) => noteName(t.note)).join(' ');
const sym = (c) => chordSymbol(c);
const top = (midis) => sym(identify(midis)[0].chord);
const names = (midis) => identify(midis).map((r) => sym(r.chord));

test('notes parse and spell', () => {
  assert.deepEqual(parseNote('F#'), { letter: 'F', acc: 1 });
  assert.deepEqual(parseNote('bb'), { letter: 'B', acc: -1 });
  assert.equal(pcOf(parseNote('B#')), 0);
  assert.equal(noteName(spellInterval(parseNote('D'), 3, 4)), 'F#');
  assert.equal(noteName(spellInterval(parseNote('C'), 7, 9)), 'Bbb');
  assert.equal(parseNote('H'), null);
});

test('chords are spelled by degree', () => {
  assert.equal(notesOf('D'), 'D F# A');
  assert.equal(notesOf('Ebm'), 'Eb Gb Bb');
  assert.equal(notesOf('C#m'), 'C# E G#');
  assert.equal(notesOf('Cdim7'), 'C Eb Gb Bbb');
  assert.equal(notesOf('F#m7b5'), 'F# A C E');
  assert.equal(notesOf('C7#9'), 'C E G Bb D#');
  assert.equal(notesOf('C13'), 'C E G Bb D A');
  assert.equal(notesOf('C6/9'), 'C E G A D');
  assert.equal(notesOf('Abm'), 'Ab Cb Eb');
});

test('lenient parsing of many notations', () => {
  const same = [
    ['CΔ7', 'Cmaj7'], ['CM7', 'Cmaj7'], ['Cma7', 'Cmaj7'], ['C-7', 'Cm7'], ['Cmin7', 'Cm7'],
    ['Cø', 'Cm7b5'], ['Cø7', 'Cm7b5'], ['C°7', 'Cdim7'], ['Co7', 'Cdim7'], ['C+', 'Caug'],
    ['C+7', 'C7#5'], ['Caug7', 'C7#5'], ['C7+5', 'C7#5'], ['C7-9', 'C7b9'], ['Csus', 'Csus4'],
    ['C2', 'Cadd9'], ['C(add9)', 'Cadd9'], ['Cm(add9)', 'Cmadd9'], ['C69', 'C6/9'], ['CmM7', 'Cm(maj7)'],
    ['C7(9)', 'C9'], ['C7(b9, #11)', 'C7(b9,#11)'], ['c#m7', 'C#m7'], ['C♯m7♭5', 'C#m7b5'],
    ['C major seventh', 'Cmaj7'], ['E flat minor', 'Ebm'], ['F sharp half diminished', 'F#m7b5'],
    ['C dominant seventh flat nine', 'C7b9'], ['C over E', 'C/E'], ['B flat major', 'Bb'],
  ];
  for (const [input, expected] of same) {
    const c = parseChord(input);
    assert.ok(c, `parse ${input}`);
    assert.equal(sym(c), expected, input);
  }
  for (const bad of ['', 'H7', 'Cxyz', 'C7(b4)', '7']) assert.equal(parseChord(bad), null, bad);
});

test('slash chords keep their bass', () => {
  const c = parseChord('Bbmaj7/D');
  assert.equal(noteName(c.bass), 'D');
  assert.equal(parseChord('C/C').bass, null);
});

test('every catalog symbol round-trips', () => {
  const { symbols } = getCatalog();
  assert.ok(symbols.length > 250);
  for (const q of symbols) {
    const s = parseQuality(q);
    assert.ok(s, `parse ${q}`);
    assert.equal(formatQuality(s), q);
    assert.deepEqual(degreesOf(s), degreesOf(parseQuality(formatQuality(s))));
  }
});

test('identify: basics and alternatives', () => {
  assert.equal(top([60, 64, 67]), 'C');
  assert.equal(top([57, 60, 64, 67]), 'Am7');
  assert.ok(names([57, 60, 64, 67]).includes('C6/A'));
  assert.equal(top([64, 67, 72]), 'C/E');
  assert.equal(top([55, 60, 64]), 'C/G');
  assert.equal(top([60, 64, 67, 69]), 'C6');
  assert.equal(top([60, 64, 67, 70, 74]), 'C9');
  assert.equal(top([48, 52, 58, 63]), 'C7#9');
  assert.equal(top([59, 62, 65, 69]), 'Bm7b5');
  assert.equal(top([56, 59, 63]), 'G#m');
  assert.equal(top([61, 65, 68]), 'Db');
  assert.equal(top([48, 51, 55, 58, 62, 65]), 'Cm11');
  assert.equal(top([48, 52, 55, 59, 66]), 'Cmaj7#11');
});

test('identify: symmetric chords list every root', () => {
  const dim = names([60, 63, 66, 69]);
  assert.equal(dim[0], 'Cdim7');
  assert.equal(dim.filter((n) => /dim7/.test(n)).length, 4);
  assert.equal(names([60, 64, 68]).filter((n) => /aug/.test(n)).length, 3);
});

test('identify: tags and omissions', () => {
  const r = identify([48, 52, 58])[0];
  assert.equal(sym(r.chord), 'C7');
  assert.deepEqual(r.tags, ['no 5th']);
  assert.ok(identify([64, 67, 72])[0].tags.includes('1st inversion'));
  assert.ok(names([50, 60, 64, 67]).includes('C/D'));
});

test('identify: fewer than three pitch classes', () => {
  assert.deepEqual(names([60, 67]), ['C5']);
  assert.deepEqual(names([55, 60]), ['C5/G']);
  assert.deepEqual(identify([60, 64]), []);
  assert.equal(intervalName(60, 67), 'Perfect 5th (7 semitones)');
  assert.equal(intervalName(60, 72), 'Octave');
});

test('transpose and enharmonic', () => {
  assert.equal(sym(transposeChord(parseChord('Cm7'), 1)), 'C#m7');
  assert.equal(sym(transposeChord(parseChord('C'), 1)), 'Db');
  assert.equal(sym(transposeChord(parseChord('C/E'), 2)), 'D/F#');
  assert.equal(sym(enharmonicChord(parseChord('C#'))), 'Db');
  assert.match(describeChord(parseChord('C7b9')), /dominant seventh, flat nine/);
});

test('voicings', () => {
  const m = (s, o) => realize(parseChord(s), o).map((n) => n.midi);
  assert.deepEqual(m('C'), [48, 52, 55]);
  assert.deepEqual(m('C/E'), [52, 55, 60]);
  assert.deepEqual(m('C', { inversion: 2 }), [55, 60, 64]);
  assert.deepEqual(m('Cmaj7', { voicing: 'drop2' }), [43, 48, 52, 59]);
  assert.deepEqual(m('D/C'), [48, 50, 54, 57]);
  const vl = voiceLead(['C', 'F', 'G', 'C'].map(parseChord));
  assert.equal(vl.length, 4);
  for (let i = 1; i < vl.length; i++) {
    const moved = vl[i].slice(1).reduce((s, x, j) => s + Math.abs(x - vl[i - 1].slice(1)[j]), 0);
    assert.ok(moved <= 6, `smooth motion ${i}`);
  }
});

test('keys, numerals and scales', () => {
  const keys = keysForChord(parseChord('Dm7')).map((k) => `${keyName(k.key)} ${k.numeral}`);
  assert.ok(keys.includes('C major ii7'));
  assert.ok(keysForChord(parseChord('Bm7b5')).some((k) => k.numeral === 'viiø7'));
  const scales = scalesForChord(parseChord('C7')).map((s) => s.scale.id);
  assert.ok(scales.includes('mixolydian'));
  assert.ok(!scales.includes('ionian'));
  const k = detectKey(['Dm7', 'G7', 'Cmaj7'].map(parseChord));
  assert.equal(keyName(k.key), 'C major');
  assert.deepEqual(k.numerals, ['ii7', 'V7', 'Imaj7']);
});

test('guitar voicings find the classic open shapes', () => {
  const first = (s, t = 'guitar') => fretVoicings(parseChord(s), t)[0].frets.map((f) => (f < 0 ? 'x' : f)).join('');
  assert.equal(first('C'), 'x32010');
  assert.equal(first('G'), '320003');
  assert.equal(first('D'), 'xx0232');
  assert.equal(first('Am'), 'x02210');
  assert.equal(first('E'), '022100');
  assert.equal(first('F'), '133211');
  assert.equal(first('C', 'ukulele'), '0003');
  assert.equal(first('G', 'mandolin'), '0023');
  assert.equal(first('G', 'banjo'), '00000');
  assert.equal(first('C', 'baritone'), '2010');
  assert.equal(first('E', 'seven'), 'x022100');
  assert.equal(first('D', 'mandolin'), '2002');
  for (const s of ['C13', 'F#m7b5', 'Bb7#9', 'Ebmaj9', 'D/F#']) assert.ok(fretVoicings(parseChord(s)).length > 0, s);
});

test('key analysis respects spelling: Ab is not G#, and borrowed chords are recognised', () => {
  const analyze = (syms) => {
    const k = detectKey(syms.map(parseChord));
    return { key: keyName(k.key), numerals: k.numerals, fits: k.fits, diatonic: k.diatonic };
  };
  // the reported bug: Fm6 (F Ab C D) is not "diatonic to A harmonic minor" because Ab ≠ G#
  const minorPlagal = analyze(['Fmaj7', 'Fm6', 'Cmaj7/E']);
  assert.equal(minorPlagal.key, 'C major');
  assert.deepEqual(minorPlagal.numerals, ['IVmaj7', 'iv6', 'Imaj7']);
  assert.deepEqual(minorPlagal.fits, ['diatonic', 'borrowed', 'diatonic']);
  assert.equal(minorPlagal.diatonic, 2);

  // still right on the classics
  assert.equal(analyze(['Dm7', 'G7', 'Cmaj7']).key, 'C major');
  assert.deepEqual(analyze(['Am', 'F', 'C', 'G']).numerals, ['i', '♭VI', '♭III', '♭VII']);
  assert.equal(analyze(['Cm', 'Ab', 'Bb', 'G7']).key, 'C minor');
  assert.deepEqual(analyze(['E7', 'Am']).fits, ['diatonic', 'diatonic'], 'E7 uses the leading tone G#: harmonic minor');
  assert.equal(analyze(['C', 'Ab', 'Bb', 'C']).key, 'C major', 'bVI and bVII borrowed from C minor');

  // enharmonic keys follow the spelling you used
  assert.equal(analyze(['C#', 'F#', 'G#7', 'C#']).key, 'C♯ major');
  assert.equal(analyze(['Db', 'Gb', 'Ab7', 'Db']).key, 'D♭ major');
  assert.equal(analyze(['G#m', 'E', 'B', 'F#']).key, 'G♯ minor');
});

test('“in keys” lists only keys whose spelling matches', () => {
  const keys = (s) => keysForChord(parseChord(s)).map((k) => `${keyName(k.key)} ${k.numeral}`);
  assert.ok(keys('Db').includes('D♭ major I'));
  assert.ok(!keys('Db').some((k) => k.startsWith('C♯')), 'Db is not written in C# major');
  assert.ok(keys('C#').includes('C♯ major I'));
  assert.ok(!keys('Fm6').some((k) => k.startsWith('A minor')), 'Fm6 is not in A minor');
});
