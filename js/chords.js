// Chord, beat and bar analysis. A port of the Android app's analysis (the Windows app uses the same
// algorithm): spectrum -> sustained harmonic peaks -> chroma + bass chroma, corrected for tuning ->
// chord templates -> Viterbi smoothing; beats from onset strength + dynamic programming.

export const SAMPLE_RATE = 11025;
export const MAX_SECONDS = 15 * 60;

const FFT_SIZE = 8192;
const HOP = 2048;
const MIN_FREQ = 55;
const MAX_FREQ = 2000;
const BASS_WEIGHT = 0.12;
const SEVENTH_PENALTY = 0.025;
const DIATONIC_BONUS = 0.03;
const NO_CHORD_SCORE = 0.55;
const EMISSION_SHARPNESS = 18;
const STAY_PROBABILITY = 0.85;
const MIN_SEGMENT_MS = 350;

export const QUALITIES = [
  { suffix: "", intervals: [0, 4, 7] },
  { suffix: "m", intervals: [0, 3, 7] },
  { suffix: "7", intervals: [0, 4, 7, 10] },
  { suffix: "maj7", intervals: [0, 4, 7, 11] },
  { suffix: "m7", intervals: [0, 3, 7, 10] },
];
const STATE_COUNT = 12 * QUALITIES.length + 1; // last state = no chord
const NO_CHORD_STATE = STATE_COUNT - 1;

const SHARPS = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
const FLATS = ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"];
const FLAT_MAJOR_KEYS = [5, 10, 3, 8, 1];

const mod = (x, n) => ((x % n) + n) % n;

/** Index of the segment/bar playing at ms, or -1 if the list is empty. */
export function indexAt(items, ms) {
  if (!items.length) return -1;
  let low = 0;
  let high = items.length - 1;
  while (low < high) {
    const mid = (low + high + 1) >> 1;
    if (items[mid].startMs <= ms) low = mid;
    else high = mid - 1;
  }
  return low;
}

const usesFlats = (root, minor) => FLAT_MAJOR_KEYS.includes(mod(minor ? root + 3 : root, 12));

/** Chord symbol as it sounds after shifting the song by `transpose` semitones. */
export function chordName(root, quality, analysis, transpose = 0) {
  if (root < 0) return "–";
  const names = usesFlats(mod(analysis.keyRoot + transpose, 12), analysis.keyMinor) ? FLATS : SHARPS;
  return names[mod(root + transpose, 12)] + QUALITIES[quality].suffix;
}

export function keyName(analysis, transpose = 0) {
  const root = mod(analysis.keyRoot + transpose, 12);
  const names = usesFlats(root, analysis.keyMinor) ? FLATS : SHARPS;
  return names[root] + (analysis.keyMinor ? " 단조" : " 장조");
}

/** Windowed-sinc conversion of mono audio to SAMPLE_RATE. */
export function resample(input, inputRate) {
  const length = Math.min(Math.floor((input.length * SAMPLE_RATE) / inputRate), MAX_SECONDS * SAMPLE_RATE);
  if (inputRate === SAMPLE_RATE) return input.slice(0, length);
  const PHASES = 256;
  const step = inputRate / SAMPLE_RATE;
  const cutoff = (0.45 * Math.min(inputRate, SAMPLE_RATE)) / inputRate;
  const half = Math.ceil((8 * inputRate) / Math.min(inputRate, SAMPLE_RATE));
  const kernels = [];
  for (let p = 0; p < PHASES; p++) {
    const kernel = new Float64Array(2 * half);
    let sum = 0;
    for (let i = 0; i < kernel.length; i++) {
      const x = i - half + 1 - p / PHASES;
      const sinc = x === 0 ? 2 * cutoff : Math.sin(2 * Math.PI * cutoff * x) / (Math.PI * x);
      kernel[i] = sinc * (0.5 + 0.5 * Math.cos((Math.PI * x) / half));
      sum += kernel[i];
    }
    for (let i = 0; i < kernel.length; i++) kernel[i] /= sum;
    kernels.push(kernel);
  }
  const output = new Float32Array(length);
  for (let n = 0; n < length; n++) {
    const position = n * step;
    const whole = Math.floor(position);
    const kernel = kernels[Math.floor((position - whole) * PHASES)];
    const first = whole - half + 1;
    let value = 0;
    for (let i = 0; i < kernel.length; i++) {
      const j = first + i;
      if (j >= 0 && j < input.length) value += input[j] * kernel[i];
    }
    output[n] = value;
  }
  return output;
}

function makeFft(size) {
  const cos = new Float64Array(size / 2);
  const sin = new Float64Array(size / 2);
  for (let i = 0; i < size / 2; i++) {
    cos[i] = Math.cos((-2 * Math.PI * i) / size);
    sin[i] = Math.sin((-2 * Math.PI * i) / size);
  }
  return (re, im) => {
    let j = 0;
    for (let i = 1; i < size; i++) {
      let bit = size >> 1;
      while (j & bit) {
        j ^= bit;
        bit >>= 1;
      }
      j |= bit;
      if (i < j) {
        let t = re[i];
        re[i] = re[j];
        re[j] = t;
        t = im[i];
        im[i] = im[j];
        im[j] = t;
      }
    }
    for (let length = 2; length <= size; length <<= 1) {
      const half = length >> 1;
      const stride = size / length;
      for (let base = 0; base < size; base += length) {
        for (let k = 0; k < half; k++) {
          const wr = cos[k * stride];
          const wi = sin[k * stride];
          const a = base + k;
          const b = a + half;
          const tr = re[b] * wr - im[b] * wi;
          const ti = re[b] * wi + im[b] * wr;
          re[b] = re[a] - tr;
          im[b] = im[a] - ti;
          re[a] += tr;
          im[a] += ti;
        }
      }
    }
  };
}

const hann = (size) => Float64Array.from({ length: size }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / size));

function loadFrame(samples, start, window, re, im) {
  for (let n = 0; n < window.length; n++) {
    const i = start + n;
    re[n] = i >= 0 && i < samples.length ? samples[i] * window[n] : 0;
    im[n] = 0;
  }
}

function computeSpectra(samples, onProgress) {
  const count = Math.floor(samples.length / HOP) + 1;
  const bins = Math.floor((MAX_FREQ * FFT_SIZE) / SAMPLE_RATE) + 2;
  const fft = makeFft(FFT_SIZE);
  const window = hann(FFT_SIZE);
  const re = new Float64Array(FFT_SIZE);
  const im = new Float64Array(FFT_SIZE);
  const spectra = [];
  const loudness = new Float64Array(count);
  for (let i = 0; i < count; i++) {
    if (i % 64 === 0) onProgress((0.5 * i) / count);
    loadFrame(samples, i * HOP - FFT_SIZE / 2, window, re, im);
    fft(re, im);
    const spectrum = new Float64Array(bins);
    for (let k = 0; k < bins; k++) spectrum[k] = Math.sqrt(re[k] * re[k] + im[k] * im[k]);
    spectra.push(spectrum);

    let energy = 0;
    let n = 0;
    for (let j = Math.max(0, i * HOP - HOP / 2); j < Math.min(samples.length, i * HOP + HOP / 2); j++, n++) {
      energy += samples[j] * samples[j];
    }
    loudness[i] = n ? Math.sqrt(energy / n) : 0;
  }
  return { spectra, loudness };
}

/** Sustained spectral peaks per frame: a median over time removes drum hits and clicks. */
function extractPeaks(spectra, onProgress) {
  const bins = spectra[0].length;
  const minBin = Math.max(2, Math.floor((MIN_FREQ * FFT_SIZE) / SAMPLE_RATE));
  const harmonic = new Float64Array(bins);
  const prefix = new Float64Array(bins + 1);
  const removed = new Float64Array(bins);
  const window = new Float64Array(5);

  return spectra.map((_, i) => {
    if (i % 64 === 0) onProgress(0.5 + (0.2 * i) / spectra.length);
    const from = Math.max(0, i - 2);
    const count = Math.min(spectra.length - 1, i + 2) - from + 1;
    for (let k = 0; k < bins; k++) {
      for (let j = 0; j < count; j++) {
        // insertion sort: the window is tiny
        const v = spectra[from + j][k];
        let p = j - 1;
        while (p >= 0 && window[p] > v) {
          window[p + 1] = window[p];
          p--;
        }
        window[p + 1] = v;
      }
      harmonic[k] = window[count >> 1];
      prefix[k + 1] = prefix[k] + harmonic[k];
    }
    // Subtract the local average so broadband noise doesn't count as pitch content.
    for (let k = 0; k < bins; k++) {
      const half = Math.max(6, Math.floor(k * 0.12));
      const lo = Math.max(0, k - half);
      const hi = Math.min(bins, k + half + 1);
      removed[k] = Math.max(0, harmonic[k] - (prefix[hi] - prefix[lo]) / (hi - lo));
    }
    const peaks = [];
    for (let k = minBin; k < bins - 1; k++) {
      const value = removed[k];
      if (value <= 1e-4 || value < removed[k - 1] || value <= removed[k + 1]) continue;
      const a = Math.log(harmonic[k - 1] + 1e-9);
      const b = Math.log(harmonic[k] + 1e-9);
      const c = Math.log(harmonic[k + 1] + 1e-9);
      const curve = a - 2 * b + c;
      const offset = curve < 0 ? Math.max(-0.5, Math.min(0.5, (0.5 * (a - c)) / curve)) : 0;
      const frequency = ((k + offset) * SAMPLE_RATE) / FFT_SIZE;
      if (frequency < MIN_FREQ || frequency > MAX_FREQ) continue;
      peaks.push({ midi: 69 + 12 * Math.log2(frequency / 440), amplitude: value });
    }
    return peaks;
  });
}

function estimateTuning(peaks) {
  let x = 0;
  let y = 0;
  for (const frame of peaks) {
    for (const peak of frame) {
      if (peak.midi < 43 || peak.midi > 90) continue;
      const angle = 2 * Math.PI * (peak.midi - Math.round(peak.midi));
      x += peak.amplitude * Math.cos(angle);
      y += peak.amplitude * Math.sin(angle);
    }
  }
  return x === 0 && y === 0 ? 0 : Math.atan2(y, x) / (2 * Math.PI);
}

function normalize(vector) {
  let sum = 0;
  for (const v of vector) sum += v * v;
  if (sum <= 0) return vector;
  const scale = 1 / Math.sqrt(sum);
  for (let i = 0; i < vector.length; i++) vector[i] *= scale;
  return vector;
}

function frameChroma(peaks, tuning) {
  const chroma = new Float64Array(12);
  const bass = new Float64Array(12);
  for (const peak of peaks) {
    const midi = peak.midi - tuning;
    const note = Math.round(midi);
    const closeness = Math.cos((midi - note) * Math.PI) ** 2;
    const value = Math.sqrt(peak.amplitude) * closeness;
    const pitchClass = mod(note, 12);
    if (note >= 40 && note <= 88) {
      chroma[pitchClass] += value * (note <= 76 ? 1 : 1 - (note - 76) / 16);
    }
    if (note >= 33 && note <= 54) bass[pitchClass] += value;
  }
  normalize(chroma);
  const strongest = Math.max(...bass);
  if (strongest > 0) for (let i = 0; i < 12; i++) bass[i] /= strongest;
  return { chroma, bass };
}

function correlation(a, b) {
  const meanA = a.reduce((s, v) => s + v, 0) / a.length;
  const meanB = b.reduce((s, v) => s + v, 0) / b.length;
  let top = 0;
  let sa = 0;
  let sb = 0;
  for (let i = 0; i < a.length; i++) {
    top += (a[i] - meanA) * (b[i] - meanB);
    sa += (a[i] - meanA) ** 2;
    sb += (b[i] - meanB) ** 2;
  }
  return sa <= 0 || sb <= 0 ? 0 : top / Math.sqrt(sa * sb);
}

function estimateKey(frames, silent) {
  const total = new Array(12).fill(0);
  frames.forEach((f, i) => {
    if (!silent[i]) for (let p = 0; p < 12; p++) total[p] += f.chroma[p] + 0.3 * f.bass[p];
  });
  // Krumhansl-Kessler key profiles.
  const major = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
  const minor = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
  let best = { root: 0, minor: false };
  let bestScore = -Infinity;
  for (let root = 0; root < 12; root++) {
    for (const isMinor of [false, true]) {
      const profile = isMinor ? minor : major;
      const score = correlation(total, total.map((_, i) => profile[mod(i - root, 12)]));
      if (score > bestScore) {
        bestScore = score;
        best = { root, minor: isMinor };
      }
    }
  }
  return best;
}

/** Expected chroma of a chord, including the pitch classes its overtones add. */
function template(root, quality) {
  const result = new Float64Array(12);
  for (const interval of QUALITIES[quality].intervals) {
    let strength = 1;
    for (const offset of [0, 0, 7, 0, 4, 7]) {
      result[(root + interval + offset) % 12] += strength;
      strength *= 0.55;
    }
  }
  return normalize(result);
}

function isDiatonic(root, quality, key) {
  const degree = mod(root - (key.minor ? (key.root + 3) % 12 : key.root), 12);
  const suffix = QUALITIES[quality].suffix;
  if (suffix === "") return [0, 5, 7].includes(degree) || (key.minor && degree === 4);
  if (suffix === "m" || suffix === "m7") return [2, 4, 9].includes(degree);
  if (suffix === "7") return degree === 7 || (key.minor && degree === 4);
  return degree === 0 || degree === 5;
}

function decode(frames, silent, key) {
  const templates = [];
  const priors = [];
  for (let s = 0; s < NO_CHORD_STATE; s++) {
    const quality = Math.floor(s / 12);
    templates.push(template(s % 12, quality));
    let prior = QUALITIES[quality].intervals.length > 3 ? -SEVENTH_PENALTY : 0;
    if (isDiatonic(s % 12, quality, key)) prior += DIATONIC_BONUS;
    priors.push(prior);
  }
  const stay = Math.log(STAY_PROBABILITY);
  const move = Math.log((1 - STAY_PROBABILITY) / (STATE_COUNT - 1));
  let score = new Float64Array(STATE_COUNT);
  let next = new Float64Array(STATE_COUNT);
  const back = frames.map(() => new Uint8Array(STATE_COUNT));

  for (let i = 0; i < frames.length; i++) {
    let best = 0;
    for (let s = 1; s < STATE_COUNT; s++) if (score[s] > score[best]) best = s;
    const { chroma, bass } = frames[i];
    for (let s = 0; s < STATE_COUNT; s++) {
      let similarity;
      if (silent[i]) similarity = s === NO_CHORD_STATE ? 1 : 0;
      else if (s === NO_CHORD_STATE) similarity = NO_CHORD_SCORE;
      else {
        let dot = 0;
        for (let p = 0; p < 12; p++) dot += chroma[p] * templates[s][p];
        similarity = dot + BASS_WEIGHT * bass[s % 12] + priors[s];
      }
      const fromSame = score[s] + stay;
      const fromOther = score[best] + move;
      if (i > 0 && fromSame >= fromOther) {
        next[s] = fromSame;
        back[i][s] = s;
      } else {
        next[s] = i > 0 ? fromOther : 0;
        back[i][s] = best;
      }
      next[s] += EMISSION_SHARPNESS * similarity;
    }
    [score, next] = [next, score];
  }

  const path = new Array(frames.length);
  let state = 0;
  for (let s = 1; s < STATE_COUNT; s++) if (score[s] > score[state]) state = s;
  for (let i = frames.length - 1; i >= 0; i--) {
    path[i] = state;
    state = back[i][state];
  }
  return path;
}

function toSegments(path, durationMs) {
  const boundary = (frame) =>
    Math.min(Math.floor((Math.max(0, frame * HOP - HOP / 2) * 1000) / SAMPLE_RATE), durationMs);
  const changes = [];
  path.forEach((s, i) => {
    if (i === 0 || s !== path[i - 1]) changes.push(i);
  });
  const segments = [];
  changes.forEach((frame, n) => {
    const startMs = boundary(frame);
    const endMs = n + 1 < changes.length ? boundary(changes[n + 1]) : durationMs;
    if (endMs <= startMs) return;
    const state = path[frame];
    const root = state === NO_CHORD_STATE ? -1 : state % 12;
    const quality = root < 0 ? 0 : Math.floor(state / 12);
    const previous = segments[segments.length - 1];
    if (previous && (endMs - startMs < MIN_SEGMENT_MS || (previous.root === root && previous.quality === quality))) {
      previous.endMs = endMs;
    } else {
      segments.push({ startMs, endMs, root, quality });
    }
  });
  return segments;
}

/* ---------- beats ---------- */

const BEAT_FFT = 512;
const BEAT_HOP = 128;
const FRAME_RATE = SAMPLE_RATE / BEAT_HOP;

function onsetStrength(samples) {
  const count = Math.floor(samples.length / BEAT_HOP);
  const window = hann(BEAT_FFT);
  const fft = makeFft(BEAT_FFT);
  const re = new Float64Array(BEAT_FFT);
  const im = new Float64Array(BEAT_FFT);
  let previous = new Float64Array(BEAT_FFT / 2);
  let current = new Float64Array(BEAT_FFT / 2);
  const flux = new Float64Array(count);
  for (let i = 0; i < count; i++) {
    loadFrame(samples, i * BEAT_HOP - BEAT_FFT / 2, window, re, im);
    fft(re, im);
    let rise = 0;
    for (let k = 0; k < current.length; k++) {
      current[k] = Math.log(1 + 100 * Math.sqrt(re[k] * re[k] + im[k] * im[k]));
      if (i > 0) rise += Math.max(0, current[k] - previous[k]);
    }
    flux[i] = rise;
    [previous, current] = [current, previous];
  }

  // Keep only what stands out from the surrounding half second, in units of its spread.
  const half = Math.floor(FRAME_RATE / 4);
  const prefix = new Float64Array(count + 1);
  for (let i = 0; i < count; i++) prefix[i + 1] = prefix[i] + flux[i];
  const result = new Float64Array(count);
  let energy = 0;
  for (let i = 0; i < count; i++) {
    const lo = Math.max(0, i - half);
    const hi = Math.min(count, i + half + 1);
    result[i] = Math.max(0, flux[i] - (prefix[hi] - prefix[lo]) / (hi - lo));
    energy += result[i] * result[i];
  }
  const spread = Math.sqrt(energy / Math.max(1, count));
  if (spread <= 1e-9) return new Float64Array(0);
  for (let i = 0; i < count; i++) result[i] /= spread;
  return result;
}

function beatPeriod(onsets) {
  const shortest = Math.floor((60 * FRAME_RATE) / 200);
  const longest = Math.min(Math.floor((60 * FRAME_RATE) / 50) + 1, Math.floor(onsets.length / 2));
  if (longest <= shortest + 2) return null;
  const correlationAt = new Float64Array(longest + 2);
  for (let lag = shortest - 1; lag <= longest + 1; lag++) {
    let sum = 0;
    for (let i = lag; i < onsets.length; i++) sum += onsets[i] * onsets[i - lag];
    correlationAt[lag] = sum / (onsets.length - lag);
  }
  let best = -1;
  let bestScore = 0;
  for (let lag = shortest; lag <= longest; lag++) {
    // Prefer moderate tempos, otherwise half/double tempo often wins.
    const octaves = Math.log2((60 * FRAME_RATE) / lag / 110);
    const score = correlationAt[lag] * Math.exp(-0.5 * (octaves / 0.9) ** 2);
    if (score > bestScore) {
      bestScore = score;
      best = lag;
    }
  }
  if (best < 0) return null;
  const a = correlationAt[best - 1];
  const b = correlationAt[best];
  const c = correlationAt[best + 1];
  const curve = a - 2 * b + c;
  return best + (curve < 0 ? Math.max(-0.5, Math.min(0.5, (0.5 * (a - c)) / curve)) : 0);
}

function placeBeats(onsets, period) {
  const size = onsets.length;
  const score = new Float64Array(size);
  const previous = new Int32Array(size).fill(-1);
  const far = Math.round(period * 2);
  const near = Math.max(1, Math.round(period / 2));
  const penalty = new Float64Array(far + 1);
  for (let gap = near; gap <= far; gap++) penalty[gap] = -100 * Math.log(gap / period) ** 2;
  for (let i = 0; i < size; i++) {
    let best = 0;
    let bestIndex = -1;
    for (let gap = near; gap <= far; gap++) {
      const j = i - gap;
      if (j < 0) break;
      const value = score[j] + penalty[gap];
      if (bestIndex < 0 || value > best) {
        best = value;
        bestIndex = j;
      }
    }
    score[i] = onsets[i] + (bestIndex >= 0 ? Math.max(0, best) : 0);
    if (bestIndex >= 0 && best > 0) previous[i] = bestIndex;
  }

  let last = Math.max(0, size - far);
  for (let i = last; i < size; i++) if (score[i] > score[last]) last = i;
  const beats = [];
  for (let i = last; i >= 0; i = previous[i]) beats.push(i);
  beats.reverse();

  // Carry the grid through quiet intros and endings, where there were no onsets to follow.
  const step = Math.round(period);
  while (beats.length && beats[0] - period > -period / 2) {
    beats.unshift(Math.max(0, beats[0] - step));
    if (beats[0] === 0) break;
  }
  while (beats.length && beats[beats.length - 1] + step < size) beats.push(beats[beats.length - 1] + step);
  // A beat right at the very end has no music after it and would make a sliver of a bar.
  while (beats.length > 1 && beats[beats.length - 1] > size - Math.floor(step / 2)) beats.pop();
  return beats;
}

export function trackBeats(samples) {
  const onsets = onsetStrength(samples);
  if (onsets.length < FRAME_RATE * 3) return [];
  const period = beatPeriod(onsets);
  if (period === null) return [];
  return placeBeats(onsets, period).map((f) => Math.floor((f * BEAT_HOP * 1000) / SAMPLE_RATE));
}

/** samples: mono audio at SAMPLE_RATE. */
export function analyze(samples, onProgress = () => {}) {
  if (samples.length < SAMPLE_RATE) return { keyRoot: 0, keyMinor: false, segments: [], beatsMs: [] };
  const { spectra, loudness } = computeSpectra(samples, onProgress);
  const peaks = extractPeaks(spectra, onProgress);
  const tuning = estimateTuning(peaks);
  const frames = peaks.map((p) => frameChroma(p, tuning));

  const sorted = Float64Array.from(loudness).sort();
  const silence = Math.max(1e-3, sorted[Math.floor((sorted.length - 1) * 0.9)] * 0.05);
  const silent = Array.from(loudness, (v) => v < silence);

  onProgress(0.75);
  const key = estimateKey(frames, silent);
  const path = decode(frames, silent, key);
  onProgress(0.85);
  const beatsMs = trackBeats(samples);
  onProgress(1);
  const durationMs = Math.floor((samples.length * 1000) / SAMPLE_RATE);
  return { keyRoot: key.root, keyMinor: key.minor, segments: toSegments(path, durationMs), beatsMs };
}

/* ---------- bars ---------- */

export const DEFAULT_SETTINGS = { beatsPerBar: 4, shift: 0, tempo: 0 };

function dominantChord(analysis, fromMs, toMs) {
  const overlap = new Map();
  for (let i = indexAt(analysis.segments, fromMs); i >= 0 && i < analysis.segments.length; i++) {
    const s = analysis.segments[i];
    if (s.startMs >= toMs) break;
    const shared = Math.min(s.endMs, toMs) - Math.max(s.startMs, fromMs);
    if (shared > 0) {
      const key = `${s.root}:${s.quality}`;
      overlap.set(key, (overlap.get(key) || 0) + shared);
    }
  }
  let best = "-1:0";
  let bestShared = 0;
  for (const [key, shared] of overlap) {
    if (shared > bestShared) {
      best = key;
      bestShared = shared;
    }
  }
  return best;
}

/** Bars: {number (0 = pickup), startMs, endMs, chords: [{root, quality}]}; [] without a steady beat. */
export function buildBars(analysis, settings) {
  let beats = analysis.beatsMs;
  if (settings.tempo < 0) beats = beats.filter((_, i) => i % 2 === 0);
  else if (settings.tempo > 0) {
    beats = beats.flatMap((b, i) => (i + 1 < beats.length ? [b, Math.floor((b + beats[i + 1]) / 2)] : [b]));
  }
  const duration = analysis.segments.length ? analysis.segments[analysis.segments.length - 1].endMs : 0;
  const perBar = settings.beatsPerBar;
  if (beats.length < perBar || duration <= 0) return [];

  const chords = beats.map((b, i) => dominantChord(analysis, b, i + 1 < beats.length ? beats[i + 1] : duration));
  // Songs mostly change chords on the first beat of a bar: pick the beat where they change most.
  const changes = new Array(perBar).fill(0);
  for (let i = 1; i < chords.length; i++) if (chords[i] !== chords[i - 1]) changes[i % perBar]++;
  const phase = mod(changes.indexOf(Math.max(...changes)) + settings.shift, perBar);

  const collapse = (list) =>
    list
      .filter((c, i) => i === 0 || c !== list[i - 1])
      .map((c) => {
        const [root, quality] = c.split(":").map(Number);
        return { root, quality };
      });

  const bars = [];
  if (phase > 0) bars.push({ number: 0, startMs: 0, endMs: beats[phase], chords: collapse(chords.slice(0, phase)) });
  for (let first = phase, number = 1; first < beats.length; first += perBar, number++) {
    const next = first + perBar;
    const startMs = bars.length ? beats[first] : 0;
    const endMs = next < beats.length ? beats[next] : duration;
    if (endMs > startMs) bars.push({ number, startMs, endMs, chords: collapse(chords.slice(first, next)) });
  }
  return bars;
}
