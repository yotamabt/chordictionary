// On-screen piano: accessible buttons, black keys positioned over white keys.
import { mod12 } from '../theory/notes.js';
import { RANGE } from '../theory/voicing.js';

const BLACK = new Set([1, 3, 6, 8, 10]);
const WHITE_NAMES = { 0: 'C', 2: 'D', 4: 'E', 5: 'F', 7: 'G', 9: 'A', 11: 'B' };

export function createPiano(container, { onKey }) {
  const whites = [];
  for (let m = RANGE.lo; m <= RANGE.hi; m++) if (!BLACK.has(mod12(m))) whites.push(m);
  const W = whites.length;
  const keys = new Map();
  container.innerHTML = '';
  container.style.setProperty('--whites', W);

  let wi = 0;
  for (let m = RANGE.lo; m <= RANGE.hi; m++) {
    const black = BLACK.has(mod12(m));
    const el = document.createElement('button');
    el.type = 'button';
    el.className = `key ${black ? 'black' : 'white'}`;
    el.dataset.midi = m;
    const octave = Math.floor(m / 12) - 1;
    el.setAttribute('aria-label', `${black ? 'black key' : WHITE_NAMES[mod12(m)]} ${octave}`);
    el.setAttribute('aria-pressed', 'false');
    if (black) {
      el.style.left = `calc(${(wi / W) * 100}% - var(--black-w) / 2)`;
    } else {
      wi++;
    }
    el.innerHTML = '<span class="key-label"></span>' +
      (mod12(m) === 0 ? `<span class="key-c">C${octave}</span>` : '');
    keys.set(m, el);
    container.appendChild(el);
  }

  container.addEventListener('click', (e) => {
    const k = e.target.closest('.key');
    if (k) onKey(Number(k.dataset.midi));
  });

  return {
    /**
     * notes: Map<midi, { label, role }> role ∈ root|bass|tone
     * overlay: Set<pc> scale overlay; playing: Set<midi>
     */
    render({ notes = new Map(), overlay = null, playing = new Set() }) {
      for (const [m, el] of keys) {
        const n = notes.get(m);
        el.classList.toggle('on', !!n);
        el.classList.toggle('is-root', n?.role === 'root');
        el.classList.toggle('is-bass', !!n?.bass);
        el.classList.toggle('in-scale', !!overlay && overlay.has(mod12(m)));
        el.classList.toggle('playing', playing.has(m));
        el.dataset.tone = n?.tone || '';
        el.setAttribute('aria-pressed', n ? 'true' : 'false');
        el.querySelector('.key-label').textContent = n?.label || '';
      }
    },
    scrollTo(midi) {
      const el = keys.get(midi);
      const scroller = container.parentElement;
      if (el && scroller.scrollWidth > scroller.clientWidth) {
        scroller.scrollLeft = el.offsetLeft - scroller.clientWidth / 3;
      }
    },
  };
}
