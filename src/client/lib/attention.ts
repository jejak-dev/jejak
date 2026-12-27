/**
 * "Perlu perhatian": sesi yang menunggu jawaban, gagal, atau selesai dan belum
 * dibuka. Penanda "sudah dilihat" disimpan di localStorage `jejak.seen` sebagai
 * `{ [sessionId]: lastResultAt terakhir dilihat }`.
 */
import type { SessionInfo } from "../../server/sessions/session-manager";

export const SEEN_KEY = "jejak.seen";

export type AttentionReason = "menunggu" | "gagal" | "selesai";

export interface AttentionItem {
  session: SessionInfo;
  reason: AttentionReason;
}

export const ATTENTION_TEXT: Record<AttentionReason, string> = {
  menunggu: "Menunggu kamu",
  gagal: "Gagal",
  selesai: "Selesai, belum dibuka",
};

export const ATTENTION_DOT: Record<AttentionReason, string> = {
  menunggu: "jk-dot jk-dot-warn",
  gagal: "jk-dot jk-dot-bad",
  selesai: "jk-dot jk-dot-new",
};

export type SeenMap = Record<string, string>;

/** Cadangan bila storage tak tersedia atau menolak ditulis. */
let fallback: SeenMap | undefined;

export function loadSeen(): SeenMap {
  if (fallback !== undefined) return fallback;
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(SEEN_KEY) ?? "{}");
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return {};
    return Object.fromEntries(
      Object.entries(parsed).filter((entry): entry is [string, string] => typeof entry[1] === "string"),
    );
  } catch {
    return {};
  }
}

/**
 * Pemakaian pertama di perangkat ini: hasil yang sudah ada dianggap terbaca,
 * supaya sesi lama tidak membanjiri daftar. `undefined` bila penanda sudah ada.
 */
export function initialSeen(sessions: readonly SessionInfo[]): SeenMap | undefined {
  if (fallback !== undefined || sessions.length === 0) return undefined;
  const seen: SeenMap = {};
  for (const { id, lastResultAt } of sessions) if (lastResultAt !== undefined) seen[id] = lastResultAt;
  try {
    if (window.localStorage.getItem(SEEN_KEY) !== null) return undefined;
    window.localStorage.setItem(SEEN_KEY, JSON.stringify(seen));
  } catch {
    fallback = seen;
  }
  return seen;
}

/**
 * Tandai hasil terakhir sesi-sesi ini sudah dilihat. Id yang tak ada lagi di
 * `all` dibuang. Mengembalikan peta baru, atau `current` bila tak ada perubahan.
 */
export function markSeen(
  current: SeenMap,
  seen: readonly SessionInfo[],
  all: readonly SessionInfo[],
): SeenMap {
  const changed = seen.filter(
    (session) => session.lastResultAt !== undefined && isUnread(session, current),
  );
  if (changed.length === 0) return current;
  const existing = new Set(all.map((session) => session.id));
  const next = Object.fromEntries(Object.entries(current).filter(([id]) => existing.has(id)));
  for (const session of changed) next[session.id] = session.lastResultAt!;
  try {
    window.localStorage.setItem(SEEN_KEY, JSON.stringify(next));
    fallback = undefined;
  } catch {
    fallback = next;
  }
  return next;
}

function isUnread(session: SessionInfo, seen: SeenMap): boolean {
  if (session.lastResultAt === undefined) return false;
  const last = seen[session.id];
  return last === undefined || session.lastResultAt > last;
}

function reasonOf(session: SessionInfo, seen: SeenMap): AttentionReason | undefined {
  if (session.archivedAt !== undefined) return undefined;
  if (session.pendingPermissions > 0) return "menunggu";
  if (session.team?.parentId !== undefined || session.goal?.status === "active") return undefined;
  if (session.status !== "gagal" && session.status !== "selesai") return undefined;
  return isUnread(session, seen) ? session.status : undefined;
}

const ORDER: Record<AttentionReason, number> = { menunggu: 0, gagal: 1, selesai: 2 };

/** `openId`: sesi yang sedang terbuka dan benar-benar terlihat. */
export function attentionList(
  sessions: readonly SessionInfo[],
  seen: SeenMap,
  openId?: string,
): AttentionItem[] {
  const items: AttentionItem[] = [];
  for (const session of sessions) {
    if (session.id === openId) continue;
    const reason = reasonOf(session, seen);
    if (reason !== undefined) items.push({ session, reason });
  }
  const time = ({ session, reason }: AttentionItem): string =>
    reason === "menunggu" ? session.updatedAt : session.lastResultAt!;
  return items.sort(
    (a, b) => ORDER[a.reason] - ORDER[b.reason] || time(b).localeCompare(time(a)),
  );
}

export function resetSeenForTest(): void {
  fallback = undefined;
}
