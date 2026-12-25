import { ApiError, type ApiClient } from "./api";
import { formatRelative } from "./format";

/**
 * Riwayat chat samping per sesi, disimpan di memori klien saja. Komposer
 * (`/btw`) dan tab Samping di panel kanan memakai riwayat yang sama.
 */
export type AsideStatus = "menjawab" | "selesai" | "gagal";

export interface AsideEntry {
  id: number;
  question: string;
  /** Jawaban sejauh ini; terisi bertahap selama status "menjawab". */
  answer: string;
  status: AsideStatus;
  /** Waktu pertanyaan dibuat (ISO 8601). */
  createdAt: string;
  error?: string;
}

export interface AsideQuestionParts {
  /** Teks lengkap kutipan tanpa awalan `>`, bila pertanyaan diawali blok kutipan. */
  quote?: string;
  /** Teks pertanyaan di luar kutipan; kosong bila pengguna hanya mengirim kutipan. */
  question: string;
}

const ASIDE_QUOTE_LEAD = /^Tentang kutipan ini:\s*$/i;

/**
 * Pisahkan blok kutipan markdown di awal pertanyaan sampingan (termasuk
 * baris pembuka "Tentang kutipan ini:" dari `asideDraft`) dari teks
 * pertanyaannya.
 */
export function splitAsideQuote(raw: string): AsideQuestionParts {
  const normalized = raw.replace(/\r\n?/g, "\n").trim();
  if (normalized === "") return { question: "" };

  const lines = normalized.split("\n");
  let index = 0;

  if (ASIDE_QUOTE_LEAD.test(lines[0] ?? "")) {
    index = 1;
    while (index < lines.length && (lines[index] ?? "").trim() === "") {
      index += 1;
    }
  }

  if (index >= lines.length || !/^>/.test(lines[index] ?? "")) {
    return { question: normalized };
  }

  const quoteLines: string[] = [];
  while (index < lines.length && /^>/.test(lines[index] ?? "")) {
    quoteLines.push((lines[index] ?? "").replace(/^>[ \t]?/, ""));
    index += 1;
  }

  const quote = quoteLines.join("\n").trim();
  if (quote === "") {
    return { question: normalized };
  }

  const question = lines.slice(index).join("\n").trim();
  return { quote, question };
}

/**
 * Format waktu jawaban samping: "Sekarang" bila kurang dari 45 detik,
 * selebihnya memakai `formatRelative`.
 */
export function formatAsideTime(iso: string, now: Date = new Date()): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  if (now.getTime() - date.getTime() < 45_000) return "Sekarang";
  return formatRelative(iso, now);
}

/** Batas entri per sesi; yang tertua dibuang lebih dulu. */
export const ASIDE_THREAD_MAX = 30;

const EMPTY: readonly AsideEntry[] = [];
const threads = new Map<string, readonly AsideEntry[]>();
const listeners = new Set<() => void>();
let nextId = 1;

function notify(): void {
  for (const listener of listeners) listener();
}

export function asideThread(sessionId: string): readonly AsideEntry[] {
  return threads.get(sessionId) ?? EMPTY;
}

/** True bila ada pertanyaan yang masih dijawab di sesi ini. */
export function asideBusy(sessionId: string): boolean {
  return asideThread(sessionId).some((entry) => entry.status === "menjawab");
}

export function subscribeAside(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function patch(sessionId: string, id: number, change: (entry: AsideEntry) => AsideEntry): void {
  const current = threads.get(sessionId);
  if (current === undefined) return;
  threads.set(
    sessionId,
    current.map((entry) => (entry.id === id ? change(entry) : entry)),
  );
  notify();
}

export function clearAside(sessionId: string): void {
  if (!threads.has(sessionId)) return;
  threads.delete(sessionId);
  notify();
}

/** Ajukan pertanyaan sampingan; jawaban mengalir ke riwayat sesi. */
export async function askAside(
  api: Pick<ApiClient, "streamSideQuestion">,
  sessionId: string,
  question: string,
): Promise<void> {
  const id = nextId++;
  const entry: AsideEntry = {
    id,
    question,
    answer: "",
    status: "menjawab",
    createdAt: new Date().toISOString(),
  };
  threads.set(sessionId, [...asideThread(sessionId), entry].slice(-ASIDE_THREAD_MAX));
  notify();
  try {
    const result = await api.streamSideQuestion(sessionId, question, (text) =>
      patch(sessionId, id, (item) => ({ ...item, answer: item.answer + text })),
    );
    patch(sessionId, id, (item) => ({
      ...item,
      answer: result.answer !== "" ? result.answer : item.answer,
      status: "selesai",
    }));
  } catch (caught) {
    const message =
      caught instanceof ApiError ? caught.message : "gagal menjawab pertanyaan sampingan";
    patch(sessionId, id, (item) => ({ ...item, status: "gagal", error: message }));
  }
}
