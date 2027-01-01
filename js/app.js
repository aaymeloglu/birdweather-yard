import {
  fetchStation, searchStations, fetchDetections, fetchLatestDetections,
  fetchSensorsNow, fetchSensorHistory, fetchAllTime, fetchTimeOfDayCounts, fetchSpeciesCounts, fetchLight,
} from './api.js';
import { currentStationId, selectStation, forgetStation, parseStationInput, birdLink } from './station.js';
import { setupBirdSearch } from './birdsearch.js';
import { watchStation } from './live.js';
import { loadClip, drawSonogram, sonogramRange, placeWindow, play, playSpan, stopPlayback, unlockAudio } from './spectrogram.js';
import { sunTimes } from './sun.js';
import { localDate, localParts, addDays, daysBetween, formatClock, formatDay, formatHour, ago } from './time.js';
import { summarizeSpecies, mergeDetections, firstUtcDates, splitUtcDay, heatmapColumns, heatmapMatrix, bucketSeries, hourlySeries, withLocalHours, sortSpecies } from './data.js';
import { skyDays } from './sky.js';
import * as charts from './charts.js';

const $ = (id) => document.getElementById(id);
const PLAY_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg>';
const useF = (navigator.language || 'en-US') === 'en-US';

const state = {
  station: null,
  today: '',
  detections: [],     // today's, newest first
  hero: null,         // detection shown in the hero
  pinned: false,      // true when the user picked something other than the latest
  firstHeard: null,   // species ID -> first local date, once the history has loaded
  names: new Map(),
  period: '30',
  liveStatus: 'connecting',
  sensorsNow: null,
};

// ---------- Boot ----------

async function boot() {
  const id = currentStationId();
  if (!id) return showPicker();
  try {
    await openStation(id);
  } catch (e) {
    const missing = /No station with ID/.test(e.message);
    showError(missing
      ? `BirdWeather has no station with ID ${id}. Search for one below.`
      : `Couldn't reach BirdWeather to load station ${id}. Check the connection and reload the page. ${e.message}`);
    // Keep the saved station through a network hiccup; drop it only if it doesn't exist.
    if (missing) forgetStation();
    $('change-station').hidden = missing;
    showPicker();
  }
}

window.addEventListener('hashchange', () => location.reload());

$('change-station').addEventListener('click', () => {
  forgetStation();
  location.reload();
});

// ---------- Station picker ----------

function showPicker() {
  $('picker').hidden = false;
  $('yard').hidden = true;
  $('picker-input').focus();
  const status = (text) => { $('map-status').textContent = text; };
  import('./map.js')
    .then(async ({ showStationMap, nearMe }) => {
      const map = await showStationMap($('station-map'), { onOpen: selectStation, onStatus: status });
      if (!map) return;
      const btn = $('near-me');
      btn.hidden = false;
      btn.addEventListener('click', () => nearMe(map, status));
    })
    .catch((e) => {
      status(`The map couldn't load. Search by name above instead. (${e.message})`);
      $('station-map').hidden = true;
    });
}

$('picker-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const text = $('picker-input').value;
  const id = parseStationInput(text);
  if (id) return selectStation(id);
  const msg = $('picker-message');
  const list = $('picker-results');
  msg.textContent = 'Searching';
  list.innerHTML = '';
  try {
    const found = await searchStations(text.trim());
    msg.textContent = found.length ? `${found.length} station${found.length === 1 ? '' : 's'} found` : 'No stations match that name. Try part of the name, or paste the station link.';
    for (const s of found) {
      const li = document.createElement('li');
      const b = document.createElement('button');
      b.type = 'button';
      b.innerHTML = `<span></span><span class="where"></span>`;
      b.children[0].textContent = s.name.replace(/\s+/g, ' ');
      b.children[1].textContent = [s.state, s.country].filter(Boolean).join(', ') || (s.type || '').toUpperCase();
      b.addEventListener('click', () => selectStation(s.id));
      li.appendChild(b);
      list.appendChild(li);
    }
  } catch (err) {
    msg.textContent = `Search failed: ${err.message}`;
  }
});

// ---------- Station ----------

async function openStation(id) {
  const station = await fetchStation(id);
  state.station = station;
  state.today = localDate(new Date(), station.timezone);
  const name = station.name.replace(/\s+/g, ' ').trim();
  document.title = `${name} birds`;
  $('station-name').textContent = name;
  $('change-station').hidden = false;
  $('bw-link').href = `https://app.birdweather.com/stations/${station.id}`;
  $('picker').hidden = true;
  $('yard').hidden = false;

  renderStatus();
  await loadToday();
  loadSky();
  loadSensorsNow();
  loadExplore();

  watchStation(station.id, onIncoming, (s) => { state.liveStatus = s; renderStatus(); });
  setInterval(tick, 30_000);
  setInterval(loadSensorsNow, 120_000);
  setInterval(loadSky, 600_000);
}

// Two days of light, so today's colors are judged against a full day even in the early morning.
async function loadSky() {
  const s = state.station;
  try {
    state.sky = skyDays(await fetchLight(s.id, 2), s.timezone);
  } catch {
    state.sky = null;
  }
  renderTimeline();
}

async function loadToday() {
  const s = state.station;
  state.detections = await fetchDetections(s.id, state.today, state.today, s.timezone);
  if (!state.detections.length) {
    // Nothing yet today: show the most recent bird ever heard here.
    const latest = await fetchLatestDetections(s.id, 1);
    setHero(latest[0] || null, { pinned: false });
  } else {
    setHero(state.detections[0], { pinned: false });
  }
  renderToday();
}

function tick() {
  const s = state.station;
  const nowDate = localDate(new Date(), s.timezone);
  if (nowDate !== state.today) {
    state.today = nowDate;
    loadToday();
    loadExplore();
    return;
  }
  renderStatus();
  renderHeroMeta();
  renderToday();
}

function onIncoming(incoming) {
  const s = state.station;
  const todays = incoming.filter((d) => localDate(new Date(d.timestamp), s.timezone) === state.today);
  const { list, fresh } = mergeDetections(state.detections, todays);
  if (!fresh.length) return;
  state.detections = list;
  if (!state.pinned) setHero(list[0], { pinned: false, animate: true });
  renderToday();
  renderStatus();
}

// ---------- Status line ----------

function renderStatus() {
  const s = state.station;
  const el = $('status');
  el.innerHTML = '';
  const live = document.createElement('span');
  live.className = `live${state.liveStatus === 'live' ? ' on' : ''}`;
  live.innerHTML = '<span class="dot" aria-hidden="true"></span><span></span>';
  const last = state.detections[0] || state.hero;
  const lastText = last ? `last bird ${ago(new Date(last.timestamp))}` : 'no birds yet';
  live.lastChild.textContent = state.liveStatus === 'live' ? `Listening live, ${lastText}` : `Checking every minute, ${lastText}`;
  el.appendChild(live);
  const env = state.sensorsNow?.environment;
  if (env) {
    const t = useF ? `${Math.round(env.temperature * 9 / 5 + 32)}°F` : `${env.temperature.toFixed(1)}°C`;
    const span = document.createElement('span');
    span.textContent = `${t} in the yard, ${Math.round(env.humidity)}% humidity`;
    el.appendChild(span);
  }
  if (s.timezone !== Intl.DateTimeFormat().resolvedOptions().timeZone) {
    const tz = document.createElement('span');
    tz.textContent = `Times shown in ${s.timezone.replace('_', ' ')}`;
    el.appendChild(tz);
  }
}

async function loadSensorsNow() {
  try {
    state.sensorsNow = await fetchSensorsNow(state.station.id);
    renderStatus();
  } catch { /* not every station has sensors */ }
}

// ---------- Hero ----------

let heroClip = null;
let heroLoadToken = 0;

function setHero(det, { pinned, animate = false } = {}) {
  state.hero = det;
  state.pinned = pinned;
  const hero = document.querySelector('.hero');
  $('hero-back').hidden = !pinned;
  if (!det) {
    $('hero-name').textContent = 'Waiting for the first bird';
    $('hero-sci').textContent = '';
    $('hero-meta').textContent = 'Detections show up here as soon as the station hears one.';
    $('hero-photo').removeAttribute('src');
    return;
  }
  const sp = det.species;
  const heroLink = document.createElement('a');
  heroLink.href = birdLink(sp.id);
  heroLink.textContent = sp.commonName;
  $('hero-name').replaceChildren(heroLink);
  $('hero-sci').textContent = sp.scientificName;
  const img = $('hero-photo');
  img.src = sp.imageUrl || sp.thumbnailUrl || '';
  img.alt = sp.commonName;
  img.title = sp.imageCredit ? `Photo: ${sp.imageCredit}` : '';
  renderHeroMeta();
  if (animate) {
    hero.classList.remove('swap');
    void hero.offsetWidth;
    hero.classList.add('swap');
  }
  loadSonogram(det);
}

function renderHeroMeta() {
  const det = state.hero;
  if (!det) return;
  const t = new Date(det.timestamp);
  const fresh = Date.now() - t < 30 * 60000;
  $('hero-label').textContent = state.pinned ? 'Playing' : fresh ? 'Just heard' : 'Last heard';
  const meta = $('hero-meta');
  meta.innerHTML = '';
  const when = localDate(t, state.station.timezone) === state.today
    ? `${formatClock(t, state.station.timezone)}, ${ago(t)}`
    : `${formatDay(localDate(t, state.station.timezone))} at ${formatClock(t, state.station.timezone)}`;
  const conf = `${Math.round((det.confidence ?? 0) * 100)}% confident`;
  const links = document.createElement('span');
  if (det.species.wikipediaUrl || det.species.ebirdUrl) {
    const a = document.createElement('a');
    a.href = det.species.ebirdUrl || det.species.wikipediaUrl;
    a.rel = 'noopener';
    a.target = '_blank';
    const about = `About this ${det.species.classification === 'bat' ? 'bat' : 'bird'}`;
    a.textContent = det.species.ebirdUrl ? `${about} on eBird` : about;
    links.appendChild(a);
  }
  for (const text of [when, conf]) {
    const s = document.createElement('span');
    s.textContent = text;
    meta.appendChild(s);
  }
  if (links.childNodes.length) meta.appendChild(links);
}

$('hero-back').addEventListener('click', () => {
  stopPlayback();
  setPlaying(false);
  setHero(state.detections[0] || state.hero, { pinned: false, animate: true });
});

function sonoColors() {
  const cs = getComputedStyle(document.documentElement);
  const rgb = (v) => cs.getPropertyValue(v).split(',').map((x) => Number(x.trim()));
  return { ink: rgb('--sono-ink'), paper: rgb('--sono-paper') };
}

const formatHz = (hz) => (hz < 1000 ? `${hz} Hz` : `${hz / 1000} kHz`);

async function loadSonogram(det) {
  const token = ++heroLoadToken;
  const frame = $('sono-frame');
  const sc = det.soundscape;
  heroClip = null;
  stopPlayback();
  setPlaying(false);
  $('sono-head').style.display = 'none';
  if (!sc?.url) {
    $('sono-window').style.display = 'none';
    $('sono-note').textContent = 'This detection has no recording.';
    return;
  }
  frame.classList.add('loading');
  try {
    const clip = await loadClip(sc.url);
    if (token !== heroLoadToken) return;
    heroClip = clip;
    drawSonogram($('sono'), clip, sonoColors());
    placeWindow($('sono-window'), sc, clip.duration);
    const { minHz, maxHz } = sonogramRange(clip);
    $('sono-top').textContent = formatHz(maxHz);
    $('sono-bottom').textContent = formatHz(minHz);
    $('sono-note').textContent = clip.ultrasonic
      ? 'Bats call too high for us to hear, so this is shifted down in pitch. Tap anywhere to play from there.'
      : 'The shaded band is the part BirdNET identified. Tap anywhere to play from there.';
  } catch (e) {
    if (token !== heroLoadToken) return;
    $('sono-note').textContent = `Couldn't load the recording: ${e.message}`;
  } finally {
    if (token === heroLoadToken) frame.classList.remove('loading');
  }
}

function setPlaying(on) {
  $('play').classList.toggle('playing', on);
  $('play').setAttribute('aria-label', on ? 'Stop' : 'Play the call');
  if (!on) $('sono-head').style.display = 'none';
}

function playHero(start, end) {
  if (!heroClip) return;
  const head = $('sono-head');
  head.style.display = 'block';
  setPlaying(true);
  play(heroClip, {
    start, end,
    onProgress: (f) => { head.style.left = `${f * 100}%`; },
    onEnd: () => setPlaying(false),
  });
}

$('play').addEventListener('click', () => {
  unlockAudio();
  if ($('play').classList.contains('playing')) {
    stopPlayback();
    setPlaying(false);
    return;
  }
  const sc = state.hero?.soundscape;
  if (!sc || !heroClip) return;
  const { start, end } = playSpan(sc, heroClip.duration);
  playHero(start, end);
});

$('sono-frame').addEventListener('click', (e) => {
  unlockAudio();
  if (!heroClip) return;
  const r = e.currentTarget.getBoundingClientRect();
  playHero(((e.clientX - r.left) / r.width) * heroClip.duration, heroClip.duration);
});

function pick(det) {
  unlockAudio();
  setHero(det, { pinned: det.id !== state.detections[0]?.id, animate: true });
  const hero = document.querySelector('.hero');
  const r = hero.getBoundingClientRect();
  if (r.bottom < 80 || r.top > window.innerHeight) hero.scrollIntoView({ behavior: 'smooth', block: 'start' });
  // Play as soon as the clip is decoded.
  const wanted = det.id;
  const wait = setInterval(() => {
    if (state.hero?.id !== wanted) return clearInterval(wait);
    if (heroClip) {
      clearInterval(wait);
      const { start, end } = playSpan(det.soundscape, heroClip.duration);
      playHero(start, end);
    }
  }, 100);
  setTimeout(() => clearInterval(wait), 15000);
}

window.addEventListener('resize', debounce(() => {
  if (heroClip) drawSonogram($('sono'), heroClip, sonoColors());
  renderTimeline();
  renderExplore();
}, 200));

matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
  if (heroClip) drawSonogram($('sono'), heroClip, sonoColors());
  renderTimeline();
  renderExplore();
});

// ---------- Today ----------

function isNewSpecies(speciesId) {
  const s = state.station;
  if (!state.firstHeard || !s.earliestDetectionAt) return false;
  // In a station's first few days nearly everything is new, which says nothing.
  if (daysBetween(localDate(new Date(s.earliestDetectionAt), s.timezone), state.today) < 3) return false;
  const first = state.firstHeard.get(String(speciesId));
  return !first || first === state.today;
}

const TODAY_SORT_KEY = 'birdweather-yard:today-sort';
let todaySort = localStorage.getItem(TODAY_SORT_KEY) === 'latest' ? 'latest' : 'count';
document.querySelector(`#today-sort input[value="${todaySort}"]`).checked = true;
$('today-sort').addEventListener('change', (e) => {
  todaySort = e.target.value;
  localStorage.setItem(TODAY_SORT_KEY, todaySort);
  renderToday();
});

function renderToday() {
  const s = state.station;
  const sum = summarizeSpecies(state.detections);
  const total = state.detections.length;
  $('today-summary').textContent = total
    ? `${sum.length} species and ${total.toLocaleString()} detections since midnight.`
    : 'Nothing heard yet today.';

  const list = $('species-list');
  list.innerHTML = '';
  const max = Math.max(1, ...sum.map((r) => r.count));
  for (const row of sortSpecies(sum, todaySort)) {
    const li = document.createElement('li');
    li.className = 'species-row';
    const img = document.createElement('img');
    img.src = row.species.thumbnailUrl || row.species.imageUrl || '';
    img.alt = '';
    img.loading = 'lazy';
    if (row.species.imageCredit) img.title = `Photo: ${row.species.imageCredit}`;
    const text = document.createElement('div');
    const name = document.createElement('div');
    name.className = 'species-name';
    const link = document.createElement('a');
    link.href = birdLink(row.species.id);
    link.textContent = row.species.commonName;
    name.appendChild(link);
    const sub = document.createElement('div');
    sub.className = 'species-sub';
    sub.textContent = row.count === 1
      ? `Heard at ${formatClock(row.last, s.timezone)}`
      : `First ${formatClock(row.first, s.timezone)}, last ${formatClock(row.last, s.timezone)}`;
    if (isNewSpecies(row.species.id)) {
      const n = document.createElement('span');
      n.className = 'species-new';
      n.textContent = ' First time heard here';
      sub.append('.', n);
    }
    text.append(name, sub);
    const count = document.createElement('div');
    count.className = 'species-count';
    count.innerHTML = `<span class="bar" aria-hidden="true" style="width:${Math.max(4, (row.count / max) * 90)}px"></span><span class="n">${row.count}<span class="visually-hidden"> detections</span></span>`;
    const btn = document.createElement('button');
    btn.className = 'row-play';
    btn.type = 'button';
    btn.innerHTML = PLAY_ICON;
    btn.setAttribute('aria-label', `Play the clearest ${row.species.commonName} call today`);
    btn.addEventListener('click', () => pick(row.best));
    li.append(img, text, count, btn);
    list.appendChild(li);
  }
  renderTimeline(sum);
}

function renderTimeline(sum = summarizeSpecies(state.detections)) {
  const s = state.station;
  if (!s) return;
  const el = $('timeline');
  if (!sum.length) {
    el.innerHTML = '<p class="empty">The timeline fills in as birds are heard.</p>';
    $('timeline-table').innerHTML = '';
    return;
  }
  const hours = withLocalHours(state.detections, s.timezone);
  const lanes = sum.map((row) => ({
    species: row.species,
    points: hours.filter((x) => x.d.species.id === row.species.id)
      .map((x) => ({ h: x.h, d: x.d, label: formatClock(new Date(x.d.timestamp), s.timezone) })),
  }));
  let sun = null;
  if (s.coords) {
    const st = sunTimes(new Date(`${state.today}T18:00:00Z`), s.coords.lat, s.coords.lon);
    if (st.sunrise) sun = { rise: localParts(st.sunrise, s.timezone).hours, set: localParts(st.sunset, s.timezone).hours };
  }
  const skyToday = state.sky?.days.find((d) => d.date === state.today);
  const sky = skyToday && { ...state.sky, cells: skyToday.cells };
  charts.timeline(el, { lanes, now: localParts(new Date(), s.timezone).hours, sun, sky, onPick: pick });
  charts.table($('timeline-table'), {
    caption: 'Every detection today, newest first',
    columns: [
      { label: 'Time', value: (d) => formatClock(new Date(d.timestamp), s.timezone) },
      { label: 'Species', value: (d) => d.species.commonName },
      { label: 'Confidence', numeric: true, value: (d) => `${Math.round((d.confidence ?? 0) * 100)}%` },
    ],
    rows: state.detections,
  });
}

// ---------- Over time ----------

const explore = { heatmap: null, timeOfDay: null, allTime: null, allTimeDay: null, sensors: null, range: null, sensorDays: 1 };

document.querySelectorAll('input[name="period"]').forEach((r) => r.addEventListener('change', (e) => {
  state.period = e.target.value;
  loadExplore();
}));

function periodRange() {
  const s = state.station;
  const startAll = s.earliestDetectionAt ? localDate(new Date(s.earliestDetectionAt), s.timezone) : state.today;
  if (state.period === 'all') return { from: startAll, to: state.today };
  const from = addDays(state.today, -(Number(state.period) - 1));
  return { from: from < startAll ? startAll : from, to: state.today };
}

// How many heatmap columns fit, at 3px or more each.
function heatmapFit() {
  const w = $('heatmap').clientWidth;
  return Math.max(1, Math.floor((w - (w < 560 ? 112 : 168) - 8) / 3));
}

const columnCounts = new Map();
async function loadHeatmap(range) {
  const { id, timezone } = state.station;
  const { today } = state;
  const { unit, columns } = heatmapColumns(range, heatmapFit());
  const key = (c) => `${id} ${c.from} ${c.to}`;
  const missing = columns.filter((c) => !columnCounts.has(key(c)));
  const got = new Map();
  const counts = await fetchSpeciesCounts(id, missing.map((c) => ({ ...c, timezone })));
  missing.forEach((c, i) => {
    got.set(key(c), counts[i]);
    if (c.to < today) columnCounts.set(key(c), counts[i]);
  });
  return { unit, columns: columns.map((c) => ({ date: c.from, counts: columnCounts.get(key(c)) || got.get(key(c)) })) };
}

// speciesId -> the first local date it was heard. The daily counts give the UTC day; what was heard in
// that day before the station's midnight belongs to the earlier local date.
async function loadFirstHeard(allTime) {
  const { id, timezone } = state.station;
  const first = firstUtcDates(allTime.dailyDetectionCounts);
  const splits = [...new Set(first.values())].map((date) => ({ date, ...splitUtcDay(date, timezone) }));
  const early = splits.filter((x) => x.midnight > x.start);
  const counts = await fetchSpeciesCounts(id, early.map((x) => ({
    from: new Date(x.start).toISOString(), to: new Date(x.midnight - 1000).toISOString(),
  })));
  const heardEarly = new Map(early.map((x, i) => [x.date, new Set(counts[i].map((c) => String(c.speciesId)))]));
  const byDate = new Map(splits.map((x) => [x.date, x]));
  return new Map([...first].map(([species, date]) => {
    const { before, after } = byDate.get(date);
    return [species, heardEarly.get(date)?.has(species) ? before : after];
  }));
}

async function loadAllTime(period) {
  const allTime = await fetchAllTime(state.station.id, period);
  return { ...allTime, firstHeard: await loadFirstHeard(allTime) };
}

let exploreToken = 0;
async function loadExplore() {
  const s = state.station;
  const token = ++exploreToken;
  document.querySelectorAll('.explore .block').forEach((b) => b.classList.add('busy'));
  const range = periodRange();
  const tz = s.timezone;
  const startAll = s.earliestDetectionAt ? localDate(new Date(s.earliestDetectionAt), tz) : state.today;
  const sensorDays = Math.min(7, daysBetween(range.from, range.to) + 1);
  try {
    const [heatmap, timeOfDay, allTime, sensors] = await Promise.all([
      loadHeatmap(range),
      fetchTimeOfDayCounts(s.id, { from: range.from, to: range.to, timezone: tz }),
      explore.allTime && explore.allTimeDay === state.today
        ? explore.allTime
        : loadAllTime({ from: startAll, to: state.today, timezone: tz }),
      fetchSensorHistory(s.id, sensorDays).catch(() => null),
    ]);
    if (token !== exploreToken) return;
    Object.assign(explore, { heatmap, timeOfDay, allTime, allTimeDay: state.today, sensors, range, sensorDays });
    state.firstHeard = allTime.firstHeard;
    for (const t of allTime.topSpecies) state.names.set(String(t.speciesId), t.species.commonName);
    renderExplore();
    renderToday();
  } catch (e) {
    if (token === exploreToken) showError(`Couldn't load history. ${e.message}`);
  } finally {
    if (token === exploreToken) document.querySelectorAll('.explore .block').forEach((b) => b.classList.remove('busy'));
  }
}

function renderExplore() {
  if (!explore.heatmap) return;
  renderHeatmap();
  renderSongClock();
  renderSensors();
  renderLifeList();
}

function renderHeatmap() {
  const { heatmap: { unit, columns: all }, range } = explore;
  // The counts can include sounds BirdWeather leaves out of its species lists; they have no name here.
  const columns = all.map((c) => ({ ...c, counts: c.counts.filter((x) => state.names.has(String(x.speciesId))) }));
  const days = daysBetween(range.from, range.to) + 1;
  const matrix = heatmapMatrix(columns, columns.map((c) => c.date), { maxRows: 25 });
  const monthName = (d) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' });
  matrix.label = (ci) => (unit === 'day' ? formatDay(matrix.dates[ci]) : unit === 'week' ? `Week of ${formatDay(matrix.dates[ci])}` : monthName(matrix.dates[ci]));
  matrix.tick = (ci) => (unit === 'month' ? monthName(matrix.dates[ci]) : formatDay(matrix.dates[ci]));
  const totalSpecies = matrix.rows.length + matrix.hiddenRows;
  $('heatmap-note').textContent = matrix.rows.length
    ? `${totalSpecies} species over ${days.toLocaleString()} day${days === 1 ? '' : 's'}${matrix.hiddenRows ? `, showing the ${matrix.rows.length} heard most` : ''}.`
    : 'No detections in this range yet.';
  if (!matrix.rows.length) {
    $('heatmap').innerHTML = '';
    $('heatmap-legend').innerHTML = '';
    $('heatmap-table').innerHTML = '';
    return;
  }
  const { max, ramp, color } = charts.heatmap($('heatmap'), { matrix, names: state.names });
  const legend = $('heatmap-legend');
  legend.innerHTML = `<span>Detections per ${unit}</span>`;
  const zero = document.createElement('span');
  zero.innerHTML = `<span class="swatch" style="background:var(--seq-0)"></span> 0`;
  legend.appendChild(zero);
  ramp.forEach((c) => {
    const [lo, hi] = color.invertExtent(c);
    if (lo > max) return;
    const item = document.createElement('span');
    item.innerHTML = `<span class="swatch" style="background:${c}"></span> ${Math.ceil(lo).toLocaleString()}${Math.floor(hi) > Math.ceil(lo) ? `–${Math.floor(hi).toLocaleString()}` : ''}`;
    legend.appendChild(item);
  });
  charts.table($('heatmap-table'), {
    columns: [
      { label: 'Species', value: (r) => state.names.get(r.id) || r.id },
      ...matrix.dates.map((d, i) => ({ label: matrix.label(i), numeric: true, value: (r) => r.values[i] })),
    ],
    rows: matrix.rows.map((id, i) => ({ id, values: matrix.values[i] })),
  });
}

function renderSongClock() {
  const tod = explore.timeOfDay.filter((t) => state.names.has(String(t.speciesId))).sort((a, b) => b.count - a.count).slice(0, 12);
  const species = tod.map((t) => {
    const byKey = new Map(t.bins.map((b) => [b.key, b.count]));
    return {
      name: state.names.get(String(t.speciesId)) || `Species ${t.speciesId}`,
      total: t.count,
      bins: Array.from({ length: 48 }, (_, i) => ({ key: i / 2, count: byKey.get(i / 2) || 0 })),
    };
  });
  if (!species.length) {
    $('songclock').innerHTML = '<p class="empty">No detections in this range yet.</p>';
    $('songclock-table').innerHTML = '';
    return;
  }
  charts.songClock($('songclock'), { species });
  charts.table($('songclock-table'), {
    columns: [
      { label: 'Species', value: (s) => s.name },
      { label: 'Detections', numeric: true, value: (s) => s.total },
      { label: 'Busiest half hour', value: (s) => { const b = s.bins.reduce((a, c) => (c.count > a.count ? c : a)); return `${formatHour(b.key)}${b.key % 1 ? ':30' : ''}`; } },
    ],
    rows: species,
  });
}

function renderSensors() {
  const s = state.station;
  const { sensors, sensorDays } = explore;
  const end = new Date();
  const since = s.earliestDetectionAt ? new Date(s.earliestDetectionAt) : 0;
  const start = new Date(Math.max(end - sensorDays * 86400000, since - 3600000));
  const bucket = sensorDays <= 1 ? 15 : sensorDays <= 3 ? 30 : 60;
  $('sensors-note').textContent = `${sensorDays === 1 ? 'The last 24 hours' : `The last ${sensorDays} days`}.`;
  const env = sensors?.environment || [];
  const hourly = sensors?.hourly || [];
  const light = sensors?.light || [];
  if (!env.length && !hourly.length && !light.length) {
    $('sensors-note').textContent = 'This station doesn\'t report sensor readings.';
    $('sensors').innerHTML = '';
    $('sensors-table').innerHTML = '';
    return;
  }
  const panels = [];
  if (hourly.length) panels.push(
    {
      label: 'Birds heard per hour', bars: true, bucketMs: 3600000,
      points: hourlySeries(hourly, start, end),
      format: (v) => `${Math.round(v)} detection${Math.round(v) === 1 ? '' : 's'}`, tick: (v) => v,
      summary: (pts) => `${pts.reduce((a, p) => a + p.v, 0).toLocaleString()} in all`,
    },
  );
  if (env.length) {
    const toT = (c) => (useF ? c * 9 / 5 + 32 : c);
    panels.push(
      { label: 'Temperature', points: bucketSeries(env, 'temperature', bucket).map((p) => ({ ...p, v: toT(p.v) })), format: (v) => `${v.toFixed(1)}°${useF ? 'F' : 'C'}`, tick: (v) => `${v}°` },
      { label: 'Humidity', points: bucketSeries(env, 'humidity', bucket), format: (v) => `${Math.round(v)}%`, tick: (v) => `${v}%` },
      { label: 'Background noise', points: bucketSeries(env, 'soundPressureLevel', bucket), format: (v) => `${Math.round(v)} dB`, tick: (v) => v },
    );
  }
  if (light.length) {
    panels.push({ label: 'Light level', points: bucketSeries(light, 'clear', bucket), format: (v) => Math.round(v).toLocaleString(), tick: (v) => (v >= 1000 ? `${v / 1000}k` : v) });
  }
  charts.multiples($('sensors'), { panels, domain: [start, end], timeZone: s.timezone });
  const rows = panels[0].points.map((p, i) => ({ t: p.t, values: panels.map((pn) => pn.points[i]?.v) }));
  charts.table($('sensors-table'), {
    columns: [
      { label: 'Time', value: (r) => new Intl.DateTimeFormat('en-US', { timeZone: s.timezone, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(r.t) },
      ...panels.map((p, j) => ({ label: p.label, numeric: true, value: (r) => (r.values[j] == null ? '' : p.format(r.values[j])) })),
    ],
    rows: [...rows].reverse(),
  });
}

let lifeSort = { key: 'count', dir: -1 };
function renderLifeList() {
  const { allTime } = explore;
  const rows = allTime.topSpecies.map((t) => ({
    name: t.species.commonName,
    sci: t.species.scientificName,
    url: birdLink(t.speciesId),
    count: t.count,
    first: state.firstHeard.get(String(t.speciesId)) || '',
  }));
  const s = state.station;
  const since = s.earliestDetectionAt ? formatDay(localDate(new Date(s.earliestDetectionAt), s.timezone)) : '';
  $('life-note').textContent = `${rows.length} species heard here${since ? ` since ${since}` : ''}.`;
  rows.sort((a, b) => {
    const k = lifeSort.key;
    return (a[k] > b[k] ? 1 : a[k] < b[k] ? -1 : 0) * lifeSort.dir;
  });
  const el = $('life');
  el.innerHTML = '';
  const t = document.createElement('table');
  const head = t.createTHead().insertRow();
  const cols = [
    { key: 'name', label: 'Species' },
    { key: 'sci', label: 'Scientific name' },
    { key: 'first', label: 'First heard' },
    { key: 'count', label: 'Detections', numeric: true },
  ];
  for (const c of cols) {
    const th = document.createElement('th');
    if (c.numeric) th.className = 'num';
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = c.label + (lifeSort.key === c.key ? (lifeSort.dir > 0 ? ' ↑' : ' ↓') : '');
    th.setAttribute('aria-sort', lifeSort.key === c.key ? (lifeSort.dir > 0 ? 'ascending' : 'descending') : 'none');
    b.addEventListener('click', () => {
      lifeSort = { key: c.key, dir: lifeSort.key === c.key ? -lifeSort.dir : c.numeric || c.key === 'first' ? -1 : 1 };
      renderLifeList();
    });
    th.appendChild(b);
    head.appendChild(th);
  }
  const body = t.createTBody();
  for (const r of rows) {
    const tr = body.insertRow();
    const nameCell = tr.insertCell();
    if (r.url) {
      const a = document.createElement('a');
      a.href = r.url;
      a.textContent = r.name;
      nameCell.appendChild(a);
    } else {
      nameCell.textContent = r.name;
    }
    const sci = tr.insertCell();
    sci.textContent = r.sci;
    sci.style.fontStyle = 'italic';
    tr.insertCell().textContent = r.first ? formatDay(r.first) : '';
    const n = tr.insertCell();
    n.className = 'num';
    n.textContent = r.count.toLocaleString();
  }
  el.appendChild(t);
}

// ---------- Utilities ----------

function showError(msg) {
  const el = $('error');
  el.textContent = msg;
  el.hidden = false;
}

function debounce(fn, ms) {
  let t;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}

setupBirdSearch();
boot();
