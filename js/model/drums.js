// Drums: one groove per meter used in the loop (a 4/4 groove, a 7/8 groove…). Each groove is 1–8
// bars of 16th-note steps per lane, written as strings: "." off, "x" hit, "X" accent; a lane's
// string covers all of the groove's bars back to back. Bars of a given meter play that meter's
// groove, counting only the bars in that meter. Shared by the browser, the server and MCP.
import { parseMeter, meterKey, ticksPerBar } from './meter.js';
import { barAt, layout } from './track.js';

export const LANES = [
  { id: 'kick', name: 'Kick', gm: 36 },
  { id: 'snare', name: 'Snare', gm: 38 },
  { id: 'clap', name: 'Clap', gm: 39 },
  { id: 'rim', name: 'Rim', gm: 37 },
  { id: 'hat', name: 'Hi-hat', gm: 42 },
  { id: 'ohat', name: 'Open hat', gm: 46 },
  { id: 'shaker', name: 'Shaker', gm: 70 },
];
export const LANE_IDS = LANES.map((l) => l.id);

export const KITS = [
  { id: 'studio', name: 'Studio kit' },
  { id: '808', name: '808' },
  { id: 'lofi', name: 'Lo-fi' },
];
export const KIT_IDS = KITS.map((k) => k.id);

/** Built-in grooves, written for their own meter (other meters trim or repeat them). */
export const PRESETS = [
  { id: 'rock', name: 'Rock', meter: '4/4', kit: 'studio', swing: 0, lanes: { kick: 'X.......X.x.....', snare: '....X.......X...', hat: 'x.x.x.x.x.x.x.x.' } },
  { id: 'pop', name: 'Pop', meter: '4/4', kit: 'studio', swing: 0, lanes: { kick: 'X.....x.X.......', snare: '....X.......X...', clap: '....x.......x...', hat: 'x.xxx.xxx.xxx.xx' } },
  { id: 'house', name: 'Four on the floor', meter: '4/4', kit: '808', swing: 0, lanes: { kick: 'X...X...X...X...', clap: '....X.......X...', ohat: '..x...x...x...x.', shaker: 'x.x.x.x.x.x.x.x.' } },
  { id: 'boombap', name: 'Boom bap', meter: '4/4', kit: 'studio', swing: 35, lanes: { kick: 'X......x.xX.....', snare: '....X.......X...', hat: 'x.x.x.x.x.x.x.x.', ohat: '..............x.' } },
  { id: 'lofi', name: 'Lo-fi', meter: '4/4', kit: 'lofi', swing: 45, lanes: { kick: 'X.......x.x.....', rim: '....X.......X...', hat: 'x.x.x.xxx.x.x.x.', shaker: '.x.x.x.x.x.x.x.x' } },
  { id: 'trap', name: 'Trap', meter: '4/4', kit: '808', swing: 0, lanes: { kick: 'X......X..X.....', clap: '........X.......', hat: 'x.x.x.x.xxx.x.xx', ohat: '......x.........' } },
  { id: 'funk', name: 'Funk', meter: '4/4', kit: 'studio', swing: 15, lanes: { kick: 'X..x..x...X..x..', snare: '....X..x.x..X...', hat: 'XxxxXxxxXxxxXxxx' } },
  { id: 'bossa', name: 'Bossa nova', meter: '4/4', kit: 'studio', swing: 0, lanes: { kick: 'X..xX..xX..xX..x', rim: 'x..x..x...x..x..', shaker: 'xxxxxxxxxxxxxxxx' } },
  { id: 'onedrop', name: 'Reggae one-drop', meter: '4/4', kit: 'studio', swing: 20, lanes: { kick: '........X.......', rim: '........X.......', hat: '..x...x...x...x.' } },
  { id: 'waltz', name: 'Waltz', meter: '3/4', kit: 'studio', swing: 0, lanes: { kick: 'X...........', snare: '....x...x...', hat: 'x.x.x.x.x.x.' } },
  { id: 'five', name: 'Five (3+2)', meter: '5/4', kit: 'studio', swing: 10, lanes: { kick: 'X.......x...X.......', snare: '........X.......X...', rim: '......x.............', hat: 'x.x.x.x.x.x.x.x.x.x.' } },
  { id: 'seven', name: 'Seven (2+2+3)', meter: '7/8', kit: 'studio', swing: 0, lanes: { kick: 'X.......X.....', snare: '....X.......x.', hat: 'X.x.X.x.X.x.x.' } },
  { id: 'sixeight', name: '6/8 ballad', meter: '6/8', kit: 'studio', swing: 0, lanes: { kick: 'X.........x.', snare: '......X.....', hat: 'X.x.x.X.x.x.' } },
  { id: 'shuffle', name: '12/8 shuffle', meter: '12/8', kit: 'studio', swing: 0, lanes: { kick: 'X...........X.....x.....', snare: '......X...........X.....', hat: 'X.x.x.X.x.x.X.x.x.X.x.x.' } },
  { id: 'eleven', name: 'Eleven (2+2+2+2+3)', meter: '11/8', kit: 'studio', swing: 0, lanes: { kick: 'X.......X.......X.....', snare: '....X.......X.......x.', hat: 'X.x.X.x.X.x.X.x.X.x.x.' } },
  { id: 'thirteen', name: 'Thirteen (2+2+2+2+2+3)', meter: '13/8', kit: 'studio', swing: 0, lanes: { kick: 'X.......X.......X.........', snare: '....X.......X.......X...x.', hat: 'X.x.X.x.X.x.X.x.X.x.X.x.x.' } },
];
export const PRESET_IDS = PRESETS.map((p) => p.id);

export const MAX_DRUM_BARS = 8;
const MAX_GROOVES = 8;
const clampBars = (n) => Math.min(MAX_DRUM_BARS, Math.max(1, Math.round(Number(n)) || 1));

function asMeter(m) {
  if (typeof m === 'number') return { num: m, den: 4 };
  return parseMeter(m) || { num: 4, den: 4 };
}

/** Meters argument: a list of meters, a single meter, "7/8", or a beats-per-bar number. */
function asMeterList(arg) {
  const list = Array.isArray(arg) ? arg.map(asMeter) : [asMeter(arg ?? 4)];
  return list.length ? list : [{ num: 4, den: 4 }];
}

/** Steps (16ths) in one bar of a meter. Accepts a meter, "7/8", or a beats-per-bar number (n/4). */
export const stepsFor = (meter) => ticksPerBar(asMeter(meter));

/** Normalise one lane's step string to exactly `steps` characters (repeat or trim). */
export function fitSteps(str, steps) {
  const clean = String(str ?? '').replace(/[^.xX\-o0-9]/g, '').replace(/[-0]/g, '.').replace(/[o1]/g, 'x').replace(/[2-9]/g, 'X');
  if (!clean.length) return '.'.repeat(steps);
  let out = clean;
  while (out.length < steps) out += clean;
  return out.slice(0, steps);
}

export function createGroove(meter, bars = 1) {
  const n = clampBars(bars);
  const steps = stepsFor(meter) * n;
  return { bars: n, pattern: Object.fromEntries(LANE_IDS.map((id) => [id, '.'.repeat(steps)])) };
}

function normalizeGroove(input, meter) {
  const bars = clampBars(input?.bars ?? 1);
  const steps = stepsFor(meter) * bars; // shorter strings (e.g. 1-bar patterns) repeat to fill
  const pattern = {};
  for (const id of LANE_IDS) pattern[id] = fitSteps(input?.pattern?.[id], steps);
  return { bars, pattern };
}

/** A groove for another meter, made bar by bar from an existing one (trim, or pad with rests). */
export function deriveGroove(groove, fromMeter, toMeter) {
  const a = stepsFor(fromMeter);
  const b = stepsFor(toMeter);
  const pattern = {};
  for (const id of LANE_IDS) {
    let out = '';
    for (let bar = 0; bar < groove.bars; bar++) out += groove.pattern[id].slice(bar * a, (bar + 1) * a).padEnd(b, '.').slice(0, b);
    pattern[id] = out;
  }
  return { bars: groove.bars, pattern };
}

export function createDrums(meters = 4, bars = 1) {
  return {
    enabled: false,
    kit: 'studio',
    swing: 0,
    volume: 0.8,
    grooves: Object.fromEntries(asMeterList(meters).map((m) => [meterKey(m), createGroove(m, bars)])),
  };
}

/**
 * Coerce anything (stored data, API/MCP input, older one-pattern drums) into valid drums with a
 * groove for every meter in `meters` (the loop's meters; the first is the main one).
 */
export function normalizeDrums(input, meters = 4) {
  const list = asMeterList(meters);
  const base = createDrums(list);
  if (!input || typeof input !== 'object') return base;
  const swing = Number(input.swing);
  const volume = Number(input.volume);

  // existing grooves, plus the older single-pattern format (written for the loop's main meter)
  const given = new Map();
  if (input.grooves && typeof input.grooves === 'object') {
    for (const [key, g] of Object.entries(input.grooves)) {
      const m = parseMeter(key);
      if (m && given.size < MAX_GROOVES) given.set(meterKey(m), { meter: m, groove: normalizeGroove(g, m) });
    }
  }
  if (input.pattern && !given.has(meterKey(list[0]))) {
    given.set(meterKey(list[0]), { meter: list[0], groove: normalizeGroove(input, list[0]) });
  }
  const source = [...given.values()][0];
  const grooves = {};
  for (const m of list) {
    const key = meterKey(m);
    if (given.has(key)) grooves[key] = given.get(key).groove;
    else grooves[key] = source ? deriveGroove(source.groove, source.meter, m) : createGroove(m);
  }
  // keep a few unused grooves, so changing a meter back restores its groove
  for (const [key, g] of given) if (!grooves[key] && Object.keys(grooves).length < MAX_GROOVES) grooves[key] = g.groove;

  return {
    enabled: input.enabled === true,
    kit: KIT_IDS.includes(input.kit) ? input.kit : base.kit,
    swing: Number.isFinite(swing) ? Math.round(Math.min(100, Math.max(0, swing))) : 0,
    volume: Number.isFinite(volume) ? Math.min(1, Math.max(0, Math.round(volume * 100) / 100)) : base.volume,
    grooves,
  };
}

const withGroove = (drums, key, groove) => ({ ...drums, grooves: { ...drums.grooves, [key]: groove } });

/** Fill the groove for `meter` with a preset (keeping its length in bars). */
export function applyPreset(drums, presetId, meter = 4) {
  const p = PRESETS.find((x) => x.id === presetId);
  if (!p) return null;
  const m = asMeter(meter);
  const key = meterKey(m);
  const bars = drums.grooves[key]?.bars ?? 1;
  const steps = stepsFor(m);
  const pattern = {};
  for (const id of LANE_IDS) pattern[id] = fitSteps(p.lanes[id], steps).repeat(bars);
  return { ...withGroove(drums, key, { bars, pattern }), enabled: true, kit: p.kit, swing: p.swing };
}

/** Give every still-empty groove (of the meters listed) a version of `meter`'s groove. */
export function fillEmptyGrooves(drums, meter, meters) {
  const from = asMeter(meter);
  const src = drums.grooves[meterKey(from)];
  const grooves = { ...drums.grooves };
  for (const m of asMeterList(meters)) {
    const g = grooves[meterKey(m)];
    if (meterKey(m) !== meterKey(from) && (!g || !LANE_IDS.some((id) => /[xX]/.test(g.pattern[id])))) {
      grooves[meterKey(m)] = deriveGroove(src, from, m);
    }
  }
  return { ...drums, grooves };
}

/** Cycle a step: off → hit → accent → off. */
export function toggleStep(drums, meter, lane, step) {
  const key = meterKey(asMeter(meter));
  const g = drums.grooves[key];
  const s = g.pattern[lane];
  const next = { '.': 'x', x: 'X', X: '.' }[s[step]] ?? 'x';
  return withGroove(drums, key, { ...g, pattern: { ...g.pattern, [lane]: s.slice(0, step) + next + s.slice(step + 1) } });
}

export const hasHits = (drums) => Object.values(drums.grooves).some((g) => LANE_IDS.some((id) => /[xX]/.test(g.pattern[id])));

/** Which preset (if any) a groove currently matches, for the preset picker. */
export function matchingPreset(drums, meter = 4) {
  const m = asMeter(meter);
  const g = drums.grooves[meterKey(m)];
  if (!g) return null;
  for (const p of PRESETS) {
    if (LANE_IDS.every((id) => fitSteps(p.lanes[id], stepsFor(m)).repeat(g.bars) === g.pattern[id])) return p.id;
  }
  return null;
}

/** Change a groove's length; new bars repeat the existing ones, so the groove carries over. */
export function setDrumBars(drums, meter, bars) {
  const m = asMeter(meter);
  const key = meterKey(m);
  const g = drums.grooves[key];
  const n = clampBars(bars);
  const steps = stepsFor(m);
  const pattern = {};
  for (const id of LANE_IDS) {
    let out = '';
    for (let b = 0; b < n; b++) out += g.pattern[id].slice((b % g.bars) * steps, ((b % g.bars) + 1) * steps);
    pattern[id] = out;
  }
  return withGroove(drums, key, { bars: n, pattern });
}

/** Copy one bar of a groove over its other bars. */
export function copyBarToAll(drums, meter, bar) {
  const m = asMeter(meter);
  const key = meterKey(m);
  const g = drums.grooves[key];
  const steps = stepsFor(m);
  const pattern = {};
  for (const id of LANE_IDS) pattern[id] = g.pattern[id].slice(bar * steps, (bar + 1) * steps).repeat(g.bars);
  return withGroove(drums, key, { ...g, pattern });
}

/** A snare roll on the last four 16ths of a groove's last bar (hats and claps make room). */
export function addFill(drums, meter) {
  const m = asMeter(meter);
  const key = meterKey(m);
  const g = drums.grooves[key];
  const total = stepsFor(m) * g.bars;
  const from = total - 4;
  const set = (str, part) => str.slice(0, from) + part + str.slice(total);
  const pattern = { ...g.pattern };
  pattern.snare = set(pattern.snare, 'xxxX');
  for (const id of ['hat', 'ohat', 'clap', 'rim', 'shaker']) pattern[id] = set(pattern[id], '....');
  return { ...withGroove(drums, key, { ...g, pattern }), enabled: true };
}

/* ---------------------------------------------------------------- playback */

const occurrences = new WeakMap();

/** For each bar: how many earlier bars share its meter (so each meter's groove counts its own bars). */
function occurrenceIndex(t) {
  const l = layout(t);
  let arr = occurrences.get(l);
  if (!arr) {
    const counts = new Map();
    arr = l.meterOf.map((m) => {
      const k = meterKey(m);
      const n = counts.get(k) || 0;
      counts.set(k, n + 1);
      return n;
    });
    occurrences.set(l, arr);
  }
  return arr;
}

/**
 * What the drums play at a position of the loop (in 16th-note ticks):
 * { key, groove, step } (step = index into the groove's lane strings), or null.
 */
export function drumStepAt(drums, track, pos) {
  const b = barAt(track, pos);
  const key = meterKey(b.meter);
  const groove = drums.grooves[key];
  if (!groove) return null;
  const occ = b.bar < track.bars ? occurrenceIndex(track)[b.bar] : b.bar;
  return { key, groove, step: (occ % groove.bars) * b.len + b.offset };
}

/** Delay for an off-beat 16th, in fractions of a 16th note (0 … 0.5 = triplet feel). */
export const swingOffset = (drums, step) => (step % 2 === 1 ? (drums.swing / 100) * 0.5 : 0);
