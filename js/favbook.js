// The favorites list with folders and a user-arranged order. Plain data in, plain data out (no
// DOM, no storage), so the rules can be tested on their own. Same rules as the Android and Windows apps.
//
// book = { items: [favorite, ...], folders: ["name", ...] }
// A favorite's place is its `folder` (null/undefined = not in a folder); inside a group the order is
// the order of `items`.

export function favoriteKey(fav) {
  return fav.type === "youtube" ? `yt:${fav.videoId}` : `local:${fav.fileName}:${fav.fileSize}`;
}

const folderOf = (fav) => fav.folder || null;

/** A song can only be in a folder that exists. */
export function withKnownFolders(book) {
  const missing = [];
  for (const fav of book.items) {
    const f = folderOf(fav);
    if (f && !book.folders.includes(f) && !missing.includes(f)) missing.push(f);
  }
  return missing.length ? { ...book, folders: [...book.folders, ...missing] } : book;
}

/** A new favorite goes to the top; saving one that exists again keeps its place and folder. */
export function withSaved(book, record) {
  const key = favoriteKey(record);
  const index = book.items.findIndex((f) => favoriteKey(f) === key);
  if (index < 0) return withKnownFolders({ ...book, items: [record, ...book.items] });
  const items = book.items.slice();
  items[index] = { ...record, folder: folderOf(book.items[index]) };
  return { ...book, items };
}

export function without(book, id) {
  return { ...book, items: book.items.filter((f) => f.id !== id) };
}

/** Why `name` cannot be a folder name, or null when it can. `except` is the folder being renamed. */
export function folderNameProblem(book, name, except = null) {
  const clean = String(name || "").trim();
  if (!clean) return "폴더 이름을 입력하세요";
  if (book.folders.some((f) => f !== except && f.toLowerCase() === clean.toLowerCase())) return "같은 이름의 폴더가 있습니다";
  return null;
}

export function withFolder(book, name) {
  return { ...book, folders: [...book.folders, name.trim()] };
}

export function renamed(book, oldName, newName) {
  const clean = newName.trim();
  return {
    folders: book.folders.map((f) => (f === oldName ? clean : f)),
    items: book.items.map((f) => (folderOf(f) === oldName ? { ...f, folder: clean } : f)),
  };
}

/** The songs of a deleted folder stay in the list, without a folder. */
export function folderDeleted(book, name) {
  return {
    folders: book.folders.filter((f) => f !== name),
    items: book.items.map((f) => (folderOf(f) === name ? { ...f, folder: null } : f)),
  };
}

export function folderMoved(book, name, by) {
  const from = book.folders.indexOf(name);
  const to = from + by;
  if (from < 0 || to < 0 || to >= book.folders.length) return book;
  const folders = book.folders.slice();
  folders.splice(to, 0, folders.splice(from, 1)[0]);
  return { ...book, folders };
}

/** Puts a song at the end of `folder` (null = no folder). */
export function movedTo(book, id, folder) {
  const song = book.items.find((f) => f.id === id);
  if (!song || (folder !== null && !book.folders.includes(folder))) return book;
  const rest = book.items.filter((f) => f.id !== id);
  let last = -1;
  rest.forEach((f, i) => {
    if (folderOf(f) === folder) last = i;
  });
  rest.splice(last < 0 ? rest.length : last + 1, 0, { ...song, folder });
  return { ...book, items: rest };
}

/**
 * What the screen shows: songs without a folder first, then each folder with its songs (unless collapsed).
 * Each row is {kind:"song", fav, inFolder} or {kind:"folder", name, count, collapsed}.
 */
export function rows(book, collapsed = []) {
  const result = [];
  for (const fav of book.items) if (!folderOf(fav)) result.push({ kind: "song", fav, inFolder: false });
  for (const name of book.folders) {
    const inside = book.items.filter((f) => folderOf(f) === name);
    const hidden = collapsed.includes(name);
    result.push({ kind: "folder", name, count: inside.length, collapsed: hidden });
    if (!hidden) for (const fav of inside) result.push({ kind: "song", fav, inFolder: true });
  }
  return result;
}

/**
 * Reads back what the user arranged on screen. `shown` is the list in screen order:
 * {kind:"folder", name} or {kind:"song", id}. A song belongs to the nearest folder above it (none above
 * = no folder) and the folders' order is the order of the headers. Songs of collapsed folders are not on
 * screen; they stay with their folder.
 */
export function arranged(book, shown) {
  const byId = new Map(book.items.map((f) => [f.id, f]));
  const folders = [];
  const placed = new Map(); // folder (or null) -> songs
  let current = null;
  for (const row of shown) {
    if (row.kind === "folder") {
      current = row.name;
      if (!folders.includes(current)) folders.push(current);
    } else if (byId.has(row.id)) {
      if (!placed.has(current)) placed.set(current, []);
      placed.get(current).push({ ...byId.get(row.id), folder: current });
    }
  }
  for (const name of book.folders) if (!folders.includes(name)) folders.push(name);

  const onScreen = new Set([...placed.values()].flat().map((f) => f.id));
  const hidden = book.items.filter((f) => !onScreen.has(f.id));
  const items = [...(placed.get(null) || []), ...hidden.filter((f) => !folderOf(f))];
  for (const name of folders) items.push(...(placed.get(name) || []), ...hidden.filter((f) => folderOf(f) === name));
  return { items, folders };
}

/** Adds what an exported file holds: the same song is replaced in place, new songs go to the end. */
export function merged(book, imported, newId) {
  const items = book.items.slice();
  for (const raw of imported.items) {
    const index = items.findIndex((f) => favoriteKey(f) === favoriteKey(raw));
    if (index >= 0) items[index] = { ...raw, id: items[index].id, hasAudio: items[index].hasAudio };
    else items.push({ ...raw, id: newId(), hasAudio: false });
  }
  const folders = [...book.folders, ...imported.folders.filter((f) => !book.folders.includes(f))];
  return withKnownFolders({ items, folders });
}
