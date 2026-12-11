import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

/**
 * Pencari perintah agent ACP. Aplikasi desktop yang dibuka dari Finder hanya
 * mewarisi PATH `/usr/bin:/bin:/usr/sbin:/sbin`, jadi `agy` di `~/.local/bin`
 * tak ketemu lewat PATH saja. Setelah PATH, dicoba lokasi pemasangan umum.
 */
export interface FindCommandDeps {
  which?: (cmd: string) => string | null;
  exists?: (path: string) => boolean;
  home?: string;
  /** Platform; bawaan `process.platform`. Di Windows nama dicoba dengan `.exe`/`.cmd`. */
  platform?: NodeJS.Platform;
}

/** Folder pemasangan umum di luar PATH aplikasi desktop. */
function commonDirs(home: string): string[] {
  return [
    join(home, ".local", "bin"),
    join(home, ".bun", "bin"),
    join(home, ".cargo", "bin"),
    "/opt/homebrew/bin",
    "/usr/local/bin",
  ];
}

/** Jalur absolut perintah, atau `null` bila tak ditemukan di PATH maupun lokasi umum. */
export function findCommand(cmd: string, deps?: FindCommandDeps): string | null {
  const which = deps?.which ?? ((c: string) => Bun.which(c));
  const found = which(cmd);
  if (found !== null) return found;
  // Hanya nama polos; jalur dengan pemisah dipakai apa adanya oleh pemanggil.
  if (cmd.includes("/") || cmd.includes("\\")) return null;
  const exists = deps?.exists ?? existsSync;
  const names =
    (deps?.platform ?? process.platform) === "win32" ? [cmd, `${cmd}.exe`, `${cmd}.cmd`] : [cmd];
  for (const dir of commonDirs(deps?.home ?? homedir())) {
    for (const name of names) {
      const candidate = join(dir, name);
      if (exists(candidate)) return candidate;
    }
  }
  return null;
}

/** Ganti elemen pertama argv dengan jalur absolutnya bila ditemukan. */
export function resolveCommand(command: string[], deps?: FindCommandDeps): string[] {
  const [first, ...rest] = command;
  if (first === undefined) return command;
  const path = findCommand(first, deps);
  return path === null ? command : [path, ...rest];
}
