import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createDrums, normalizeDrums, applyPreset, toggleStep, fitSteps, matchingPreset, swingOffset, hasHits, PRESETS, LANE_IDS,
  setDrumBars, copyBarToAll, addFill, drumStepAt, deriveGroove, stepsFor, fillEmptyGrooves,
} from '../js/model/drums.js';
import { validateProgression, eventsFromChordList } from '../js/model/progression.js';
import { makePayload, readPayload } from '../js/model/share.js';
import { createTrack, append, setMeterAt, metersInUse } from '../js/model/track.js';
import { trackToMidi } from '../js/model/midi.js';

const row = (d, key, lane) => d.grooves[key].pattern[lane];

test('every preset is well formed for its own meter', () => {
  for (const p of PRESETS) {
    for (const [lane, s] of Object.entries(p.lanes)) {
      assert.ok(LANE_IDS.includes(lane), `${p.id}: lane ${lane}`);
      assert.equal(s.length, stepsFor(p.meter), `${p.id}.${lane} length`);
      assert.match(s, /^[.xX]+$/);
    }
  }
  assert.deepEqual([stepsFor('7/8'), stepsFor('11/8'), stepsFor('13/8'), stepsFor('12/8'), stepsFor(5)], [14, 22, 26, 24, 20]);
});

test('patterns adapt to the meter and accept friendly input', () => {
  assert.equal(fitSteps('x...', 16), 'x...x...x...x...');
  assert.equal(fitSteps('x---o---2---', 8), 'x...x...');
  assert.equal(fitSteps('', 12), '............');
  const d = applyPreset(createDrums(3), 'rock', 3);
  assert.equal(row(d, '3/4', 'kick'), 'X.......X.x.');
  assert.equal(d.enabled, true);
  assert.equal(applyPreset(createDrums(), 'nope'), null);
});

test('normalize clamps values, rejects junk and reads the older one-pattern format', () => {
  const d = normalizeDrums({ enabled: true, kit: 'cowbell', swing: 250, volume: -3, bars: 1, pattern: { kick: 'x.x.', laser: 'xxxx' } }, 2);
  assert.deepEqual([d.enabled, d.kit, d.swing, d.volume], [true, 'studio', 100, 0]);
  assert.equal(row(d, '2/4', 'kick'), 'x.x.x.x.');
  assert.equal(d.grooves['2/4'].pattern.laser, undefined);
  assert.equal(normalizeDrums('nonsense').enabled, false);
  assert.ok(normalizeDrums({ grooves: { '99/7': { pattern: { kick: 'x' } } } }).grooves['4/4'], 'bad meter keys are ignored');
});

test('toggling cycles off → hit → accent; presets are recognised; swing only delays off-beats', () => {
  let d = createDrums();
  d = toggleStep(d, '4/4', 'kick', 0);
  assert.equal(row(d, '4/4', 'kick')[0], 'x');
  d = toggleStep(d, '4/4', 'kick', 0);
  assert.equal(row(d, '4/4', 'kick')[0], 'X');
  d = toggleStep(d, '4/4', 'kick', 0);
  assert.equal(row(d, '4/4', 'kick')[0], '.');
  assert.equal(hasHits(d), false);
  assert.equal(matchingPreset(applyPreset(d, 'funk'), 4), 'funk');
  const sw = { ...d, swing: 60 };
  assert.equal(swingOffset(sw, 0), 0);
  assert.equal(swingOffset(sw, 3), 0.3);
});

test('multi-bar grooves: lengthen, shorten, copy, fill', () => {
  let d = applyPreset(createDrums(), 'rock');
  d = setDrumBars(d, '4/4', 2);
  assert.equal(row(d, '4/4', 'kick'), 'X.......X.x.....'.repeat(2), 'the new bar repeats the groove');
  assert.equal(matchingPreset(d, 4), 'rock');
  d = toggleStep(d, '4/4', 'kick', 16 + 4);
  assert.equal(row(d, '4/4', 'kick').slice(16), 'X...x...X.x.....');
  assert.equal(matchingPreset(d, 4), null);
  assert.equal(row(setDrumBars(setDrumBars(d, '4/4', 4), '4/4', 1), '4/4', 'kick'), 'X.......X.x.....');
  assert.equal(setDrumBars(d, '4/4', 99).grooves['4/4'].bars, 8);
  assert.equal(row(copyBarToAll(d, '4/4', 1), '4/4', 'kick'), 'X...x...X.x.....'.repeat(2));
  const filled = addFill(d, '4/4');
  assert.equal(row(filled, '4/4', 'snare').slice(-4), 'xxxX');
  assert.equal(row(filled, '4/4', 'hat').slice(-4), '....');
});

test('each meter in a loop gets its own groove, derived from the main one', () => {
  const t = createTrack({ bars: 4 });
  setMeterAt(t, 3, '7/8');
  const d = normalizeDrums(applyPreset(createDrums(), 'rock'), metersInUse(t));
  assert.deepEqual(Object.keys(d.grooves), ['4/4', '7/8']);
  assert.equal(row(d, '7/8', 'kick'), 'X.......X.x...', 'derived by trimming the 4/4 bar to 14 steps');
  assert.equal(row(d, '4/4', 'kick'), 'X.......X.x.....');
  assert.equal(deriveGroove(d.grooves['7/8'], '7/8', '13/8').pattern.kick, 'X.......X.x...' + '.'.repeat(12), 'longer bars get rests');
  // a meter change away and back keeps the old groove
  const again = normalizeDrums(applyPreset(d, 'seven', '7/8'), [{ num: 4, den: 4 }]);
  assert.equal(row(normalizeDrums(again, metersInUse(t)), '7/8', 'kick'), 'X.......X.....');
});

test('drum positions: grooves count only the bars in their own meter', () => {
  const t = createTrack({ bars: 5 });
  setMeterAt(t, 2, '7/8'); // bars: 4/4 4/4 7/8 7/8 7/8
  setMeterAt(t, 4, '4/4'); // bars: 4/4 4/4 7/8 7/8 4/4
  let d = normalizeDrums(createDrums(), metersInUse(t));
  d = setDrumBars(d, '4/4', 2);
  const at = (pos) => { const r = drumStepAt(d, t, pos); return `${r.key}:${r.step}`; };
  assert.equal(at(0), '4/4:0');
  assert.equal(at(16 + 3), '4/4:19', 'bar 2 plays groove bar 2');
  assert.equal(at(32), '7/8:0');
  assert.equal(at(46 + 5), '7/8:5', 'the 7/8 groove is 1 bar, so it repeats');
  assert.equal(at(60), '4/4:0', 'the third 4/4 bar wraps to groove bar 1');
});

test('drums are stored with progressions and survive share payloads', () => {
  const events = eventsFromChordList([{ symbol: 'Am7' }, { symbol: 'D9' }]);
  const p = validateProgression({ title: 'Groove', events, drums: { enabled: true, kit: '808', pattern: { kick: 'x...' } } });
  assert.equal(p.drums.kit, '808');
  assert.equal(p.drums.grooves['4/4'].pattern.kick, 'x...x...x...x...');
  assert.equal(validateProgression({ title: 'No drums', events }).drums.enabled, false);

  const t = createTrack();
  setMeterAt(t, 2, '5/4');
  append(t, { sym: 'C', notes: [48, 52, 55] });
  const drums = normalizeDrums(applyPreset(createDrums(), 'boombap'), metersInUse(t));
  const back = readPayload(JSON.parse(JSON.stringify(makePayload({ track: t, tempo: 90, sound: 'piano', title: 'x', drums }))));
  assert.deepEqual(back.drums, drums);
});

test('MIDI: drums on channel 10, swing, grooves per meter, time signatures at changes', () => {
  const t = createTrack({ bars: 1 });
  append(t, { sym: 'C', notes: [48] }, 16);
  const drums = normalizeDrums({ enabled: true, swing: 100, pattern: { kick: 'x...............', hat: '.x..............' } });
  const bytes = trackToMidi(t, { tempo: 120, drums });
  const ons = [];
  for (let i = 22; i < bytes.length - 2; i++) if (bytes[i] === 0x99) ons.push(bytes[i + 1]);
  assert.deepEqual(ons.sort(), [36, 42]);
  assert.equal(trackToMidi(t, { drums: { ...drums, enabled: false } }).includes(0x99), false);

  const odd = createTrack({ bars: 3 });
  setMeterAt(odd, 1, '7/8');
  setMeterAt(odd, 2, '4/4');
  let d2 = normalizeDrums({ enabled: true }, metersInUse(odd));
  d2 = toggleStep(d2, '4/4', 'kick', 0);
  d2 = toggleStep(d2, '7/8', 'snare', 0);
  const out = trackToMidi(odd, { drums: d2 });
  const sigs = [];
  const hits = [];
  for (let i = 22; i < out.length - 6; i++) {
    if (out[i] === 0xff && out[i + 1] === 0x58) sigs.push(`${out[i + 3]}/${2 ** out[i + 4]}`);
    if (out[i] === 0x99) hits.push(out[i + 1]);
  }
  assert.deepEqual(sigs, ['4/4', '7/8', '4/4']);
  assert.deepEqual(hits, [36, 38, 36], 'kick in 4/4 bars, snare in the 7/8 bar');
});

test('applying a groove fills other meters that are still empty, never ones you programmed', () => {
  let d = createDrums([{ num: 4, den: 4 }, { num: 7, den: 8 }, { num: 5, den: 4 }]);
  d = toggleStep(d, '5/4', 'rim', 0); // the 5/4 groove has been programmed by hand
  d = fillEmptyGrooves(applyPreset(d, 'rock', '4/4'), '4/4', ['4/4', '7/8', '5/4']);
  assert.equal(row(d, '7/8', 'kick'), 'X.......X.x...', 'empty 7/8 groove follows the new groove');
  assert.equal(row(d, '5/4', 'rim')[0], 'x', 'hand-made 5/4 groove is kept');
  assert.equal(row(d, '5/4', 'kick'), '.'.repeat(20));
});
