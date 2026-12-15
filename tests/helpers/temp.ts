import { rmSync } from "node:fs";
import { rm } from "node:fs/promises";

// Di Windows berkas yang masih terbuka (misalnya database SQLite) tidak bisa
// dihapus, sehingga pembersihan folder sementara gagal dengan EBUSY dan
// menggagalkan tes yang sebenarnya lulus. Di sana galat kunci berkas saat
// pembersihan diabaikan; di platform lain semua galat tetap dilempar.
const WINDOWS = process.platform === "win32";
const KODE_TERKUNCI = new Set(["EBUSY", "EPERM", "ENOTEMPTY"]);

export function galatKunciWindows(error: unknown, windows = WINDOWS): boolean {
  if (!windows) return false;
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === "string" && KODE_TERKUNCI.has(code);
}

export async function removeTemp(path: string): Promise<void> {
  try {
    await rm(path, { recursive: true, force: true, maxRetries: WINDOWS ? 3 : 0, retryDelay: 100 });
  } catch (error) {
    if (!galatKunciWindows(error)) throw error;
  }
}

export function removeTempSync(path: string): void {
  try {
    rmSync(path, { recursive: true, force: true, maxRetries: WINDOWS ? 3 : 0, retryDelay: 100 });
  } catch (error) {
    if (!galatKunciWindows(error)) throw error;
  }
}
