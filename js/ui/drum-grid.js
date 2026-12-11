// Drum step sequencer. Each meter in the loop has its own groove (tabs when there are several);
// a groove shows one bar at a time (bar tabs for longer grooves). Beat separators follow the
// meter's grouping (7/8 = 2+2+3).
import { LANES } from '../model/drums.js';
import { groupStarts, groupingLabel, parseMeter } from '../model/meter.js';

export function createDrumGrid(root, {
  onToggle, onPreview, onPage, onMeter,
}) {
  let current = -1;
  let view = { page: 0, stepsPerBar: 16, bars: 1, playingBar: -1 };

  /** opts: { key: "7/8", meter, groove, page, meters: ["4/4", "7/8"] } */
  function render(drums, { key, meter, groove, page = 0, meters = [key] }) {
    const steps = groove.pattern.kick.length / groove.bars;
    const bars = groove.bars;
    page = Math.min(page, bars - 1);
    view = { ...view, page, stepsPerBar: steps, bars };
    const offset = page * steps;
    const starts = groupStarts(meter);
    root.style.setProperty('--steps', steps);
    root.classList.toggle('off', !drums.enabled);

    const meterTabs = meters.length > 1
      ? `<div class="dg-meters" role="tablist" aria-label="Groove per meter"><span>Groove for</span>${meters.map((k) => {
        const g = groupingLabel(parseMeter(k));
        return `<button type="button" role="tab" class="dg-meter" data-meter="${k}" aria-selected="${k === key}" title="${g ? `${k}, grouped ${g}` : k}">${k}</button>`;
      }).join('')}</div>`
      : '';
    const pageTabs = bars > 1
      ? `<div class="dg-pages" role="tablist" aria-label="Bars of the ${key} groove">${Array.from({ length: bars }, (_, b) =>
        `<button type="button" role="tab" class="dg-page${b === view.playingBar ? ' playing' : ''}" data-page="${b}" aria-selected="${b === page}">Bar ${b + 1}</button>`).join('')}</div>`
      : '';
    const head = `<div class="dg-corner"></div>${Array.from({ length: steps }, (_, i) => {
      const g = starts.indexOf(i);
      return `<div class="dg-count${g >= 0 ? ' beat' : ''}">${g >= 0 ? `${bars > 1 ? `${page + 1}.` : ''}${g + 1}` : ''}</div>`;
    }).join('')}`;
    const rows = LANES.map((lane) => {
      const pat = groove.pattern[lane.id];
      const cells = Array.from({ length: steps }, (_, i) => {
        const gi = offset + i;
        const v = pat[gi];
        const group = starts.filter((s) => s <= i).length - 1;
        const label = `${lane.name}, bar ${page + 1} step ${i + 1}: ${v === 'X' ? 'accent' : v === 'x' ? 'on' : 'off'}`;
        return `<button type="button" class="dg-step${starts.includes(i) ? ' beat' : ''}${group % 2 ? ' odd' : ''}${v === 'x' ? ' on' : ''}${v === 'X' ? ' on accent' : ''}${gi === current ? ' now' : ''}"
          data-lane="${lane.id}" data-step="${gi}" aria-label="${label}" aria-pressed="${v !== '.'}"></button>`;
      }).join('');
      return `<button type="button" class="dg-lane" data-preview="${lane.id}" title="Hear the ${lane.name.toLowerCase()}">${lane.name}</button>${cells}`;
    }).join('');
    root.innerHTML = `${meterTabs}${pageTabs}<div class="dg-grid">${head}${rows}</div>`;
  }

  /** Highlight the playing step (index across the shown groove's bars; -1 for none). */
  function setStep(step) {
    if (step === current) return;
    root.querySelectorAll('.dg-step.now').forEach((el) => el.classList.remove('now'));
    current = step;
    if (step >= 0) root.querySelectorAll(`.dg-step[data-step="${step}"]`).forEach((el) => el.classList.add('now'));
    const bar = step >= 0 ? Math.floor(step / view.stepsPerBar) : -1;
    if (bar !== view.playingBar) {
      view.playingBar = bar;
      root.querySelectorAll('.dg-page').forEach((el) => el.classList.toggle('playing', Number(el.dataset.page) === bar));
    }
  }

  root.addEventListener('click', (e) => {
    const cell = e.target.closest('.dg-step');
    const lane = e.target.closest('[data-preview]');
    const page = e.target.closest('[data-page]');
    const meter = e.target.closest('[data-meter]');
    if (cell) onToggle(cell.dataset.lane, Number(cell.dataset.step));
    else if (lane) onPreview(lane.dataset.preview);
    else if (page) onPage(Number(page.dataset.page));
    else if (meter) onMeter(meter.dataset.meter);
  });

  return { render, setStep };
}
