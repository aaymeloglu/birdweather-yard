// Which station to show comes from the URL hash or localStorage, never from the code.
const KEY = 'birdweather-yard:station';

// Accepts "12345", "#station=12345", or a BirdWeather station URL.
export function parseStationInput(text) {
  if (!text) return null;
  const s = String(text).trim();
  if (/^\d+$/.test(s)) return s;
  const m = s.match(/stations\/(\d+)/) || s.match(/station=(\d+)/);
  return m ? m[1] : null;
}

export function stationFromHash(hash) {
  const params = new URLSearchParams(String(hash || '').replace(/^#/, ''));
  return parseStationInput(params.get('station'));
}

// The link for one station: the page's own address plus "#station=<id>". Anything after "#" stays in
// the browser and isn't sent to the web server.
export function stationLink(id, { pathname, search } = location) {
  return `${pathname}${search}#station=${encodeURIComponent(id)}`;
}

// The same link from a bird page, which sits beside the station page.
export const stationLinkFromBird = (id) => stationLink(id, { pathname: './', search: '' });

// A "#station=<id>" address shows that station and is remembered, so the plain address opens it next time.
// The plain address stays plain; choosing a station puts its link in the address bar to share or bookmark.
export function currentStationId() {
  const fromHash = stationFromHash(location.hash);
  if (fromHash) {
    localStorage.setItem(KEY, fromHash);
    return fromHash;
  }
  return localStorage.getItem(KEY);
}

export function selectStation(id) {
  localStorage.setItem(KEY, id);
  history.replaceState(null, '', stationLink(id));
  location.reload();
}

export function forgetStation() {
  localStorage.removeItem(KEY);
  history.replaceState(null, '', location.pathname + location.search);
}

// Species pages live at bird.html#species=<id>.
export function speciesFromHash(hash) {
  const id = new URLSearchParams(String(hash || '').replace(/^#/, '')).get('species');
  return id && /^\d+$/.test(id.trim()) ? id.trim() : null;
}

export function birdLink(id) {
  return `bird.html#species=${encodeURIComponent(id)}`;
}
