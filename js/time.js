// Time helpers that respect the station's timezone, not the viewer's.

export function localParts(date, timeZone) {
  const f = new Intl.DateTimeFormat('en-CA', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  });
  const p = Object.fromEntries(f.formatToParts(date).map((x) => [x.type, x.value]));
  return {
    date: `${p.year}-${p.month}-${p.day}`,
    hours: Number(p.hour) + Number(p.minute) / 60 + Number(p.second) / 3600,
  };
}

export function localDate(date, timeZone) {
  return localParts(date, timeZone).date;
}

export function addDays(isoDate, n) {
  const d = new Date(`${isoDate}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

// The moment a local day begins, in milliseconds.
export function localMidnight(isoDate, timeZone) {
  const utc = Date.parse(`${isoDate}T00:00:00Z`);
  const offset = (ms) => {
    const p = localParts(new Date(ms), timeZone);
    return Date.parse(`${p.date}T00:00:00Z`) + Math.round(p.hours * 3600) * 1000 - ms;
  };
  const guess = utc - offset(utc);
  return utc - offset(guess);
}

export function daysBetween(a, b) {
  return Math.round((new Date(`${b}T12:00:00Z`) - new Date(`${a}T12:00:00Z`)) / 86400000);
}

export function formatClock(date, timeZone) {
  return new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', minute: '2-digit' }).format(date);
}

export function formatHour(h) {
  const hh = ((Math.floor(h) % 24) + 24) % 24;
  if (hh === 0) return '12a';
  if (hh === 12) return '12p';
  return hh < 12 ? `${hh}a` : `${hh - 12}p`;
}

export function ago(date, now = new Date()) {
  const s = Math.max(0, Math.round((now - date) / 1000));
  if (s < 45) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} hr ago`;
  const d = Math.round(h / 24);
  return d === 1 ? 'yesterday' : `${d} days ago`;
}

// "Nov 8, 2026, 8:39 AM" from a timestamp such as "2026-11-08T08:39:20+02:00", as the clock read where it was
// made. A timestamp in UTC doesn't say what the local time was, so it gives only the date.
export function formatStamp(timestamp) {
  const local = /[+-]\d\d:\d\d$/.test(timestamp);
  return new Date(`${timestamp.slice(0, 19)}Z`).toLocaleString('en-US', {
    month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC',
    ...(local && { hour: 'numeric', minute: '2-digit' }),
  });
}

// "Dec 20", or "Dec 20, 2024" when it isn't this year.
export function formatDay(isoDate, { now = new Date() } = {}) {
  const d = new Date(`${isoDate}T12:00:00Z`);
  const year = d.getUTCFullYear() !== now.getFullYear() ? 'numeric' : undefined;
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year, timeZone: 'UTC' });
}
