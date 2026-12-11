// Fretted-instrument voicing search: finds playable shapes for any chord.
import { mod12, pcOf } from './notes.js';
import { chordTones, parseDegree } from './chords.js';

// strings listed low (left in diagrams) to high; `drone` strings can only ring open or be muted
export const TUNINGS = {
  guitar: { group: 'Guitar', name: 'Guitar · E A D G B E', strings: [40, 45, 50, 55, 59, 64], frets: 15, bassMatters: true },
  dropD: { group: 'Guitar', name: 'Guitar · drop D', strings: [38, 45, 50, 55, 59, 64], frets: 15, bassMatters: true },
  openD: { group: 'Guitar', name: 'Guitar · open D', strings: [38, 45, 50, 54, 57, 62], frets: 15, bassMatters: true },
  dadgad: { group: 'Guitar', name: 'Guitar · DADGAD', strings: [38, 45, 50, 55, 57, 62], frets: 15, bassMatters: true },
  seven: { group: 'Guitar', name: '7-string · B E A D G B E', strings: [35, 40, 45, 50, 55, 59, 64], frets: 15, bassMatters: true },
  ukulele: { group: 'Ukulele', name: 'Ukulele · G C E A', strings: [67, 60, 64, 69], frets: 12, bassMatters: false },
  ukuleleLowG: { group: 'Ukulele', name: 'Ukulele · low G', strings: [55, 60, 64, 69], frets: 12, bassMatters: false },
  baritone: { group: 'Ukulele', name: 'Baritone uke · D G B E', strings: [50, 55, 59, 64], frets: 12, bassMatters: false },
  mandolin: { group: 'Mandolin family', name: 'Mandolin · G D A E', strings: [55, 62, 69, 76], frets: 12, bassMatters: false },
  bouzouki: { group: 'Mandolin family', name: 'Irish bouzouki · G D A D', strings: [43, 50, 57, 62], frets: 12, bassMatters: false },
  banjo: { group: 'Banjo', name: 'Banjo (5-string) · g D G B D', strings: [67, 50, 55, 59, 62], frets: 12, bassMatters: false, drone: [0] },
};

const WINDOW = 4; // frets a hand can cover

/**
 * Returns up to `max` voicings: { frets: number[] (-1 = muted), midis, baseFret, barre }.
 */
export function fretVoicings(chord, tuningId = 'guitar', max = 6) {
  const tuning = TUNINGS[tuningId];
  const nStr = tuning.strings.length;
  const tones = chordTones(chord);
  const chordPcs = new Set(tones.map((t) => t.pc));
  const bassPc = chord.bass ? pcOf(chord.bass) : pcOf(chord.root);
  chordPcs.add(bassPc);

  // which tones may be left out
  const optional = new Set();
  const ext = chord.s.seventh ? chord.s.ext : 0;
  for (const t of tones) {
    const num = parseDegree(t.deg).num;
    if (t.deg === '5' && tones.length >= 4) optional.add(t.pc);
    if (ext === 13 && (num === 9 || num === 11) && parseDegree(t.deg).alt === 0) optional.add(t.pc);
    if (ext === 11 && t.deg === '9') optional.add(t.pc);
  }
  let required = [...chordPcs].filter((pc) => !optional.has(pc));
  if (required.length > nStr) {
    // small instruments: drop the root (the bass player has it) and keep the colour
    required = required.filter((pc) => pc !== pcOf(chord.root) || pc === bassPc);
    required = required.slice(0, nStr);
  }

  const found = new Map();
  for (let pos = 0; pos <= tuning.frets - WINDOW + 1; pos++) {
    const options = tuning.strings.map((open, si) => {
      const opts = [-1];
      if (tuning.drone?.includes(si)) {
        if (chordPcs.has(mod12(open))) opts.push(0);
        return opts;
      }
      for (let f = 0; f <= tuning.frets; f++) {
        if (f !== 0 && (f < pos || f >= pos + WINDOW)) continue;
        if (chordPcs.has(mod12(open + f))) opts.push(f);
      }
      return opts;
    });
    const frets = new Array(nStr);
    const walk = (i) => {
      if (i === nStr) {
        const v = evaluate(frets, tuning, required, optional, bassPc, chordPcs);
        if (v) {
          const key = v.frets.join(',');
          if (!found.has(key) || found.get(key).score > v.score) found.set(key, v);
        }
        return;
      }
      for (const f of options[i]) { frets[i] = f; walk(i + 1); }
    };
    walk(0);
  }

  const sorted = [...found.values()].sort((a, b) => a.score - b.score);
  // keep variety: at most two shapes per neighbourhood of the neck
  const picked = [];
  for (const v of sorted) {
    const near = picked.filter((p) => Math.abs(p.minFret - v.minFret) <= 2).length;
    if (near >= 2) continue;
    picked.push(v);
    if (picked.length >= max) break;
  }
  return picked;
}

function evaluate(frets0, tuning, required, optional, bassPc, chordPcs) {
  const frets = [...frets0];
  const n = frets.length;
  const sounding = frets.map((f, i) => (f >= 0 ? { i, f, midi: tuning.strings[i] + f } : null)).filter(Boolean);
  const minStrings = n <= 4 ? Math.min(n, 3) : Math.min(4, Math.max(3, required.length));
  if (sounding.length < minStrings) return null;

  const pcs = new Set(sounding.map((s) => mod12(s.midi)));
  if (!required.every((pc) => pcs.has(pc))) return null;

  const lowest = sounding.reduce((a, b) => (b.midi < a.midi ? b : a));
  if (tuning.bassMatters && mod12(lowest.midi) !== bassPc) return null;

  // muted strings: low strings may be muted freely; muting between sounding strings is awkward
  const first = sounding[0].i;
  const last = sounding[sounding.length - 1].i;
  let interiorMutes = 0;
  for (let i = first; i <= last; i++) if (frets[i] < 0) interiorMutes++;
  if (interiorMutes > 1) return null;
  const topMutes = n - 1 - last;

  const fretted = sounding.filter((s) => s.f > 0);
  const minFret = fretted.length ? Math.min(...fretted.map((s) => s.f)) : 0;
  const maxFret = fretted.length ? Math.max(...fretted.map((s) => s.f)) : 0;
  if (maxFret - minFret >= WINDOW) return null;

  // fingers, allowing an index-finger barre at the lowest fret
  const atMin = fretted.filter((s) => s.f === minFret);
  let barre = null;
  let fingers = fretted.length;
  if (atMin.length >= 2) {
    const from = atMin[0].i;
    const to = atMin[atMin.length - 1].i;
    const blocked = sounding.some((s) => s.i > from && s.i < to && s.f === 0) ||
      fretted.some((s) => s.i > from && s.i < to && s.f < minFret);
    if (!blocked) {
      barre = { fret: minFret, from, to };
      fingers = fretted.length - atMin.length + 1;
    }
  }
  if (fingers > 4) return null;

  const missingOptional = [...optional].filter((pc) => !pcs.has(pc) && chordPcs.has(pc)).length;
  const opens = sounding.filter((s) => s.f === 0).length;
  let score = 0;
  score += minFret * 0.35;
  score += (maxFret - minFret) * 0.6;
  score += (n - sounding.length) * 0.7;
  score += interiorMutes * 2.5 + topMutes * 1.2;
  score += fingers * 0.25;
  score += missingOptional * 0.8;
  if (barre) score += 0.6;
  if (minFret <= 3) score -= opens * 0.3;
  if (opens && minFret > 4) score += opens * 0.6; // open strings far from the hand sound odd
  const pcsCount = sounding.length;
  score -= pcsCount * 0.25;

  return {
    frets, midis: sounding.map((s) => s.midi), minFret, maxFret, barre, score,
    baseFret: maxFret <= 4 ? 1 : minFret,
  };
}
