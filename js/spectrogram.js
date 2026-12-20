// Field-guide sonogram: decode the clip in the browser, run an STFT, draw ink on paper.

export function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k;
        const b = a + len / 2;
        const tr = re[b] * cr - im[b] * ci;
        const ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr;
        im[b] = im[a] - ti;
        re[a] += tr;
        im[a] += ti;
        const nr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = nr;
      }
    }
  }
}

// Returns { frames: Float32Array[] (dB), sampleRate, hop, size }.
export function stft(samples, sampleRate, size = 1024, hop = 256) {
  const win = new Float32Array(size).map((_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (size - 1)));
  const frames = [];
  for (let start = 0; start + size <= samples.length; start += hop) {
    const re = new Float32Array(size);
    const im = new Float32Array(size);
    for (let i = 0; i < size; i++) re[i] = samples[start + i] * win[i];
    fft(re, im);
    const mag = new Float32Array(size / 2);
    for (let k = 0; k < size / 2; k++) mag[k] = 10 * Math.log10(re[k] * re[k] + im[k] * im[k] + 1e-12);
    frames.push(mag);
  }
  return { frames, sampleRate, hop, size };
}

let audioCtx = null;
function ctx() {
  audioCtx ||= new (window.AudioContext || window.webkitAudioContext)();
  return audioCtx;
}

// Call from inside a tap or click: phones only allow audio to start from a user gesture.
export function unlockAudio() {
  const c = ctx();
  if (c.state === 'suspended') c.resume();
}

const cache = new Map();
export async function loadClip(url) {
  if (!cache.has(url)) {
    cache.set(url, fetch(url)
      .then((r) => {
        if (!r.ok) throw new Error(`Clip returned ${r.status}`);
        return r.arrayBuffer();
      })
      .then((buf) => ctx().decodeAudioData(buf)));
  }
  return cache.get(url);
}

// Draws the sonogram (0 to maxHz) and returns the drawing geometry.
export function drawSonogram(canvas, buffer, { minHz = 400, maxHz = 11000, ink = [31, 42, 36], paper = [238, 242, 236] } = {}) {
  const dpr = window.devicePixelRatio || 1;
  const w = Math.round(canvas.clientWidth * dpr);
  const h = Math.round(canvas.clientHeight * dpr);
  canvas.width = w;
  canvas.height = h;
  const g = canvas.getContext('2d');
  const samples = buffer.getChannelData(0);
  const { frames, sampleRate, size } = stft(samples, buffer.sampleRate);
  if (!frames.length) return;
  const hzPerBin = sampleRate / size;
  const bins = Math.min(size / 2, Math.floor(maxHz / hzPerBin));
  const k0 = Math.ceil(minHz / hzPerBin);

  // Denoise: subtract each frequency's median level, so steady hiss and hum fall away and calls stand out.
  const median = new Float32Array(bins);
  const col = new Float32Array(frames.length);
  for (let k = 0; k < bins; k++) {
    for (let f = 0; f < frames.length; f++) col[f] = frames[f][k];
    median[k] = col.slice().sort()[Math.floor(frames.length / 2)];
  }
  const all = [];
  for (let f = 0; f < frames.length; f += 2) for (let k = k0; k < bins; k += 2) all.push(frames[f][k] - median[k]);
  all.sort((a, b) => a - b);
  const floor = Math.max(3, all[Math.floor(all.length * 0.9)]);
  const ceil = Math.max(floor + 6, all[Math.floor(all.length * 0.9995)]);

  const img = g.createImageData(w, h);
  for (let x = 0; x < w; x++) {
    const frame = frames[Math.min(frames.length - 1, Math.floor((x / w) * frames.length))];
    for (let y = 0; y < h; y++) {
      const k = k0 + Math.floor(((h - 1 - y) / h) * (bins - k0));
      let t = (frame[k] - median[k] - floor) / (ceil - floor);
      t = Math.max(0, Math.min(1, t)) ** 0.7;
      const i = (y * w + x) * 4;
      img.data[i] = paper[0] + (ink[0] - paper[0]) * t;
      img.data[i + 1] = paper[1] + (ink[1] - paper[1]) * t;
      img.data[i + 2] = paper[2] + (ink[2] - paper[2]) * t;
      img.data[i + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
}

let current = null;
export function stopPlayback() {
  if (current) {
    current.onended = null;
    try { current.stop(); } catch { /* already stopped */ }
    current = null;
  }
}

// Station recordings are stored very quietly (peaks around -50 to -70 dBFS), so played as-is they're
// inaudible. Like BirdWeather's own player, lift the loudest 5% of 50 ms windows to about -20 dBFS,
// but never so far that the peak clips, and never more than 500x.
export function autoGain(samples, sampleRate, { target = 0.1, ceiling = 0.89, max = 500 } = {}) {
  const win = Math.max(1, Math.floor(sampleRate * 0.05));
  let mean = 0;
  for (let i = 0; i < samples.length; i++) mean += samples[i];
  mean /= samples.length || 1;
  const rms = [];
  let peak = 0;
  for (let i = 0; i < samples.length; i += win) {
    let sum = 0;
    const end = Math.min(samples.length, i + win);
    for (let j = i; j < end; j++) {
      const v = samples[j] - mean;
      sum += v * v;
      peak = Math.max(peak, Math.abs(samples[j]));
    }
    rms.push(Math.sqrt(sum / (end - i)));
  }
  rms.sort((x, y) => x - y);
  const loud = rms[Math.floor(rms.length * 0.95)] || 0;
  let g = max;
  if (loud > 0) g = Math.min(g, target / loud);
  if (peak > 0) g = Math.min(g, ceiling / peak);
  return g;
}

// Plays [start, end] seconds of the buffer; onProgress(fractionOfWholeClip) each frame.
export function play(buffer, { start = 0, end = buffer.duration, onProgress, onEnd } = {}) {
  stopPlayback();
  const c = ctx();
  if (c.state === 'suspended') c.resume();
  const src = c.createBufferSource();
  src.buffer = buffer;
  // Gain is set from the part being played, so a loud bump elsewhere in the file doesn't mute it.
  const rate = buffer.sampleRate;
  const segment = buffer.getChannelData(0).subarray(Math.floor(start * rate), Math.ceil(end * rate));
  const gain = c.createGain();
  gain.gain.value = autoGain(segment, rate);
  src.connect(gain);
  gain.connect(c.destination);
  const t0 = c.currentTime;
  src.start(0, start, Math.max(0.05, end - start));
  current = src;
  const tick = () => {
    if (current !== src) return;
    const pos = start + (c.currentTime - t0);
    onProgress?.(Math.min(1, pos / buffer.duration));
    if (pos < end) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  src.onended = () => {
    if (current === src) current = null;
    onEnd?.();
  };
}
