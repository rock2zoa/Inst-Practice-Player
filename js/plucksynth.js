// A plucked-string tone made in code, so the 코드·스케일 screen needs no sound files. Each note is a few
// harmonics of the exact pitch that die away, the higher ones faster. The Android and Windows apps use the
// same recipe (PluckSynth.kt / pluck_synth.py).

export const NOTE_SECONDS = 1.8;
export const STRUM_STEP = 0.04; // between neighbouring strings of a chord
export const SCALE_STEP = 0.28;
const HARMONICS = 14;
const PLUCK_POSITION = 0.18; // where along the string it is plucked: how bright it sounds
export const NOTE_PEAK = 0.6;
export const MIX_PEAK = 0.9;

export function frequency(midi) {
  return 440 * 2 ** ((midi - 69) / 12);
}

// One note whose loudest point is NOTE_PEAK.
export function note(midi, sampleRate) {
  const count = Math.floor(NOTE_SECONDS * sampleRate);
  const out = new Float32Array(count);
  const f = frequency(midi);
  for (let k = 1; k <= HARMONICS && k * f < sampleRate * 0.45; k++) {
    const amplitude = Math.abs(Math.sin(Math.PI * k * PLUCK_POSITION)) / k ** 1.4;
    const step = (2 * Math.PI * k * f) / sampleRate;
    // the sine and its decay by recurrence: much cheaper than sin/exp for every sample
    const turn = 2 * Math.cos(step);
    const fade = Math.exp(-(1.5 + 0.6 * k) / sampleRate);
    let previous = Math.sin(-step);
    let current = 0;
    let level = amplitude;
    for (let i = 0; i < count; i++) {
      out[i] += level * current;
      const next = turn * current - previous;
      previous = current;
      current = next;
      level *= fade;
    }
  }
  let peak = 0;
  for (let i = 0; i < count; i++) {
    const t = i / sampleRate;
    out[i] *= Math.min(1, t / 0.004) * Math.min(1, (NOTE_SECONDS - t) / 0.06); // no clicks at the ends
    peak = Math.max(peak, Math.abs(out[i]));
  }
  for (let i = 0; i < count; i++) out[i] *= NOTE_PEAK / peak;
  return out;
}

// The notes one after another, `step` seconds apart, each ringing on (a strum when the step is small).
export function sequence(midis, step, sampleRate, noteOf = (m) => note(m, sampleRate)) {
  if (!midis.length) return new Float32Array(0);
  const notes = midis.map(noteOf);
  const gap = Math.floor(step * sampleRate);
  const out = new Float32Array(gap * (notes.length - 1) + notes[0].length);
  notes.forEach((samples, i) => {
    for (let j = 0; j < samples.length; j++) out[i * gap + j] += samples[j];
  });
  let peak = 0;
  for (let i = 0; i < out.length; i++) peak = Math.max(peak, Math.abs(out[i]));
  if (peak > MIX_PEAK) for (let i = 0; i < out.length; i++) out[i] *= MIX_PEAK / peak;
  return out;
}

// Plays through the given AudioContext; a new sound cuts off the previous one.
export function createTonePlayer(getContext) {
  const cache = new Map();
  let source = null;

  function stop() {
    if (source) source.stop();
    source = null;
  }

  function play(midis, step = 0) {
    if (!midis.length) return;
    const ctx = getContext();
    if (!ctx) return;
    if (ctx.state !== "running") ctx.resume();
    const noteOf = (m) => {
      if (!cache.has(m)) cache.set(m, note(m, ctx.sampleRate));
      return cache.get(m);
    };
    const samples = sequence(midis, step, ctx.sampleRate, noteOf);
    const buffer = ctx.createBuffer(1, samples.length, ctx.sampleRate);
    buffer.getChannelData(0).set(samples);
    stop();
    source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(ctx.destination);
    source.start();
  }

  return { play, stop };
}
