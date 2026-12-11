// Chordictionary — application state, rendering and interaction.
import {
  parseNote, noteName, pcOf, mod12, defaultSpelling, octaveOf, ROOT_SPELLINGS, isAwkward,
} from './theory/notes.js';
import {
  parseChord, parseQuality, chordSymbol, chordTones, describeChord, formatQuality, styleQuality,
  transposeChord, enharmonicChord, bestRootSpelling, spellInChord, spellRelative, degreeName,
  qualityList, normalizeInput, BUILDER_GROUPS, makeStructure, parseDegree,
} from './theory/chords.js';
import { identify, intervalName } from './theory/identify.js';
import { realize, voiceLead, VOICINGS, bassToneIndex, RANGE } from './theory/voicing.js';
import {
  keysForChord, scalesForChord, detectKey, keyName, SCALES, scaleNotes, degreeOf,
} from './theory/scales.js';
import { fretVoicings, TUNINGS } from './theory/guitar.js';
import {
  playNote, playChord, stopAll, stopGroup, setVolume, audioNow, click, playDrum, INSTRUMENTS,
} from './ui/audio.js';
import { createDrumGrid } from './ui/drum-grid.js';
import {
  LANES as DRUM_LANES, KITS, PRESETS as DRUM_PRESETS, normalizeDrums, applyPreset, toggleStep, swingOffset, hasHits,
  matchingPreset, createDrums, setDrumBars, copyBarToAll, addFill, drumStepAt, MAX_DRUM_BARS, createGroove, stepsFor,
  fillEmptyGrooves,
} from './model/drums.js';
import { createPiano } from './ui/piano.js';
import { renderStaff } from './ui/staff.js';
import { renderFretDiagram } from './ui/fretboard.js';
import { createTimeline } from './ui/timeline.js';
import { connectMidi } from './ui/midi.js';
import { createShareDialog } from './ui/share-dialog.js';
import { renderLoopImage, renderChordImage } from './ui/share-image.js';
import {
  makePayload, readPayload, packPayload, unpackPayload, SHARE_ID_RE,
} from './model/share.js';
import { trackToMidi } from './model/midi.js';
import { trackToProgression, progressionToTrack } from './model/progression.js';
import {
  METER_CHOICES, meterKey, parseMeter, groupStarts, groupingLabel,
} from './model/meter.js';
import { api, ROOT, progressionUrl } from './api.js';
import { createLibraryDialog } from './ui/library-dialog.js';
import {
  TPB, createTrack, append, placeAt, pasteAt, removeEvent, setBars, setMeterAt, barAt, meterAtBar, metersInUse, lastEnd,
  deleteBar, insertBar, MAX_BARS,
  totalTicks, minBars, encodeTrack, decodeTrack, cloneTrack, eventAt,
} from './model/track.js';

/* ----------------------------------------------------------------- utils */

const $ = (sel) => document.querySelector(sel);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[c]));
const store = {
  get(k, d) {
    try {
      const v = localStorage.getItem(`chordictionary:${k}`);
      return v == null ? d : JSON.parse(v);
    } catch { return d; }
  },
  set(k, v) {
    try { localStorage.setItem(`chordictionary:${k}`, JSON.stringify(v)); } catch { /* private mode */ }
  },
};
const uni = (s) => s.replace(/b(?=\d)/g, '♭').replace(/#/g, '♯');
const degLabel = (d) => (d === '1' ? 'R' : uni(d || ''));
const ORD_INV = { 3: '1st inversion', 5: '2nd inversion', 7: '3rd inversion' };
/** Colour family of a chord degree: root, third (incl. sus), fifth, seventh (incl. 6), extension, or a foreign bass. */
function toneOf(deg) {
  if (!deg) return 'bass';
  const num = parseDegree(deg).num;
  if (num === 1) return 'root';
  if (num <= 4) return 'third';
  if (num === 5) return 'fifth';
  if (num <= 7) return 'seventh';
  return 'ext';
}

let toastTimer;
function toast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2200);
}

/* ----------------------------------------------------------------- state */

function initialTrack() {
  const saved = store.get('track', null);
  if (saved) {
    const t = decodeTrack(saved.code, { zoom: saved.zoom || 56 });
    if (t) return t;
  }
  // migrate the v1 progression (a list of symbols) to the timeline, one bar each
  const t = createTrack();
  const old = store.get('progression', []);
  for (const sym of old) {
    const c = parseChord(sym);
    if (c) append(t, { sym, notes: realize(c).map((n) => n.midi) });
  }
  return t;
}

const state = {
  mode: 'keys', // 'keys' = user-selected notes, 'chord' = a chord from search/builder
  keys: [],
  results: [],
  selected: 0,
  showAll: false,
  chord: null,
  inversion: 0,
  voicing: 'standard',
  style: store.get('style', 'block'),
  tab: store.get('tab', 'guitar'),
  tuning: store.get('tuning', 'guitar'),
  builderGroup: null,
  scaleId: null,
  settings: {
    maj: 'maj', min: 'm', labels: 'notes', sound: true, volume: 0.8, kbSound: 'piano', tlSound: 'epiano',
    ...store.get('settings', {}),
  },
  track: initialTrack(),
  newLen: store.get('newLen', 'bar'),
  tempo: store.get('tempo', 90),
  loop: store.get('loop', true),
  metronome: store.get('metronome', false),
  title: store.get('title', ''),
  drums: null, // set after the track is known (needs its meter)
  drumPage: 0, // which bar of the shown groove is displayed
  drumMeter: null, // which meter's groove the drum grid shows ("4/4", "7/8"…)
  meterBar: 0, // selected bar: the Meter control and Insert/Delete bar act on it (click a bar number)
  barPicked: false, // true right after you click a bar number, so the Delete key can delete that bar
  drumFollow: true, // the drum view follows the playhead while playing
  listed: store.get('listed', true),
  doc: store.get('doc', null), // the saved progression this timeline belongs to: { id, editKey, modified, dirty, updatedAt }
  apiOk: null,
  saveState: 'saved',
  pendingShare: null,
  pendingOpen: null,
  selectedEvent: null,
  clipboard: null,
  undo: [],
  playback: null,
  playingMidis: new Set(),
  kbBase: 60,
};

state.drums = normalizeDrums(store.get('drums', null), metersInUse(state.track));

const sym = (chord) => chordSymbol(chord, { unicode: true, style: state.settings });
const symQ = (q) => styleQuality(q, state.settings, true);

function realized() {
  return realize(state.chord, { voicing: state.voicing, inversion: state.inversion });
}

/** The chord and concrete notes currently on display. */
function current() {
  if (state.mode === 'chord' && state.chord) {
    const notes = realized();
    let chord = state.chord;
    const low = notes[0];
    if (pcOf(low.note) !== pcOf(chord.root) && !chord.bass) {
      chord = { ...chord, bass: isAwkward(low.note) ? defaultSpelling(low.midi) : low.note };
    }
    return {
      chord,
      tags: inversionTags(low, chord),
      notes: notes.map((n, i) => ({ ...n, bass: i === 0 && pcOf(n.note) !== pcOf(chord.root) })),
    };
  }
  if (!state.keys.length) return null;
  const r = state.results[state.selected];
  if (!r) {
    return { chord: null, notes: state.keys.map((m, i) => ({ midi: m, note: defaultSpelling(m), deg: null, bass: i === 0 })) };
  }
  const tones = chordTones(r.chord);
  return {
    chord: r.chord,
    result: r,
    tags: r.tags,
    notes: state.keys.map((m, i) => {
      const t = tones.find((x) => x.pc === mod12(m));
      let note = t ? t.note : spellInChord(r.chord, m);
      if (i === 0 && r.chord.bass && pcOf(r.chord.bass) === mod12(m)) note = r.chord.bass;
      return { midi: m, note, deg: t && !(i === 0 && r.foreign) ? t.deg : null, bass: i === 0 && !!r.chord.bass };
    }),
  };
}

function inversionTags(low, chord) {
  if (!low) return [];
  if (low.deg === null) return ['slash chord'];
  if (low.deg === '1') return [];
  const num = parseDegree(low.deg).num;
  return [ORD_INV[num] || `${num}th in bass`];
}

const sameQuality = (a, b) => a && b && pcOf(a.root) === pcOf(b.root) && formatQuality(a.s) === formatQuality(b.s);

function refreshResults(keep = null) {
  const midis = state.mode === 'chord' && state.chord ? realized().map((n) => n.midi) : state.keys;
  state.results = identify(midis);
  if (state.mode === 'keys') {
    state.selected = 0;
    if (keep) {
      const i = state.results.findIndex((r) => sameQuality(r.chord, keep));
      if (i >= 0) state.selected = i;
    }
  }
}

/* --------------------------------------------------------------- actions */

function setChord(chord, { play = true, inversion = 0 } = {}) {
  state.mode = 'chord';
  state.chord = chord;
  state.inversion = inversion;
  state.scaleId = null;
  state.showAll = false;
  state.builderGroup = null;
  refreshResults();
  render();
  if (play) playCurrent();
  piano.scrollTo(realized()[0].midi);
}

function setKeys(midis, { keep = null, play = false } = {}) {
  state.mode = 'keys';
  state.keys = [...new Set(midis)].filter((m) => m >= RANGE.lo && m <= RANGE.hi).sort((a, b) => a - b);
  state.showAll = false;
  refreshResults(keep);
  render();
  if (play) playCurrent();
}

function toggleKey(midi) {
  let keys = state.mode === 'chord' && state.chord ? realized().map((n) => n.midi) : [...state.keys];
  if (keys.includes(midi)) keys = keys.filter((m) => m !== midi);
  else {
    keys.push(midi);
    if (state.settings.sound) playNote(midi, { velocity: 0.7, instrument: state.settings.kbSound });
  }
  setKeys(keys);
}

function clearAll() {
  state.mode = 'keys';
  state.keys = [];
  state.chord = null;
  state.results = [];
  state.scaleId = null;
  state.selectedEvent = null;
  render();
}

function playCurrent() {
  const cur = current();
  if (!cur || !state.settings.sound) return;
  playChord(cur.notes.map((n) => n.midi), { style: state.style, instrument: state.settings.kbSound });
}

function transpose(d) {
  const cur = current();
  if (!cur) return;
  if (state.mode === 'chord') {
    state.chord = transposeChord(state.chord, d);
    refreshResults();
    render();
  } else {
    let keys = state.keys.map((m) => m + d);
    if (keys[0] < RANGE.lo) keys = keys.map((m) => m + 12);
    if (keys[keys.length - 1] > RANGE.hi) keys = keys.map((m) => m - 12);
    setKeys(keys, { keep: cur.chord ? transposeChord(cur.chord, d) : null });
  }
  playCurrent();
}

function invert(d) {
  const cur = current();
  if (!cur) return;
  if (state.mode === 'chord') {
    const n = chordTones(state.chord).length;
    if (state.chord.bass && chordTones(state.chord).some((t) => t.pc === pcOf(state.chord.bass))) {
      state.inversion = bassToneIndex(state.chord);
      state.chord = { ...state.chord, bass: null };
    }
    state.inversion = (((state.inversion + d) % n) + n) % n;
    refreshResults();
    render();
  } else {
    const keys = [...state.keys];
    if (keys.length < 2) return;
    if (d > 0) {
      let m = keys.shift() + 12;
      while (keys.includes(m)) m += 12;
      keys.push(m);
    } else {
      let m = keys.pop() - 12;
      while (keys.includes(m)) m -= 12;
      keys.unshift(m);
    }
    let shifted = keys;
    if (Math.max(...keys) > RANGE.hi) shifted = keys.map((m) => m - 12);
    if (Math.min(...shifted) < RANGE.lo) shifted = shifted.map((m) => m + 12);
    setKeys(shifted, { keep: cur.chord ? { ...cur.chord } : null });
  }
  playCurrent();
}

function flipEnharmonic() {
  if (state.mode === 'chord') state.chord = enharmonicChord(state.chord);
  else if (state.results[state.selected]) {
    const r = state.results[state.selected];
    state.results[state.selected] = { ...r, chord: enharmonicChord(r.chord) };
  }
  render();
}

/* --------------------------------------------------------------- timeline */

const timelineEl = $('#timeline');
const timeline = createTimeline(timelineEl, {
  onSelect: selectEvent,
  onBarSelect: (bar) => {
    state.meterBar = bar;
    state.barPicked = true;
    state.selectedEvent = null;
    renderTimeline();
  },
  onEmpty: dropAt,
  onDelete: deleteEvent,
  onCommit: (draft, id) => {
    commitTrack(draft);
    state.selectedEvent = id;
    renderTimeline();
    renderDetail();
  },
});

/** Length for a new chord starting at `at`: "1 bar" means the bar it starts in (bars can differ). */
function newLenTicks(at = 0) {
  const b = barAt(state.track, at);
  if (state.newLen === 'bar') return b.start + b.len - at || b.len;
  if (state.newLen === '2bar') return b.start + b.len - at + barAt(state.track, b.start + b.len).len;
  return Number(state.newLen) || b.len;
}

/** The chord to put on the timeline: its symbol and the exact notes on the keyboard. */
function currentClip() {
  const cur = current();
  if (!cur?.chord) return null;
  return { sym: chordSymbol(cur.chord), notes: cur.notes.map((n) => n.midi) };
}

function pushUndo() {
  state.undo.push(encodeTrack(state.track));
  if (state.undo.length > 60) state.undo.shift();
}

function commitTrack(next) {
  pushUndo();
  state.track = next;
  saveTrack();
}

function persistLocal() {
  store.set('track', { code: encodeTrack(state.track), zoom: state.track.zoom });
}

function saveTrack() {
  persistLocal();
  updateHash();
  contentChanged();
}

function mutateTrack(fn) {
  const draft = cloneTrack(state.track);
  const result = fn(draft);
  if (result === false || result === null) return result;
  commitTrack(draft);
  renderTimeline();
  return result;
}

function undo() {
  const code = state.undo.pop();
  if (!code) { toast('Nothing to undo'); return; }
  state.track = decodeTrack(code, { zoom: state.track.zoom });
  if (!state.track.events.some((e) => e.id === state.selectedEvent)) state.selectedEvent = null;
  saveTrack();
  renderTimeline();
  render();
}

function addToTimeline() {
  const clip = currentClip();
  if (!clip) { toast('Pick or play a chord first'); return; }
  const e = mutateTrack((t) => append(t, clip, newLenTicks(lastEnd(t))));
  if (!e) { toast('The timeline is full'); return; }
  state.selectedEvent = null;
  renderTimeline();
  toast(`Added ${uni(clip.sym)} to the timeline`);
}

function dropAt(tick) {
  const clip = currentClip();
  if (!clip) { toast('Pick or play a chord first, then click the grid'); return; }
  const e = mutateTrack((t) => placeAt(t, tick, clip, newLenTicks(tick)));
  if (!e) return;
  state.selectedEvent = e.id;
  renderTimeline();
  render();
  playClip(e);
}

function updateSelectedEvent() {
  const clip = currentClip();
  if (!clip || !state.selectedEvent) return;
  mutateTrack((t) => {
    const e = t.events.find((x) => x.id === state.selectedEvent);
    if (!e) return false;
    e.sym = clip.sym;
    e.notes = clip.notes;
    return e;
  });
  toast(`Block updated to ${uni(clip.sym)}`);
}

function selectEvent(id) {
  const e = state.track.events.find((x) => x.id === id);
  if (!e) return;
  state.selectedEvent = id;
  state.barPicked = false;
  setKeys(e.notes, { keep: parseChord(e.sym) });
  playClip(e);
}

function deleteEvent(id = state.selectedEvent) {
  if (!id) return;
  mutateTrack((t) => removeEvent(t, id));
  if (state.selectedEvent === id) state.selectedEvent = null;
  render();
}

function copyClip({ cut = false } = {}) {
  const sel = state.track.events.find((e) => e.id === state.selectedEvent);
  if (sel) {
    state.clipboard = { sym: sel.sym, notes: [...sel.notes], len: sel.len };
    if (cut) deleteEvent(sel.id);
  } else {
    const clip = currentClip();
    if (!clip) { toast('Select a timeline chord or play a chord to copy'); return; }
    state.clipboard = { ...clip, len: newLenTicks() };
  }
  toast(`${cut && sel ? 'Cut' : 'Copied'} ${uni(state.clipboard.sym)}. Ctrl+V pastes it ${sel && !cut ? 'after the selection' : 'on the timeline'}`);
  renderTimeline();
}

/** Paste after the selected chord (or at the end); the pasted chord becomes the selection, so repeated pastes line up. */
function pasteClip() {
  if (!state.clipboard) { toast('Nothing copied yet. Select a chord and press Ctrl+C'); return; }
  const sel = state.track.events.find((e) => e.id === state.selectedEvent);
  const from = sel ? sel.start + sel.len : state.track.events.reduce((m, e) => Math.max(m, e.start + e.len), 0);
  const e = mutateTrack((t) => pasteAt(t, from, state.clipboard));
  if (!e) { toast('The timeline is full'); return; }
  state.selectedEvent = e.id;
  renderTimeline();
  renderDetail();
}

function playClip(e) {
  if (!state.settings.sound || state.playback) return;
  const secs = (60 / state.tempo) * (e.len / TPB);
  playChord(e.notes, { instrument: state.settings.tlSound, hold: Math.min(secs, 2.5) });
}

const DEG_TEXT = ['#fff', '#fff', '#2b2100', '#fff', '#fff', '#fff', '#fff'];

function timelineLabels() {
  const labels = new Map();
  const parsed = state.track.events.map((e) => ({ e, c: parseChord(e.sym) }));
  const valid = parsed.filter((p) => p.c);
  const sorted = [...valid].sort((a, b) => a.e.start - b.e.start);
  const analysis = sorted.length ? detectKey(sorted.map((p) => p.c)) : null;
  sorted.forEach(({ e, c }, i) => {
    const deg = degreeOf(analysis.key, c);
    labels.set(e.id, {
      name: sym(c),
      numeral: analysis.numerals[i],
      color: deg.chromatic ? 'var(--chromatic)' : `var(--deg-${deg.idx})`,
      text: deg.chromatic ? '#fff' : DEG_TEXT[deg.idx],
    });
  });
  return { labels, analysis, count: sorted.length };
}

function renderTimeline() {
  const { labels, analysis, count } = timelineLabels();
  timeline.render(state.track, {
    selectedBar: Math.min(state.meterBar, state.track.bars - 1),
    selectedId: state.selectedEvent,
    activeId: state.playback?.activeId,
    labels,
  });
  const borrowed = analysis ? analysis.fits.filter((f) => f === 'borrowed').length : 0;
  $('#tl-key').textContent = analysis
    ? `Key: ${keyName(analysis.key)} · ${analysis.diatonic}/${count} diatonic${borrowed ? ` · ${borrowed} borrowed` : ''} · colours show scale degrees`
    : 'Empty: add chords with + Timeline, Enter, or by clicking the grid';
  $('#tl-bars').textContent = state.track.bars;
  $('#tl-bars-down').disabled = state.track.bars <= minBars(state.track);
  const editing = Math.min(state.meterBar, state.track.bars - 1);
  $('#tl-meter').value = meterKey(meterAtBar(state.track, editing));
  $('#tl-meter-label').textContent = state.track.meters.length > 1 || editing > 0 ? `Meter · bar ${editing + 1}` : 'Meter';
  $('#tl-meter-reset').hidden = editing === 0;
  $('#tl-bar-delete').textContent = `Delete bar ${editing + 1}`;
  $('#tl-bar-delete').disabled = state.track.bars <= 1;
  $('#tl-bar-insert').textContent = `Insert bar at ${editing + 1}`;
  $('#tl-bar-insert').disabled = state.track.bars >= MAX_BARS;
  $('#tl-grid').value = String(state.track.grid);
  $('#tl-zoom').value = String(state.track.zoom);
  $('#tl-copy').disabled = !state.selectedEvent;
  $('#tl-paste').disabled = !state.clipboard;
  $('#tl-del').disabled = !state.selectedEvent;
  $('#tl-undo').disabled = !state.undo.length;
}

/* -------------------------------------------------------------- playback */
// Look-ahead scheduler: every 25 ms, schedule whatever falls in the next ~120 ms. Because nothing is
// scheduled further ahead, changes to sounds, tempo, chords or drums are heard almost immediately.

const LOOKAHEAD = 0.12;
const TIMER_MS = 25;
const PLAY_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 5v14l12-7z"/></svg><span>Play</span>';
const STOP_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="1.5"/></svg><span>Stop</span>';

const timeOfTick = (pb, abs) => pb.origin + abs * pb.tickSec;

/** Schedule everything that starts at one 16th-note tick. */
function scheduleTick(pb, abs, pos, { chordsOnly = false } = {}) {
  const at = timeOfTick(pb, abs);
  for (const e of state.track.events) {
    if (e.start === pos) {
      playChord(e.notes, { at, hold: e.len * pb.tickSec, instrument: state.settings.tlSound, group: 'timeline' });
    }
  }
  if (chordsOnly) return;
  const d = state.drums;
  const at16 = d.enabled ? drumStepAt(d, state.track, pos) : null;
  if (at16) {
    const { step } = at16;
    for (const lane of DRUM_LANES) {
      const hit = at16.groove.pattern[lane.id][step];
      if (hit === 'x' || hit === 'X') {
        playDrum(lane.id, {
          at: at + swingOffset(d, step) * pb.tickSec, velocity: hit === 'X' ? 1 : 0.72, kit: d.kit, volume: d.volume,
        });
      }
    }
  }
  if (state.metronome) {
    const b = barAt(state.track, pos); // click on each beat group (2+2+3 in 7/8), accent the bar
    if (groupStarts(b.meter).includes(b.offset)) click(at, b.offset === 0);
  }
}

function schedulerRun() {
  const pb = state.playback;
  if (!pb) return;
  const horizon = audioNow() + LOOKAHEAD;
  while (pb.endAbs === null && timeOfTick(pb, pb.next) < horizon) {
    let pos = pb.next - pb.passStart;
    if (pos >= totalTicks(state.track)) {
      if (!state.loop) { pb.endAbs = pb.next; break; }
      pb.passStart = pb.next; // next pass of the loop
      pb.passes.push(pb.next);
      if (pb.passes.length > 3) pb.passes.shift();
      pos = 0;
    }
    scheduleTick(pb, pb.next, pos, { chordsOnly: pb.next < pb.chordsOnlyUntil });
    pb.next++;
  }
}

/** Where the audible playhead is right now: { abs, pos } in ticks. */
function playheadNow(pb) {
  const abs = (audioNow() - pb.origin) / pb.tickSec;
  let start = pb.passes[0];
  for (const p of pb.passes) if (p <= abs) start = p;
  return { abs, pos: Math.max(0, abs - start) };
}

function startPlayback() {
  if (!state.track.events.length && !(state.drums.enabled && hasHits(state.drums))) { toast('The timeline is empty'); return; }
  const tickSec = 60 / state.tempo / TPB;
  const pb = {
    origin: audioNow() + 0.06, tickSec, next: 0, passStart: 0, passes: [0], endAbs: null, chordsOnlyUntil: 0, activeId: null, step: -1,
  };
  state.playback = pb;
  schedulerRun();
  pb.timer = setInterval(schedulerRun, TIMER_MS);
  $('#tl-play').innerHTML = STOP_ICON;
  $('#tl-play').classList.add('playing');
  $('#tl-play').setAttribute('aria-label', 'Stop');
  const frame = () => {
    if (state.playback !== pb) return;
    const { abs, pos } = playheadNow(pb);
    if (pb.endAbs !== null && abs >= pb.endAbs) { stopPlayback(); return; }
    timeline.setPlayhead(Math.min(pos, totalTicks(state.track)));
    const ev = eventAt(state.track, Math.floor(pos));
    const id = ev?.id || null;
    if (id !== pb.activeId) {
      pb.activeId = id;
      timeline.setActive(id);
      state.playingMidis = new Set(ev ? ev.notes : []);
      renderPiano();
    }
    const at16 = state.drums.enabled ? drumStepAt(state.drums, state.track, Math.floor(pos)) : null;
    const where = at16 ? `${at16.key}:${at16.step}` : '';
    if (where !== pb.step) {
      pb.step = where;
      // follow the playhead through meters and bars, unless you picked a groove/bar to edit while playing
      if (at16 && state.drumFollow) {
        const page = Math.floor(at16.step / stepsFor(at16.key));
        if (at16.key !== state.drumMeter || page !== state.drumPage) {
          state.drumMeter = at16.key;
          state.drumPage = page;
          renderDrums();
        }
      }
      drumGrid.setStep(at16 && at16.key === state.drumMeter ? at16.step : -1);
    }
    pb.raf = requestAnimationFrame(frame);
  };
  pb.raf = requestAnimationFrame(frame);
  state.drumFollow = true;
}

function stopPlayback() {
  const pb = state.playback;
  if (!pb) return;
  cancelAnimationFrame(pb.raf);
  clearInterval(pb.timer);
  state.playback = null;
  stopAll();
  state.playingMidis = new Set();
  timeline.setPlayhead(null);
  timeline.setActive(null);
  drumGrid.setStep(-1);
  $('#tl-play').innerHTML = PLAY_ICON;
  $('#tl-play').classList.remove('playing');
  $('#tl-play').setAttribute('aria-label', 'Play');
  renderPiano();
}

/** Tempo changed while playing: keep the playhead where it is and continue at the new speed. */
function retimePlayback() {
  const pb = state.playback;
  if (!pb) return;
  const abs = (audioNow() - pb.origin) / pb.tickSec;
  pb.tickSec = 60 / state.tempo / TPB;
  pb.origin = audioNow() - abs * pb.tickSec;
}

/** Sound changed while playing: cut the old voices and continue the current chord in the new sound. */
function reVoicePlayback() {
  const pb = state.playback;
  if (!pb) return;
  stopGroup('timeline');
  const { abs, pos } = playheadNow(pb);
  const resume = Math.ceil(abs);
  // re-schedule chords already queued in the look-ahead window (drums and clicks are left alone)
  pb.chordsOnlyUntil = pb.next;
  pb.next = resume;
  while (pb.passes.length > 1 && pb.passes[pb.passes.length - 1] > resume) pb.passes.pop();
  pb.passStart = pb.passes[pb.passes.length - 1];
  // the chord that is sounding right now restarts in the new sound for the rest of its length
  const ev = eventAt(state.track, Math.floor(pos));
  if (ev && ev.start < resume - pb.passStart) {
    const remaining = (ev.start + ev.len - pos) * pb.tickSec;
    if (remaining > 0.05) playChord(ev.notes, { hold: remaining, instrument: state.settings.tlSound, group: 'timeline' });
  }
  schedulerRun();
}

const togglePlayback = () => (state.playback ? stopPlayback() : startPlayback());

/* ----------------------------------------------------------------- drums */

const drumGrid = createDrumGrid($('#drum-grid'), {
  onToggle: (lane, step) => {
    const before = state.drums.grooves[state.drumMeter].pattern[lane][step];
    setDrums({ ...toggleStep(state.drums, state.drumMeter, lane, step), enabled: true });
    if (before === '.' && !state.playback) playDrum(lane, { velocity: 0.8, kit: state.drums.kit, volume: state.drums.volume });
  },
  onPreview: (lane) => playDrum(lane, { velocity: 0.9, kit: state.drums.kit, volume: state.drums.volume }),
  onPage: (page) => {
    state.drumPage = page;
    state.drumFollow = false; // you chose a bar: stop following the playhead until the next Play
    renderDrums();
  },
  onMeter: (key) => {
    state.drumMeter = key;
    state.drumPage = 0;
    state.drumFollow = false;
    renderDrums();
  },
});

$('#dr-kit').innerHTML = KITS.map((k) => `<option value="${k.id}">${esc(k.name)}</option>`).join('');

/** The groove being shown: { key, meter, groove }. */
function shownGroove() {
  const inUse = metersInUse(state.track).map(meterKey);
  if (!inUse.includes(state.drumMeter)) state.drumMeter = inUse[0];
  return { key: state.drumMeter, meter: parseMeter(state.drumMeter), groove: state.drums.grooves[state.drumMeter], inUse };
}

function renderDrums() {
  const d = state.drums;
  const { key, meter, groove, inUse } = shownGroove();
  state.drumPage = Math.min(state.drumPage || 0, groove.bars - 1);
  drumGrid.render(d, { key, meter, groove, page: state.drumPage, meters: inUse });
  if (state.playback && typeof state.playback.step === 'string' && state.playback.step.startsWith(`${key}:`)) {
    drumGrid.setStep(Number(state.playback.step.split(':')[1]));
  }
  $('#dr-bars').textContent = groove.bars;
  $('#dr-bars-down').disabled = groove.bars <= 1;
  $('#dr-bars-up').disabled = groove.bars >= MAX_DRUM_BARS;
  $('#dr-copy-all').hidden = groove.bars < 2;
  $('#dr-copy-all').textContent = `Copy bar ${state.drumPage + 1} to all`;
  // presets written for this meter first, then the others (adapted to fit)
  const own = DRUM_PRESETS.filter((p) => p.meter === key);
  const other = DRUM_PRESETS.filter((p) => p.meter !== key);
  const current = matchingPreset(d, meter);
  const opt = (p) => `<option value="${p.id}" ${p.id === current ? 'selected' : ''}>${esc(p.name)}${p.meter !== key ? ` (${p.meter})` : ''}</option>`;
  $('#dr-preset').innerHTML = `<option value="">${hasHits({ grooves: { [key]: groove } }) ? 'Custom' : 'Choose a groove…'}</option>`
    + (own.length ? `<optgroup label="For ${key}">${own.map(opt).join('')}</optgroup>` : '')
    + `<optgroup label="${own.length ? 'Other grooves (adapted)' : `Adapted to ${key}`}">${other.map(opt).join('')}</optgroup>`;
  if (!current) $('#dr-preset').value = '';
  $('#dr-on').checked = d.enabled;
  $('#dr-kit').value = d.kit;
  $('#dr-swing').value = d.swing;
  $('#dr-swing-out').textContent = `${d.swing}%`;
  $('#dr-vol').value = d.volume;
}

/** Replace the drum settings, then save locally and to the library. */
function setDrums(next, { quiet = false } = {}) {
  state.drums = normalizeDrums(next, metersInUse(state.track));
  store.set('drums', state.drums);
  renderDrums();
  if (!quiet) contentChanged();
}

$('#dr-on').addEventListener('change', (e) => {
  setDrums({ ...state.drums, enabled: e.target.checked });
  if (e.target.checked && !hasHits(state.drums)) {
    const { key } = shownGroove();
    setDrums(fillEmptyGrooves(applyPreset(state.drums, DRUM_PRESETS.find((p) => p.meter === key)?.id || 'pop', key), key, metersInUse(state.track)));
  }
});
$('#dr-preset').addEventListener('change', (e) => {
  // other meters' grooves that are still empty get a version of this one, so no bar falls silent
  if (e.target.value) setDrums(fillEmptyGrooves(applyPreset(state.drums, e.target.value, shownGroove().key), shownGroove().key, metersInUse(state.track)));
});
$('#dr-kit').addEventListener('change', (e) => {
  setDrums({ ...state.drums, kit: e.target.value });
  if (!state.playback) playDrum('kick', { kit: e.target.value, volume: state.drums.volume });
});
$('#dr-swing').addEventListener('input', (e) => setDrums({ ...state.drums, swing: Number(e.target.value) }));
$('#dr-vol').addEventListener('input', (e) => setDrums({ ...state.drums, volume: Number(e.target.value) }));
$('#dr-clear').addEventListener('click', () => {
  const { key, meter, groove } = shownGroove(); // clears the groove you are looking at
  setDrums({ ...state.drums, grooves: { ...state.drums.grooves, [key]: createGroove(meter, groove.bars) } });
});
const changeDrumBars = (delta) => {
  const { key, groove } = shownGroove();
  const bars = groove.bars + delta;
  if (delta > 0) state.drumPage = bars - 1; // show the new bar, ready to vary
  setDrums(setDrumBars(state.drums, key, bars));
};
$('#dr-bars-up').addEventListener('click', () => changeDrumBars(1));
$('#dr-bars-down').addEventListener('click', () => changeDrumBars(-1));
$('#dr-copy-all').addEventListener('click', () => {
  const { key, groove } = shownGroove();
  setDrums(copyBarToAll(state.drums, key, state.drumPage));
  toast(`Bar ${state.drumPage + 1} copied to all ${groove.bars} bars of the ${key} groove`);
});
$('#dr-fill').addEventListener('click', () => {
  const { key, groove } = shownGroove();
  state.drumPage = groove.bars - 1;
  setDrums(addFill(state.drums, key));
});

/* ----------------------------------------------------------------- share */

const slug = (s) => (s || 'chordictionary').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'chordictionary';
const loopTitle = () => state.title.trim() || 'Untitled loop';
const shareBase = () => ROOT;

function currentPayload() {
  return makePayload({ track: state.track, tempo: state.tempo, sound: state.settings.tlSound, title: loopTitle(), drums: state.drums });
}

/* ------------------------------------------------------ saved progressions */

const mine = () => store.get('mine', []);
function rememberMine(p, editKey) {
  const entry = {
    id: p.id, editKey, title: p.title, chords: p.chords, key: p.key, tempo: p.tempo, bars: p.bars, updatedAt: p.updatedAt,
  };
  store.set('mine', [entry, ...mine().filter((x) => x.id !== p.id)].slice(0, 300));
}
const forgetMine = (id) => store.set('mine', mine().filter((x) => x.id !== id));

function setDoc(doc) {
  state.doc = doc;
  store.set('doc', doc);
  syncPath();
  renderSaveState();
}

/** Keep the address bar on /p/<id> while a saved progression is open. */
function syncPath() {
  const target = state.doc ? progressionUrl(state.doc.id) : ROOT;
  if (location.href.split('#')[0] !== target) history.replaceState(null, '', target + location.hash);
}

function progressionPayload() {
  return trackToProgression(state.track, {
    title: loopTitle(), tempo: state.tempo, sound: state.settings.tlSound, listed: state.listed, drums: state.drums,
  });
}

let syncTimer = null;
let syncing = false;
let syncAgain = false;

/** Called after any change to the loop's content or settings. */
function contentChanged() {
  if (state.doc && !state.doc.editKey) {
    if (!state.doc.modified) setDoc({ ...state.doc, modified: true });
  } else if (state.doc) {
    state.doc.dirty = true;
    store.set('doc', state.doc);
    state.saveState = 'dirty';
    clearTimeout(syncTimer);
    syncTimer = setTimeout(syncNow, 1200);
  }
  renderSaveState();
}

/** Push the current loop to the server (autosave for loops you own). */
async function syncNow() {
  if (!state.doc?.editKey || !state.apiOk) return;
  if (syncing) { syncAgain = true; return; }
  clearTimeout(syncTimer);
  syncing = true;
  state.saveState = 'saving';
  renderSaveState();
  try {
    const p = await api.update(state.doc.id, state.doc.editKey, progressionPayload());
    rememberMine(p, state.doc.editKey);
    state.doc = { ...state.doc, dirty: false, updatedAt: p.updatedAt };
    store.set('doc', state.doc);
    state.saveState = 'saved';
  } catch (e) {
    if (e.status === 404 || e.status === 403) {
      forgetMine(state.doc.id);
      setDoc(null);
      toast(e.status === 404 ? 'This loop was deleted on the server. It is kept in this browser; Save to store it again'
        : 'Edit access to this loop was moved to a new edit link (someone with access reset it). Your version is kept here: Save to store it as a new loop');
    } else if (e.status === 400) {
      state.saveState = 'error';
      toast(`Not saved: ${e.message}`);
    } else {
      state.saveState = 'error';
      syncTimer = setTimeout(syncNow, 5000); // offline: retry
    }
  }
  syncing = false;
  renderSaveState();
  if (syncAgain) { syncAgain = false; syncNow(); }
}

/** First save of a local loop, or saving your own copy of someone else's. Returns the new id. */
async function saveToLibrary() {
  if (!state.apiOk) { toast('No server connection: this loop is saved in this browser only'); return null; }
  if (!state.track.events.length) { toast('Add some chords first'); return null; }
  const forkedFrom = state.doc && !state.doc.editKey ? state.doc.id : null;
  state.saveState = 'saving';
  renderSaveState();
  try {
    const { progression, editKey } = await api.create(progressionPayload(), forkedFrom);
    rememberMine(progression, editKey);
    setDoc({ id: progression.id, editKey, updatedAt: progression.updatedAt });
    state.saveState = 'saved';
    renderSaveState();
    toast(forkedFrom ? 'Saved as your own copy' : state.listed ? 'Saved. It is now in the public library' : 'Saved (unlisted, only people with the link can find it)');
    return progression.id;
  } catch (e) {
    state.saveState = 'error';
    renderSaveState();
    toast(`Could not save: ${e.message}`);
    return null;
  }
}

function renderSaveState() {
  const el = $('#save-state');
  const btn = $('#tl-save');
  const has = state.track.events.length > 0;
  let st = 'local';
  let text = 'Saved in this browser';
  let button = null;
  if (state.apiOk === false) {
    text = has ? 'Saved in this browser (offline)' : '';
  } else if (!state.doc) {
    st = has ? 'dirty' : 'local';
    text = has ? 'Not saved to the library' : '';
    button = has ? 'Save' : null;
  } else if (!state.doc.editKey) {
    st = 'viewing';
    text = state.doc.modified ? 'Your edits, not saved yet' : 'Shared loop (read-only)';
    button = state.doc.modified ? 'Save my copy' : 'Save a copy';
  } else {
    st = state.saveState;
    text = { saved: 'Saved', saving: 'Saving…', dirty: 'Saving soon…', error: 'Not saved, retrying' }[st] || 'Saved';
  }
  el.dataset.state = st;
  el.textContent = text;
  btn.hidden = !button;
  if (button) btn.textContent = button;
  $('#tl-listed').checked = state.listed;
  $('#tl-listed').disabled = !!state.doc && !state.doc.editKey;
}

function loadProgressionIntoTimeline(p) {
  stopPlayback();
  state.track = progressionToTrack(p, { zoom: state.track.zoom });
  state.tempo = p.tempo;
  state.title = p.title === 'Untitled loop' ? '' : p.title;
  state.listed = p.listed;
  state.drums = normalizeDrums(p.drums, metersInUse(state.track));
  store.set('drums', state.drums);
  if (INSTRUMENTS.some((i) => i.id === p.sound)) state.settings.tlSound = p.sound;
  state.selectedEvent = null;
  store.set('title', state.title);
  store.set('tempo', state.tempo);
  store.set('listed', state.listed);
  saveSettings();
  persistLocal();
  syncTimelineControls();
}

/** Open a saved progression by id (with its edit key if we have one). */
async function openProgression(id, editKey = null, { quiet = false } = {}) {
  let p;
  try {
    p = await api.get(id);
  } catch (e) {
    if (e.status === 404) forgetMine(id);
    toast(e.status === 404 ? 'That loop does not exist (any more)' : 'Could not load the loop: no server connection');
    return false;
  }
  let key = editKey || mine().find((x) => x.id === id)?.editKey || null;
  let revoked = false;
  if (key && !(await api.canEdit(id, key).catch(() => true))) {
    revoked = true;
    key = null;
    forgetMine(id);
  }
  if (state.track.events.length && state.doc?.id !== id) pushUndo();
  loadProgressionIntoTimeline(p);
  if (key) rememberMine(p, key);
  state.saveState = 'saved';
  setDoc({ id: p.id, editKey: key, updatedAt: p.updatedAt });
  render();
  if (revoked) toast(`Opened “${p.title}”. That edit link was reset by someone with access, so it is read-only for you now; saving makes your own copy`);
  else if (!quiet) toast(key ? `Opened “${p.title}”` : `Opened “${p.title}”. Edit it freely; saving makes your own copy`);
  return true;
}

/** Pick up changes made elsewhere (another device, or an AI through MCP) when you come back to the tab. */
async function refreshFromServer() {
  const d = state.doc;
  if (!state.apiOk || !d || d.dirty || d.modified || syncing || state.playback) return;
  try {
    const p = await api.get(d.id);
    if (p.updatedAt && d.updatedAt && new Date(p.updatedAt) > new Date(d.updatedAt)) {
      loadProgressionIntoTimeline(p);
      if (d.editKey) rememberMine(p, d.editKey);
      state.doc = { ...d, updatedAt: p.updatedAt };
      store.set('doc', state.doc);
      render();
      toast(`“${p.title}” was changed elsewhere. Showing the latest version`);
    }
  } catch { /* offline: ignore */ }
}

function newLoop() {
  stopPlayback();
  if (state.track.events.length) pushUndo();
  state.track = createTrack({ zoom: state.track.zoom, meters: [{ bar: 0, ...meterAtBar(state.track, 0) }] });
  state.meterBar = 0;
  state.title = '';
  state.selectedEvent = null;
  state.drums = createDrums(metersInUse(state.track));
  store.set('drums', state.drums);
  store.set('title', '');
  persistLocal();
  setDoc(null);
  syncTimelineControls();
  render();
  toast('New empty loop. Undo brings the previous one back');
}

/** Share link: the progression's public page when the server is available, else a self-contained link. */
async function loopLink() {
  if (state.apiOk) {
    let id = state.doc?.id;
    if (!state.doc || state.doc.modified) id = await saveToLibrary();
    else if (state.doc.editKey && state.doc.dirty) await syncNow();
    if (id) {
      const own = !!state.doc?.editKey;
      return {
        url: progressionUrl(id),
        editUrl: own ? `${progressionUrl(id)}#k=${state.doc.editKey}` : null,
        note: `Anyone with this link can play the loop and save their own copy. ${own ? (state.listed ? 'It is listed in the public library.' : 'It is unlisted.') : ''}`,
      };
    }
  }
  const packed = await packPayload(currentPayload());
  return {
    url: `${ROOT}#z=${packed}`,
    note: `Self-contained link (${packed.length.toLocaleString()} characters). There's no server connection, so the loop is compressed into the link itself.`,
  };
}

/** Replace the edit key: older edit links (other devices, AI assistants) stop working; this browser keeps access. */
async function resetEditLink() {
  const d = state.doc;
  if (!d?.editKey) throw new Error('You do not have edit access to this loop');
  if (d.dirty) await syncNow();
  const { editKey } = await api.rotateKey(d.id, d.editKey);
  setDoc({ ...state.doc, editKey });
  const entry = mine().find((x) => x.id === d.id);
  if (entry) rememberMine(entry, editKey);
  return `${progressionUrl(d.id)}#k=${editKey}`;
}

function applyPayload(p, source) {
  const t = decodeTrack(p.track, { zoom: state.track.zoom });
  if (!t) return false;
  stopPlayback();
  if (state.track.events.length) pushUndo();
  state.track = t;
  state.tempo = p.tempo;
  state.title = p.title === 'Untitled loop' ? '' : p.title;
  state.drums = normalizeDrums(p.drums, metersInUse(t));
  store.set('drums', state.drums);
  if (INSTRUMENTS.some((i) => i.id === p.sound)) state.settings.tlSound = p.sound;
  state.selectedEvent = null;
  store.set('title', state.title);
  store.set('tempo', state.tempo);
  saveSettings();
  persistLocal();
  setDoc(null); // a new, local loop until you save it
  syncTimelineControls();
  render();
  toast(`Loaded “${p.title}” from ${source}${state.undo.length ? '. Undo brings back your previous loop' : ''}`);
  return true;
}

async function loadPendingShare() {
  const pending = state.pendingShare;
  state.pendingShare = null;
  if (!pending) return;
  if (pending.kind === 's') {
    await openProgression(pending.value); // v2 short links were imported with the same ids
  } else {
    const payload = await unpackPayload(pending.value);
    if (payload) applyPayload(payload, 'a shared link');
    else toast('That shared link is damaged or incomplete');
  }
  updateHash(); // drop #s= / #z= so a refresh keeps your edits
}

const library = createLibraryDialog({
  api,
  toast,
  getMine: mine,
  onOpen: (id) => openProgression(id),
  onDelete: async (id) => {
    const entry = mine().find((x) => x.id === id);
    try {
      await api.remove(id, entry?.editKey);
    } catch (e) {
      if (e.status !== 404) { toast(`Could not delete: ${e.message}`); return false; }
    }
    forgetMine(id);
    if (state.doc?.id === id) setDoc(null);
    toast('Deleted');
    return true;
  },
});

const shareDialog = createShareDialog({
  toast,
  onImport: (text) => {
    let p = null;
    try { p = readPayload(JSON.parse(text)); } catch { /* not JSON */ }
    if (!p) { toast('That file is not a Chordictionary loop'); return false; }
    return applyPayload(p, 'the file');
  },
});

function openLoopShare() {
  if (!state.track.events.length) { toast('Add some chords to the timeline first'); return; }
  const { labels, analysis } = timelineLabels();
  const meter = metersInUse(state.track).map(meterKey).join(' · ');
  shareDialog.open({
    kind: 'loop',
    title: loopTitle(),
    text: `My chord loop “${loopTitle()}” (${analysis ? keyName(analysis.key) : ''}, ${state.tempo} BPM) on Chordictionary`,
    fileBase: slug(loopTitle()),
    getLink: loopLink,
    resetEdit: () => resetEditLink(),
    image: () => renderLoopImage({
      track: state.track,
      labels,
      title: loopTitle(),
      subtitle: `${analysis ? `${keyName(analysis.key)} · ` : ''}${state.tempo} BPM · ${meter} · ${state.track.bars} bars`,
      host: location.host || 'chordictionary',
    }),
    midi: () => trackToMidi(state.track, { tempo: state.tempo, sound: state.settings.tlSound, title: loopTitle(), drums: state.drums }),
    songFile: () => JSON.stringify(currentPayload(), null, 2),
  });
}

function openChordShare() {
  const cur = current();
  if (!cur?.chord) return;
  const name = sym(cur.chord);
  const c = cur.chord;
  shareDialog.open({
    kind: 'chord',
    title: name,
    text: `${name}: ${describeChord(c)}`,
    fileBase: slug(chordSymbol(c).replace('#', 'sharp')),
    getLink: async () => {
      const p = new URLSearchParams();
      p.set('c', chordSymbol(c));
      if (state.mode === 'keys') { p.delete('c'); p.set('n', state.keys.join('.')); }
      return { url: `${shareBase()}#${p}`, note: 'Chord links are tiny, so they work anywhere.' };
    },
    image: () => {
      const tones = chordTones(c);
      const vars = { root: '--t-root', third: '--t-third', fifth: '--t-fifth', seventh: '--t-seventh', ext: '--t-ext', bass: '--t-bass' };
      return renderChordImage({
        name,
        description: describeChord(c),
        tones: tones.map((t) => ({
          note: noteName(t.note, true), degree: degLabel(t.deg),
          color: `var(${vars[toneOf(t.deg)]})`, ink: toneOf(t.deg) === 'ext' ? '#1a1a18' : '#fff',
        })),
        host: location.host || 'chordictionary',
      });
    },
  });
}

function syncTimelineControls() {
  $('#tl-tempo').value = state.tempo;
  $('#tl-name').value = state.title;
  $('#tl-sound').innerHTML = instrumentOptions(state.settings.tlSound);
}

/* ------------------------------------------------------------- rendering */

const piano = createPiano($('#piano'), { onKey: toggleKey });

function render() {
  renderNowPlaying();
  renderPiano();
  renderResults();
  renderBuilder();
  renderDetail();
  renderTimeline();
  renderDrums();
  renderSaveState();
  updateHash();
}

function renderPiano() {
  const cur = current();
  const notes = new Map();
  if (cur) {
    for (const n of cur.notes) {
      let label = '';
      if (state.settings.labels === 'notes') label = noteName(n.note, true);
      else if (state.settings.labels === 'degrees') label = n.deg ? degLabel(n.deg) : (n.bass ? 'B' : '');
      notes.set(n.midi, {
        label, role: n.deg === '1' ? 'root' : 'tone', tone: cur.chord ? toneOf(n.deg) : 'plain',
        bass: n.bass || (cur.notes[0] === n && !cur.chord),
      });
    }
  }
  let overlay = null;
  if (state.scaleId && cur?.chord) {
    const sc = SCALES.find((s) => s.id === state.scaleId);
    overlay = new Set(scaleNotes(cur.chord.root, sc).map((n) => n.pc));
  }
  piano.render({ notes, overlay, playing: state.playingMidis });
}

function renderNowPlaying() {
  const cur = current();
  const el = $('#now-playing');
  if (!cur) {
    el.innerHTML = '<span class="np-empty">Play a chord, search, or build one</span>';
    return;
  }
  const notes = cur.notes.map((n) => noteName(n.note, true)).join(' ');
  el.innerHTML = cur.chord
    ? `<span class="np-sym">${esc(sym(cur.chord))}</span><span class="np-notes">${esc(notes)}</span><span class="np-desc">${esc(describeChord(cur.chord))}</span>`
    : `<span class="np-notes">${esc(notes)}</span><span class="np-desc">${cur.notes.length} note${cur.notes.length === 1 ? '' : 's'}</span>`;
}

function resultButton(r, i, { pressed, primary }) {
  const tags = r.tags.map((t) => `<span class="tag${/bass|inversion|slash/.test(t) ? ' bass' : ''}">${esc(t)}</span>`).join('');
  return `<li><button type="button" class="result${primary ? ' primary' : ''}" data-result="${i}" aria-pressed="${pressed}">
    <span class="r-sym">${esc(sym(r.chord))}</span>
    <span class="tags">${tags}</span>
    <span class="r-desc">${esc(describeChord(r.chord))}</span>
  </button></li>`;
}

function renderResults() {
  const el = $('#results');
  const sub = $('#results-sub');
  const title = $('#results-title');
  sub.textContent = '';
  if (state.mode === 'chord' && state.chord) {
    title.textContent = 'Also known as';
    const cur = current();
    const others = state.results
      .map((r, i) => ({ r, i }))
      .filter(({ r }) => chordSymbol(r.chord) !== chordSymbol(cur.chord));
    if (!others.length) {
      el.innerHTML = '<p class="empty-state">No other common names for these notes.</p>';
      return;
    }
    const shown = state.showAll ? others : others.slice(0, 4);
    el.innerHTML = `<ul class="results">${shown.map(({ r, i }) => resultButton(r, i, { pressed: false })).join('')}</ul>` +
      (others.length > shown.length ? `<button class="btn ghost small more-btn" data-more>Show ${others.length - shown.length} more</button>` : '');
    return;
  }
  title.textContent = 'Identify';
  const keys = state.keys;
  if (!keys.length) {
    el.innerHTML = `<p class="empty-state">Press some keys and every name for that chord shows up here, best match first.
      Try <strong>A C E G</strong>: it's both <strong>Am7</strong> and <strong>C6/A</strong>.</p>`;
    return;
  }
  const pcs = new Set(keys.map(mod12));
  if (!state.results.length) {
    if (pcs.size === 1) {
      el.innerHTML = `<p class="empty-state">Single note <strong>${esc(noteName(defaultSpelling(keys[0]), true))}</strong>${keys.length > 1 ? ' (in octaves)' : ''}. Add more notes to form a chord.</p>`;
    } else if (keys.length === 2) {
      el.innerHTML = `<div class="interval-card"><span class="big">${esc(intervalName(keys[0], keys[1]))}</span>
        <span class="muted">Two notes make an interval. Add a third note to form a chord.</span></div>`;
    } else {
      const bass = keys[0];
      const ints = [...pcs].map((pc) => mod12(pc - mod12(bass))).sort((a, b) => a - b);
      el.innerHTML = `<p class="empty-state">No standard chord name for this set. From the bass it's
        <strong>${esc(ints.join('-'))}</strong> semitones. Try removing a note.</p>`;
    }
    return;
  }
  sub.textContent = `${state.results.length} interpretation${state.results.length === 1 ? '' : 's'}`;
  const best = state.results[0].cost;
  const visible = state.showAll ? state.results : state.results.filter((r, i) => i < 3 || (i < 5 && r.cost <= best + 6));
  el.innerHTML = `<ul class="results">${visible.map((r, i) => resultButton(r, i, { pressed: i === state.selected, primary: i === 0 })).join('')}</ul>` +
    (state.results.length > visible.length ? `<button class="btn ghost small more-btn" data-more>Show ${state.results.length - visible.length} more</button>` : '');
}

function builderChord() {
  if (state.mode === 'chord') return state.chord;
  return current()?.chord || null;
}

const canonical = (q) => {
  const s = parseQuality(q);
  return s ? formatQuality(s) : q;
};

function renderBuilder() {
  const chord = builderChord();
  const active = state.mode === 'chord' && chord;
  const rootPc = chord ? pcOf(chord.root) : null;
  const q = chord ? formatQuality(chord.s) : null;
  if (!state.builderGroup) {
    state.builderGroup = (BUILDER_GROUPS.find(([, qs]) => qs.some((x) => canonical(x) === q)) || BUILDER_GROUPS[0])[0];
  }
  const roots = ROOT_SPELLINGS.map((opts, pc) => {
    const label = chord && rootPc === pc ? noteName(chord.root, true) : noteName(opts[0], true);
    return `<button type="button" class="chip" data-root="${pc}" aria-pressed="${!!active && rootPc === pc}">${esc(label)}</button>`;
  }).join('');
  const groupTabs = BUILDER_GROUPS.map(([name, qs]) => {
    const has = active && qs.some((x) => canonical(x) === q);
    return `<button type="button" role="tab" data-group="${esc(name)}" aria-selected="${state.builderGroup === name}">${esc(name)}${has ? ' •' : ''}</button>`;
  }).join('');
  const [, groupQs] = BUILDER_GROUPS.find(([name]) => name === state.builderGroup);
  const chips = groupQs.map((x) => {
    const canon = canonical(x);
    const label = canon === '' ? 'maj' : symQ(canon);
    return `<button type="button" class="chip" data-quality="${esc(canon)}" aria-pressed="${!!active && q === canon}">${esc(label)}</button>`;
  }).join('');

  let bassOpts = '<option value="">Root</option>';
  let invOpts = '<option>Root position</option>';
  if (active) {
    const tones = chordTones(chord);
    const bassPc = chord.bass ? pcOf(chord.bass) : '';
    bassOpts += Array.from({ length: 11 }, (_, k) => {
      const pc = mod12(rootPc + k + 1);
      const t = tones.find((x) => x.pc === pc);
      const name = noteName(t ? t.note : spellRelative(chord.root, pc), true);
      return `<option value="${pc}" ${bassPc === pc ? 'selected' : ''}>${esc(name)}${t ? ` (${uni(t.deg)})` : ''}</option>`;
    }).join('');
    const inv = chord.bass ? -1 : state.inversion;
    const invNames = ['Root position', '1st inversion', '2nd inversion', '3rd inversion', '4th inversion', '5th inversion', '6th inversion'];
    invOpts = (inv < 0 ? '<option selected>Slash bass</option>' : '') +
      tones.map((t, i) => `<option value="${i}" ${inv === i ? 'selected' : ''}>${invNames[i]} (${noteName(t.note, true)})</option>`).join('');
  }
  const dis = active ? '' : 'disabled';
  $('#builder').innerHTML = `
    <div class="chip-grid roots" role="group" aria-label="Root">${roots}</div>
    <div class="builder-tabs" role="tablist" aria-label="Chord families">${groupTabs}</div>
    <div class="chip-grid qualities" role="group" aria-label="Quality">${chips}</div>
    <div class="builder-selects">
      <label class="field">Bass<select data-bass ${dis}>${bassOpts}</select></label>
      <label class="field">Inversion<select data-inversion ${dis}>${invOpts}</select></label>
      <label class="field">Voicing<select data-voicing ${dis}>${VOICINGS.map(([id, label]) => `<option value="${id}" ${state.voicing === id ? 'selected' : ''}>${label}</option>`).join('')}</select></label>
    </div>`;
}

function toneChips(cur) {
  const chord = cur.chord;
  const tones = chordTones(chord);
  const present = new Set(cur.notes.map((n) => mod12(n.midi)));
  const bassNote = cur.notes[0];
  const chips = tones.map((t) => {
    const missing = !present.has(t.pc);
    const isBass = bassNote && mod12(bassNote.midi) === t.pc && t.deg !== '1';
    return `<div class="tone${isBass ? ' bass' : ''}${missing ? ' missing' : ''}" data-tone="${toneOf(t.deg)}" ${missing ? 'title="omitted in this voicing"' : ''}>
      <span class="t-note">${esc(noteName(t.note, true))}</span>
      <span class="t-deg">${esc(degLabel(t.deg))}</span>
      <span class="t-int">${esc(missing ? 'omitted' : degreeName(t.deg))}</span>
    </div>`;
  });
  if (chord.bass && !tones.some((t) => t.pc === pcOf(chord.bass))) {
    chips.unshift(`<div class="tone bass" data-tone="bass"><span class="t-note">${esc(noteName(chord.bass, true))}</span>
      <span class="t-deg">bass</span><span class="t-int">slash bass</span></div>`);
  }
  return chips.join('');
}

function renderDetail() {
  const el = $('#detail');
  const cur = current();
  if (!cur || !cur.chord) {
    const examples = ['Cmaj7', 'Am7/G', 'F#m7b5', 'G7alt', 'Bb13', 'Dsus4', 'Ebm6/9', 'E7#9'];
    el.innerHTML = `<div class="detail-empty">
      <div class="big">${cur ? 'Keep adding notes' : 'Pick a chord to explore'}</div>
      <p>Spelling, formula, notation, guitar shapes, keys and scales show up here.</p>
      <div class="examples">${examples.map((x) => `<button class="btn ghost small" data-example="${esc(x)}">${esc(uni(x))}</button>`).join('')}</div>
    </div>`;
    return;
  }
  const chord = cur.chord;
  const tones = chordTones(chord);
  const hasEnh = ROOT_SPELLINGS[pcOf(chord.root)].length > 1 || isAwkward(chord.root);
  const tags = (cur.tags || []).map((t) => `<span class="tag${/bass|inversion|slash/.test(t) ? ' bass' : ''}">${esc(t)}</span>`).join('');
  const voiced = cur.notes.map((n) => `${noteName(n.note, true)}${octaveOf(n.note, n.midi)}`).join(' ');
  const selected = state.track.events.find((e) => e.id === state.selectedEvent);

  el.innerHTML = `
    <div class="detail-head">
      <div>
        <div class="detail-sym">${esc(sym(chord))}</div>
        <div class="detail-name">${esc(describeChord(chord))}</div>
        ${tags ? `<div class="tags">${tags}</div>` : ''}
      </div>
      <div class="detail-actions">
        <div class="action-row">
          <button class="btn" data-act="play" title="Play (Space)"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 5v14l12-7z"/></svg>Play</button>
          <button class="btn ghost" data-act="add" title="Add to the end of the timeline (Enter)">+ Timeline</button>
          ${selected ? '<button class="btn ghost accent" data-act="update" title="Replace the selected timeline chord with this voicing">Update block</button>' : ''}
        </div>
        <div class="action-row">
          <span class="stepper"><button data-act="t-" title="Transpose down (←)" aria-label="Transpose down">−</button><span class="stepper-label">Transpose</span><button data-act="t+" title="Transpose up (→)" aria-label="Transpose up">+</button></span>
          <span class="stepper"><button data-act="i-" title="Previous inversion (↓)" aria-label="Previous inversion">−</button><span class="stepper-label">Invert</span><button data-act="i+" title="Next inversion (↑)" aria-label="Next inversion">+</button></span>
          ${hasEnh ? '<button class="icon-btn small" data-act="enh" title="Respell enharmonically" aria-label="Respell enharmonically">♯♭</button>' : ''}
          <button class="icon-btn small" data-act="link" title="Share this chord" aria-label="Share this chord"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/></svg></button>
        </div>
      </div>
    </div>
    <div class="detail-body">
      <div>
        <div class="tones">${toneChips(cur)}</div>
        <dl class="formula">
          <dt>Formula</dt><dd>${esc(tones.map((t) => uni(t.deg)).join(' – '))}</dd>
          <dt>Semitones</dt><dd>${esc(tones.map((t) => t.semis).join(' – '))}</dd>
          <dt>Voicing</dt><dd>${esc(voiced)}</dd>
        </dl>
      </div>
      <div class="staff-wrap">${renderStaff(cur.notes.map((n) => ({ ...n, tone: toneOf(n.deg) })))}</div>
    </div>
    <div>
      <div class="tabs" role="tablist">
        ${[['guitar', 'Fretboard'], ['keys', 'In keys'], ['scales', 'Scales']].map(([id, label]) =>
    `<button role="tab" data-tab="${id}" aria-selected="${state.tab === id}">${label}</button>`).join('')}
      </div>
      <div role="tabpanel">${renderTab(chord, tones)}</div>
    </div>`;
}

function renderTab(chord, tones) {
  if (state.tab === 'keys') {
    const keys = keysForChord(chord);
    if (!keys.length) {
      return '<p class="empty-state">Not diatonic to any major or minor key. It works as a chromatic or borrowed chord.</p>';
    }
    return `<ul class="list-rows list-cols">${keys.map((k) => `<li><span class="rn">${esc(k.numeral)}</span>
      <span class="rk">${esc(keyName(k.key))}</span>${k.harmonic ? '<span class="rnote">harmonic minor</span>' : ''}</li>`).join('')}</ul>`;
  }
  if (state.tab === 'scales') {
    const scales = scalesForChord(chord);
    if (!scales.length) return '<p class="empty-state">No common scale on this root contains every chord tone.</p>';
    return `<p class="tab-note">Scales on ${esc(noteName(chord.root, true))} that contain every chord tone. Click one to show it on the keyboard.</p>
      <ul class="list-rows">${scales.map(({ scale, notes }) => `<li class="bare"><button class="row" data-scale="${scale.id}" aria-pressed="${state.scaleId === scale.id}">
      <span class="rn wide">${esc(scale.name)}</span><span class="rnote">${esc(notes.map((n) => noteName(n.note, true)).join(' '))}</span></button></li>`).join('')}</ul>`;
  }
  if (!TUNINGS[state.tuning]) state.tuning = 'guitar';
  const tuning = TUNINGS[state.tuning];
  const voicings = fretVoicings(chord, state.tuning, 6);
  const toneAt = (midi) => tones.find((t) => t.pc === mod12(midi));
  const groups = [...new Set(Object.values(TUNINGS).map((t) => t.group))];
  const opts = groups.map((g) => `<optgroup label="${esc(g)}">${Object.entries(TUNINGS).filter(([, t]) => t.group === g)
    .map(([id, t]) => `<option value="${id}" ${state.tuning === id ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}</optgroup>`).join('');
  const cards = voicings.map((v, i) => {
    const svg = renderFretDiagram(v, {
      strings: tuning.strings.length,
      labelFor: (s, f) => {
        const t = toneAt(tuning.strings[s] + f);
        return t ? degLabel(t.deg) : '';
      },
      toneFor: (s, f) => {
        const t = toneAt(tuning.strings[s] + f);
        return t ? toneOf(t.deg) : 'bass';
      },
    });
    const tab = v.frets.map((f) => (f < 0 ? 'x' : f)).join(v.frets.some((f) => f > 9) ? '-' : '');
    return `<button class="fret-card" data-fret="${i}" title="Play this shape">${svg}<span class="fret-tab">${tab}</span></button>`;
  }).join('');
  state.fretCache = voicings;
  return `<div class="tab-tools"><label class="inline-field">Instrument <select data-tuning>${opts}</select></label></div>
    ${voicings.length ? `<div class="frets">${cards}</div>` : '<p class="empty-state">No comfortable shape found for this chord on this instrument.</p>'}`;
}

/* ------------------------------------------------------------------ hash */

let hashTimer;
function updateHash() {
  clearTimeout(hashTimer);
  hashTimer = setTimeout(() => {
    const p = new URLSearchParams();
    if (state.mode === 'chord' && state.chord) {
      p.set('c', chordSymbol(state.chord));
      if (state.inversion) p.set('i', state.inversion);
      if (state.voicing !== 'standard') p.set('v', state.voicing);
    } else if (state.keys.length) {
      p.set('n', state.keys.join('.'));
      if (state.selected) p.set('s', state.selected);
    }
    const h = p.toString();
    history.replaceState(null, '', h ? `#${h}` : location.pathname + location.search);
  }, 120);
}

function loadHash() {
  const p = new URLSearchParams(location.hash.slice(1));
  // /p/<id> pages, optionally with #k=<editKey> (the key stays in the fragment, never sent to the server)
  const path = /\/p\/([A-Za-z0-9_-]{6,20})\/?$/.exec(location.pathname);
  if (path) state.pendingOpen = { id: path[1], key: p.get('k') };
  if (p.has('s') && SHARE_ID_RE.test(p.get('s'))) state.pendingShare = { kind: 's', value: p.get('s') };
  else if (p.has('z')) state.pendingShare = { kind: 'z', value: p.get('z') };
  if (p.has('t')) {
    // v2 links carried the whole timeline in the URL; still accepted
    const t = decodeTrack(p.get('t'), { zoom: state.track.zoom });
    if (t) state.track = t;
    const bpm = Number(p.get('bpm'));
    if (bpm >= 40 && bpm <= 240) state.tempo = bpm;
  } else if (p.has('p')) {
    // v1 links: a space-separated progression
    const t = createTrack({ zoom: state.track.zoom });
    for (const s of p.get('p').split(' ')) {
      const c = parseChord(s);
      if (c) append(t, { sym: chordSymbol(c), notes: realize(c).map((n) => n.midi) });
    }
    state.track = t;
  }
  if (p.has('v') && VOICINGS.some(([id]) => id === p.get('v'))) state.voicing = p.get('v');
  if (p.has('c')) {
    const c = parseChord(p.get('c'));
    if (c) {
      state.mode = 'chord';
      state.chord = c;
      state.inversion = Number(p.get('i')) || 0;
      refreshResults();
      return;
    }
  }
  if (p.has('n')) {
    const keys = p.get('n').split('.').map(Number).filter((m) => Number.isInteger(m) && m >= RANGE.lo && m <= RANGE.hi);
    state.mode = 'keys';
    state.keys = [...new Set(keys)].sort((a, b) => a - b);
    refreshResults();
    const s = Number(p.get('s')) || 0;
    if (s < state.results.length) state.selected = s;
  }
}

/* ---------------------------------------------------------------- search */

const searchInput = $('#search');
const suggestionsEl = $('#suggestions');
let suggestions = [];
let activeSuggestion = 0;

function computeSuggestions(text) {
  const raw = text.trim();
  if (!raw) return [];
  const out = [];
  const tokens = raw.split(/[\s,|]+/).filter(Boolean);
  const notes = tokens.map(parseNote);
  if (tokens.length >= 2 && notes.every(Boolean)) {
    out.push({ kind: 'notes', notes, label: notes.map((n) => noteName(n, true)).join(' '), desc: 'Identify these notes' });
  }
  const whole = parseChord(raw);
  if (whole) out.push({ kind: 'chord', chord: whole, label: sym(whole), desc: describeChord(whole) });
  if (tokens.length >= 2) {
    const chords = tokens.map(parseChord);
    if (chords.every(Boolean)) {
      out.push({ kind: 'prog', chords, label: chords.map(sym).join('  '), desc: 'Add all to the timeline' });
    }
  }
  if (tokens.length === 1 || !whole) {
    const norm = normalizeInput(raw);
    const rm = /^[A-Ga-g](?:#|b(?![0-9]))?/.exec(norm);
    if (rm) {
      const root = parseNote(rm[0]);
      let rest = norm.slice(rm[0].length).replace(/^min/, 'm').replace(/^-/, 'm');
      const bm = /\/([A-Ga-g](?:#|b)?)$/.exec(rest);
      const bass = bm ? parseNote(bm[1]) : null;
      if (bm) rest = rest.slice(0, bm.index);
      const have = new Set(out.filter((o) => o.chord).map((o) => chordSymbol(o.chord)));
      for (const e of qualityList()) {
        if (out.length >= 9) break;
        if (!e.symbol.startsWith(rest) || e.symbol.length > rest.length + 8) continue;
        const chord = { root, s: e.s, bass: bass && pcOf(bass) !== pcOf(root) ? bass : null };
        const key = chordSymbol(chord);
        if (have.has(key)) continue;
        have.add(key);
        out.push({ kind: 'chord', chord, label: sym(chord), desc: describeChord(chord) });
      }
    }
  }
  return out.slice(0, 9);
}

function renderSuggestions() {
  if (!searchInput.value.trim()) {
    suggestionsEl.hidden = true;
    searchInput.setAttribute('aria-expanded', 'false');
    return;
  }
  suggestionsEl.hidden = false;
  searchInput.setAttribute('aria-expanded', 'true');
  if (!suggestions.length) {
    suggestionsEl.innerHTML = '<li class="empty">No chord matches. Try “Cmaj7”, “F#m7b5”, or notes like “C E G”.</li>';
    return;
  }
  const kinds = { chord: 'chord', notes: 'identify', prog: 'timeline' };
  suggestionsEl.innerHTML = suggestions.map((s, i) => `<li role="option" id="sugg-${i}" data-sugg="${i}" aria-selected="${i === activeSuggestion}">
    <span class="sym">${esc(s.label)}</span><span class="desc">${esc(s.desc)}</span><span class="kind">${kinds[s.kind]}</span></li>`).join('');
  searchInput.setAttribute('aria-activedescendant', `sugg-${activeSuggestion}`);
}

function applySuggestion(s) {
  if (!s) return;
  suggestionsEl.hidden = true;
  searchInput.value = '';
  searchInput.blur();
  if (s.kind === 'chord') setChord(s.chord);
  else if (s.kind === 'notes') {
    const midis = [];
    let last = 47;
    for (const n of s.notes) {
      let m = 48 + pcOf(n);
      while (m <= last) m += 12;
      midis.push(m);
      last = m;
    }
    setKeys(midis, { play: true });
  } else if (s.kind === 'prog') {
    const len = null; // each chord gets the length the "New" setting gives at its own position
    const voiced = voiceLead(s.chords);
    mutateTrack((t) => {
      s.chords.forEach((c, i) => append(t, { sym: chordSymbol(c), notes: voiced[i] }, len));
    });
    toast(`Added ${s.chords.length} chords to the timeline`);
    setChord(s.chords[0], { play: false });
  }
}

searchInput.addEventListener('input', () => {
  suggestions = computeSuggestions(searchInput.value);
  activeSuggestion = 0;
  renderSuggestions();
});
searchInput.addEventListener('keydown', (e) => {
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    if (!suggestions.length) return;
    activeSuggestion = (activeSuggestion + (e.key === 'ArrowDown' ? 1 : -1) + suggestions.length) % suggestions.length;
    renderSuggestions();
  } else if (e.key === 'Enter') {
    e.preventDefault();
    applySuggestion(suggestions[activeSuggestion]);
  } else if (e.key === 'Escape') {
    suggestionsEl.hidden = true;
    searchInput.blur();
  }
});
searchInput.addEventListener('focus', () => {
  searchInput.select();
  if (searchInput.value.trim()) renderSuggestions();
});
searchInput.addEventListener('blur', () => setTimeout(() => { suggestionsEl.hidden = true; }, 150));
suggestionsEl.addEventListener('mousedown', (e) => {
  const li = e.target.closest('[data-sugg]');
  if (li) {
    e.preventDefault();
    applySuggestion(suggestions[Number(li.dataset.sugg)]);
  }
});

/* ---------------------------------------------------------------- events */

$('#results').addEventListener('click', (e) => {
  if (e.target.closest('[data-more]')) { state.showAll = true; renderResults(); return; }
  const b = e.target.closest('[data-result]');
  if (!b) return;
  const i = Number(b.dataset.result);
  if (state.mode === 'chord') {
    const keys = realized().map((n) => n.midi);
    const chosen = state.results[i];
    state.mode = 'keys';
    state.keys = keys;
    state.results = identify(keys);
    state.selected = Math.max(0, state.results.findIndex((r) => chordSymbol(r.chord) === chordSymbol(chosen.chord)));
  } else {
    state.selected = i;
  }
  state.scaleId = null;
  render();
});

$('#builder').addEventListener('click', (e) => {
  const rootBtn = e.target.closest('[data-root]');
  const qBtn = e.target.closest('[data-quality]');
  const groupBtn = e.target.closest('[data-group]');
  const base = builderChord();
  if (groupBtn) {
    state.builderGroup = groupBtn.dataset.group;
    renderBuilder();
  } else if (rootBtn) {
    const pc = Number(rootBtn.dataset.root);
    const s = base ? base.s : makeStructure();
    const group = state.builderGroup;
    setChord({ root: bestRootSpelling(pc, s), s, bass: null });
    state.builderGroup = group;
    renderBuilder();
  } else if (qBtn) {
    const s = parseQuality(qBtn.dataset.quality);
    const pc = base ? pcOf(base.root) : 0;
    const group = state.builderGroup;
    setChord({ root: bestRootSpelling(pc, s), s, bass: null });
    state.builderGroup = group;
    renderBuilder();
  }
});

$('#builder').addEventListener('change', (e) => {
  if (state.mode !== 'chord') return;
  const t = e.target;
  if (t.matches('[data-bass]')) {
    if (t.value === '') state.chord = { ...state.chord, bass: null };
    else {
      const pc = Number(t.value);
      const tone = chordTones(state.chord).find((x) => x.pc === pc);
      const note = tone ? tone.note : spellRelative(state.chord.root, pc);
      state.chord = { ...state.chord, bass: isAwkward(note) ? defaultSpelling(pc) : note };
    }
    state.inversion = 0;
  } else if (t.matches('[data-inversion]')) {
    state.inversion = Number(t.value) || 0;
    state.chord = { ...state.chord, bass: null };
  } else if (t.matches('[data-voicing]')) {
    state.voicing = t.value;
  } else return;
  refreshResults();
  render();
  playCurrent();
});

$('#detail').addEventListener('click', (e) => {
  const ex = e.target.closest('[data-example]');
  if (ex) { setChord(parseChord(ex.dataset.example)); return; }
  const act = e.target.closest('[data-act]')?.dataset.act;
  const tab = e.target.closest('[data-tab]')?.dataset.tab;
  const scale = e.target.closest('[data-scale]')?.dataset.scale;
  const fret = e.target.closest('[data-fret]')?.dataset.fret;
  if (act === 'play') playCurrent();
  else if (act === 't-') transpose(-1);
  else if (act === 't+') transpose(1);
  else if (act === 'i-') invert(-1);
  else if (act === 'i+') invert(1);
  else if (act === 'enh') flipEnharmonic();
  else if (act === 'add') addToTimeline();
  else if (act === 'update') updateSelectedEvent();
  else if (act === 'link') openChordShare();
  else if (tab) {
    state.tab = tab;
    store.set('tab', tab);
    renderDetail();
  } else if (scale) {
    state.scaleId = state.scaleId === scale ? null : scale;
    renderDetail();
    renderPiano();
    if (state.scaleId && state.settings.sound) {
      const chord = current().chord;
      const sc = SCALES.find((s) => s.id === scale);
      const base = 60 + pcOf(chord.root);
      const root = base > 66 ? base - 12 : base;
      const ms = scaleNotes(chord.root, sc).map((n) => root + mod12(n.pc - pcOf(chord.root)));
      ms.push(root + 12);
      ms.forEach((m, i) => playNote(m, { when: i * 0.14, hold: 0.3, velocity: 0.6, instrument: state.settings.kbSound }));
    }
  } else if (fret != null && state.fretCache?.[fret]) {
    playChord(state.fretCache[fret].midis, { style: 'strum', instrument: state.settings.kbSound });
  }
});

$('#detail').addEventListener('change', (e) => {
  if (e.target.matches('[data-tuning]')) {
    state.tuning = e.target.value;
    store.set('tuning', state.tuning);
    renderDetail();
  }
});

// piano toolbar
$('#btn-play').addEventListener('click', playCurrent);
$('#btn-clear').addEventListener('click', clearAll);
document.querySelectorAll('.piano-toolbar .seg button').forEach((b) => {
  b.setAttribute('aria-pressed', String(b.dataset.style === state.style));
  b.addEventListener('click', () => {
    state.style = b.dataset.style;
    store.set('style', state.style);
    document.querySelectorAll('.piano-toolbar .seg button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    playCurrent();
  });
});
$('#btn-midi').addEventListener('click', async () => {
  const ok = await connectMidi({
    onStatus: toast,
    onChange: (held) => {
      if (held.size) setKeys([...held]);
    },
  });
  if (ok) $('#btn-midi').setAttribute('aria-pressed', 'true');
});

// sound pickers
const instrumentOptions = (sel) => INSTRUMENTS.map((i) => `<option value="${i.id}" ${i.id === sel ? 'selected' : ''}>${esc(i.name)}</option>`).join('');
$('#kb-sound').innerHTML = instrumentOptions(state.settings.kbSound);
$('#tl-sound').innerHTML = instrumentOptions(state.settings.tlSound);
const saveSettings = () => store.set('settings', state.settings);
$('#kb-sound').addEventListener('change', (e) => {
  state.settings.kbSound = e.target.value;
  saveSettings();
  playCurrent();
});
$('#tl-sound').addEventListener('change', (e) => {
  state.settings.tlSound = e.target.value;
  saveSettings();
  contentChanged();
  if (state.playback) { reVoicePlayback(); return; } // heard immediately, not from the next pass
  const sel = state.track.events.find((x) => x.id === state.selectedEvent) || state.track.events[0];
  if (sel) playClip(sel);
});

// timeline toolbar
$('#tl-tempo').value = state.tempo;
$('#tl-loop').checked = state.loop;
$('#tl-click').checked = state.metronome;
$('#tl-len').value = state.newLen;
$('#tl-tempo').addEventListener('change', (e) => {
  const v = Math.round(Number(e.target.value));
  state.tempo = Math.min(240, Math.max(40, Number.isFinite(v) ? v : 90));
  e.target.value = state.tempo;
  store.set('tempo', state.tempo);
  retimePlayback();
  contentChanged();
});
$('#tl-loop').addEventListener('change', (e) => { state.loop = e.target.checked; store.set('loop', state.loop); });
$('#tl-click').addEventListener('change', (e) => { state.metronome = e.target.checked; store.set('metronome', state.metronome); });
$('#tl-len').addEventListener('change', (e) => { state.newLen = e.target.value; store.set('newLen', state.newLen); });
$('#tl-play').addEventListener('click', togglePlayback);
$('#tl-meter').innerHTML = `<optgroup label="Quarter-note meters">${METER_CHOICES.filter((m) => m.den === 4)
  .map((m) => `<option value="${meterKey(m)}">${meterKey(m)}</option>`).join('')}</optgroup>`
  + `<optgroup label="Eighth-note meters">${METER_CHOICES.filter((m) => m.den === 8)
    .map((m) => `<option value="${meterKey(m)}">${meterKey(m)}  (${groupingLabel(m)})</option>`).join('')}</optgroup>`;
$('#tl-meter').addEventListener('change', (e) => {
  const bar = Math.min(state.meterBar, state.track.bars - 1);
  let removed = 0;
  mutateTrack((t) => { removed = setMeterAt(t, bar, e.target.value); });
  setDrums(state.drums, { quiet: true }); // adds a groove for a new meter, derived from the main one
  render();
  const where = bar === 0 && state.track.meters.length === 1 ? 'the whole loop' : `bar ${bar + 1} onward`;
  toast(`${e.target.value} from ${where}${removed ? ` · ${removed} chord${removed === 1 ? '' : 's'} no longer fit and were removed (Undo brings them back)` : ''}`);
});
$('#tl-meter-reset').addEventListener('click', () => { state.meterBar = 0; render(); });

function deleteSelectedBar() {
  const bar = Math.min(state.meterBar, state.track.bars - 1);
  if (state.track.bars <= 1) { toast('A loop needs at least one bar'); return; }
  let removed = 0;
  mutateTrack((t) => { removed = deleteBar(t, bar); });
  state.meterBar = Math.min(bar, state.track.bars - 1);
  if (!state.track.events.some((e) => e.id === state.selectedEvent)) state.selectedEvent = null;
  setDrums(state.drums, { quiet: true });
  render();
  toast(`Bar ${bar + 1} deleted${removed ? ` with ${removed} chord${removed === 1 ? '' : 's'}` : ''}. Later bars moved left (Undo brings it back)`);
}

function insertBarHere() {
  const bar = Math.min(state.meterBar, state.track.bars - 1);
  if (!mutateTrack((t) => insertBar(t, bar))) { toast(`A loop can have at most ${MAX_BARS} bars`); return; }
  render();
  toast(`Empty bar inserted at ${bar + 1}. Later bars moved right`);
}
$('#tl-bar-delete').addEventListener('click', deleteSelectedBar);
$('#tl-bar-insert').addEventListener('click', insertBarHere);
$('#tl-grid').addEventListener('change', (e) => mutateTrack((t) => { t.grid = Number(e.target.value); }));
$('#tl-bars-up').addEventListener('click', () => mutateTrack((t) => setBars(t, t.bars + 1)));
$('#tl-bars-down').addEventListener('click', () => mutateTrack((t) => setBars(t, t.bars - 1)));
$('#tl-zoom').addEventListener('input', (e) => {
  state.track.zoom = Number(e.target.value);
  renderTimeline();
  persistLocal();
});
$('#tl-copy').addEventListener('click', () => copyClip());
$('#tl-paste').addEventListener('click', pasteClip);
$('#tl-del').addEventListener('click', () => deleteEvent());
$('#tl-undo').addEventListener('click', undo);
$('#tl-share').addEventListener('click', openLoopShare);
$('#tl-name').value = state.title;
$('#tl-name').addEventListener('input', (e) => { state.title = e.target.value; store.set('title', state.title); contentChanged(); });
$('#tl-listed').addEventListener('change', (e) => { state.listed = e.target.checked; store.set('listed', state.listed); contentChanged(); });
$('#tl-save').addEventListener('click', saveToLibrary);
$('#tl-new').addEventListener('click', newLoop);
$('#btn-library').addEventListener('click', () => library.open(state.apiOk === false ? 'mine' : 'public'));
window.addEventListener('focus', refreshFromServer);
document.addEventListener('visibilitychange', () => { if (!document.hidden) refreshFromServer(); });
$('#tl-name').addEventListener('keydown', (e) => { if (e.key === 'Enter') e.target.blur(); });
$('#tl-clear').addEventListener('click', () => {
  if (!state.track.events.length) return;
  stopPlayback();
  mutateTrack((t) => { t.events = []; });
  state.selectedEvent = null;
  render();
  toast('Timeline cleared. Undo brings it back.');
});
const transposeTrack = (d) => mutateTrack((t) => {
  for (const e of t.events) {
    const c = parseChord(e.sym);
    if (c) e.sym = chordSymbol(transposeChord(c, d));
    let notes = e.notes.map((m) => m + d);
    if (Math.max(...notes) > RANGE.hi + 12) notes = notes.map((m) => m - 12);
    if (Math.min(...notes) < RANGE.lo - 12) notes = notes.map((m) => m + 12);
    e.notes = notes;
  }
});
$('#tl-tr-up').addEventListener('click', () => transposeTrack(1));
$('#tl-tr-down').addEventListener('click', () => transposeTrack(-1));
$('#tl-smooth').addEventListener('click', () => {
  const events = [...state.track.events].sort((a, b) => a.start - b.start);
  const chords = events.map((e) => parseChord(e.sym));
  if (!events.length || chords.some((c) => !c)) return;
  const voiced = voiceLead(chords);
  mutateTrack((t) => {
    events.forEach((e, i) => { t.events.find((x) => x.id === e.id).notes = voiced[i]; });
  });
  toast('Re-voiced with smooth voice leading. Undo to restore your voicings.');
});

// dialogs, theme, settings
const helpDialog = $('#help-dialog');
$('#btn-help').addEventListener('click', () => helpDialog.showModal());
$('#footer-help').addEventListener('click', (e) => { e.preventDefault(); helpDialog.showModal(); });
const settingsDialog = $('#settings-dialog');
$('#btn-settings').addEventListener('click', () => {
  $('#set-maj').value = state.settings.maj;
  $('#set-min').value = state.settings.min;
  $('#set-labels').value = state.settings.labels;
  $('#set-sound').checked = state.settings.sound;
  $('#set-volume').value = state.settings.volume;
  settingsDialog.showModal();
});
settingsDialog.addEventListener('change', () => {
  state.settings = {
    ...state.settings,
    maj: $('#set-maj').value,
    min: $('#set-min').value,
    labels: $('#set-labels').value,
    sound: $('#set-sound').checked,
    volume: Number($('#set-volume').value),
  };
  saveSettings();
  setVolume(state.settings.volume);
  render();
});

function applyTheme(t) {
  if (t) document.documentElement.dataset.theme = t;
  else delete document.documentElement.dataset.theme;
}
applyTheme(store.get('theme', 'dark')); // dark by default; the theme button's choice is remembered
$('#btn-theme').addEventListener('click', () => {
  const dark = document.documentElement.dataset.theme
    ? document.documentElement.dataset.theme === 'dark'
    : matchMedia('(prefers-color-scheme: dark)').matches;
  const next = dark ? 'light' : 'dark';
  applyTheme(next);
  store.set('theme', next);
});

// computer keyboard as piano + shortcuts
const KEYMAP = { a: 0, w: 1, s: 2, e: 3, d: 4, f: 5, t: 6, g: 7, y: 8, h: 9, u: 10, j: 11, k: 12, o: 13, l: 14, p: 15, ';': 16 };
document.addEventListener('keydown', (e) => {
  if (e.defaultPrevented || e.target.closest('input, select, textarea, dialog')) return;
  const key = e.key.toLowerCase();
  const mod = e.ctrlKey || e.metaKey;
  if (mod && key === 'z') { e.preventDefault(); undo(); return; }
  // clipboard shortcuts, unless the user is copying text they selected on the page
  const textSelected = !!window.getSelection()?.toString();
  if (mod && (key === 'c' || key === 'x') && !textSelected) { e.preventDefault(); copyClip({ cut: key === 'x' }); return; }
  if (mod && key === 'v') { e.preventDefault(); pasteClip(); return; }
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.key === '/') { e.preventDefault(); searchInput.focus(); return; }
  if (e.key === ' ') { e.preventDefault(); if (e.shiftKey) playCurrent(); else togglePlayback(); return; }
  if (e.key === 'Escape') { clearAll(); return; }
  if ((e.key === 'Delete' || e.key === 'Backspace') && state.selectedEvent) { e.preventDefault(); deleteEvent(); return; }
  if ((e.key === 'Delete' || e.key === 'Backspace') && state.barPicked) { e.preventDefault(); deleteSelectedBar(); return; }
  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); transpose(e.key === 'ArrowLeft' ? -1 : 1); return; }
  if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); invert(e.key === 'ArrowUp' ? 1 : -1); return; }
  if (e.key === 'Enter' && !e.target.closest('button')) { addToTimeline(); return; }
  if (key === 'z' || key === 'x') {
    state.kbBase = Math.min(72, Math.max(36, state.kbBase + (key === 'z' ? -12 : 12)));
    toast(`Computer keyboard starts at C${state.kbBase / 12 - 1}`);
    return;
  }
  if (key in KEYMAP && !e.repeat && !e.shiftKey) {
    const midi = state.kbBase + KEYMAP[key];
    if (midi <= RANGE.hi) toggleKey(midi);
  }
});

/* ------------------------------------------------------------------ boot */

setVolume(state.settings.volume);
loadHash();
render();
piano.scrollTo(state.mode === 'chord' && state.chord ? realized()[0].midi : state.keys[0] || 48);

(async function connect() {
  state.apiOk = await api.available();
  renderSaveState();
  if (!state.apiOk) { await loadPendingShare(); return; }
  const open = state.pendingOpen;
  state.pendingOpen = null;
  if (open) {
    const sameDocWithLocalEdits = state.doc?.id === open.id && state.doc.dirty;
    if (sameDocWithLocalEdits) { syncPath(); syncNow(); } else await openProgression(open.id, open.key, { quiet: state.doc?.id === open.id });
    updateHash(); // removes #k= from the address bar
  } else if (state.doc) {
    syncPath();
    if (state.doc.dirty) syncNow(); // unsynced edits from last time
    else refreshFromServer();
  }
  await loadPendingShare();
}());
