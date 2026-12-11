import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createTrack, append, placeAt, moveEvent, resizeEvent, duplicate, removeEvent, totalTicks,
  gapAt, setBars, pasteAt, encodeTrack, decodeTrack, setBeatsPerBar, TPB,
  setMeterAt, layout, barAt, snapTick, metersInUse, barsNeeded, deleteBar, insertBar,
} from '../js/model/track.js';

const chord = (sym, notes = [48, 52, 55]) => ({ sym, notes });

test('append places chords back to back and grows the track', () => {
  const t = createTrack({ bars: 1 });
  const a = append(t, chord('C'));
  const b = append(t, chord('F'));
  assert.equal(a.start, 0);
  assert.equal(b.start, 16);
  assert.equal(t.bars, 2);
  assert.equal(totalTicks(t), 32);
});

test('notes are copied, so later edits to the source do not leak', () => {
  const t = createTrack();
  const src = chord('C', [48, 52, 55]);
  const e = append(t, src);
  src.notes.push(60);
  assert.deepEqual(e.notes, [48, 52, 55]);
});

test('placeAt fits into gaps and refuses occupied ticks', () => {
  const t = createTrack();
  append(t, chord('C'), 8);
  placeAt(t, 12, chord('G'), 16);
  assert.equal(placeAt(t, 4, chord('X')), null);
  const e = placeAt(t, 8, chord('F'), 16);
  assert.equal(e.len, 4); // squeezed between C (0-8) and G (12-28)
  assert.deepEqual(gapAt(t, 40), { from: 28, to: totalTicks(t) });
});

test('moving cannot overlap or leave the track', () => {
  const t = createTrack();
  const a = append(t, chord('C'), 8);
  const b = append(t, chord('G'), 8);
  assert.equal(moveEvent(t, b.id, 4), false);
  assert.equal(moveEvent(t, b.id, 30), true);
  assert.equal(b.start, 30);
  assert.equal(moveEvent(t, a.id, 1000), true);
  assert.equal(a.start, totalTicks(t) - 8);
});

test('resizing clamps against neighbours on both edges', () => {
  const t = createTrack();
  const a = append(t, chord('C'), 8);
  const b = placeAt(t, 16, chord('G'), 8);
  resizeEvent(t, a.id, 'right', 40);
  assert.equal(a.len, 16);
  resizeEvent(t, b.id, 'left', 2);
  assert.equal(b.start, 16);
  resizeEvent(t, b.id, 'left', 20);
  assert.deepEqual([b.start, b.len], [20, 4]);
  resizeEvent(t, a.id, 'right', 0);
  assert.equal(a.len, 1);
});

test('duplicate, remove, bars and meter changes', () => {
  const t = createTrack({ bars: 2 });
  const a = append(t, chord('C'), 16);
  const d = duplicate(t, a.id);
  assert.equal(d.start, 16);
  setBars(t, 1);
  assert.equal(t.bars, 2); // cannot cut off chords
  removeEvent(t, d.id);
  setBars(t, 1);
  assert.equal(t.bars, 1);
  setBeatsPerBar(t, 3);
  assert.equal(t.bars, 1);
  assert.equal(t.events[0].len, 12); // the chord follows its bar: a whole 4/4 bar becomes a whole 3/4 bar
  assert.equal(TPB, 4);
});

test('encode/decode round trip keeps voicings and lengths', () => {
  const t = createTrack({ bars: 2, grid: 4, beatsPerBar: 3 });
  append(t, chord('Am7/G', [43, 57, 60, 64]), 6);
  placeAt(t, 12, chord('D7#9', [50, 54, 60, 65]), 5);
  const back = decodeTrack(encodeTrack(t));
  assert.deepEqual(back.meters, [{ bar: 0, num: 3, den: 4 }]);
  assert.equal(back.grid, 4);
  assert.deepEqual(back.events.map((e) => [e.start, e.len, e.sym, e.notes]), [
    [0, 6, 'Am7/G', [43, 57, 60, 64]],
    [12, 5, 'D7#9', [50, 54, 60, 65]],
  ]);
  assert.equal(decodeTrack('nonsense'), null);
  assert.equal(decodeTrack('4.2.2~0_4_C_999').events.length, 0);
});

test('pasteAt skips occupied space and grows the track', () => {
  const t = createTrack({ bars: 1 });
  append(t, chord('C'), 4);
  placeAt(t, 8, chord('F'), 4);
  const a = pasteAt(t, 0, { sym: 'G', notes: [43], len: 4 });
  assert.equal(a.start, 4); // fits in the gap between C and F
  const b = pasteAt(t, 0, { sym: 'G', notes: [43], len: 8 });
  assert.equal(b.start, 12); // too long for any gap before the end → after F
  assert.equal(t.bars, 2);
  b.notes.push(99);
  assert.equal(pasteAt(t, 0, { sym: 'Am', notes: [45], len: 4 }).start, 20);
});

test('odd meters: bar lengths and beat groupings', async () => {
  const { parseMeter, ticksPerBar, beatGroups, groupingLabel } = await import('../js/model/meter.js');
  assert.equal(ticksPerBar(parseMeter('4/4')), 16);
  assert.equal(ticksPerBar(parseMeter('11/8')), 22);
  assert.equal(ticksPerBar(parseMeter('13/4')), 52);
  assert.equal(groupingLabel(parseMeter('7/8')), '2+2+3');
  assert.equal(groupingLabel(parseMeter('11/8')), '2+2+2+2+3');
  assert.equal(groupingLabel(parseMeter('13/8')), '2+2+2+2+2+3');
  assert.equal(groupingLabel(parseMeter('12/8')), '3+3+3+3');
  assert.deepEqual(beatGroups(parseMeter('5/4')), [4, 4, 4, 4, 4]);
  assert.equal(parseMeter('7/3'), null);
  assert.equal(parseMeter('0/4'), null);
  assert.deepEqual(parseMeter({ num: 13, den: 8 }), { num: 13, den: 8 });
});

test('mid-loop meter changes: layout, lookup and snapping', () => {
  const t = createTrack({ bars: 4 });
  setMeterAt(t, 2, '7/8');
  assert.deepEqual(t.meters, [{ bar: 0, num: 4, den: 4 }, { bar: 2, num: 7, den: 8 }]);
  assert.deepEqual(layout(t).starts, [0, 16, 32, 46, 60]);
  assert.deepEqual(metersInUse(t), [{ num: 4, den: 4 }, { num: 7, den: 8 }]);
  const b = barAt(t, 50);
  assert.deepEqual([b.bar, b.start, b.len, b.offset], [3, 46, 14, 4]);
  assert.equal(barAt(t, 60).bar, 4, 'past the end extends the last meter');
  assert.equal(barsNeeded(t, 61), 5);
  t.grid = 1; // snap to quarter notes, counted from each bar's start
  assert.equal(snapTick(t, 47), 46);
  assert.equal(snapTick(t, 49), 50);
  assert.equal(snapTick(t, 59), 60, 'can snap to the end of a bar');
  setMeterAt(t, 3, '4/4');
  assert.deepEqual(t.meters.map((m) => `${m.num}/${m.den}@${m.bar}`), ['4/4@0', '7/8@2', '4/4@3']);
  setMeterAt(t, 2, '4/4');
  assert.deepEqual(t.meters, [{ bar: 0, num: 4, den: 4 }], 'changes back to the same meter merge');
});

test('chords follow their bars when a meter changes', () => {
  const t = createTrack({ bars: 3 });
  append(t, chord('A'), 16);
  const late = placeAt(t, 16 + 12, chord('B'), 4); // last beat of bar 2
  append(t, chord('C'), 16); // bar 3
  const removed = setMeterAt(t, 1, '3/4'); // bar 2 becomes shorter
  assert.equal(removed, 1, 'the chord on beat 4 no longer fits a 3/4 bar');
  assert.ok(!t.events.some((e) => e.id === late.id));
  const c = t.events.find((e) => e.sym === 'C');
  assert.deepEqual([c.start, c.len], [16 + 12, 12], 'bar 3 moved earlier and is 3/4 as well');
  setMeterAt(t, 2, '7/8');
  const c2 = t.events.find((e) => e.sym === 'C');
  assert.deepEqual([c2.start, c2.len], [28, 14], 'a whole-bar chord stays a whole bar');
});

test('meter changes survive encode/decode; old single-meter codes still load', () => {
  const t = createTrack({ bars: 3 });
  setMeterAt(t, 1, '11/8');
  append(t, chord('Dm7'), 16);
  const code = encodeTrack(t);
  assert.match(code, /^4\/4@0\+11\/8@1\.3\.2~/);
  const back = decodeTrack(code);
  assert.deepEqual(back.meters, t.meters);
  assert.equal(decodeTrack('3.2.2~0_12_C_60').meters[0].num, 3);
  assert.equal(decodeTrack('7/3@0.2.2'), null);
});

test('deleting a bar removes its chords, pulls later bars in, and keeps their meters', () => {
  const t = createTrack({ bars: 4 });
  setMeterAt(t, 2, '7/8'); // 4/4 4/4 7/8 7/8
  append(t, chord('A'), 16); // bar 1
  append(t, chord('B'), 8); // first half of bar 2
  append(t, chord('Held'), 8 + 14); // second half of bar 2 + all of bar 3
  append(t, chord('D'), 14); // bar 4
  const removed = deleteBar(t, 1);
  assert.equal(removed, 1, 'B lived only in bar 2');
  assert.equal(t.bars, 3);
  assert.deepEqual(t.meters.map((m) => `${m.num}/${m.den}@${m.bar}`), ['4/4@0', '7/8@1'], 'the 7/8 bars stay 7/8');
  assert.deepEqual(t.events.map((e) => [e.sym, e.start, e.len]), [['A', 0, 16], ['Held', 16, 14], ['D', 30, 14]],
    'the held chord keeps its part in bar 3; D moved left');
  assert.equal(deleteBar(createTrack({ bars: 1 }), 0), 0, 'the last bar cannot be deleted');
});

test('inserting a bar pushes later chords right and extends a chord held across it', () => {
  const t = createTrack({ bars: 2 });
  append(t, chord('Long'), 24); // bar 1 + half of bar 2
  append(t, chord('Tail'), 8);
  setMeterAt(t, 1, '3/4');
  const before = t.events.map((e) => [e.sym, e.start, e.len]);
  assert.deepEqual(before, [['Long', 0, 24], ['Tail', 24, 4]]);
  insertBar(t, 1); // new 3/4 bar before bar 2
  assert.equal(t.bars, 3);
  assert.deepEqual(t.meters.map((m) => `${m.num}/${m.den}@${m.bar}`), ['4/4@0', '3/4@1']);
  assert.deepEqual(t.events.map((e) => [e.sym, e.start, e.len]), [['Long', 0, 36], ['Tail', 36, 4]]);
  insertBar(t, 3, '7/8');
  assert.deepEqual(t.meters.map((m) => `${m.num}/${m.den}@${m.bar}`), ['4/4@0', '3/4@1', '7/8@3'], 'append in another meter');
});
