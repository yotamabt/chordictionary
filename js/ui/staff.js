// Grand-staff SVG for a chord (whole notes, ledger lines, accidentals, seconds).
import { diatonicIndex, accidentalSymbol } from '../theory/notes.js';

const STEP = 4; // half a staff space
const TREBLE_BOTTOM = { d: 30, y: 72 }; // E4 line
const BASS_TOP = { d: 26, y: 120 }; // A3 line
const NOTE_X = 128;

const yTreble = (d) => TREBLE_BOTTOM.y - (d - TREBLE_BOTTOM.d) * STEP;
const yBass = (d) => BASS_TOP.y + (BASS_TOP.d - d) * STEP;

export function renderStaff(notes) {
  const parts = [];
  const line = (x1, x2, y, cls = 'staff-line') =>
    parts.push(`<line class="${cls}" x1="${x1}" x2="${x2}" y1="${y}" y2="${y}"/>`);

  for (let i = 0; i < 5; i++) {
    line(14, 236, yTreble(30 + i * 2));
    line(14, 236, yBass(18 + i * 2));
  }
  parts.push(`<line class="staff-line" x1="14" x2="14" y1="${yTreble(38)}" y2="${yBass(18)}"/>`);
  parts.push(`<line class="staff-line" x1="236" x2="236" y1="${yTreble(38)}" y2="${yBass(18)}"/>`);
  parts.push(`<text class="clef" x="20" y="${yTreble(30) + 6}" font-size="44">𝄞</text>`);
  parts.push(`<text class="clef" x="20" y="${yBass(26) + 13}" font-size="40">𝄢</text>`);

  const staves = { treble: [], bass: [] };
  for (const n of notes) {
    if (!n.note) continue;
    const d = diatonicIndex(n.note, n.midi);
    const staff = n.midi >= 60 ? 'treble' : 'bass';
    staves[staff].push({ ...n, d, staff, y: staff === 'treble' ? yTreble(d) : yBass(d) });
  }

  const placed = [];
  for (const [staff, list] of Object.entries(staves)) {
    list.sort((a, b) => a.d - b.d);
    let prev = null;
    for (const n of list) {
      if (prev && n.d === prev.d) continue; // unison on same staff (e.g. B#/C) — skip duplicate head
      n.shift = prev && n.d - prev.d === 1 && !prev.shift ? 13 : 0;
      prev = n;
      placed.push(n);
    }
    // ledger lines
    const ledgers = new Set();
    for (const n of list) {
      if (staff === 'treble') {
        for (let d = 28; d >= n.d; d -= 2) ledgers.add(`${d}|${n.shift}`);
        for (let d = 40; d <= n.d; d += 2) ledgers.add(`${d}|${n.shift}`);
      } else {
        for (let d = 28; d <= n.d; d += 2) ledgers.add(`${d}|${n.shift}`);
        for (let d = 16; d >= n.d; d -= 2) ledgers.add(`${d}|${n.shift}`);
      }
    }
    for (const key of ledgers) {
      const [d, shift] = key.split('|').map(Number);
      const y = staff === 'treble' ? yTreble(d) : yBass(d);
      line(NOTE_X - 9 + shift, NOTE_X + 9 + shift, y, 'ledger');
    }
  }

  // accidentals: stack into columns from the top down, avoiding vertical collisions
  const withAcc = placed.filter((n) => n.note.acc !== 0).sort((a, b) => a.y - b.y);
  const columns = [];
  for (const n of withAcc) {
    let c = 0;
    while (columns[c] && columns[c].some((y) => Math.abs(y - n.y) < 22)) c++;
    (columns[c] ||= []).push(n.y);
    const x = NOTE_X - 16 - c * 11;
    parts.push(`<text class="accidental" x="${x}" y="${n.y + 5}" text-anchor="middle">${accidentalSymbol(n.note.acc)}</text>`);
  }

  for (const n of placed) {
    parts.push(
      `<ellipse class="notehead" data-tone="${n.tone || ''}" cx="${NOTE_X + n.shift}" cy="${n.y}" rx="6.4" ry="4.3" transform="rotate(-22 ${NOTE_X + n.shift} ${n.y})"/>`,
    );
  }

  return `<svg class="staff" viewBox="0 0 250 ${yBass(10)}" role="img" aria-label="Chord on a grand staff">${parts.join('')}</svg>`;
}
