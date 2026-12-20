// Sunrise and sunset (NOAA simplified algorithm). Returns Date objects or null at polar day/night.
const rad = Math.PI / 180;

export function sunTimes(date, lat, lon) {
  const jd0 = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()) / 86400000 + 2440587.5;
  const n = Math.ceil(jd0 - 2451545 + 0.0008);
  const jStar = n - lon / 360;
  const M = (357.5291 + 0.98560028 * jStar) % 360;
  const C = 1.9148 * Math.sin(M * rad) + 0.02 * Math.sin(2 * M * rad) + 0.0003 * Math.sin(3 * M * rad);
  const lambda = (M + C + 180 + 102.9372) % 360;
  const jTransit = 2451545 + jStar + 0.0053 * Math.sin(M * rad) - 0.0069 * Math.sin(2 * lambda * rad);
  const sinDec = Math.sin(lambda * rad) * Math.sin(23.4397 * rad);
  const cosDec = Math.cos(Math.asin(sinDec));
  const cosH = (Math.sin(-0.833 * rad) - Math.sin(lat * rad) * sinDec) / (Math.cos(lat * rad) * cosDec);
  if (cosH < -1 || cosH > 1) return { sunrise: null, sunset: null };
  const H = Math.acos(cosH) / rad;
  const toDate = (j) => new Date((j - 2440587.5) * 86400000);
  return { sunrise: toDate(jTransit - H / 360), sunset: toDate(jTransit + H / 360) };
}
