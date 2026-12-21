// Bat clips are recorded at 128 or 250 kHz, and the calls in them are too high to hear.

// Sample rate from a FLAC file's header, or null for any other file.
export function flacRate(arrayBuffer) {
  if (arrayBuffer.byteLength < 21) return null;
  const b = new Uint8Array(arrayBuffer, 0, 21);
  if (String.fromCharCode(...b.subarray(0, 4)) !== 'fLaC') return null;
  return (b[18] << 12) | (b[19] << 4) | (b[20] >> 4);
}

export const isUltrasonic = (rate) => rate > 96000;

// Lowest pitch treated as a bat call. Insects and electrical hum sit below it.
export const BAT_MIN_HZ = 15000;

// The strongest pitch among short sounds. Each pitch is compared with its own usual level,
// so a steady electronic tone doesn't win.
function loudestPitch({ frames, sampleRate, size }) {
  const hzPerBin = sampleRate / size;
  let best = 0;
  let bestHz = 25000;
  const col = new Float32Array(frames.length);
  for (let k = Math.ceil(BAT_MIN_HZ / hzPerBin); k < (size / 2) * 0.95; k++) {
    for (let f = 0; f < frames.length; f++) col[f] = frames[f][k];
    const cut = col.slice().sort()[Math.floor(frames.length / 2)] + 15;
    let sum = 0;
    for (const db of col) if (db > cut) sum += 10 ** (db / 10);
    if (sum > best) { best = sum; bestHz = k * hzPerBin; }
  }
  return bestHz;
}

// Works like a hand-held bat detector tuned to the call: moves the band around the loudest call
// down so the call lands at 4 kHz. Timing is unchanged, and a call that sweeps down still does.
export function shiftDown(samples, rate, spectrum) {
  const step = Math.round(rate / 32000);
  const outRate = rate / step;
  const drop = loudestPitch(spectrum) - 4000;
  const half = 6500;
  const mid = drop + 1000 + half; // keeps 1 to 14 kHz of what comes out
  const n = Math.round(rate / 1250) | 1;
  const m = (n - 1) / 2;
  // A band-pass filter with a complex output, so nothing from the other side of the band folds in.
  const hr = new Float32Array(n);
  const hi = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i - m;
    const sinc = t ? Math.sin((2 * Math.PI * half * t) / rate) / (Math.PI * t) : (2 * half) / rate;
    const h = 2 * sinc * (0.5 - 0.5 * Math.cos((2 * Math.PI * (i + 1)) / (n + 1)));
    hr[i] = h * Math.cos((2 * Math.PI * mid * t) / rate);
    hi[i] = h * Math.sin((2 * Math.PI * mid * t) / rate);
  }
  const out = new Float32Array(Math.floor(samples.length / step));
  for (let o = 0; o < out.length; o++) {
    const c = o * step;
    let re = 0;
    let im = 0;
    for (let i = Math.max(0, c + m - samples.length + 1); i < n && c + m - i >= 0; i++) {
      const v = samples[c + m - i];
      re += v * hr[i];
      im += v * hi[i];
    }
    const a = (2 * Math.PI * ((drop * c) % rate)) / rate;
    out[o] = re * Math.cos(a) + im * Math.sin(a);
  }
  // Every clip opens with a 2 ms click from the recorder, far louder than the bats. Drop it, and fade
  // both ends, since a call is often cut off mid-sound.
  const skip = Math.round(outRate * 0.004);
  const fade = Math.round(outRate * 0.004);
  out.fill(0, 0, skip);
  for (let i = 0; i < fade; i++) {
    out[skip + i] *= i / fade;
    out[out.length - 1 - i] *= i / fade;
  }
  return { samples: out, rate: outRate };
}
