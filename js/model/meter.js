// Time signatures: parsing, bar lengths and beat groupings.
// Ticks are 16th notes (4 per quarter), so a bar of n/4 is 4n ticks and a bar of n/8 is 2n ticks.

export const DENOMINATORS = [4, 8];
export const MAX_NUMERATOR = 16;

export function parseMeter(input) {
  if (input && typeof input === 'object') return validMeter(Number(input.num), Number(input.den));
  const m = /^\s*(\d{1,2})\s*\/\s*(\d{1,2})\s*$/.exec(String(input ?? ''));
  return m ? validMeter(Number(m[1]), Number(m[2])) : null;
}

function validMeter(num, den) {
  if (!Number.isInteger(num) || num < 1 || num > MAX_NUMERATOR || !DENOMINATORS.includes(den)) return null;
  return { num, den };
}

export const meterKey = (m) => `${m.num}/${m.den}`;
export const sameMeter = (a, b) => a.num === b.num && a.den === b.den;
export const ticksPerBar = (m) => m.num * (16 / m.den);

/** The meters offered in the UI (any n/4 or n/8 up to 16 is valid in data). */
export const METER_CHOICES = [
  '2/4', '3/4', '4/4', '5/4', '6/4', '7/4', '9/4', '11/4', '13/4',
  '5/8', '6/8', '7/8', '9/8', '11/8', '12/8', '13/8',
].map(parseMeter);

/**
 * Beat groups in ticks. n/4: one group per quarter. n/8: groups of three eighths when the
 * count divides by 3 (6/8, 9/8, 12/8), otherwise twos with a final three (7/8 = 2+2+3,
 * 11/8 = 2+2+2+2+3, 13/8 = 2+2+2+2+2+3), or all twos when even.
 */
export function beatGroups(m) {
  if (m.den === 4) return Array(m.num).fill(4);
  if (m.num % 3 === 0) return Array(m.num / 3).fill(6);
  if (m.num % 2 === 0) return Array(m.num / 2).fill(4);
  return [...Array((m.num - 3) / 2).fill(4), 6];
}

/** Tick offsets (within the bar) where each beat group starts. */
export function groupStarts(m) {
  const out = [];
  let t = 0;
  for (const g of beatGroups(m)) { out.push(t); t += g; }
  return out;
}

/** "2+2+3" style description of an n/8 grouping (empty for n/4). */
export function groupingLabel(m) {
  return m.den === 8 ? beatGroups(m).map((g) => g / 2).join('+') : '';
}
