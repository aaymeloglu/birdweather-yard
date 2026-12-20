// SVG charts. Colors come from CSS custom properties so light/dark swap in one place.
import * as d3 from 'https://cdn.jsdelivr.net/npm/d3@7/+esm';
import { formatHour, formatDay } from './time.js';
import { skyColor, skyCss, skyWords } from './sky.js';

const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

// One shared tooltip.
const tip = document.createElement('div');
tip.className = 'tooltip';
tip.setAttribute('role', 'status');
document.body.appendChild(tip);

export function showTip(html, event) {
  tip.innerHTML = html;
  tip.style.display = 'block';
  const pad = 14;
  const { innerWidth: vw } = window;
  const r = tip.getBoundingClientRect();
  let x = event.clientX + pad;
  if (x + r.width > vw - 8) x = event.clientX - r.width - pad;
  tip.style.left = `${Math.max(8, x)}px`;
  tip.style.top = `${Math.max(8, event.clientY - r.height - pad)}px`;
}
export function hideTip() {
  tip.style.display = 'none';
}

function width(el) {
  return Math.max(280, el.clientWidth);
}

// Today's timeline: one lane per species, a tick per detection, night shaded.
export function timeline(el, { lanes, now, sun, onPick }) {
  el.innerHTML = '';
  const w = width(el);
  const narrow = w < 560;
  const labelW = narrow ? 112 : 168;
  const laneH = 26;
  const top = 8;
  const axisH = 26;
  const h = top + lanes.length * laneH + axisH;
  const x = d3.scaleLinear().domain([0, 24]).range([labelW, w - 8]);

  const svg = d3.select(el).append('svg').attr('width', w).attr('height', h).attr('role', 'img')
    .attr('aria-label', `Detections today by species and time of day, ${lanes.length} species`);

  // Night bands.
  if (sun?.rise != null && sun?.set != null) {
    const night = [[0, sun.rise], [sun.set, 24]];
    svg.append('g').selectAll('rect').data(night).join('rect')
      .attr('x', (d) => x(d[0])).attr('width', (d) => Math.max(0, x(d[1]) - x(d[0])))
      .attr('y', top).attr('height', lanes.length * laneH)
      .attr('fill', css('--night'));
  }

  // Future (after now) is quieter.
  if (now != null && now < 24) {
    svg.append('rect').attr('x', x(now)).attr('width', x(24) - x(now))
      .attr('y', top).attr('height', lanes.length * laneH).attr('fill', css('--future'));
    svg.append('line').attr('x1', x(now)).attr('x2', x(now)).attr('y1', top - 4).attr('y2', top + lanes.length * laneH)
      .attr('stroke', css('--accent')).attr('stroke-width', 2);
  }

  // Grid.
  const ticks = narrow ? [0, 6, 12, 18, 24] : d3.range(0, 25, 3);
  svg.append('g').selectAll('line').data(ticks).join('line')
    .attr('x1', (d) => x(d)).attr('x2', (d) => x(d)).attr('y1', top).attr('y2', top + lanes.length * laneH)
    .attr('stroke', css('--grid')).attr('stroke-width', 1);
  svg.append('g').attr('class', 'axis').selectAll('text').data(ticks).join('text')
    .attr('x', (d) => x(d)).attr('y', top + lanes.length * laneH + 18).attr('text-anchor', 'middle')
    .text((d) => formatHour(d));

  const lane = svg.append('g').selectAll('g').data(lanes).join('g')
    .attr('transform', (_, i) => `translate(0,${top + i * laneH})`);

  lane.append('text').attr('class', 'lane-label').attr('x', labelW - 10).attr('y', laneH / 2 + 4)
    .attr('text-anchor', 'end')
    .text((d) => {
      const n = d.species.commonName;
      const max = narrow ? 15 : 24;
      return n.length > max ? `${n.slice(0, max - 1)}…` : n;
    })
    .append('title').text((d) => d.species.commonName);

  lane.append('line').attr('x1', labelW).attr('x2', w - 8).attr('y1', laneH / 2).attr('y2', laneH / 2)
    .attr('stroke', css('--grid'));

  lane.each(function (l) {
    d3.select(this).selectAll('line.tick').data(l.points).join('line').attr('class', 'tick')
      .attr('x1', (p) => x(p.h)).attr('x2', (p) => x(p.h))
      .attr('y1', laneH / 2 - 8).attr('y2', laneH / 2 + 8)
      .attr('stroke', css('--ink')).attr('stroke-width', 2).attr('stroke-linecap', 'round')
      .attr('opacity', (p) => 0.35 + 0.65 * Math.min(1, p.d.confidence ?? 0.5));
  });

  // Hit layer: nearest detection within the hovered lane.
  const hit = svg.append('rect').attr('x', labelW).attr('y', top).attr('width', w - 8 - labelW)
    .attr('height', lanes.length * laneH).attr('fill', 'transparent').style('cursor', 'pointer');
  const ring = svg.append('circle').attr('r', 7).attr('fill', 'none').attr('stroke', css('--accent'))
    .attr('stroke-width', 2).style('display', 'none').style('pointer-events', 'none');

  const nearest = (event) => {
    const [mx, my] = d3.pointer(event);
    const li = Math.floor((my - top) / laneH);
    const l = lanes[li];
    if (!l || !l.points.length) return null;
    const hx = x.invert(mx);
    let best = l.points[0];
    for (const p of l.points) if (Math.abs(p.h - hx) < Math.abs(best.h - hx)) best = p;
    if (Math.abs(x(best.h) - mx) > 24) return null;
    return { l, p: best, li };
  };

  hit.on('pointermove', (event) => {
    const n = nearest(event);
    if (!n) { ring.style('display', 'none'); hideTip(); return; }
    ring.style('display', null).attr('cx', x(n.p.h)).attr('cy', top + n.li * laneH + laneH / 2);
    showTip(`<strong>${n.l.species.commonName}</strong><br>${n.p.label}<br>Confidence ${Math.round((n.p.d.confidence ?? 0) * 100)}%<br><span class="tip-hint">Tap to listen</span>`, event);
  }).on('pointerleave', () => { ring.style('display', 'none'); hideTip(); })
    .on('click', (event) => {
      const n = nearest(event);
      if (n) onPick?.(n.p.d);
    });
}

// Species x day heatmap.
export function heatmap(el, { matrix, names }) {
  el.innerHTML = '';
  const w = width(el);
  const narrow = w < 560;
  const labelW = narrow ? 112 : 168;
  const cols = matrix.dates.length;
  const cellW = (w - labelW - 8) / cols;
  const cellH = 20;
  const top = 4;
  const axisH = 24;
  const h = top + matrix.rows.length * cellH + axisH;
  const max = d3.max(matrix.values.flat()) || 1;
  const ramp = [css('--seq-1'), css('--seq-2'), css('--seq-3'), css('--seq-4'), css('--seq-5')];
  // Square-root steps: a few busy days shouldn't push every other day into the lightest step.
  const q = d3.scaleQuantize().domain([1, Math.sqrt(Math.max(2, max))]).range(ramp);
  const color = (v) => q(Math.sqrt(v));
  color.invertExtent = (c) => q.invertExtent(c).map((x) => x * x);
  const gap = cellW > 6 ? 2 : cellW > 3 ? 1 : 0;

  const svg = d3.select(el).append('svg').attr('width', w).attr('height', h).attr('role', 'img')
    .attr('aria-label', `Daily detections for the top ${matrix.rows.length} species over ${cols} days`);

  matrix.rows.forEach((id, ri) => {
    const name = names.get(id) || `Species ${id}`;
    const max = narrow ? 15 : 24;
    svg.append('text').attr('class', 'lane-label').attr('x', labelW - 10).attr('y', top + ri * cellH + cellH / 2 + 4)
      .attr('text-anchor', 'end').text(name.length > max ? `${name.slice(0, max - 1)}…` : name)
      .append('title').text(name);
    svg.append('g').selectAll('rect').data(matrix.values[ri].map((v, ci) => ({ v, ci }))).join('rect')
      .attr('x', (d) => labelW + d.ci * cellW).attr('y', top + ri * cellH)
      .attr('width', Math.max(0.6, cellW - gap)).attr('height', cellH - 2).attr('rx', cellW > 8 ? 3 : 0)
      .attr('fill', (d) => (d.v ? color(d.v) : css('--seq-0')))
      .on('pointermove', (event, d) => {
        showTip(`<strong>${name}</strong><br>${matrix.label ? matrix.label(d.ci) : formatDay(matrix.dates[d.ci])}: ${d.v.toLocaleString()} detection${d.v === 1 ? '' : 's'}`, event);
      })
      .on('pointerleave', hideTip);
  });

  const step = Math.ceil(cols / (narrow ? 4 : 8));
  const tickIdx = d3.range(0, cols, step);
  svg.append('g').attr('class', 'axis').selectAll('text').data(tickIdx).join('text')
    .attr('x', (ci) => labelW + ci * cellW + cellW / 2).attr('y', top + matrix.rows.length * cellH + 16)
    .attr('text-anchor', 'middle').text((ci) => (matrix.tick ? matrix.tick(ci) : formatDay(matrix.dates[ci])));

  return { max, ramp, color };
}

// Small multiples: when each species sings, 48 half-hour bins over 24 hours.
export function songClock(el, { species }) {
  el.innerHTML = '';
  const w = width(el);
  const colW = w < 560 ? w : w < 900 ? (w - 24) / 2 : (w - 48) / 3;
  species.forEach((s) => {
    const cell = document.createElement('figure');
    cell.className = 'mini';
    cell.style.width = `${colW}px`;
    const cap = document.createElement('figcaption');
    cap.innerHTML = `<span class="mini-name">${s.name}</span><span class="mini-count">${s.total.toLocaleString()}</span>`;
    cell.appendChild(cap);
    el.appendChild(cell);

    const h = 56;
    const x = d3.scaleLinear().domain([0, 24]).range([0, colW]);
    const max = d3.max(s.bins, (b) => b.count) || 1;
    const y = d3.scaleLinear().domain([0, max]).range([h - 14, 2]);
    const svg = d3.select(cell).append('svg').attr('width', colW).attr('height', h)
      .attr('role', 'img').attr('aria-label', `${s.name}: detections by time of day`);
    svg.append('line').attr('x1', 0).attr('x2', colW).attr('y1', h - 14).attr('y2', h - 14).attr('stroke', css('--axis'));
    const bw = x(0.5) - x(0) - 1;
    svg.append('g').selectAll('rect').data(s.bins).join('rect')
      .attr('x', (b) => x(b.key) + 0.5).attr('width', Math.max(1, bw))
      .attr('y', (b) => y(b.count)).attr('height', (b) => Math.max(0, h - 14 - y(b.count)))
      .attr('rx', Math.min(2, bw / 2)).attr('fill', css('--seq-4'))
      .on('pointermove', (event, b) => showTip(`<strong>${s.name}</strong><br>${formatHour(b.key)}${b.key % 1 ? ':30' : ''}: ${b.count}`, event))
      .on('pointerleave', hideTip);
    svg.append('g').attr('class', 'axis small').selectAll('text').data([0, 6, 12, 18]).join('text')
      .attr('x', (d) => x(d) + (d === 0 ? 0 : 0)).attr('y', h - 2).attr('text-anchor', (d) => (d === 0 ? 'start' : 'middle'))
      .text((d) => formatHour(d));
  });
}

// Stacked small multiples sharing one time axis (never two y-scales on one plot).
export function multiples(el, { panels, domain, timeZone }) {
  el.innerHTML = '';
  const w = width(el);
  const left = 44;
  const right = 8;
  const x = d3.scaleTime().domain(domain).range([left, w - right]);
  const fmt = (d) => new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'short', hour: 'numeric' }).format(d);
  const spanDays = (domain[1] - domain[0]) / 86400000;

  panels.forEach((p, i) => {
    const last = i === panels.length - 1;
    const h = 92 + (last ? 20 : 0);
    const plotB = 84;
    const fig = document.createElement('figure');
    fig.className = 'panel';
    const latest = p.points.at(-1);
    const now = p.summary ? p.summary(p.points) : latest ? `Now ${p.format(latest.v)}` : 'No readings';
    fig.innerHTML = `<figcaption><span>${p.label}</span><span class="panel-now">${now}</span></figcaption>`;
    el.appendChild(fig);
    const svg = d3.select(fig).append('svg').attr('width', w).attr('height', h).attr('role', 'img').attr('aria-label', p.label);
    if (!p.points.length) return;
    const ext = d3.extent(p.points, (d) => d.v);
    const y = d3.scaleLinear().domain(p.bars ? [0, ext[1] || 1] : ext).nice(3).range([plotB, 8]);

    svg.append('g').selectAll('line').data(y.ticks(3)).join('line')
      .attr('x1', left).attr('x2', w - right).attr('y1', (d) => y(d)).attr('y2', (d) => y(d)).attr('stroke', css('--grid'));
    svg.append('g').attr('class', 'axis').selectAll('text').data(y.ticks(3)).join('text')
      .attr('x', left - 6).attr('y', (d) => y(d) + 4).attr('text-anchor', 'end').text((d) => p.tick(d));

    if (p.bars) {
      const bw = Math.max(1, x(new Date(domain[0].getTime() + p.bucketMs)) - x(domain[0]) - 2);
      svg.append('g').selectAll('rect').data(p.points).join('rect')
        .attr('x', (d) => x(d.t) - bw / 2).attr('width', bw)
        .attr('y', (d) => y(d.v)).attr('height', (d) => plotB - y(d.v)).attr('rx', Math.min(3, bw / 2))
        .attr('fill', css('--seq-4'));
    } else {
      svg.append('path').datum(p.points)
        .attr('d', d3.line().defined((d) => d.v != null).x((d) => x(d.t)).y((d) => y(d.v)).curve(d3.curveMonotoneX))
        .attr('fill', 'none').attr('stroke', css('--ink')).attr('stroke-width', 2);
    }
    svg.append('line').attr('x1', left).attr('x2', w - right).attr('y1', plotB).attr('y2', plotB).attr('stroke', css('--axis'));

    if (last) {
      const multiDay = spanDays > 1.5;
      const dayFmt = (d) => new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'short' }).format(d);
      const hourFmt = (d) => new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric' }).format(d);
      const room = Math.floor((w - left - right) / (multiDay ? 44 : 56));
      const ticks = multiDay
        ? x.ticks(d3.timeDay.every(Math.max(1, Math.ceil(spanDays / room))))
        : x.ticks(Math.min(8, room));
      svg.append('g').attr('class', 'axis').selectAll('text').data(ticks).join('text')
        .attr('x', (d) => x(d)).attr('y', plotB + 16).attr('text-anchor', 'middle').text(multiDay ? dayFmt : hourFmt);
    }

    // Crosshair + tooltip.
    const cross = svg.append('line').attr('y1', 8).attr('y2', plotB).attr('stroke', css('--ink-2')).style('display', 'none');
    const dot = svg.append('circle').attr('r', 4).attr('fill', css('--ink')).attr('stroke', css('--surface')).attr('stroke-width', 2).style('display', 'none');
    const bis = d3.bisector((d) => d.t).center;
    svg.append('rect').attr('x', left).attr('y', 0).attr('width', w - left - right).attr('height', plotB)
      .attr('fill', 'transparent')
      .on('pointermove', (event) => {
        const [mx] = d3.pointer(event);
        const d = p.points[bis(p.points, x.invert(mx))];
        if (!d) return;
        cross.style('display', null).attr('x1', x(d.t)).attr('x2', x(d.t));
        dot.style('display', null).attr('cx', x(d.t)).attr('cy', y(d.v));
        showTip(`<strong>${p.format(d.v)}</strong><br>${fmt(d.t)}`, event);
      })
      .on('pointerleave', () => { cross.style('display', 'none'); dot.style('display', 'none'); hideTip(); });
  });
}

// Accessible table twin for any chart.
export function table(el, { columns, rows, caption }) {
  el.innerHTML = '';
  const t = document.createElement('table');
  if (caption) t.createCaption().textContent = caption;
  const head = t.createTHead().insertRow();
  columns.forEach((c) => {
    const th = document.createElement('th');
    th.textContent = c.label;
    if (c.numeric) th.className = 'num';
    head.appendChild(th);
  });
  const body = t.createTBody();
  rows.forEach((r) => {
    const tr = body.insertRow();
    columns.forEach((c) => {
      const td = tr.insertCell();
      td.textContent = c.value(r);
      if (c.numeric) td.className = 'num';
    });
  });
  el.appendChild(t);
}

// One strip of sky color per day, midnight to midnight; tap or hover for the time and how the light compared.
export function skyRibbons(el, { sky, timeZone }) {
  el.innerHTML = '';
  if (!sky.days.length) return;
  const w = width(el);
  const left = 56;
  const right = 8;
  const plotW = w - left - right;
  const rowH = 18;
  const fig = document.createElement('figure');
  fig.className = 'panel sky';
  fig.innerHTML = '<figcaption><span>Sky color</span></figcaption>';
  el.appendChild(fig);
  const dpr = window.devicePixelRatio || 1;
  const dayLabel = (iso) => new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric' }).format(new Date(`${iso}T12:00:00Z`));
  const clock = (i) => {
    const mins = i * sky.minutes;
    const h = Math.floor(mins / 60), m = mins % 60;
    return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
  };

  for (const day of sky.days) {
    const row = document.createElement('div');
    row.className = 'sky-row';
    row.style.paddingLeft = `${left}px`;
    const label = document.createElement('span');
    label.className = 'sky-day';
    label.style.width = `${left - 8}px`;
    label.textContent = dayLabel(day.date);
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(plotW * dpr);
    canvas.height = Math.round(rowH * dpr);
    canvas.style.width = `${plotW}px`;
    canvas.style.height = `${rowH}px`;
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', `Sky color on ${dayLabel(day.date)}`);
    const ctx = canvas.getContext('2d');
    const n = day.cells.length;
    const colors = day.cells.map((c) => skyColor(c, sky));
    colors.forEach((col, i) => {
      if (!col) return;
      ctx.fillStyle = skyCss(col);
      const x0 = Math.floor((i / n) * canvas.width);
      const x1 = Math.ceil(((i + 1) / n) * canvas.width);
      ctx.fillRect(x0, 0, x1 - x0, canvas.height);
    });
    const at = (e) => Math.min(n - 1, Math.max(0, Math.floor(((e.clientX - canvas.getBoundingClientRect().left) / plotW) * n)));
    canvas.addEventListener('pointermove', (e) => {
      const i = at(e);
      showTip(`<strong>${dayLabel(day.date)}, ${clock(i)}</strong><br>${skyWords(colors[i])}`, e);
    });
    canvas.addEventListener('pointerleave', hideTip);
    row.append(label, canvas);
    fig.appendChild(row);
  }

  const axis = document.createElement('div');
  axis.className = 'sky-axis axis';
  axis.style.marginLeft = `${left}px`;
  axis.style.width = `${plotW}px`;
  for (const [h, text] of [[0, '12 AM'], [6, '6 AM'], [12, '12 PM'], [18, '6 PM'], [24, '12 AM']]) {
    const t = document.createElement('span');
    t.textContent = text;
    t.style.left = `${(h / 24) * 100}%`;
    axis.appendChild(t);
  }
  fig.appendChild(axis);
}
