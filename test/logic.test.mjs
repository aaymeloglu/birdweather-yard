import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseStationInput, stationFromHash } from '../js/station.js';
import { sunTimes } from '../js/sun.js';
import { fft } from '../js/spectrogram.js';
import { summarizeSpecies, mergeDetections, firstHeard, heatmapMatrix, countSeries } from '../js/data.js';
import { localParts, addDays, formatHour } from '../js/time.js';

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

test('firstHeard uses the earliest date', () => {
  const m = firstHeard([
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

test('binColumns sums days into weeks and months', async () => {
  const { binColumns } = await import('../js/data.js');
  const dates = ['2026-01-30', '2026-01-31', '2026-02-01', '2026-02-02', '2026-02-03', '2026-02-04', '2026-02-05', '2026-02-06', '2026-02-07'];
  const m = { rows: ['a'], dates, values: [[1, 1, 1, 1, 1, 1, 1, 1, 2]], hiddenRows: 0 };
  const w = binColumns(m, 'week');
  assert.deepEqual(w.values[0], [7, 3]);
  assert.deepEqual(w.dates, ['2026-01-30', '2026-02-06']);
  const mo = binColumns(m, 'month');
  assert.deepEqual(mo.values[0], [2, 8]);
  assert.deepEqual(mo.dates, ['2026-01-30', '2026-02-01']);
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
