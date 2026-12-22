// The species map: either a heat layer of the share of nearby stations that heard the bird, one week at a time,
// or a dot for each station that heard it.
import { loadLeaflet, tiles, stationDots } from './map.js';
import { density, shareGrid } from './heat.js';
import { nearestLongitude } from './data.js';

const CELL = 4;
const HEAT_MAX_ZOOM = 9;
const DOTS_MAX_ZOOM = 18;

function rgb(hex) {
  const n = parseInt(hex.replace('#', ''), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export async function heatMap(el) {
  const L = await loadLeaflet();
  const map = L.map(el, { worldCopyJump: true, zoomSnap: 0.5, maxZoom: HEAT_MAX_ZOOM });
  const fitWorld = () => map.setMinZoom(Math.max(1, Math.log2(el.clientWidth / 256)));
  fitWorld();
  map.on('resize', fitWorld);
  map.setView([30, -40], map.getMinZoom());
  tiles(L).addTo(map);

  const canvas = L.DomUtil.create('canvas', 'heat-canvas leaflet-zoom-hide');
  map.getPanes().overlayPane.appendChild(canvas);
  const ctx = canvas.getContext('2d');
  const small = document.createElement('canvas');
  const sctx = small.getContext('2d');

  let heard = [];
  let listening = [];
  let scale = 1;
  let top = 1;
  let dots = null;
  let base = null; // listening stations, spread over the current view; only changes when the view does

  const project = (list, center) => list.map((p) => {
    const pt = map.latLngToContainerPoint([p.lat, nearestLongitude(p.lon, center)]);
    return { x: pt.x, y: pt.y, w: p.w };
  });

  function draw() {
    if (dots) return;
    const size = map.getSize();
    L.DomUtil.setPosition(canvas, map.containerPointToLayerPoint([0, 0]));
    canvas.width = size.x;
    canvas.height = size.y;
    if (!listening.length) return;
    const center = map.getCenter().lng;
    // Spots are about 120 km across, but never smaller than a few pixels.
    const metersPerPx = (156543 * Math.cos((map.getCenter().lat * Math.PI) / 180)) / 2 ** map.getZoom();
    const radius = Math.max(1.5, Math.min(7, 60000 / metersPerPx / CELL));
    const opts = { width: size.x, height: size.y, cell: CELL, radius };
    base ||= density(project(listening, center), opts);
    const g = shareGrid(density(project(heard, center), opts), base, scale);
    const cs = getComputedStyle(document.documentElement);
    const lo = rgb(cs.getPropertyValue('--heat-lo').trim());
    const hi = rgb(cs.getPropertyValue('--heat-hi').trim());
    small.width = g.w;
    small.height = g.h;
    const img = sctx.createImageData(g.w, g.h);
    for (let i = 0; i < g.w * g.h; i++) {
      const v = Math.min(1, g.share[i] / top);
      if (v <= 0.01 || g.cover[i] <= 0) continue;
      const o = i * 4;
      img.data[o] = lo[0] + (hi[0] - lo[0]) * v;
      img.data[o + 1] = lo[1] + (hi[1] - lo[1]) * v;
      img.data[o + 2] = lo[2] + (hi[2] - lo[2]) * v;
      img.data[o + 3] = 255 * g.cover[i] * Math.min(1, v * 4) * (0.35 + 0.4 * v);
    }
    sctx.putImageData(img, 0, 0);
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(small, 0, 0, g.w * CELL, g.h * CELL);
  }

  let pending = false;
  const redraw = () => {
    if (pending) return;
    pending = true;
    requestAnimationFrame(() => { pending = false; draw(); });
  };
  map.on('moveend zoomend resize', () => { base = null; redraw(); });

  return {
    map,
    // `top` is the share drawn at full strength; `scale` corrects for stations that weren't recording that week.
    setListening(points) { listening = points; base = null; redraw(); },
    // Frame the middle 96% of the given points, so a stray far-off station doesn't zoom the map out.
    // Not animated: a glide still running would undo a move to the visitor's own area.
    fit(points) {
      if (!points.length) return;
      const q = (xs, f) => xs[Math.min(xs.length - 1, Math.floor(f * xs.length))];
      const lats = points.map((p) => p.lat).sort((a, b) => a - b);
      const mid = q(points.map((p) => p.lon).sort((a, b) => a - b), 0.5);
      const lons = points.map((p) => nearestLongitude(p.lon, mid)).sort((a, b) => a - b);
      map.fitBounds([[q(lats, 0.02), q(lons, 0.02)], [q(lats, 0.98), q(lons, 0.98)]], { padding: [24, 24], maxZoom: 6, animate: false });
    },
    setWeek(points, { scale: s = 1, top: t = 1 } = {}) {
      heard = points;
      scale = s;
      top = t;
      redraw();
    },
    // Show a dot for each of these stations in place of the heat.
    showDots(stations, popup) {
      dots?.remove();
      map.closePopup();
      canvas.style.display = 'none';
      map.setMaxZoom(DOTS_MAX_ZOOM);
      dots = stationDots(L, map, stations, popup, { hover: true });
    },
    showHeat() {
      if (!dots) return;
      map.closePopup();
      dots.remove();
      dots = null;
      canvas.style.display = '';
      map.setMaxZoom(HEAT_MAX_ZOOM);
      base = null;
      redraw();
    },
    countInView(stations) {
      const view = map.getBounds();
      const center = map.getCenter().lng;
      return stations.filter((s) => view.contains([s.lat, nearestLongitude(s.lon, center)])).length;
    },
  };
}
