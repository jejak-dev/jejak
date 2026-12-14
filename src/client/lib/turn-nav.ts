import { splitAttachments } from "./attachments";
import type { TimelineItem } from "./timeline";

/** Satu pesan pengguna di rel navigasi timeline. */
export interface TurnEntry {
  /** Urutan pesan (0-based), sama dengan atribut `data-turn` di timeline. */
  turn: number;
  /** Pesan pengguna, satu baris. */
  prompt: string;
  /** Awal jawaban agent untuk pesan itu, satu baris; kosong bila belum ada. */
  reply: string;
  /** Waktu pesan (ms epoch) bila diketahui. */
  at?: number;
}

const MAX_PROMPT = 160;
const MAX_REPLY = 220;

function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

/** Ratakan Markdown sederhana jadi teks satu baris untuk pratinjau. */
export function plainPreview(markdown: string): string {
  return markdown
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/^\s{0,3}(#{1,6}|>|[-*+]|\d+\.)\s+/gm, "")
    .replace(/(\*\*|__|\*|_|`|~~)/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Pesan pengguna yang bisa dilompati, dengan awal jawaban agent sesudahnya.
 * Pesan lanjutan otomatis mode Goal tidak dihitung. `startedAt` dipakai untuk
 * pesan pertama, yang berasal dari prompt sesi dan tak membawa waktu.
 */
export function turnEntries(items: readonly TimelineItem[], startedAt?: number): TurnEntry[] {
  const entries: TurnEntry[] = [];
  let current: TurnEntry | undefined;
  for (const item of items) {
    if (item.kind === "user") {
      if (item.auto === "goal") continue;
      const parsed = splitAttachments(item.text);
      const body = plainPreview(parsed.body);
      const prompt =
        body !== "" ? body : parsed.files.length > 0 ? `(${parsed.files.length} lampiran)` : "(pesan kosong)";
      const fallback = entries.length === 0 && Number.isFinite(startedAt) ? startedAt : undefined;
      const at = item.at ?? fallback;
      current = {
        turn: entries.length,
        prompt: clip(prompt, MAX_PROMPT),
        reply: "",
        ...(at === undefined ? {} : { at }),
      };
      entries.push(current);
      continue;
    }
    if (current !== undefined && current.reply === "" && item.kind === "text" && item.depth === 0) {
      current.reply = clip(plainPreview(item.text), MAX_REPLY);
    }
  }
  return entries;
}

/**
 * Pesan yang sedang dibaca: pesan terakhir yang bagian atasnya sudah melewati
 * garis baca (`lineY`). Sebelum pesan pertama tetap dianggap pesan pertama.
 */
export function activeTurn(tops: readonly number[], lineY: number): number {
  let active = 0;
  tops.forEach((top, index) => {
    if (top <= lineY) active = index;
  });
  return active;
}

const DATE_FORMAT = new Intl.DateTimeFormat("id-ID", { dateStyle: "long", timeStyle: "short" });

/** Waktu pesan untuk kartu, mis. "7 Desember 2026 pukul 14.25". */
export function formatTurnTime(at: number): string {
  return DATE_FORMAT.format(new Date(at));
}
