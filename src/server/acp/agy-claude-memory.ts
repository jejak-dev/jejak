import { readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { join } from "node:path";
import {
  CLAUDE_MEMORY_INDEX_FILE,
  claudeConfigRoot,
  claudeMemoryDir,
} from "../memory/claude-memory";

/** Batas panjang indeks MEMORY.md yang diteruskan ke agent eksternal. */
export const MAX_INDEKS_MEMORY_CLAUDE = 8_000;
/** Batas nama berkas yang didaftar bila MEMORY.md tidak ada. */
const MAX_BERKAS_TANPA_INDEKS = 50;

export interface MemoryClaudeAgent {
  /** Folder memory Claude Code proyek ini (jalur absolut). */
  dir: string;
  /** Isi MEMORY.md (dipotong), atau daftar nama berkas bila MEMORY.md tak ada. */
  index: string;
}

export interface MemoryClaudeOptions {
  /** Folder proyek (repo asal untuk worktree). */
  cwd: string;
  home?: string;
  env?: Record<string, string | undefined>;
}

function realOrSelf(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

function isDir(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

/**
 * Memory Claude Code milik proyek, untuk agent eksternal yang tidak membacanya
 * sendiri. Hanya membaca; `undefined` bila folder tak ada atau tak berisi memory.
 */
export function memoryClaudeUntukAgentEksternal(
  opsi: MemoryClaudeOptions,
): MemoryClaudeAgent | undefined {
  const env = opsi.env ?? process.env;
  const root = opsi.home === undefined ? claudeConfigRoot(env) : claudeConfigRoot(env, opsi.home);
  const kandidat = [opsi.cwd, realOrSelf(opsi.cwd)];
  for (const cwd of new Set(kandidat)) {
    const dir = claudeMemoryDir(root, cwd);
    if (!isDir(dir)) continue;
    const hasil = bacaFolder(dir);
    if (hasil !== undefined) return hasil;
  }
  return undefined;
}

function bacaFolder(dir: string): MemoryClaudeAgent | undefined {
  try {
    const indeks = readFileSync(join(dir, CLAUDE_MEMORY_INDEX_FILE), "utf8").trim();
    if (indeks !== "") {
      const index =
        indeks.length > MAX_INDEKS_MEMORY_CLAUDE
          ? `${indeks.slice(0, MAX_INDEKS_MEMORY_CLAUDE)}\n(indeks dipotong)`
          : indeks;
      return { dir, index };
    }
  } catch {
    // MEMORY.md tak ada: jatuh ke daftar berkas.
  }
  let nama: string[];
  try {
    nama = readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.isFile() && e.name.endsWith(".md") && e.name !== CLAUDE_MEMORY_INDEX_FILE)
      .map((e) => e.name)
      .sort();
  } catch {
    return undefined;
  }
  if (nama.length === 0) return undefined;
  const baris = nama.slice(0, MAX_BERKAS_TANPA_INDEKS).map((n) => `- ${n}`);
  if (nama.length > MAX_BERKAS_TANPA_INDEKS) {
    baris.push(`(${nama.length - MAX_BERKAS_TANPA_INDEKS} berkas lain tidak dicantumkan.)`);
  }
  return { dir, index: baris.join("\n") };
}
