/**
 * Pemeriksaan berkas sebelum diunggah agent ke halaman web.
 *
 * Unggahan mengirim isi berkas keluar mesin, jadi hanya berkas biasa di dalam
 * folder kerja yang lolos. Pesan galat hanya menyebut path yang diminta, tak
 * pernah tujuan symlink.
 */

import { realpath, stat } from "node:fs/promises";
import { FileError, resolveInside } from "../files/path";
import { pathApi } from "../platform";
import { isSecretFilePath } from "../security/secret-paths";
import { BrowserError } from "./browser-error";

export const MAX_UPLOAD_BYTES = 100 * 1024 * 1024;
export const MAX_UPLOAD_FILES = 10;
export const MAX_UPLOAD_PATH_CHARS = 1000;

export interface UploadCheckOptions {
  /** Folder data Jejak; isinya tak boleh diunggah. */
  jejakDir: string;
  /** Batas total ukuran; bawaan 100 MB. */
  maxBytes?: number;
  platform?: NodeJS.Platform;
}

/** Realpath semua berkas (tanpa duplikat); satu yang ditolak membatalkan semuanya. */
export async function siapkanUnggahan(
  cwd: string,
  paths: readonly string[],
  options: UploadCheckOptions,
): Promise<string[]> {
  const platform = options.platform ?? process.platform;
  const p = pathApi(platform);
  // Sistem berkas macOS dan Windows bawaan tak membedakan huruf besar-kecil.
  const lipat = (path: string): string =>
    platform === "darwin" || platform === "win32" ? path.toLowerCase() : path;
  const rahasia = (path: string): boolean => isSecretFilePath(lipat(path), platform);
  const keluar = (rel: string): boolean =>
    rel === ".." || rel.startsWith(`..${p.sep}`) || p.isAbsolute(rel);

  const realCwd = await realpath(cwd).catch(() => {
    throw new BrowserError("Folder kerja sesi tidak ditemukan.", "tidak-ditemukan");
  });
  const jejak = lipat(await realpath(options.jejakDir).catch(() => p.resolve(options.jejakDir)));
  // Worktree sesi disimpan di folder data, tetapi isinya kode proyek. Berkas
  // sudah pasti di dalam cwd, jadi data Jejak lain tetap tak terjangkau.
  const diWorktree = lipat(realCwd).startsWith(jejak + p.sep + "worktrees" + p.sep);

  const hasil = new Map<string, number>();
  for (const diminta of paths) {
    const diLuar = () =>
      new BrowserError(`Berkas di luar folder kerja: ${diminta}`, "tidak-valid");
    const tiada = () => new BrowserError(`Berkas tidak ditemukan: ${diminta}`, "tidak-ditemukan");

    let relatif = diminta;
    if (p.isAbsolute(diminta)) {
      // cwd bisa berupa symlink (mis. /tmp di macOS); coba kedua bentuknya.
      relatif = p.relative(cwd, diminta);
      if (keluar(relatif)) relatif = p.relative(realCwd, diminta);
      if (keluar(relatif)) throw diLuar();
    }
    let target: string;
    try {
      ({ target } = await resolveInside(cwd, relatif, platform));
    } catch (error) {
      if (error instanceof FileError && error.code === "tidak-valid") throw diLuar();
      throw tiada();
    }
    const info = await stat(target).catch(() => {
      throw tiada();
    });
    if (!info.isFile()) {
      throw new BrowserError(`Bukan berkas biasa: ${diminta}`, "tidak-valid");
    }
    if (rahasia(diminta) || rahasia(target)) {
      throw new BrowserError(`Berkas rahasia tidak boleh diunggah: ${diminta}`, "tidak-valid");
    }
    if (!diWorktree && lipat(target).startsWith(jejak + p.sep)) {
      throw new BrowserError(`Berkas data Jejak tidak boleh diunggah: ${diminta}`, "tidak-valid");
    }
    hasil.set(target, info.size);
  }

  const total = [...hasil.values()].reduce((jumlah, ukuran) => jumlah + ukuran, 0);
  if (total > (options.maxBytes ?? MAX_UPLOAD_BYTES)) {
    throw new BrowserError("Total ukuran berkas melebihi 100 MB.", "batas");
  }
  return [...hasil.keys()];
}
