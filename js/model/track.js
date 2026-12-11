// Chord track model: chords placed on a beat grid. Times are in ticks (16th notes, TPB per quarter).
// Bars can change meter: `meters` is a list of { bar, num, den } markers (the first at bar 0), each
// lasting until the next one. Pure functions, no DOM; the UI mutates a copy and commits it.
import { parseMeter, meterKey, sameMeter, ticksPerBar } from './meter.js';

export const TPB = 4; // 16th-note resolution
export const MAX_BARS = 256;

let counter = 0;
export const newId = () => `e${Date.now().toString(36)}${(counter++).toString(36)}`;

/** Sort, validate and tidy meter markers: first at bar 0, no repeats of the same meter. */
export function normalizeMeters(list, bars = MAX_BARS) {
  const byBar = new Map();
  for (const item of Array.isArray(list) ? list : []) {
    const m = parseMeter(item);
    const bar = Number(item?.bar ?? 0);
    if (m && Number.isInteger(bar) && bar >= 0 && bar < bars) byBar.set(bar, { bar, ...m });
  }
  const sorted = [...byBar.values()].sort((a, b) => a.bar - b.bar);
  if (!sorted.length || sorted[0].bar !== 0) sorted.unshift({ bar: 0, ...(sorted[0] ? { num: sorted[0].num, den: sorted[0].den } : { num: 4, den: 4 }) });
  const out = [];
  for (const m of sorted) if (!out.length || !sameMeter(out[out.length - 1], m)) out.push(m);
  return out;
}

export function createTrack(o = {}) {
  const { beatsPerBar, meters, ...rest } = o;
  const t = { bars: 4, grid: 2, zoom: 56, events: [], ...rest };
  t.meters = normalizeMeters(meters ?? [{ bar: 0, num: beatsPerBar ?? 4, den: 4 }], t.bars);
  return t;
}

/* ---------------------------------------------------------------- layout */

const layouts = new Map();

/** Bar start ticks and meters for every bar (cached by meters + bar count). */
export function layout(t) {
  const key = `${t.bars}|${t.meters.map((m) => `${m.bar}:${m.num}/${m.den}`).join(',')}`;
  let l = layouts.get(key);
  if (!l) {
    const starts = new Array(t.bars + 1);
    const meterOf = new Array(t.bars);
    let mi = 0;
    let tick = 0;
    for (let b = 0; b < t.bars; b++) {
      while (mi + 1 < t.meters.length && t.meters[mi + 1].bar <= b) mi++;
      starts[b] = tick;
      meterOf[b] = t.meters[mi];
      tick += ticksPerBar(t.meters[mi]);
    }
    starts[t.bars] = tick;
    l = { starts, meterOf, total: tick };
    if (layouts.size > 200) layouts.clear();
    layouts.set(key, l);
  }
  return l;
}

export const totalTicks = (t) => layout(t).total;
export const meterAtBar = (t, bar) => {
  let m = t.meters[0];
  for (const x of t.meters) if (x.bar <= bar) m = x;
  return m;
};
export const barTicksAt = (t, bar) => ticksPerBar(meterAtBar(t, bar));
/** Length of the first bar; kept for callers that only need "a bar" (e.g. default chord length). */
export const barTicks = (t) => barTicksAt(t, 0);
/** Distinct meters used in the loop, in order of first appearance. */
export const metersInUse = (t) => {
  const seen = new Map();
  for (const m of layout(t).meterOf) if (!seen.has(meterKey(m))) seen.set(meterKey(m), { num: m.num, den: m.den });
  return [...seen.values()];
};

/** Which bar a tick falls in: { bar, start, len, meter, offset }. Ticks past the end extend the last meter. */
export function barAt(t, tick) {
  const { starts, meterOf, total } = layout(t);
  if (tick >= total) {
    const last = meterOf[t.bars - 1];
    const len = ticksPerBar(last);
    const extra = Math.floor((tick - total) / len);
    const start = total + extra * len;
    return { bar: t.bars + extra, start, len, meter: last, offset: tick - start };
  }
  let lo = 0;
  let hi = t.bars - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (starts[mid] <= tick) lo = mid; else hi = mid - 1;
  }
  return { bar: lo, start: starts[lo], len: starts[lo + 1] - starts[lo], meter: meterOf[lo], offset: tick - starts[lo] };
}

/** How many bars are needed so that `tick` (an end position) fits. */
export function barsNeeded(t, tick) {
  if (tick <= 0) return 1;
  const b = barAt(t, tick - 1);
  return b.bar + 1;
}

export const stepTicks = (t) => TPB / t.grid;

/** Snap a tick to the grid, measured from the start of its bar (bars can have odd lengths). */
export function snapTick(t, tick, how = 'round') {
  const step = stepTicks(t);
  const b = barAt(t, Math.max(0, tick));
  const f = how === 'floor' ? Math.floor : Math.round;
  const grid = Math.min(b.start + b.len, b.start + f(b.offset / step) * step);
  // the bar line is always a snap point, even when the grid doesn't divide the bar (7/8 in quarters)
  const end = b.start + b.len;
  return how === 'round' && Math.abs(end - tick) <= Math.abs(grid - tick) ? end : grid;
}

export const sortedEvents = (t) => [...t.events].sort((a, b) => a.start - b.start);
export const lastEnd = (t) => t.events.reduce((m, e) => Math.max(m, e.start + e.len), 0);
export const minBars = (t) => barsNeeded(t, lastEnd(t));

/* ---------------------------------------------------------------- events */

export function overlaps(t, start, len, ignoreId = null) {
  return t.events.some((e) => e.id !== ignoreId && start < e.start + e.len && e.start < start + len);
}

/** The free gap around `tick` (ignoring one event), or null if the tick is occupied. */
export function gapAt(t, tick, ignoreId = null) {
  let from = 0;
  let to = totalTicks(t);
  for (const e of t.events) {
    if (e.id === ignoreId) continue;
    if (tick >= e.start && tick < e.start + e.len) return null;
    if (e.start + e.len <= tick) from = Math.max(from, e.start + e.len);
    if (e.start > tick) to = Math.min(to, e.start);
  }
  return { from, to };
}

export const eventAt = (t, tick) => t.events.find((e) => tick >= e.start && tick < e.start + e.len) || null;

/** Place a chord at a tick, shortened to fit the free gap. Returns the event or null. */
export function placeAt(t, tick, { sym, notes }, len = barAt(t, tick).len) {
  const gap = gapAt(t, tick);
  if (!gap) return null;
  const e = { id: newId(), start: tick, len: Math.max(1, Math.min(len, gap.to - tick)), sym, notes: [...notes] };
  t.events.push(e);
  return e;
}

/** Append after the last chord, growing the track when needed. */
export function append(t, { sym, notes }, len = null) {
  const start = lastEnd(t);
  const l = len ?? barAt(t, start).len;
  const needed = barsNeeded(t, start + l);
  if (needed > MAX_BARS) return null;
  t.bars = Math.max(t.bars, needed);
  const e = { id: newId(), start, len: l, sym, notes: [...notes] };
  t.events.push(e);
  return e;
}

/**
 * Paste a clip ({ sym, notes, len }) at the first free spot at or after `from`,
 * skipping over chords in the way and growing the track if needed.
 */
export function pasteAt(t, from, clip) {
  const len = clip.len;
  let start = Math.max(0, from);
  for (;;) {
    const blocker = t.events.find((e) => start < e.start + e.len && e.start < start + len);
    if (!blocker) break;
    start = blocker.start + blocker.len;
  }
  const needed = barsNeeded(t, start + len);
  if (needed > MAX_BARS) return null;
  t.bars = Math.max(t.bars, needed);
  const e = { id: newId(), start, len, sym: clip.sym, notes: [...clip.notes] };
  t.events.push(e);
  return e;
}

/** Duplicate an event right after itself (or the next free spot). */
export function duplicate(t, id) {
  const e = t.events.find((x) => x.id === id);
  return e ? pasteAt(t, e.start + e.len, e) : null;
}

export function moveEvent(t, id, start) {
  const e = t.events.find((x) => x.id === id);
  if (!e) return false;
  const s = Math.max(0, Math.min(start, totalTicks(t) - e.len));
  if (overlaps(t, s, e.len, id)) return false;
  e.start = s;
  return true;
}

/** Resize from the right (len) or the left (start moves, end fixed), clamped by neighbours. */
export function resizeEvent(t, id, edge, value) {
  const e = t.events.find((x) => x.id === id);
  if (!e) return false;
  const step = 1;
  if (edge === 'right') {
    const gap = gapAt(t, e.start, id);
    e.len = Math.max(step, Math.min(value, gap.to - e.start));
  } else {
    const end = e.start + e.len;
    const gap = gapAt(t, end - 1, id);
    const s = Math.max(gap.from, Math.min(value, end - step));
    e.start = s;
    e.len = end - s;
  }
  return true;
}

export function removeEvent(t, id) {
  t.events = t.events.filter((e) => e.id !== id);
}

export function setBars(t, bars) {
  t.bars = Math.max(minBars(t), Math.min(MAX_BARS, bars));
  t.meters = normalizeMeters(t.meters, t.bars);
}

/**
 * Change the meter from `bar` until the next meter change. Chords follow their bars: each keeps its
 * bar and position in the bar; a chord that no longer fits in a shortened bar is removed.
 * Returns the number of removed chords.
 */
export function setMeterAt(t, bar, meter) {
  const m = parseMeter(meter);
  if (!m || bar < 0 || bar >= t.bars) return 0;
  const anchor = (tick) => {
    const b = barAt(t, tick);
    return { bar: b.bar, offset: b.offset };
  };
  const anchored = t.events.map((e) => ({ e, s: anchor(e.start), end: anchor(e.start + e.len) }));
  t.meters = normalizeMeters([...t.meters.filter((x) => x.bar !== bar), { bar, ...m }], t.bars);
  const after = layout(t);
  const lenOf = (b) => (b < t.bars ? after.starts[b + 1] - after.starts[b] : Infinity);
  const startOf = (b) => (b <= t.bars ? after.starts[b] : after.total);
  let removed = 0;
  const kept = [];
  for (const { e, s, end } of anchored) {
    if (s.offset >= lenOf(s.bar)) { removed++; continue; }
    const start = startOf(s.bar) + s.offset;
    const stop = startOf(end.bar) + Math.min(end.offset, lenOf(end.bar));
    if (stop - start < 1) { removed++; continue; }
    kept.push({ ...e, start, len: stop - start });
  }
  t.events = kept;
  return removed;
}

/** Rebuild meter markers from one meter per bar. */
function metersFromBars(perBar) {
  return normalizeMeters(perBar.map((m, bar) => ({ bar, num: m.num, den: m.den })), perBar.length);
}

/**
 * Delete a bar completely: its chords go, everything after it moves earlier, later bars keep their
 * meters, and a chord that runs across the bar is shortened. Returns the number of removed chords.
 */
export function deleteBar(t, bar) {
  if (t.bars <= 1 || bar < 0 || bar >= t.bars) return 0;
  const { starts, meterOf } = layout(t);
  const from = starts[bar];
  const to = starts[bar + 1];
  const cut = to - from;
  const shift = (x) => (x <= from ? x : x >= to ? x - cut : from);
  let removed = 0;
  t.events = t.events.flatMap((e) => {
    const start = shift(e.start);
    const end = shift(e.start + e.len);
    if (end - start < 1) { removed++; return []; }
    return [{ ...e, start, len: end - start }];
  });
  t.meters = metersFromBars(meterOf.filter((_, i) => i !== bar));
  t.bars -= 1;
  return removed;
}

/**
 * Insert an empty bar before `bar` (bar === t.bars appends), in that bar's meter. Later chords move
 * right; a chord held across the insertion point is extended through the new bar.
 */
export function insertBar(t, bar, meter = null) {
  if (t.bars >= MAX_BARS || bar < 0 || bar > t.bars) return false;
  const { starts, meterOf } = layout(t);
  const m = parseMeter(meter) || meterOf[Math.min(bar, t.bars - 1)];
  const at = starts[bar];
  const add = ticksPerBar(m);
  t.events = t.events.map((e) => {
    if (e.start >= at) return { ...e, start: e.start + add };
    if (e.start + e.len > at) return { ...e, len: e.len + add };
    return e;
  });
  const perBar = [...meterOf];
  perBar.splice(bar, 0, m);
  t.meters = metersFromBars(perBar);
  t.bars += 1;
  return true;
}

/** Whole-loop meter (legacy helper): sets the meter of bar 1 onward when there are no other changes. */
export function setBeatsPerBar(t, n) {
  return setMeterAt(t, 0, { num: n, den: 4 });
}

export const cloneTrack = (t) => ({
  ...t, meters: t.meters.map((m) => ({ ...m })), events: t.events.map((e) => ({ ...e, notes: [...e.notes] })),
});

/* ------------------------------------------------------------- encoding */

// meters.bars.grid~start_len_sym_n1-n2-n3~…   (symbols never contain "_" or "~")
// meters: "4" (a single n/4 meter, the original format) or "7/8@0+3/4@4" with changes.
export function encodeTrack(t) {
  const single = t.meters.length === 1 && t.meters[0].den === 4;
  const meters = single ? `${t.meters[0].num}` : t.meters.map((m) => `${m.num}/${m.den}@${m.bar}`).join('+');
  const head = `${meters}.${t.bars}.${t.grid}`;
  return [head, ...sortedEvents(t).map((e) => `${e.start}_${e.len}_${e.sym}_${e.notes.join('-')}`)].join('~');
}

export function decodeTrack(str, base = {}) {
  const [head, ...rest] = String(str).split('~');
  const [metersPart = '', barsPart, gridPart] = head.split('.');
  const bars = Number(barsPart);
  const grid = Number(gridPart);
  if (!(bars >= 1) || ![1, 2, 4].includes(grid)) return null;
  let meters;
  if (/^\d+$/.test(metersPart)) {
    const n = Number(metersPart);
    if (!(n >= 1 && n <= 16)) return null;
    meters = [{ bar: 0, num: n, den: 4 }];
  } else {
    meters = metersPart.split('+').map((item) => {
      const [sig, at] = item.split('@');
      const m = parseMeter(sig);
      return m ? { bar: Number(at), ...m } : null;
    });
    if (!meters.length || meters.some((m) => !m)) return null;
  }
  const { beatsPerBar, ...cleanBase } = base;
  void beatsPerBar;
  const t = createTrack({ ...cleanBase, meters, bars: Math.min(MAX_BARS, bars), grid, events: [] });
  for (const part of rest) {
    const [s, l, sym, notes] = part.split('_');
    const start = Number(s);
    const len = Number(l);
    const midis = (notes || '').split('-').map(Number).filter((m) => Number.isInteger(m) && m >= 0 && m <= 127);
    if (!Number.isInteger(start) || !Number.isInteger(len) || len < 1 || !sym || !midis.length) continue;
    if (overlaps(t, start, len) || start + len > totalTicks(t)) continue;
    t.events.push({ id: newId(), start, len, sym, notes: midis });
  }
  return t;
}
