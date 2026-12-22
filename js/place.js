// Where a recording was made, in words. Stations move, and phones running the app often have no place of
// their own, but every recording carries the coordinates where it was made.
import { fetchStationsNear } from './api.js';

const MOVED_KM = 25; // beyond this from the station's present spot, its present place isn't the recording's
const NEAR_KM = 50; // how far off a station can be and still lend its place
const BORDERS = 'https://cdn.jsdelivr.net/npm/world-atlas@2.0.2/countries-50m.json';
const TOPOJSON = 'https://cdn.jsdelivr.net/npm/topojson-client@3.1.0/+esm';
const D3 = 'https://cdn.jsdelivr.net/npm/d3@7/+esm';

export function kmBetween(a, b) {
  const rad = Math.PI / 180;
  const h = Math.sin(((b.lat - a.lat) * rad) / 2) ** 2
    + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(((b.lon - a.lon) * rad) / 2) ** 2;
  return 12742 * Math.asin(Math.min(1, Math.sqrt(h)));
}

const inWords = (s) => [s?.state, s?.country].filter(Boolean).join(', ');

// Some stations are named for their location, e.g. "Laikipia, Kenya".
export function recordingPlace(name, place) {
  const station = name.toLowerCase();
  const location = place.toLowerCase();
  if (station === location || station.endsWith(`, ${location}`)) return name || 'Unknown station';
  return [name, place].filter(Boolean).join(', ');
}

// "Texas, United States" when the station's own place holds for this recording, or null when it has to be
// looked up from the coordinates.
export function placeFromStation({ coords, station }) {
  const place = inWords(station);
  if (!coords) return place;
  if (!place || (station.coords && kmBetween(coords, station.coords) > MOVED_KM)) return null;
  return place;
}

let borders = null;
async function countryAt({ lat, lon }) {
  borders ||= Promise.all([import(D3), import(TOPOJSON), fetch(BORDERS).then((r) => r.json())])
    .catch((e) => { borders = null; throw e; });
  const [d3, topojson, world] = await borders;
  const hit = topojson.feature(world, world.objects.countries).features.find((f) => d3.geoContains(f, [lon, lat]));
  return hit?.properties.name.replace('United States of America', 'United States') || '';
}

// The state and country of the nearest station, or just the country when none is close. '' if neither is known.
export async function lookUpPlace(coords) {
  const near = await fetchStationsNear(coords, NEAR_KM).catch(() => []);
  const closest = near
    .filter((s) => s?.coords && s.country)
    .map((s) => ({ s, km: kmBetween(coords, s.coords) }))
    .filter(({ km }) => km <= NEAR_KM)
    .sort((a, b) => a.km - b.km)[0];
  return closest ? inWords(closest.s) : countryAt(coords).catch(() => '');
}
