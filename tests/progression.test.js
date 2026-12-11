import test from 'node:test';
import assert from 'node:assert/strict';
import {
  validateProgression, summarize, eventsFromChordList, trackToProgression, progressionToTrack,
  stackPitchNames, parseNotesInput, ValidationError, parseEditLink,
} from '../js/model/progression.js';
import { createTrack, append } from '../js/model/track.js';

const base = (events, extra = {}) => ({ title: 'T', tempo: 100, beatsPerBar: 4, events, ...extra });

test('validation normalises and canonicalises', () => {
  const p = validateProgression(base([
    { start: 16, len: 16, sym: 'G7', notes: [55, 59, 62, 65] },
    { start: 0, len: 16, sym: 'D-7', notes: [62, 50, 53, 57, 57] },
  ], { title: '  Night\n drive ', tags: ['Jazz', 'jazz', ' ii-V '], sound: 'nope', grid: 3 }));
  assert.equal(p.title, 'Night drive');
  assert.deepEqual(p.tags, ['jazz', 'ii-v']);
  assert.equal(p.sound, 'piano');
  assert.equal(p.grid, 2);
  assert.equal(p.events[0].sym, 'Dm7');
  assert.deepEqual(p.events[0].notes, [50, 53, 57, 62]);
  assert.equal(p.bars, 2);
  assert.equal(p.listed, true);
});

test('validation rejects bad input with readable messages', () => {
  const bad = [
    [base([{ start: 0, len: 8, sym: 'H7', notes: [60] }]), /not a chord symbol/],
    [base([{ start: 0, len: 8, sym: 'C', notes: [] }]), /at least one note/],
    [base([{ start: 0, len: 8, sym: 'C', notes: [200] }]), /note/],
    [base([{ start: 0, len: 8, sym: 'C', notes: [60] }, { start: 4, len: 8, sym: 'F', notes: [65] }]), /overlap/],
    [base([], { tempo: 500 }), /tempo/],
    [base('x'), /list/],
    [null, /object/],
  ];
  for (const [input, re] of bad) assert.throws(() => validateProgression(input), (e) => e instanceof ValidationError && re.test(e.message));
});

test('summaries give chords, key and numerals', () => {
  const p = validateProgression(base(eventsFromChordList([{ symbol: 'Dm7' }, { symbol: 'G7' }, { symbol: 'Cmaj7', beats: 8 }])));
  const s = summarize(p);
  assert.deepEqual(s.chords, ['Dm7', 'G7', 'Cmaj7']);
  assert.equal(s.key, 'C major');
  assert.deepEqual(s.numerals, ['ii7', 'V7', 'Imaj7']);
  assert.equal(p.bars, 4);
});

test('chord lists accept beats, explicit notes and note names', () => {
  const ev = eventsFromChordList([
    { symbol: 'Am7', beats: 2 },
    { symbol: 'D9', beats: 1.5, notes: ['D3', 'F#3', 'C4', 'E4'] },
    { symbol: 'Gmaj7', beats: 0.5 },
  ]);
  assert.deepEqual(ev.map((e) => [e.start, e.len]), [[0, 8], [8, 6], [14, 2]]);
  assert.deepEqual(ev[1].notes, [50, 54, 60, 64]);
  assert.ok(ev[0].notes.length >= 4);
  assert.throws(() => eventsFromChordList([{ symbol: 'C', beats: 0.3 }]), /multiple of 0.25/);
  assert.throws(() => eventsFromChordList([{ symbol: 'Q' }]), /Chord 1/);
  assert.throws(() => parseNotesInput(['C99']), /not a note/);
});

test('pitch names without octaves stack upward', () => {
  assert.deepEqual(stackPitchNames(['C', 'E', 'G', 'Bb']), [48, 52, 55, 58]);
  assert.deepEqual(stackPitchNames(['E3', 'G', 'C']), [52, 55, 60]);
});

test('track ⇄ progression round trip', () => {
  const t = createTrack({ beatsPerBar: 3, grid: 4 });
  append(t, { sym: 'C', notes: [48, 52, 55] }, 6);
  append(t, { sym: 'F/C', notes: [48, 53, 57] }, 6);
  const p = validateProgression(trackToProgression(t, { title: 'Waltz', tempo: 120 }));
  const back = progressionToTrack(p);
  assert.deepEqual(back.meters, [{ bar: 0, num: 3, den: 4 }]);
  assert.deepEqual(back.events.map((e) => [e.start, e.len, e.sym, e.notes]), [[0, 6, 'C', [48, 52, 55]], [6, 6, 'F/C', [48, 53, 57]]]);
});

test('edit links parse in all the forms people paste', () => {
  const key = 'AbCdEfGhIjKlMnOpQrStUvWxYz012345';
  const want = { id: 'k3Jx9aQw2B', key };
  assert.deepEqual(parseEditLink(`https://chords.example/p/k3Jx9aQw2B#k=${key}`), want);
  assert.deepEqual(parseEditLink(`http://localhost:8080/p/k3Jx9aQw2B/?k=${key}`), want);
  assert.deepEqual(parseEditLink(`/p/k3Jx9aQw2B#c=Dm7&k=${key}`), want);
  assert.deepEqual(parseEditLink(`k3Jx9aQw2B#k=${key}`), want);
  assert.deepEqual(parseEditLink(`  here you go: https://chords.example/p/k3Jx9aQw2B#k=${key}  `), want);
  assert.equal(parseEditLink('https://chords.example/p/k3Jx9aQw2B'), null);
  assert.equal(parseEditLink('#k=short'), null);
  assert.equal(parseEditLink(null), null);
});

test('meters: validated, stored, and chord lists default to "until the end of the bar"', () => {
  const p = validateProgression({
    title: 'Odd', meters: [{ bar: 0, meter: '4/4' }, { bar: 1, meter: '7/8' }],
    events: eventsFromChordList([{ symbol: 'Dm7' }, { symbol: 'G7' }, { symbol: 'Cmaj7' }], { meters: [{ bar: 0, num: 4, den: 4 }, { bar: 1, num: 7, den: 8 }] }),
  });
  assert.deepEqual(p.meters, [{ bar: 0, num: 4, den: 4 }, { bar: 1, num: 7, den: 8 }]);
  assert.deepEqual(p.events.map((e) => [e.start, e.len]), [[0, 16], [16, 14], [30, 14]]);
  assert.equal(p.bars, 3);
  assert.equal(summarize(p).meter, '4/4 · 7/8');
  assert.equal(summarize(p).lengthBeats, 11);
  assert.throws(() => validateProgression({ title: 'x', events: [], meters: [{ bar: 0, meter: '7/3' }] }), /time signature/);
  assert.deepEqual(validateProgression({ title: 'old', beatsPerBar: 3, events: [] }).meters, [{ bar: 0, num: 3, den: 4 }], 'older documents still validate');
});
