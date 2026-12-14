import { lstat, readdir, realpath } from "node:fs/promises";
import { dirname, join } from "node:path";

/** Satu repo git yang terdeteksi otomatis di bawah folder kerja sesi. */
export interface NestedRepo {
  /** Path relatif terhadap cwd memakai pemisah "/". */
  name: string;
  /** Path absolut (hasil realpath). */
  path: string;
}

export const NESTED_SCAN_DEPTH = Number.POSITIVE_INFINITY;
export const NESTED_REPOS_MAX = 50;
export const NESTED_MAX_DIRS = 5000;
export const NESTED_MAX_MS = 300;

/** Hasil pindai disimpan 30 detik: repo baru jarang muncul, sedangkan pindai repo besar bisa ~300 ms. */
export const NESTED_CACHE_TTL_MS = 30_000;
const CACHE_MAX_ENTRIES = 50;

const IGNORED_DIRS = new Set([
  "node_modules",
  "vendor",
  "target",
  "dist",
  "build",
  "venv",
  "__pycache__",
  "Pods",
]);

/** Hasil pemindaian repo git bersarang di bawah folder kerja sesi. */
export interface NestedScan {
  repos: NestedRepo[];
  truncated: boolean;
  cwdIsRepo: boolean;
}

interface CacheEntry {
  at: number;
  scan: NestedScan;
}

const cache = new Map<string, CacheEntry>();

export interface DetectNestedReposOptions {
  depth?: number;
  max?: number;
  maxDirs?: number;
  maxMs?: number;
  now?: () => number;
}

/** Kosongkan cache deteksi repo bersarang (dipakai di tes). */
export function clearNestedRepoCache(): void {
  cache.clear();
}

async function hasGitEntry(dir: string): Promise<boolean> {
  try {
    const info = await lstat(join(dir, ".git"));
    return info.isDirectory() || info.isFile();
  } catch {
    return false;
  }
}

async function isInsideGitRepo(realCwd: string): Promise<boolean> {
  let current = realCwd;
  while (true) {
    if (await hasGitEntry(current)) return true;
    const parent = dirname(current);
    if (parent === current) return false;
    current = parent;
  }
}

function cacheKey(
  realCwd: string,
  depth: number,
  max: number,
  maxDirs: number,
  maxMs: number,
): string {
  return `${realCwd}\0${depth}\0${max}\0${maxDirs}\0${maxMs}`;
}

function cloneScan(scan: NestedScan): NestedScan {
  return {
    repos: scan.repos.map((repo) => ({ ...repo })),
    truncated: scan.truncated,
    cwdIsRepo: scan.cwdIsRepo,
  };
}

function readCache(key: string, now: number): NestedScan | undefined {
  const entry = cache.get(key);
  if (entry === undefined) return undefined;
  if (now - entry.at >= NESTED_CACHE_TTL_MS) {
    cache.delete(key);
    return undefined;
  }
  return cloneScan(entry.scan);
}

function writeCache(key: string, scan: NestedScan, now: number): void {
  if (cache.has(key)) {
    cache.delete(key);
  } else if (cache.size >= CACHE_MAX_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, {
    at: now,
    scan: cloneScan(scan),
  });
}

/**
 * Mendeteksi folder anak yang merupakan repo git (memiliki entri `.git`) di
 * dalam `cwd`, termasuk ketika `cwd` sendiri berada di dalam repo git. Tanpa
 * memanggil proses git dan tanpa mengikuti symlink.
 */
export async function detectNestedRepos(
  cwd: string,
  options?: DetectNestedReposOptions,
): Promise<NestedScan> {
  let realCwd: string;
  try {
    realCwd = await realpath(cwd);
  } catch {
    return { repos: [], truncated: false, cwdIsRepo: false };
  }

  const rawDepth = options?.depth ?? NESTED_SCAN_DEPTH;
  const maxDepth = rawDepth === Number.POSITIVE_INFINITY ? Number.POSITIVE_INFINITY : Math.max(0, Math.floor(rawDepth));
  const maxRepos = Math.max(0, Math.floor(options?.max ?? NESTED_REPOS_MAX));
  const maxDirs = Math.max(0, Math.floor(options?.maxDirs ?? NESTED_MAX_DIRS));
  const maxMs = Math.max(0, options?.maxMs ?? NESTED_MAX_MS);
  const nowFn = options?.now ?? Date.now;
  const startTime = nowFn();
  const key = cacheKey(realCwd, maxDepth, maxRepos, maxDirs, maxMs);

  const cached = readCache(key, startTime);
  if (cached !== undefined) return cached;

  const cwdIsRepo = await isInsideGitRepo(realCwd);
  if (maxDepth === 0 || maxRepos === 0 || maxDirs === 0) {
    const empty: NestedScan = { repos: [], truncated: false, cwdIsRepo };
    writeCache(key, empty, startTime);
    return cloneScan(empty);
  }

  const repos: NestedRepo[] = [];
  const queue: Array<{ dir: string; rel: string; level: number }> = [
    { dir: realCwd, rel: "", level: 0 },
  ];
  let dirsRead = 0;
  let truncated = false;

  while (queue.length > 0) {
    if (repos.length >= maxRepos || dirsRead >= maxDirs || nowFn() - startTime >= maxMs) {
      truncated = true;
      break;
    }

    const current = queue.shift()!;
    dirsRead += 1;

    let entries;
    try {
      entries = await readdir(current.dir, { withFileTypes: true });
    } catch {
      continue;
    }

    entries.sort((a, b) => a.name.localeCompare(b.name));

    for (const entry of entries) {
      if (entry.isSymbolicLink() || !entry.isDirectory()) continue;
      if (entry.name.startsWith(".") || IGNORED_DIRS.has(entry.name)) continue;

      if (repos.length >= maxRepos || nowFn() - startTime >= maxMs) {
        truncated = true;
        break;
      }

      const childPath = join(current.dir, entry.name);
      const relName = current.rel === "" ? entry.name : `${current.rel}/${entry.name}`;
      const nextLevel = current.level + 1;

      if (await hasGitEntry(childPath)) {
        try {
          const childReal = await realpath(childPath);
          repos.push({ name: relName, path: childReal });
        } catch {
          // Lewati direktori yang gagal dibaca realpath-nya.
        }
        continue;
      }

      if (nextLevel < maxDepth) {
        queue.push({ dir: childPath, rel: relName, level: nextLevel });
      }
    }

    if (truncated) break;
  }

  repos.sort((a, b) => a.name.localeCompare(b.name));
  const result: NestedScan = { repos, truncated, cwdIsRepo };
  writeCache(key, result, startTime);
  return cloneScan(result);
}
