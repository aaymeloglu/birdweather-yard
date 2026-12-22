// Station map for the picker. Leaflet loads only when the picker is shown.
import { fetchActiveStations, fetchStationSummary } from './api.js';
import { stationLink } from './station.js';
import { nearestLongitude } from './data.js';

const LEAFLET = 'https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/';
const SRI = {
  js: 'sha384-cxOPjt7s7Iz04uaHJceBmS+qpjv2JkIHNVcuOrM+YHwZOmJGBXI00mdUXEq65HTH',
  css: 'sha384-sHL9NAb7lN7rfvG5lfHpm643Xkcjzp4jFvuavGOndn6pjVqS6ny56CAt3nsEVT4H',
};

let leafletPromise = null;
export function loadLeaflet() {
  leafletPromise ||= new Promise((resolve, reject) => {
    const css = document.createElement('link');
    css.rel = 'stylesheet';
    css.href = `${LEAFLET}leaflet.css`;
    css.integrity = SRI.css;
    css.crossOrigin = 'anonymous';
    document.head.appendChild(css);
    const js = document.createElement('script');
    js.src = `${LEAFLET}leaflet.js`;
    js.integrity = SRI.js;
    js.crossOrigin = 'anonymous';
    js.onload = () => resolve(window.L);
    js.onerror = () => reject(new Error('The map library did not load'));
    document.head.appendChild(js);
  });
  return leafletPromise;
}

const TYPE_NAMES = { puc: 'PUC', birdnetpi: 'BirdNET-Pi', stream_audio: 'Audio stream', stream_youtube: 'YouTube stream' };

function cssVar(name) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

// OpenStreetMap's own tiles need no key; CSS tones them down to match the page.
export function tiles(L) {
  return L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 18,
    referrerPolicy: 'strict-origin-when-cross-origin',
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
  });
}

export const stationName = (s) => (s.name || '').replace(/\s+/g, ' ').trim() || `Station ${s.id}`;

// "BirdNET-Pi in Texas, United States"
function describe(s) {
  const where = [s.state, s.country].filter(Boolean).join(', ');
  return [TYPE_NAMES[s.type] || s.type, where].filter(Boolean).join(' in ');
}

// Popup content is built from DOM nodes: station names are written by their owners.
// `fill` gets the popup's two lines of text to complete once its data arrives.
export function popupBody(station, { href, onOpen, loading, fill }, relayout) {
  const box = document.createElement('div');
  box.className = 'map-pop';
  const name = document.createElement('strong');
  name.className = 'map-pop-name';
  name.textContent = stationName(station);
  const sub = document.createElement('div');
  sub.className = 'map-pop-sub';
  sub.textContent = describe(station);
  const today = document.createElement('div');
  today.className = 'map-pop-today';
  today.textContent = loading;
  // A real link, so Cmd/Ctrl-click and middle-click open the station in a new tab.
  const open = document.createElement('a');
  open.className = 'map-pop-open';
  open.href = href;
  open.textContent = 'Open this station';
  if (onOpen) {
    open.addEventListener('click', (e) => {
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      e.preventDefault();
      onOpen(station.id);
    });
  }
  box.append(name, sub, today, open);
  fill({ sub, today }).finally(relayout);
  return box;
}

async function fillToday(id, { sub, today }) {
  try {
    const s = await fetchStationSummary(id);
    sub.textContent = describe(s);
    const c = s.counts;
    if (!c?.detections) {
      today.textContent = 'No birds in the last 24 hours.';
      return;
    }
    today.textContent = `${c.species} species, ${c.detections.toLocaleString()} detections in the last 24 hours`;
    if (s.topSpecies?.length) {
      const list = document.createElement('ul');
      list.className = 'map-pop-top';
      for (const t of s.topSpecies) {
        const li = document.createElement('li');
        li.textContent = `${t.species.commonName} (${t.count.toLocaleString()})`;
        list.appendChild(li);
      }
      today.after(list);
    }
  } catch {
    today.textContent = 'Couldn’t load today’s birds.';
  }
}

// Opens a dot's popup while the mouse rests on it. It stays while the mouse is on the dot or in the popup;
// a click keeps it open.
function hoverPopups(map) {
  const OPEN_MS = 120; // long enough that sweeping across dots doesn't open (and fetch) each one
  const CLOSE_MS = 250; // long enough to get from the dot into the popup
  const TIP = 13; // from the dot's center to the popup's edge
  const EDGE = 8;
  const canHover = matchMedia('(hover: hover)');
  let shown = null; // the dot whose popup the mouse opened
  let kept = null; // the dot whose popup a click opened or kept
  let timer = null;
  const wait = (fn, ms) => { clearTimeout(timer); timer = setTimeout(fn, ms); };
  const stay = () => clearTimeout(timer);
  const close = () => { stay(); shown?.closePopup(); };
  const closeSoon = () => { if (shown) wait(close, CLOSE_MS); else stay(); };

  // Panning would slide the dot out from under the mouse, so fit the popup around the dot instead:
  // below it when there's no room above, and shifted sideways near the map's edges.
  const place = (m) => {
    const popup = m.getPopup();
    const el = popup.getElement();
    const size = map.getSize();
    const dot = map.latLngToContainerPoint(m.getLatLng());
    const h = el.offsetHeight;
    const half = el.offsetWidth / 2;
    const below = dot.y < h + TIP + EDGE && size.y - dot.y > dot.y;
    const dx = Math.round(Math.max(half + EDGE, Math.min(size.x - half - EDGE, dot.x)) - dot.x);
    // Leaflet leaves 20px under a popup for its tip.
    popup.options.offset = [dx, below ? h + 20 + TIP : 20 - TIP];
    el.classList.toggle('map-pop-below', below);
    el.style.setProperty('--tip-shift', `${-dx}px`);
  };

  const open = (m) => {
    const popup = m.getPopup();
    popup.options.autoPan = false;
    m.openPopup();
    shown = m;
    const el = popup.getElement();
    el.onmouseenter = stay;
    el.onmouseleave = closeSoon;
    relayout(m);
  };
  const relayout = (m) => {
    const popup = m.getPopup();
    if (!popup?.isOpen()) return;
    popup.update();
    if (popup.options.autoPan) return;
    place(m);
    popup.update();
  };
  const onMoveStart = () => { if (shown) close(); else stay(); };
  map.on('movestart', onMoveStart);

  return {
    relayout,
    add(m) {
      m.on('mouseover', () => {
        if (!canHover.matches || kept) return;
        if (shown === m) stay();
        else wait(() => open(m), OPEN_MS);
      });
      m.on('mouseout', closeSoon);
      m.on('click', () => {
        stay();
        shown = null;
        kept = m;
        // Leaflet has just moved the popup to the click; put it back on the dot.
        if (!m.getPopup().options.autoPan) m.getPopup().setLatLng(m.getLatLng());
      });
      m.on('popupclose', () => {
        if (shown === m) shown = null;
        if (kept === m) kept = null;
        const popup = m.getPopup();
        popup.options.autoPan = true;
        popup.options.offset = [0, 20 - TIP];
        popup.getElement()?.classList.remove('map-pop-below');
        popup.getElement()?.style.removeProperty('--tip-shift');
      });
    },
    remove() {
      stay();
      map.off('movestart', onMoveStart);
    },
  };
}

// A tappable dot for each station (`{ id, lat, lon, ... }`). `popup(station, relayout)` builds what a tap shows.
// With `hover`, resting the mouse on a dot shows it too.
export function stationDots(L, map, stations, popup, { hover = false } = {}) {
  const hovering = hover ? hoverPopups(map) : null;
  const renderer = L.canvas({ padding: 0.5, tolerance: 6 });
  const fill = cssVar('--seq-4');
  const ring = cssVar('--surface');
  const markers = stations.map((s) => {
    const m = L.circleMarker([s.lat, s.lon], {
      renderer, radius: 4, weight: 1, color: ring, fillColor: fill, fillOpacity: 0.85,
    });
    // Leaflet calls the content function again on update(), so build the body once per opening.
    let body = null;
    m.bindPopup(() => (body ||= popup(s, () => (hovering ? hovering.relayout(m) : m.getPopup()?.update()))), { maxWidth: 260, autoPanPadding: [24, 24] });
    m.on('popupclose', () => { body = null; });
    hovering?.add(m);
    return m;
  });
  const group = L.layerGroup(markers).addTo(map);

  // Dots grow a little as you zoom in, so they stay easy to tap.
  const resize = () => {
    const r = Math.max(3, Math.min(8, map.getZoom() - 0.5));
    markers.forEach((m) => m.setRadius(r));
  };
  map.on('zoomend', resize);
  resize();

  // Leaflet draws each dot once, in the world between -180 and 180. Near the date line the view shows the
  // next copy over, so move each dot to the copy nearest the center as the map pans.
  let wrapQueued = false;
  const wrap = () => {
    wrapQueued = false;
    const c = map.getCenter().lng;
    markers.forEach((m, i) => {
      const s = stations[i];
      const lng = nearestLongitude(s.lon, c);
      if (m.getLatLng().lng !== lng) m.setLatLng([s.lat, lng]);
    });
  };
  const onMove = () => {
    if (!wrapQueued) { wrapQueued = true; requestAnimationFrame(wrap); }
  };
  map.on('move', onMove);
  wrap();

  return {
    remove() {
      hovering?.remove();
      map.off('zoomend', resize);
      map.off('move', onMove);
      group.remove();
      renderer.remove();
    },
  };
}

export async function showStationMap(el, { onOpen, onStatus }) {
  if (el.dataset.ready) return;
  el.dataset.ready = '1';
  onStatus('Loading the map');
  const [L, stations] = await Promise.all([loadLeaflet(), fetchActiveStations()]);
  const located = stations.map((s) => ({ ...s, ...s.coords })).filter((s) => Number.isFinite(s.lat) && Number.isFinite(s.lon));

  const map = L.map(el, { preferCanvas: true, worldCopyJump: true, zoomSnap: 0.5 });
  // Don't zoom out past one world's width: the tiles would repeat but each dot is drawn only once.
  const fitWorld = () => map.setMinZoom(Math.max(1, Math.log2(el.clientWidth / 256)));
  fitWorld();
  map.on('resize', fitWorld);
  map.setView([25, 0], map.getMinZoom());
  tiles(L).addTo(map);
  stationDots(L, map, located, (s, relayout) => popupBody(s, {
    href: stationLink(s.id),
    onOpen,
    loading: 'Loading today’s birds',
    fill: (els) => fillToday(s.id, els),
  }, relayout));

  onStatus(`${located.length.toLocaleString()} stations heard birds in the last 24 hours. Tap a dot to see what one is hearing.`);
  return map;
}

export function nearMe(map, onStatus, done = () => onStatus('Showing stations near you.')) {
  if (!navigator.geolocation) {
    onStatus('This browser can’t share its location. Zoom the map by hand instead.');
    return;
  }
  onStatus('Finding your location');
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      map.setView([pos.coords.latitude, pos.coords.longitude], 9, { animate: false });
      done();
    },
    () => onStatus('Location wasn’t shared. Zoom the map by hand instead.'),
    { enableHighAccuracy: false, timeout: 10000, maximumAge: 600000 },
  );
}
