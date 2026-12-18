/**
 * Referensi berkas untuk kolom pesan ("Tambah ke konteks").
 *
 * Yang ditambahkan hanya jalur `@jalur/relatif`; isi berkas dibaca agent dari
 * jalur itu. Jalur berasal dari API berkas yang sudah memeriksa cwd sesi.
 */

/** Rentang baris (1-based, inklusif) untuk menyematkan sebagian berkas. */
export interface LineRange {
  start: number;
  end: number;
}

/** Rentang dari dua ujung seleksi, urutan bebas; `undefined` bila tak sah. */
export function normalizeLineRange(a: number, b: number): LineRange | undefined {
  if (!Number.isInteger(a) || !Number.isInteger(b) || a < 1 || b < 1) return undefined;
  return a <= b ? { start: a, end: b } : { start: b, end: a };
}

/** "baris 4" atau "baris 4–19". */
export function lineRangeLabel(range: LineRange): string {
  return range.start === range.end ? `baris ${range.start}` : `baris ${range.start}–${range.end}`;
}

/**
 * Jalur berkas -> token mention. Repo workspace non-utama jadi awalan jalur.
 * Dengan `lines`, ditambah akhiran `#L4-19` (gaya Claude Code) supaya agent
 * membaca baris itu saja.
 */
export function fileMention(path: string, repo?: string, lines?: LineRange): string {
  const clean = path.replace(/^\/+/, "");
  const base = repo !== undefined && repo !== "" ? `${repo}/${clean}` : clean;
  const suffix =
    lines === undefined ? "" : lines.start === lines.end ? `#L${lines.start}` : `#L${lines.start}-${lines.end}`;
  const full = `${base}${suffix}`;
  return /\s/.test(full) ? `@"${full}"` : `@${full}`;
}

/**
 * Jalur folder -> token mention dengan satu `/` penutup.
 *
 * Berbeda dari `fileMention`, garis miring depan jalur absolut dipertahankan.
 */
export function folderMention(path: string): string {
  const trimmed = path.replace(/\/+$/, "");
  const full = `${trimmed}/`;
  return /\s/.test(full) ? `@"${full}"` : `@${full}`;
}

/**
 * Menambahkan mention ke teks kolom pesan tanpa menggandakan.
 *
 * Mention yang sudah ada sebagai token utuh dibiarkan; selain itu ditaruh di
 * akhir, dipisah spasi (atau baris baru bila baris terakhir bukan mention).
 */
export function mergeMention(current: string, mention: string): string {
  const tokens = current.split(/\s+/);
  if (tokens.includes(mention) || current.includes(`${mention}\n`)) return current;
  if (current.trim() === "") return `${mention} `;
  const trimmed = current.replace(/\s+$/, "");
  const lastLine = trimmed.slice(trimmed.lastIndexOf("\n") + 1);
  const onlyMentions = lastLine.split(/\s+/).every((token) => token.startsWith("@"));
  return `${trimmed}${onlyMentions ? " " : "\n"}${mention} `;
}
