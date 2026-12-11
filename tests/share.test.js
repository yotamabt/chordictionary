import test from 'node:test';
import assert from 'node:assert/strict';
import { createTrack, append, encodeTrack } from '../js/model/track.js';
import {
  makePayload, readPayload, packPayload, unpackPayload, payloadId, MAX_EVENTS,
} from '../js/model/share.js';
import { trackToMidi, PPQ } from '../js/model/midi.js';

function longLoop(bars = 64) {
  const t = createTrack({ bars: 1 });
  const syms = ['Dm9', 'G13', 'Cmaj9', 'A7b13'];
  for (let i = 0; i < bars * 2; i++) append(t, { sym: syms[i % 4], notes: [38 + (i % 5), 53, 57, 60, 64, 67] }, 8);
  return t;
}

test('payloads validate and normalise untrusted input', () => {
  const p = makePayload({ track: longLoop(2), tempo: 96.4, sound: 'pad', title: '  My\nloop ' });
  assert.equal(p.title, 'My loop');
  assert.equal(p.tempo, 96);
  assert.deepEqual(readPayload(JSON.parse(JSON.stringify(p))), p);
  assert.equal(readPayload({ ...p, app: 'other' }), null);
  assert.equal(readPayload({ ...p, track: 'garbage' }), null);
  assert.equal(readPayload({ ...p, tempo: 9999 }).tempo, 90);
  assert.equal(readPayload({ ...p, sound: '<script>' }).sound, 'piano');
  assert.equal(readPayload(null), null);
  const huge = createTrack({ bars: 64 });
  huge.events = Array.from({ length: MAX_EVENTS + 1 }, (_, i) => ({ id: `${i}`, start: i, len: 1, sym: 'C', notes: [60] }));
  huge.bars = 2000; // bypass the model's own limits to simulate a hostile payload
  assert.equal(readPayload({ ...p, track: encodeTrack(huge) }), null);
});

test('packed links round-trip and are much shorter than the raw track', async () => {
  const p = makePayload({ track: longLoop(64), tempo: 120, sound: 'epiano', title: 'Long one' });
  const packed = await packPayload(p);
  assert.match(packed, /^d[A-Za-z0-9_-]+$/);
  assert.deepEqual(await unpackPayload(packed), p);
  assert.ok(packed.length * 3 < encodeURIComponent(p.track).length, `${packed.length} vs ${p.track.length}`);
  assert.equal(await unpackPayload('dnot-base64!!'), null);
  assert.equal(await unpackPayload('x123'), null);
});

test('payload ids are stable and content-addressed', async () => {
  const a = makePayload({ track: longLoop(1), tempo: 90, sound: 'piano', title: 'A' });
  const b = makePayload({ track: longLoop(1), tempo: 91, sound: 'piano', title: 'A' });
  assert.equal(await payloadId(a), await payloadId({ ...a }));
  assert.notEqual(await payloadId(a), await payloadId(b));
  assert.match(await payloadId(a), /^[A-Za-z0-9_-]{10}$/);
});

test('MIDI export writes a valid format-0 file with notes and chord markers', () => {
  const t = createTrack();
  append(t, { sym: 'Cmaj7', notes: [48, 52, 55, 59] }, 16);
  append(t, { sym: 'Am7', notes: [45, 48, 52, 55] }, 8);
  const bytes = trackToMidi(t, { tempo: 120, title: 'Test' });
  const str = (i, n) => String.fromCharCode(...bytes.slice(i, i + n));
  assert.equal(str(0, 4), 'MThd');
  assert.equal((bytes[12] << 8) | bytes[13], PPQ);
  assert.equal(str(14, 4), 'MTrk');
  const len = (bytes[18] << 24) | (bytes[19] << 16) | (bytes[20] << 8) | bytes[21];
  assert.equal(bytes.length, 22 + len);
  assert.deepEqual([...bytes.slice(-3)], [0xff, 0x2f, 0x00]);
  let ons = 0;
  for (let i = 22; i < bytes.length - 2; i++) if (bytes[i] === 0x90 && bytes[i + 2] === 84) ons++;
  assert.equal(ons, 8);
  const all = String.fromCharCode(...bytes);
  assert.ok(all.includes('Cmaj7') && all.includes('Am7'));
});
