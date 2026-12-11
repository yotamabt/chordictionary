// Progressions as stored documents: validation, conversion to/from the timeline model,
// and building a progression from a simple chord list (used by the MCP tools).
// Shared by the browser and the server so both enforce the same rules.
import {
  createTrack, TPB, MAX_BARS, barTicks, barAt, barsNeeded, totalTicks, normalizeMeters, metersInUse,
} from './track.js';
import { parseMeter, meterKey } from './meter.js';
import { parseChord, chordSymbol } from '../theory/chords.js';
import { detectKey, keyName } from '../theory/scales.js';
import { voiceLead } from '../theory/voicing.js';
import { parseNote, parseNoteWithOctave, pcOf } from '../theory/notes.js';
import { normalizeDrums } from './drums.js';

export const LIMITS = { title: 80, description: 500, tags: 8, tag: 24, events: 2000, notes: 12, beatsPerChord: 64 };
export const SOUNDS = ['piano', 'epiano', 'organ', 'pad', 'pluck', 'bell'];

export class ValidationError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ValidationError';
    this.statusCode = 400;
  }
}

const fail = (msg) => { throw new ValidationError(msg); };
const clean = (s, max) => String(s ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const int = (v, name, lo, hi) => {
  const n = Number(v);
  if (!Number.isInteger(n) || n < lo || n > hi) fail(`${name} must be a whole number from ${lo} to ${hi}`);
  return n;
};

/** Canonical chord symbol for user/AI input, or a ValidationError. */
export function canonicalSymbol(sym) {
  const c = parseChord(String(sym ?? '').slice(0, 40));
  if (!c) fail(`"${clean(sym, 40)}" is not a chord symbol I understand`);
  return chordSymbol(c);
}

/** A stored progression's meter map (older documents only have beatsPerBar). */
export function metersOf(p) {
  if (Array.isArray(p?.meters) && p.meters.length) return normalizeMeters(p.meters);
  return [{ bar: 0, num: Number(p?.beatsPerBar) || 4, den: 4 }];
}

/** Validate a list of meter markers [{ bar, num, den }] or [{ bar, meter: "7/8" }]. */
export function validateMeters(list) {
  if (!Array.isArray(list) || !list.length) fail('meters must be a non-empty list');
  if (list.length > 64) fail('At most 64 meter changes');
  return normalizeMeters(list.map((item, i) => {
    const m = parseMeter(item?.meter ?? item);
    if (!m) fail(`Meter ${i + 1} is not a time signature like 4/4, 7/8 or 13/8 (n/4 or n/8, n up to 16)`);
    const bar = Number(item?.bar ?? 0);
    if (!Number.isInteger(bar) || bar < 0 || bar >= MAX_BARS) fail(`Meter ${i + 1}: bar must be from 0 to ${MAX_BARS - 1}`);
    return { bar, ...m };
  }), MAX_BARS);
}

/**
 * Normalise untrusted progression input. Fields:
 * title, description, tags[], listed, tempo, sound, meters[{bar,num,den}] (or legacy beatsPerBar), grid,
 * bars, events[{start,len,sym,notes}] (start/len in 16th-note ticks), drums.
 * Throws ValidationError with a readable message.
 */
export function validateProgression(input) {
  if (!input || typeof input !== 'object') fail('Expected a progression object');
  let meters = input.meters != null
    ? validateMeters(input.meters)
    : [{ bar: 0, num: int(input.beatsPerBar ?? 4, 'beatsPerBar', 1, 16), den: 4 }];
  const grid = [1, 2, 4].includes(Number(input.grid)) ? Number(input.grid) : 2;
  const tempo = int(Math.round(Number(input.tempo ?? 90)), 'tempo', 40, 240);
  const sound = SOUNDS.includes(input.sound) ? input.sound : 'piano';
  const title = clean(input.title, LIMITS.title) || 'Untitled loop';
  const description = clean(input.description, LIMITS.description);
  const tags = [...new Set((Array.isArray(input.tags) ? input.tags : [])
    .map((t) => clean(t, LIMITS.tag).toLowerCase()).filter(Boolean))].slice(0, LIMITS.tags);
  if (!Array.isArray(input.events)) fail('events must be a list');
  if (input.events.length > LIMITS.events) fail(`A progression can have at most ${LIMITS.events} chords`);

  const probe = createTrack({ meters, bars: MAX_BARS });
  const maxTicks = totalTicks(probe);
  const events = input.events.map((e, i) => {
    if (!e || typeof e !== 'object') fail(`Chord ${i + 1} is not an object`);
    const start = int(e.start, `Chord ${i + 1} start`, 0, maxTicks - 1);
    const len = int(e.len, `Chord ${i + 1} length`, 1, maxTicks);
    if (start + len > maxTicks) fail(`Chord ${i + 1} runs past the ${MAX_BARS}-bar limit`);
    if (!Array.isArray(e.notes) || !e.notes.length) fail(`Chord ${i + 1} needs at least one note`);
    const notes = [...new Set(e.notes.map((n) => int(n, `Chord ${i + 1} note`, 0, 127)))].sort((a, b) => a - b);
    if (notes.length > LIMITS.notes) fail(`Chord ${i + 1} has more than ${LIMITS.notes} notes`);
    return { start, len, sym: canonicalSymbol(e.sym), notes };
  }).sort((a, b) => a.start - b.start);
  for (let i = 1; i < events.length; i++) {
    if (events[i].start < events[i - 1].start + events[i - 1].len) fail(`Chords ${i} and ${i + 1} overlap`);
  }
  const end = events.length ? events[events.length - 1].start + events[events.length - 1].len : 0;
  const bars = Math.min(MAX_BARS, Math.max(Number.isInteger(input.bars) ? input.bars : 1, barsNeeded(probe, end), 1));
  meters = normalizeMeters(meters, bars);
  return {
    title, description, tags, listed: input.listed !== false, tempo, sound, meters, grid, bars, events,
    drums: normalizeDrums(input.drums, metersInUse(createTrack({ meters, bars }))),
  };
}

/** Derived fields stored alongside a progression for search and previews. */
export function summarize(p) {
  const chords = [];
  for (const e of p.events) if (chords[chords.length - 1] !== e.sym) chords.push(e.sym);
  const parsed = p.events.map((e) => parseChord(e.sym)).filter(Boolean);
  const analysis = parsed.length ? detectKey(parsed) : null;
  const meters = metersOf(p);
  return {
    chords,
    key: analysis ? keyName(analysis.key, (n) => n.letter + (n.acc < 0 ? 'b' : n.acc > 0 ? '#' : '')) : null,
    numerals: analysis ? analysis.numerals : [],
    meter: meters.map((m) => meterKey(m)).filter((k, i, a) => a.indexOf(k) === i).join(' · '),
    lengthBeats: totalTicks(createTrack({ meters, bars: p.bars })) / TPB,
  };
}

export function trackToProgression(track, meta = {}) {
  return {
    ...meta,
    meters: track.meters.map((m) => ({ ...m })),
    grid: track.grid,
    bars: track.bars,
    events: [...track.events].sort((a, b) => a.start - b.start)
      .map(({ start, len, sym, notes }) => ({ start, len, sym, notes: [...notes] })),
  };
}

export function progressionToTrack(p, extra = {}) {
  let n = 0;
  return createTrack({
    meters: metersOf(p),
    grid: p.grid,
    bars: p.bars,
    ...extra,
    events: p.events.map((e) => ({ id: `s${Date.now().toString(36)}${(n++).toString(36)}`, ...e, notes: [...e.notes] })),
  });
}

/** Notes given by a person or an AI: MIDI numbers or names with octave ("Eb4"). */
export function parseNotesInput(notes) {
  return notes.map((x) => {
    if (typeof x === 'number') return int(x, 'MIDI note', 0, 127);
    const p = parseNoteWithOctave(x);
    if (!p) fail(`"${clean(x, 12)}" is not a note like C4, Eb3 or a MIDI number`);
    return p.midi;
  });
}

/** Notes without octaves ("C E G Bb") stacked upward from C3, for chord identification. */
export function stackPitchNames(names) {
  const out = [];
  let last = 47;
  for (const s of names) {
    const withOct = parseNoteWithOctave(s);
    if (withOct) { out.push(withOct.midi); last = withOct.midi; continue; }
    const n = parseNote(String(s));
    if (!n) fail(`"${clean(s, 12)}" is not a note name`);
    let m = 48 + pcOf(n);
    while (m <= last) m += 12;
    out.push(m);
    last = m;
  }
  return out;
}

/**
 * Build events from a simple sequential list: [{ symbol, beats?, notes? }].
 * Chords without explicit notes are voiced with smooth voice leading.
 */
export function eventsFromChordList(list, { meters = null, beatsPerBar = 4 } = {}) {
  if (!Array.isArray(list) || !list.length) fail('chords must be a non-empty list');
  if (list.length > LIMITS.events) fail(`At most ${LIMITS.events} chords`);
  const probe = createTrack({ meters: meters ?? [{ bar: 0, num: beatsPerBar, den: 4 }], bars: MAX_BARS });
  const chords = list.map((c, i) => {
    const parsed = parseChord(String(c?.symbol ?? ''));
    if (!parsed) fail(`Chord ${i + 1}: "${clean(c?.symbol, 40)}" is not a chord symbol I understand`);
    return parsed;
  });
  const voiced = voiceLead(chords);
  let start = 0;
  return list.map((c, i) => {
    let len;
    if (c.beats == null) {
      const b = barAt(probe, start); // default: until the end of the bar it starts in
      len = b.start + b.len - start;
    } else {
      len = Math.round(Number(c.beats) * TPB);
      if (!(len >= 1 && len <= LIMITS.beatsPerChord * TPB) || Math.abs(len / TPB - c.beats) > 1e-9) {
        fail(`Chord ${i + 1}: beats must be a multiple of 0.25 between 0.25 and ${LIMITS.beatsPerChord}`);
      }
    }
    const notes = c.notes?.length ? parseNotesInput(c.notes) : voiced[i];
    const e = { start, len, sym: chordSymbol(chords[i]), notes };
    start += len;
    return e;
  });
}

/** Human/AI-friendly view of events: beats instead of ticks, note names. */
export function describeEvents(events) {
  return events.map((e) => ({
    symbol: e.sym,
    start_beat: e.start / TPB,
    beats: e.len / TPB,
    notes: e.notes,
  }));
}


/**
 * Pull the id and edit key out of an edit link: "https://host/p/<id>#k=<key>" (also accepts "?k=",
 * a link without the host, or "<id>#k=<key>"). Returns { id, key } or null.
 */
export function parseEditLink(link) {
  const s = String(link ?? '').trim().slice(0, 500);
  const m = /(?:^|\/p\/)([A-Za-z0-9_-]{6,20})\/?(?:[?#&][^#]*?)?[?#&]k=([A-Za-z0-9_-]{16,100})/.exec(s);
  return m ? { id: m[1], key: m[2] } : null;
}
