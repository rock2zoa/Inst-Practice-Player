// 코드·스케일 screen: pick a chord to see where the fingers go, or touch the neck to find out which chord it is;
// pick a key and a scale to see its notes on the neck, or touch notes to find out which scales have them.
import * as T from "./fretboard.js";
import { createTonePlayer, SCALE_STEP, STRUM_STEP } from "./plucksynth.js";

const SVG_NS = "http://www.w3.org/2000/svg";
const COLUMNS = T.FRETS + 1; // the open-string column and frets 1..15
const FRET_W = 52;
const GAP = 40;
const TOP = 8;
const WIDTH = FRET_W * COLUMNS;
const HEIGHT = TOP + GAP * 6 + 26;
const COLORS = { root: "#e53935", normal: "#1e88e5", tapped: "#2e9e4f" };

function el(tag, attrs = {}, text) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  if (text !== undefined) node.textContent = text;
  return node;
}

function html(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

const cx = (fret) => FRET_W * (fret + 0.5);
const cy = (string) => TOP + GAP * (5 - string + 0.5); // the high e string (5) is the top row

export function createFretboardScreen(root, getAudioContext) {
  const tones = createTonePlayer(getAudioContext);
  const state = {
    scaleTab: false,
    shape: [-1, -1, -1, -1, -1, -1],
    voicings: [],
    voicingIndex: 0,
    chordPicked: true,
    bassChoices: [],
    findMode: false,
    showDegrees: false,
    tapped: [],
    tapSound: true, // a note sounds when it is put on the neck
  };

  root.textContent = "";
  const bar = html("header", "bar");
  const back = html("button", "icon", "←");
  back.dataset.back = "";
  back.setAttribute("aria-label", "뒤로");
  bar.append(back, html("h2", "", "코드·스케일"));

  const tabs = html("div", "row gap fret-tabs");
  const tabChord = html("button", "", "🎸 코드");
  const tabScale = html("button", "", "🎼 스케일");
  tabs.append(tabChord, tabScale);

  function select(options, labels) {
    const s = html("select", "fret-select");
    options.forEach((value, i) => {
      const o = html("option", "", labels[i]);
      o.value = String(value);
      s.append(o);
    });
    return s;
  }

  // chord controls
  const chordPanel = html("div", "fret-panel");
  const chordRoot = select([...Array(12).keys()], [...Array(12).keys()].map((i) => T.rootName(i)));
  const chordType = select(T.CHORD_TYPES.map((_, i) => i), T.CHORD_TYPES.map((c) => c.label));
  const chordBass = html("select", "fret-select");
  const chordRow1 = html("div", "row gap");
  chordRow1.append(chordRoot, chordType, chordBass);
  const prevBtn = html("button", "", "◀ 이전");
  const nextBtn = html("button", "", "다음 ▶");
  const voicingLabel = html("span", "fret-voicing");
  const clearChord = html("button", "", "지우기");
  const chordRow2 = html("div", "row gap");
  chordRow2.append(prevBtn, voicingLabel, nextBtn, clearChord);
  chordPanel.append(chordRow1, chordRow2);

  // scale controls
  const scalePanel = html("div", "fret-panel");
  const scaleRoot = select([...Array(12).keys()], [...Array(12).keys()].map((i) => T.rootName(i)));
  const scaleType = select(T.SCALES.map((_, i) => i), T.SCALES.map((s) => s.name));
  const scaleRow1 = html("div", "row gap");
  scaleRow1.append(scaleRoot, scaleType);
  const modeBtn = html("button", "", "점으로 찾기");
  const labelsBtn = html("button", "", "음이름");
  const clearScale = html("button", "", "지우기");
  const scaleRow2 = html("div", "row gap");
  scaleRow2.append(modeBtn, labelsBtn, clearScale);
  scalePanel.append(scaleRow1, scaleRow2);

  const listenBtn = html("button", "", "🔊 들어보기");
  const soundBtn = html("button", "", "터치 소리 켬");
  const soundRow = html("div", "row gap fret-sound");
  soundRow.append(listenBtn, soundBtn);

  const boardWrap = html("div", "fret-wrap");
  const svg = el("svg", { viewBox: `0 0 ${WIDTH} ${HEIGHT}`, width: WIDTH, height: HEIGHT, class: "fretboard" });
  boardWrap.append(svg);

  const hint = html("p", "note");
  const summary = html("div", "fret-summary");
  const results = html("div", "fret-results");
  root.append(bar, tabs, chordPanel, scalePanel, soundRow, boardWrap, hint, summary, results);

  // --- drawing ---------------------------------------------------------------------------------

  function drawBoard(dots, muted) {
    svg.textContent = "";
    svg.append(el("rect", { x: FRET_W, y: TOP, width: WIDTH - FRET_W, height: GAP * 6, fill: "#6b452a" }));
    for (const inlay of [3, 5, 7, 9, 12, 15]) {
      const x = cx(inlay);
      const ys = inlay === 12 ? [TOP + GAP * 1.5, TOP + GAP * 4.5] : [TOP + GAP * 3];
      for (const y of ys) svg.append(el("circle", { cx: x, cy: y, r: 7, fill: "rgba(255,255,255,0.43)" }));
    }
    for (let fret = 2; fret <= COLUMNS; fret++) {
      svg.append(el("line", { x1: FRET_W * fret, y1: TOP, x2: FRET_W * fret, y2: TOP + GAP * 6, stroke: "#c9c9c9", "stroke-width": 2 }));
    }
    svg.append(el("line", { x1: FRET_W, y1: TOP, x2: FRET_W, y2: TOP + GAP * 6, stroke: "#f2eddd", "stroke-width": 5 }));
    for (let s = 0; s < 6; s++) {
      svg.append(el("line", { x1: FRET_W * 0.35, y1: cy(s), x2: WIDTH, y2: cy(s), stroke: "#e8dcb8", "stroke-width": 1 + (5 - s) * 0.45 })); // string 0, the low E, is the thickest
    }
    for (let fret = 1; fret <= T.FRETS; fret++) {
      svg.append(el("text", { x: cx(fret), y: TOP + GAP * 6 + 17, "text-anchor": "middle", "font-size": 12, fill: "#8a8f9a" }, String(fret)));
    }
    for (const s of muted) {
      svg.append(el("text", { x: cx(0), y: cy(s) + 6, "text-anchor": "middle", "font-size": 20, "font-weight": 700, fill: "#8a8f9a" }, "×"));
    }
    for (const dot of dots) {
      const x = cx(dot.fret);
      const y = cy(dot.string);
      const color = COLORS[dot.kind];
      const open = dot.fret === 0;
      svg.append(el("circle", open
        ? { cx: x, cy: y, r: 13, fill: "#f2eddd", stroke: color, "stroke-width": 3 }
        : { cx: x, cy: y, r: 15, fill: color }));
      svg.append(el("text", {
        x, y: y + 4.5, "text-anchor": "middle", "font-weight": 700,
        "font-size": dot.label.length > 2 ? 10 : 13, fill: open ? color : "#fff",
      }, dot.label));
    }
  }

  function addResult(text, onClick) {
    const node = html(onClick ? "button" : "div", onClick ? "fret-result click" : "fret-result", text);
    if (onClick) node.addEventListener("click", onClick);
    results.append(node);
  }

  function render() {
    chordPanel.hidden = state.scaleTab;
    scalePanel.hidden = !state.scaleTab;
    for (const [tab, chosen] of [[tabChord, !state.scaleTab], [tabScale, state.scaleTab]]) {
      tab.classList.toggle("primary", chosen); // the side you are on is the filled one
      tab.setAttribute("aria-pressed", String(chosen));
    }
    results.textContent = "";
    if (state.scaleTab) renderScale();
    else renderChord();
  }

  const chordRootPc = () => Number(chordRoot.value);
  const chordOf = () => T.CHORD_TYPES[Number(chordType.value)];

  function renderChord() {
    const chord = chordOf();
    const played = [];
    for (let s = 0; s < 6; s++) if (state.shape[s] >= 0) played.push(s);
    const matches = T.identifyChord(state.shape);

    let names;
    let shownRoot = null;
    if (state.chordPicked) {
      names = T.chordNoteNames(chordRootPc(), chord);
      shownRoot = chordRootPc();
    } else if (matches.length) {
      names = T.chordNoteNames(matches[0].rootPc, T.CHORD_TYPES[matches[0].typeIndex]);
      shownRoot = matches[0].rootPc;
    } else {
      names = new Map([...Array(12).keys()].map((pc) => [pc, T.rootName(pc)]));
    }
    const dots = played.map((s) => {
      const pc = T.pitchClass(s, state.shape[s]);
      return { string: s, fret: state.shape[s], label: names.get(pc), kind: pc === shownRoot ? "root" : "normal" };
    });
    const muted = [];
    for (let s = 0; s < 6; s++) if (state.shape[s] < 0) muted.push(s);
    drawBoard(dots, muted);

    voicingLabel.textContent = !state.voicings.length ? "이 코드의 운지를 찾지 못했어요"
      : state.chordPicked ? `운지 ${state.voicingIndex + 1} / ${state.voicings.length}` : "직접 짚음";
    prevBtn.disabled = nextBtn.disabled = state.voicings.length < 2;
    hint.textContent = "지판을 눌러 직접 짚어 보세요. 같은 곳을 다시 누르면 지워져요. 맨 왼쪽 칸은 개방현(○), ×는 안 치는 줄이에요. 빨간 점이 으뜸음이에요.";

    if (!played.length) {
      summary.textContent = "짚은 곳이 없어요";
      return;
    }
    const notes = [...new Set(played.map((s) => names.get(T.pitchClass(s, state.shape[s]))))];
    summary.textContent = matches.length ? matches[0].name : "코드 이름을 찾지 못했어요";
    addResult("소리 나는 음: " + notes.join(" "));
    if (matches.length > 1) addResult("다른 이름: " + matches.slice(1, 7).map((m) => m.name).join(" · "));
  }

  function renderScale() {
    modeBtn.textContent = state.findMode ? "스케일 보기로" : "점으로 찾기";
    labelsBtn.textContent = state.showDegrees ? "도수 표시" : "음이름 표시";
    if (!state.findMode) {
      const rootPc = Number(scaleRoot.value);
      const scale = T.SCALES[Number(scaleType.value)];
      const names = T.scaleNoteNames(rootPc, scale);
      drawBoard(T.scalePositions(rootPc, scale).map(([s, f]) => {
        const pc = T.pitchClass(s, f);
        return { string: s, fret: f, label: state.showDegrees ? T.degreeLabel(rootPc, pc) : names.get(pc), kind: pc === rootPc ? "root" : "normal" };
      }), []);
      const pcs = T.scalePitchClasses(rootPc, scale);
      summary.textContent = `${T.rootName(rootPc, scale.minor)} ${scale.name}`;
      hint.textContent = "빨간 점이 으뜸음이에요. 지판을 누르면 그 음이 들려요.";
      addResult("음: " + pcs.map((pc) => names.get(pc)).join(" "));
      addResult("도수: " + pcs.map((pc) => T.degreeLabel(rootPc, pc)).join(" "));
      const parent = T.parentMajorRoot(rootPc, scale);
      if (parent !== null && scale.modeOffset !== 0) addResult(`${T.rootName(parent)} 메이저와 같은 음을 쓰는 스케일이에요.`);
      return;
    }
    const nameOf = (pc) => T.rootName(pc);
    drawBoard(state.tapped.map(([s, f]) => ({ string: s, fret: f, label: nameOf(T.pitchClass(s, f)), kind: "tapped" })), []);
    hint.textContent = "지판에서 음을 눌러 찍으세요. 다시 누르면 지워져요. 처음 찍은 음을 으뜸음으로 보고 먼저 보여줘요.";
    const pcs = state.tapped.map(([s, f]) => T.pitchClass(s, f));
    if (!pcs.length) {
      summary.textContent = "음을 찍어 보세요";
      return;
    }
    const distinct = [...new Set(pcs)];
    const matches = T.identifyScales(distinct, pcs[0]);
    summary.textContent = "찍은 음: " + distinct.map(nameOf).join(" ");
    if (distinct.length < 3) addResult("음을 3개 이상 찍으면 후보가 더 줄어들어요.");
    if (!matches.length) {
      addResult("이 음을 모두 가진 스케일이 없어요.");
      return;
    }
    addResult(`${matches.length}개 스케일이 맞아요. 누르면 지판에 보여줘요.`);
    for (const m of matches.slice(0, 12)) addResult("• " + m.text, () => showScale(m.rootPc, m.scaleIndex));
  }

  // --- changes ---------------------------------------------------------------------------------

  function chordChanged(resetBass) {
    const rootPc = chordRootPc();
    const chord = chordOf();
    if (resetBass) {
      state.bassChoices = T.chordTones(rootPc, chord);
      const spelled = T.chordNoteNames(rootPc, chord);
      chordBass.textContent = "";
      state.bassChoices.forEach((pc, i) => {
        const o = html("option", "", i === 0 ? "베이스: 기본" : `베이스 ${spelled.get(pc)}`);
        o.value = String(i);
        chordBass.append(o);
      });
    }
    const pos = Number(chordBass.value || 0);
    const bass = pos > 0 && pos < state.bassChoices.length ? state.bassChoices[pos] : null;
    state.voicings = T.chordVoicings(rootPc, chord, bass);
    state.voicingIndex = 0;
    state.chordPicked = true;
    state.shape = state.voicings.length ? state.voicings[0].slice() : [-1, -1, -1, -1, -1, -1];
    render();
  }

  function stepVoicing(by) {
    if (!state.voicings.length) return;
    state.voicingIndex = (state.voicingIndex + by + state.voicings.length) % state.voicings.length;
    state.shape = state.voicings[state.voicingIndex].slice();
    state.chordPicked = true;
    render();
  }

  function showScale(rootPc, scaleIndex) {
    scaleRoot.value = String(rootPc);
    scaleType.value = String(scaleIndex);
    state.findMode = false;
    render();
  }

  function cellTapped(string, fret) {
    let placed = true; // taking a note away makes no sound
    if (!state.scaleTab) {
      state.shape = T.tapChordCell(state.shape, string, fret);
      state.chordPicked = false;
      placed = state.shape[string] === fret;
    } else if (state.findMode) {
      state.tapped = T.tapScaleCell(state.tapped, string, fret);
      placed = state.tapped.some(([s, f]) => s === string && f === fret);
    }
    // on a shown scale a tap only sounds the note
    if (placed && state.tapSound) tones.play([T.midiNote(string, fret)]);
    render();
  }

  // The whole fingering strummed; or the shown scale going up; or the notes you marked, in order.
  function listen() {
    if (!state.scaleTab) tones.play(T.chordNotes(state.shape), STRUM_STEP);
    else if (state.findMode) tones.play(state.tapped.map(([s, f]) => T.midiNote(s, f)), SCALE_STEP);
    else tones.play(T.scaleRunNotes(Number(scaleRoot.value), T.SCALES[Number(scaleType.value)]), SCALE_STEP);
  }

  listenBtn.addEventListener("click", listen);
  soundBtn.addEventListener("click", () => {
    state.tapSound = !state.tapSound;
    soundBtn.textContent = state.tapSound ? "터치 소리 켬" : "터치 소리 끔";
  });
  back.addEventListener("click", () => tones.stop());

  svg.addEventListener("click", (event) => {
    const rect = svg.getBoundingClientRect();
    const x = ((event.clientX - rect.left) / rect.width) * WIDTH;
    const y = ((event.clientY - rect.top) / rect.height) * HEIGHT;
    const fret = Math.min(T.FRETS, Math.max(0, Math.floor(x / FRET_W)));
    const row = Math.min(5, Math.max(0, Math.floor((y - TOP) / GAP)));
    cellTapped(5 - row, fret);
  });

  tabChord.addEventListener("click", () => { state.scaleTab = false; render(); });
  tabScale.addEventListener("click", () => { state.scaleTab = true; render(); });
  chordRoot.addEventListener("change", () => chordChanged(true));
  chordType.addEventListener("change", () => chordChanged(true));
  chordBass.addEventListener("change", () => chordChanged(false));
  prevBtn.addEventListener("click", () => stepVoicing(-1));
  nextBtn.addEventListener("click", () => stepVoicing(+1));
  clearChord.addEventListener("click", () => { state.shape = [-1, -1, -1, -1, -1, -1]; state.chordPicked = false; render(); });
  scaleRoot.addEventListener("change", render);
  scaleType.addEventListener("change", render);
  modeBtn.addEventListener("click", () => { state.findMode = !state.findMode; render(); });
  labelsBtn.addEventListener("click", () => { state.showDegrees = !state.showDegrees; render(); });
  clearScale.addEventListener("click", () => { state.tapped = []; render(); });

  chordChanged(true);
  return { state, render, stop: tones.stop };
}
