/**
 * Petakan seleksi di pratinjau Markdown (teks hasil render) kembali ke baris
 * sumber. Kedua sisi diringkas menjadi huruf dan angka saja, jadi markup
 * (`**`, backtick, `#`, penanda daftar) dan pindah baris tidak mengganggu.
 * Teks yang berulang dibedakan lewat urutan kemunculannya sebelum seleksi.
 */
import { normalizeLineRange, type LineRange } from "./file-mention";

/** Panjang potongan pencocok di awal dan akhir seleksi (huruf/angka). */
const FRAGMENT_LENGTH = 24;

const IMAGE = /!\[([^\]]*)\]\([^)]*\)/g;
const LINK = /\[([^\]]*)\]\([^)]*\)/g;
const HTML_TAG = /<\/?[A-Za-z][^>]*>/g;
const NON_WORD = /[^\p{L}\p{N}]+/gu;

/** Ringkas teks render: huruf kecil, hanya huruf dan angka. */
export function squashText(text: string): string {
  return text.toLowerCase().replace(NON_WORD, "");
}

/** Ringkas satu baris sumber Markdown: tautan dan gambar jadi teksnya, tag HTML dibuang. */
function squashSourceLine(line: string): string {
  return squashText(line.replace(IMAGE, "$1").replace(LINK, "$1").replace(HTML_TAG, ""));
}

interface SourceStream {
  text: string;
  /** Offset awal tiap baris (indeks 0 = baris 1) di `text`. */
  starts: number[];
}

function sourceStream(source: string): SourceStream {
  const starts: number[] = [];
  let text = "";
  for (const line of source.split("\n")) {
    starts.push(text.length);
    text += squashSourceLine(line);
  }
  return { text, starts };
}

/** Baris (1-based) yang memuat offset `at`. */
function lineAt(stream: SourceStream, at: number): number {
  let low = 0;
  let high = stream.starts.length - 1;
  while (low < high) {
    const mid = (low + high + 1) >> 1;
    if (stream.starts[mid]! <= at) low = mid;
    else high = mid - 1;
  }
  return low + 1;
}

/** Posisi semua kemunculan (boleh tumpang tindih) `needle` di `hay`. */
function occurrences(hay: string, needle: string): number[] {
  const found: number[] = [];
  let at = hay.indexOf(needle);
  while (at >= 0) {
    found.push(at);
    at = hay.indexOf(needle, at + 1);
  }
  return found;
}

/**
 * Cari potongan di sumber, memakai urutan kemunculan yang sama dengan di teks
 * render. Bila render punya kemunculan lebih banyak, ambil yang terakhir.
 */
function locate(stream: SourceStream, rendered: string, fragment: string, renderedAt: number): number | undefined {
  const index = occurrences(rendered, fragment).filter((position) => position < renderedAt).length;
  const inSource = occurrences(stream.text, fragment);
  if (inSource.length === 0) return undefined;
  return inSource[Math.min(index, inSource.length - 1)];
}

/**
 * Rentang baris sumber untuk seleksi pratinjau. `before` adalah teks render
 * dari awal pratinjau sampai awal seleksi; `selected` teks yang diseleksi.
 * `undefined` bila seleksi tidak memuat huruf/angka atau tidak ditemukan.
 */
export function renderedSelectionLines(source: string, before: string, selected: string): LineRange | undefined {
  const head = squashText(before);
  const picked = squashText(selected);
  if (picked === "") return undefined;
  const rendered = head + picked;
  const stream = sourceStream(source);
  const length = Math.min(FRAGMENT_LENGTH, picked.length);

  const startFragment = picked.slice(0, length);
  const startAt = locate(stream, rendered, startFragment, head.length);
  if (startAt === undefined) return undefined;
  const start = lineAt(stream, startAt);

  const endFragment = picked.slice(-length);
  const endAt = locate(stream, rendered, endFragment, rendered.length - length);
  const end = endAt === undefined ? start : lineAt(stream, endAt + length - 1);
  return normalizeLineRange(start, Math.max(start, end));
}
