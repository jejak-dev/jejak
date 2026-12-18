import type {
  ImportResult,
  ImportSkipReason,
  MemoryItem,
  MemoryLayer,
  MemoryOrigin,
  MemoryRevises,
  MemoryStatus,
} from "./api";
import { folderName } from "./format";

/**
 * Batas yang sama dengan server (`src/server/memory/memory-files.ts`).
 * Disalin agar bundel klien tidak menarik modul server (node:crypto, node:fs).
 */
export const MEMORY_TITLE_MAX = 120;
export const MEMORY_BODY_MAX = 2000;

/** Awalan judul ringkasan sesi; sama dengan bawaan server. */
export const SESSION_SUMMARY_PREFIX = "Ringkasan sesi: ";
/** Jumlah ringkasan sesi yang memunculkan saran penggabungan. */
export const SESSION_SUMMARY_HINT_COUNT = 10;

export type MemoryLayerFilter = MemoryLayer | "semua";

export function layerLabel(layer: MemoryLayer): string {
  return layer === "profile" ? "Profil" : "Proyek";
}

export function statusLabel(status: MemoryStatus): string {
  switch (status) {
    case "proposed":
      return "Usulan";
    case "active":
      return "Aktif";
    case "rejected":
      return "Ditolak";
    default:
      return "Diarsipkan";
  }
}

export function confidenceLabel(confidence: MemoryItem["confidence"]): string {
  switch (confidence) {
    case "confirmed":
      return "Dikonfirmasi";
    case "from_code":
      return "Dari kode";
    default:
      return "Kesimpulan agent";
  }
}

function formatDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("id-ID", {
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(date);
}

/** Tanggal singkat id-ID untuk baris meta; ISO tidak valid menjadi string kosong. */
export function memoryDateLabel(iso: string): string {
  return formatDate(iso);
}

export function originLabel(origin: MemoryOrigin): string {
  if (origin.kind === "manual") {
    const date = formatDate(origin.at);
    return date === "" ? "Ditulis manual" : `Ditulis manual · ${date}`;
  }
  if (origin.kind === "file" && origin.file !== undefined) {
    return `Dari berkas ${origin.file}`;
  }
  if (origin.kind === "interview") {
    const date = formatDate(origin.at);
    const by = origin.by === undefined ? "" : ` oleh ${origin.by}`;
    return date === "" ? `Dikonfirmasi${by}` : `Dikonfirmasi${by} · ${date}`;
  }
  return "Dari sesi";
}

/** Nama folder terakhir; `null` berarti berlaku di semua proyek. */
export function projectLabel(projectKey: string | null): string {
  if (projectKey === null || projectKey === "") return "Semua proyek";
  return folderName(projectKey);
}

export function canAccept(status: MemoryStatus): boolean {
  return status === "proposed";
}

export function canReject(status: MemoryStatus): boolean {
  return status === "proposed";
}

export function canArchive(status: MemoryStatus): boolean {
  return status === "active";
}

export function canEdit(status: MemoryStatus): boolean {
  return status === "proposed" || status === "active";
}

/** Teks tanda basi dari `staleReason` server; null berarti tidak ada tanda. */
export function staleLabel(reason: string | null): string | undefined {
  if (reason === null || reason.trim() === "") return undefined;
  return `Mungkin basi: ${reason}`;
}

/** Bagian item memory yang menentukan apakah ia usulan revisi. */
interface Revisionish {
  replaces?: string | null;
  revises?: MemoryRevises | null;
}

/** True bila memory ini mengusulkan revisi memory lain. */
export function isRevision(item: Revisionish): boolean {
  if (typeof item.replaces === "string" && item.replaces !== "") return true;
  return item.revises !== undefined && item.revises !== null;
}

/** Label tombol terima; usulan revisi memakai "Terapkan revisi". */
export function acceptLabel(item: Revisionish): string {
  return isRevision(item) ? "Terapkan revisi" : "Terima";
}

/** Label aksesibel tombol terima sesuai jenisnya. */
export function acceptAriaLabel(item: { title: string } & Revisionish): string {
  return isRevision(item)
    ? `Terapkan revisi ${item.title}`
    : `Terima usulan ${item.title}`;
}

/** True bila judul usulan berbeda dari judul memory yang direvisi. */
export function revisionTitleChanged(
  item: { title: string },
  target: MemoryRevises | null,
): boolean {
  if (target === null) return false;
  return target.title !== item.title;
}

/** True bila isi usulan berbeda dari isi memory yang direvisi. */
export function revisionBodyChanged(
  item: { body: string },
  target: MemoryRevises | null,
): boolean {
  if (target === null) return false;
  return target.body !== item.body;
}

export interface MemoryDraft {
  layer: MemoryLayer;
  projectKey: string;
  title: string;
  body: string;
}

/** Jumlah ringkasan sesi per proyek; hanya yang masih usulan atau aktif. */
export function sessionSummaryCounts(
  items: readonly MemoryItem[],
): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const item of items) {
    if (item.status !== "proposed" && item.status !== "active") continue;
    if (!item.title.startsWith(SESSION_SUMMARY_PREFIX)) continue;
    const key = item.projectKey ?? "";
    counts[key] = (counts[key] ?? 0) + 1;
  }
  return counts;
}

/** Penggabungan perlu minimal dua ringkasan sesi. */
export function canConsolidate(count: number): boolean {
  return count >= 2;
}

/** Kunci penyimpanan usulan gabung yang diabaikan: `{ [projectKey]: jumlah saat diabaikan }`. */
export const CONSOLIDATE_DISMISSED_KEY = "jejak.memory.gabungDiabaikan";

export type ConsolidateDismissed = Record<string, number>;

/** Baca daftar usulan gabung yang diabaikan; isi rusak dianggap kosong. */
export function readConsolidateDismissed(storage: Pick<Storage, "getItem"> | undefined): ConsolidateDismissed {
  try {
    const raw = storage?.getItem(CONSOLIDATE_DISMISSED_KEY);
    if (typeof raw !== "string" || raw === "") return {};
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return {};
    const out: ConsolidateDismissed = {};
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof value === "number" && Number.isFinite(value)) out[key] = value;
    }
    return out;
  } catch {
    return {};
  }
}

/** Catat bahwa usulan gabung proyek diabaikan pada jumlah ringkasan `count`. */
export function dismissConsolidate(
  storage: Pick<Storage, "getItem" | "setItem"> | undefined,
  projectKey: string,
  count: number,
): ConsolidateDismissed {
  const next = { ...readConsolidateDismissed(storage), [projectKey]: count };
  try {
    storage?.setItem(CONSOLIDATE_DISMISSED_KEY, JSON.stringify(next));
  } catch {
    // Penyimpanan tidak tersedia: abaikan hanya berlaku sampai halaman dimuat ulang.
  }
  return next;
}

/**
 * Usulan gabung disembunyikan sampai ringkasan sesi proyek itu bertambah
 * melewati jumlah saat diabaikan.
 */
export function isConsolidateDismissed(
  dismissed: ConsolidateDismissed,
  projectKey: string,
  count: number,
): boolean {
  const at = dismissed[projectKey];
  return at !== undefined && count <= at;
}

/** Saran halus saat ringkasan sesi menumpuk; `undefined` bila belum perlu. */
export function consolidateHint(count: number): string | undefined {
  if (count < SESSION_SUMMARY_HINT_COUNT) return undefined;
  return `Ada ${count} ringkasan sesi; gabungkan agar daftar tetap ringkas.`;
}

export function validateDraft(draft: MemoryDraft): string | undefined {
  const title = draft.title.trim();
  if (title === "" || title.length > MEMORY_TITLE_MAX) {
    return `Judul harus 1-${MEMORY_TITLE_MAX} karakter.`;
  }
  const body = draft.body.trim();
  if (body === "" || body.length > MEMORY_BODY_MAX) {
    return `Isi harus 1-${MEMORY_BODY_MAX} karakter.`;
  }
  if (draft.layer === "project" && draft.projectKey.trim() === "") {
    return "Pilih folder proyek untuk memory lapis proyek.";
  }
  return undefined;
}

export function filterByLayer(
  items: readonly MemoryItem[],
  layer: MemoryLayerFilter,
): MemoryItem[] {
  if (layer === "semua") return [...items];
  return items.filter((item) => item.layer === layer);
}

const SKIP_REASONS: ImportSkipReason[] = [
  "sudah-ada",
  "rahasia",
  "terlalu-panjang",
  "kosong",
  "batas",
];

/** Label alasan bagian dokumen dilewati saat impor. */
export function skippedReasonLabel(reason: ImportSkipReason): string {
  switch (reason) {
    case "sudah-ada":
      return "Sudah ada";
    case "rahasia":
      return "Memuat rahasia";
    case "terlalu-panjang":
      return "Terlalu panjang";
    case "kosong":
      return "Kosong";
    default:
      return "Batas usulan tercapai";
  }
}

export interface SkippedGroup {
  reason: ImportSkipReason;
  label: string;
  count: number;
}

/** Hitungan bagian yang dilewati per alasan, urut tetap tanpa alasan kosong. */
export function groupSkipped(
  skipped: readonly ImportResult["skipped"][number][],
): SkippedGroup[] {
  return SKIP_REASONS.map((reason) => ({
    reason,
    label: skippedReasonLabel(reason),
    count: skipped.filter((entry) => entry.reason === reason).length,
  })).filter((group) => group.count > 0);
}

function foundFileNames(files: readonly ImportResult["files"][number][]): string[] {
  return files.filter((entry) => entry.found).map((entry) => entry.file);
}

/** Ringkasan satu kalimat hasil impor dokumen proyek. */
export function importSummary(result: ImportResult): string {
  const names = foundFileNames(result.files);
  if (names.length === 0) {
    return "AGENTS.md dan CLAUDE.md tidak ditemukan di folder ini.";
  }
  const source = names.join(" dan ");
  if (result.created.length > 0) {
    return `${result.created.length} usulan baru dari ${source}.`;
  }
  const skipped = result.skipped.length;
  if (skipped === 0) {
    return `Tidak ada bagian baru di ${source}.`;
  }
  const allExisting = result.skipped.every((entry) => entry.reason === "sudah-ada");
  if (allExisting) {
    return `Tidak ada usulan baru (${skipped} sudah ada).`;
  }
  return `Tidak ada usulan baru (${skipped} dilewati).`;
}
