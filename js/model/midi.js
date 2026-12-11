// Standard MIDI File (format 0) export of a chord track. Chord names become marker events,
// so they show up in a DAW's arrangement. Pure function: track → bytes.
import { TPB, totalTicks, layout } from './track.js';
import { LANES, swingOffset, drumStepAt } from './drums.js';

export const PPQ = 480;
const TICK = PPQ / TPB; // MIDI ticks per track tick (a 16th note)

// General MIDI programs that best match the built-in sounds
export const GM_PROGRAMS = { piano: 0, epiano: 4, organ: 16, pad: 89, pluck: 45, bell: 14 };

function vlq(n) {
  const out = [n & 0x7f];
  let v = n >>> 7;
  while (v) {
    out.unshift((v & 0x7f) | 0x80);
    v >>>= 7;
  }
  return out;
}

const text = (s) => [...new TextEncoder().encode(s)];
const meta = (type, data) => [0xff, type, ...vlq(data.length), ...data];
const u32 = (n) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];

export function trackToMidi(track, {
  tempo = 90, sound = 'piano', title = 'Chordictionary loop', velocity = 84, drums = null,
} = {}) {
  const usPerBeat = Math.round(60_000_000 / tempo);
  const events = [
    { t: 0, order: 0, bytes: meta(0x03, text(title)) },
    { t: 0, order: 0, bytes: meta(0x51, [(usPerBeat >> 16) & 255, (usPerBeat >> 8) & 255, usPerBeat & 255]) },
    { t: 0, order: 0, bytes: [0xc0, GM_PROGRAMS[sound] ?? 0] },
  ];
  // a time signature at the start and at every meter change (denominator as a power of two)
  const { starts } = layout(track);
  for (const m of track.meters) {
    events.push({ t: starts[m.bar] * TICK, order: 0, bytes: meta(0x58, [m.num, Math.log2(m.den), 24, 8]) });
  }
  for (const e of track.events) {
    const on = e.start * TICK;
    const off = (e.start + e.len) * TICK;
    events.push({ t: on, order: 1, bytes: meta(0x06, text(e.sym)) });
    for (const n of new Set(e.notes)) {
      events.push({ t: off, order: 0, bytes: [0x80, n, 0] }); // offs sort before ons at the same time
      events.push({ t: on, order: 2, bytes: [0x90, n, velocity] });
    }
  }
  // drums: General MIDI channel 10, each bar playing its meter's groove
  if (drums?.enabled) {
    for (let pos = 0; pos < totalTicks(track); pos++) {
      const at = drumStepAt(drums, track, pos); // each meter plays its own groove
      if (!at) continue;
      const { step } = at;
      for (const lane of LANES) {
        const hit = (at.groove.pattern[lane.id] || '')[step];
        if (hit !== 'x' && hit !== 'X') continue;
        const on = pos * TICK + Math.round(swingOffset(drums, step) * TICK);
        events.push({ t: on, order: 2, bytes: [0x99, lane.gm, hit === 'X' ? 112 : 84] });
        events.push({ t: on + TICK / 2, order: 0, bytes: [0x89, lane.gm, 0] });
      }
    }
  }
  events.sort((a, b) => a.t - b.t || a.order - b.order);

  const body = [];
  let last = 0;
  for (const ev of events) {
    body.push(...vlq(ev.t - last), ...ev.bytes);
    last = ev.t;
  }
  const end = Math.max(last, totalTicks(track) * TICK);
  body.push(...vlq(end - last), 0xff, 0x2f, 0x00);

  return new Uint8Array([
    ...text('MThd'), ...u32(6), 0, 0, 0, 1, (PPQ >> 8) & 255, PPQ & 255,
    ...text('MTrk'), ...u32(body.length), ...body,
  ]);
}
