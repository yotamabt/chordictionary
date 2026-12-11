// Image cards (PNG) for sharing on image-first networks like Instagram.
import { layout } from '../model/track.js';
import { meterKey, sameMeter } from '../model/meter.js';

const W = 1080;
const PAD = 64;
const LCD = '#191a16';
const AMBER = '#ffb443';
const AMBER_DIM = '#a3763a';
const DISPLAY = '"Archivo", system-ui, sans-serif';
const MONO = '"Martian Mono", ui-monospace, monospace';

function cssColor(value) {
  const m = /^var\((--[\w-]+)\)$/.exec(String(value).trim());
  if (!m) return value;
  return getComputedStyle(document.documentElement).getPropertyValue(m[1]).trim() || '#7c786e';
}

async function fontsReady() {
  try {
    await Promise.all([
      document.fonts.load(`800 64px ${DISPLAY}`),
      document.fonts.load(`500 22px ${MONO}`),
    ]);
  } catch { /* fall back to system fonts */ }
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, Math.min(r, w / 2, h / 2));
}

function fitText(ctx, text, maxWidth) {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let t = text;
  while (t.length > 1 && ctx.measureText(`${t}…`).width > maxWidth) t = t.slice(0, -1);
  return `${t}…`;
}

function frame(ctx, H) {
  ctx.fillStyle = LCD;
  ctx.fillRect(0, 0, W, H);
  // faint scanlines, like the in-app LCD
  ctx.fillStyle = 'rgba(255,255,255,0.025)';
  for (let y = 0; y < H; y += 3) ctx.fillRect(0, y, W, 1);
}

function footer(ctx, H, host) {
  const y = H - PAD - 30;
  ['#ff4f1a', '#2a64f6', '#16a06a'].forEach((c, i) => {
    ctx.fillStyle = c;
    roundRect(ctx, PAD + i * 20, y - 2, 14, 40, 4);
    ctx.fill();
  });
  ctx.fillStyle = '#efebe2';
  ctx.font = `800 32px ${DISPLAY}`;
  ctx.fillText('chordictionary', PAD + 76, y + 30);
  ctx.fillStyle = AMBER_DIM;
  ctx.font = `500 20px ${MONO}`;
  ctx.textAlign = 'right';
  ctx.fillText(host, W - PAD, y + 28);
  ctx.textAlign = 'left';
}

const toBlob = (canvas) => new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));

/**
 * Loop card: title, key/tempo line, and the chord blocks laid out 4 bars per row.
 * labels: Map<eventId, { name, numeral, color, text }>
 */
export async function renderLoopImage({ track, labels, title, subtitle, host }) {
  await fontsReady();
  // short loops get bigger blocks: 2 bars per row up to 8 bars, then 4
  const BARS_PER_ROW = track.bars <= 2 ? track.bars : track.bars <= 8 ? 2 : 4;
  const ROW_H = 168;
  const ROW_GAP = 34;
  const MAX_ROWS = 6;
  const { starts, meterOf } = layout(track);
  const rowsNeeded = Math.ceil(track.bars / BARS_PER_ROW);
  // rows hold a fixed number of bars; bars of different meters get proportional widths
  const rowRange = (r) => [starts[r * BARS_PER_ROW], starts[Math.min(track.bars, (r + 1) * BARS_PER_ROW)]];
  let rowTicks = 0;
  for (let r = 0; r < rowsNeeded; r++) { const [a, b] = rowRange(r); rowTicks = Math.max(rowTicks, b - a); }
  const rows = Math.min(rowsNeeded, MAX_ROWS);
  const top = 260;
  const H = Math.max(1080, top + rows * (ROW_H + ROW_GAP) + (rowsNeeded > rows ? 50 : 0) + 170);

  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  frame(ctx, H);

  ctx.fillStyle = AMBER;
  ctx.font = `800 70px ${DISPLAY}`;
  ctx.shadowColor = 'rgba(255,160,40,0.45)';
  ctx.shadowBlur = 24;
  ctx.fillText(fitText(ctx, title, W - PAD * 2), PAD, 150);
  ctx.shadowBlur = 0;
  ctx.fillStyle = AMBER_DIM;
  ctx.font = `500 22px ${MONO}`;
  ctx.fillText(subtitle.toUpperCase(), PAD, 200);

  const innerW = W - PAD * 2;
  const tickW = innerW / rowTicks;
  for (let r = 0; r < rows; r++) {
    const y = top + r * (ROW_H + ROW_GAP);
    const [from, rowEnd] = rowRange(r);
    // bar lines + numbers (and the meter where it changes)
    for (let bar = r * BARS_PER_ROW; bar < Math.min(track.bars, (r + 1) * BARS_PER_ROW); bar++) {
      const x = PAD + (starts[bar] - from) * tickW;
      ctx.fillStyle = 'rgba(255,180,67,0.25)';
      ctx.fillRect(x, y - 26, 1.5, ROW_H + 26);
      ctx.fillStyle = AMBER_DIM;
      ctx.font = `500 17px ${MONO}`;
      const changed = bar > 0 && !sameMeter(meterOf[bar], meterOf[bar - 1]);
      ctx.fillText(`${bar + 1}${changed ? `  ${meterKey(meterOf[bar])}` : ''}`, x + 8, y - 8);
    }
    for (const e of track.events) {
      const s = Math.max(e.start, from);
      const end = Math.min(e.start + e.len, rowEnd);
      if (end <= s) continue;
      const l = labels.get(e.id) || { name: e.sym, numeral: '', color: '#7c786e', text: '#fff' };
      const x = PAD + (s - from) * tickW + 3;
      const w = (end - s) * tickW - 6;
      ctx.fillStyle = cssColor(l.color);
      roundRect(ctx, x, y, w, ROW_H, 16);
      ctx.fill();
      // mini piano roll of the voicing
      ctx.fillStyle = l.text === '#fff' ? 'rgba(255,255,255,0.45)' : 'rgba(0,0,0,0.35)';
      for (const m of e.notes) {
        const ny = y + ROW_H - 16 - Math.max(0, Math.min(48, m - 36)) * 1.35;
        ctx.fillRect(x + 12, ny, w - 24, 3);
      }
      if (s === e.start || s === from) {
        ctx.fillStyle = l.text;
        const size = w > 150 ? 44 : w > 90 ? 32 : 22;
        ctx.font = `800 ${size}px ${DISPLAY}`;
        ctx.fillText(fitText(ctx, l.name, w - 24), x + 14, y + size + 10);
        if (w > 70 && l.numeral) {
          ctx.font = `500 20px ${MONO}`;
          ctx.globalAlpha = 0.8;
          ctx.fillText(fitText(ctx, l.numeral, w - 24), x + 14, y + size + 40);
          ctx.globalAlpha = 1;
        }
      }
    }
  }
  if (rowsNeeded > rows) {
    ctx.fillStyle = AMBER_DIM;
    ctx.font = `500 22px ${MONO}`;
    ctx.fillText(`+ ${(rowsNeeded - rows) * BARS_PER_ROW} more bars`, PAD, top + rows * (ROW_H + ROW_GAP) + 10);
  }
  footer(ctx, H, host);
  return toBlob(canvas);
}

/** Single-chord card: big symbol, full name, and the colour-coded chord tones. */
export async function renderChordImage({ name, description, tones, host }) {
  await fontsReady();
  const H = 1080;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  frame(ctx, H);

  ctx.fillStyle = AMBER;
  ctx.font = `800 190px ${DISPLAY}`;
  ctx.shadowColor = 'rgba(255,160,40,0.45)';
  ctx.shadowBlur = 40;
  ctx.fillText(fitText(ctx, name, W - PAD * 2), PAD, 330);
  ctx.shadowBlur = 0;
  ctx.fillStyle = AMBER_DIM;
  ctx.font = `500 28px ${MONO}`;
  ctx.fillText(fitText(ctx, description.toUpperCase(), W - PAD * 2), PAD, 400);

  const size = Math.min(150, (W - PAD * 2 - (tones.length - 1) * 18) / tones.length);
  tones.forEach((t, i) => {
    const x = PAD + i * (size + 18);
    const y = 500;
    ctx.fillStyle = cssColor(t.color);
    roundRect(ctx, x, y, size, size * 1.25, 18);
    ctx.fill();
    ctx.fillStyle = t.ink;
    ctx.font = `500 ${Math.round(size * 0.2)}px ${MONO}`;
    ctx.textAlign = 'center';
    ctx.fillText(t.degree, x + size / 2, y + size * 0.3);
    ctx.font = `800 ${Math.round(size * 0.48)}px ${DISPLAY}`;
    ctx.fillText(t.note, x + size / 2, y + size * 0.92);
    ctx.textAlign = 'left';
  });
  footer(ctx, H, host);
  return toBlob(canvas);
}
