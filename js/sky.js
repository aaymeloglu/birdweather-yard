// Sky color from the PUC's light sensor (an AS7341: f1-f8 run from violet, 415 nm, to red, 680 nm).
// The channels aren't calibrated to true color, so color is measured against the station's own
// typical daylight: neutral at midday, bluer or warmer when the mix of light shifts.
import { localParts } from './time.js';

const BLUE = ['f1', 'f2', 'f3'];
const GREEN = ['f4', 'f5'];
const RED = ['f6', 'f7', 'f8'];
const sum = (r, keys) => keys.reduce((a, k) => a + (r[k] || 0), 0);

// Readings averaged into cells of `minutes`, one row of cells per local day. A cell with no readings is null.
export function skyDays(nodes, timeZone, { minutes = 10 } = {}) {
  const perDay = Math.round(1440 / minutes);
  const byDate = new Map();
  for (const n of nodes) {
    const { date, hours } = localParts(new Date(n.timestamp), timeZone);
    if (!byDate.has(date)) byDate.set(date, new Array(perDay).fill(null));
    const cells = byDate.get(date);
    const i = Math.min(perDay - 1, Math.floor((hours * 60) / minutes));
    const c = cells[i] || (cells[i] = { count: 0, clear: 0, blue: 0, green: 0, red: 0 });
    c.count += 1;
    c.clear += n.clear || 0;
    c.blue += sum(n, BLUE);
    c.green += sum(n, GREEN);
    c.red += sum(n, RED);
  }
  let maxClear = 0;
  for (const cells of byDate.values()) {
    for (const c of cells) {
      if (!c) continue;
      c.total = c.clear; // all counts in the cell, for judging how dim it is
      c.clear /= c.count;
      maxClear = Math.max(maxClear, c.clear);
    }
  }
  // Typical daylight: the median color mix over the brighter cells.
  const bright = [];
  for (const cells of byDate.values()) {
    for (const c of cells) {
      const s = c && c.blue + c.green + c.red;
      if (s && c.clear >= maxClear * 0.2) bright.push({ b: c.blue / s, r: c.red / s });
    }
  }
  const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : 1 / 3; };
  const ref = { b: median(bright.map((x) => x.b)), r: median(bright.map((x) => x.r)) };
  const days = [...byDate.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([date, cells]) => ({ date, cells }));
  return { days, ref, maxClear, minutes };
}

// OKLCH color for one cell; `warmth` is how much warmer (+) or bluer (-) than typical daylight.
export function skyColor(cell, { ref, maxClear }) {
  if (!cell) return null;
  const night = { l: 0.2, c: 0.03, h: 265, warmth: 0, dark: true };
  if (!(cell.clear > 0) || !maxClear) return night;
  const s = cell.blue + cell.green + cell.red;
  const warmth = s ? ((cell.red / s) / ref.r - (cell.blue / s) / ref.b) / 2 : 0;
  const brightness = Math.min(1, Math.log1p(cell.clear) / Math.log1p(maxClear));
  // A few counts of sensor noise shouldn't paint a color; fade it out below a couple hundred counts.
  const trust = Math.min(1, cell.total / 200);
  const c = Math.min(0.16, 0.02 + Math.abs(warmth) * 0.35) * trust;
  return { l: 0.22 + 0.72 * brightness, c, h: warmth >= 0 ? 65 : 250, warmth, dark: false };
}

export function skyCss({ l, c, h }) {
  return `oklch(${l.toFixed(3)} ${c.toFixed(3)} ${h})`;
}

export function skyWords(color) {
  if (!color) return 'No readings';
  if (color.dark) return 'Dark';
  if (color.c < 0.035) return 'About as usual for daylight';
  return color.warmth < 0 ? 'Bluer than usual daylight' : 'Warmer than usual daylight';
}
