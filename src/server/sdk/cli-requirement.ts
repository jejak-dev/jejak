import { readFile } from "node:fs/promises";
import { resolveActiveSdkEntry } from "./sdk-store";

/**
 * Syarat versi CLI `claude` untuk SDK Agent terpasang.
 *
 * SDK baru menolak CLI lama dengan galat mentah berbahasa Inggris. Modul ini
 * membaca syarat minimum dari berkas `sdk.mjs` versi aktif lalu menyusun
 * penjelasan Bahasa Indonesia.
 */

/** Pola semver pertama pada teks; `--version` berbentuk "2.1.294 (Claude Code)". */
const SEMVER = /(\d+)\.(\d+)\.(\d+)/;

/** Syarat minimum yang dicatat SDK di dalam `sdk.mjs`. */
const MINIMUM_SOURCE = /needs Claude Code (\d+\.\d+\.\d+) or newer/g;

/** Potongan galat SDK yang menandakan CLI terlalu lama. */
const TOO_OLD_MARK = "too old to read MCP servers over stdin";

/** Versi minimum yang disebut galat SDK. */
const REQUIRED = /to (\d+\.\d+\.\d+) or newer/;

/** Versi CLI yang disebut galat SDK dalam tanda kurung. */
const USED_VERSION = /\(version ([^)]+)\)/;

function semverParts(value: string): [number, number, number] | null {
  const match = SEMVER.exec(value);
  if (match === null) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

/** Bandingkan dua semver; > 0 bila kiri lebih baru. */
function compareParts(
  left: readonly [number, number, number],
  right: readonly [number, number, number],
): number {
  for (let index = 0; index < 3; index += 1) {
    const a = left[index] ?? 0;
    const b = right[index] ?? 0;
    if (a > b) return 1;
    if (a < b) return -1;
  }
  return 0;
}

/**
 * True bila versi CLI lebih lama dari minimum.
 *
 * Pola semver pertama diambil dari masing-masing teks. Teks yang tak
 * mengandung angka versi dianggap tak terbaca dan hasilnya `false`.
 */
export function isOlderCli(version: string, minimum: string): boolean {
  const used = semverParts(version);
  const required = semverParts(minimum);
  if (used === null || required === null) return false;
  return compareParts(used, required) < 0;
}

/** Versi minimum tertinggi yang dicatat `source`; `null` bila tak ada. */
export function extractMinimumCli(source: string): string | null {
  let bestParts: [number, number, number] | null = null;
  let bestText: string | null = null;
  for (const match of source.matchAll(MINIMUM_SOURCE)) {
    const text = match[1];
    if (text === undefined) continue;
    const parts = semverParts(text);
    if (parts === null) continue;
    if (bestParts === null || compareParts(parts, bestParts) > 0) {
      bestParts = parts;
      bestText = text;
    }
  }
  return bestText;
}

/** Hasil per jalur berkas; menghindari membaca `sdk.mjs` berulang kali. */
const minimumCache = new Map<string, string | null>();

/**
 * Versi CLI minimum yang dibutuhkan SDK aktif; `null` bila tak terbaca.
 *
 * Entri `sdk.mjs` ditentukan dari versi aktif di penyimpanan SDK. Berkas
 * yang gagal dibaca tidak di-cache supaya percobaan berikutnya tetap jalan.
 * Tidak pernah melempar.
 */
export async function readSdkMinimumCli(root: string): Promise<string | null> {
  try {
    const entry = await resolveActiveSdkEntry(root);
    if (entry === null) return null;
    const cached = minimumCache.get(entry);
    if (cached !== undefined) return cached;
    let source: string;
    try {
      source = await readFile(entry, "utf8");
    } catch {
      return null;
    }
    const minimum = extractMinimumCli(source);
    minimumCache.set(entry, minimum);
    return minimum;
  } catch {
    return null;
  }
}

/**
 * Penjelasan Bahasa Indonesia untuk galat "CLI terlalu lama".
 *
 * `null` bila pesan bukan galat ini, sehingga pemanggil bisa memakai pesan
 * aslinya.
 */
export function explainCliTooOld(
  message: string,
  used?: { path: string; version: string } | null,
): string | null {
  if (!message.includes(TOO_OLD_MARK)) return null;

  const rawVersion = used?.version ?? USED_VERSION.exec(message)?.[1]?.trim() ?? null;
  // `--version` berbentuk "2.1.294 (Claude Code)"; cukup angkanya supaya nama tak terulang.
  const usedVersion = rawVersion === null ? null : (SEMVER.exec(rawVersion)?.[0] ?? rawVersion);
  const usedPath = used?.path ?? null;
  const minimum = REQUIRED.exec(message)?.[1] ?? null;

  let subject = "Claude Code";
  if (usedVersion !== null && usedVersion !== "") {
    subject = `${subject} ${usedVersion}`;
  }
  if (usedPath !== null && usedPath !== "") {
    subject = `${subject} di ${usedPath}`;
  }

  const requirement =
    minimum === null ? "" : `; butuh ${minimum} atau lebih baru`;
  const fixes =
    " Perbaikan: jalankan `claude update`, atau pasang CLI bawaan SDK di Pengaturan bagian SDK, " +
    "atau kembalikan SDK ke versi sebelumnya.";
  return `${subject} terlalu lama untuk SDK terpasang${requirement}.${fixes}`;
}
