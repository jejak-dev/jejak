import { readdir } from "node:fs/promises";
import { homedir } from "node:os";
import { pathApi, type PathApi } from "../platform";
import { BrowseError } from "./browse";

export interface FindDirsOptions {
  /** Folder awal saat `root` kosong; default `os.homedir()`. */
  home?: string;
  /** Platform untuk pemeriksaan path absolut; default `process.platform`. */
  platform?: NodeJS.Platform;
  /** Jumlah folder maksimum yang dibaca; default 4000. */
  maxRead?: number;
  /** Jumlah kecocokan maksimum; default 5. */
  maxMatches?: number;
}

export interface FindDirsResult {
  /** Jalur absolut kecocokan, urut kedalaman lalu abjad. */
  matches: string[];
  /** True bila batas baca atau batas kecocokan tercapai. */
  truncated: boolean;
}

interface SearchState {
  reads: number;
  maxRead: number;
  matches: { path: string; depth: number }[];
  maxMatches: number;
  visited: Set<string>;
  truncated: boolean;
}

const DEFAULT_MAX_READ = 4000;
const DEFAULT_MAX_MATCHES = 5;
const MAX_NAME_LENGTH = 255;
const SKIP = new Set(["node_modules", ".git", "dist", "build", ".cache", "Library", ".Trash"]);

const INVALID_NAME = "Nama folder tidak valid.";
const INVALID_PATH = "Path tidak valid.";

function validateName(input: unknown): string {
  if (typeof input !== "string" || input === "" || input.length > MAX_NAME_LENGTH) {
    throw new BrowseError(INVALID_NAME, 400);
  }
  if (input === "." || input === "..") {
    throw new BrowseError(INVALID_NAME, 400);
  }
  if (input.includes("/") || input.includes("\\") || input.includes("\0")) {
    throw new BrowseError(INVALID_NAME, 400);
  }
  return input;
}

function validateRoot(input: unknown, home: string, p: PathApi): string {
  if (input === undefined || input === null || input === "") return home;
  if (typeof input !== "string" || input.includes("\0") || !p.isAbsolute(input)) {
    throw new BrowseError(INVALID_PATH, 400);
  }
  return input;
}

/** Telusuran lebar-dulu satu lingkaran; hanya membaca struktur folder. */
async function searchCircle(
  start: string,
  name: string,
  maxDepth: number,
  p: PathApi,
  state: SearchState,
): Promise<void> {
  if (state.visited.has(start)) return;
  state.visited.add(start);
  const queue: { path: string; depth: number }[] = [{ path: start, depth: 0 }];

  while (queue.length > 0) {
    if (state.matches.length >= state.maxMatches) {
      state.truncated = true;
      return;
    }
    if (state.reads >= state.maxRead) {
      state.truncated = true;
      return;
    }
    const current = queue.shift();
    if (current === undefined) return;
    state.reads += 1;

    let dirents;
    try {
      dirents = await readdir(current.path, { withFileTypes: true });
    } catch {
      continue;
    }

    for (const dirent of dirents) {
      if (!dirent.isDirectory()) continue; // symlink tidak diikuti
      if (SKIP.has(dirent.name)) continue;
      const child = p.join(current.path, dirent.name);
      if (state.visited.has(child)) continue;

      if (dirent.name === name) {
        state.matches.push({ path: child, depth: current.depth + 1 });
        if (state.matches.length >= state.maxMatches) {
          state.truncated = true;
          return;
        }
      }
      if (current.depth + 1 < maxDepth) {
        state.visited.add(child);
        queue.push({ path: child, depth: current.depth + 1 });
      }
    }
  }
}

/**
 * Cari folder bernama persis `name` di sekitar `root`.
 *
 * Tiga lingkaran berurutan, berhenti di lingkaran pertama yang menemukan:
 * (a) root sedalam 6, (b) induk root sedalam 3, (c) homedir sedalam 3.
 * Hanya membaca struktur (readdir); isi berkas tidak pernah dibaca.
 */
export async function findDirs(
  nameInput: unknown,
  rootInput: unknown,
  options: FindDirsOptions = {},
): Promise<FindDirsResult> {
  const name = validateName(nameInput);
  const home = options.home ?? homedir();
  const platform = options.platform ?? process.platform;
  const p = pathApi(platform);
  const root = validateRoot(rootInput, home, p);

  const state: SearchState = {
    reads: 0,
    maxRead: options.maxRead ?? DEFAULT_MAX_READ,
    matches: [],
    maxMatches: options.maxMatches ?? DEFAULT_MAX_MATCHES,
    visited: new Set<string>(),
    truncated: false,
  };

  const parent = p.dirname(root);
  const circles: { start: string; depth: number }[] = [
    { start: root, depth: 6 },
    { start: parent === root ? root : parent, depth: 3 },
    { start: home, depth: 3 },
  ];

  for (const circle of circles) {
    await searchCircle(circle.start, name, circle.depth, p, state);
    if (state.matches.length > 0 || state.truncated) break;
  }

  state.matches.sort(
    (a, b) => a.depth - b.depth || a.path.localeCompare(b.path),
  );
  return { matches: state.matches.map((match) => match.path), truncated: state.truncated };
}
