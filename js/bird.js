// One bird species: where it was heard through the year, when in the day, and the best recordings.
import {
  fetchSpecies, fetchSpeciesWeek, fetchListeningStations, fetchWeekStationTotals,
  fetchTimeOfDay, fetchTopRecordings, fetchSpeciesAtStation, fetchSpeciesLastDay, fetchLastDayAtStation, fetchLastHeard,
} from './api.js';
import { currentStationId, speciesFromHash, stationLinkFromBird } from './station.js';
import { yearWeeks, weekTotals, dropIsolated } from './heat.js';
import { audioSearch, distinctClips, clearestPerVisit, localDays } from './data.js';
import { localDate, formatDay, formatStamp, ago } from './time.js';
import { placeFromStation, lookUpPlace, recordingPlace } from './place.js';
import { ArchivedClipError, loadClip, drawSonogram, placeWindow, play, playSpan, stopPlayback, unlockAudio } from './spectrogram.js';
import * as charts from './charts.js';
import { setupBirdSearch } from './birdsearch.js';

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

// ---------- Map ----------

// One map, two views: the past year as heat, or the last 24 hours as a dot for each station.
// The year goes on loading while the other view is showing, so it checks `view.name` before it touches the map.
async function renderMap(sp, weeks) {
  // Asked for before the map is ready, to save time; renderYear reports it if this fails.
  const recording = Promise.all([fetchListeningStations(), fetchWeekStationTotals(weeks)]);
  recording.catch(() => {});
  const { heatMap } = await import('./birdmap.js');
  const el = $('bird-map');
  const layer = await heatMap(el);
  let moved = false;
  const userMoved = () => { moved = true; };
  el.addEventListener('pointerdown', userMoved);
  el.addEventListener('wheel', userMoved, { passive: true });
  el.addEventListener('keydown', (e) => { if (e.key !== 'Tab') userMoved(); });

  const view = {
    name: 'year',
    // Frame the given stations, unless the visitor has already moved the map themselves.
    fit(points) { if (!moved) layer.fit(points); },
    onYear: null,
    offYear: null,
  };
  const day = lastDay(sp, layer, view, userMoved);
  const apply = () => {
    const name = document.querySelector('input[name=map-view]:checked').value;
    if (name === view.name) return;
    view.name = name;
    const year = name === 'year';
    $('year-lede').hidden = !year;
    $('year-panel').hidden = !year;
    $('day-head').hidden = year;
    if (year) {
      day.hide();
      layer.showHeat();
      view.onYear?.();
    } else {
      view.offYear?.();
      day.show();
    }
  };
  $('map-view').addEventListener('change', apply);
  apply();
  await renderYear(sp, weeks, recording, layer, view);
}

// ---------- The last 24 hours ----------

const plural = (n, one) => `${n.toLocaleString()} ${one}${n === 1 ? '' : 's'}`;

function lastDay(sp, layer, view, userMoved) {
  const REFRESH = 5 * 60000;
  let stations = null;
  let loadedAt = 0;
  let lastHeard = ''; // said when no station heard it in the last 24 hours
  const heardAt = new Map(); // station ID -> what it heard, so going back to a dot doesn't ask again
  const status = (text) => { $('day-status').textContent = text; };

  const popup = (popupBody) => (s, relayout) => popupBody(s, {
    href: stationLinkFromBird(s.id),
    loading: 'Loading',
    fill: async ({ today }) => {
      try {
        if (!heardAt.has(s.id)) heardAt.set(s.id, await fetchLastDayAtStation(sp.id, s.id));
        const { count, latest } = heardAt.get(s.id);
        if (!latest) today.textContent = 'Not heard here in the last 24 hours.';
        else if (count === 1) today.textContent = `Heard once in the last 24 hours, ${ago(latest)}.`;
        else today.textContent = `Heard ${count.toLocaleString()} times in the last 24 hours, most recently ${ago(latest)}.`;
      } catch {
        today.textContent = 'Couldn’t load what this station heard.';
      }
    },
  }, relayout);

  const draw = async () => {
    const { popupBody } = await import('./map.js');
    if (view.name === 'day') layer.showDots(stations || [], popup(popupBody));
  };

  const drawTable = async () => {
    const { stationName } = await import('./map.js');
    const place = (s) => [s.state, s.country].filter(Boolean).join(', ');
    const key = (s) => [s.country, s.state, stationName(s)].map((x) => x || '').join('\n');
    const byPlace = new Intl.Collator('en').compare;
    charts.table($('day-table'), {
      columns: [
        { label: 'Station', value: stationName, href: (s) => stationLinkFromBird(s.id) },
        { label: 'Place', value: place },
      ],
      rows: stations.map((s) => [key(s), s]).sort((a, b) => byPlace(a[0], b[0])).map(([, s]) => s),
    });
  };

  const summary = () => (stations.length
    ? `Heard at ${plural(stations.length, 'station')} in the last 24 hours. Tap a dot for details.`
    : `No station heard it in the last 24 hours.${lastHeard}`);

  // " Last heard Dec 20 in Zambezi, Namibia."
  const findLastHeard = async () => {
    const d = await fetchLastHeard(sp.id).catch(() => null);
    if (!d) return '';
    const place = placeFromStation(d) ?? await lookUpPlace(d.coords);
    return ` Last heard ${formatDay(d.timestamp.slice(0, 10))}${place ? ` in ${place}` : ''}.`;
  };

  $('near-me').addEventListener('click', async () => {
    const { nearMe } = await import('./map.js');
    nearMe(layer.map, status, () => {
      userMoved();
      if (view.name !== 'day') return;
      const n = layer.countInView(stations);
      status(n
        ? `Heard at ${plural(n, 'station')} near you in the last 24 hours. Tap a dot for details.`
        : 'No station near you heard it in the last 24 hours. Zoom out to see where it was heard.');
    });
  });

  scheme.addEventListener('change', () => { if (view.name === 'day') draw(); });

  return {
    async show() {
      if (!stations) status('Loading the last 24 hours');
      await draw();
      if (!stations || Date.now() - loadedAt > REFRESH) {
        try {
          stations = await fetchSpeciesLastDay(sp.id);
          loadedAt = Date.now();
          heardAt.clear();
          lastHeard = stations.length ? '' : await findLastHeard();
        } catch (e) {
          if (!stations) { status(`The last 24 hours didn't load: ${e.message}`); return; }
        }
        await drawTable();
        await draw();
      }
      if (view.name !== 'day') return;
      status(summary());
      $('near-me').hidden = !stations.length;
      $('day-panel').hidden = !stations.length;
      view.fit(stations);
    },
    hide() { $('day-panel').hidden = true; },
  };
}

// ---------- The past year ----------

async function renderYear(sp, weeks, recording, layer, view) {
  const frames = new Array(weeks.length).fill(null);
  const [listening, totals] = await recording;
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
    if (view.name !== 'year') return; // a hidden chart has no width to draw to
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
  let framed = frames[index];
  if (view.name === 'year') view.fit(framed);
  view.offYear = stop;
  view.onYear = () => { redrawCurve(); show(index); view.fit(framed); };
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
  framed = frames.flat().filter(Boolean);
  if (view.name === 'year') view.fit(framed);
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

// `name` is the station's; `place` is where the recording was made, or a promise of it.
function recordingItem(det, name, { place = '', onFailure } = {}) {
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
  btn.disabled = true;
  const text = document.createElement('span');
  text.className = 'sono-note';
  let caption = formatStamp(det.timestamp) + '.';
  const label = (at) => {
    const where = recordingPlace(name, at);
    btn.setAttribute('aria-label', `Play the recording from ${where}`);
    text.textContent = `${where}. ${caption}`;
  };
  let at = typeof place === 'string' ? place : '';
  label(at);
  Promise.resolve(place).then((p) => { at = p; label(at); });
  cap.append(btn, text);
  fig.append(frame, cap);
  li.appendChild(fig);

  let clip = null;
  const sc = det.soundscape;
  const draw = async () => {
    try {
      clip = await loadClip(sc.url);
      drawSonogram(canvas, clip, sonoColors());
      placeWindow(win, sc, clip.duration);
      btn.disabled = false;
    } catch (error) {
      if (onFailure) { onFailure(li, error); return; }
      caption = error instanceof ArchivedClipError ? error.message : "The recording didn't load.";
      label(at);
      li.replaceChildren(text);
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
    play(clip, {
      ...playSpan(sc, clip.duration),
      onEnd: () => { btn.classList.remove('playing'); if (playingButton === btn) playingButton = null; },
    });
  });
  return li;
}

async function renderBest(sp) {
  const list = $('best');
  const unavailable = (message) => {
    $('best-title').textContent = 'Recordings';
    const note = list.parentElement.querySelector('.lede');
    note.textContent = message;
    const url = audioSearch(sp.ebirdUrl);
    if (url) {
      const link = document.createElement('a');
      link.href = url;
      link.target = '_blank';
      link.rel = 'noopener';
      link.textContent = 'Find recordings in the Macaulay Library';
      note.append(' ', link, '.');
    }
    list.remove();
  };
  try {
    const recs = distinctClips(await fetchTopRecordings(sp.id));
    list.innerHTML = '';
    if (!recs.length) return unavailable('No recordings yet on BirdWeather.');
    // Archived files and undecodable clips can still appear in the rankings.
    const total = recs.length;
    let archived = 0;
    const onFailure = (li, error) => {
      if (error instanceof ArchivedClipError) archived++;
      if (recs.length) return li.replaceWith(next());
      li.remove();
      if (list.childElementCount) return;
      if (archived === total) {
        unavailable(total === 1 ? error.message : 'BirdWeather has archived these recordings.');
      } else {
        unavailable("Couldn't load recordings from BirdWeather.");
      }
    };
    const next = () => {
      const d = recs.shift();
      const name = (d.station?.name || '').replace(/\s+/g, ' ').trim();
      return recordingItem(d, name, { place: placeFromStation(d) ?? lookUpPlace(d.coords), onFailure });
    };
    for (let i = 0; i < 4 && recs.length; i++) list.appendChild(next());
  } catch (e) {
    unavailable("Couldn't load recordings from BirdWeather.");
  }
}

// ---------- At the remembered station ----------

async function renderMine(sp, stationId, weeks) {
  const { station, utcDays, recent, total } = await fetchSpeciesAtStation(sp.id, stationId);
  if (!station) return;
  const name = station.name.replace(/\s+/g, ' ').trim();
  const back = $('back');
  back.textContent = `Back to ${name}`;
  $('mine').hidden = false;
  $('mine-title').textContent = `At ${name}`;
  const timeZone = station.timezone || undefined;
  // With every detection in hand, count local days. A bird heard more often than that is counted by UTC day.
  const heard = total <= recent.length ? localDays(recent, timeZone) : utcDays.filter((d) => d.total > 0);
  if (!heard.length) {
    $('mine-note').textContent = 'Not heard here in the past year.';
    return;
  }
  const latest = localDate(new Date(recent[0].timestamp), timeZone);
  $('mine-note').textContent = `Heard here on ${heard.length} day${heard.length === 1 ? '' : 's'} in the past year, most recently ${formatDay(latest)}.`;
  charts.weekBars($('mine-weeks'), { weeks, values: weekTotals(weeks, heard), label: `Detections per week at ${name}` });
  const list = $('mine-recordings');
  for (const d of clearestPerVisit(recent)) list.appendChild(recordingItem(d, name));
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


function debounce(fn, ms) {
  let t;
  return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); };
}

// ---------- Start ----------

// Charts read their colors from the stylesheet when drawn, so they redraw when the color scheme changes.
const scheme = matchMedia('(prefers-color-scheme: dark)');
scheme.addEventListener('change', () => window.dispatchEvent(new Event('resize')));

async function main() {
  setupBirdSearch();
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
  renderMap(sp, weeks).catch((e) => { $('year-week').textContent = `The map couldn't load: ${e.message}`; });
  if (stationId) renderMine(sp, stationId, weeks).catch(() => {});
  renderTimeOfDay(sp).catch(() => { $('tod').innerHTML = '<p class="empty">Couldn\'t load this chart.</p>'; });
  renderBest(sp);
}

main();
