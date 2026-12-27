/**
 * Draf kolom ketik per kunci: id sesi (balasan), `samping:<id>` (chat samping),
 * atau `baru` (prompt sesi baru). Disimpan di localStorage `jejak.drafts`.
 * Isi draf hanya hidup di peramban: tak dicatat ke log dan tak dikirim ke server.
 */

export const DRAFTS_KEY = "jejak.drafts";
export const MAX_DRAFTS = 50;
export const MAX_DRAFT_CHARS = 20_000;

/** Kunci draf kotak prompt sesi baru di beranda. */
export const NEW_DRAFT_KEY = "baru";
export const asideDraftKey = (sessionId: string): string => `samping:${sessionId}`;

interface StoredDraft {
  text: string;
  at: number;
}

/**
 * Draf yang tak bisa masuk storage (terlalu panjang atau storage melempar);
 * string kosong menandai draf yang sudah dihapus tetapi masih tersisa di storage.
 */
const memory = new Map<string, string>();

/** `sent` berisi teks yang terkirim; `undefined` berarti draf dibuang. */
type SettleListener = (key: string, sent: string | undefined) => void;
const settleListeners = new Set<SettleListener>();
const presenceListeners = new Set<() => void>();

function readStore(): Record<string, StoredDraft> {
  try {
    const raw = window.localStorage.getItem(DRAFTS_KEY);
    const parsed: unknown = raw === null ? {} : JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return {};
    const store: Record<string, StoredDraft> = {};
    for (const [key, value] of Object.entries(parsed)) {
      const entry = value as Partial<StoredDraft> | null;
      if (typeof entry?.text !== "string" || entry.text === "") continue;
      store[key] = { text: entry.text, at: typeof entry.at === "number" ? entry.at : 0 };
    }
    return store;
  } catch {
    return {};
  }
}

function writeStore(store: Record<string, StoredDraft>): boolean {
  try {
    window.localStorage.setItem(DRAFTS_KEY, JSON.stringify(store));
    return true;
  } catch {
    return false;
  }
}

export function readDraft(key: string): string {
  return memory.get(key) ?? readStore()[key]?.text ?? "";
}

/** Kunci yang sedang punya draf. */
export function draftKeys(): Set<string> {
  const keys = new Set(Object.keys(readStore()));
  for (const [key, text] of memory) {
    if (text === "") keys.delete(key);
    else keys.add(key);
  }
  return keys;
}

/** Simpan sekarang; teks kosong menghapus draf. */
export function writeDraft(key: string, text: string): void {
  const had = readDraft(key) !== "";
  const store = readStore();
  const tooLong = text.length > MAX_DRAFT_CHARS;
  delete store[key];
  if (text !== "" && !tooLong) {
    store[key] = { text, at: Date.now() };
    const oldestFirst = Object.entries(store).sort((a, b) => a[1].at - b[1].at);
    for (const [old] of oldestFirst.slice(0, Math.max(0, oldestFirst.length - MAX_DRAFTS))) {
      delete store[old];
    }
  }
  const saved = writeStore(store);
  if (tooLong || (!saved && (text !== "" || had))) memory.set(key, text);
  else memory.delete(key);
  if (had !== (text !== "")) for (const listener of presenceListeners) listener();
}

/**
 * Pesan berisi `sent` sudah terkirim: hapus draf hanya bila isinya masih sama,
 * supaya ketikan baru sesudah mengirim tidak ikut hilang.
 */
export function settleDraft(key: string, sent: string): void {
  if (readDraft(key) === sent) writeDraft(key, "");
  for (const listener of settleListeners) listener(key, sent);
}

/** Sesi dihapus atau diarsipkan: buang draf balasan dan chat sampingnya. */
export function dropSessionDrafts(sessionId: string): void {
  for (const key of [sessionId, asideDraftKey(sessionId)]) {
    writeDraft(key, "");
    for (const listener of settleListeners) listener(key, undefined);
  }
}

export function subscribeSettled(listener: SettleListener): () => void {
  settleListeners.add(listener);
  return () => settleListeners.delete(listener);
}

/** Dipanggil hanya saat sebuah draf muncul atau hilang, bukan tiap ketikan. */
export function subscribeDraftPresence(listener: () => void): () => void {
  presenceListeners.add(listener);
  return () => presenceListeners.delete(listener);
}

export function resetDraftsForTest(): void {
  memory.clear();
}
