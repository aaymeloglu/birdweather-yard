// Pure data shaping, kept free of the DOM so it can be tested in Node.
import { localParts, localDate, localMidnight, addDays, daysBetween } from './time.js';

// Today's species: count, first/last heard, and the clearest clip to play.
export function summarizeSpecies(detections) {
  const by = new Map();
  for (const d of detections) {
    const id = d.species.id;
    const t = new Date(d.timestamp);
    let s = by.get(id);
    if (!s) {
      s = { species: d.species, count: 0, first: t, last: t, best: d, latest: d };
      by.set(id, s);
    }
    s.count += 1;
    if (t < s.first) s.first = t;
    if (t > s.last) { s.last = t; s.latest = d; }
    if ((d.confidence ?? 0) > (s.best.confidence ?? 0)) s.best = d;
  }
  return [...by.values()].sort((a, b) => b.count - a.count || b.last - a.last);
}

// The map repeats sideways; this is the longitude of a point in the copy of the world nearest the view.
export function nearestLongitude(lon, centerLng) {
  return lon + 360 * Math.round((centerLng - lon) / 360);
}

// Today's species, by detections ('count') or by most recently heard ('latest'). Returns a new array.
export function sortSpecies(rows, by) {
  const out = [...rows];
  if (by === 'latest') return out.sort((a, b) => b.last - a.last || b.count - a.count);
  return out.sort((a, b) => b.count - a.count || b.last - a.last);
}

// Merge new detections into a list, dedupe by id, newest first.
export function mergeDetections(existing, incoming) {
  const seen = new Set(existing.map((d) => d.id));
  const fresh = incoming.filter((d) => !seen.has(d.id));
  if (!fresh.length) return { list: existing, fresh };
  const list = [...fresh, ...existing].sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));
  return { list, fresh };
}

// The Macaulay Library uses the same species codes as eBird.
export function audioSearch(ebirdUrl) {
  const code = ebirdUrl?.match(/^https?:\/\/(?:www\.)?ebird\.org\/species\/([a-z0-9]+)(?:[/?#]|$)/i)?.[1];
  return code ? `https://search.macaulaylibrary.org/catalog?taxonCode=${code}&mediaType=audio` : null;
}

// One clip holds a detection for every few seconds a bird keeps calling. Keep the first of each clip.
export function distinctClips(detections) {
  const seen = new Set();
  return detections.filter((d) => {
    const id = d.soundscape?.url && d.soundscape.id;
    if (!id || seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}

// The clearest recording from each of a bird's latest visits. Takes detections newest first; a visit
// ends when the bird isn't heard for `gap` minutes.
export function clearestPerVisit(detections, { count = 3, gap = 5 } = {}) {
  const visits = [];
  let last = null;
  for (const d of detections) {
    if (!d.soundscape?.url) continue;
    const t = new Date(d.timestamp).getTime();
    if (last === null || last - t > gap * 60000) visits.push(d);
    else if ((d.score ?? 0) > (visits.at(-1).score ?? 0)) visits[visits.length - 1] = d;
    last = t;
  }
  return visits.slice(0, count);
}

// speciesId -> the first date in BirdWeather's daily counts. Those dates are UTC days, whatever timezone is asked for.
export function firstUtcDates(dailyCounts) {
  const first = new Map();
  for (const day of [...dailyCounts].sort((a, b) => a.date.localeCompare(b.date))) {
    for (const c of day.counts) {
      const id = String(c.speciesId);
      if (c.count > 0 && !first.has(id)) first.set(id, day.date);
    }
  }
  return first;
}

// A UTC day covers parts of two local days. Returns both local dates and the moment one becomes the other.
export function splitUtcDay(date, timeZone) {
  const start = Date.parse(`${date}T00:00:00Z`);
  const own = localMidnight(date, timeZone);
  const after = own >= start ? date : addDays(date, 1);
  return { start, midnight: own >= start ? own : localMidnight(after, timeZone), before: addDays(after, -1), after };
}

// One entry per local day a bird was heard, from its detections.
export function localDays(detections, timeZone) {
  const totals = new Map();
  for (const d of detections) {
    const date = localDate(new Date(d.timestamp), timeZone);
    totals.set(date, (totals.get(date) || 0) + 1);
  }
  return [...totals].map(([date, total]) => ({ date, total }));
}

// The heatmap's columns for a range of local dates: days, then weeks or months once there are too many
// to fit. BirdWeather has to be asked for each column separately, which also limits how many there can be.
export function heatmapColumns({ from, to }, fit) {
  const days = daysBetween(from, to) + 1;
  const max = Math.min(fit, 92);
  const unit = days <= max ? 'day' : Math.ceil(days / 7) <= max ? 'week' : 'month';
  const columns = [];
  for (let start = from; start <= to;) {
    const next = unit === 'month' ? `${addDays(`${start.slice(0, 7)}-28`, 4).slice(0, 7)}-01` : addDays(start, unit === 'week' ? 7 : 1);
    const end = addDays(next, -1);
    columns.push({ from: start, to: end < to ? end : to });
    start = next;
  }
  return { unit, columns };
}

// Species x date matrix for the heatmap. Rows ordered by total, then capped.
export function heatmapMatrix(dailyCounts, dates, { maxRows = 30 } = {}) {
  const totals = new Map();
  const cell = new Map();
  for (const day of dailyCounts) {
    for (const c of day.counts) {
      totals.set(c.speciesId, (totals.get(c.speciesId) || 0) + c.count);
      cell.set(`${c.speciesId}|${day.date}`, c.count);
    }
  }
  const rows = [...totals.entries()].sort((a, b) => b[1] - a[1]).slice(0, maxRows).map(([id]) => id);
  const values = rows.map((id) => dates.map((date) => cell.get(`${id}|${date}`) || 0));
  return { rows, dates, values, hiddenRows: Math.max(0, totals.size - rows.length) };
}

// Average a time series into fixed-width buckets (minutes), in local station hours.
export function bucketSeries(points, field, bucketMinutes) {
  const ms = bucketMinutes * 60000;
  const acc = new Map();
  for (const p of points) {
    const v = p[field];
    if (v == null || Number.isNaN(v)) continue;
    const t = Math.floor(new Date(p.timestamp).getTime() / ms) * ms;
    const a = acc.get(t) || { sum: 0, n: 0 };
    a.sum += v;
    a.n += 1;
    acc.set(t, a);
  }
  return [...acc.entries()].sort((a, b) => a[0] - b[0]).map(([t, a]) => ({ t: new Date(t + ms / 2), v: a.sum / a.n }));
}

// Detections counted per bucket, with zero-filled gaps across [start, end].
export function countSeries(detections, bucketMinutes, start, end) {
  const ms = bucketMinutes * 60000;
  const counts = new Map();
  for (const d of detections) {
    const t = Math.floor(new Date(d.timestamp).getTime() / ms) * ms;
    counts.set(t, (counts.get(t) || 0) + 1);
  }
  const out = [];
  for (let t = Math.floor(start.getTime() / ms) * ms; t <= end.getTime(); t += ms) {
    out.push({ t: new Date(t + ms / 2), v: counts.get(t) || 0 });
  }
  return out;
}

// Local hour-of-day (0-24) for each detection, in the station's timezone.
export function withLocalHours(detections, timeZone) {
  return detections.map((d) => ({ d, h: localParts(new Date(d.timestamp), timeZone).hours }));
}

// Zero-filled hourly series from the station's hourly detection counts (only non-empty hours are reported).
export function hourlySeries(nodes, start, end) {
  const hour = 3600000;
  const byHour = new Map(nodes.map((n) => [Math.floor(new Date(n.timestamp).getTime() / hour) * hour, n.detections]));
  const out = [];
  for (let t = Math.floor(start.getTime() / hour) * hour; t <= end.getTime(); t += hour) {
    out.push({ t: new Date(t + hour / 2), v: byHour.get(t) || 0 });
  }
  return out;
}
