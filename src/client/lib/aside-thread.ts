import { ApiError, type ApiClient } from "./api";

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
  error?: string;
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
  const entry: AsideEntry = { id, question, answer: "", status: "menjawab" };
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
