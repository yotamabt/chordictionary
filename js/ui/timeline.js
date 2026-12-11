// Chord timeline: a beat grid where chords are blocks you can move and stretch, like clips in a
// MIDI editor. Bars can have different meters, so the grid is drawn bar by bar. All edits happen
// on a draft and are committed on release.
import {
  TPB, totalTicks, layout, moveEvent, resizeEvent, cloneTrack, snapTick,
} from '../model/track.js';
import { meterKey, groupStarts, sameMeter } from '../model/meter.js';

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[c]));

/** Mini piano-roll of a voicing: one bar per note, pitch on the y-axis (C2 bottom … C6 top). */
function rollSvg(notes) {
  const rows = notes.map((m) => {
    const y = Math.max(0, Math.min(46, 84 - m));
    return `<rect x="0" y="${y}" width="100" height="1.7" rx="0.8"/>`;
  }).join('');
  return `<svg class="tl-roll" viewBox="0 0 100 48" preserveAspectRatio="none" aria-hidden="true">${rows}</svg>`;
}

export function createTimeline(root, {
  onSelect, onCommit, onEmpty, onDelete, onBarSelect,
}) {
  root.innerHTML = `<div class="tl-scroll"><div class="tl">
      <div class="tl-ruler"></div>
      <div class="tl-lane" role="list" aria-label="Chord timeline"><div class="tl-grid" aria-hidden="true"></div><div class="tl-blocks"></div></div>
      <div class="tl-playhead" hidden></div>
    </div></div>`;
  const scroll = root.querySelector('.tl-scroll');
  const tl = root.querySelector('.tl');
  const ruler = root.querySelector('.tl-ruler');
  const lane = root.querySelector('.tl-lane');
  const grid = root.querySelector('.tl-grid');
  const blocks = root.querySelector('.tl-blocks');
  const playhead = root.querySelector('.tl-playhead');
  let track = null;
  let drag = null;

  const px = (ticks) => (ticks / TPB) * track.zoom;
  const toTicks = (x) => (x / track.zoom) * TPB;

  function render(t, { selectedId = null, activeId = null, labels = new Map(), selectedBar = 0 } = {}) {
    track = t;
    const { starts, meterOf } = layout(t);
    tl.style.width = `${px(totalTicks(t))}px`;
    tl.style.setProperty('--sub', `${t.zoom / t.grid}px`);

    const bars = [];
    const lines = [];
    for (let b = 0; b < t.bars; b++) {
      const m = meterOf[b];
      const changes = b === 0 ? t.meters.length > 1 || m.num !== 4 || m.den !== 4 : !sameMeter(m, meterOf[b - 1]);
      const groups = groupStarts(m);
      const beats = groups.map((off, i) =>
        `<span class="tl-beat" style="left:${px(off)}px">${i === 0 ? `<button type="button" class="tl-barnum" data-bar="${b}" title="Bar ${b + 1} (${meterKey(m)}): click to change the meter from here">${b + 1}</button>` : `${b + 1}.${i + 1}`}</span>`).join('');
      bars.push(`<div class="tl-bar${b === selectedBar ? ' sel' : ''}" style="left:${px(starts[b])}px;width:${px(starts[b + 1] - starts[b])}px">
        ${changes ? `<span class="tl-meter-badge" data-bar="${b}">${meterKey(m)}</span>` : ''}${beats}</div>`);
      lines.push(`<div class="tl-barbg${b === selectedBar ? ' sel' : ''}" style="left:${px(starts[b])}px;width:${px(starts[b + 1] - starts[b])}px">${
        groups.slice(1).map((off) => `<i style="left:${px(off)}px"></i>`).join('')}</div>`);
    }
    ruler.innerHTML = bars.join('');
    grid.innerHTML = lines.join('');

    blocks.innerHTML = t.events.map((e) => {
      const l = labels.get(e.id) || { name: e.sym, numeral: '', color: 'var(--chromatic)' };
      const cls = ['tl-block'];
      if (e.id === selectedId) cls.push('selected');
      if (e.id === activeId) cls.push('active');
      if (px(e.len) < 46) cls.push('narrow');
      return `<div class="${cls.join(' ')}" role="listitem" tabindex="0" data-id="${e.id}"
          style="left:${px(e.start)}px;width:${px(e.len)}px;--c:${l.color};--ct:${l.text || '#fff'}"
          title="${esc(l.name)} · ${e.len / TPB} beat${e.len === TPB ? '' : 's'} · drag to move, drag edges to stretch">
          ${rollSvg(e.notes)}
          <span class="tl-text"><span class="tl-name">${esc(l.name)}</span><span class="tl-rn">${esc(l.numeral)}</span></span>
          <span class="tl-h tl-h-l" data-edge="left" aria-hidden="true"></span>
          <span class="tl-h tl-h-r" data-edge="right" aria-hidden="true"></span>
          <button type="button" class="tl-del" data-del="${e.id}" aria-label="Remove ${esc(l.name)}">×</button>
        </div>`;
    }).join('') + (t.events.length ? '' : '<div class="tl-empty">Click anywhere on the grid to drop the current chord here</div>');
  }

  function setActive(id) {
    for (const el of blocks.querySelectorAll('.tl-block')) el.classList.toggle('active', el.dataset.id === id);
  }

  function setPlayhead(tick) {
    if (tick == null) { playhead.hidden = true; return; }
    playhead.hidden = false;
    const x = px(tick);
    playhead.style.transform = `translateX(${x}px)`;
    if (x > scroll.scrollLeft + scroll.clientWidth - 40 || x < scroll.scrollLeft) {
      scroll.scrollLeft = Math.max(0, x - 40);
    }
  }

  ruler.addEventListener('click', (e) => {
    const target = e.target.closest('[data-bar]');
    if (target) onBarSelect?.(Number(target.dataset.bar));
  });

  lane.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || e.target.closest('[data-del]')) return;
    const block = e.target.closest('.tl-block');
    if (!block) {
      const x = e.clientX - lane.getBoundingClientRect().left;
      onEmpty(snapTick(track, toTicks(x), 'floor'));
      return;
    }
    const ev = track.events.find((x) => x.id === block.dataset.id);
    if (!ev) return;
    e.preventDefault();
    drag = {
      id: ev.id,
      edge: e.target.closest('[data-edge]')?.dataset.edge || null,
      x0: e.clientX,
      start: ev.start,
      len: ev.len,
      moved: false,
      block,
      draft: cloneTrack(track),
    };
    block.setPointerCapture(e.pointerId);
  });

  lane.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const dx = e.clientX - drag.x0;
    if (!drag.moved && Math.abs(dx) < 4) return;
    drag.moved = true;
    lane.classList.add('dragging');
    const t = drag.draft;
    const delta = toTicks(dx);
    // snap absolute positions to each bar's own grid (bars can have different lengths)
    if (drag.edge === 'right') {
      const end = snapTick(t, drag.start + drag.len + delta);
      resizeEvent(t, drag.id, 'right', end - drag.start);
    } else if (drag.edge === 'left') {
      resizeEvent(t, drag.id, 'left', snapTick(t, drag.start + delta));
    } else {
      const ev0 = t.events.find((x) => x.id === drag.id);
      let target = snapTick(t, drag.start + delta);
      // blocked by a neighbour: slide back toward the current spot until it fits (snaps flush)
      const dir = Math.sign(ev0.start - target);
      while (!moveEvent(t, drag.id, target) && target !== ev0.start && dir !== 0) target += dir;
    }
    const ev = t.events.find((x) => x.id === drag.id);
    drag.block.style.left = `${px(ev.start)}px`;
    drag.block.style.width = `${px(ev.len)}px`;
    drag.block.classList.toggle('narrow', px(ev.len) < 46);
  });

  const end = (cancel) => {
    if (!drag) return;
    const d = drag;
    drag = null;
    lane.classList.remove('dragging');
    if (cancel) { render(track); return; }
    if (d.moved) onCommit(d.draft, d.id);
    else onSelect(d.id);
  };
  lane.addEventListener('pointerup', () => end(false));
  lane.addEventListener('pointercancel', () => end(true));

  lane.addEventListener('click', (e) => {
    const del = e.target.closest('[data-del]');
    if (del) onDelete(del.dataset.del);
  });
  lane.addEventListener('keydown', (e) => {
    const block = e.target.closest('.tl-block');
    if (block && e.key === 'Enter') {
      e.preventDefault();
      onSelect(block.dataset.id);
    }
  });

  return { render, setActive, setPlayhead };
}
