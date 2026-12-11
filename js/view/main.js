// Chordictionary in-chat view (MCP Apps). One bundle, five views picked by the tool result's
// structuredContent.view: chord card, identify, sequence, loop player, search results.
// Everything is computed here with the same engine as the web app; no network access is needed.
import { createBridge } from './bridge.js';
import {
  parseChord, chordSymbol, chordTones, describeChord, degreeName, parseDegree,
} from '../theory/chords.js';
import { identify } from '../theory/identify.js';
import { realize, voiceLead } from '../theory/voicing.js';
import {
  keysForChord, scalesForChord, detectKey, keyName, degreeOf,
} from '../theory/scales.js';
import { fretVoicings, TUNINGS } from '../theory/guitar.js';
import {
  noteName, parseNoteWithOctave, mod12, defaultSpelling, octaveOf,
} from '../theory/notes.js';
import {
  playChord, playDrum, stopAll, audioNow, INSTRUMENTS,
} from '../ui/audio.js';
import { renderFretDiagram } from '../ui/fretboard.js';
import {
  createTrack, layout, totalTicks, metersInUse, eventAt, TPB,
} from '../model/track.js';
import { parseMeter, meterKey, sameMeter } from '../model/meter.js';
import {
  normalizeDrums, drumStepAt, swingOffset, LANES,
} from '../model/drums.js';

/* ------------------------------------------------------------------ utils */

const app = document.getElementById('app');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[c]));
const uni = (s) => String(s).replace(/b(?=\d)/g, '♭').replace(/#/g, '♯');
const sym = (c) => chordSymbol(c, { unicode: true });
const degLabel = (d) => (d === '1' ? 'R' : uni(d || ''));

function toneOf(deg) {
  if (!deg) return 'bass';
  const num = parseDegree(deg).num;
  if (num === 1) return 'root';
  if (num <= 4) return 'third';
  if (num === 5) return 'fifth';
  if (num <= 7) return 'seventh';
  return 'ext';
}

const DEG_TEXT = ['#fff', '#fff', '#2b2100', '#fff', '#fff', '#fff', '#fff'];

/** Scale-degree colours for a list of chords (same as the web app's timeline). */
function degreeColors(chords) {
  const valid = chords.filter(Boolean);
  if (!valid.length) return { analysis: null, colors: chords.map(() => ({ color: 'var(--chromatic)', text: '#fff' })) };
  const analysis = detectKey(valid);
  let i = 0;
  const colors = chords.map((c) => {
    if (!c) return { color: 'var(--chromatic)', text: '#fff', numeral: '' };
    const d = degreeOf(analysis.key, c);
    const numeral = analysis.numerals[i++];
    const fit = analysis.fits[i - 1];
    return d.chromatic ? { color: 'var(--chromatic)', text: '#fff', numeral, fit } : { color: `var(--deg-${d.idx})`, text: DEG_TEXT[d.idx], numeral, fit };
  });
  return { analysis, colors };
}

/* ----------------------------------------------------------------- bridge */

const state = {
  stack: [], // views you can go back to
  data: null,
  tab: 'shapes',
  instrument: 'guitar',
  sound: null,
  drumsOn: true,
  playback: null,
  fullscreen: false,
};

const bridge = createBridge({
  onToolInput: (args) => { if (!state.data) renderLoading(args); },
  onToolResult: (result) => {
    const data = result?.structuredContent;
    if (result?.isError || !data) { renderError(result?.content?.[0]?.text || 'The tool did not return anything to show.'); return; }
    stopPlayback();
    state.stack = [];
    show(data);
  },
  onContext: (ctx) => {
    if (ctx.theme) document.documentElement.dataset.theme = ctx.theme;
    if (ctx.displayMode) state.fullscreen = ctx.displayMode === 'fullscreen';
  },
  onTeardown: () => stopPlayback(),
});

function show(data, { push = false } = {}) {
  if (push && state.data) state.stack.push(state.data);
  state.data = data;
  if (data.view === 'loop') state.sound = data.sound;
  render();
}

function back() {
  stopPlayback();
  state.data = state.stack.pop() || state.data;
  render();
}

/* --------------------------------------------------------------- rendering */

function renderLoading(args = {}) {
  const what = args.symbol || args.title || args.query || (args.notes ? args.notes.join(' ') : '');
  app.innerHTML = `<div class="lcd loading"><span class="blink">${esc(uni(what || 'Loading'))}</span></div>`;
}

function renderError(msg) {
  app.innerHTML = `<div class="lcd error">${esc(msg)}</div>`;
}

function render() {
  const d = state.data;
  if (!d) { renderLoading(); return; }
  const backBtn = state.stack.length ? '<button class="btn ghost small" data-act="back">← Back</button>' : '';
  let body;
  try {
    body = ({
      chord: chordView, identify: identifyView, sequence: sequenceView, loop: loopView, search: searchView,
    }[d.view] || unknownView)(d);
  } catch (e) {
    body = `<div class="lcd error">Could not show this result: ${esc(e.message)}</div>`;
  }
  app.innerHTML = `${backBtn ? `<div class="nav">${backBtn}</div>` : ''}${body}`;
  afterRender();
}

const unknownView = () => '<div class="lcd error">Nothing to show for this tool.</div>';

/* ---- keyboard ---- */

function keyboardSvg(notes) {
  const midis = notes.map((n) => n.midi);
  const lo = Math.min(...midis) - mod12(Math.min(...midis)); // start at a C
  const hi = Math.max(Math.max(...midis), lo + 23);
  const end = hi + (11 - mod12(hi));
  const byMidi = new Map(notes.map((n) => [n.midi, n]));
  const whites = [];
  const blacks = [];
  let x = 0;
  const W = 20;
  for (let m = lo; m <= end; m++) {
    const black = [1, 3, 6, 8, 10].includes(mod12(m));
    const n = byMidi.get(m);
    const tone = n ? toneOf(n.deg) : '';
    const label = n ? `<text x="${black ? x : x + W / 2}" y="${black ? 50 : 84}" class="klabel${black ? ' kb' : ''}" text-anchor="middle">${esc(noteName(n.note, true))}</text>` : '';
    if (black) blacks.push(`<rect x="${x - 6}" y="0" width="12" height="58" rx="2" class="kblack${n ? ' on' : ''}" ${n ? `data-tone="${tone}"` : ''}/>${label}`);
    else {
      whites.push(`<rect x="${x}" y="0" width="${W}" height="96" rx="3" class="kwhite${n ? ' on' : ''}" ${n ? `data-tone="${tone}"` : ''}/>${label}`);
      x += W;
    }
  }
  return `<svg class="kbd" viewBox="-1 -1 ${x + 2} 98" role="img" aria-label="Keyboard with ${notes.length} notes">${whites.join('')}${blacks.join('')}</svg>`;
}

function chordNotes(c, midi) {
  const tones = chordTones(c);
  if (!midi?.length) return realize(c);
  return midi.map((m) => {
    const t = tones.find((x) => x.pc === mod12(m));
    return { midi: m, note: t ? t.note : defaultSpelling(m), deg: t ? t.deg : null };
  });
}

/* ---- chord card ---- */

function chordView(d) {
  const c = parseChord(d.symbol);
  if (!c) throw new Error(`unknown chord ${d.symbol}`);
  const notes = chordNotes(c, d.midi);
  state.current = { chord: c, notes };
  if (d.instrument && TUNINGS[d.instrument] && !state.instrumentPicked) state.instrument = d.instrument;
  if (d.tab && !state.tabPicked) state.tab = d.tab;
  const tones = chordTones(c);
  const chips = tones.map((t) => `<div class="tone" data-tone="${toneOf(t.deg)}"><b>${esc(degLabel(t.deg))}</b><span>${esc(noteName(t.note, true))}</span><i>${esc(degreeName(t.deg))}</i></div>`).join('');
  const voicing = notes.map((n) => `${noteName(n.note, true)}${octaveOf(n.note, n.midi)}`).join(' ');
  const tab = state.tab;
  let panel = '';
  if (tab === 'shapes') {
    const tuning = TUNINGS[state.instrument];
    const shapes = fretVoicings(c, state.instrument, 4);
    const toneAt = (midi) => tones.find((t) => t.pc === mod12(midi));
    state.shapes = shapes;
    panel = `<label class="field">Instrument <select data-instrument>${Object.entries(TUNINGS).map(([id, t]) => `<option value="${id}" ${id === state.instrument ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}</select></label>
      <div class="frets">${shapes.map((v, i) => `<button class="fret" data-shape="${i}" title="Play this shape">${renderFretDiagram(v, {
    strings: tuning.strings.length,
    labelFor: (s, f) => { const t = toneAt(tuning.strings[s] + f); return t ? degLabel(t.deg) : ''; },
    toneFor: (s, f) => { const t = toneAt(tuning.strings[s] + f); return t ? toneOf(t.deg) : 'bass'; },
  })}<span>${v.frets.map((f) => (f < 0 ? 'x' : f)).join(v.frets.some((f) => f > 9) ? '-' : '')}</span></button>`).join('') || '<p class="muted">No comfortable shape on this instrument.</p>'}</div>`;
  } else if (tab === 'keys') {
    const keys = keysForChord(c).slice(0, 12);
    panel = keys.length ? `<ul class="rows">${keys.map((k) => `<li><b>${esc(k.numeral)}</b><span>${esc(keyName(k.key))}${k.harmonic ? ' (harmonic)' : ''}</span></li>`).join('')}</ul>`
      : '<p class="muted">Not diatonic to any major or minor key.</p>';
  } else {
    const scales = scalesForChord(c);
    panel = `<ul class="rows">${scales.map(({ scale, notes: sn }) => `<li><b>${esc(scale.name)}</b><span>${esc(sn.map((n) => noteName(n.note, true)).join(' '))}</span></li>`).join('')}</ul>`;
  }
  return `
    <header class="lcd">
      <div class="lcd-main"><span class="big">${esc(sym(c))}</span><span class="sub">${esc(describeChord(c))}</span></div>
      <div class="lcd-actions"><button class="btn" data-act="play">▶ Play</button><button class="btn ghost" data-act="strum">Strum</button></div>
    </header>
    ${keyboardSvg(notes)}
    <div class="tones">${chips}</div>
    <p class="meta">Voicing ${esc(voicing)}</p>
    <nav class="tabs">${[['shapes', 'Fretboard'], ['keys', 'In keys'], ['scales', 'Scales']].map(([id, l]) => `<button data-tab="${id}" aria-selected="${tab === id}">${l}</button>`).join('')}</nav>
    <section class="panel">${panel}</section>
    <footer class="foot">
      <button class="btn ghost small" data-act="open-chord">Open in Chordictionary</button>
      <button class="btn ghost small" data-act="ask-chord">Ask about this chord</button>
    </footer>`;
}

/* ---- identify ---- */

function identifyView(d) {
  const midis = (d.notes || []).map((n) => parseNoteWithOctave(n)?.midi).filter((m) => m != null);
  const results = identify(midis).slice(0, 8);
  const first = results[0]?.chord;
  const notes = first ? chordNotes(first, midis) : midis.map((m) => ({ midi: m, note: defaultSpelling(m), deg: '1' }));
  state.current = { notes };
  return `
    <header class="lcd">
      <div class="lcd-main"><span class="big">${first ? esc(sym(first)) : '?'}</span><span class="sub">${esc(midis.map((m) => noteName(defaultSpelling(m), true)).join(' '))}</span></div>
      <div class="lcd-actions"><button class="btn" data-act="play-notes">▶ Play</button></div>
    </header>
    ${keyboardSvg(notes)}
    <h3>${results.length ? 'Every name for these notes, best first' : 'No standard chord name for these notes'}</h3>
    <ul class="choices">${results.map((r, i) => `<li><button data-pick="${i}"><b>${esc(sym(r.chord))}</b><span>${esc(describeChord(r.chord))}</span>${r.tags.map((t) => `<i>${esc(t)}</i>`).join('')}</button></li>`).join('')}</ul>`;
}

/* ---- sequence (analyze / transpose) ---- */

function sequenceView(d) {
  const syms = (d.chords || []).map((c) => (typeof c === 'string' ? c : c.symbol));
  const chords = syms.map((s) => parseChord(s));
  const { analysis, colors } = degreeColors(chords);
  state.sequence = chords;
  const borrowed = analysis ? analysis.fits.filter((f) => f === 'borrowed').length : 0;
  const summary = analysis ? `${analysis.diatonic}/${chords.length} diatonic${borrowed ? ` · ${borrowed} borrowed` : ''}` : '';
  return `
    <header class="lcd">
      <div class="lcd-main"><span class="big">${esc(analysis ? keyName(analysis.key) : 'Progression')}</span><span class="sub">${esc(d.caption ? `${d.caption} · ${summary}` : summary)}</span></div>
      <div class="lcd-actions"><button class="btn" data-act="play-seq">${state.playback ? '■ Stop' : '▶ Play'}</button></div>
    </header>
    <div class="chips">${chords.map((c, i) => `<button class="chip" data-seq="${i}" style="--c:${colors[i].color};--ct:${colors[i].text}"><b>${esc(c ? sym(c) : syms[i])}</b><span>${esc(colors[i].numeral || '')}${colors[i].fit === 'borrowed' ? ' · borrowed' : colors[i].fit === 'chromatic' ? ' · chromatic' : ''}</span></button>`).join('')}</div>`;
}

/* ---- loop player ---- */

function loopTrack(d) {
  const meters = [{ bar: 0, ...(parseMeter(d.meter) || { num: 4, den: 4 }) },
    ...(d.meter_changes || []).map((c) => ({ bar: c.bar - 1, ...parseMeter(c.meter) }))];
  const events = (d.chords || []).map((c, i) => ({
    id: `v${i}`, start: Math.round(c.start_beat * TPB), len: Math.round(c.beats * TPB), sym: c.symbol, notes: c.notes,
  }));
  const track = createTrack({ meters, bars: d.bars || 1, events });
  return { track, drums: normalizeDrums(d.drums, metersInUse(track)) };
}

function loopView(d) {
  const { track, drums } = loopTrack(d);
  state.loop = { track, drums, data: d };
  const chords = track.events.map((e) => parseChord(e.sym));
  const { colors } = degreeColors(chords);
  const { starts, meterOf } = layout(track);
  const total = totalTicks(track);
  const pct = (t) => `${(t / total) * 100}%`;
  const bars = Array.from({ length: track.bars }, (_, b) => {
    const changed = b === 0 ? track.meters.length > 1 || meterKey(meterOf[0]) !== '4/4' : !sameMeter(meterOf[b], meterOf[b - 1]);
    return `<div class="bar" style="left:${pct(starts[b])};width:${pct(starts[b + 1] - starts[b])}"><span>${b + 1}${changed ? ` <em>${meterKey(meterOf[b])}</em>` : ''}</span></div>`;
  }).join('');
  const blocks = track.events.map((e, i) => `<div class="block" data-ev="${e.id}" style="left:${pct(e.start)};width:${pct(e.len)};--c:${colors[i].color};--ct:${colors[i].text}"><b>${esc(uni(e.sym))}</b><span>${esc(colors[i].numeral || '')}</span></div>`).join('');
  const meters = metersInUse(track).map(meterKey).join(' · ');
  const hasDrums = drums.enabled;
  const sound = state.sound || d.sound;
  return `
    <header class="lcd">
      <div class="lcd-main"><span class="big">${esc(d.title || 'Untitled loop')}</span><span class="sub">${esc([d.key, meters, `${d.tempo} BPM`, `${track.bars} bar${track.bars === 1 ? '' : 's'}`].filter(Boolean).join(' · '))}</span></div>
      <div class="lcd-actions"><button class="btn" data-act="play-loop">${state.playback ? '■ Stop' : '▶ Play'}</button></div>
    </header>
    <div class="tl-scroll"><div class="timeline" style="min-width:${Math.max(100, track.bars * 90)}px">
      <div class="bars">${bars}</div>
      <div class="lane">${blocks}<div class="playhead" hidden></div></div>
    </div></div>
    <div class="controls">
      <label class="field">Sound <select data-sound>${INSTRUMENTS.map((i) => `<option value="${i.id}" ${i.id === sound ? 'selected' : ''}>${esc(i.name)}</option>`).join('')}</select></label>
      ${hasDrums ? `<label class="check"><input type="checkbox" data-drums ${state.drumsOn ? 'checked' : ''}> Drums (${esc(Object.keys(drums.grooves).length > 1 ? 'a groove per meter' : `${drums.grooves[Object.keys(drums.grooves)[0]].bars}-bar groove`)}, ${esc(drums.kit)})</label>` : '<span class="muted">No drums</span>'}
    </div>
    <footer class="foot">
      ${d.url ? '<button class="btn ghost small" data-act="open-loop">Open in Chordictionary</button>' : ''}
      ${d.edit_url ? '<button class="btn ghost small" data-act="edit-loop" title="Opens the loop with edit access">Keep editing</button>' : ''}
      ${d.midi_url ? '<button class="btn ghost small" data-act="midi">MIDI</button>' : ''}
      <button class="btn ghost small" data-act="vary">Suggest a variation</button>
      <button class="btn ghost small" data-act="fullscreen">${state.fullscreen ? 'Exit full screen' : 'Full screen'}</button>
    </footer>`;
}

/* ---- search ---- */

function searchView(d) {
  const results = d.results || [];
  return `
    <header class="lcd"><div class="lcd-main"><span class="big">${results.length} loop${results.length === 1 ? '' : 's'}</span><span class="sub">${esc(d.query ? `matching “${d.query}”` : 'most recent in the library')}</span></div></header>
    <ul class="results">${results.map((r) => `<li><button data-open="${esc(r.id)}">
      <b>${esc(r.title)}</b>
      <span class="chords">${esc((r.chords || []).slice(0, 10).map(uni).join('  '))}</span>
      <i>${esc([r.key, r.meter && r.meter !== '4/4' ? r.meter : '', r.tempo && `${r.tempo} BPM`, r.bars && `${r.bars} bars`].filter(Boolean).join(' · '))}</i>
    </button></li>`).join('') || '<li class="muted">Nothing found.</li>'}</ul>`;
}

/* ---------------------------------------------------------------- actions */

function afterRender() {
  reportSize();
}

app.addEventListener('click', async (e) => {
  const act = e.target.closest('[data-act]')?.dataset.act;
  const tab = e.target.closest('[data-tab]')?.dataset.tab;
  const shape = e.target.closest('[data-shape]')?.dataset.shape;
  const pick = e.target.closest('[data-pick]')?.dataset.pick;
  const seq = e.target.closest('[data-seq]')?.dataset.seq;
  const open = e.target.closest('[data-open]')?.dataset.open;
  const d = state.data;
  if (act === 'back') back();
  else if (act === 'play' || act === 'strum') playChord(state.current.notes.map((n) => n.midi), { style: act === 'strum' ? 'strum' : 'block' });
  else if (act === 'play-notes') playChord(state.current.notes.map((n) => n.midi), { style: 'strum' });
  else if (act === 'open-chord') bridge.openLink(d.open_url || `${d.app_url || ''}#c=${encodeURIComponent(chordSymbol(state.current.chord))}`);
  else if (act === 'ask-chord') bridge.sendMessage(`Tell me more about ${chordSymbol(state.current.chord)}: how is it used, and what progressions does it fit into?`).catch(() => {});
  else if (act === 'play-seq') toggleSequence();
  else if (act === 'play-loop') toggleLoop();
  else if (act === 'open-loop') bridge.openLink(d.url);
  else if (act === 'edit-loop') bridge.openLink(d.edit_url);
  else if (act === 'midi') bridge.openLink(d.midi_url);
  else if (act === 'vary') bridge.sendMessage(`Suggest a variation of my loop “${d.title}” (id ${d.id}).`).catch(() => {});
  else if (act === 'fullscreen') {
    const want = state.fullscreen ? 'inline' : 'fullscreen';
    try { const r = await bridge.requestDisplayMode(want); state.fullscreen = (r?.mode || want) === 'fullscreen'; render(); } catch { /* host refused */ }
  } else if (tab) { state.tab = tab; state.tabPicked = true; render(); }
  else if (shape != null) playChord(state.shapes[shape].midis, { style: 'strum' });
  else if (pick != null) {
    const midis = (d.notes || []).map((n) => parseNoteWithOctave(n)?.midi).filter((m) => m != null);
    const r = identify(midis)[Number(pick)];
    show({ view: 'chord', symbol: chordSymbol(r.chord), midi: midis, app_url: d.app_url }, { push: true });
  } else if (seq != null) {
    const c = state.sequence[Number(seq)];
    if (c) show({ view: 'chord', symbol: chordSymbol(c), app_url: d.app_url }, { push: true });
  } else if (open) {
    app.querySelector(`[data-open="${CSS.escape(open)}"]`)?.classList.add('busy');
    try {
      const r = await bridge.callTool('get_progression', { id: open });
      if (r?.structuredContent) show(r.structuredContent, { push: true });
      else renderError(r?.content?.[0]?.text || 'Could not load that loop.');
    } catch (err) {
      renderError(err.message);
    }
  }
});

app.addEventListener('change', (e) => {
  if (e.target.matches('[data-instrument]')) { state.instrument = e.target.value; state.instrumentPicked = true; render(); }
  if (e.target.matches('[data-sound]')) { state.sound = e.target.value; if (state.playback?.kind === 'loop') { stopPlayback(); toggleLoop(); } }
  if (e.target.matches('[data-drums]')) state.drumsOn = e.target.checked;
});

/* --------------------------------------------------------------- playback */

const LOOKAHEAD = 0.12;

function stopPlayback() {
  const pb = state.playback;
  if (!pb) return;
  clearInterval(pb.timer);
  cancelAnimationFrame(pb.raf);
  state.playback = null;
  stopAll();
  app.querySelectorAll('.playing').forEach((el) => el.classList.remove('playing'));
  const ph = app.querySelector('.playhead');
  if (ph) ph.hidden = true;
}

function toggleSequence() {
  if (state.playback) { stopPlayback(); render(); return; }
  const chords = state.sequence.filter(Boolean);
  if (!chords.length) return;
  const voiced = voiceLead(chords);
  const secs = 60 / 100 * 4;
  const start = audioNow() + 0.05;
  voiced.forEach((m, i) => playChord(m, { at: start + i * secs, hold: secs, instrument: 'epiano' }));
  const pb = { kind: 'sequence' };
  state.playback = pb;
  render();
  const frame = () => {
    if (state.playback !== pb) return;
    const i = Math.floor((audioNow() - start) / secs);
    if (i >= voiced.length) { stopPlayback(); render(); return; }
    app.querySelectorAll('[data-seq]').forEach((el, j) => el.classList.toggle('playing', j === i));
    pb.raf = requestAnimationFrame(frame);
  };
  pb.raf = requestAnimationFrame(frame);
}

function toggleLoop() {
  if (state.playback) { stopPlayback(); render(); return; }
  const { track, drums, data } = state.loop;
  const tickSec = 60 / (data.tempo || 90) / TPB;
  const total = totalTicks(track);
  const pb = { kind: 'loop', origin: audioNow() + 0.06, next: 0 };
  state.playback = pb;
  const schedule = () => {
    while (pb.origin + pb.next * tickSec < audioNow() + LOOKAHEAD) {
      const pos = pb.next % total;
      const at = pb.origin + pb.next * tickSec;
      for (const e of track.events) if (e.start === pos) playChord(e.notes, { at, hold: e.len * tickSec, instrument: state.sound || data.sound });
      if (drums.enabled && state.drumsOn) {
        const r = drumStepAt(drums, track, pos);
        if (r) {
          for (const lane of LANES) {
            const hit = r.groove.pattern[lane.id][r.step];
            if (hit === 'x' || hit === 'X') {
              playDrum(lane.id, { at: at + swingOffset(drums, r.step) * tickSec, velocity: hit === 'X' ? 1 : 0.72, kit: drums.kit, volume: drums.volume });
            }
          }
        }
      }
      pb.next++;
    }
  };
  schedule();
  pb.timer = setInterval(schedule, 25);
  render();
  const ph = () => app.querySelector('.playhead');
  const frame = () => {
    if (state.playback !== pb) return;
    const pos = ((audioNow() - pb.origin) / tickSec) % total;
    const el = ph();
    if (el && pos >= 0) { el.hidden = false; el.style.left = `${(pos / total) * 100}%`; }
    const ev = eventAt(track, Math.floor(Math.max(0, pos)));
    app.querySelectorAll('[data-ev]').forEach((b) => b.classList.toggle('playing', b.dataset.ev === ev?.id));
    pb.raf = requestAnimationFrame(frame);
  };
  pb.raf = requestAnimationFrame(frame);
}

/* ------------------------------------------------------------ size & boot */

let lastHeight = 0;
function reportSize() {
  const h = Math.ceil(document.documentElement.getBoundingClientRect().height);
  if (h && h !== lastHeight) {
    lastHeight = h;
    try { bridge.sizeChanged(h); } catch { /* not in a host */ }
  }
}
new ResizeObserver(reportSize).observe(document.body);

renderLoading();
bridge.connect().catch(() => {
  app.innerHTML = '<div class="lcd error">This view runs inside a chat app (Claude, ChatGPT…) that supports MCP Apps.</div>';
});
