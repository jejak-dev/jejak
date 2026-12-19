// Pembantu tes lintas platform. Tes yang benar-benar khusus Unix dilewati
// dengan `test.skipIf(WINDOWS)`; sisanya sebisa mungkin tetap berjalan.
export const WINDOWS = process.platform === "win32";

/**
 * Izin yang diharapkan dari `stat().mode & 0o777`. Windows tidak punya izin
 * gaya Unix: berkas dan folder yang bisa ditulis selalu terbaca 0o666.
 */
export function izin(mode: number): number {
  return WINDOWS ? 0o666 : mode;
}

/** Tombol Enter di terminal: CR untuk cmd.exe, LF untuk shell POSIX. */
export const ENTER = WINDOWS ? "\r" : "\n";

/** Opsi shell nyata untuk `TerminalManager`: cmd.exe di Windows, /bin/sh di POSIX. */
export function opsiShell(home: string): { shell?: string; env: Record<string, string | undefined> } {
  const env: Record<string, string | undefined> = { PATH: process.env.PATH, HOME: home };
  if (!WINDOWS) return { shell: "/bin/sh", env };
  for (const key of ["COMSPEC", "SystemRoot", "TEMP", "TMP", "OS", "PATHEXT"]) env[key] = process.env[key];
  return { env };
}
