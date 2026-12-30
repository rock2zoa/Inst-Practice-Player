// Guitar fretboard theory for the 코드·스케일 screen (standard tuning, frets 0-15): which fingering plays a chord,
// which chord a fingering is, which dots a scale makes, which scale some dots could be.
//
// Plain functions and data only. The Android app and the Windows app carry the same rules and the same test
// vectors (FretboardTheory.kt / fretboard_theory.py); keep the three in step.
//
// Pitch classes are 0-11 with C = 0. A fingering is six numbers, low E string first:
// -1 = string not played, 0 = open, n = fret n.

export const TUNING = [40, 45, 50, 55, 59, 64]; // E2 A2 D3 G3 B3 E4 as MIDI note numbers, low string first
export const FRETS = 15; // frets 0 (open) .. 15

const MAJOR_ROOTS = ["C", "Db", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"];
const MINOR_ROOTS = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "G#", "A", "Bb", "B"];
const SHARP_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
const FLAT_NAMES = ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"];
const DEGREES = ["1", "b2", "2", "b3", "3", "4", "b5", "5", "b6", "6", "b7", "7"];
const LETTERS = "CDEFGAB";
const LETTER_PC = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

const mod = (n, m) => ((n % m) + m) % m;
const chordType = (symbol, intervals, minor, label) => ({ symbol, intervals, minor, label });

export const CHORD_TYPES = [
  chordType("", [0, 4, 7], false, "메이저"),
  chordType("m", [0, 3, 7], true, "m 마이너"),
  chordType("7", [0, 4, 7, 10], false, "7"),
  chordType("maj7", [0, 4, 7, 11], false, "maj7"),
  chordType("m7", [0, 3, 7, 10], true, "m7"),
  chordType("m7b5", [0, 3, 6, 10], true, "m7b5"),
  chordType("dim", [0, 3, 6], true, "dim"),
  chordType("dim7", [0, 3, 6, 9], true, "dim7"),
  chordType("aug", [0, 4, 8], false, "aug"),
  chordType("sus2", [0, 2, 7], false, "sus2"),
  chordType("sus4", [0, 5, 7], false, "sus4"),
  chordType("7sus4", [0, 5, 7, 10], false, "7sus4"),
  chordType("6", [0, 4, 7, 9], false, "6"),
  chordType("m6", [0, 3, 7, 9], true, "m6"),
  chordType("add9", [0, 2, 4, 7], false, "add9"),
  chordType("9", [0, 2, 4, 7, 10], false, "9"),
  chordType("m9", [0, 2, 3, 7, 10], true, "m9"),
  chordType("maj9", [0, 2, 4, 7, 11], false, "maj9"),
  chordType("mMaj7", [0, 3, 7, 11], true, "mMaj7"),
  chordType("5", [0, 7], false, "5 (파워코드)"),
];

// which letter a chord tone is written with (a 3rd is always a "third" away, a 7th a "seventh" ...)
const CHORD_STEP = [0, 1, 1, 2, 2, 3, 4, 4, 4, 5, 6, 6];

const MAJOR = [0, 2, 4, 5, 7, 9, 11];
const MINOR = [0, 2, 3, 5, 7, 8, 10];
// parent: a 7-note scale to borrow the note spelling from. modeOffset: semitones above the major scale it is a mode of.
export const SCALES = [
  { name: "메이저 (이오니안)", intervals: MAJOR, minor: false, modeOffset: 0 },
  { name: "도리안", intervals: [0, 2, 3, 5, 7, 9, 10], minor: true, modeOffset: 2 },
  { name: "프리지안", intervals: [0, 1, 3, 5, 7, 8, 10], minor: true, modeOffset: 4 },
  { name: "리디안", intervals: [0, 2, 4, 6, 7, 9, 11], minor: false, modeOffset: 5 },
  { name: "믹솔리디안", intervals: [0, 2, 4, 5, 7, 9, 10], minor: false, modeOffset: 7 },
  { name: "내추럴 마이너 (에올리안)", intervals: MINOR, minor: true, modeOffset: 9 },
  { name: "로크리안", intervals: [0, 1, 3, 5, 6, 8, 10], minor: true, modeOffset: 11 },
  { name: "메이저 펜타토닉", intervals: [0, 2, 4, 7, 9], minor: false, parent: MAJOR },
  { name: "마이너 펜타토닉", intervals: [0, 3, 5, 7, 10], minor: true, parent: MINOR },
  { name: "블루스", intervals: [0, 3, 5, 6, 7, 10], minor: true, parent: MINOR },
  { name: "하모닉 마이너", intervals: [0, 2, 3, 5, 7, 8, 11], minor: true },
  { name: "멜로딕 마이너", intervals: [0, 2, 3, 5, 7, 9, 11], minor: true },
];

// --- names -------------------------------------------------------------------------------------

export function rootName(pc, minor = false) {
  return (minor ? MINOR_ROOTS : MAJOR_ROOTS)[mod(pc, 12)];
}

export function pitchClass(string, fret) {
  return (TUNING[string] + fret) % 12;
}

function accidentalName(letter, pc) {
  const diff = mod(pc - LETTER_PC[letter] + 6, 12) - 6;
  if (Math.abs(diff) > 1) return null;
  return letter + (diff === 1 ? "#" : diff === -1 ? "b" : "");
}

// Names for pitch classes. tones = [semitones above root, letter steps above root]. Spelled by letter
// (Db major has Gb, not F#); if that needs a double sharp/flat, plain sharp or flat names are used.
function spell(name, rootPc, tones, preferFlat) {
  const start = LETTERS.indexOf(name[0]);
  const names = new Map();
  for (const [interval, step] of tones) {
    const pc = (rootPc + interval) % 12;
    const spelled = accidentalName(LETTERS[(start + step) % 7], pc);
    if (spelled === null) {
      const table = preferFlat ? FLAT_NAMES : SHARP_NAMES;
      return new Map(table.map((n, p) => [p, n]));
    }
    names.set(pc, spelled);
  }
  return names;
}

function fillNames(names, table) {
  const all = new Map();
  for (let pc = 0; pc < 12; pc++) all.set(pc, names.get(pc) ?? table[pc]);
  return all;
}

// pitch class -> name, for every pitch class (the chord's own notes are spelled by letter)
export function chordNoteNames(rootPc, chord) {
  const name = rootName(rootPc, chord.minor);
  const preferFlat = name.includes("b") || chord.intervals.some((i) => i === 3 || i === 6 || i === 10);
  const names = spell(name, rootPc, chord.intervals.map((i) => [i, CHORD_STEP[i]]), preferFlat);
  return fillNames(names, preferFlat ? FLAT_NAMES : SHARP_NAMES);
}

export function scaleNoteNames(rootPc, scale) {
  const name = rootName(rootPc, scale.minor);
  const base = scale.parent || scale.intervals;
  const preferFlat = !name.includes("#");
  const names = spell(name, rootPc, base.map((iv, i) => [iv, i]), preferFlat);
  return fillNames(names, preferFlat ? FLAT_NAMES : SHARP_NAMES);
}

export function chordName(rootPc, chord, bassPc = null) {
  let text = rootName(rootPc, chord.minor) + chord.symbol;
  if (bassPc !== null && bassPc % 12 !== rootPc % 12) text += "/" + chordNoteNames(rootPc, chord).get(bassPc % 12);
  return text;
}

export function degreeLabel(rootPc, pc) {
  return DEGREES[mod(pc - rootPc, 12)];
}

// --- chord -> fingering ------------------------------------------------------------------------

export function chordTones(rootPc, chord) {
  return chord.intervals.map((i) => (rootPc + i) % 12);
}

function compareShapes(a, b) {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] - b[i];
  return 0;
}

// Fingerings that play the chord, easiest first. Every note is a chord tone, the lowest one is bassPc
// (the root unless asked otherwise), the played strings are next to each other, and the fretted notes lie
// within four frets. The fifth may be left out of chords of four notes or more.
export function chordVoicings(rootPc, chord, bassPc = null, limit = 24) {
  const tones = new Set(chordTones(rootPc, chord));
  const bass = mod(bassPc === null ? rootPc : bassPc, 12);
  if (!tones.has(bass)) return [];
  const required = new Set(tones);
  if (chord.intervals.length >= 4 && chord.intervals.includes(7)) required.delete((rootPc + 7) % 12);
  const minStrings = chord.intervals.length >= 3 ? 4 : 3;
  const options = [];
  for (let s = 0; s < 6; s++) {
    const list = [-1];
    for (let f = 0; f <= FRETS; f++) if (tones.has(pitchClass(s, f))) list.push(f);
    options.push(list);
  }

  const found = [];
  const frets = [-1, -1, -1, -1, -1, -1];

  function consider() {
    const played = [];
    for (let s = 0; s < 6; s++) if (frets[s] >= 0) played.push(s);
    if (played.length < minStrings) return;
    const heard = new Set(played.map((s) => pitchClass(s, frets[s])));
    for (const need of required) if (!heard.has(need)) return;
    if (Math.min(...played.map((s) => TUNING[s] + frets[s])) % 12 !== bass) return;
    const fretted = played.filter((s) => frets[s] > 0);
    let lowest = 0;
    let span = 0;
    let barre = false;
    let fingers = 0;
    if (fretted.length) {
      lowest = Math.min(...fretted.map((s) => frets[s]));
      span = Math.max(...fretted.map((s) => frets[s])) - lowest;
      if (span > 3) return;
      const atLowest = fretted.filter((s) => frets[s] === lowest);
      if (atLowest.length >= 2) {
        let openBetween = false;
        for (let s = atLowest[0]; s <= atLowest[atLowest.length - 1]; s++) if (frets[s] === 0) openBetween = true;
        if (!openBetween) {
          barre = true; // one finger flat across the lowest fret
        } else {
          for (let i = 1; i < atLowest.length; i++) {
            if (atLowest[i] - atLowest[i - 1] > 2) return; // open strings between far-apart notes of the same fret: it cannot be fingered
          }
        }
      }
      fingers = barre ? 1 : 0;
      const others = new Map();
      for (const s of fretted) {
        if (!(barre && frets[s] === lowest)) {
          if (!others.has(frets[s])) others.set(frets[s], []);
          others.get(frets[s]).push(s);
        }
      }
      for (const strings of others.values()) { // strings side by side with the same fret share one finger
        fingers += 1;
        for (let i = 1; i < strings.length; i++) if (strings[i] - strings[i - 1] > 1) fingers += 1;
      }
      if (fingers > 4) return;
    }
    const openStrings = played.filter((s) => frets[s] === 0).length;
    const highest = Math.max(...played.map((s) => frets[s]));
    const cost = fingers * 40 + (fingers === 4 ? 60 : 0) + (barre ? 30 : 0) + lowest * 25 + span * 15 + highest * 10 +
      (6 - played.length) * 45 - openStrings * 15;
    found.push({ cost, shape: frets.slice() });
  }

  // phase: 0 = no string played yet, 1 = playing, 2 = a string was skipped after playing (no more allowed)
  function walk(string, phase) {
    if (string === 6) {
      consider();
      return;
    }
    for (const f of options[string]) {
      if (f < 0) {
        frets[string] = -1;
        walk(string + 1, phase === 1 ? 2 : phase);
      } else if (phase !== 2) {
        frets[string] = f;
        walk(string + 1, 1);
      }
    }
    frets[string] = -1;
  }

  walk(0, 0);
  found.sort((a, b) => (a.cost !== b.cost ? a.cost - b.cost : compareShapes(a.shape, b.shape)));
  return found.slice(0, limit).map((f) => f.shape);
}

// --- fingering -> chord ------------------------------------------------------------------------

function compareKeys(a, b) {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] - b[i];
  return 0;
}

// The chords a fingering could be, best first (root in the bass, nothing left out, simplest type).
export function identifyChord(shape) {
  const played = [];
  for (let s = 0; s < 6; s++) if (shape[s] >= 0) played.push(s);
  if (played.length < 2) return [];
  const pcs = new Set(played.map((s) => pitchClass(s, shape[s])));
  if (pcs.size < 2) return [];
  const bass = Math.min(...played.map((s) => TUNING[s] + shape[s])) % 12;
  const ranked = [];
  for (let root = 0; root < 12; root++) {
    CHORD_TYPES.forEach((chord, index) => {
      const tones = new Set(chordTones(root, chord));
      for (const pc of pcs) if (!tones.has(pc)) return;
      const required = new Set(tones);
      if (chord.intervals.length >= 4 && chord.intervals.includes(7)) required.delete((root + 7) % 12);
      for (const need of required) if (!pcs.has(need)) return;
      const key = [bass !== root ? 1 : 0, pcs.size === tones.size ? 0 : 1, index, root];
      ranked.push({ key, match: { rootPc: root, typeIndex: index, bassPc: bass, name: chordName(root, chord, bass) } });
    });
  }
  ranked.sort((a, b) => compareKeys(a.key, b.key));
  return ranked.map((r) => r.match);
}

// --- scale <-> fingerboard ---------------------------------------------------------------------

export function scalePitchClasses(rootPc, scale) {
  return scale.intervals.map((i) => (rootPc + i) % 12);
}

// Every [string, fret] on the neck that is a note of the scale.
export function scalePositions(rootPc, scale) {
  const notes = new Set(scalePitchClasses(rootPc, scale));
  const cells = [];
  for (let s = 0; s < 6; s++) for (let f = 0; f <= FRETS; f++) if (notes.has(pitchClass(s, f))) cells.push([s, f]);
  return cells;
}

// For the seven modes: the major key that has the same notes (A minor -> C). null for the others.
export function parentMajorRoot(rootPc, scale) {
  return scale.modeOffset === undefined ? null : mod(rootPc - scale.modeOffset, 12);
}

// Every (root, scale) that contains all the given pitch classes. The ones that have the first note you
// played as their root come first, then the ones with fewer notes (a pentatonic before a major scale).
export function identifyScales(pcs, firstPc = null) {
  const wanted = new Set(pcs);
  if (!wanted.size) return [];
  const ranked = [];
  for (let root = 0; root < 12; root++) {
    SCALES.forEach((scale, index) => {
      const has = new Set(scalePitchClasses(root, scale));
      for (const pc of wanted) if (!has.has(pc)) return;
      let text = `${rootName(root, scale.minor)} ${scale.name}`;
      const parent = parentMajorRoot(root, scale);
      if (parent !== null && scale.modeOffset !== 0) text += `  (= ${rootName(parent)} 메이저와 같은 음)`;
      ranked.push({ key: [root === firstPc ? 0 : 1, scale.intervals.length, index, root], match: { scaleIndex: index, rootPc: root, text } });
    });
  }
  ranked.sort((a, b) => compareKeys(a.key, b.key));
  return ranked.map((r) => r.match);
}

// --- notes to sound ----------------------------------------------------------------------------

export function midiNote(string, fret) {
  return TUNING[string] + fret;
}

// What a strum of the fingering plays (MIDI note numbers), low string first; muted strings are silent.
export function chordNotes(shape) {
  const notes = [];
  for (let s = 0; s < 6; s++) if (shape[s] >= 0) notes.push(midiNote(s, shape[s]));
  return notes;
}

// The scale going up one octave from the root (C3 .. B3) to the root again.
export function scaleRunNotes(rootPc, scale) {
  const start = 48 + mod(rootPc, 12);
  return [...scale.intervals.map((i) => start + i), start + 12];
}

// --- taps on the fretboard ---------------------------------------------------------------------

// A tap on one cell of the chord fretboard: the same cell again clears the string (x); fret 0 is the open string.
export function tapChordCell(shape, string, fret) {
  const result = shape.slice();
  result[string] = result[string] === fret ? -1 : fret;
  return result;
}

// A tap on one cell in "find the scale" mode: adds the note, or removes it if it was already there. The order
// of the taps is kept (the first note is taken as the likely root).
export function tapScaleCell(cells, string, fret) {
  const has = cells.some(([s, f]) => s === string && f === fret);
  return has ? cells.filter(([s, f]) => !(s === string && f === fret)) : [...cells, [string, fret]];
}
