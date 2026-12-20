// One bird species: where it was heard through the year, when in the day, and the best recordings.
import {
  fetchSpecies, searchSpecies, fetchSpeciesWeek, fetchListeningStations, fetchWeekStationTotals,
  fetchTimeOfDay, fetchTopRecordings, fetchSpeciesAtStation,
} from './api.js';
import { currentStationId, speciesFromHash, birdLink } from './station.js';
import { yearWeeks, weekTotals, dropIsolated } from './heat.js';
import { localDate, formatDay } from './time.js';
import { loadClip, drawSonogram, play, stopPlayback, unlockAudio } from './spectrogram.js';
import * as charts from './charts.js';

const $ = (id) => document.getElementById(id);
const pct = (v) => `${v < 0.1 && v > 0 ? (v * 100).toFixed(1) : Math.round(v * 100)}%`;
const weekName = (wk) => new Date(`${wk.from}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
const PLAY_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path class="i-play" d="M8 5v14l11-7z"/><path class="i-stop" d="M7 7h10v10H7z"/></svg>';

function showError(message) {
  const el = $('error');
  el.textContent = message;
  el.hidden = false;
}

function sonoColors() {
  const cs = getComputedStyle(document.documentElement);
  const rgb = (v) => cs.getPropertyValue(v).split(',').map((x) => Number(x.trim()));
  return { ink: rgb('--sono-ink'), paper: rgb('--sono-paper') };
}

// imageCredit arrives as HTML from BirdWeather: keep only its text and first link.
function credit(html) {
  if (!html) return null;
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const a = doc.querySelector('a[href^="http"]');
  return { text: doc.body.textContent.trim(), href: a?.getAttribute('href') || null };
}

// ---------- Header ----------

function renderHead(sp) {
  document.title = `${sp.commonName}`;
  $('bird-name').textContent = sp.commonName;
  $('bird-sci').textContent = sp.scientificName;
  const img = $('bird-photo');
  if (sp.imageUrl) {
    img.src = sp.imageUrl;
    img.alt = sp.commonName;
  } else {
    img.hidden = true;
  }
  const links = $('bird-links');
  links.innerHTML = '';
  for (const [label, href] of [['eBird', sp.ebirdUrl], ['Wikipedia', sp.wikipediaUrl], ['BirdWeather', sp.birdweatherUrl]]) {
    if (!href) continue;
    const a = document.createElement('a');
    a.href = href;
    a.target = '_blank';
    a.rel = 'noopener';
    a.textContent = label;
    links.appendChild(a);
  }
  const summary = (sp.wikipediaSummary || '').split('\n')[0].trim();
  $('bird-summary').textContent = summary;
  const c = credit(sp.imageCredit);
  const line = $('bird-credit');
  line.innerHTML = '';
  if (c?.text) {
    line.append('Photo: ');
    if (c.href) {
      const a = document.createElement('a');
      a.href = c.href;
      a.rel = 'noopener nofollow';
      a.target = '_blank';
      a.textContent = c.text;
      line.appendChild(a);
    } else {
      line.append(c.text);
    }
    if (sp.imageLicense) line.append(`, ${sp.imageLicense}`);
    line.append('.');
  }
}

// ---------- Through the year ----------

async function renderYear(sp, weeks) {
  const { heatMap } = await import('./birdmap.js');
  const frames = new Array(weeks.length).fill(null);
  const [layer, listening, totals] = await Promise.all([
    heatMap($('year-map')),
    fetchListeningStations(),
    fetchWeekStationTotals(weeks),
  ]);
  layer.setListening(listening);
  const shares = weeks.map(() => null);
  const lone = weeks.map(() => 0);
  let index = weeks.length - 1;
  let top = 0.05;
  let timer = null;
  const slider = $('year-slider');
  const button = $('year-play');

  const legend = () => {
    const el = $('year-legend');
    el.innerHTML = '';
    el.append('Share of stations nearby that heard it: ');
    const bar = document.createElement('span');
    bar.className = 'heat-scale';
    bar.setAttribute('aria-hidden', 'true');
    el.append('0%', bar, top >= 1 ? '100%' : `${pct(top)} or more`);
  };

  const show = (i) => {
    index = i;
    slider.value = String(i);
    const f = frames[i];
    const wk = weeks[i];
    slider.setAttribute('aria-valuetext', `Week of ${weekName(wk)}`);
    if (!f) {
      $('year-week').textContent = `Week of ${weekName(wk)}. ${failed.has(i) ? 'This week didn\'t load.' : 'Loading.'}`;
      layer.setWeek([], { top });
    } else {
      const far = lone[i] ? ` ${lone[i].toLocaleString()} more, each far from any other, aren't on the map.` : '';
      $('year-week').textContent = `Week of ${weekName(wk)}. Heard at ${f.length.toLocaleString()} of ${totals[i].toLocaleString()} stations.${far}`;
      layer.setWeek(f, { scale: listening.length / totals[i], top });
    }
    curve.place(i);
  };

  const curve = charts.yearCurve($('year-curve'), { weeks, shares, index, onPick: (i) => { stop(); show(i); } });
  const redrawCurve = () => {
    Object.assign(curve, charts.yearCurve($('year-curve'), { weeks, shares, index, onPick: (i) => { stop(); show(i); } }));
  };

  const load = async (i) => {
    const raw = await fetchSpeciesWeek(sp.id, weeks[i]);
    const stations = dropIsolated(raw);
    lone[i] = raw.length - stations.length;
    frames[i] = stations.map((s) => ({ lat: s.lat, lon: s.lon }));
    shares[i] = stations.length / totals[i];
  };

  // The latest week first, so the map has something on it right away.
  await load(index);
  layer.fit(frames[index]);
  let moved = false;
  layer.map.once('moveend', () => layer.map.once('dragstart zoomstart', () => { moved = true; }));
  top = Math.min(1, Math.max(0.1, shares[index] * 4));
  legend();
  redrawCurve();
  show(index);

  const failed = new Set();
  let waitFor = 1.5;
  let next = 0;
  let done = 1;
  const worker = async () => {
    while (next < weeks.length) {
      const i = next++;
      if (frames[i]) continue;
      try { await load(i); } catch (e) {
        failed.add(i);
        if (e.retryAfter) waitFor = Math.max(waitFor, Math.min(120, e.retryAfter));
      }
      done++;
      if (!timer) $('year-week').textContent = `Loading the year: ${done} of ${weeks.length} weeks`;
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
  // One more try for weeks that failed, one at a time, after any wait BirdWeather asked for.
  if (failed.size) await new Promise((r) => setTimeout(r, waitFor * 1000));
  for (const i of [...failed]) {
    try { await load(i); failed.delete(i); } catch { /* left as a gap */ }
  }
  if (!moved) layer.fit(frames.flat().filter(Boolean));
  const peak = Math.max(...shares.filter((s) => s != null));
  top = Math.min(1, Math.max(0.1, peak * 4));
  legend();
  redrawCurve();
  show(index);
  yearTable();
  slider.disabled = false;
  button.disabled = false;

  function yearTable() {
    charts.table($('year-table'), {
      columns: [
        { label: 'Week of', value: (r) => weekName(r.wk) },
        { label: 'Stations that heard it', numeric: true, value: (r) => (r.f ? r.f.length.toLocaleString() : '') },
        { label: 'Stations recording', numeric: true, value: (r) => r.total.toLocaleString() },
        { label: 'Share', numeric: true, value: (r) => (r.s == null ? '' : pct(r.s)) },
      ],
      rows: weeks.map((wk, i) => ({ wk, f: frames[i], total: totals[i], s: shares[i] })).reverse(),
    });
  }

  function stop() {
    clearInterval(timer);
    timer = null;
    $('year-week').setAttribute('aria-live', 'polite');
    button.classList.remove('playing');
    button.setAttribute('aria-label', 'Play the year');
  }
  function start() {
    if (index >= weeks.length - 1) show(0);
    button.classList.add('playing');
    // Announcing every week while it plays would drown out everything else.
    $('year-week').setAttribute('aria-live', 'off');
    button.setAttribute('aria-label', 'Pause');
    timer = setInterval(() => {
      if (index >= weeks.length - 1) { stop(); return; }
      show(index + 1);
    }, 320);
  }
  button.addEventListener('click', () => (timer ? stop() : start()));
  slider.addEventListener('input', () => { stop(); show(Number(slider.value)); });
  window.addEventListener('resize', debounce(() => { redrawCurve(); curve.place(index); }, 200));
  // The heat colors come from the stylesheet, so a switch to or from dark mode needs a redraw.
  scheme.addEventListener('change', () => layer.map.fire('moveend'));
}

// ---------- Recordings ----------

let playingButton = null;

function recordingItem(det, where) {
  const li = document.createElement('li');
  li.className = 'recording';
  const fig = document.createElement('figure');
  fig.className = 'sono';
  const frame = document.createElement('div');
  frame.className = 'sono-frame loading';
  const canvas = document.createElement('canvas');
  canvas.setAttribute('aria-hidden', 'true');
  const win = document.createElement('div');
  win.className = 'sono-window';
  win.style.display = 'none';
  frame.append(canvas, win);
  const cap = document.createElement('figcaption');
  cap.className = 'sono-controls';
  const btn = document.createElement('button');
  btn.className = 'play';
  btn.type = 'button';
  btn.innerHTML = PLAY_ICON;
  btn.setAttribute('aria-label', `Play the recording from ${where}`);
  btn.disabled = true;
  const text = document.createElement('span');
  text.className = 'sono-note';
  const when = new Date(det.timestamp).toLocaleString('en-US', {
    month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit',
    timeZone: det.station?.timezone || undefined,
  });
  text.textContent = `${where}. ${when}.`;
  cap.append(btn, text);
  fig.append(frame, cap);
  li.appendChild(fig);

  let buffer = null;
  const sc = det.soundscape;
  const draw = async () => {
    try {
      buffer = await loadClip(sc.url);
      drawSonogram(canvas, buffer, sonoColors());
      win.style.display = 'block';
      win.style.left = `${(sc.startTime / buffer.duration) * 100}%`;
      win.style.width = `${((sc.endTime - sc.startTime) / buffer.duration) * 100}%`;
      btn.disabled = false;
    } catch {
      text.textContent = `${where}. The recording didn't load.`;
    } finally {
      frame.classList.remove('loading');
    }
  };
  const seen = new IntersectionObserver((entries) => {
    if (entries.some((e) => e.isIntersecting)) { seen.disconnect(); draw(); }
  }, { rootMargin: '200px' });
  seen.observe(li);

  btn.addEventListener('click', () => {
    unlockAudio();
    if (playingButton === btn) {
      stopPlayback();
      btn.classList.remove('playing');
      playingButton = null;
      return;
    }
    playingButton?.classList.remove('playing');
    playingButton = btn;
    btn.classList.add('playing');
    play(buffer, {
      start: Math.max(0, sc.startTime - 0.5),
      end: Math.min(buffer.duration, sc.endTime + 0.5),
      onEnd: () => { btn.classList.remove('playing'); if (playingButton === btn) playingButton = null; },
    });
  });
  return li;
}

function placeName(st) {
  if (!st) return 'Unknown station';
  const name = (st.name || '').replace(/\s+/g, ' ').trim();
  const where = [st.state, st.country].filter(Boolean).join(', ');
  return [name, where].filter(Boolean).join(', ');
}

async function renderBest(sp) {
  const list = $('best');
  try {
    const recs = await fetchTopRecordings(sp.id, 4);
    list.innerHTML = '';
    if (!recs.length) { list.outerHTML = '<p class="empty">No recordings yet.</p>'; return; }
    for (const d of recs) list.appendChild(recordingItem(d, placeName(d.station)));
  } catch (e) {
    list.innerHTML = `<li class="empty">Couldn't load recordings.</li>`;
  }
}

// ---------- At the remembered station ----------

async function renderMine(sp, stationId, weeks) {
  const { station, days, recent } = await fetchSpeciesAtStation(sp.id, stationId);
  if (!station) return;
  const name = station.name.replace(/\s+/g, ' ').trim();
  const back = $('back');
  back.textContent = `Back to ${name}`;
  $('mine').hidden = false;
  $('mine-title').textContent = `At ${name}`;
  const heard = days.filter((d) => d.total > 0);
  if (!heard.length) {
    $('mine-note').textContent = 'Not heard here in the past year.';
    return;
  }
  const latest = heard.reduce((a, d) => (d.date > a ? d.date : a), heard[0].date);
  $('mine-note').textContent = `Heard here on ${heard.length} day${heard.length === 1 ? '' : 's'} in the past year, most recently ${formatDay(latest)}.`;
  charts.weekBars($('mine-weeks'), { weeks, values: weekTotals(weeks, heard), label: `Detections per week at ${name}` });
  const list = $('mine-recordings');
  for (const d of recent.filter((r) => r.soundscape?.url)) list.appendChild(recordingItem(d, name));
  window.addEventListener('resize', debounce(() => {
    charts.weekBars($('mine-weeks'), { weeks, values: weekTotals(weeks, heard), label: `Detections per week at ${name}` });
  }, 200));
}

// ---------- Time of day ----------

async function renderTimeOfDay(sp) {
  const bins = await fetchTimeOfDay(sp.id);
  const draw = () => charts.timeOfDay($('tod'), { bins, label: `${sp.commonName} detections by time of day` });
  if (!bins.some((b) => b.count)) { $('tod').innerHTML = '<p class="empty">Not heard in the last 24 hours.</p>'; return; }
  draw();
  const clock = (k) => { const h = Math.floor(k); return `${((h + 11) % 12) + 1}:${k % 1 ? '30' : '00'} ${h < 12 ? 'AM' : 'PM'}`; };
  charts.table($('tod-table'), {
    columns: [{ label: 'Half hour from', value: (b) => clock(b.key) }, { label: 'Detections', numeric: true, value: (b) => b.count.toLocaleString() }],
    rows: bins,
  });
  window.addEventListener('resize', debounce(draw, 200));
}

// ---------- Search ----------

function setupSearch() {
  const input = $('bird-search-input');
  const results = $('bird-search-results');
  let token = 0;
  const run = debounce(async () => {
    const q = input.value.trim();
    const mine = ++token;
    if (q.length < 2) { results.hidden = true; return; }
    const found = await searchSpecies(q).catch(() => []);
    if (mine !== token) return;
    results.innerHTML = '';
    for (const s of found) {
      const li = document.createElement('li');
      const a = document.createElement('a');
      a.href = birdLink(s.id);
      a.textContent = s.commonName;
      const sci = document.createElement('span');
      sci.className = 'sci-small';
      sci.textContent = s.scientificName;
      a.append(' ', sci);
      li.appendChild(a);
      results.appendChild(li);
    }
    results.hidden = !found.length;
  }, 250);
  input.addEventListener('input', run);
  $('bird-search').addEventListener('submit', (e) => {
    e.preventDefault();
    results.querySelector('a')?.click();
  });
  document.addEventListener('click', (e) => { if (!$('bird-search').contains(e.target)) results.hidden = true; });
}

function debounce(fn, ms) {
  let t;
  return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); };
}

// ---------- Start ----------

// Charts read their colors from the stylesheet when drawn, so they redraw when the color scheme changes.
const scheme = matchMedia('(prefers-color-scheme: dark)');
scheme.addEventListener('change', () => window.dispatchEvent(new Event('resize')));

async function main() {
  setupSearch();
  window.addEventListener('hashchange', () => location.reload());
  const id = speciesFromHash(location.hash);
  if (!id) {
    $('bird-name').textContent = 'Find a bird';
    for (const s of document.querySelectorAll('main section:not(.bird-head)')) s.hidden = true;
    $('bird-photo').hidden = true;
    $('bird-search-input').focus();
    return;
  }
  let sp;
  try {
    sp = await fetchSpecies(id);
  } catch (e) {
    showError(`Couldn't reach BirdWeather: ${e.message}`);
    return;
  }
  if (!sp) {
    $('bird-name').textContent = 'Find a bird';
    showError('BirdWeather has no bird with that ID.');
    return;
  }
  renderHead(sp);
  const weeks = yearWeeks(localDate(new Date(), Intl.DateTimeFormat().resolvedOptions().timeZone));
  const stationId = currentStationId();
  renderYear(sp, weeks).catch((e) => { $('year-week').textContent = `The map couldn't load: ${e.message}`; });
  if (stationId) renderMine(sp, stationId, weeks).catch(() => {});
  renderTimeOfDay(sp).catch(() => { $('tod').innerHTML = '<p class="empty">Couldn\'t load this chart.</p>'; });
  renderBest(sp);
}

main();
