import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { ensureDirectory, writeFileAtomic } from "../memory/memory-files";
import { jejakHome } from "../provider-store";

export const REPO_SELECTION_VERSION = 1;
export const REPO_SELECTION_FILENAME = "repo-pilihan.json";
export const REPO_SELECTION_MAX_FOLDERS = 200;
export const REPO_SELECTION_MAX_NAMES = 100;

/** Pilihan repo yang tersimpan untuk satu folder sesi. */
export interface RepoSelectionEntry {
  shown: string[];
  known: string[];
}

export interface RepoSelectionStore {
  get(cwdReal: string): Promise<RepoSelectionEntry | undefined>;
  set(cwdReal: string, shown: string[], known: string[]): Promise<void>;
  clear(cwdReal: string): Promise<void>;
}

export interface CreateRepoSelectionStoreOptions {
  now?: () => Date;
}

interface StoredFolderEntry extends RepoSelectionEntry {
  updatedAt: string;
}

interface StoredSelectionFile {
  version: 1;
  folders: Record<string, StoredFolderEntry>;
}

/** Path bawaan berkas pilihan repo: `<jejakHome(env)>/repo-pilihan.json`. */
export function repoSelectionPath(env?: Record<string, string | undefined>): string {
  return join(jejakHome(env), REPO_SELECTION_FILENAME);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function sanitizeNames(values: readonly unknown[]): string[] {
  const result: string[] = [];
  const seen = new Set<string>();
  for (const item of values) {
    if (typeof item !== "string" || item === "") continue;
    if (seen.has(item)) continue;
    seen.add(item);
    result.push(item);
    if (result.length >= REPO_SELECTION_MAX_NAMES) break;
  }
  return result;
}

function emptyStoreFile(): StoredSelectionFile {
  return { version: REPO_SELECTION_VERSION, folders: {} };
}

function parseStoreFile(raw: string): StoredSelectionFile {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return emptyStoreFile();
  }
  if (!isPlainObject(parsed) || parsed.version !== REPO_SELECTION_VERSION) {
    return emptyStoreFile();
  }
  if (!isPlainObject(parsed.folders)) {
    return emptyStoreFile();
  }
  const folders: Record<string, StoredFolderEntry> = {};
  for (const [key, entry] of Object.entries(parsed.folders)) {
    if (key === "" || !isPlainObject(entry)) continue;
    if (!Array.isArray(entry.shown) || !Array.isArray(entry.known)) continue;
    if (typeof entry.updatedAt !== "string") continue;
    const shown = sanitizeNames(entry.shown);
    const known = sanitizeNames(entry.known);
    if (shown.length === 0) continue;
    folders[key] = {
      shown,
      known,
      updatedAt: entry.updatedAt,
    };
  }
  return { version: REPO_SELECTION_VERSION, folders };
}

async function readStoreFile(path: string): Promise<StoredSelectionFile> {
  try {
    const raw = await readFile(path, "utf8");
    return parseStoreFile(raw);
  } catch {
    return emptyStoreFile();
  }
}

function pruneOldestFolders(
  folders: Record<string, StoredFolderEntry>,
  keepKey?: string,
): void {
  const keys = Object.keys(folders);
  if (keys.length <= REPO_SELECTION_MAX_FOLDERS) return;

  const sortable = keys
    .filter((key) => key !== keepKey)
    .map((key) => {
      const ts = Date.parse(folders[key]!.updatedAt);
      return { key, time: Number.isNaN(ts) ? 0 : ts };
    });
  sortable.sort((a, b) => a.time - b.time);

  let excess = keys.length - REPO_SELECTION_MAX_FOLDERS;
  for (const item of sortable) {
    if (excess <= 0) break;
    delete folders[item.key];
    excess -= 1;
  }
}

/**
 * Penyimpanan pilihan repo per folder pada berkas JSON (izin 0600, tulis atomik).
 * Operasi tulis diantrekan berurutan agar dua permintaan bersamaan tidak saling menimpa.
 */
export function createRepoSelectionStore(
  path: string,
  options?: CreateRepoSelectionStoreOptions,
): RepoSelectionStore {
  const now = options?.now ?? (() => new Date());
  let queue: Promise<void> = Promise.resolve();

  function enqueue<T>(task: () => Promise<T>): Promise<T> {
    const next = queue.then(task, task);
    queue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  return {
    async get(cwdReal: string): Promise<RepoSelectionEntry | undefined> {
      await queue;
      const data = await readStoreFile(path);
      const entry = data.folders[cwdReal];
      if (entry === undefined) return undefined;
      return {
        shown: [...entry.shown],
        known: [...entry.known],
      };
    },

    async set(cwdReal: string, shown: string[], known: string[]): Promise<void> {
      return enqueue(async () => {
        const data = await readStoreFile(path);
        data.folders[cwdReal] = {
          shown: sanitizeNames(shown),
          known: sanitizeNames(known),
          updatedAt: now().toISOString(),
        };
        pruneOldestFolders(data.folders, cwdReal);
        await ensureDirectory(dirname(path));
        await writeFileAtomic(path, `${JSON.stringify(data, null, 2)}\n`);
      });
    },

    async clear(cwdReal: string): Promise<void> {
      return enqueue(async () => {
        const data = await readStoreFile(path);
        if (!(cwdReal in data.folders)) return;
        delete data.folders[cwdReal];
        await ensureDirectory(dirname(path));
        await writeFileAtomic(path, `${JSON.stringify(data, null, 2)}\n`);
      });
    },
  };
}

/** Hasil penerapan pilihan tersimpan terhadap daftar repo saat ini. */
export interface AppliedRepoSelection {
  shown: Set<string>;
  newNames: Set<string>;
  filtered: boolean;
}

/**
 * Menerapkan pilihan tersimpan pada daftar nama repo saat ini:
 * - Tanpa pilihan: semua ditampilkan, tidak ada yang baru, `filtered: false`.
 * - Ada pilihan: `shown` = irisan pilihan dengan daftar sekarang; bila kosong,
 *   tampilkan semua. `newNames` = nama di daftar sekarang yang tidak ada di `known`.
 */
export function applyRepoSelection(
  currentNames: readonly string[],
  stored: RepoSelectionEntry | undefined,
): AppliedRepoSelection {
  if (stored === undefined) {
    return {
      shown: new Set(currentNames),
      newNames: new Set(),
      filtered: false,
    };
  }
  const currentSet = new Set(currentNames);
  const intersected = stored.shown.filter((name) => currentSet.has(name));
  const shown = intersected.length > 0 ? new Set(intersected) : new Set(currentNames);
  const knownSet = new Set(stored.known);
  const newNames = new Set(currentNames.filter((name) => !knownSet.has(name)));
  return {
    shown,
    newNames,
    filtered: true,
  };
}
