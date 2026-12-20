// Pure helpers for the species page: the weeks of the past year and the heatmap grid.
import { addDays } from './time.js';

// The last `n` seven-day windows ending on `today` (an ISO date), oldest first.
export function yearWeeks(today, n = 52) {
  const weeks = [];
  for (let i = n - 1; i >= 0; i--) {
    const to = addDays(today, -7 * i);
    weeks.push({ from: addDays(to, -6), to });
  }
  return weeks;
}

// Soft round spots: each point adds a Gaussian (peak 1 at its own cell) to a coarse grid of the screen.
export function density(points, { width, height, cell = 4, radius = 3 }) {
  const w = Math.max(1, Math.ceil(width / cell));
  const h = Math.max(1, Math.ceil(height / cell));
  const grid = new Float32Array(w * h);
  const reach = Math.ceil(radius * 2.5);
  const kernel = [];
  for (let dy = -reach; dy <= reach; dy++) {
    for (let dx = -reach; dx <= reach; dx++) {
      const k = Math.exp(-(dx * dx + dy * dy) / (2 * radius * radius));
      if (k > 0.01) kernel.push(dx, dy, k);
    }
  }
  for (const p of points) {
    const gx = Math.floor(p.x / cell);
    const gy = Math.floor(p.y / cell);
    if (gx < -reach || gy < -reach || gx >= w + reach || gy >= h + reach) continue;
    const v = p.w ?? 1;
    for (let j = 0; j < kernel.length; j += 3) {
      const x = gx + kernel[j];
      const y = gy + kernel[j + 1];
      if (x < 0 || y < 0 || x >= w || y >= h) continue;
      grid[y * w + x] += v * kernel[j + 2];
    }
  }
  return { w, h, cell, grid };
}

// Share of nearby listening stations that heard the bird (0..1), and how much listening there is nearby (0..1).
// `scale` corrects for stations that weren't recording that week.
export function shareGrid(heard, listening, scale = 1) {
  const n = listening.grid.length;
  const share = new Float32Array(n);
  const cover = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const a = listening.grid[i];
    if (a < 0.02) continue;
    share[i] = Math.min(1, (heard.grid[i] / a) * scale);
    cover[i] = Math.min(1, a);
  }
  return { w: listening.w, h: listening.h, cell: listening.cell, share, cover };
}

// Stations with no other station within `km` that heard the bird the same week. A bird heard at one
// station with none around it is more often a misidentification than a real visitor.
export function dropIsolated(points, km = 800) {
  const cellDeg = km / 111;
  const key = (lat, lon) => `${Math.floor(lat / cellDeg)},${Math.floor(lon / cellDeg)}`;
  const buckets = new Map();
  for (const p of points) {
    const k = key(p.lat, p.lon);
    if (!buckets.has(k)) buckets.set(k, []);
    buckets.get(k).push(p);
  }
  const rad = Math.PI / 180;
  const dist = (a, b) => {
    const x = (b.lon - a.lon) * rad * Math.cos(((a.lat + b.lat) / 2) * rad);
    const y = (b.lat - a.lat) * rad;
    return Math.sqrt(x * x + y * y) * 6371;
  };
  return points.filter((p) => {
    const gy = Math.floor(p.lat / cellDeg);
    const gx = Math.floor(p.lon / cellDeg);
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        for (const q of buckets.get(`${gy + dy},${gx + dx}`) || []) {
          if (q !== p && dist(p, q) <= km) return true;
        }
      }
    }
    return false;
  });
}

// Sum `{ date, total }` days into the given weeks; days outside every week are dropped.
export function weekTotals(weeks, days) {
  const out = weeks.map(() => 0);
  for (const d of days) {
    const i = weeks.findIndex((w) => d.date >= w.from && d.date <= w.to);
    if (i >= 0) out[i] += d.total;
  }
  return out;
}
