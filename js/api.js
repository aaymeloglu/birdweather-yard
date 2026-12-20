import { addDays } from './time.js';

// BirdWeather public GraphQL API. No key needed; CORS is open.
export const GRAPHQL_URL = 'https://app.birdweather.com/graphql';
export const CABLE_URL = 'wss://cable.birdweather.com/cable';

export async function gql(query, variables = {}) {
  const res = await fetch(GRAPHQL_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query, variables }),
  });
  if (!res.ok) throw new Error(`BirdWeather API returned ${res.status}`);
  const body = await res.json();
  if (body.errors?.length) throw new Error(body.errors.map((e) => e.message).join('; '));
  return body.data;
}

const SPECIES_FIELDS = `id commonName scientificName imageUrl thumbnailUrl imageCredit ebirdUrl wikipediaUrl`;

export const DETECTION_FIELDS = `
  id timestamp confidence probability score
  species { ${SPECIES_FIELDS} }
  soundscape { id url startTime endTime duration }
`;

export async function fetchStation(id) {
  // An unknown ID makes the endpoint answer with a 404 page rather than a GraphQL error.
  const data = await gql(
    `query($id: ID!) { station(id: $id) {
      id name type timezone coords { lat lon }
      earliestDetectionAt latestDetectionAt
      counts { detections species }
    } }`,
    { id },
  ).catch((e) => {
    if (/returned 404/.test(e.message)) throw new Error(`No station with ID ${id}`);
    throw e;
  });
  if (!data.station) throw new Error(`No station with ID ${id}`);
  return data.station;
}

export async function searchStations(query) {
  const data = await gql(
    `query($q: String!) { stations(query: $q, first: 12) { nodes { id name type state country } } }`,
    { q: query },
  );
  return data.stations.nodes;
}

// Every station that heard a bird in the last day, for the map. The API returns at most 10,000 per page.
export async function fetchActiveStations({ maxPages = 5 } = {}) {
  const out = [];
  let after = null;
  for (let page = 0; page < maxPages; page++) {
    const data = await gql(
      `query($after: String) { stations(first: 10000, after: $after, period: { count: 1, unit: "day" }) {
        pageInfo { hasNextPage endCursor }
        nodes { id name type coords { lat lon } }
      } }`,
      { after },
    );
    out.push(...data.stations.nodes);
    if (!data.stations.pageInfo.hasNextPage) break;
    after = data.stations.pageInfo.endCursor;
  }
  return out;
}

export async function fetchStationSummary(id) {
  const data = await gql(
    `query($id: ID!) { station(id: $id) {
      name type state country
      counts(period: { count: 1, unit: "day" }) { detections species }
      topSpecies(limit: 3, period: { count: 1, unit: "day" }) { count species { commonName } }
    } }`,
    { id },
  );
  return data.station;
}

// All detections between two local dates (inclusive), newest first.
// The API returns at most 100 per page.
export async function fetchDetections(id, from, to, timezone, { maxPages = 50 } = {}) {
  const out = [];
  let after = null;
  for (let page = 0; page < maxPages; page++) {
    const data = await gql(
      `query($id: ID!, $period: InputDuration, $after: String) { station(id: $id) {
        detections(first: 100, after: $after, period: $period) {
          pageInfo { hasNextPage endCursor }
          nodes { ${DETECTION_FIELDS} }
        } } }`,
      { id, after, period: { from, to, timezone } },
    );
    const conn = data.station.detections;
    out.push(...conn.nodes);
    if (!conn.pageInfo.hasNextPage) break;
    after = conn.pageInfo.endCursor;
  }
  return out;
}

export async function fetchLatestDetections(id, count = 20) {
  const data = await gql(
    `query($id: ID!, $n: Int) { station(id: $id) { detections(first: $n) { nodes { ${DETECTION_FIELDS} } } } }`,
    { id, n: count },
  );
  return data.station.detections.nodes;
}

export async function fetchSensorsNow(id) {
  const data = await gql(
    `query($id: ID!) { station(id: $id) { sensors {
      environment { timestamp temperature humidity barometricPressure aqi soundPressureLevel }
      light { timestamp clear }
    } } }`,
    { id },
  );
  return data.station.sensors;
}

// Readings arrive about every 40 seconds, so one day is ~2,200 rows.
export async function fetchLight(id, days) {
  const data = await gql(
    `query($id: ID!, $period: InputDuration) { station(id: $id) { sensors {
      lightHistory(first: 20000, period: $period) { nodes { timestamp clear f1 f2 f3 f4 f5 f6 f7 f8 } }
    } } }`,
    { id, period: { count: days, unit: 'day' } },
  );
  return data.station.sensors?.lightHistory?.nodes || [];
}

export async function fetchSensorHistory(id, days) {
  const data = await gql(
    `query($id: ID!, $period: InputDuration) { station(id: $id) { sensors {
      environmentHistory(first: 20000, period: $period) { nodes { timestamp temperature humidity soundPressureLevel } }
      lightHistory(first: 20000, period: $period) { nodes { timestamp clear } }
      detectionsHistory(first: 1000, period: $period) { nodes { timestamp detections species } }
    } } }`,
    { id, period: { count: days, unit: 'day' } },
  );
  const s = data.station.sensors;
  return { environment: s.environmentHistory.nodes, light: s.lightHistory.nodes, hourly: s.detectionsHistory.nodes };
}

// Server-side rollups for longer ranges.
export async function fetchRollups(id, period) {
  const data = await gql(
    `query($ids: [ID!], $period: InputDuration) {
      dailyDetectionCounts(stationIds: $ids, period: $period) { date total counts { speciesId count } }
      timeOfDayDetectionCounts(stationIds: $ids, period: $period) { speciesId count bins { key count } }
      topSpecies(stationIds: $ids, period: $period, limit: 200) { speciesId count species { ${SPECIES_FIELDS} } }
    }`,
    { ids: [id], period },
  );
  return data;
}

// ---------- Species page ----------

export async function fetchSpecies(id) {
  const data = await gql(
    `query($id: ID!) { species(id: $id) {
      id commonName scientificName imageUrl imageCredit imageLicense ebirdUrl wikipediaUrl wikipediaSummary birdweatherUrl
    } }`,
    { id },
  );
  return data.species;
}

export async function searchSpecies(query) {
  const data = await gql(
    `query($q: String) { searchSpecies(query: $q, first: 8) { nodes { id commonName scientificName thumbnailUrl } } }`,
    { q: query },
  );
  return data.searchSpecies.nodes;
}

// Stations that heard the species in one week, with how often (BirdWeather caps this at a few a day).
// A deleted station can make BirdWeather reject the whole week; then it's fetched a day at a time.
export async function fetchSpeciesWeek(id, { from, to }) {
  const one = async (p) => {
    const data = await gql(
      `query($id: ID!, $p: InputDuration) { species(id: $id) { stations(period: $p) { count station { coords { lat lon } } } } }`,
      { id, p },
    );
    return data.species.stations.filter((s) => s.station?.coords).map((s) => ({ ...s.station.coords, count: s.count }));
  };
  try {
    return await one({ from, to });
  } catch {
    const byPlace = new Map();
    for (let d = from; d <= to; d = addDays(d, 1)) {
      const day = await one({ from: d, to: d }).catch(() => []);
      for (const s of day) {
        const k = `${s.lat},${s.lon}`;
        byPlace.set(k, { ...s, count: (byPlace.get(k)?.count || 0) + s.count });
      }
    }
    return [...byPlace.values()];
  }
}

// Every station that recorded anything in the past year.
export async function fetchListeningStations({ maxPages = 5 } = {}) {
  const out = [];
  let after = null;
  for (let page = 0; page < maxPages; page++) {
    const data = await gql(
      `query($after: String) { stations(first: 10000, after: $after, period: { count: 365, unit: "day" }) {
        pageInfo { hasNextPage endCursor }
        nodes { coords { lat lon } }
      } }`,
      { after },
    );
    for (const n of data.stations.nodes) if (n.coords) out.push(n.coords);
    if (!data.stations.pageInfo.hasNextPage) break;
    after = data.stations.pageInfo.endCursor;
  }
  return out;
}

// How many stations recorded anything in each week. Finished weeks never change, so they're kept in localStorage.
const WEEK_TOTALS_KEY = 'birdweather-yard:week-stations';
export async function fetchWeekStationTotals(weeks) {
  let cache = {};
  try { cache = JSON.parse(localStorage.getItem(WEEK_TOTALS_KEY)) || {}; } catch { cache = {}; }
  const last = weeks.at(-1).from;
  const missing = weeks.filter((w) => w.from === last || cache[w.from] == null);
  if (missing.length) {
    const fields = missing.map((w, i) => `w${i}: counts(period: { from: "${w.from}", to: "${w.to}" }) { stations }`).join(' ');
    const data = await gql(`{ ${fields} }`);
    missing.forEach((w, i) => { cache[w.from] = data[`w${i}`].stations; });
    const keep = Object.fromEntries(weeks.filter((w) => w.from !== last).map((w) => [w.from, cache[w.from]]));
    try { localStorage.setItem(WEEK_TOTALS_KEY, JSON.stringify(keep)); } catch { /* storage full or blocked */ }
  }
  return weeks.map((w) => cache[w.from]);
}

export async function fetchTimeOfDay(id) {
  const data = await gql(
    `query($id: ID) { timeOfDayDetectionCounts(speciesId: $id, period: { count: 365, unit: "day" }) { bins { key count } } }`,
    { id },
  );
  return data.timeOfDayDetectionCounts[0]?.bins || [];
}

export async function fetchTopRecordings(id, count = 4) {
  const data = await gql(
    `query($id: ID!, $n: Int) { species(id: $id) { topDetections(first: $n, hasSoundscape: true) { nodes {
      ${DETECTION_FIELDS} station { name state country timezone }
    } } } }`,
    { id, n: count },
  );
  return data.species.topDetections.nodes;
}

export async function fetchSpeciesAtStation(speciesId, stationId) {
  const data = await gql(
    `query($sp: ID!, $st: ID!, $sps: [ID!], $sts: [ID!]) {
      station(id: $st) { id name timezone }
      dailyDetectionCounts(period: { count: 365, unit: "day" }, speciesIds: $sps, stationIds: $sts) { date total }
      detections(first: 3, speciesId: $sp, stationIds: $sts) { nodes { ${DETECTION_FIELDS} station { name timezone } } }
    }`,
    { sp: speciesId, st: stationId, sps: [speciesId], sts: [stationId] },
  );
  return { station: data.station, days: data.dailyDetectionCounts, recent: data.detections.nodes };
}
