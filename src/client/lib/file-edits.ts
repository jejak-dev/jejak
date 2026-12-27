/**
 * Simpanan berkas terbuka dan suntingan belum disimpan per (sesi, tab Berkas).
 *
 * Memori adalah sumber kebenaran dan ditulis sinkron, jadi tab yang dipindah
 * atau panel yang ditutup tidak kehilangan ketikan. Salinan ke sessionStorage
 * (dengan jeda) membuatnya bertahan dari muat ulang. Isi berkas rahasia tidak
 * pernah ditulis ke storage.
 */

import type { FileContent } from "./api";
import { desktopBridge } from "./desktop";
import { isTabKey, toolOf, type PaneTabKey } from "./panel-prefs";

export const FILE_EDITS_KEY = "jejak.file-edits";
/** Batas total isi sessionStorage (karakter); suntingan di atasnya hanya di memori. */
export const MAX_FILE_EDITS_CHARS = 2 * 1024 * 1024;
export const FILE_EDITS_DELAY_MS = 300;

export interface FileEdit {
  path: string;
  repo?: string;
  /** Hanya ada bila draf berbeda dari aslinya. */
  edit?: { file: FileContent; draft: string };
}

/** Hasil simpan yang berhasil; dipakai tab yang sedang terpasang. */
export interface SavedFile {
  path: string;
  repo?: string;
  sent: string;
  version: string;
  size: number;
}

interface Entry extends FileEdit {
  sessionId: string;
  key: PaneTabKey;
}

type SavedListener = (saved: SavedFile) => void;

interface Timers {
  setTimer: (fn: () => void, ms: number) => unknown;
  clearTimer: (handle: unknown) => void;
}

const defaultTimers: Timers = {
  setTimer: (fn, ms) => setTimeout(fn, ms),
  clearTimer: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

let timers = defaultTimers;
let timer: unknown;
let entries: Map<string, Entry> | undefined;
/** Draf yang sudah benar-benar ada di sessionStorage, per id entri. */
const persisted = new Map<string, string>();
const unsavedListeners = new Set<() => void>();
const savedListeners = new Map<string, Set<SavedListener>>();
let unsavedSignature = "";
let boundWindow: unknown;
/** Laporan terakhir ke cangkang desktop; mencegah kiriman berulang. */
let reported = "0/0";

const idOf = (sessionId: string, key: PaneTabKey): string => JSON.stringify([sessionId, key]);

function storage(): Storage | undefined {
  try {
    return globalThis.sessionStorage;
  } catch {
    return undefined;
  }
}

function text(value: unknown): value is string {
  return typeof value === "string";
}

/** Validasi satu entri dari storage; bentuk rusak menghasilkan undefined. */
function parseEntry(value: unknown): Entry | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const { sessionId, key, path, repo, edit } = value as Record<string, unknown>;
  if (!text(sessionId) || sessionId === "" || !isTabKey(key) || toolOf(key) !== "files") {
    return undefined;
  }
  if (!text(path) || path === "" || (repo !== undefined && !text(repo))) return undefined;
  const entry: Entry = { sessionId, key, path, ...(repo === undefined ? {} : { repo }) };
  if (edit === undefined) return entry;
  const { file, draft } = (edit ?? {}) as { file?: Partial<FileContent>; draft?: unknown };
  if (
    !text(draft) ||
    typeof file !== "object" ||
    file === null ||
    file.path !== path ||
    typeof file.size !== "number" ||
    file.binary !== false ||
    file.truncated !== false ||
    !text(file.content) ||
    !text(file.version)
  ) {
    return entry;
  }
  entry.edit = { file: file as FileContent, draft };
  return entry;
}

function load(): Map<string, Entry> {
  if (entries !== undefined) return entries;
  entries = new Map();
  try {
    const parsed: unknown = JSON.parse(storage()?.getItem(FILE_EDITS_KEY) ?? "null");
    const list = (parsed as { entries?: unknown } | null)?.entries;
    for (const value of Array.isArray(list) ? list : []) {
      const entry = parseEntry(value);
      if (entry === undefined) continue;
      const id = idOf(entry.sessionId, entry.key);
      entries.set(id, entry);
      if (entry.edit !== undefined) persisted.set(id, entry.edit.draft);
    }
  } catch {
    // Storage rusak atau diblokir: mulai dari kosong.
  }
  unsavedSignature = signature();
  bindWindow();
  report();
  return entries;
}

function signature(): string {
  const ids: string[] = [];
  for (const [id, entry] of entries ?? []) if (entry.edit !== undefined) ids.push(id);
  return ids.sort().join("\n");
}

function hasUnpersisted(): boolean {
  for (const [id, entry] of load()) {
    if (entry.edit !== undefined && persisted.get(id) !== entry.edit.draft) return true;
  }
  return false;
}

/**
 * Beri tahu cangkang desktop: WKWebView mengabaikan `beforeunload`, dan keluar
 * aplikasi membuang sessionStorage, jadi cangkang yang harus bertanya.
 * `hilang` = suntingan yang tidak selamat dari muat ulang halaman.
 */
function report(): void {
  let total = 0;
  let hilang = 0;
  for (const [id, { edit }] of entries ?? []) {
    if (edit === undefined) continue;
    total += 1;
    // Draf yang belum sempat disalin masih akan ditulis saat `pagehide`.
    if (edit.file.secret === true || (timer === undefined && !persisted.has(id))) hilang += 1;
  }
  const next = `${total}/${hilang}`;
  if (next === reported) return;
  const bridge = desktopBridge();
  if (bridge === undefined) return;
  reported = next;
  // Cangkang lama tidak mengenal perintah ini.
  bridge.invoke("desktop_suntingan", { total, hilang }).catch(() => {});
}

/** Muat simpanan sejak awal supaya cangkang tahu walau panel belum dibuka. */
export function startUnsavedReport(): void {
  load();
}

function onPageHide(): void {
  flushFileEdits();
}

function onBeforeUnload(event: BeforeUnloadEvent): void {
  flushFileEdits();
  if (!hasUnpersisted()) return;
  event.preventDefault();
  event.returnValue = "";
}

function bindWindow(): void {
  const target = typeof window === "undefined" ? undefined : window;
  if (target === undefined || target === boundWindow || !target.addEventListener) return;
  boundWindow = target;
  target.addEventListener("pagehide", onPageHide);
  target.addEventListener("beforeunload", onBeforeUnload);
}

/** Tulis ke sessionStorage sekarang. */
export function flushFileEdits(): void {
  if (timer !== undefined) timers.clearTimer(timer);
  timer = undefined;
  if (entries === undefined) return;
  persist(entries);
  report();
}

function persist(entries: Map<string, Entry>): void {
  persisted.clear();
  const store = storage();
  if (store === undefined) return;

  const bare = [...entries.values()].map(({ edit: _edit, ...rest }) => rest as Entry);
  let total = JSON.stringify({ entries: bare }).length;
  const included = new Map<string, string>();
  const full = [...entries].map(([id, entry], index) => {
    const edit = entry.edit;
    if (edit === undefined || edit.file.secret === true) return bare[index]!;
    const length = JSON.stringify(edit).length + 8;
    if (total + length > MAX_FILE_EDITS_CHARS) return bare[index]!;
    total += length;
    included.set(id, edit.draft);
    return entry;
  });
  try {
    if (full.length === 0) store.removeItem(FILE_EDITS_KEY);
    else store.setItem(FILE_EDITS_KEY, JSON.stringify({ entries: full }));
    for (const [id, draft] of included) persisted.set(id, draft);
  } catch {
    // Storage menolak: jangan tinggalkan draf lama yang bisa dipulihkan keliru.
    try {
      store.setItem(FILE_EDITS_KEY, JSON.stringify({ entries: bare }));
    } catch {
      try {
        store.removeItem(FILE_EDITS_KEY);
      } catch {
        // Tak ada yang bisa dilakukan.
      }
    }
  }
}

function changed(): void {
  bindWindow();
  if (timer === undefined) timer = timers.setTimer(flushFileEdits, FILE_EDITS_DELAY_MS);
  const next = signature();
  if (next === unsavedSignature) return;
  unsavedSignature = next;
  report();
  for (const listener of unsavedListeners) listener();
}

export function readFileEdit(sessionId: string, key: PaneTabKey): FileEdit | undefined {
  return load().get(idOf(sessionId, key));
}

export function writeFileEdit(sessionId: string, key: PaneTabKey, value: FileEdit): void {
  load().set(idOf(sessionId, key), {
    sessionId,
    key,
    path: value.path,
    ...(value.repo === undefined ? {} : { repo: value.repo }),
    ...(value.edit === undefined || value.edit.draft === value.edit.file.content
      ? {}
      : { edit: value.edit }),
  });
  changed();
}

export function removeFileEdit(sessionId: string, key: PaneTabKey): void {
  if (load().delete(idOf(sessionId, key))) changed();
}

/** Sesi dihapus atau diarsipkan. */
export function dropSessionFileEdits(sessionId: string): void {
  let removed = false;
  for (const [id, entry] of load()) {
    if (entry.sessionId !== sessionId) continue;
    load().delete(id);
    removed = true;
  }
  if (!removed) return;
  changed();
  flushFileEdits();
}

/** Tab sebuah sesi yang punya suntingan belum disimpan. */
export function unsavedKeys(sessionId: string): PaneTabKey[] {
  return [...load().values()]
    .filter((entry) => entry.sessionId === sessionId && entry.edit !== undefined)
    .map((entry) => entry.key);
}

/** Dipanggil hanya saat sebuah suntingan muncul atau hilang, bukan tiap ketikan. */
export function subscribeUnsaved(listener: () => void): () => void {
  unsavedListeners.add(listener);
  return () => unsavedListeners.delete(listener);
}

export function subscribeSaved(
  sessionId: string,
  key: PaneTabKey,
  listener: SavedListener,
): () => void {
  const id = idOf(sessionId, key);
  const set = savedListeners.get(id) ?? new Set<SavedListener>();
  set.add(listener);
  savedListeners.set(id, set);
  return () => set.delete(listener);
}

/**
 * Simpan ke server berhasil, mungkin setelah tabnya dilepas: draf yang masih
 * sama dengan yang dikirim dibuang; yang sudah berubah dipertahankan di atas
 * versi baru.
 */
export function settleSavedFile(sessionId: string, key: PaneTabKey, saved: SavedFile): void {
  const current = readFileEdit(sessionId, key);
  if (current?.edit !== undefined && current.path === saved.path && current.repo === saved.repo) {
    const { file, draft } = current.edit;
    writeFileEdit(sessionId, key, {
      ...current,
      edit: {
        file: { ...file, content: saved.sent, version: saved.version, size: saved.size },
        draft,
      },
    });
    flushFileEdits();
  }
  for (const listener of savedListeners.get(idOf(sessionId, key)) ?? []) listener(saved);
}

/** Lupakan memori (seperti halaman dimuat ulang); storage tidak disentuh. */
export function resetFileEditsForTest(fake: Timers = defaultTimers): void {
  if (timer !== undefined) timers.clearTimer(timer);
  timer = undefined;
  timers = fake;
  entries = undefined;
  persisted.clear();
  unsavedListeners.clear();
  savedListeners.clear();
  unsavedSignature = "";
  boundWindow = undefined;
  reported = "0/0";
}
