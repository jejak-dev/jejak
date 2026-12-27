import { Fragment } from "preact";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import type { SessionInfo } from "../../server/sessions/session-manager";
import { parseSearchQuery } from "../../server/sessions/transcript-search";
import type { HeldPrompt } from "../lib/api";
import { ATTENTION_DOT, ATTENTION_TEXT, type AttentionItem } from "../lib/attention";
import { folderName, formatAgo, formatCost, groupSessions } from "../lib/format";
import { showsBypassMarker } from "../lib/permission-mode";
import { canMutate, filterSessions, isArchived, splitArchived, validateTitle } from "../lib/sessions";
import { draftKeys, subscribeDraftPresence } from "../lib/drafts";
import { childCostUsd, nestChildren, teamStats } from "../lib/team";
import { notificationSupport, type NotifyPrefs } from "../lib/notify";
import { loadTheme, nextTheme, themeLabel, type ThemePref } from "../lib/theme";
import { setThemePref, subscribeAppearance } from "../lib/appearance";
import {
  hideProject,
  loadProjectView,
  showProject,
  subscribeProjectView,
  toggleProjectCollapsed,
  type ProjectViewState,
} from "../lib/project-view";
import { useTranscriptSearch, type SearchSessions } from "../lib/transcript-search";
import type { SearchHitTarget } from "../lib/pending-jump";
import { ConfirmDialog } from "./ConfirmDialog";
import { FoundSessions, visibleFound } from "./FoundSessions";
import { Icon } from "./Icon";
import { GoalMark } from "./GoalBar";

export interface SidebarProps {
  info?: { name: string; version: string; mock: boolean };
  sessions: SessionInfo[];
  selectedId?: string;
  onSelect: (id: string) => void;
  /** Pencarian isi percakapan; tanpa ini kotak cari hanya mencocokkan judul. */
  searchSessions?: SearchSessions;
  /** Buka sesi lalu lompat ke pesan yang cocok. */
  onOpenHit?: (hit: SearchHitTarget) => void;
  onNew: () => void;
  /** Buka beranda dengan folder kerja grup sudah terisi. */
  onNewInFolder?: (cwd: string) => void;
  onClose: () => void;
  activeProfileLabel?: string;
  providersActive?: boolean;
  memoryActive?: boolean;
  workspacesActive?: boolean;
  mcpActive?: boolean;
  auditActive?: boolean;
  instruksiActive?: boolean;
  schedulesActive?: boolean;
  usageActive?: boolean;
  /** Jumlah usulan memory terbuka; angka kecil ditampilkan bila > 0. */
  memoryProposed?: number;
  /** Prompt tertahan yang tersimpan di server. */
  held?: HeldPrompt[];
  /** Sesi yang perlu perhatian, sudah berurutan. */
  attention?: readonly AttentionItem[];
  /** Tandai semua yang gagal dan selesai sebagai sudah dibaca. */
  onMarkRead?: () => void;
  /** Batalkan tahanan yang menunggu; isinya dipulihkan jadi draf. */
  onCancelHeld?: (id: string) => void;
  /** Tutup kartu tahanan yang tak menunggu apa pun. */
  onDismissHeld?: (id: string) => void;
  onRename: (id: string, title: string) => Promise<void>;
  onArchive: (id: string, archived: boolean) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  notifyPrefs: NotifyPrefs;
  onNotifyPrefsChange: (prefs: NotifyPrefs) => void;
  onOpenPalette?: () => void;
  /** True bila keluar manual tersedia; tombol "Keluar" hanya tampil bila true. */
  authRequired?: boolean;
  /** Aksi keluar (hapus sesi di server). */
  onLogout?: () => void;
  /** Sembunyikan sidebar (desktop). */
  onHideSidebar?: () => void;
}

/** Penanda status sesi; dipakai sidebar dan daftar "Lanjutkan sesi". */
export function dotClass(session: SessionInfo): string {
  if (session.pendingPermissions > 0) return "jk-dot jk-dot-warn";
  if (session.status === "berjalan") return "jk-dot jk-dot-run";
  if (session.status === "gagal") return "jk-dot jk-dot-bad";
  return "jk-dot";
}

/** Label teks penanda status; `undefined` bila tak ada penanda. */
export function dotLabel(session: SessionInfo): string | undefined {
  if (session.pendingPermissions > 0) return "Menunggu izin";
  if (session.status === "berjalan") return "Berjalan";
  if (session.status === "gagal") return "Gagal";
  return undefined;
}

/** Titik status gabungan untuk proyek: izin menunggu menang atas sesi berjalan. */
function groupStatus(
  sessions: readonly SessionInfo[],
): { className: string; label: string } | undefined {
  if (sessions.some((session) => session.pendingPermissions > 0)) {
    return { className: "jk-dot jk-dot-warn", label: "Menunggu izin" };
  }
  if (sessions.some((session) => session.status === "berjalan")) {
    return { className: "jk-dot jk-dot-run", label: "Berjalan" };
  }
  return undefined;
}

function errorMessage(caught: unknown): string {
  if (caught instanceof Error && caught.message !== "") return caught.message;
  return "terjadi kesalahan";
}

/** Potong teks jadi satu baris dengan elipsis. */
function potong(teks: string, maks: number): string {
  const bersih = teks.replace(/\s+/g, " ").trim();
  if (bersih.length <= maks) return bersih;
  return `${bersih.slice(0, maks - 1)}…`;
}

/** Baris "Perlu perhatian" sebelum "N lainnya". */
const ATTENTION_LIMIT = 5;

type RowMode = "menu" | "rename" | "delete";

/** Kunci localStorage untuk pilihan buka/tutup kelompok "Lainnya". */
const MORE_STORAGE_KEY = "jejak.sidebar.more";

/** Baca pilihan buka/tutup "Lainnya"; default tertutup bila belum pernah disimpan. */
function bacaMorePref(): boolean {
  try {
    return window.localStorage.getItem(MORE_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

/** Simpan pilihan buka/tutup "Lainnya"; penyimpanan diblokir pilihan berlaku untuk sesi ini. */
function simpanMorePref(nilai: boolean): void {
  try {
    window.localStorage.setItem(MORE_STORAGE_KEY, nilai ? "1" : "0");
  } catch {
    // penyimpanan tidak tersedia
  }
}

export function Sidebar({
  info,
  sessions,
  selectedId,
  onSelect,
  searchSessions,
  onOpenHit,
  onNew,
  onNewInFolder,
  onClose,
  activeProfileLabel,
  providersActive = false,
  memoryActive = false,
  workspacesActive = false,
  mcpActive = false,
  auditActive = false,
  instruksiActive = false,
  schedulesActive = false,
  usageActive = false,
  memoryProposed,
  held = [],
  attention = [],
  onMarkRead,
  onCancelHeld,
  onDismissHeld,
  onRename,
  onArchive,
  onDelete,
  notifyPrefs,
  onNotifyPrefsChange,
  onOpenPalette,
  authRequired = false,
  onLogout,
  onHideSidebar,
}: SidebarProps) {
  const now = new Date();
  const [query, setQuery] = useState("");
  const contentSearch = useTranscriptSearch(searchSessions, query);
  const found = visibleFound(contentSearch, sessions);
  // Judul dan isi sama-sama kosong baru bisa dipastikan setelah pencarian isi selesai.
  const contentPending =
    contentSearch.status === "idle" &&
    searchSessions !== undefined &&
    parseSearchQuery(query).length > 0;
  const contentEmpty =
    found.length === 0 &&
    !contentPending &&
    contentSearch.status !== "mencari" &&
    contentSearch.status !== "galat";
  const [showAllAttention, setShowAllAttention] = useState(false);
  const unread = new Set(
    attention.filter((item) => item.reason !== "menunggu").map((item) => item.session.id),
  );
  const [drafted, setDrafted] = useState(draftKeys);
  useEffect(() => {
    setDrafted(draftKeys());
    return subscribeDraftPresence(() => setDrafted(draftKeys()));
  }, []);
  const [openRowId, setOpenRowId] = useState<string | undefined>(undefined);
  const [mode, setMode] = useState<RowMode>("menu");
  const [draft, setDraft] = useState("");
  const [rowError, setRowError] = useState<string | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [notifyOpen, setNotifyOpen] = useState(false);
  const [theme, setTheme] = useState<ThemePref>(() => {
    try {
      return loadTheme(window.localStorage);
    } catch {
      return "system";
    }
  });
  const cycleTheme = (): void => {
    const next = nextTheme(theme);
    setTheme(next);
    setThemePref(next);
  };
  // Sinkron dengan pilihan Mode di Pengaturan > Tampilan.
  useEffect(() => {
    return subscribeAppearance((state) => {
      setTheme(state.theme);
    });
  }, []);
  const [notifyError, setNotifyError] = useState<string | undefined>(undefined);

  // Kelompok "Lainnya": terbuka otomatis bila salah satu rute di dalamnya aktif,
  // pilihan pengguna disimpan sendiri dan menang atas keadaan rute.
  const moreAktif =
    mcpActive || instruksiActive || schedulesActive || usageActive || auditActive;
  const [moreTerbuka, setMoreTerbuka] = useState(() => moreAktif || bacaMorePref());
  /** Tandai perubahan dari klik pengguna, bukan dari perubahan atribut `open`. */
  const moreDiklik = useRef(false);

  useEffect(() => {
    if (moreAktif) setMoreTerbuka(true);
  }, [moreAktif]);

  const searchRef = useRef<HTMLInputElement | null>(null);
  const renameRef = useRef<HTMLInputElement | null>(null);
  const rowRefs = useRef(new Map<string, HTMLButtonElement>());
  /** `undefined` = tidak ada, `null` = kolom cari, id = baris sesi. */
  const pendingFocusRef = useRef<string | null | undefined>(undefined);
  const [projectView, setProjectView] = useState<ProjectViewState>(() => loadProjectView());
  const projectToggleRefs = useRef(new Map<string, HTMLButtonElement>());
  const hiddenSummaryRef = useRef<HTMLElement | null>(null);
  const pendingProjectFocusRef = useRef<
    { kind: "hidden-summary" } | { kind: "project"; cwd: string } | undefined
  >(undefined);

  useEffect(() => {
    return subscribeProjectView(setProjectView);
  }, []);

  const visible = filterSessions(sessions, query, false);
  const archivedVisible = filterSessions(splitArchived(sessions).archived, query, true);
  // Anak tampil bersarang di bawah induk; anak yatim, atau yang induknya tak
  // lolos filter, tetap sesi biasa.
  const aktif = nestChildren(visible.filter((session) => !isArchived(session)));
  const parentVisible = new Set(aktif.roots.map((session) => session.id));
  for (const id of archivedVisible.map((session) => session.id)) parentVisible.add(id);
  const childrenByParent = new Map<string, SessionInfo[]>();
  for (const [parentId, children] of aktif.byParent) {
    if (parentVisible.has(parentId)) childrenByParent.set(parentId, children);
  }
  const groups = groupSessions(
    visible.filter((session) => parentVisible.has(session.id)),
  );
  const orderedIds = [...visible.map((session) => session.id), ...archivedVisible.map((session) => session.id)];

  // Pencarian mencari di semua proyek: lipat dan sembunyi diabaikan saat itu.
  const searching = query.trim() !== "";
  const hiddenKeys = new Set(projectView.hidden);
  const collapsedKeys = new Set(projectView.collapsed);
  const visibleGroups = searching
    ? groups
    : groups.filter((group) => !hiddenKeys.has(group.cwd));
  const hiddenGroups = searching
    ? []
    : groups.filter((group) => hiddenKeys.has(group.cwd));

  /** Semua sesi milik grup, termasuk anak tim yang tampil bersarang. */
  const groupSessionsAll = (group: { items: SessionInfo[] }): SessionInfo[] => {
    const out: SessionInfo[] = [];
    for (const session of group.items) {
      out.push(session);
      const children = childrenByParent.get(session.id);
      if (children !== undefined) out.push(...children);
    }
    return out;
  };
  const hiddenStatus = groupStatus(hiddenGroups.flatMap(groupSessionsAll));

  const toggleCollapse = (cwd: string): void => {
    setProjectView(toggleProjectCollapsed(cwd));
  };
  const hideProjectGroup = (cwd: string): void => {
    pendingProjectFocusRef.current = { kind: "hidden-summary" };
    setProjectView(hideProject(cwd));
  };
  const showProjectGroup = (cwd: string): void => {
    pendingProjectFocusRef.current = { kind: "project", cwd };
    setProjectView(showProject(cwd));
  };

  const closeRow = useCallback((): void => {
    setOpenRowId(undefined);
    setMode("menu");
    setRowError(undefined);
  }, []);

  // Fokus pindah ke baris berikutnya (atau kolom cari) setelah daftar dimuat ulang
  // dan aksi baris ditutup. Ditunggu sampai baris kembali berbentuk tombol.
  useEffect(() => {
    if (openRowId !== undefined) return;
    const pending = pendingFocusRef.current;
    if (pending === undefined) return;
    pendingFocusRef.current = undefined;
    const target = pending === null ? undefined : rowRefs.current.get(pending);
    (target ?? searchRef.current)?.focus();
  }, [openRowId, sessions]);

  // Fokus setelah menyembunyikan/menampilkan proyek: ke ringkasan proyek
  // tersembunyi (setelah sembunyi) atau tombol lipat proyeknya (setelah tampil).
  useEffect(() => {
    const pending = pendingProjectFocusRef.current;
    if (pending === undefined) return;
    pendingProjectFocusRef.current = undefined;
    const target =
      pending.kind === "hidden-summary"
        ? hiddenSummaryRef.current
        : projectToggleRefs.current.get(pending.cwd);
    (target ?? searchRef.current)?.focus();
  }, [projectView, query]);

  useEffect(() => {
    if (openRowId === undefined || mode !== "rename") return;
    renameRef.current?.focus();
    renameRef.current?.select();
  }, [mode, openRowId]);

  // Escape saat modal hapus terbuka ditangani modal itu sendiri.
  useEffect(() => {
    if (openRowId === undefined || mode === "delete") return;
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== "Escape" || event.defaultPrevented || busy) return;
      event.preventDefault();
      closeRow();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [busy, closeRow, openRowId, mode]);

  const nextFocusId = (id: string): string | null => {
    const index = orderedIds.indexOf(id);
    const remaining = orderedIds.filter((entry) => entry !== id);
    if (remaining.length === 0) return null;
    return remaining[Math.min(index < 0 ? 0 : index, remaining.length - 1)] ?? null;
  };

  const toggleRow = (session: SessionInfo): void => {
    setRowError(undefined);
    if (openRowId === session.id) {
      closeRow();
      return;
    }
    setOpenRowId(session.id);
    setMode("menu");
  };

  const startRename = (session: SessionInfo): void => {
    setOpenRowId(session.id);
    setMode("rename");
    setDraft(session.title);
    setRowError(undefined);
  };

  const askDelete = (session: SessionInfo): void => {
    setOpenRowId(session.id);
    setMode("delete");
    setRowError(undefined);
  };

  const submitRename = async (session: SessionInfo): Promise<void> => {
    if (busy) return;
    const message = validateTitle(draft);
    if (message !== undefined) {
      setRowError(message);
      return;
    }
    setBusy(true);
    setRowError(undefined);
    pendingFocusRef.current = session.id;
    try {
      await onRename(session.id, draft.trim());
      closeRow();
    } catch (caught) {
      pendingFocusRef.current = undefined;
      setRowError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  };

  const archive = async (session: SessionInfo): Promise<void> => {
    if (busy) return;
    setBusy(true);
    setRowError(undefined);
    pendingFocusRef.current = nextFocusId(session.id);
    try {
      await onArchive(session.id, true);
      closeRow();
    } catch (caught) {
      pendingFocusRef.current = undefined;
      setRowError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  };

  const restore = async (session: SessionInfo): Promise<void> => {
    if (busy) return;
    setBusy(true);
    setRowError(undefined);
    pendingFocusRef.current = session.id;
    try {
      await onArchive(session.id, false);
      closeRow();
    } catch (caught) {
      pendingFocusRef.current = undefined;
      setRowError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  };

  const confirmDelete = async (session: SessionInfo): Promise<void> => {
    if (busy) return;
    setBusy(true);
    setRowError(undefined);
    pendingFocusRef.current = nextFocusId(session.id);
    try {
      await onDelete(session.id);
      closeRow();
    } catch (caught) {
      // Baris tetap terbuka; fokus kembali ke tombol Batal agar keputusan tetap terjangkau.
      pendingFocusRef.current = undefined;
      setRowError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  };

  /** Lencana kecil di induk: jumlah anak aktif dan/atau yang menunggu izin. */
  const childBadge = (session: SessionInfo): string | undefined => {
    const children = childrenByParent.get(session.id);
    if (children === undefined) return undefined;
    const stats = teamStats(children);
    const parts: string[] = [];
    if (stats.active > 0) parts.push(`${stats.active} aktif`);
    if (stats.waiting > 0) parts.push(`${stats.waiting} menunggu izin`);
    return parts.length === 0 ? undefined : parts.join(" · ");
  };

  const renderRow = (session: SessionInfo, archived: boolean, nested = false) => {
    const open = openRowId === session.id;
    const renaming = open && mode === "rename";
    const error = open ? rowError : undefined;
    const label = dotLabel(session);
    const mutable = canMutate(session);
    const errorId = `jk-session-rename-error-${session.id}`;

    return (
      <li class={`jk-session-item${open ? " jk-session-item-open" : ""}`} key={session.id}>
        {renaming ? (
          <form
            class="jk-session-edit"
            onSubmit={(event) => {
              event.preventDefault();
              void submitRename(session);
            }}
          >
            <label class="jk-visually-hidden" for={`jk-session-rename-${session.id}`}>
              Judul sesi
            </label>
            <input
              ref={renameRef}
              id={`jk-session-rename-${session.id}`}
              class="jk-input"
              type="text"
              value={draft}
              aria-invalid={error !== undefined}
              aria-describedby={error !== undefined ? errorId : undefined}
              onInput={(event) => setDraft((event.currentTarget as HTMLInputElement).value)}
              onKeyDown={(event) => {
                if (event.key === "Escape" && !busy) {
                  event.preventDefault();
                  closeRow();
                }
              }}
            />
            <div class="jk-session-edit-actions">
              <button type="submit" class="jk-link-btn" disabled={busy}>
                {busy ? "Menyimpan…" : "Simpan"}
              </button>
              <button
                type="button"
                class="jk-link-btn"
                disabled={busy}
                onClick={() => closeRow()}
              >
                Batal
              </button>
            </div>
          </form>
        ) : (
          <div class="jk-session-line">
            <button
              ref={(element) => {
                if (element === null) rowRefs.current.delete(session.id);
                else rowRefs.current.set(session.id, element);
              }}
              type="button"
              class={`jk-session-row${nested ? " jk-session-row-child" : ""}${
                session.id === selectedId ? " jk-session-row-active" : ""
              }`}
              onClick={() => onSelect(session.id)}
              aria-current={session.id === selectedId ? "page" : undefined}
              title={`${session.title} — ${formatAgo(session.updatedAt, now)}`}
            >
              <span
                class={dotClass(session)}
                title={label}
                role={label === undefined ? undefined : "img"}
                aria-label={label}
                aria-hidden={label === undefined ? "true" : undefined}
              />
              <span class={`jk-session-title${unread.has(session.id) ? " jk-session-unread" : ""}`}>
                {session.title}
              </span>
              {drafted.has(session.id) && session.id !== selectedId && (
                <span class="jk-session-draft">Draf</span>
              )}
              {nested && childCostUsd(session) !== undefined ? (
                <span class="jk-session-time">{formatCost(childCostUsd(session))}</span>
              ) : (
                session.goal?.status === "active" && <GoalMark status="active" />
              )}
              {session.goal?.status === "paused" && <GoalMark status="paused" />}
              {childrenByParent.has(session.id) && childBadge(session) !== undefined && (
                <span class="jk-session-badge">{childBadge(session)}</span>
              )}
              {showsBypassMarker(session.permissionMode) && (
                <span
                  class="jk-session-bypass"
                  title="Izin dilewati: agen menjalankan tool tanpa bertanya"
                  role="img"
                  aria-label="Izin dilewati: agen menjalankan tool tanpa bertanya"
                >
                  <Icon name="shield" size={12} />
                </span>
              )}
            </button>
            {archived ? (
              <span class="jk-session-inline">
                <button
                  type="button"
                  class="jk-link-btn"
                  disabled={busy}
                  aria-label={`Pulihkan sesi ${session.title}`}
                  onClick={() => void restore(session)}
                >
                  Pulihkan
                </button>
                <button
                  type="button"
                  class="jk-link-btn jk-session-danger"
                  disabled={busy}
                  aria-label={`Hapus sesi ${session.title}`}
                  onClick={() => askDelete(session)}
                >
                  Hapus
                </button>
              </span>
            ) : (
              <button
                type="button"
                class="jk-session-more"
                aria-label={`Aksi sesi ${session.title}`}
                aria-expanded={open}
                onClick={() => toggleRow(session)}
              >
                ⋯
              </button>
            )}
          </div>
        )}

        {open && (mode === "menu" || mode === "delete") && !archived && (
          <div class="jk-session-actions">
            <button
              type="button"
              class="jk-link-btn"
              disabled={busy}
              aria-label={`Ganti nama sesi ${session.title}`}
              onClick={() => startRename(session)}
            >
              Ganti nama
            </button>
            <button
              type="button"
              class="jk-link-btn"
              disabled={busy || !mutable}
              title={mutable ? undefined : "Hentikan sesi dulu."}
              aria-label={`Arsipkan sesi ${session.title}`}
              onClick={() => void archive(session)}
            >
              Arsipkan
            </button>
            <button
              type="button"
              class="jk-link-btn jk-session-danger"
              disabled={busy || !mutable}
              title={mutable ? undefined : "Hentikan sesi dulu."}
              aria-label={`Hapus sesi ${session.title}`}
              onClick={() => askDelete(session)}
            >
              Hapus
            </button>
          </div>
        )}

        {error !== undefined && mode !== "delete" && (
          <p class="jk-error-line jk-session-error" role="alert" id={renaming ? errorId : undefined}>
            {error}
          </p>
        )}
      </li>
    );
  };

  const renderHeld = (item: HeldPrompt) => {
    const prompt = potong(item.input.prompt, 48);
    const judulDitunggu = sessions.find((session) => session.id === item.waitForSessionId)?.title;
    return (
      <li class="jk-held-item" key={item.id}>
        <div class="jk-held-line">
          <span class="jk-held-prompt" title={item.input.prompt}>
            {prompt}
          </span>
          {item.status === "menunggu" && (
            <button
              type="button"
              class="jk-link-btn"
              aria-label={`Batal prompt tertahan: ${prompt}`}
              onClick={() => onCancelHeld?.(item.id)}
            >
              Batal
            </button>
          )}
          {(item.status === "terkirim" || item.status === "gagal") && (
            <button
              type="button"
              class="jk-link-btn"
              aria-label={`Tutup prompt tertahan: ${prompt}`}
              onClick={() => onDismissHeld?.(item.id)}
            >
              Tutup
            </button>
          )}
        </div>
        <p class="jk-held-status">
          {item.status === "menunggu" &&
            (judulDitunggu === undefined
              ? "Menunggu sesi lain"
              : `Menunggu ${judulDitunggu}`)}
          {item.status === "terkirim" && (
            <button
              type="button"
              class="jk-link-btn"
              aria-label={`Buka sesi dari prompt tertahan: ${prompt}`}
              onClick={() => {
                if (item.sessionId !== undefined) onSelect(item.sessionId);
              }}
            >
              Sesi dibuat
            </button>
          )}
          {item.status === "gagal" && potong(item.error ?? "Gagal mengirim prompt.", 60)}
        </p>
      </li>
    );
  };

  const toggleNotify = async (): Promise<void> => {
    setNotifyError(undefined);
    if (notifyPrefs.enabled) {
      onNotifyPrefsChange({ enabled: false, sound: false });
      return;
    }
    const support = notificationSupport();
    if (support === "tidak-ada") {
      setNotifyError("Browser ini tidak mendukung notifikasi.");
      return;
    }
    let permission = support;
    if (permission === "belum") {
      try {
        permission = (await Notification.requestPermission()) === "granted" ? "diizinkan" : "ditolak";
      } catch {
        permission = "ditolak";
      }
    }
    if (permission !== "diizinkan") {
      setNotifyError("Browser memblokir notifikasi. Izinkan di pengaturan situs.");
      onNotifyPrefsChange({ enabled: false, sound: false });
      return;
    }
    onNotifyPrefsChange({ ...notifyPrefs, enabled: true });
  };

  const toggleSound = (): void => {
    if (!notifyPrefs.enabled) return;
    onNotifyPrefsChange({ ...notifyPrefs, sound: !notifyPrefs.sound });
  };

  // Teks pintasan sesuai platform (Mac: ⌘K, lain: Ctrl K).
  const paletteKeys = () => {
    const isMac =
      typeof navigator !== "undefined" && navigator.userAgent.includes("Macintosh");
    return isMac ? "⌘K" : "Ctrl K";
  };

  /** Nama profil aktif untuk tautan Pengaturan; string kosong berarti belum ada. */
  const namaProfil = activeProfileLabel?.trim() ?? "";

  /** Sesi yang sedang menunggu konfirmasi hapus. */
  const deletingSession =
    openRowId === undefined ? undefined : sessions.find((session) => session.id === openRowId);

  return (
    <>
      <aside class="jk-sidebar" aria-label="Navigasi">
        <header class="jk-brand">
          <h1 class="jk-brand-title">Jejak</h1>
          {info?.mock === true && <span class="jk-brand-tag">mock</span>}
          <button type="button" class="jk-icon-btn jk-drawer-close" onClick={onClose} aria-label="Tutup sidebar">
            <Icon name="menu" />
          </button>
          {onHideSidebar !== undefined && (
            <button
              type="button"
              class="jk-icon-btn jk-side-hide"
              aria-label="Sembunyikan sidebar"
              title="Sembunyikan sidebar"
              onClick={onHideSidebar}
            >
              <Icon name="sidebar" />
            </button>
          )}
        </header>

        <button type="button" class="jk-new" onClick={onNew}>
          <Icon name="plus" />
          Sesi baru
        </button>

        <nav class="jk-groups" aria-label="Daftar sesi">
          {held.length > 0 && (
            <section class="jk-held">
              <h2 class="jk-group-label" title="Prompt tertahan">
                <Icon name="clock" />
                <span>Tertahan</span>
              </h2>
              <ul class="jk-session-items">{held.map(renderHeld)}</ul>
            </section>
          )}

          {sessions.length >= 1 && (
            <div class="jk-session-search">
              <input
                ref={searchRef}
                id="jk-session-search"
                class="jk-input"
                type="search"
                placeholder="Cari sesi atau isi chat"
                aria-label="Cari sesi"
                value={query}
                onInput={(event) => setQuery((event.currentTarget as HTMLInputElement).value)}
                onKeyDown={(event) => {
                  if (event.key === "Escape") {
                    event.preventDefault();
                    setQuery("");
                  }
                }}
              />
            </div>
          )}

          {!searching && attention.length > 0 && (
            <section class="jk-attention" aria-label="Perlu perhatian">
              <div class="jk-attention-head">
                <h2 class="jk-group-label">Perlu perhatian ({attention.length})</h2>
                {unread.size > 0 && (
                  <button type="button" class="jk-link-btn" onClick={() => onMarkRead?.()}>
                    Tandai dibaca
                  </button>
                )}
              </div>
              <ul class="jk-session-items">
                {(showAllAttention ? attention : attention.slice(0, ATTENTION_LIMIT)).map(
                  ({ session, reason }) => (
                    <li key={session.id}>
                      <button
                        type="button"
                        class="jk-attention-row"
                        onClick={() => onSelect(session.id)}
                        title={session.title}
                      >
                        <span class={ATTENTION_DOT[reason]} aria-hidden="true" />
                        <span class="jk-attention-title">{session.title}</span>
                        <span class="jk-attention-meta">
                          {folderName(session.cwd)} · {ATTENTION_TEXT[reason]}
                        </span>
                      </button>
                    </li>
                  ),
                )}
              </ul>
              {!showAllAttention && attention.length > ATTENTION_LIMIT && (
                <button type="button" class="jk-link-btn" onClick={() => setShowAllAttention(true)}>
                  {attention.length - ATTENTION_LIMIT} lainnya
                </button>
              )}
            </section>
          )}

          {sessions.length === 0 ? (
            <p class="jk-empty-line">Belum ada sesi.</p>
          ) : groups.length === 0 ? (
            archivedVisible.length === 0 &&
            contentEmpty && <p class="jk-empty-line">Tidak ada sesi yang cocok.</p>
          ) : (
            visibleGroups.map((group) => {
              const collapsed = !searching && collapsedKeys.has(group.cwd);
              const status = collapsed ? groupStatus(groupSessionsAll(group)) : undefined;
              return (
                <section class="jk-group" key={group.cwd}>
                  <div class="jk-group-head">
                    <h2 class="jk-group-label jk-group-heading" title={group.cwd}>
                      <button
                        ref={(element) => {
                          if (element === null) projectToggleRefs.current.delete(group.cwd);
                          else projectToggleRefs.current.set(group.cwd, element);
                        }}
                        type="button"
                        class="jk-group-toggle"
                        aria-expanded={!collapsed}
                        onClick={() => toggleCollapse(group.cwd)}
                      >
                        <span class="jk-group-chev" aria-hidden="true">
                          <Icon name={collapsed ? "chevron" : "chevron-down"} />
                        </span>
                        <span class="jk-group-name">{group.label}</span>
                        {status !== undefined && (
                          <span
                            class={status.className}
                            title={status.label}
                            role="img"
                            aria-label={status.label}
                          />
                        )}
                      </button>
                    </h2>
                    {onNewInFolder !== undefined && (
                      <button
                        type="button"
                        class="jk-group-add"
                        aria-label={`Sesi baru di ${group.label}`}
                        title="Sesi baru di folder ini"
                        onClick={() => onNewInFolder(group.cwd)}
                      >
                        <Icon name="plus" />
                      </button>
                    )}
                    <button
                      type="button"
                      class="jk-group-hide"
                      aria-label={`Sembunyikan proyek ${group.label}`}
                      title="Sembunyikan proyek"
                      onClick={() => hideProjectGroup(group.cwd)}
                    >
                      <Icon name="eye-off" />
                    </button>
                  </div>
                  {!collapsed && (
                    <ul class="jk-session-items">
                      {group.items.map((session) => (
                        <Fragment key={session.id}>
                          {renderRow(session, false)}
                          {childrenByParent.has(session.id) && (
                            <ul class="jk-session-children">
                              {childrenByParent.get(session.id)?.map((child) => renderRow(child, false, true))}
                            </ul>
                          )}
                        </Fragment>
                      ))}
                    </ul>
                  )}
                </section>
              );
            })
          )}

          {hiddenGroups.length > 0 && (
            <details class="jk-hidden-projects">
              <summary
                ref={(element) => {
                  hiddenSummaryRef.current = element;
                }}
              >
                <span>Proyek tersembunyi ({hiddenGroups.length})</span>
                {hiddenStatus !== undefined && (
                  <span
                    class={hiddenStatus.className}
                    title={hiddenStatus.label}
                    role="img"
                    aria-label={hiddenStatus.label}
                  />
                )}
              </summary>
              <p class="jk-hidden-note">
                Hanya disembunyikan dari daftar; sesi tidak dihapus atau diarsipkan.
              </p>
              <ul class="jk-hidden-list">
                {hiddenGroups.map((group) => (
                  <li class="jk-hidden-item" key={group.cwd}>
                    <span class="jk-hidden-name" title={group.cwd}>
                      {group.label}
                    </span>
                    <span class="jk-hidden-count">
                      {groupSessionsAll(group).length} sesi
                    </span>
                    <button
                      type="button"
                      class="jk-link-btn"
                      aria-label={`Tampilkan proyek ${group.label}`}
                      onClick={() => showProjectGroup(group.cwd)}
                    >
                      Tampilkan
                    </button>
                  </li>
                ))}
              </ul>
            </details>
          )}

          {archivedVisible.length > 0 && (
            <details class="jk-archived">
              <summary>Diarsipkan ({archivedVisible.length})</summary>
              <ul class="jk-session-items">{archivedVisible.map((session) => renderRow(session, true))}</ul>
            </details>
          )}

          {searching && (
            <FoundSessions
              state={contentSearch}
              found={found}
              dotClass={dotClass}
              onOpenHit={(hit) => onOpenHit?.(hit)}
            />
          )}
        </nav>

        <footer class="jk-sidebar-foot">
          {onOpenPalette !== undefined && (
            <div class="jk-foot-group" role="group">
              <button type="button" class="jk-foot-link jk-foot-btn" onClick={onOpenPalette}>
                <span class="jk-foot-text">Perintah</span>
                <span class="jk-foot-count">{paletteKeys()}</span>
              </button>
            </div>
          )}
          <div class="jk-foot-group" role="group">
            <a
              class={`jk-foot-link${workspacesActive ? " jk-foot-link-active" : ""}`}
              href="#/workspaces"
              aria-current={workspacesActive ? "page" : undefined}
            >
              <Icon name="workspace" />
              <span class="jk-foot-text">Workspace</span>
            </a>
            <a
              class={`jk-foot-link${memoryActive ? " jk-foot-link-active" : ""}`}
              href="#/memory"
              aria-current={memoryActive ? "page" : undefined}
            >
              <Icon name="memory" />
              <span class="jk-foot-text">Memory</span>
              {memoryProposed !== undefined && memoryProposed > 0 && (
                <span class="jk-foot-count">{memoryProposed}</span>
              )}
            </a>
          </div>
          <div class="jk-foot-group" role="group">
            <details
              class="jk-foot-more"
              open={moreTerbuka}
              onToggle={(event) => {
                const terbuka = (event.currentTarget as HTMLDetailsElement).open;
                if (!moreDiklik.current) return;
                moreDiklik.current = false;
                setMoreTerbuka(terbuka);
                simpanMorePref(terbuka);
              }}
            >
              <summary
                class="jk-foot-link"
                onClick={() => {
                  moreDiklik.current = true;
                }}
              >
                <span class="jk-foot-text">Lainnya</span>
                <span class="jk-foot-chev">
                  <Icon name="chevron-down" />
                </span>
              </summary>
              <a
                class={`jk-foot-link${mcpActive ? " jk-foot-link-active" : ""}`}
                href="#/mcp"
                aria-current={mcpActive ? "page" : undefined}
              >
                <Icon name="cube" />
                <span class="jk-foot-text">Server MCP</span>
              </a>
              <a
                class={`jk-foot-link${instruksiActive ? " jk-foot-link-active" : ""}`}
                href="#/instruksi"
                aria-current={instruksiActive ? "page" : undefined}
              >
                <Icon name="doc" />
                <span class="jk-foot-text">Instruksi</span>
              </a>
              <a
                class={`jk-foot-link${schedulesActive ? " jk-foot-link-active" : ""}`}
                href="#/schedules"
                aria-current={schedulesActive ? "page" : undefined}
              >
                <Icon name="clock" />
                <span class="jk-foot-text">Jadwal</span>
              </a>
              <a
                class={`jk-foot-link${usageActive ? " jk-foot-link-active" : ""}`}
                href="#/usage"
                aria-current={usageActive ? "page" : undefined}
              >
                <Icon name="chart" />
                <span class="jk-foot-text">Pemakaian</span>
              </a>
              <a
                class={`jk-foot-link${auditActive ? " jk-foot-link-active" : ""}`}
                href="#/audit"
                aria-current={auditActive ? "page" : undefined}
              >
                <Icon name="audit" />
                <span class="jk-foot-text">Log audit</span>
              </a>
            </details>
          </div>
          <div class="jk-foot-group" role="group">
            <a
              class={`jk-foot-link${providersActive ? " jk-foot-link-active" : ""}`}
              href="#/providers"
              aria-current={providersActive ? "page" : undefined}
              aria-label={namaProfil === "" ? "Pengaturan" : `Pengaturan, profil aktif ${namaProfil}`}
            >
              <Icon name="gear" />
              <span class="jk-foot-text">Pengaturan</span>
              <span class="jk-foot-count">{namaProfil === "" ? "Atur provider" : namaProfil}</span>
            </a>
            {authRequired && onLogout !== undefined && (
              <button
                type="button"
                class="jk-foot-link jk-foot-btn"
                onClick={() => onLogout()}
                aria-label="Keluar dari Jejak"
              >
                <Icon name="logout" />
                <span class="jk-foot-text">Keluar</span>
              </button>
            )}
          </div>
          <div class="jk-foot-group" role="group">
            <div class="jk-foot-icons">
              <button
                type="button"
                class="jk-foot-link jk-foot-btn jk-foot-icon"
                aria-label={`Tema: ${themeLabel(theme)}. Klik untuk mengganti.`}
                title={`Tema: ${themeLabel(theme)}`}
                onClick={cycleTheme}
              >
                <Icon name={theme === "light" ? "sun" : theme === "dark" ? "moon" : "monitor"} />
              </button>
              <button
                type="button"
                class={`jk-foot-link jk-foot-btn jk-foot-icon${notifyPrefs.enabled ? " jk-foot-link-active" : ""}`}
                aria-label={`Notifikasi: ${notifyPrefs.enabled ? "Aktif" : "Mati"}`}
                title={`Notifikasi: ${notifyPrefs.enabled ? "Aktif" : "Mati"}`}
                aria-expanded={notifyOpen}
                onClick={() => {
                  setNotifyOpen((open) => !open);
                  setNotifyError(undefined);
                }}
              >
                <Icon name="bell" />
              </button>
            </div>
            {notifyOpen && (
              <div class="jk-notify-menu">
                <div class="jk-notify-row">
                  <span class="jk-notify-label">Notifikasi desktop</span>
                  <button
                    type="button"
                    role="switch"
                    class={`jk-switch${notifyPrefs.enabled ? " jk-switch-on" : ""}`}
                    aria-checked={notifyPrefs.enabled ? "true" : "false"}
                    aria-label="Notifikasi desktop"
                    onClick={() => void toggleNotify()}
                  />
                </div>
                <div class="jk-notify-row">
                  <span class="jk-notify-label">Bunyi</span>
                  <button
                    type="button"
                    role="switch"
                    class={`jk-switch${notifyPrefs.sound ? " jk-switch-on" : ""}`}
                    aria-checked={notifyPrefs.sound ? "true" : "false"}
                    aria-label="Bunyi notifikasi"
                    disabled={!notifyPrefs.enabled}
                    onClick={toggleSound}
                  />
                </div>
                {notifyError !== undefined && <p class="jk-error-line">{notifyError}</p>}
              </div>
            )}
          </div>
        </footer>
      </aside>

      {/* Modal di luar sidebar: pada layar sempit sidebar memakai transform dan
          visibility, yang akan merusak penempatan modal fixed. */}
      <ConfirmDialog
        open={mode === "delete" && deletingSession !== undefined}
        title="Hapus sesi ini?"
        message="Tidak bisa diurungkan."
        confirmLabel="Hapus"
        busyLabel="Menghapus…"
        tone="danger"
        busy={busy}
        error={rowError}
        confirmAriaLabel={
          deletingSession === undefined ? undefined : `Konfirmasi hapus sesi ${deletingSession.title}`
        }
        onConfirm={() => {
          if (deletingSession !== undefined) void confirmDelete(deletingSession);
        }}
        onCancel={() => closeRow()}
      />
    </>
  );
}
