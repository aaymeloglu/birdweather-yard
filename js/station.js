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

// A "#station=<id>" link is saved, then cleared from the address bar, so copied links stay plain.
export function currentStationId() {
  const fromHash = stationFromHash(location.hash);
  if (fromHash) {
    localStorage.setItem(KEY, fromHash);
    clearHash();
    return fromHash;
  }
  return localStorage.getItem(KEY);
}

export function selectStation(id) {
  localStorage.setItem(KEY, id);
  clearHash();
  location.reload();
}

export function forgetStation() {
  localStorage.removeItem(KEY);
  clearHash();
}

function clearHash() {
  history.replaceState(null, '', location.pathname + location.search);
}
