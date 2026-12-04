// Chord section of the player screen (local files): analyse button, current/next chord and a bar
// chart. Tapping a bar marks the start of a section; tapping a second one marks its end and loops it.
import { buildBars, chordName, DEFAULT_SETTINGS, indexAt, keyName } from "./chords.js";
import { getChords, saveChords } from "./store.js";

const COLUMNS = 4;
const FOLLOW_PAUSE_MS = 4000;

const $ = (id) => document.getElementById(id);

export function createChordPanel({ onSeek, onLoop, onClearLoop }) {
  const el = {
    analyze: $("btnAnalyze"),
    key: $("chordKey"),
    status: $("chordStatus"),
    progress: $("chordProgress"),
    content: $("chordContent"),
    now: $("chordNow"),
    next: $("chordNext"),
    tools: $("barTools"),
    meter: $("btnMeter"),
    selection: $("chordSelection"),
    clear: $("btnClearSelection"),
    grid: $("barGrid"),
  };

  let songKey = null;
  let getBuffer = null;
  let analysis = null;
  let settings = { ...DEFAULT_SETTINGS };
  let bars = [];
  let cells = [];
  let hasBarLines = false;
  let transpose = 0;
  let currentSegment = -1;
  let currentBar = -1;
  let selStart = null;
  let selEnd = null;
  let lastTouch = 0;
  let worker = null;

  const name = (c) => chordName(c.root, c.quality, analysis, transpose);

  function barLabel(index) {
    const bar = bars[index];
    if (!hasBarLines) {
      const s = Math.floor(bar.startMs / 1000);
      return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
    }
    return bar.number === 0 ? "못갖춘마디" : `${bar.number}마디`;
  }

  function showNowAndNext() {
    if (!analysis) return;
    const index = Math.max(0, currentSegment);
    const now = analysis.segments[index];
    const next = analysis.segments[index + 1];
    el.now.textContent = now ? name(now) : "";
    el.next.textContent = next ? `다음  ${name(next)}` : "";
  }

  function paintCells() {
    const end = selEnd ?? selStart;
    cells.forEach((cell, i) => {
      cell.classList.toggle("current", i === currentBar);
      cell.classList.toggle("selected", selStart !== null && i >= selStart && i <= end);
    });
  }

  function showSelection() {
    let text = "시작 마디를 누르고, 끝 마디를 누르면 구간반복";
    if (selStart !== null && selEnd === null) text = `시작: ${barLabel(selStart)}  →  끝 마디를 누르세요`;
    else if (selStart !== null) {
      text = selStart === selEnd ? `반복 중: ${barLabel(selStart)}` : `반복 중: ${barLabel(selStart)} ~ ${barLabel(selEnd)}`;
    }
    el.selection.textContent = text;
    el.clear.hidden = selStart === null;
  }

  function render() {
    if (!analysis) return;
    el.key.textContent = `조(Key): ${keyName(analysis, transpose)}`;
    cells = bars.map((bar, i) => {
      const cell = document.createElement("button");
      cell.type = "button";
      cell.className = "bar-cell";
      if (i % COLUMNS === COLUMNS - 1 || i === bars.length - 1) cell.classList.add("line-end");
      const number = document.createElement("span");
      number.className = "bar-number";
      number.textContent = !hasBarLines ? barLabel(i) : bar.number === 0 ? "" : String(bar.number);
      const chords = document.createElement("span");
      chords.className = "bar-chords";
      chords.textContent = bar.chords.map(name).join("  ");
      if (chords.textContent.length > 6) chords.classList.add("long");
      cell.append(number, chords);
      cell.addEventListener("click", () => tapBar(i));
      return cell;
    });
    el.grid.replaceChildren(...cells);
    paintCells();
    showNowAndNext();
    showSelection();
  }

  function rebuild() {
    const built = buildBars(analysis, settings);
    hasBarLines = built.length > 0;
    // Without a steady beat, fall back to one cell per chord so the list is still usable.
    bars = hasBarLines
      ? built
      : analysis.segments.map((s) => ({ number: 0, startMs: s.startMs, endMs: s.endMs, chords: [s] }));
    el.tools.hidden = analysis.beatsMs.length === 0;
    el.meter.textContent = `${settings.beatsPerBar}/4`;
    selStart = selEnd = null;
    currentSegment = currentBar = -1;
    el.grid.scrollTop = 0;
    render();
  }

  function clearSelection() {
    if (selStart === null && selEnd === null) return;
    selStart = selEnd = null;
    paintCells();
    showSelection();
  }

  function clearLoopIfSelected() {
    if (selEnd !== null) onClearLoop();
    clearSelection();
  }

  function tapBar(index) {
    if (selStart !== null && selEnd === null) {
      const first = Math.min(selStart, index);
      const last = Math.max(selStart, index);
      selStart = first;
      selEnd = last;
      onLoop(bars[first].startMs / 1000, bars[last].endMs / 1000);
    } else {
      // First tap of a new section: drop any running loop, then jump there.
      onClearLoop();
      selStart = index;
      selEnd = null;
      onSeek(bars[index].startMs / 1000);
    }
    paintCells();
    showSelection();
  }

  function show(result, savedSettings) {
    analysis = result;
    settings = savedSettings;
    el.content.hidden = false;
    el.analyze.textContent = "🎼 다시 분석";
    rebuild();
  }

  function stopWorker() {
    if (worker) worker.terminate();
    worker = null;
    el.progress.hidden = true;
    el.analyze.textContent = analysis ? "🎼 다시 분석" : "🎼 코드 분석";
  }

  function fail(message) {
    stopWorker();
    el.status.hidden = false;
    el.status.textContent = `코드 분석 실패: ${message}`;
  }

  function start() {
    const buffer = getBuffer && getBuffer();
    if (!buffer) return;
    const key = songKey;
    el.analyze.textContent = "분석 취소";
    el.status.hidden = false;
    el.status.textContent = "분석 준비 중…";
    el.progress.hidden = false;
    el.progress.value = 0;
    try {
      worker = new Worker(new URL("./chord-worker.js", import.meta.url), { type: "module" });
      worker.onmessage = ({ data }) => {
        if (data.type === "progress") {
          el.status.textContent = data.stage;
          el.progress.value = data.value;
        } else if (data.type === "done") {
          stopWorker();
          el.status.hidden = true;
          clearLoopIfSelected();
          saveChords(key, data.analysis, DEFAULT_SETTINGS);
          show(data.analysis, { ...DEFAULT_SETTINGS });
        } else {
          fail(data.message);
        }
      };
      worker.onerror = (e) => fail(e.message || "분석 작업을 시작하지 못했습니다");
      // Copies, so the player keeps its own audio while the worker takes these.
      const channels = [];
      for (let c = 0; c < buffer.numberOfChannels; c++) channels.push(buffer.getChannelData(c).slice());
      worker.postMessage({ channels, sampleRate: buffer.sampleRate }, channels.map((c) => c.buffer));
    } catch (e) {
      fail(e.message);
    }
  }

  function correct(changes) {
    if (!analysis) return;
    clearLoopIfSelected();
    settings = { ...settings, ...changes };
    saveChords(songKey, analysis, settings);
    rebuild();
  }

  el.analyze.addEventListener("click", () => {
    if (worker) {
      stopWorker();
      el.status.hidden = true;
    } else start();
  });
  $("btnBarEarlier").addEventListener("click", () => correct({ shift: settings.shift - 1 }));
  $("btnBarLater").addEventListener("click", () => correct({ shift: settings.shift + 1 }));
  el.meter.addEventListener("click", () => correct({ beatsPerBar: settings.beatsPerBar === 4 ? 3 : 4, shift: 0 }));
  $("btnTempoHalf").addEventListener("click", () => correct({ tempo: Math.max(-1, settings.tempo - 1), shift: 0 }));
  $("btnTempoDouble").addEventListener("click", () => correct({ tempo: Math.min(1, settings.tempo + 1), shift: 0 }));
  el.clear.addEventListener("click", () => {
    onClearLoop();
    clearSelection();
  });
  for (const type of ["pointerdown", "wheel", "touchmove"]) {
    el.grid.addEventListener(type, () => (lastTouch = Date.now()), { passive: true });
  }

  return {
    /** Call once the song is decoded; shows an earlier result right away. */
    attach(key, bufferGetter) {
      this.detach();
      songKey = key;
      getBuffer = bufferGetter;
      el.analyze.disabled = false;
      const saved = getChords(key);
      if (saved) show(saved.analysis, saved.settings);
    },
    detach() {
      analysis = null;
      stopWorker();
      songKey = getBuffer = null;
      bars = [];
      cells = [];
      selStart = selEnd = null;
      currentSegment = currentBar = -1;
      lastTouch = 0;
      el.grid.replaceChildren();
      el.content.hidden = true;
      el.status.hidden = true;
      el.key.textContent = "";
      el.analyze.disabled = true;
    },
    setTranspose(semitones) {
      if (transpose === semitones) return;
      transpose = semitones;
      render();
    },
    /** The loop checkbox was switched off elsewhere: a highlighted range would mislead. */
    onLoopDisabled: clearSelection,
    onPosition(ms) {
      if (!analysis) return;
      const segment = indexAt(analysis.segments, ms);
      if (segment !== currentSegment) {
        currentSegment = segment;
        showNowAndNext();
      }
      const bar = indexAt(bars, ms);
      if (bar === currentBar) return;
      const previous = currentBar;
      currentBar = bar;
      paintCells();
      const choosingEnd = selStart !== null && selEnd === null;
      if (bar < 0 || choosingEnd || Date.now() - lastTouch < FOLLOW_PAUSE_MS) return;
      if (previous >= 0 && Math.floor(previous / COLUMNS) === Math.floor(bar / COLUMNS)) return;
      // Keep one row of what was just played above the current one (scrolls only the chart).
      const row = Math.max(0, Math.floor(bar / COLUMNS) - 1);
      el.grid.scrollTop = cells[row * COLUMNS].offsetTop - cells[0].offsetTop;
    },
  };
}
