// Chord grammar: parse chord symbols into a structure, format structures back into
// canonical symbols, derive formulas (scale degrees) and human-readable names.
import {
  parseNote, pcOf, mod12, spellInterval, noteName, ROOT_SPELLINGS, spellingsOfPc,
} from './notes.js';

/* ------------------------------------------------------------------ degrees */

export const DEGREE_BASE = { 1: 0, 2: 2, 3: 4, 4: 5, 5: 7, 6: 9, 7: 11, 9: 14, 11: 17, 13: 21 };
const ALT_VALUE = { bb: -2, b: -1, '': 0, '#': 1, '##': 2 };

export function parseDegree(d) {
  const m = /^(bb|b|##|#)?(\d+)$/.exec(d);
  if (!m) throw new Error(`Bad degree ${d}`);
  const num = Number(m[2]);
  const alt = ALT_VALUE[m[1] || ''];
  return { num, alt, semis: DEGREE_BASE[num] + alt, step: ((num - 1) % 7) + 1 };
}

const DEGREE_NAMES = {
  1: 'Root', b2: 'Minor 2nd', 2: 'Major 2nd', b3: 'Minor 3rd', 3: 'Major 3rd', 4: 'Perfect 4th',
  '#4': 'Augmented 4th', b5: 'Diminished 5th', 5: 'Perfect 5th', '#5': 'Augmented 5th',
  b6: 'Minor 6th', 6: 'Major 6th', bb7: 'Diminished 7th', b7: 'Minor 7th', 7: 'Major 7th',
  b9: 'Minor 9th', 9: 'Major 9th', '#9': 'Augmented 9th', 11: 'Perfect 11th',
  '#11': 'Augmented 11th', b13: 'Minor 13th', 13: 'Major 13th',
};
export const degreeName = (d) => DEGREE_NAMES[d] || d;

/* --------------------------------------------------------------- structure */

/**
 * q:       triad base — maj | min | dim | aug | sus2 | sus4 | sus24 | power
 * sixth:   6 chord
 * seventh: null | 'min' (b7) | 'maj' (7) | 'dim' (bb7)
 * ext:     0 | 7 | 9 | 11 | 13 (highest stacked extension when there is a seventh)
 * alts:    alterations  b5 #5 b9 #9 #11 b13 (replace the natural degree)
 * adds:    added tones   9 11 #11 13 b9 #9 b13
 * omits:   omitted degree numbers '3' | '5' | '9' | '11' | '1'
 */
export function makeStructure(o = {}) {
  return { q: 'maj', sixth: false, seventh: null, ext: 0, alts: [], adds: [], omits: [], ...o };
}

export function cloneStructure(s) {
  return { ...s, alts: [...s.alts], adds: [...s.adds], omits: [...s.omits] };
}

const ALT_ORDER = ['b5', '#5', 'b9', '#9', '#11', 'b13'];
const ADD_ORDER = ['b9', '9', '#9', '11', '#11', 'b13', '13'];
const sortBy = (arr, order) => [...new Set(arr)].sort((a, b) => order.indexOf(a) - order.indexOf(b));

/** Scale degrees of a structure, ordered by pitch, duplicates (by pitch class) removed. */
export function degreesOf(s) {
  const list = ['1'];
  const base = {
    maj: ['3', '5'], min: ['b3', '5'], dim: ['b3', 'b5'], aug: ['3', '#5'],
    sus2: ['2', '5'], sus4: ['4', '5'], sus24: ['2', '4', '5'], power: ['5'],
  }[s.q];
  list.push(...base);
  if (s.sixth) list.push('6');
  if (s.seventh) list.push({ maj: '7', min: 'b7', dim: 'bb7' }[s.seventh]);
  const ext = s.seventh ? s.ext || 7 : 0;
  if (ext >= 9) list.push('9');
  if (ext === 11 || (ext === 13 && (s.q === 'min' || s.q === 'dim'))) list.push('11');
  if (ext === 13) list.push('13');

  let degs = list;
  for (const a of s.alts) {
    const { num } = parseDegree(a);
    // b5 and #5 can coexist (e.g. 7(b5,#5)); otherwise the alteration replaces the natural degree
    degs = degs.filter((d) => !(parseDegree(d).num === num && parseDegree(d).alt === 0));
    degs.push(a);
  }
  degs.push(...s.adds);
  for (const o of s.omits) degs = degs.filter((d) => String(parseDegree(d).num) !== o);

  const seen = new Set();
  const out = [];
  for (const d of degs.sort((a, b) => parseDegree(a).semis - parseDegree(b).semis)) {
    const pc = mod12(parseDegree(d).semis);
    if (seen.has(pc)) continue;
    seen.add(pc);
    out.push(d);
  }
  return out;
}

export function maskOfDegrees(degs) {
  let m = 0;
  for (const d of degs) m |= 1 << mod12(parseDegree(d).semis);
  return m;
}

/* ------------------------------------------------------------------ format */

/** Canonical ASCII quality string, e.g. "m7b5", "7(b9,#11)", "maj9", "6/9". */
const ALT_SET = ['b9', '#9', '#11', 'b13'];
const isAlt = (s) => s.q === 'maj' && s.seventh === 'min' && s.ext === 7 && !s.adds.length && !s.sixth
  && s.alts.length === 4 && ALT_SET.every((a) => s.alts.includes(a))
  && s.omits.length === 1 && s.omits[0] === '5';

export function formatQuality(s) {
  if (isAlt(s)) return '7alt';
  let alts = sortBy(s.alts, ALT_ORDER);
  let adds = sortBy(s.adds, ADD_ORDER);
  const n = s.ext || 7;
  let core;
  if (s.q === 'power') core = '5';
  else if (s.q === 'dim') {
    if (s.seventh === 'dim') core = 'dim' + n;
    else if (s.seventh === 'maj') core = `dim(maj${n})`;
    else if (s.seventh === 'min') { core = `m${n}b5`; }
    else core = 'dim';
  } else if (s.q === 'aug' && !s.seventh) core = 'aug';
  else {
    const m = s.q === 'min' ? 'm' : '';
    if (s.sixth) {
      const has9 = adds.includes('9');
      if (has9) adds = adds.filter((a) => a !== '9');
      core = m + (has9 ? '6/9' : '6');
    } else if (s.seventh === 'maj') core = m ? `m(maj${n})` : `maj${n}`;
    else if (s.seventh === 'min') core = m + n;
    else core = m;
    if (s.q === 'aug' && s.seventh) alts = sortBy(['#5', ...alts], ALT_ORDER);
    if (m && s.seventh === 'min' && alts.includes('b5')) {
      core += 'b5';
      alts = alts.filter((a) => a !== 'b5');
    }
    if (s.q === 'sus2') core += 'sus2';
    else if (s.q === 'sus4') core += 'sus4';
    else if (s.q === 'sus24') core += 'sus2sus4';
  }
  if (alts.length) {
    if (alts.length === 1 && /\d$/.test(core) && !/[b#]\d+$/.test(core) && core !== '5') core += alts[0];
    else if (core === '' && alts.length === 1) core = `(${alts[0]})`;
    else core += `(${alts.join(',')})`;
  }
  for (const a of adds) {
    if (!s.seventh && !s.sixth && (core === '' || core === 'm')) core += 'add' + a;
    else if (!s.seventh && !s.sixth) core += `(add${a})`;
    else core += `(${a})`;
  }
  for (const o of s.omits) core += `(no${o})`;
  return core.replace(/\)\(/g, ',').replace(/,add/g, ',add');
}

/**
 * Apply notation preferences and unicode accidentals to an ASCII quality.
 * style: { maj: 'maj' | 'Δ' | 'M', min: 'm' | '-' }
 */
export function styleQuality(q, style = {}, unicode = true) {
  let out = q;
  if (style.maj === 'Δ') out = out.replace(/maj7/g, 'Δ7').replace(/maj/g, 'Δ');
  else if (style.maj === 'M') out = out.replace(/maj/g, 'M');
  if (style.min === '-') out = out.replace(/^m(?!aj)/, '−');
  if (unicode) out = out.replace(/b(?=\d)/g, '♭').replace(/#/g, '♯');
  return out;
}

export function chordSymbol(chord, opts = {}) {
  const { unicode = false, style = {} } = opts;
  const q = styleQuality(formatQuality(chord.s), style, unicode);
  let out = noteName(chord.root, unicode) + q;
  if (chord.bass && pcOf(chord.bass) !== pcOf(chord.root)) out += '/' + noteName(chord.bass, unicode);
  return out;
}

/* ---------------------------------------------------------------- describe */

const ORD = { 7: 'seventh', 9: 'ninth', 11: 'eleventh', 13: 'thirteenth' };
const ALT_WORDS = {
  b5: 'flat five', '#5': 'sharp five', b9: 'flat nine', '#9': 'sharp nine',
  '#11': 'sharp eleven', b13: 'flat thirteen',
};
const ADD_WORDS = {
  9: 'added ninth', 11: 'added eleventh', '#11': 'added sharp eleven', 13: 'added thirteenth',
  b9: 'added flat nine', '#9': 'added sharp nine', b13: 'added flat thirteen',
};

export function describeQuality(s) {
  if (isAlt(s)) return 'altered dominant seventh (♭9, ♯9, ♯11, ♭13)';
  const parts = [];
  let alts = sortBy(s.alts, ALT_ORDER);
  const n = s.ext || 7;
  let adds = [...s.adds];
  if (s.q === 'power') parts.push('power chord');
  else if (s.q === 'dim') {
    if (s.seventh === 'dim') parts.push('diminished ' + ORD[n]);
    else if (s.seventh === 'maj') parts.push('diminished major ' + ORD[n]);
    else if (s.seventh === 'min') parts.push('half-diminished ' + ORD[n]);
    else parts.push('diminished');
  } else if (s.q === 'aug' && !s.seventh) parts.push('augmented');
  else {
    const minor = s.q === 'min';
    if (s.sixth) {
      const has9 = adds.includes('9');
      if (has9) adds = adds.filter((a) => a !== '9');
      parts.push((minor ? 'minor ' : '') + (has9 ? 'six-nine' : 'sixth'));
      if (!minor && !has9) parts[0] = 'major sixth';
    } else if (s.seventh === 'maj') parts.push((minor ? 'minor-major ' : 'major ') + ORD[n]);
    else if (s.seventh === 'min') {
      if (minor && alts.includes('b5')) {
        parts.push('half-diminished ' + ORD[n]);
        alts = alts.filter((a) => a !== 'b5');
      } else if (s.q === 'aug') parts.push('augmented ' + ORD[n]);
      else parts.push((minor ? 'minor ' : 'dominant ') + ORD[n]);
    } else if (minor) parts.push('minor');
    else if (s.q === 'maj' || s.q === 'aug') parts.push(s.q === 'aug' ? 'augmented' : 'major');
    if (s.q === 'sus2') parts.push('suspended second');
    if (s.q === 'sus4') parts.push('suspended fourth');
    if (s.q === 'sus24') parts.push('suspended second and fourth');
  }
  for (const a of alts) parts.push(ALT_WORDS[a]);
  for (const a of sortBy(adds, ADD_ORDER)) parts.push(ADD_WORDS[a]);
  for (const o of s.omits) parts.push(`no ${{ 1: 'root', 3: 'third', 5: 'fifth', 9: 'ninth', 11: 'eleventh' }[o]}`);
  return parts.join(', ');
}

export function describeChord(chord) {
  let out = `${noteName(chord.root, true)} ${describeQuality(chord.s)}`;
  if (chord.bass && pcOf(chord.bass) !== pcOf(chord.root)) out += ` over ${noteName(chord.bass, true)}`;
  return out;
}

/* ------------------------------------------------------------------- parse */

const WORDS = [
  [/half[\s-]*diminished/gi, 'ø'],
  [/\bdominant\b/gi, ''],
  [/\bmajor\b/gi, 'maj'],
  [/\bminor\b/gi, 'min'],
  [/\bdiminished\b/gi, 'dim'],
  [/\baugmented\b/gi, 'aug'],
  [/\bsuspended\b/gi, 'sus'],
  [/\bsharp\b/gi, '#'],
  [/\bflat\b/gi, 'b'],
  [/\b(?:seventh|seven)\b/gi, '7'],
  [/\b(?:sixth|six)\b/gi, '6'],
  [/\b(?:ninth|nine)\b/gi, '9'],
  [/\b(?:eleventh|eleven)\b/gi, '11'],
  [/\b(?:thirteenth|thirteen)\b/gi, '13'],
  [/\b(?:fifth|five)\b/gi, '5'],
  [/\b(?:fourth|four)\b/gi, '4'],
  [/\b(?:second|two)\b/gi, '2'],
  [/\b(?:added)\b/gi, 'add'],
  [/\b(?:with|chord)\b/gi, ''],
  [/\b(?:over|on)\b/gi, '/'],
];

export function normalizeInput(input) {
  let s = String(input).trim();
  s = s.replace(/♯/g, '#').replace(/♭/g, 'b').replace(/𝄪/g, '##').replace(/𝄫/g, 'bb')
    .replace(/[−–—]/g, '-');
  for (const [re, rep] of WORDS) s = s.replace(re, rep);
  s = s.replace(/\s+/g, '');
  s = s.replace(/[Δ∆△^](?!\d)/g, 'maj7').replace(/[Δ∆△^]/g, 'maj');
  s = s.replace(/ø(\d+)?/g, (_, d) => `m${d || '7'}b5`);
  s = s.replace(/°/g, 'dim');
  return s;
}

const NOTE_RE = /^([A-Ga-g])(##|#|bb|b)?/;

/** Parse a chord symbol. Returns { root, s, bass } or null. */
export function parseChord(input) {
  const str = normalizeInput(input);
  const rm = NOTE_RE.exec(str);
  if (!rm) return null;
  const root = parseNote(rm[0]);
  let rest = str.slice(rm[0].length);
  let bass = null;
  const bm = /\/([A-Ga-g](?:##|#|bb|b)?)$/.exec(rest);
  if (bm) {
    bass = parseNote(bm[1]);
    rest = rest.slice(0, bm.index);
  }
  const s = parseQuality(rest);
  if (!s) return null;
  return { root, s, bass: bass && pcOf(bass) !== pcOf(root) ? bass : null };
}

export function parseQuality(q) {
  const s = makeStructure();
  let i = 0;
  let first = true;
  let sawNumber = false;
  let explicitQuality = false;

  const setExt = (num) => {
    if (s.q === 'dim' && !s.seventh) s.seventh = 'dim';
    if (!s.seventh) s.seventh = 'min';
    s.ext = Math.max(s.ext, num);
  };
  const altFor = (sign, num) => {
    const flat = sign === 'b' || sign === '-';
    const map = flat
      ? { 5: 'b5', 9: 'b9', 13: 'b13', 6: 'b13', 2: 'b9' }
      : { 5: '#5', 9: '#9', 11: '#11', 4: '#11' };
    return map[num] || null;
  };

  while (i < q.length) {
    const r = q.slice(i);
    let m;
    if ((m = /^[(),\s/]+/.exec(r)) && !/^\/(?=9)/.test(r)) { i += m[0].length; continue; }

    if ((m = /^(?:6\/9|69)/.exec(r)) && !sawNumber) {
      s.sixth = true; s.adds.push('9'); sawNumber = true;
    } else if ((m = /^(?:maj|Maj|MAJ|ma(?=\d)|Ma(?=\d)|M(?!a)|j(?=\d))(\d+)?/.exec(r))) {
      const num = m[1] ? Number(m[1]) : 0;
      if (num === 6) s.sixth = true;
      else if (num >= 7) { s.seventh = 'maj'; s.ext = num; }
      else if (num === 0 && (s.q === 'min' || s.q === 'dim' || sawNumber)) { s.seventh = 'maj'; s.ext = Math.max(7, s.ext); }
      else if (num !== 0) return null;
      if (num) sawNumber = true;
      explicitQuality = true;
    } else if (first && (m = /^(?:min|mi|m|-)/.exec(r))) {
      s.q = 'min'; explicitQuality = true;
    } else if ((first || !explicitQuality) && (m = /^(?:dim|o(?=\d|$|\())/.exec(r))) {
      s.q = 'dim'; explicitQuality = true;
    } else if (first && (m = /^(?:aug|\+)/.exec(r))) {
      s.q = 'aug'; explicitQuality = true;
    } else if ((m = /^aug/.exec(r))) {
      s.alts.push('#5');
    } else if ((m = /^sus(2|4)?/.exec(r))) {
      const k = m[1] || '4';
      if ((s.q === 'sus2' && k === '4') || (s.q === 'sus4' && k === '2')) s.q = 'sus24';
      else s.q = 'sus' + k;
    } else if ((m = /^alt/.exec(r))) {
      setExt(7);
      s.alts.push('b9', '#9', '#11', 'b13');
      s.omits.push('5');
    } else if ((m = /^add(b|#)?(\d+)/.exec(r))) {
      const num = Number(m[2]);
      if (m[1]) {
        const a = altFor(m[1], num);
        if (!a) return null;
        s.adds.push(a);
      } else if (num === 6) s.sixth = true;
      else {
        const a = { 2: '9', 9: '9', 4: '11', 11: '11', 13: '13' }[num];
        if (!a) return null;
        s.adds.push(a);
      }
    } else if ((m = /^(?:no|omit)(\d+)/.exec(r))) {
      if (!['1', '3', '5', '9', '11'].includes(m[1])) return null;
      s.omits.push(m[1]);
    } else if ((m = /^(b|#|-|\+)(\d+)/.exec(r))) {
      const a = altFor(m[1], Number(m[2]));
      if (!a) return null;
      s.alts.push(a);
    } else if ((m = /^\d+/.exec(r))) {
      const num = Number(m[0]);
      if (!sawNumber) {
        if (num === 5 && !explicitQuality && s.q === 'maj') s.q = 'power';
        else if (num === 6) s.sixth = true;
        else if ([7, 9, 11, 13].includes(num)) setExt(num);
        else if (num === 2 && (s.q === 'maj' || s.q === 'min')) s.adds.push('9');
        else if (num === 4 && s.q === 'sus2') s.q = 'sus24';
        else if (num === 4 && s.q === 'maj') s.q = 'sus4';
        else return null;
        sawNumber = true;
      } else {
        const a = { 9: '9', 11: '11', 13: '13', 6: '13' }[num];
        if (!a) return null;
        s.adds.push(a);
      }
    } else {
      return null;
    }
    i += m[0].length;
    first = false;
  }
  return normalizeStructure(s);
}

export function normalizeStructure(s0) {
  const s = cloneStructure(s0);
  if (s.q === 'aug' && s.seventh) {
    s.q = 'maj';
    s.alts.push('#5');
  }
  if (s.q === 'power' && (s.seventh || s.sixth || s.alts.length || s.adds.length)) s.q = 'maj';
  if (s.seventh) {
    s.ext = s.ext || 7;
    const absorb = (from, to, deg) => {
      if (s.ext === from && s.adds.includes(deg)) {
        s.ext = to;
        s.adds = s.adds.filter((a) => a !== deg);
      }
    };
    absorb(7, 9, '9');
    absorb(9, 11, '11');
    if (s.q !== 'min') absorb(9, 13, '13');
  } else s.ext = 0;
  if (s.q === 'dim' && s.seventh === 'min') {
    s.q = 'min';
    s.alts.push('b5');
  }
  // with a 6th/7th present, altered tones are written as alterations: C6(#11), C7(b13)
  if (s.seventh || s.sixth) {
    const altered = s.adds.filter((a) => /^[b#]/.test(a));
    s.alts.push(...altered);
    s.adds = s.adds.filter((a) => !altered.includes(a));
  }
  // an alteration of an absent degree that duplicates an add is redundant
  s.alts = sortBy(s.alts, ALT_ORDER);
  s.adds = sortBy(s.adds.filter((a) => !s.alts.includes(a)), ADD_ORDER);
  s.omits = [...new Set(s.omits)];
  return s;
}

/* ------------------------------------------------------------- chord tones */

/** [{ deg, semis, pc, note }] for a chord, root first, ordered by pitch. */
export function chordTones(chord) {
  return degreesOf(chord.s).map((deg) => {
    const p = parseDegree(deg);
    return {
      deg, semis: p.semis,
      pc: mod12(pcOf(chord.root) + p.semis),
      note: spellInterval(chord.root, p.step, p.semis),
    };
  });
}

/** Spell an arbitrary pitch class in the context of a chord root. */
export function spellRelative(root, pc) {
  const interval = mod12(pc - pcOf(root));
  const options = {
    0: [1], 1: [2], 2: [2], 3: [3], 4: [3], 5: [4], 6: [5, 4], 7: [5], 8: [6, 5], 9: [6], 10: [7], 11: [7],
  }[interval];
  let best = null;
  for (const step of options) {
    const n = spellInterval(root, step, interval);
    if (n && (!best || Math.abs(n.acc) < Math.abs(best.acc))) best = n;
  }
  return best;
}

/** Spell any pitch class for a chord (chord tones by degree, others relative to root). */
export function spellInChord(chord, pc) {
  if (chord.bass && pcOf(chord.bass) === mod12(pc)) return chord.bass;
  const t = chordTones(chord).find((x) => x.pc === mod12(pc));
  return t ? t.note : spellRelative(chord.root, pc);
}

function spellingScore(notes) {
  let score = 0;
  for (const n of notes) {
    if (!n) { score += 10; continue; }
    score += Math.abs(n.acc) + (Math.abs(n.acc) === 2 ? 3 : 0);
    if ((n.letter === 'E' || n.letter === 'B') && n.acc === 1) score += 1;
    if ((n.letter === 'F' || n.letter === 'C') && n.acc === -1) score += 1;
  }
  return score;
}

/** Pick the most readable spelling of a root pitch class for this structure. */
export function bestRootSpelling(pc, s, bassPc = null) {
  let best = null;
  for (const root of ROOT_SPELLINGS[mod12(pc)]) {
    const chord = { root, s, bass: null };
    const notes = chordTones(chord).map((t) => t.note);
    if (bassPc !== null && !chordTones(chord).some((t) => t.pc === bassPc)) notes.push(spellRelative(root, bassPc));
    const score = spellingScore(notes);
    if (!best || score < best.score) best = { root, score };
  }
  return best.root;
}

/** Re-spell a chord on the other enharmonic root (C# ↔ Db, E ↔ Fb …). */
export function enharmonicChord(chord) {
  const options = spellingsOfPc(pcOf(chord.root)).filter((n) => n.letter !== chord.root.letter);
  if (!options.length) return chord;
  const root = options[0];
  const res = { ...chord, root };
  if (chord.bass) res.bass = spellRelative(root, pcOf(chord.bass));
  return res;
}

/** Transpose a chord, choosing a readable spelling for the new root. */
export function transposeChord(chord, semis) {
  const pc = mod12(pcOf(chord.root) + semis);
  const bassPc = chord.bass ? mod12(pcOf(chord.bass) + semis) : null;
  const root = bestRootSpelling(pc, chord.s, bassPc);
  const res = { ...chord, root };
  if (bassPc !== null) {
    const t = chordTones({ root, s: chord.s }).find((x) => x.pc === bassPc);
    res.bass = t ? t.note : spellRelative(root, bassPc);
  }
  return res;
}

/* ----------------------------------------------------------------- catalog */

const BASE_COST = { maj: 0, min: 0.5, power: 1.5, dim: 1.5, aug: 1.5, sus4: 1.5, sus2: 2, sus24: 4 };

export function structureCost(s) {
  let c = BASE_COST[s.q];
  const dominant = (s.q === 'maj' || s.q === 'sus4' || s.q === 'sus2') && s.seventh === 'min';
  const halfDim = s.q === 'min' && s.seventh === 'min' && s.alts.includes('b5');
  if (s.sixth) c += 1.5 + (s.adds.includes('9') ? 1 : 0);
  if (s.seventh === 'dim') c += 0.5;
  else if (s.seventh === 'min') c += s.q === 'sus4' ? 0.5 : 1;
  else if (s.seventh === 'maj') c += s.q === 'maj' ? 1.5 : s.q === 'min' ? 2.5 : 3.5;
  if (s.q === 'sus2' && s.seventh) c += 1;
  const ext = s.seventh ? s.ext : 0;
  if (ext === 9) c += 1;
  if (ext === 11) c += s.q === 'min' ? 2.5 : 3;
  if (ext === 13) c += dominant ? 2 : 2.5;
  for (const a of s.alts) {
    if (halfDim && a === 'b5') { c += 0.5; continue; }
    c += 2;
    if (!dominant) c += 1;
    if (s.q.startsWith('sus')) c += 1;
    if (!s.seventh && !s.sixth) c += 1.5;
    if (a === 'b5' && ext >= 9 && !halfDim) c += 2; // with extensions, write #11 instead
  }
  for (const a of s.adds) {
    if (s.sixth && a === '9') continue;
    c += s.seventh ? 2.5 : a === '9' ? 2 : a === '11' ? 2.5 : 3;
  }
  c += s.omits.length * 1.5;
  return c;
}

function* generateStructures() {
  const S = (o) => normalizeStructure(makeStructure(o));
  // triads
  for (const q of ['maj', 'min', 'dim', 'aug', 'sus2', 'sus4', 'sus24', 'power']) yield S({ q });
  yield S({ q: 'maj', alts: ['b5'] });
  yield S({ q: 'min', alts: ['#5'] });
  yield S({ q: 'sus4', alts: ['#5'] });
  yield S({ q: 'sus2', alts: ['b5'] });
  // triads with adds
  for (const q of ['maj', 'min', 'sus4', 'sus2', 'dim', 'aug']) {
    for (const add of ['9', '11', '#11', 'b9', '#9', 'b13']) {
      if ((q === 'sus2' && add === '9') || (q === 'sus4' && add === '11')) continue;
      yield S({ q, adds: [add] });
    }
    yield S({ q, adds: ['9', '11'] });
    yield S({ q, adds: ['9', '#11'] });
  }
  // sixths
  for (const q of ['maj', 'min', 'sus4', 'sus2']) {
    for (const nine of [false, true]) {
      for (const extra of [[], ['11'], ['#11']]) {
        if (q !== 'maj' && q !== 'min' && extra.length) continue;
        yield S({ q, sixth: true, adds: [...(nine ? ['9'] : []), ...extra] });
      }
    }
  }
  yield S({ q: 'maj', sixth: true, alts: ['b5'] });
  yield S({ q: 'min', sixth: true, alts: ['b5'] });
  // diminished family
  yield S({ q: 'dim', seventh: 'dim', ext: 7 });
  yield S({ q: 'dim', seventh: 'maj', ext: 7 });
  yield S({ q: 'dim', seventh: 'maj', ext: 9 });
  yield S({ q: 'dim', seventh: 'dim', ext: 7, adds: ['9'] });
  yield S({ q: 'dim', seventh: 'dim', ext: 7, adds: ['11'] });
  // sevenths and up
  for (const q of ['maj', 'min', 'sus4', 'sus2']) {
    for (const seventh of ['min', 'maj']) {
      for (const ext of [7, 9, 11, 13]) {
        if (q === 'sus2' && ext !== 7) continue;
        if (q === 'sus4' && ext === 11) continue;
        const dominant = q !== 'min' && seventh === 'min';
        const fifths = q === 'sus2' ? [[]] : [[], ['b5'], ['#5']];
        const ninths = ext === 9 ? [[]] : dominant || q === 'min' ? [[], ['b9'], ['#9'], ['b9', '#9']] : [[]];
        const elevens = ext === 11 || q.startsWith('sus') ? [[]] : [[], ['#11']];
        const thirteens = ext === 13 || !(dominant || q === 'min') ? [[]] : [[], ['b13']];
        for (const f of fifths) for (const n9 of ninths) for (const e11 of elevens) for (const t13 of thirteens) {
          const alts = [...f, ...n9, ...e11, ...t13];
          if (alts.length > 3) continue;
          if (q === 'min' && alts.some((a) => a === '#9' || a === '#5')) continue;
          if (alts.includes('b5') && alts.includes('#11')) continue;
          if (alts.includes('#5') && alts.includes('b13')) continue;
          yield S({ q, seventh, ext, alts });
        }
        if (ext === 7) {
          yield S({ q, seventh, ext, adds: ['13'] });
          if (q === 'min' || q === 'maj') yield S({ q, seventh, ext, adds: ['11'] });
        }
      }
    }
  }
  yield S({ q: 'maj', seventh: 'min', ext: 7, alts: ['b5', '#5'] });
  yield S({ q: 'maj', seventh: 'min', ext: 9, alts: ['b5', '#5'] });
}

function omissionVariants(s, degs) {
  const out = [];
  const has = (d) => degs.includes(d);
  if (!(s.seventh || s.sixth) || degs.length < 4) return out;
  const sets = [];
  if (has('5')) sets.push(['5']);
  if (s.ext >= 11 && has('9')) sets.push(['9'], ...(has('5') ? [['9', '5']] : []));
  if (s.ext === 13 && has('11')) {
    sets.push(['11'], ['9', '11']);
    if (has('5')) sets.push(['11', '5'], ['9', '11', '5']);
  }
  if (s.ext === 11 && s.q === 'maj') sets.push(['3'], ...(has('5') ? [['3', '5']] : []));
  if (s.ext === 13 && s.q !== 'min' && has('9') && has('5')) sets.push(['9', '5']);
  if (s.ext === 13 && s.q !== 'min' && has('9')) sets.push(['9']);
  for (const omit of sets) {
    const left = degs.filter((d) => !omit.includes(String(parseDegree(d).num)));
    if (left.length < 3) continue;
    const cost = omit.reduce((c, o) => c + (o === '5' ? 1.5 : o === '3' ? 2 : 1), 0);
    out.push({ omit, degs: left, cost });
  }
  return out;
}

let CATALOG = null;

/**
 * Map<mask relative to root, Entry[]> where Entry = { s, symbol, cost, omitted, degs }.
 * Entries per mask are sorted by cost; we keep a few aliases for display.
 */
export function getCatalog() {
  if (CATALOG) return CATALOG;
  const byMask = new Map();
  const seen = new Set();
  const add = (entry) => {
    const list = byMask.get(entry.mask) || [];
    list.push(entry);
    byMask.set(entry.mask, list);
  };
  for (const s of generateStructures()) {
    const symbol = formatQuality(s);
    if (seen.has(symbol)) continue;
    seen.add(symbol);
    const degs = degreesOf(s);
    const cost = structureCost(s);
    add({ s, symbol, cost, omitted: [], degs, mask: maskOfDegrees(degs) });
    for (const v of omissionVariants(s, degs)) {
      add({ s, symbol, cost: cost + v.cost, omitted: v.omit, degs: v.degs, mask: maskOfDegrees(v.degs) });
    }
  }
  for (const list of byMask.values()) list.sort((a, b) => a.cost - b.cost);
  CATALOG = { byMask, symbols: [...seen] };
  return CATALOG;
}

/** All canonical quality entries (no omission variants), sorted by cost — for autocomplete. */
export function qualityList() {
  const { byMask } = getCatalog();
  const out = [];
  for (const list of byMask.values()) for (const e of list) if (!e.omitted.length) out.push(e);
  const uniq = new Map();
  for (const e of out) if (!uniq.has(e.symbol)) uniq.set(e.symbol, e);
  return [...uniq.values()].sort((a, b) => a.cost - b.cost);
}

/** Quality groups for the chord builder. */
export const BUILDER_GROUPS = [
  ['Triads', ['', 'm', 'dim', 'aug', 'sus2', 'sus4', '5', '(b5)']],
  ['6 & add', ['6', 'm6', '6/9', 'm6/9', 'add9', 'madd9', 'add11', 'add#11']],
  ['7ths', ['7', 'maj7', 'm7', 'm7b5', 'dim7', 'm(maj7)', '7sus4', '7#5', 'maj7#5', '7b5']],
  ['Extended', ['9', 'maj9', 'm9', '11', 'm11', '13', 'maj13', 'm13', '9sus4', 'maj7#11', 'm(maj9)', '13sus4']],
  ['Altered', ['7b9', '7#9', '7#11', '7b13', '7(b9,#9)', '7(b9,b13)', '7(#9,b13)', '9#11', '13b9', '13#11', '7alt', 'm7b5(b9)']],
];
