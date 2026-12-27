import type { SessionInfo } from "../../server/sessions/session-manager";
import { ATTENTION_TEXT, type AttentionItem } from "../lib/attention";
import { folderName, formatAgo, sessionHash } from "../lib/format";
import { sortMobileSessions } from "../lib/mobile";
import {
  filterHiddenProjectSessions,
  loadProjectView,
  type ProjectViewState,
} from "../lib/project-view";
import { filterSessions } from "../lib/sessions";
import { dotClass, dotLabel } from "./Sidebar";

export interface RecentSessionsProps {
  sessions: SessionInfo[];
  /** Jumlah sesi yang ditampilkan; bawaan 4. */
  limit?: number;
  /**
   * `mobile`: daftar sesi layar ponsel. Semua sesi aktif tampil, sesi yang
   * menunggu izin di atas, dan tiap baris dua tingkat (nama, lalu folder dan
   * waktu). `home` (bawaan): ringkasan "Lanjutkan sesi" di beranda desktop.
   */
  variant?: "home" | "mobile";
  /** Pilihan proyek tersembunyi; bawaan dibaca dari localStorage. */
  projectView?: ProjectViewState;
  /** Sesi yang perlu perhatian; hanya dipakai varian `mobile`. */
  attention?: readonly AttentionItem[];
}

/**
 * Daftar "Lanjutkan sesi" di beranda: sesi terbaru (bukan arsip) supaya
 * pengguna bisa lanjut kerja tanpa membuka sidebar. Urutan dan waktu relatif
 * mengikuti sidebar (pembaruan terakhir, `formatAgo`).
 */
export function RecentSessions({
  sessions,
  limit = 4,
  variant = "home",
  projectView,
  attention = [],
}: RecentSessionsProps) {
  const now = new Date();
  const mobile = variant === "mobile";
  const reasons = new Map(
    (mobile ? attention : []).map((item) => [item.session.id, item.reason]),
  );
  const unread = new Set(
    [...reasons].filter(([, reason]) => reason !== "menunggu").map(([id]) => id),
  );
  const semua = filterSessions(sessions, "");
  const tampil = new Set(
    filterHiddenProjectSessions(semua, projectView ?? loadProjectView()).map((s) => s.id),
  );
  // Sesi yang perlu perhatian tetap tampil walau proyeknya disembunyikan.
  const aktif = semua.filter((session) => tampil.has(session.id) || reasons.has(session.id));
  const terbaru = mobile
    ? sortMobileSessions(aktif, unread)
    : aktif
        .slice()
        .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0))
        .slice(0, limit);

  if (terbaru.length === 0) {
    if (!mobile) return null;
    return (
      <section class="jk-home-recent jk-mobile-sessions" aria-label="Sesi">
        <p class="jk-mobile-empty">Belum ada sesi. Ketik tugas di bawah untuk memulai.</p>
      </section>
    );
  }
  return (
    <section
      class={`jk-home-recent${mobile ? " jk-mobile-sessions" : ""}`}
      aria-labelledby={mobile ? undefined : "jk-home-recent-title"}
      aria-label={mobile ? "Sesi" : undefined}
    >
      {!mobile && (
        <h3 id="jk-home-recent-title" class="jk-home-recent-title">
          Lanjutkan sesi
        </h3>
      )}
      {mobile && <h3 class="jk-mobile-sessions-title">Sesi</h3>}
      <ul class="jk-home-recent-list">
        {terbaru.map((session) => {
          const label = dotLabel(session);
          const reason = reasons.get(session.id);
          return (
            <li key={session.id}>
              <a
                class={`jk-home-recent-row${mobile ? " jk-mobile-session-row" : ""}`}
                href={sessionHash(session.id)}
              >
                <span
                  class={dotClass(session)}
                  title={label}
                  role={label === undefined ? undefined : "img"}
                  aria-label={label}
                  aria-hidden={label === undefined ? "true" : undefined}
                />
                <span
                  class={`jk-home-recent-name${unread.has(session.id) ? " jk-session-unread" : ""}`}
                >
                  {session.title}
                </span>
                {reason !== undefined && (
                  <span class="jk-home-recent-reason">{ATTENTION_TEXT[reason]}</span>
                )}
                <span class="jk-home-recent-folder">{folderName(session.cwd)}</span>
                <time class="jk-home-recent-time" dateTime={session.updatedAt}>
                  {formatAgo(session.updatedAt, now)}
                </time>
              </a>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
