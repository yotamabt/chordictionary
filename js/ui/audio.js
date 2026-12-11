// Web Audio synth with a few instruments. No samples, no dependencies.
// Each note: instrument voice → release gain (cuts the note when the hold ends) → master.
import { midiToFreq } from '../theory/notes.js';

let ctx = null;
let master = null;
const voices = new Set();

export const INSTRUMENTS = [
  { id: 'piano', name: 'Piano' },
  { id: 'epiano', name: 'Electric piano' },
  { id: 'organ', name: 'Organ' },
  { id: 'pad', name: 'Warm pad' },
  { id: 'pluck', name: 'Synth pluck' },
  { id: 'bell', name: 'Bells' },
];

function ensure() {
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -16;
    comp.ratio.value = 4;
    master = ctx.createGain();
    master.gain.value = 0.8;
    master.connect(comp).connect(ctx.destination);
  }
  if (ctx.state === 'suspended') ctx.resume();
  return ctx;
}

/** Current audio clock (seconds), starting the context if needed. */
export function audioNow() {
  const ac = ensure();
  return ac ? ac.currentTime : 0;
}

export function setVolume(v) {
  ensure();
  if (master) master.gain.value = v;
}

/* ----------------------------------------------------------- building blocks */

function osc(ac, type, freq, t0, t1, dest, gain = 1, detuneCents = 0) {
  const o = ac.createOscillator();
  o.type = type;
  o.frequency.value = freq;
  o.detune.value = detuneCents;
  const g = ac.createGain();
  g.gain.value = gain;
  o.connect(g).connect(dest);
  o.start(t0);
  o.stop(t1);
  return o;
}

/** Attack → decay → sustain envelope on a gain node. */
function adsr(param, t0, { a = 0.005, peak, d = 0.3, s = 0.0001, tail = null }) {
  param.setValueAtTime(0.0001, t0);
  param.exponentialRampToValueAtTime(peak, t0 + a);
  param.exponentialRampToValueAtTime(Math.max(0.0001, s), t0 + a + d);
  if (tail) param.exponentialRampToValueAtTime(0.0001, t0 + a + d + tail);
}

/* ---------------------------------------------------------------- instruments */
// Each returns the natural end time (decaying instruments stop on their own).

const VOICES = {
  piano: {
    release: 0.18,
    build(ac, dest, f, t0, end, vel, midi) {
      const decay = Math.max(0.8, 3.2 * (1.2 - (midi - 48) / 70));
      const env = ac.createGain();
      adsr(env.gain, t0, { a: 0.006, peak: 0.24 * vel, d: 0.3, s: 0.09 * vel, tail: decay });
      const lp = ac.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(Math.min(16000, f * 9), t0);
      lp.frequency.exponentialRampToValueAtTime(Math.max(400, f * 2.2), t0 + decay);
      lp.connect(env).connect(dest);
      const stop = Math.min(end, t0 + decay + 0.4);
      return [
        osc(ac, 'triangle', f, t0, stop, lp, 0.9),
        osc(ac, 'sine', f * 2, t0, stop, lp, 0.32),
        osc(ac, 'sine', f * 3, t0, stop, lp, 0.1),
        osc(ac, 'sine', f, t0, stop, lp, 0.35, 4),
      ];
    },
  },
  epiano: {
    release: 0.25,
    build(ac, dest, f, t0, end, vel) {
      const env = ac.createGain();
      adsr(env.gain, t0, { a: 0.004, peak: 0.26 * vel, d: 1.2, s: 0.07 * vel, tail: 2.8 });
      env.connect(dest);
      const stop = Math.min(end, t0 + 4.5);
      // FM: modulator at 1× gives the bell-ish body, a quick 14× "tine" adds the bark
      const mod = ac.createOscillator();
      mod.frequency.value = f;
      const idx = ac.createGain();
      idx.gain.setValueAtTime(f * 1.6 * vel, t0);
      idx.gain.exponentialRampToValueAtTime(f * 0.15, t0 + 1.2);
      mod.connect(idx);
      const car = ac.createOscillator();
      car.frequency.value = f;
      idx.connect(car.frequency);
      car.connect(env);
      mod.start(t0); car.start(t0); mod.stop(stop); car.stop(stop);
      const tine = ac.createGain();
      adsr(tine.gain, t0, { a: 0.002, peak: 0.05 * vel, d: 0.12 });
      tine.connect(dest);
      return [car, mod, osc(ac, 'sine', f * 7, t0, t0 + 0.2, tine, 1)];
    },
  },
  organ: {
    release: 0.06,
    build(ac, dest, f, t0, end, vel) {
      const env = ac.createGain();
      adsr(env.gain, t0, { a: 0.012, peak: 0.08 * vel, d: 0.05, s: 0.075 * vel });
      // gentle "leslie" wobble
      const lfo = ac.createOscillator();
      lfo.frequency.value = 5.6;
      const depth = ac.createGain();
      depth.gain.value = 0.012 * vel;
      lfo.connect(depth).connect(env.gain);
      lfo.start(t0); lfo.stop(end);
      env.connect(dest);
      const bars = [[0.5, 0.5], [1, 1], [2, 0.7], [3, 0.35], [4, 0.3], [6, 0.12], [8, 0.1]];
      return [lfo, ...bars.map(([m, g]) => osc(ac, 'sine', f * m, t0, end, env, g))];
    },
  },
  pad: {
    release: 1.1,
    build(ac, dest, f, t0, end, vel) {
      const env = ac.createGain();
      adsr(env.gain, t0, { a: 0.45, peak: 0.07 * vel, d: 0.6, s: 0.055 * vel });
      const lp = ac.createBiquadFilter();
      lp.type = 'lowpass';
      lp.Q.value = 0.6;
      lp.frequency.setValueAtTime(Math.min(900, f * 2), t0);
      lp.frequency.linearRampToValueAtTime(Math.min(3200, f * 5), t0 + 0.8);
      lp.connect(env).connect(dest);
      return [-9, 0, 9].map((c) => osc(ac, 'sawtooth', f, t0, end, lp, 0.5, c))
        .concat(osc(ac, 'sine', f / 2, t0, end, lp, 0.6));
    },
  },
  pluck: {
    release: 0.12,
    build(ac, dest, f, t0, end, vel) {
      const env = ac.createGain();
      adsr(env.gain, t0, { a: 0.003, peak: 0.2 * vel, d: 0.18, s: 0.05 * vel, tail: 0.9 });
      const lp = ac.createBiquadFilter();
      lp.type = 'lowpass';
      lp.Q.value = 3;
      lp.frequency.setValueAtTime(Math.min(14000, f * 14), t0);
      lp.frequency.exponentialRampToValueAtTime(Math.max(300, f * 1.5), t0 + 0.35);
      lp.connect(env).connect(dest);
      const stop = Math.min(end, t0 + 1.3);
      return [osc(ac, 'sawtooth', f, t0, stop, lp, 0.6), osc(ac, 'square', f, t0, stop, lp, 0.25, 6)];
    },
  },
  bell: {
    release: 0.5,
    build(ac, dest, f, t0, end, vel) {
      const env = ac.createGain();
      adsr(env.gain, t0, { a: 0.003, peak: 0.16 * vel, d: 0.5, s: 0.05 * vel, tail: 3 });
      env.connect(dest);
      const stop = Math.min(end, t0 + 4);
      const mod = ac.createOscillator();
      mod.frequency.value = f * 3.5;
      const idx = ac.createGain();
      idx.gain.setValueAtTime(f * 2.2, t0);
      idx.gain.exponentialRampToValueAtTime(f * 0.2, t0 + 2.5);
      mod.connect(idx);
      const car = ac.createOscillator();
      car.frequency.value = f;
      idx.connect(car.frequency);
      car.connect(env);
      mod.start(t0); car.start(t0); mod.stop(stop); car.stop(stop);
      return [car, mod];
    },
  },
};

/**
 * Schedule a note. `at` = absolute audio time, or `when` = seconds from now.
 * `hold` = how long the key is held (decaying instruments may fade earlier).
 */
export function playNote(midi, {
  when = 0, at = null, hold = 1.6, velocity = 0.8, instrument = 'piano', group = null,
} = {}) {
  const ac = ensure();
  if (!ac) return;
  const spec = VOICES[instrument] || VOICES.piano;
  const t0 = Math.max(ac.currentTime + 0.005, at ?? ac.currentTime + 0.01 + when);
  const end = t0 + hold + spec.release + 0.05;
  const out = ac.createGain();
  out.gain.setValueAtTime(1, t0);
  out.gain.setTargetAtTime(0, t0 + hold, spec.release / 4);
  out.connect(master);
  const oscs = spec.build(ac, out, midiToFreq(midi), t0, end, velocity, midi);
  const voice = { out, oscs, group, start: t0, end };
  voices.add(voice);
  oscs[0].onended = () => { voices.delete(voice); out.disconnect(); };
}

/** Play several notes: style = block | strum | arpeggio. Returns total seconds. */
export function playChord(midis, {
  style = 'block', when = 0, at = null, hold = 1.8, instrument = 'piano', group = null,
} = {}) {
  const sorted = [...midis].sort((a, b) => a - b);
  const velocity = Math.min(0.85, 1.4 / Math.sqrt(sorted.length || 1));
  const gap = style === 'strum' ? 0.035 : style === 'arpeggio' ? 0.2 : 0;
  const base = at ?? audioNow() + 0.01 + when;
  sorted.forEach((m, i) => playNote(m, { at: base + i * gap, hold: Math.max(0.15, hold - i * gap), velocity, instrument, group }));
  return sorted.length * gap + hold;
}

/** Metronome click at an absolute audio time. */
export function click(at, accent = false) {
  const ac = ensure();
  if (!ac) return;
  const g = ac.createGain();
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(accent ? 0.35 : 0.18, at + 0.002);
  g.gain.exponentialRampToValueAtTime(0.0001, at + 0.05);
  g.connect(master);
  const o = osc(ac, 'square', accent ? 1760 : 1320, at, at + 0.06, g, 0.5);
  const voice = { out: g, oscs: [o] };
  voices.add(voice);
  o.onended = () => voices.delete(voice);
}

/** Quickly fade out every voice of a group (e.g. the timeline's chords) that is sounding or scheduled. */
export function stopGroup(group) {
  if (!ctx) return;
  const now = ctx.currentTime;
  for (const v of voices) {
    if (v.group !== group) continue;
    v.out.gain.cancelScheduledValues(now);
    v.out.gain.setTargetAtTime(0, now, 0.015);
    v.oscs.forEach((o) => { try { o.stop(now + 0.08); } catch { /* not started or already stopped */ } });
    voices.delete(v);
  }
}

/* ---------------------------------------------------------------- drums */

let noise = null;
const drumBuses = {};

function noiseBuffer(ac) {
  if (!noise) {
    noise = ac.createBuffer(1, ac.sampleRate, ac.sampleRate);
    const d = noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  return noise;
}

/** One bus per kit; the lo-fi kit runs through a dark filter and a touch of saturation. */
function drumBus(ac, kit) {
  if (drumBuses[kit]) return drumBuses[kit];
  const gain = ac.createGain();
  let head = gain;
  if (kit === 'lofi') {
    const lp = ac.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 3200;
    const shaper = ac.createWaveShaper();
    const curve = new Float32Array(1024);
    for (let i = 0; i < curve.length; i++) { const x = (i / 512) - 1; curve[i] = Math.tanh(1.8 * x); }
    shaper.curve = curve;
    gain.connect(shaper).connect(lp);
    head = lp;
  }
  head.connect(master);
  drumBuses[kit] = gain;
  return gain;
}

function noiseHit(ac, dest, t, { type = 'highpass', freq = 8000, q = 0.7, peak = 0.3, decay = 0.05, attack = 0.001 }) {
  const src = ac.createBufferSource();
  src.buffer = noiseBuffer(ac);
  const f = ac.createBiquadFilter();
  f.type = type;
  f.frequency.value = freq;
  f.Q.value = q;
  const g = ac.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(peak, t + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
  src.connect(f).connect(g).connect(dest);
  src.start(t, Math.random() * 0.5);
  src.stop(t + attack + decay + 0.05);
  return src;
}

function toneHit(ac, dest, t, { type = 'sine', from, to, sweep, peak, decay }) {
  const o = ac.createOscillator();
  o.type = type;
  o.frequency.setValueAtTime(from, t);
  o.frequency.exponentialRampToValueAtTime(to, t + sweep);
  const g = ac.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(peak, t + 0.002);
  g.gain.exponentialRampToValueAtTime(0.0001, t + decay);
  o.connect(g).connect(dest);
  o.start(t);
  o.stop(t + decay + 0.05);
  return o;
}

const DRUMS = {
  kick(ac, out, t, v, kit) {
    const boom = kit === '808';
    return [
      toneHit(ac, out, t, { from: boom ? 120 : 160, to: boom ? 42 : 48, sweep: boom ? 0.12 : 0.08, peak: 0.95 * v, decay: boom ? 0.9 : 0.32 }),
      noiseHit(ac, out, t, { freq: 3000, peak: 0.12 * v, decay: 0.012 }),
    ];
  },
  snare(ac, out, t, v, kit) {
    return [
      toneHit(ac, out, t, { type: 'triangle', from: 220, to: 170, sweep: 0.05, peak: 0.35 * v, decay: 0.1 }),
      noiseHit(ac, out, t, { type: kit === '808' ? 'bandpass' : 'highpass', freq: kit === '808' ? 3500 : 1400, q: 0.8, peak: 0.45 * v, decay: kit === 'lofi' ? 0.14 : 0.2 }),
    ];
  },
  clap(ac, out, t, v) {
    return [0, 0.011, 0.022].map((d, i) => noiseHit(ac, out, t + d, {
      type: 'bandpass', freq: 1300, q: 1.2, peak: 0.5 * v, decay: i === 2 ? 0.16 : 0.012,
    }));
  },
  rim(ac, out, t, v) {
    return [
      toneHit(ac, out, t, { type: 'square', from: 1700, to: 1600, sweep: 0.01, peak: 0.16 * v, decay: 0.035 }),
      noiseHit(ac, out, t, { type: 'bandpass', freq: 2500, q: 3, peak: 0.2 * v, decay: 0.02 }),
    ];
  },
  hat(ac, out, t, v, kit) {
    return [noiseHit(ac, out, t, { freq: kit === 'lofi' ? 6000 : 8000, peak: 0.2 * v, decay: kit === '808' ? 0.035 : 0.045 })];
  },
  ohat(ac, out, t, v, kit) {
    return [noiseHit(ac, out, t, { freq: kit === 'lofi' ? 6000 : 7500, peak: 0.17 * v, decay: 0.32 })];
  },
  shaker(ac, out, t, v) {
    return [noiseHit(ac, out, t, { type: 'bandpass', freq: 6500, q: 1.5, peak: 0.12 * v, decay: 0.06, attack: 0.012 })];
  },
};

/** Schedule one drum hit at an absolute audio time. */
export function playDrum(lane, { at, velocity = 0.8, kit = 'studio', volume = 0.8 } = {}) {
  const ac = ensure();
  const fn = DRUMS[lane];
  if (!ac || !fn) return;
  const t = Math.max(ac.currentTime + 0.002, at ?? ac.currentTime);
  const out = ac.createGain();
  out.gain.value = volume;
  out.connect(drumBus(ac, kit));
  const nodes = fn(ac, out, t, velocity, kit);
  const voice = { out, oscs: nodes, group: 'drums', start: t };
  voices.add(voice);
  nodes[0].onended = () => { voices.delete(voice); out.disconnect(); };
}

export function stopAll() {
  if (!ctx) return;
  const now = ctx.currentTime;
  for (const v of voices) {
    v.out.gain.cancelScheduledValues(now);
    v.out.gain.setTargetAtTime(0, now, 0.012);
    v.oscs.forEach((o) => { try { o.stop(now + 0.05); } catch { /* not started or already stopped */ } });
  }
  voices.clear();
}
