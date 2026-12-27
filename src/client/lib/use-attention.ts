import { useCallback, useEffect, useMemo, useState } from "preact/hooks";
import type { SessionInfo } from "../../server/sessions/session-manager";
import { attentionList, initialSeen, loadSeen, markSeen, type AttentionItem } from "./attention";

/** Dokumen terlihat dan jendelanya sedang fokus. */
function isWatching(): boolean {
  if (typeof document === "undefined") return false;
  if (document.visibilityState === "hidden") return false;
  return typeof document.hasFocus !== "function" || document.hasFocus();
}

function useWatching(): boolean {
  const [watching, setWatching] = useState(isWatching);
  useEffect(() => {
    const update = (): void => setWatching(isWatching());
    update();
    window.addEventListener("focus", update);
    window.addEventListener("blur", update);
    document.addEventListener("visibilitychange", update);
    return () => {
      window.removeEventListener("focus", update);
      window.removeEventListener("blur", update);
      document.removeEventListener("visibilitychange", update);
    };
  }, []);
  return watching;
}

export interface Attention {
  items: AttentionItem[];
  /** Tandai semua yang gagal dan selesai; yang menunggu tetap. */
  markAllRead: () => void;
}

/** Dihitung sekali per perubahan daftar sesi, sesi terbuka, atau fokus jendela. */
export function useAttention(sessions: SessionInfo[], openId: string | undefined): Attention {
  const [seen, setSeen] = useState(loadSeen);
  const watching = useWatching();
  const visibleId = watching ? openId : undefined;
  const items = useMemo(
    () => attentionList(sessions, seen, visibleId),
    [sessions, seen, visibleId],
  );

  useEffect(() => {
    const first = initialSeen(sessions);
    if (first !== undefined) setSeen(first);
    const open = sessions.filter((session) => session.id === visibleId);
    if (open.length > 0) setSeen((current) => markSeen(current, open, sessions));
  }, [sessions, visibleId]);

  const markAllRead = useCallback((): void => {
    const unread = items.filter((item) => item.reason !== "menunggu").map((item) => item.session);
    setSeen((current) => markSeen(current, unread, sessions));
  }, [items, sessions]);

  return { items, markAllRead };
}
