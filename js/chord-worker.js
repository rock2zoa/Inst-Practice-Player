// Runs the chord analysis off the main thread so the page stays responsive.
import { analyze, resample } from "./chords.js";

self.onmessage = (event) => {
  const { channels, sampleRate } = event.data;
  try {
    const mono = new Float32Array(channels[0].length);
    for (const channel of channels) for (let i = 0; i < mono.length; i++) mono[i] += channel[i] / channels.length;
    self.postMessage({ type: "progress", stage: "오디오를 읽는 중…", value: 0 });
    const samples = resample(mono, sampleRate);
    const analysis = analyze(samples, (value) =>
      self.postMessage({ type: "progress", stage: "코드를 분석하는 중…", value })
    );
    if (!analysis.segments.length) throw new Error("곡이 너무 짧아 분석할 수 없습니다");
    self.postMessage({ type: "done", analysis });
  } catch (e) {
    self.postMessage({ type: "error", message: e.message || String(e) });
  }
};
