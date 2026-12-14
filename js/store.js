import * as book from "./favbook.js";

const FAV_KEY = "ytp_favorites_v1";
const FOLDERS_KEY = "ytp_fav_folders_v1";
const COLLAPSED_KEY = "ytp_fav_collapsed_v1";
const ORDERED_KEY = "ytp_fav_ordered_v1";
const SETTINGS_KEY = "ytp_settings_v1";
const DB_NAME = "ytp_audio_files";
const DB_STORE = "files";

function readJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch (e) {
    return fallback;
  }
}

function writeJson(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch (e) {
    return false;
  }
}

export function getSettings() {
  return readJson(SETTINGS_KEY, {});
}

export function saveSettings(patch) {
  writeJson(SETTINGS_KEY, { ...getSettings(), ...patch });
}

// Chord analysis results (and bar-line corrections) per local file.
const CHORD_PREFIX = "ytp_chords_v2:";

export function getChords(songKey) {
  return readJson(CHORD_PREFIX + songKey, null);
}

export function saveChords(songKey, analysis, settings) {
  writeJson(CHORD_PREFIX + songKey, { analysis, settings });
}

function newId() {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

/** The favorites and folders as saved. Before folders existed the list was shown newest first; from then
 * on the saved order is the order the user arranged. */
function loadBook() {
  let items = readJson(FAV_KEY, []);
  if (!Array.isArray(items)) items = [];
  const folders = readJson(FOLDERS_KEY, []);
  const current = book.withKnownFolders({ items, folders: Array.isArray(folders) ? folders : [] });
  if (localStorage.getItem(ORDERED_KEY) !== "1") {
    const sorted = { ...current, items: current.items.slice().sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0)) };
    saveBook(sorted);
    return sorted;
  }
  return current;
}

function saveBook(next) {
  writeJson(FAV_KEY, next.items);
  writeJson(FOLDERS_KEY, next.folders);
  try {
    localStorage.setItem(ORDERED_KEY, "1");
  } catch (e) {
    /* storage full: the list itself failed to save too */
  }
}

export function listFavorites() {
  return loadBook().items;
}

export function listFolders() {
  return loadBook().folders;
}

/** Applies `change` (book -> book, see favbook.js) to the saved favorites and folders. */
export function updateBook(change) {
  saveBook(change(loadBook()));
}

export function folderNameProblem(name, except = null) {
  return book.folderNameProblem(loadBook(), name, except);
}

export function getCollapsed() {
  const list = readJson(COLLAPSED_KEY, []);
  return Array.isArray(list) ? list : [];
}

export function setCollapsed(name, collapsed) {
  const rest = getCollapsed().filter((f) => f !== name);
  writeJson(COLLAPSED_KEY, collapsed ? [...rest, name] : rest);
}

export function renameFolder(oldName, newName) {
  updateBook((b) => book.renamed(b, oldName, newName));
  if (getCollapsed().includes(oldName)) {
    setCollapsed(oldName, false);
    setCollapsed(newName.trim(), true);
  }
}

export function deleteFolder(name) {
  updateBook((b) => book.folderDeleted(b, name));
  setCollapsed(name, false);
}

export function findFavorite(identity) {
  const key = book.favoriteKey(identity);
  return listFavorites().find((f) => book.favoriteKey(f) === key) || null;
}

/** Saves a favorite: new ones go to the top, an existing one is updated where it is (keeping its folder). */
export function upsertFavorite(fav) {
  const current = loadBook();
  const key = book.favoriteKey(fav);
  const existing = current.items.find((f) => book.favoriteKey(f) === key);
  const record = { ...fav, id: existing ? existing.id : newId(), savedAt: Date.now() };
  saveBook(book.withSaved(current, record));
  return loadBook().items.find((f) => f.id === record.id) || record;
}

export async function removeFavorite(id) {
  updateBook((b) => book.without(b, id));
  try {
    await deleteAudio(id);
  } catch (e) {
    /* nothing stored for this one */
  }
}

export function exportFavoritesJson() {
  const current = loadBook();
  const items = current.items.map(({ hasAudio, ...rest }) => rest);
  return JSON.stringify({ app: "ytpractice-web", version: 2, folders: current.folders, favorites: items }, null, 2);
}

export function importFavoritesJson(text) {
  const parsed = JSON.parse(text);
  const list = Array.isArray(parsed) ? parsed : parsed.favorites;
  if (!Array.isArray(list)) throw new Error("즐겨찾기 형식이 아닙니다");
  const items = list.filter((raw) => {
    if (!raw || (raw.type !== "youtube" && raw.type !== "local")) return false;
    if (raw.type === "youtube" && !raw.videoId) return false;
    if (raw.type === "local" && !raw.fileName) return false;
    return true;
  });
  // an old file (a plain list) was shown newest first
  if (Array.isArray(parsed)) items.sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0));
  const folders = !Array.isArray(parsed) && Array.isArray(parsed.folders) ? parsed.folders.map(String) : [];
  updateBook((b) => book.merged(b, { items, folders }, newId));
  return items.length;
}

function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(DB_STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function withStore(mode, fn) {
  const db = await openDb();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(DB_STORE, mode);
      const result = fn(tx.objectStore(DB_STORE));
      tx.oncomplete = () => resolve(result && "result" in result ? result.result : undefined);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

export function saveAudio(id, arrayBuffer) {
  return withStore("readwrite", (store) => store.put(arrayBuffer, id));
}

export function loadAudio(id) {
  return withStore("readonly", (store) => store.get(id));
}

export function deleteAudio(id) {
  return withStore("readwrite", (store) => store.delete(id));
}
