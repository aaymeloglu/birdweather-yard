
// BirdWeather public GraphQL API. No key needed; CORS is open.
export const GRAPHQL_URL = 'https://app.birdweather.com/graphql';
export const CABLE_URL = 'wss://cable.birdweather.com/cable';

// Returns BirdWeather's whole answer, which can hold data and errors side by side.
async function gqlBody(query, variables = {}) {
  const res = await fetch(GRAPHQL_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query, variables }),
  });
  if (res.status === 429) {
    const wait = Number(res.headers.get('Retry-After')) || 60;
    throw Object.assign(new Error('BirdWeather is busy. Try again in a minute.'), { retryAfter: wait });
  }
  if (!res.ok) throw new Error(`BirdWeather API returned ${res.status}`);
  return res.json();
}

export async function gql(query, variables = {}) {
  const body = await gqlBody(query, variables);
  if (body.errors?.length) throw new Error(body.errors.map((e) => e.message).join('; '));
  return body.data;
}

const SPECIES_FIELDS = `id commonName scientificName imageUrl thumbnailUrl imageCredit ebirdUrl wikipediaUrl classification`;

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

// Everything a station has heard. The dates in dailyDetectionCounts are UTC days even when the period has a timezone.
export async function fetchAllTime(id, period) {
  const data = await gql(
    `query($ids: [ID!], $period: InputDuration) {
      dailyDetectionCounts(stationIds: $ids, period: $period) { date total counts { speciesId count } }
      topSpecies(stationIds: $ids, period: $period, limit: 200) { speciesId count species { ${SPECIES_FIELDS} } }
    }`,
    { ids: [id], period },
  );
  return data;
}

// Detections per local half hour for each species. The top-level `timeOfDayDetectionCounts` would ignore the period
// and cover only the last 24 hours. The score filter is there for the reason given below.
export async function fetchTimeOfDayCounts(id, period) {
  const data = await gql(
    `query($id: ID!, $period: InputDuration) { station(id: $id) {
      timeOfDayDetectionCounts(period: $period, scoreGte: 0) { speciesId count bins { key count } }
    } }`,
    { id, period },
  );
  return data.station.timeOfDayDetectionCounts;
}

// Species counts for each of several periods, which do follow the timezone. `topSpecies` would not: for anything
// older than about two weeks it counts whole UTC days. Without a score filter, older counts include detections
// BirdWeather doesn't list anywhere, so ask for every score. BirdWeather allows three counts per request.
export async function fetchSpeciesCounts(id, periods) {
  const out = new Array(periods.length);
  let next = 0;
  const worker = async () => {
    while (next < periods.length) {
      const at = next;
      next += 3;
      const batch = periods.slice(at, at + 3);
      const vars = Object.fromEntries(batch.map((p, i) => [`p${i}`, p]));
      const data = await gql(
        `query($id: ID!, ${batch.map((_, i) => `$p${i}: InputDuration`).join(', ')}) { station(id: $id) {
          ${batch.map((_, i) => `c${i}: detectionCounts(period: $p${i}, scoreGte: 0) { speciesId count }`).join('\n')}
        } }`,
        { id, ...vars },
      );
      batch.forEach((_, i) => { out[at + i] = data.station[`c${i}`]; });
    }
  };
  await Promise.all(Array.from({ length: 4 }, worker));
  return out;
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

// Stations that heard the species in a period. The `count` that comes with each is lower than the station's
// real number of detections, so don't show it. A deleted station can make BirdWeather reject the whole week; then it's fetched a day at a time.
// A station that moved can come back as two rows, and then BirdWeather answers the whole list
// with an error. Asking for the map in boxes keeps the two rows apart: a box that fails is split
// into quarters until its parts load. A box whose quarters all load is remembered, so later
// requests for the same bird start with it already split. A tiny box that still fails is left out. A station
// matches any box within about a kilometer of it, so the boxes next to it still pick it up.
const SPLITS_KEY = 'birdweather-yard:split-boxes';
const SMALLEST = 0.04;
let splits = null;
function knownSplits(id) {
  if (!splits) {
    try { splits = JSON.parse(localStorage.getItem(SPLITS_KEY) || '{}'); } catch { splits = {}; }
    if (Array.isArray(splits)) splits = {};
  }
  return (splits[id] ||= []);
}
function rememberSplit(id, box) {
  const list = knownSplits(id);
  if (list.some((z) => z.join() === box.join())) return;
  list.push(box);
  if (list.length > 16) list.shift();
  try { localStorage.setItem(SPLITS_KEY, JSON.stringify(splits)); } catch { /* storage is optional */ }
}
const quarters = ([s, w, n, e]) => {
  const ml = (s + n) / 2, mw = (w + e) / 2;
  return [[s, w, ml, mw], [s, mw, ml, e], [ml, w, n, mw], [ml, mw, n, e]];
};

// Boxes are [south, west, north, east]. Returns the world minus the given boxes, as boxes.
export function worldWithout(skip) {
  let boxes = [[-90, -180, 90, 180]];
  for (const [zs, zw, zn, ze] of skip) {
    const out = [];
    for (const b of boxes) {
      const [s, w, n, e] = b;
      if (ze <= w || zw >= e || zn <= s || zs >= n) { out.push(b); continue; }
      const iw = Math.max(w, zw), ie = Math.min(e, ze);
      if (w < iw) out.push([s, w, n, iw]);
      if (ie < e) out.push([s, ie, n, e]);
      if (s < zs) out.push([s, iw, zs, ie]);
      if (zn < n) out.push([zn, iw, n, ie]);
    }
    boxes = out;
  }
  return boxes;
}

async function fetchHeardStations(id, period, stationFields = '') {
  const known = knownSplits(id);
  // Each entry is [box, the failed box it is a quarter of, if any].
  let boxes = [...worldWithout(known), ...known.flatMap(quarters)].map((b) => [b, null]);
  const rows = [];
  for (let round = 0; boxes.length && round < 16; round++) {
    const fields = boxes.map(([[s, w, n, e]], i) =>
      `b${i}: species(id: $id) { stations(period: $p, sw: { lat: ${s}, lon: ${w} }, ne: { lat: ${n}, lon: ${e} }) { count station { id ${stationFields} coords { lat lon } } } }`);
    const body = await gqlBody(`query($id: ID!, $p: InputDuration) { ${fields.join('\n')} }`, { id, p: period });
    const other = (body.errors || []).find((e) => !/Cannot return null/.test(e.message));
    if (other || !body.data) throw new Error(other?.message || 'BirdWeather sent no data');
    const next = [];
    const parentFailed = new Set();
    boxes.forEach(([box, parent], i) => {
      const got = body.data[`b${i}`];
      if (got) { rows.push(...got.stations); return; }
      if (parent) parentFailed.add(parent);
      const [s, w, n, e] = box;
      if (n - s < SMALLEST && e - w < SMALLEST) return;
      for (const q of quarters(box)) next.push([q, box]);
    });
    for (const parent of new Set(boxes.map(([, p]) => p).filter(Boolean))) {
      if (!parentFailed.has(parent)) rememberSplit(id, parent);
    }
    boxes = next;
  }
  const byStation = new Map();
  for (const r of rows) {
    if (!r.station?.coords) continue;
    const had = byStation.get(r.station.id);
    if (!had || r.count > had.count) {
      const { coords, ...station } = r.station;
      byStation.set(station.id, { ...station, ...coords, count: r.count });
    }
  }
  return [...byStation.values()];
}

export const fetchSpeciesWeek = (id, { from, to }) => fetchHeardStations(id, { from, to });

export const fetchSpeciesLastDay = (id) => fetchHeardStations(id, { count: 1, unit: 'day' }, 'name type state country');

// How often one station heard a species in the last 24 hours, and when it last did.
export async function fetchLastDayAtStation(speciesId, stationId) {
  const data = await gql(
    `query($sp: ID!, $sts: [ID!]) {
      detections(first: 1, speciesId: $sp, stationIds: $sts, period: { count: 1, unit: "day" }) { totalCount nodes { timestamp } }
    }`,
    { sp: speciesId, sts: [stationId] },
  );
  const { totalCount, nodes } = data.detections;
  return { count: totalCount, latest: nodes[0] ? new Date(nodes[0].timestamp) : null };
}

// Stations that recorded anything in the past year, in a box reaching `km` each way from a point.
export async function fetchStationsNear({ lat, lon }, km) {
  const dLat = km / 111;
  const dLon = dLat / Math.max(0.1, Math.cos((lat * Math.PI) / 180));
  const data = await gql(
    `query($sw: InputLocation, $ne: InputLocation) {
      stations(first: 1000, period: { count: 365, unit: "day" }, sw: $sw, ne: $ne) { nodes { state country coords { lat lon } } }
    }`,
    { sw: { lat: lat - dLat, lon: lon - dLon }, ne: { lat: lat + dLat, lon: lon + dLon } },
  );
  return data.stations.nodes;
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

// One station with a broken record makes the API report an error beside the full list,
// with just that station blank, so keep whatever came back.
export async function fetchTopRecordings(id, count = 12) {
  const { data, errors } = await gqlBody(
    `query($id: ID!, $n: Int) { species(id: $id) { topDetections(first: $n, hasSoundscape: true) { nodes {
      ${DETECTION_FIELDS} coords { lat lon } station { name state country coords { lat lon } }
    } } } }`,
    { id, n: count },
  );
  const nodes = data?.species?.topDetections?.nodes;
  if (!nodes) throw new Error(errors?.[0]?.message || 'BirdWeather sent no recordings');
  return nodes.filter(Boolean);
}

// The latest time any station heard it in the past year, or null.
export async function fetchLastHeard(id) {
  const data = await gql(
    `query($id: ID!) { detections(first: 1, speciesId: $id, period: { count: 365, unit: "day" }) {
      nodes { timestamp coords { lat lon } station { state country coords { lat lon } } }
    } }`,
    { id },
  );
  return data.detections.nodes[0] || null;
}

// Without a period, `detections` covers only the last 24 hours. Pages stop at 100.
export async function fetchSpeciesAtStation(speciesId, stationId) {
  const data = await gql(
    `query($sp: ID!, $st: ID!, $sps: [ID!], $sts: [ID!]) {
      station(id: $st) { id name timezone }
      dailyDetectionCounts(period: { count: 365, unit: "day" }, speciesIds: $sps, stationIds: $sts) { date total }
      detections(first: 100, period: { count: 365, unit: "day" }, speciesId: $sp, stationIds: $sts) {
        totalCount
        nodes { id timestamp score soundscape { id url startTime endTime duration } station { name timezone } }
      }
    }`,
    { sp: speciesId, st: stationId, sps: [speciesId], sts: [stationId] },
  );
  return { station: data.station, utcDays: data.dailyDetectionCounts, recent: data.detections.nodes, total: data.detections.totalCount };
}
