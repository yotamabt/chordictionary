// Chord diagram SVG for a fretted voicing.
const FRETS_SHOWN = 5;

export function renderFretDiagram(v, { labelFor = () => '', toneFor = () => '', strings }) {
  const n = strings;
  const W = 116;
  const left = 24;
  const right = W - 12;
  const top = 26;
  const fretH = 20;
  const sx = (i) => left + (i * (right - left)) / (n - 1);
  const fy = (f) => top + (f - v.baseFret + 0.5) * fretH;
  const p = [];

  // frets
  for (let f = 0; f <= FRETS_SHOWN; f++) {
    const y = top + f * fretH;
    const cls = f === 0 && v.baseFret === 1 ? 'nut' : 'fret';
    p.push(`<line class="${cls}" x1="${left}" x2="${right}" y1="${y}" y2="${y}"/>`);
  }
  for (let i = 0; i < n; i++) {
    p.push(`<line class="string" x1="${sx(i)}" x2="${sx(i)}" y1="${top}" y2="${top + FRETS_SHOWN * fretH}"/>`);
  }
  if (v.baseFret > 1) {
    p.push(`<text class="fret-num" x="${left - 11}" y="${top + fretH * 0.5 + 4}" text-anchor="end">${v.baseFret}</text>`);
  }
  if (v.barre && v.barre.from !== v.barre.to) {
    const y = fy(v.barre.fret);
    p.push(`<rect class="barre" x="${sx(v.barre.from) - 6}" y="${y - 6}" width="${sx(v.barre.to) - sx(v.barre.from) + 12}" height="12" rx="6"/>`);
  }
  v.frets.forEach((f, i) => {
    const x = sx(i);
    if (f < 0) {
      p.push(`<text class="mute" x="${x}" y="${top - 8}" text-anchor="middle">×</text>`);
    } else if (f === 0) {
      p.push(`<circle class="open" data-tone="${toneFor(i, 0)}" cx="${x}" cy="${top - 12}" r="4"/>`);
    } else {
      const y = fy(f);
      const label = labelFor(i, f);
      p.push(`<circle class="dot" data-tone="${toneFor(i, f)}" cx="${x}" cy="${y}" r="7.5"/>`);
      if (label) p.push(`<text class="dot-label" x="${x}" y="${y + 3.2}" text-anchor="middle">${label}</text>`);
    }
  });
  const H = top + FRETS_SHOWN * fretH + 8;
  const desc = v.frets.map((f) => (f < 0 ? 'x' : f)).join(' ');
  return `<svg class="fret-diagram" viewBox="0 0 ${W} ${H}" role="img" aria-label="Frets ${desc}">${p.join('')}</svg>`;
}
