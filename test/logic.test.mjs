import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseStationInput, stationFromHash } from '../js/station.js';
import { sunTimes } from '../js/sun.js';
import { fft } from '../js/spectrogram.js';
import { summarizeSpecies, mergeDetections, firstUtcDates, splitUtcDay, localDays, heatmapColumns, heatmapMatrix, countSeries } from '../js/data.js';
import { localParts, localMidnight, addDays, formatHour } from '../js/time.js';

test('station input parsing', () => {
  assert.equal(parseStationInput('123'), '123');
  assert.equal(parseStationInput(' https://app.birdweather.com/stations/456 '), '456');
  assert.equal(parseStationInput('#station=789'), '789');
  assert.equal(parseStationInput('Backyard station'), null);
  assert.equal(stationFromHash('#station=42'), '42');
  assert.equal(stationFromHash(''), null);
});

test('sun times are plausible for London on the June solstice', () => {
  const { sunrise, sunset } = sunTimes(new Date('2026-06-21T12:00:00Z'), 51.5, -0.13);
  // Published: sunrise ~03:43 UTC, sunset ~20:21 UTC.
  assert.ok(Math.abs(sunrise.getUTCHours() * 60 + sunrise.getUTCMinutes() - (3 * 60 + 43)) < 5);
  assert.ok(Math.abs(sunset.getUTCHours() * 60 + sunset.getUTCMinutes() - (20 * 60 + 21)) < 5);
});

test('polar night has no sunrise', () => {
  const { sunrise } = sunTimes(new Date('2026-12-21T12:00:00Z'), 78.2, 15.6);
  assert.equal(sunrise, null);
});

test('fft finds a pure tone in the right bin', () => {
  const n = 256;
  const re = new Float32Array(n).map((_, i) => Math.sin((2 * Math.PI * 10 * i) / n));
  const im = new Float32Array(n);
  fft(re, im);
  const mags = Array.from(re.slice(0, n / 2), (r, k) => Math.hypot(r, im[k]));
  assert.equal(mags.indexOf(Math.max(...mags)), 10);
});

const det = (id, sp, ts, confidence = 0.5) => ({ id, timestamp: ts, confidence, species: { id: sp, commonName: sp } });

test('summarizeSpecies counts and picks clips', () => {
  const s = summarizeSpecies([
    det('1', 'a', '2026-12-20T10:00:00Z', 0.6),
    det('2', 'a', '2026-12-20T11:00:00Z', 0.9),
    det('3', 'b', '2026-12-20T12:00:00Z'),
  ]);
  assert.equal(s[0].species.id, 'a');
  assert.equal(s[0].count, 2);
  assert.equal(s[0].best.id, '2');
  assert.equal(s[0].latest.id, '2');
});

test('mergeDetections dedupes and sorts', () => {
  const { list, fresh } = mergeDetections([det('1', 'a', '2026-12-20T10:00:00Z')], [
    det('1', 'a', '2026-12-20T10:00:00Z'),
    det('2', 'b', '2026-12-20T11:00:00Z'),
  ]);
  assert.deepEqual(list.map((d) => d.id), ['2', '1']);
  assert.equal(fresh.length, 1);
});

test('firstUtcDates uses the earliest date', () => {
  const m = firstUtcDates([
    { date: '2026-12-20', counts: [{ speciesId: 'a', count: 1 }, { speciesId: 'b', count: 2 }] },
    { date: '2026-12-19', counts: [{ speciesId: 'a', count: 3 }] },
  ]);
  assert.equal(m.get('a'), '2026-12-19');
  assert.equal(m.get('b'), '2026-12-20');
});

test('heatmapMatrix orders rows by total and caps them', () => {
  const daily = [{ date: '2026-12-20', counts: [{ speciesId: 'a', count: 1 }, { speciesId: 'b', count: 5 }, { speciesId: 'c', count: 2 }] }];
  const m = heatmapMatrix(daily, ['2026-12-19', '2026-12-20'], { maxRows: 2 });
  assert.deepEqual(m.rows, ['b', 'c']);
  assert.deepEqual(m.values[0], [0, 5]);
  assert.equal(m.hiddenRows, 1);
});

test('countSeries zero-fills', () => {
  const s = countSeries([det('1', 'a', '2026-12-20T10:10:00Z')], 60, new Date('2026-12-20T09:00:00Z'), new Date('2026-12-20T11:30:00Z'));
  assert.deepEqual(s.map((p) => p.v), [0, 1, 0]);
});

test('local time helpers', () => {
  const p = localParts(new Date('2026-12-20T15:30:00Z'), 'America/Chicago');
  assert.equal(p.date, '2026-12-20');
  assert.equal(p.hours, 9.5);
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(formatHour(0), '12a');
  assert.equal(formatHour(13), '1p');
});

test('localMidnight finds the start of a local day, across clock changes', () => {
  const at = (d, tz) => new Date(localMidnight(d, tz)).toISOString();
  assert.equal(at('2026-12-30', 'America/Chicago'), '2026-12-30T06:00:00.000Z');
  assert.equal(at('2026-07-01', 'America/Chicago'), '2026-07-01T05:00:00.000Z');
  assert.equal(at('2026-03-08', 'America/Chicago'), '2026-03-08T06:00:00.000Z');
  assert.equal(at('2026-03-09', 'America/Chicago'), '2026-03-09T05:00:00.000Z');
  assert.equal(at('2026-12-30', 'Pacific/Auckland'), '2026-12-29T11:00:00.000Z');
  assert.equal(at('2026-10-25', 'Europe/London'), '2026-10-24T23:00:00.000Z');
});

test('splitUtcDay finds the two local days inside a UTC day', () => {
  const split = (d, tz) => { const s = splitUtcDay(d, tz); return [s.before, s.after, (s.midnight - s.start) / 3600000]; };
  assert.deepEqual(split('2026-12-30', 'America/Chicago'), ['2026-12-29', '2026-12-30', 6]);
  assert.deepEqual(split('2026-12-30', 'Australia/Brisbane'), ['2026-12-30', '2026-12-31', 14]);
  assert.deepEqual(split('2026-12-30', 'UTC'), ['2026-12-29', '2026-12-30', 0]);
});

test('an evening detection counts toward its local day', () => {
  assert.deepEqual(localDays([det('1', 'bat', '2026-12-30T00:51:29Z'), det('2', 'bat', '2026-12-29T20:00:00Z')], 'America/Chicago'), [{ date: '2026-12-29', total: 2 }]);
});

test('heatmapColumns covers the range once, in days, weeks or months', () => {
  const days = heatmapColumns({ from: '2026-12-30', to: '2027-01-01' }, 100);
  assert.equal(days.unit, 'day');
  assert.deepEqual(days.columns.map((c) => c.from), ['2026-12-30', '2026-12-31', '2027-01-01']);
  const weeks = heatmapColumns({ from: '2026-12-20', to: '2026-12-30' }, 5);
  assert.deepEqual(weeks, { unit: 'week', columns: [{ from: '2026-12-20', to: '2026-12-26' }, { from: '2026-12-27', to: '2026-12-30' }] });
  const months = heatmapColumns({ from: '2026-01-30', to: '2026-03-02' }, 3);
  assert.deepEqual(months, { unit: 'month', columns: [{ from: '2026-01-30', to: '2026-01-31' }, { from: '2026-02-01', to: '2026-02-28' }, { from: '2026-03-01', to: '2026-03-02' }] });
  assert.equal(heatmapColumns({ from: '2026-01-01', to: '2026-12-31' }, 1000).unit, 'week');
});

test('time-of-day counts come from the station query, which follows the period', async (t) => {
  const { fetchTimeOfDayCounts } = await import('../js/api.js');
  let sent;
  const rows = [{ speciesId: '1', count: 2, bins: [{ key: 18.5, count: 2 }] }];
  t.mock.method(globalThis, 'fetch', async (_, { body }) => {
    sent = JSON.parse(body);
    return { ok: true, status: 200, json: async () => ({ data: { station: { timeOfDayDetectionCounts: rows } } }) };
  });
  const period = { from: '2026-12-01', to: '2026-12-30', timezone: 'America/Chicago' };
  assert.deepEqual(await fetchTimeOfDayCounts('9', period), rows);
  assert.deepEqual(sent.variables, { id: '9', period });
  assert.match(sent.query, /station\(id: \$id\)/);
});

test('fetchSpeciesCounts asks for three periods at a time and keeps their order', async (t) => {
  const { fetchSpeciesCounts } = await import('../js/api.js');
  const sizes = [];
  t.mock.method(globalThis, 'fetch', async (_, { body }) => {
    const { id, ...periods } = JSON.parse(body).variables;
    sizes.push(Object.keys(periods).length);
    const station = Object.fromEntries(Object.entries(periods).map(([k, p]) => [k.replace('p', 'c'), [{ speciesId: '1', count: p.n }]]));
    return { ok: true, status: 200, json: async () => ({ data: { station } }) };
  });
  const out = await fetchSpeciesCounts('9', [1, 2, 3, 4, 5, 6, 7].map((n) => ({ n })));
  assert.deepEqual(out.map((c) => c[0].count), [1, 2, 3, 4, 5, 6, 7]);
  assert.deepEqual(sizes.sort(), [1, 3, 3]);
  assert.deepEqual(await fetchSpeciesCounts('9', []), []);
});

test('autoGain lifts quiet recordings without clipping', async () => {
  const { autoGain } = await import('../js/spectrogram.js');
  const rate = 48000;
  // A faint call: 0.3 s of tone at amplitude 0.0005 inside 3 s of near-silence.
  const quiet = new Float32Array(rate * 3).map((_, i) => (i > rate && i < rate * 1.3 ? 0.0005 * Math.sin(i / 5) : 0.00002 * Math.sin(i / 3)));
  const peakOf = (s) => s.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
  const g = autoGain(quiet, rate);
  assert.ok(g > 50, `quiet clip should be boosted a lot, got ${g}`);
  assert.ok(peakOf(quiet) * g <= 0.9, 'boosted peak must stay below clipping');

  const loud = new Float32Array(rate).map((_, i) => 0.8 * Math.sin(i / 5));
  assert.ok(peakOf(loud) * autoGain(loud, rate) <= 0.9, 'a loud clip is never pushed into clipping');

  const silent = new Float32Array(rate);
  const gs = autoGain(silent, rate);
  assert.ok(Number.isFinite(gs) && gs <= 500, 'silence gets a finite, capped gain');
});

test('stationLink builds a shareable link that keeps the page path and query', async () => {
  const { stationLink, stationFromHash } = await import('../js/station.js');
  assert.equal(stationLink('123', { pathname: '/birdweather-yard/', search: '' }), '/birdweather-yard/#station=123');
  assert.equal(stationLink('45', { pathname: '/', search: '?x=1' }), '/?x=1#station=45');
  assert.equal(stationFromHash(stationLink('678', { pathname: '/', search: '' }).split('#')[1]), '678');
});

test('sortSpecies orders today by count or by most recently heard', async () => {
  const { sortSpecies } = await import('../js/data.js');
  const rows = [
    { species: { id: 'a' }, count: 9, last: new Date('2026-01-01T08:00:00Z') },
    { species: { id: 'b' }, count: 2, last: new Date('2026-01-01T12:00:00Z') },
    { species: { id: 'c' }, count: 5, last: new Date('2026-01-01T10:00:00Z') },
  ];
  assert.deepEqual(sortSpecies(rows, 'count').map((r) => r.species.id), ['a', 'c', 'b']);
  assert.deepEqual(sortSpecies(rows, 'latest').map((r) => r.species.id), ['b', 'c', 'a']);
  assert.deepEqual(rows.map((r) => r.species.id), ['a', 'b', 'c'], 'input is not reordered');
});

test('nearestLongitude moves a point to the copy of the world nearest the view', async () => {
  const { nearestLongitude } = await import('../js/data.js');
  assert.equal(nearestLongitude(-97, 170), 263, 'Texas shows east of the date line when centered on the Pacific');
  assert.equal(nearestLongitude(139, 170), 139, 'Japan stays put');
  assert.equal(nearestLongitude(170, -175), -190, 'New Zealand shows west of a view centered just east of the line');
  assert.equal(nearestLongitude(-97, -100), -97);
  assert.equal(nearestLongitude(10, 540), 370, 'works for centers several worlds over');
});

// Synthetic light readings: f1-f3 blue, f4-f5 green, f6-f8 red.
function lightReading(iso, { blue, green, red, clear }) {
  return { timestamp: iso, clear, nir: 0, f1: blue, f2: blue, f3: blue, f4: green, f5: green, f6: red, f7: red, f8: red };
}

test('skyDays buckets readings by local day and time, and leaves gaps empty', async () => {
  const { skyDays } = await import('../js/sky.js');
  const nodes = [
    lightReading('2026-03-02T12:05:00Z', { blue: 100, green: 100, red: 100, clear: 1000 }),
    lightReading('2026-03-02T12:01:00Z', { blue: 100, green: 100, red: 100, clear: 2000 }),
    lightReading('2026-03-03T00:30:00Z', { blue: 0, green: 0, red: 0, clear: 0 }),
  ];
  const sky = skyDays(nodes, 'UTC', { minutes: 10 });
  assert.deepEqual(sky.days.map((d) => d.date), ['2026-03-02', '2026-03-03']);
  assert.equal(sky.days[0].cells.length, 144);
  const noon = sky.days[0].cells[72];
  assert.equal(noon.count, 2);
  assert.equal(noon.clear, 1500, 'cells hold the mean of their readings');
  assert.equal(sky.days[0].cells[71], null, 'no readings means a gap, not darkness');
  assert.equal(sky.days[1].cells[3].clear, 0, 'a zero reading is darkness, not a gap');
});

test('skyColor is neutral at typical daylight, blue at blue hour, warm under warm light, dark at night', async () => {
  const { skyDays, skyColor } = await import('../js/sky.js');
  const day = (h, m, mix) => lightReading(`2026-03-02T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00Z`, mix);
  const nodes = [];
  for (let h = 10; h < 15; h++) nodes.push(day(h, 0, { blue: 100, green: 100, red: 100, clear: 50000 }));
  nodes.push(day(6, 0, { blue: 140, green: 100, red: 60, clear: 300 }));
  nodes.push(day(18, 0, { blue: 60, green: 100, red: 150, clear: 300 }));
  nodes.push(day(2, 0, { blue: 0, green: 0, red: 0, clear: 0 }));
  const sky = skyDays(nodes, 'UTC', { minutes: 10 });
  const at = (h) => skyColor(sky.days[0].cells[h * 6], sky);
  const noon = at(12), dawn = at(6), dusk = at(18), night = at(2);
  assert.ok(noon.c < 0.04, `midday is near neutral (chroma ${noon.c})`);
  assert.ok(noon.l > 0.9, 'midday is bright');
  assert.ok(dawn.warmth < -0.2 && dawn.h > 200 && dawn.c > 0.1, 'blue hour reads blue');
  assert.ok(dusk.warmth > 0.2 && dusk.h < 100 && dusk.c > 0.1, 'warm light reads warm');
  assert.ok(night.l < 0.3 && night.dark, 'zero light is night');
  assert.ok(dawn.l > night.l && dawn.l < noon.l, 'lightness follows the light level');
  assert.equal(skyColor(null, sky), null, 'gaps stay empty');
});

test('skyColor fades color out when the light is too dim to read', async () => {
  const { skyDays, skyColor } = await import('../js/sky.js');
  const nodes = [lightReading('2026-03-02T12:00:00Z', { blue: 100, green: 100, red: 100, clear: 50000 }),
    lightReading('2026-03-02T05:00:00Z', { blue: 3, green: 1, red: 0, clear: 4 })];
  const sky = skyDays(nodes, 'UTC', { minutes: 10 });
  assert.ok(skyColor(sky.days[0].cells[30], sky).c < 0.03, 'a few counts of noise stay gray');
});

test('yearWeeks gives back-to-back seven-day windows ending today', async () => {
  const { yearWeeks } = await import('../js/heat.js');
  const w = yearWeeks('2026-03-10', 3);
  assert.deepEqual(w, [
    { from: '2026-02-18', to: '2026-02-24' },
    { from: '2026-02-25', to: '2026-03-03' },
    { from: '2026-03-04', to: '2026-03-10' },
  ]);
  assert.equal(yearWeeks('2026-03-10').length, 52);
});

test('shareGrid shows the share of nearby listening stations that heard the bird', async () => {
  const { density, shareGrid } = await import('../js/heat.js');
  // Ten stations in each of two clusters; all of the left cluster heard it, one of the right did.
  const left = Array.from({ length: 10 }, (_, i) => ({ x: 20 + (i % 3), y: 20 + Math.floor(i / 3) }));
  const right = Array.from({ length: 10 }, (_, i) => ({ x: 80 + (i % 3), y: 20 + Math.floor(i / 3) }));
  const opts = { width: 100, height: 40, cell: 4, radius: 1.5 };
  const g = shareGrid(density([...left, right[0]], opts), density([...left, ...right], opts));
  const at = (x, y) => Math.floor(y / 4) * g.w + Math.floor(x / 4);
  assert.ok(g.share[at(21, 21)] > 0.95, `left cluster near 1 (${g.share[at(21, 21)]})`);
  assert.ok(g.share[at(81, 21)] < 0.2, `right cluster low (${g.share[at(81, 21)]})`);
  assert.equal(g.cover[at(50, 21)], 0, 'no stations in the middle, no cover');
  assert.equal(g.cover[at(21, 21)], 1, 'a cluster is full cover');
});

test('a lone station is full cover at its own cell, fading with distance; weights carry through', async () => {
  const { density, shareGrid } = await import('../js/heat.js');
  const opts = { width: 80, height: 80, cell: 4, radius: 2 };
  const g = shareGrid(density([{ x: 40, y: 40, w: 0.5 }, { x: -500, y: 5 }], opts), density([{ x: 40, y: 40 }], opts));
  const i = 10 * g.w + 10;
  assert.ok(Math.abs(g.cover[i] - 1) < 1e-6);
  assert.ok(Math.abs(g.share[i] - 0.5) < 1e-6);
  assert.ok(g.cover[i + 3] < g.cover[i + 1] && g.cover[i + 1] < 1, 'cover fades');
});

test('dropIsolated removes a station with no other station hearing it nearby', async () => {
  const { dropIsolated } = await import('../js/heat.js');
  const a = { lat: 40, lon: -100 };
  const b = { lat: 42, lon: -101 }; // about 230 km from a
  const far = { lat: -15, lon: -55 };
  assert.deepEqual(dropIsolated([a, b, far], 800), [a, b]);
  assert.deepEqual(dropIsolated([a], 800), []);
  assert.deepEqual(dropIsolated([a, { lat: 48, lon: -100 }], 800), [], 'about 890 km apart is too far');
});

test('species pages are addressed by #species=<id>', async () => {
  const { speciesFromHash, birdLink } = await import('../js/station.js');
  assert.equal(speciesFromHash('#species=72'), '72');
  assert.equal(speciesFromHash('#species=abc'), null);
  assert.equal(speciesFromHash(''), null);
  assert.equal(birdLink('72'), 'bird.html#species=72');
  assert.equal(speciesFromHash(`#${birdLink('15').split('#')[1]}`), '15');
});

test('weekTotals adds daily counts into the year\'s weeks', async () => {
  const { yearWeeks, weekTotals } = await import('../js/heat.js');
  const weeks = yearWeeks('2026-03-14', 2);
  const days = [{ date: '2026-03-14', total: 2 }, { date: '2026-03-08', total: 5 }, { date: '2026-03-07', total: 1 }, { date: '2026-01-01', total: 9 }];
  assert.deepEqual(weekTotals(weeks, days), [1, 7]);
});

test('worldWithout leaves the rest of the world in boxes that do not overlap', async () => {
  const { worldWithout } = await import('../js/api.js');
  const skip = [[40, 10, 50, 20], [45, 15, 46, 30], [-10, -170, 0, -160]];
  const boxes = worldWithout(skip);
  const area = (b) => (b[2] - b[0]) * (b[3] - b[1]);
  // The skipped boxes overlap each other in [45,15]-[46,20].
  const skipped = area(skip[0]) + area(skip[1]) - 5 + area(skip[2]);
  assert.equal(boxes.reduce((t, b) => t + area(b), 0), 180 * 360 - skipped);
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const [a, b] = [boxes[i], boxes[j]];
      const overlap = Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])) * Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));
      assert.equal(overlap, 0);
    }
  }
  assert.deepEqual(worldWithout([]), [[-90, -180, 90, 180]]);
});

test('playSpan pads the identified call, and plays the whole clip when there is no timing', async () => {
  const { playSpan } = await import('../js/spectrogram.js');
  assert.deepEqual(playSpan({ startTime: 3, endTime: 6 }, 9), { start: 2.5, end: 6.5 });
  assert.deepEqual(playSpan({ startTime: 0, endTime: 3 }, 9), { start: 0, end: 3.5 });
  assert.deepEqual(playSpan({ startTime: 6, endTime: 9 }, 9), { start: 5.5, end: 9 });
  // Bat clips come with null times.
  assert.deepEqual(playSpan({ startTime: null, endTime: null }, 6), { start: 0, end: 6 });
});

test('flacRate reads the sample rate from a FLAC header', async () => {
  const { flacRate } = await import('../js/ultrasound.js');
  const header = (rate) => {
    const b = new Uint8Array(42);
    b.set([0x66, 0x4c, 0x61, 0x43]);
    b.set([rate >> 12, (rate >> 4) & 255, ((rate & 15) << 4) | 0], 18);
    return b.buffer;
  };
  assert.equal(flacRate(header(250000)), 250000);
  assert.equal(flacRate(header(48000)), 48000);
  assert.equal(flacRate(new Uint8Array(42).buffer), null);
  assert.equal(flacRate(new ArrayBuffer(4)), null);
});

test('shiftDown brings bat calls into hearing at the right moment and leaves low noise behind', async () => {
  const { shiftDown } = await import('../js/ultrasound.js');
  const { stft } = await import('../js/spectrogram.js');
  for (const [rate, hz] of [[250000, 25000], [128000, 25000], [250000, 45000], [192000, 25000]]) {
    // Two seconds of loud 1 kHz rumble with one faint 12 ms ultrasonic call at 1.5 s.
    const at = Math.round(rate * 1.5);
    const x = new Float32Array(rate * 2).map((_, i) => 0.01 * Math.sin((2 * Math.PI * 1000 * i) / rate)
      + (i >= at && i < at + rate * 0.012 ? 0.001 * Math.sin((2 * Math.PI * hz * i) / rate) : 0));
    const out = shiftDown(x, rate, stft(x, rate, 1024, 1024));
    assert.ok(Math.abs(out.samples.length / out.rate - 2) < 0.01, 'the clip keeps its length');
    const rms = (from, to) => {
      const s = out.samples.subarray(Math.floor(from * out.rate), Math.floor(to * out.rate));
      return Math.sqrt(s.reduce((a, v) => a + v * v, 0) / s.length);
    };
    assert.ok(rms(1.502, 1.51) > 0.0005, `call at ${hz} survives at ${rate}`);
    assert.ok(rms(0.5, 1.4) < 0.00002, `rumble is gone at ${rate}`);
    // Count zero crossings during the call to get its new pitch.
    const s = out.samples.subarray(Math.floor(1.502 * out.rate), Math.floor(1.51 * out.rate));
    let n = 0;
    for (let i = 1; i < s.length; i++) if (s[i - 1] < 0 !== s[i] < 0) n++;
    const pitch = n / 2 / (s.length / out.rate);
    assert.ok(pitch > 3000 && pitch < 5000, `heard at ${Math.round(pitch)} Hz`);
  }
});

test('shiftDown silences the click a recorder makes at the start, and ends without one', async () => {
  const { shiftDown } = await import('../js/ultrasound.js');
  const { stft } = await import('../js/spectrogram.js');
  const rate = 250000;
  // A call that is still sounding when the clip ends, after a click 10 times as loud in the first 2 ms.
  const x = new Float32Array(rate).map((_, i) => (i > rate * 0.98 ? 0.001 * Math.sin((2 * Math.PI * 25000 * i) / rate) : 0));
  for (let i = 0; i < 500; i++) x[i] = i % 10 < 5 ? 0.01 : -0.01;
  const { samples, rate: outRate } = shiftDown(x, rate, stft(x, rate, 1024, 1024));
  const peak = (a) => a.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
  assert.ok(peak(samples.subarray(0, outRate * 0.02)) < 0.0001, 'no click at the start');
  assert.ok(peak(samples.subarray(-3)) < 0.0001, 'fades out at the end');
  assert.ok(peak(samples) > 0.0008, 'the call itself is untouched');
});

test('a bird page links to the station page, not to itself', async () => {
  const { stationLinkFromBird } = await import('../js/station.js');
  const url = new URL(stationLinkFromBird('42'), 'https://example.test/yard/bird.html#species=7');
  assert.equal(url.href, 'https://example.test/yard/#station=42');
});

test('fetchSpeciesLastDay splits a box that fails, merges repeats and drops stations without a location', async (t) => {
  const { fetchSpeciesLastDay } = await import('../js/api.js');
  const at = (id, lat, lon, count = 1) => ({ count, station: { id, name: `S${id}`, type: 'puc', state: null, country: null, coords: lat == null ? null : { lat, lon } } });
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (_url, { body }) => {
    const { query, variables } = JSON.parse(body);
    calls.push({ query, variables });
    const answer = calls.length === 1
      ? { data: { b0: null }, errors: [{ message: 'Cannot return null for non-nullable field StationCount.station' }] }
      : { data: { b0: { stations: [at('1', -10, -20, 2), at('3', null)] }, b1: { stations: [at('1', -10, -20, 5)] }, b2: { stations: [at('2', 30, -97)] }, b3: { stations: [] } } };
    return new Response(JSON.stringify(answer));
  });
  const got = await fetchSpeciesLastDay('7');
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[0].variables, { id: '7', p: { count: 1, unit: 'day' } });
  assert.match(calls[0].query, /name type state country/);
  assert.deepEqual(got.map((s) => [s.id, s.name, s.lat, s.lon]), [['1', 'S1', -10, -20], ['2', 'S2', 30, -97]]);
});

const heard = (id, ts, score, clip) => ({ id, timestamp: ts, score, soundscape: clip && { id: clip, url: `https://example.test/${clip}.flac` } });

test('recording captions do not repeat a place already in the station name', async () => {
  const { recordingPlace } = await import('../js/place.js');
  assert.equal(recordingPlace('Laikipia, Kenya', 'Laikipia, Kenya'), 'Laikipia, Kenya');
  assert.equal(recordingPlace('Hide, Laikipia, Kenya', 'Laikipia, Kenya'), 'Hide, Laikipia, Kenya');
  assert.equal(recordingPlace('Hide', 'Laikipia, Kenya'), 'Hide, Laikipia, Kenya');
  assert.equal(recordingPlace('', 'Kenya'), 'Kenya');
  assert.equal(recordingPlace('Hide', ''), 'Hide');
  assert.equal(recordingPlace('', ''), 'Unknown station');
});

test('only confirmed S3 archive errors count as archived recordings', async (t) => {
  const { loadClip, ArchivedClipError } = await import('../js/spectrogram.js');
  const archived = (tier) => `<Error><Code>InvalidObjectState</Code><AccessTier>${tier}</AccessTier></Error>`;
  const responses = [
    [403, archived('ARCHIVE_ACCESS')],
    [403, archived('DEEP_ARCHIVE_ACCESS')],
    [403, '<Error><Code>AccessDenied</Code></Error>'],
    [403, '<Error><Code>InvalidObjectState</Code></Error>'],
    [503, 'Service unavailable'],
  ];
  t.mock.method(globalThis, 'fetch', async () => {
    const [status, body] = responses.shift();
    return new Response(body, { status });
  });
  await assert.rejects(loadClip('archive'), ArchivedClipError);
  await assert.rejects(loadClip('deep-archive'), ArchivedClipError);
  await assert.rejects(loadClip('denied'), /Clip returned 403/);
  await assert.rejects(loadClip('unknown-tier'), /Clip returned 403/);
  await assert.rejects(loadClip('offline'), /Clip returned 503/);
});

test('the recording fallback searches for audio of the same species', async () => {
  const { audioSearch } = await import('../js/data.js');
  const url = new URL(audioSearch('https://ebird.org/species/rebpar1'));
  assert.equal(url.hostname, 'search.macaulaylibrary.org');
  assert.equal(url.searchParams.get('taxonCode'), 'rebpar1');
  assert.equal(url.searchParams.get('mediaType'), 'audio');
  assert.equal(audioSearch(null), null);
  assert.equal(audioSearch('https://ebird.org/'), null);
});

test('a clip with several detections is listed once', async () => {
  const { distinctClips } = await import('../js/data.js');
  const list = [heard('1', '2026-05-01T08:00:03Z', 9.4, 'a'), heard('2', '2026-05-01T08:00:01Z', 9.3, 'a'), heard('3', '2026-05-01T07:00:00Z', 9.2, null), heard('4', '2026-05-01T06:00:00Z', 9.1, 'b'), heard('5', '2026-05-01T05:00:00Z', 9, 'c')];
  assert.deepEqual(distinctClips(list).map((d) => d.id), ['1', '4', '5']);
});

test('each visit gives its clearest recording, newest visit first', async () => {
  const { clearestPerVisit } = await import('../js/data.js');
  const list = [
    heard('1', '2026-05-02T16:37:22-06:00', 8.2, 'a'),
    heard('2', '2026-05-02T16:37:09-06:00', 9.2, 'b'),
    heard('3', '2026-05-02T16:37:08-06:00', 9.3, 'b'),
    heard('4', '2026-05-02T16:33:00-06:00', 9.9, null),
    heard('5', '2026-05-02T16:32:09-06:00', 9.1, 'c'), // 4:59 after the last, so the same visit
    heard('6', '2026-05-02T16:27:00-06:00', 9.0, 'd'), // 5:09 after, so another
    heard('7', '2026-05-01T09:00:00-06:00', 8.8, 'e'),
    heard('8', '2026-04-01T09:00:00-06:00', 9.8, 'f'),
  ];
  assert.deepEqual(clearestPerVisit(list).map((d) => d.id), ['3', '6', '7']);
  assert.deepEqual(clearestPerVisit([]), []);
});

test('one broken station does not lose the other top recordings', async (t) => {
  const { fetchTopRecordings } = await import('../js/api.js');
  const reply = (body) => t.mock.method(globalThis, 'fetch', async () => ({ ok: true, status: 200, json: async () => body }));
  const errors = [{ message: 'Cannot return null for non-nullable field Station.timezone' }];
  reply({ errors, data: { species: { topDetections: { nodes: [{ id: '1' }, { id: '2', station: null }, null] } } } });
  assert.deepEqual((await fetchTopRecordings('9')).map((d) => d.id), ['1', '2']);
  reply({ errors, data: null });
  await assert.rejects(fetchTopRecordings('9'), /Station.timezone/);
});

test('a recording takes its station\'s place only while the station is still there', async () => {
  const { placeFromStation, kmBetween } = await import('../js/place.js');
  const station = { state: 'Texas', country: 'United States', coords: { lat: 30, lon: -97 } };
  assert.equal(placeFromStation({ coords: { lat: 30.01, lon: -97.01 }, station }), 'Texas, United States');
  assert.equal(placeFromStation({ coords: { lat: 41.9, lon: -83.4 }, station }), null);
  assert.equal(placeFromStation({ coords: { lat: 0, lon: 32 }, station: { state: null, country: null, coords: null } }), null);
  assert.equal(placeFromStation({ coords: { lat: 0, lon: 32 }, station: null }), null);
  assert.equal(placeFromStation({ coords: null, station: null }), '');
  assert.ok(Math.abs(kmBetween({ lat: 0, lon: 179.5 }, { lat: 0, lon: -179.5 }) - 111.2) < 0.5);
});

test('recording times read as the clock did where they were made', async () => {
  const { formatStamp } = await import('../js/time.js');
  assert.equal(formatStamp('2026-11-08T08:39:20+02:00').replace(/\s/g, ' '), 'Nov 8, 2026, 8:39 AM');
  assert.equal(formatStamp('2026-01-31T05:54:19Z'), 'Jan 31, 2026');
});
