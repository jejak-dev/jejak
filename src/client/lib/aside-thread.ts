import { ApiError, type ApiClient, type SideExchange } from "./api";
import { formatRelative } from "./format";

/**
 * Riwayat chat samping per sesi, disimpan di memori klien saja. Komposer
 * (`/btw`) dan tab Samping di panel kanan memakai riwayat yang sama.
 */
export type AsideStatus = "menjawab" | "selesai" | "dihentikan" | "gagal";

/** Keadaan "Kirim ke chat utama" per entri; tanpa nilai = belum pernah dikirim. */
export type AsideSendState = "mengirim" | "terkirim" | "antre" | "gagal";

export interface AsideEntry {
  id: number;
  question: string;
  /** Jawaban sejauh ini; terisi bertahap selama status "menjawab". */
  answer: string;
  status: AsideStatus;
  /** Waktu pertanyaan dibuat (ISO 8601). */
  createdAt: string;
  error?: string;
  /** Lama menjawab, diisi saat entri berakhir. */
  durationMs?: number;
  /** Jawaban mungkin terpotong karena model mencoba memakai alat. */
  incomplete?: boolean;
  send?: AsideSendState;
  sendError?: string;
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
const running = new Map<number, AbortController>();
let nextId = 1;

/** Batas riwayat yang ikut dikirim bersama pertanyaan lanjutan. */
export const ASIDE_HISTORY_MAX = 6;
export const ASIDE_HISTORY_MAX_CHARS = 8000;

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

/** True bila entri sudah punya jawaban utuh yang layak dipakai ulang. */
export function asideUsable(entry: AsideEntry): boolean {
  return (
    (entry.status === "selesai" || entry.status === "dihentikan") &&
    entry.answer.trim() !== "" &&
    entry.incomplete !== true
  );
}

/**
 * Tanya-jawab sebelumnya untuk pertanyaan lanjutan. Entri yang sudah dikirim
 * ke chat utama dilewati karena sudah ada di percakapan sesi.
 */
export function asideHistory(sessionId: string): SideExchange[] {
  const candidates = asideThread(sessionId)
    .filter((entry) => asideUsable(entry) && entry.send !== "terkirim" && entry.send !== "antre")
    .slice(-ASIDE_HISTORY_MAX);
  const history: SideExchange[] = [];
  let total = 0;
  for (let index = candidates.length - 1; index >= 0; index -= 1) {
    const { question, answer } = candidates[index]!;
    total += question.length + answer.length;
    if (total > ASIDE_HISTORY_MAX_CHARS) break;
    history.unshift({ question, answer });
  }
  return history;
}

export function clearAside(sessionId: string): void {
  if (!threads.has(sessionId)) return;
  for (const entry of asideThread(sessionId)) {
    running.get(entry.id)?.abort();
    running.delete(entry.id);
  }
  threads.delete(sessionId);
  notify();
}

function elapsedSince(entry: AsideEntry): number {
  return Math.max(0, Date.now() - Date.parse(entry.createdAt));
}

/** Ubah entri hanya selama masih dijawab; kabar yang terlambat diabaikan. */
function patchRunning(
  sessionId: string,
  id: number,
  change: (entry: AsideEntry) => AsideEntry,
): void {
  patch(sessionId, id, (entry) => (entry.status === "menjawab" ? change(entry) : entry));
}

/** Hentikan jawaban yang sedang berjalan; teks sebagian dipertahankan. */
export function stopAside(sessionId: string): void {
  for (const entry of asideThread(sessionId)) {
    if (entry.status !== "menjawab") continue;
    patch(sessionId, entry.id, (item) => ({
      ...item,
      status: "dihentikan",
      durationMs: elapsedSince(item),
    }));
    running.get(entry.id)?.abort();
    running.delete(entry.id);
  }
}

/** Ajukan pertanyaan sampingan; jawaban mengalir ke riwayat sesi. */
export async function askAside(
  api: Pick<ApiClient, "streamSideQuestion">,
  sessionId: string,
  question: string,
): Promise<void> {
  const id = nextId++;
  const history = asideHistory(sessionId);
  const controller = new AbortController();
  running.set(id, controller);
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
    const result = await api.streamSideQuestion(
      sessionId,
      question,
      (text) => patchRunning(sessionId, id, (item) => ({ ...item, answer: item.answer + text })),
      controller.signal,
      history,
    );
    patchRunning(sessionId, id, (item) => ({
      ...item,
      answer: result.answer !== "" ? result.answer : item.answer,
      status: "selesai",
      durationMs: elapsedSince(item),
      ...(result.incomplete === true ? { incomplete: true } : {}),
    }));
  } catch (caught) {
    const message =
      caught instanceof ApiError ? caught.message : "gagal menjawab pertanyaan sampingan";
    patchRunning(sessionId, id, (item) => ({
      ...item,
      status: "gagal",
      error: message,
      durationMs: elapsedSince(item),
    }));
  } finally {
    running.delete(id);
  }
}

function quoteLines(text: string): string {
  return text
    .split("\n")
    .map((line) => (line.trim() === "" ? ">" : `> ${line}`))
    .join("\n");
}

/** Isi pesan "Kirim ke chat utama": pertanyaan (beserta cuplikan) lalu jawaban. */
export function asideMainMessage(entry: Pick<AsideEntry, "question" | "answer">): string {
  const parts = splitAsideQuote(entry.question);
  const asked = [parts.quote === undefined ? "" : quoteLines(parts.quote), parts.question]
    .filter((part) => part !== "")
    .join("\n\n");
  return `Keputusan dari chat samping, jadikan acuan:\n\n${quoteLines(asked)}\n\n${entry.answer.trim()}`;
}

/** Kirim satu entri ke chat utama; server mengantre bila agent sedang bekerja. */
export async function sendAsideToMain(
  api: Pick<ApiClient, "sendMessage">,
  sessionId: string,
  id: number,
  onSent?: () => void,
): Promise<void> {
  const entry = asideThread(sessionId).find((item) => item.id === id);
  if (entry === undefined || !asideUsable(entry)) return;
  if (entry.send !== undefined && entry.send !== "gagal") return;
  patch(sessionId, id, (item) => ({ ...item, send: "mengirim", sendError: undefined }));
  try {
    const { queued } = await api.sendMessage(sessionId, asideMainMessage(entry));
    patch(sessionId, id, (item) => ({ ...item, send: queued ? "antre" : "terkirim" }));
    onSent?.();
  } catch (caught) {
    const message = caught instanceof ApiError ? caught.message : "gagal mengirim ke chat utama";
    patch(sessionId, id, (item) => ({ ...item, send: "gagal", sendError: message }));
  }
}
