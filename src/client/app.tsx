import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { SessionInfo } from "../server/sessions/session-manager";
import { CommandPalette } from "./components/CommandPalette";
import { Composer } from "./components/Composer";
import { AuditPage } from "./components/AuditPage";
import { InstruksiPage } from "./components/InstruksiPage";
import { SchedulesPage } from "./components/SchedulesPage";
import { UsagePage } from "./components/UsagePage";
import { LoginScreen } from "./components/LoginScreen";
import { MemoryPage } from "./components/MemoryPage";
import { McpPage } from "./components/McpPage";
import { Panel } from "./components/Panel";
import { useReportCard } from "./components/ReportCard";
import { RecentSessions } from "./components/RecentSessions";
import { ProviderSettings } from "./components/ProviderSettings";
import { FeatureSettings } from "./components/FeatureSettings";
import { NaratorSettings } from "./components/NaratorSettings";
import { CommitStyleSettings } from "./components/CommitStyleSettings";
import { SpeechVoiceSettings } from "./components/SpeechVoiceSettings";
import { NotifyToneSettings } from "./components/NotifyToneSettings";
import { AcpAgentSettings } from "./components/AcpAgentSettings";
import { AccessSettings } from "./components/AccessSettings";
import { AppUpdateSettings } from "./components/AppUpdateSettings";
import { BudgetSettings } from "./components/BudgetSettings";
import { SandboxSettings } from "./components/SandboxSettings";
import { SdkSettings } from "./components/SdkSettings";
import { SettingsNav } from "./components/SettingsNav";
import { AppearanceSettings } from "./components/AppearanceSettings";
import { SelectionToolbar, type SelectionAction } from "./components/SelectionToolbar";
import { ReplyBar } from "./components/ReplyBar";
import { dropAttachments } from "./components/useAttachments";
import { dropSessionDrafts } from "./lib/drafts";
import { dropSessionFileEdits, startUnsavedReport } from "./lib/file-edits";
import { useAttention } from "./lib/use-attention";
import { GoalBar } from "./components/GoalBar";
import { ConfirmDialog } from "./components/ConfirmDialog";
import { SessionHeader, Topbar } from "./components/SessionHeader";
import { ShortcutHelp } from "./components/ShortcutHelp";
import { Sidebar } from "./components/Sidebar";
import { usePendingJump, type SearchHitTarget } from "./lib/pending-jump";
import { PaneResizer } from "./components/PaneResizer";
import { Timeline } from "./components/Timeline";
import { WorkspacePage } from "./components/WorkspacePage";
import {
  useHashRoute,
  useHeldPrompts,
  useInfo,
  useMemoryCounts,
  useNotifications,
  useRegistry,
  useSessions,
  useTimeline,
  useWorkspaces,
} from "./hooks";
import { createApiClient, ApiError, type HeldPrompt } from "./lib/api";
import { useVoiceMode } from "./lib/use-voice-mode";
import { providersHash } from "./lib/format";
import { Icon } from "./components/Icon";
import { canShowLogout, needsTlsWarning, type AuthStatus } from "./lib/auth";
import { buildCommands, type CommandId } from "./lib/commands";
import { contextUsage } from "./lib/context";
import {
  loadProjectView,
  shortcutSessionIds,
  subscribeProjectView,
  type ProjectViewState,
} from "./lib/project-view";
import { readNotifyPrefs, writeNotifyPrefs, type NotifyPrefs } from "./lib/notify";
import { readPanelPrefs, writePanelPrefs, type PanelTab } from "./lib/panel-prefs";
import { extractPlans } from "./lib/plans";
import { effectiveMax, effectiveMaxNarrow, panelWidth } from "./lib/panel-width";
import {
  chatFromPanel,
  chatWidth,
  wideAvailable,
  wideLayout,
} from "./lib/design-wide";
import { NARROW_VIEWPORT_QUERY, useNarrowViewport } from "./lib/pane-narrow";
import { mobileScreen, useMobile } from "./lib/mobile";
import {
  SIDEBAR_DEFAULT,
  SIDEBAR_MAX,
  SIDEBAR_MIN,
  loadSidebarWidth,
  saveSidebarWidth,
  sidebarWidth,
} from "./lib/sidebar-width";
import { loadSidebarHidden, saveSidebarHidden } from "./lib/sidebar-hidden";
import { adjacentSession, matchShortcut, targetKindOf } from "./lib/shortcuts";
import { dirtyWarning } from "./lib/worktree";
import { rewindableSeqs } from "./lib/rewind";
import { fileMention, type LineRange } from "./lib/file-mention";
import { latestSuggestion } from "./lib/suggestion";
import { TeamStrip } from "./components/TeamStrip";
import { activeChildrenOf, parentOf } from "./lib/team";
import type { GoalView } from "./lib/goal";

/**
 * Tujuan terbaru antara daftar sesi dan respons aksi terakhir. Daftar sesi
 * kalah bila lebih baru (giliran otomatis mengubah `updatedAt` terus-menerus).
 */
function freshestGoal(
  polled: GoalView | undefined,
  override: GoalView | null | undefined,
): GoalView | null | undefined {
  if (override === undefined) return polled;
  if (polled === undefined) return override;
  if (override === null) return polled;
  return override.updatedAt >= polled.updatedAt ? override : polled;
}

export function App() {
  // Respons 401 di tengah sesi mengembalikan ke layar login tanpa kehilangan draf.
  const unauthorizedRef = useRef<() => void>(() => undefined);
  const api = useMemo(
    () => createApiClient({ onUnauthorized: () => unauthorizedRef.current() }),
    [],
  );
  // Id sesi yang sedang dibuka, untuk model bawaan narator; diisi setelah rute dibaca.
  const openSessionRef = useRef<string | undefined>(undefined);
  const voiceMode = useVoiceMode({ api, sessionId: () => openSessionRef.current });
  const [auth, setAuth] = useState<AuthStatus | undefined>(undefined);
  const [loginError, setLoginError] = useState<string | undefined>(undefined);
  const [retryAfterSec, setRetryAfterSec] = useState<number | undefined>(undefined);

  const onUnauthorized = useCallback((): void => {
    setAuth((current) =>
      current === undefined || current.authenticated === false
        ? current
        : { ...current, authenticated: false },
    );
  }, []);

  useEffect(() => {
    unauthorizedRef.current = onUnauthorized;
  }, [onUnauthorized]);

  // Aplikasi desktop bertanya sebelum keluar bila ada suntingan belum disimpan.
  useEffect(startUnsavedReport, []);

  // Status autentikasi dicek saat aplikasi mulai.
  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const status = await api.getAuthStatus();
        if (!alive) return;
        setAuth(status);
      } catch {
        if (alive) setAuth({ required: false, authenticated: true });
      }
    })();
    return () => {
      alive = false;
    };
  }, [api]);

  // Status autentikasi disegarkan ulang setelah sandi dibuat atau dihapus,
  // supaya tombol "Keluar" muncul (atau hilang) sesuai keadaan terbaru.
  const refreshAuth = useCallback((): void => {
    void (async () => {
      try {
        setAuth(await api.getAuthStatus());
      } catch {
        // Status tak berubah; tombol Keluar tetap seperti sebelumnya.
      }
    })();
  }, [api]);

  const onLogin = useCallback(
    async (password: string): Promise<void> => {
      setLoginError(undefined);
      setRetryAfterSec(undefined);
      try {
        await api.login(password);
        setAuth((current) =>
          current === undefined
            ? { required: true, authenticated: true, manualLogin: true }
            : { ...current, authenticated: true },
        );
      } catch (error) {
        if (error instanceof ApiError && error.status === 429 && error.retryAfterSec !== undefined) {
          setRetryAfterSec(error.retryAfterSec);
          setLoginError("Terlalu banyak percobaan. Tunggu sebentar.");
          return;
        }
        setLoginError(
          error instanceof Error && error.message !== "" ? error.message : "gagal masuk",
        );
      }
    },
    [api],
  );

  const onLogout = useCallback((): void => {
    void (async () => {
      try {
        await api.logout();
      } catch {
        // Cookie mungkin sudah kedaluwarsa; layar login tetap ditampilkan.
      }
      setAuth((current) =>
        current === undefined ? current : { ...current, authenticated: false },
      );
    })();
  }, [api]);

  const {
    sessionId: selectedId,
    view: routeView,
    section: routeSection,
    navigateToSession: navigate,
    navigateToMemory,
    navigateToMcp,
    navigateToAudit,
    navigateToInstruksi,
    navigateToSchedules,
    navigateToUsage,
    navigateToProviders,
    navigateToWorkspaces,
  } = useHashRoute();
  const { info } = useInfo(api);
  const [notifyPrefs, setNotifyPrefs] = useState<NotifyPrefs>(() => readNotifyPrefs());
  const [projectView, setProjectView] = useState<ProjectViewState>(() => loadProjectView());
  useEffect(() => subscribeProjectView(setProjectView), []);
  const { sessions, refresh } = useSessions(api, undefined, notifyPrefs.enabled);
  // Prompt tertahan: server yang menyimpan dan mengirimnya; klien hanya memantau.
  const { held, refresh: refreshHeld } = useHeldPrompts(api, refresh);
  const { view, reload } = useRegistry(api);
  const { proposed: memoryProposed, refresh: refreshMemory } = useMemoryCounts(api, routeView);
  const { items: workspaces } = useWorkspaces(api);

  const selected = sessions.find((session) => session.id === selectedId);
  openSessionRef.current = selectedId ?? undefined;
  const timeline = useTimeline(api, selected);
  const attention = useAttention(sessions, routeView === undefined ? selectedId : undefined);
  const firstAttentionId = attention.items[0]?.session.id;

  const onOpenSession = useCallback(
    (id: string): void => {
      navigate(id);
    },
    [navigate],
  );

  // Sesi ini anak dari sesi lain beserta induknya (bila masih ada di daftar).
  const parent = selected === undefined ? undefined : parentOf(sessions, selected);
  const teamStrip =
    selected?.team?.parentId === undefined
      ? undefined
      : {
          parentTitle: parent?.title ?? "sesi induk",
          parentId: parent?.id,
          status: selected.status,
          pendingPermissions: selected.pendingPermissions,
        };

  useNotifications(sessions, notifyPrefs, onOpenSession);

  const onNotifyPrefsChange = useCallback((prefs: NotifyPrefs): void => {
    setNotifyPrefs(prefs);
    writeNotifyPrefs(prefs);
  }, []);

  const [interruptError, setInterruptError] = useState<string | undefined>(undefined);
  const [interrupting, setInterrupting] = useState(false);

  // Mode Goal: pita tujuan di atas kolom balasan.
  const [goalOverride, setGoalOverride] = useState<
    { sessionId: string; goal: GoalView | null } | undefined
  >(undefined);
  /** Id tujuan yang dikartu-result-nya sudah ditutup di klien. */
  const [goalDismissed, setGoalDismissed] = useState<string[]>([]);
  const [goalBusy, setGoalBusy] = useState(false);
  const [goalError, setGoalError] = useState<string | undefined>(undefined);

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [panelW, setPanelW] = useState(() => {
    try {
      return panelWidth.load(window.localStorage);
    } catch {
      return panelWidth.load(undefined);
    }
  });
  const [sideWidth, setSideWidth] = useState(() => {
    try {
      return loadSidebarWidth(window.localStorage);
    } catch {
      return loadSidebarWidth(undefined);
    }
  });
  // Mode lebar (kanvas desain): tidak disimpan, mulai mati tiap muat halaman.
  const [designWide, setDesignWide] = useState(false);
  // Mode fokus: kanvas mengisi seluruh jendela, baris pesan melayang di atasnya.
  const [designFocus, setDesignFocus] = useState(false);
  const [chatW, setChatW] = useState(() => {
    try {
      return chatWidth.load(window.localStorage);
    } catch {
      return chatWidth.load(undefined);
    }
  });
  const [viewportW, setViewportW] = useState(() =>
    typeof window === "undefined" ? 1280 : window.innerWidth
  );
  // Sidebar tersembunyi hanya berlaku di desktop; pilihan disimpan antar sesi.
  const [sideHidden, setSideHidden] = useState(() => {
    try {
      return loadSidebarHidden(window.localStorage);
    } catch {
      return loadSidebarHidden(undefined);
    }
  });
  const toggleSidebar = useCallback((): void => {
    setSideHidden((hidden) => {
      const next = !hidden;
      try {
        saveSidebarHidden(window.localStorage, next);
      } catch {
        // penyimpanan tidak tersedia
      }
      return next;
    });
  }, []);

  // Lebar jendela berubah: batas panel ikut menyesuaikan supaya kolom chat
  // tak pernah terlalu sempit.
  useEffect(() => {
    const onResize = (): void => setViewportW(window.innerWidth);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  // Di layar sempit panel menutupi chat, jadi tak dibuka otomatis dari
  // preferensi tersimpan; pengguna membukanya sendiri.
  const [panelOpen, setPanelOpen] = useState(
    () => readPanelPrefs().open && !window.matchMedia(NARROW_VIEWPORT_QUERY).matches,
  );
  const [panelTabRequest, setPanelTabRequest] = useState<
    { tab: PanelTab; nonce: number } | undefined
  >(undefined);
  // Permintaan lompat ke nomor urut event di timeline (dari tab Laporan).
  const [jumpRequest, setJumpRequest] = useState<
    { seq: number; nonce: number; terms?: string[] } | undefined
  >(undefined);
  // Naik terus: nonce yang terulang setelah dikosongkan tak memicu efek Timeline.
  const jumpNonceRef = useRef(0);
  // Rencana yang dibuka di tab Rencana; dokumennya tak pernah tampil di chat.
  const [planFocus, setPlanFocus] = useState<string | undefined>(undefined);
  // Id rencana yang panelnya sudah dibuka otomatis; tak dibuka lagi dua kali.
  const planOpenedRef = useRef<Set<string>>(new Set());
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [worktreeNotice, setWorktreeNotice] = useState<
    { sessionId: string; text: string } | undefined
  >(undefined);
  const previousFocusRef = useRef<Element | null>(null);
  const [promptFocusTick, setPromptFocusTick] = useState(0);
  // Teks yang ditaruh di kolom input (pesan yang dibuang saat mundur percakapan).
  const [draft, setDraft] = useState<
    | {
        sessionId: string;
        text: string;
        nonce: number;
        append?: boolean;
        mention?: boolean;
        selection?: SelectionAction;
        files?: File[];
      }
    | undefined
  >(undefined);
  const draftNonceRef = useRef(0);
  // Draf yang dipulihkan dari tahanan prompt yang dibatalkan.
  const [restoreDraft, setRestoreDraft] = useState<
    { id: string; input: HeldPrompt["input"] } | undefined
  >(undefined);
  // Folder kerja yang dipasang ke komposer beranda dari tombol grup sidebar.
  const [presetCwd, setPresetCwd] = useState<{ id: number; cwd: string } | undefined>(undefined);

  // Batas lebar panel mengikuti ruang jendela yang tersisa.
  const sempit = useNarrowViewport();
  // Ponsel: tata letak satu kolom dengan layar terpisah (sesi, chat, panel).
  const mobile = useMobile();
  // Mode lebar hanya tersedia di desktop; jendela menyempit mematikan efeknya.
  const wideMungkin = wideAvailable({ narrow: sempit, mobile });
  const wideActive = designWide && wideMungkin;
  useEffect(() => {
    if (!wideMungkin) setDesignWide(false);
  }, [wideMungkin]);
  // Fokus hanya bermakna selama mode lebar; keluar dari mode lebar mematikannya.
  const focusActive = designFocus && wideActive;
  useEffect(() => {
    if (!wideActive) setDesignFocus(false);
  }, [wideActive]);
  // Ganti sesi: fokus kanvas tidak berlaku untuk sesi lain.
  useEffect(() => {
    setDesignFocus(false);
  }, [selectedId]);
  // Sidebar dianggap tersembunyi selama mode lebar tanpa mengubah pilihan pengguna.
  const sideHiddenNow = sideHidden || wideActive;
  const sideWidthNow = wideActive ? 0 : sideWidth;
  // Panel dianggap terbuka selama mode lebar tanpa mengubah preferensi pengguna.
  const panelOpenNow = panelOpen || wideActive;
  const wide = useMemo(
    () => wideLayout({ viewport: viewportW, chat: chatW }),
    [chatW, viewportW],
  );
  const panelMax = sempit ? effectiveMaxNarrow(viewportW) : effectiveMax(viewportW, sideWidthNow);

  // Panel menyusut bila jendela mengecil, tapi nilai tersimpan pengguna tak
  // ditimpa: panelW adalah preferensi, lebar yang tampil dihitung dari
  // jepitan panelNow di bawah. Mode lebar menjepit lewat lebar chat.
  const clampPanel = useMemo(
    () => (value: number): number => {
      if (!Number.isFinite(value)) return panelWidth.spec.def;
      if (wideActive) {
        return wideLayout({ viewport: viewportW, chat: chatFromPanel(viewportW, value) }).panel;
      }
      return Math.min(panelMax, Math.max(panelWidth.spec.min, Math.round(value)));
    },
    [panelMax, viewportW, wideActive]
  );

  const panelKeyFor = useMemo(
    () => (current: number, key: string): number | undefined => {
      if (wideActive) {
        const next = chatWidth.forKey(chatFromPanel(viewportW, current), key, "ArrowRight");
        return next === undefined
          ? undefined
          : wideLayout({ viewport: viewportW, chat: next }).panel;
      }
      const next = panelWidth.forKey(current, key, "ArrowLeft");
      return next === undefined ? undefined : clampPanel(next);
    },
    [clampPanel, viewportW, wideActive]
  );

  /** Lebar panel yang benar-benar tampil; tak pernah melebihi batas efektif. */
  const panelNow = wideActive ? wide.panel : Math.min(panelW, panelMax);
  const panelMinNow = wideActive ? wide.panelMin : panelWidth.spec.min;
  const panelMaxNow = wideActive ? wide.panelMax : panelMax;
  const panelDefNow = wideActive
    ? wideLayout({ viewport: viewportW, chat: chatWidth.spec.def }).panel
    : panelWidth.spec.def;
  // Geser resizer saat mode lebar mengubah lebar chat, bukan preferensi panel.
  const onPanelWidth = useCallback(
    (width: number): void => {
      if (wideActive) {
        setChatW(chatFromPanel(viewportW, width));
        return;
      }
      setPanelW(width);
    },
    [viewportW, wideActive]
  );
  const onPanelWidthCommit = useCallback(
    (width: number): void => {
      if (wideActive) {
        const chat = chatFromPanel(viewportW, width);
        setChatW(chat);
        try {
          chatWidth.save(window.localStorage, chat);
        } catch {
          // penyimpanan tidak tersedia
        }
        return;
      }
      setPanelW(width);
      try {
        panelWidth.save(window.localStorage, width);
      } catch {
        // penyimpanan tidak tersedia
      }
    },
    [viewportW, wideActive]
  );

  // Ganti sesi: status tujuan lokal (override) tidak berlaku untuk sesi lain.
  useEffect(() => {
    setGoalOverride(undefined);
    setGoalError(undefined);
  }, [selectedId]);

  // Teks draf tidak berlaku untuk sesi lain.
  useEffect(() => {
    setDraft(undefined);
  }, [selectedId]);

  const activeProfile = view?.profiles.find((profile) => profile.id === view.activeProfileId);
  const activeProfileLabel = activeProfile?.name ?? view?.activeProfileId;

  const showingProviders = routeView === "providers";
  const settingsSection = routeSection ?? "provider";
  const showingMemory = routeView === "memory";
  const showingWorkspaces = routeView === "workspaces";
  const showingMcp = routeView === "mcp";
  const showingAudit = routeView === "audit";
  const showingInstruksi = routeView === "instruksi";
  const showingSchedules = routeView === "schedules";
  const showingUsage = routeView === "usage";

  const waiting = sessions.reduce((total, session) => total + session.pendingPermissions, 0);

  useEffect(() => {
    const base = showingProviders
      ? "Provider · Jejak"
      : showingMemory
        ? "Memory · Jejak"
        : showingWorkspaces
          ? "Workspace · Jejak"
          : showingMcp
            ? "Server MCP · Jejak"
            : showingAudit
              ? "Log audit · Jejak"
              : showingInstruksi
                ? "Instruksi · Jejak"
                : showingSchedules
                  ? "Jadwal · Jejak"
                  : showingUsage
                    ? "Pemakaian · Jejak"
                    : selected !== undefined
                      ? `${selected.title} · Jejak`
                      : "Jejak";
    document.title = waiting > 0 ? `(${waiting}) ${base}` : base;
  }, [selected, showingProviders, showingMemory, showingWorkspaces, showingMcp, showingAudit, showingInstruksi, showingSchedules, showingUsage, waiting]);

  // Pindah halaman menutup laci sidebar (tampilan sempit).
  useEffect(() => {
    setDrawerOpen(false);
  }, [selectedId, routeView]);

  const openDrawer = useCallback((): void => setDrawerOpen(true), []);
  const closeDrawer = useCallback((): void => setDrawerOpen(false), []);
  const openPalette = useCallback((): void => {
    previousFocusRef.current = document.activeElement;
    setPaletteOpen(true);
  }, []);

  const onPanelOpenChange = useCallback((open: boolean): void => {
    // Mode lebar: menutup panel berarti keluar dari mode lebar saja.
    if (wideActive && !open) {
      setDesignWide(false);
      return;
    }
    setPanelOpen(open);
    writePanelPrefs({ open });
  }, [wideActive]);

  // Kutipan wiki ditempel ke kolom pesan; tidak ada yang dikirim otomatis.
  const onQuote = useCallback(
    (text: string): void => {
      if (selected === undefined) return;
      draftNonceRef.current += 1;
      setDraft({
        sessionId: selected.id,
        text,
        nonce: draftNonceRef.current,
        append: true,
      });
    },
    [selected],
  );
  // Teks yang diblok di percakapan: masuk kolom balasan, tidak dikirim otomatis.
  const onSelectionAction = useCallback(
    (selection: SelectionAction, text: string): void => {
      if (selected === undefined) return;
      draftNonceRef.current += 1;
      setDraft({ sessionId: selected.id, text, nonce: draftNonceRef.current, selection });
    },
    [selected],
  );
  // "Tambah ke konteks": referensi berkas ditaruh di kolom pesan, tanpa kirim.
  const onAddContext = useCallback(
    (path: string, repo?: string, lines?: LineRange): void => {
      if (selected === undefined) return;
      draftNonceRef.current += 1;
      setDraft({
        sessionId: selected.id,
        text: fileMention(path, repo, lines),
        nonce: draftNonceRef.current,
        mention: true,
      });
    },
    [selected],
  );
  // Berkas dari panel (mis. tangkapan layar Android) jadi lampiran, tanpa kirim.
  const onAttach = useCallback(
    (files: File[]): void => {
      if (selected === undefined) return;
      draftNonceRef.current += 1;
      setDraft({ sessionId: selected.id, text: "", nonce: draftNonceRef.current, files });
    },
    [selected],
  );
  const togglePanel = useCallback((): void => {
    // Mode lebar: tombol panel menutup mode lebar, preferensi panel tak disentuh.
    if (wideActive) {
      setDesignWide(false);
      return;
    }
    const next = !panelOpen;
    setPanelOpen(next);
    writePanelPrefs({ open: next });
  }, [panelOpen, wideActive]);

  // Ponsel: panel tampil layar penuh, jadi tombol Back menutupnya. Satu entri
  // riwayat ditambah saat panel dibuka; desktop tak menyentuh history.
  const panelHistoryRef = useRef(false);
  useEffect(() => {
    if (!mobile) return;
    if (panelOpen) {
      if (!panelHistoryRef.current) {
        panelHistoryRef.current = true;
        window.history.pushState({ jkPanel: true }, "");
      }
    } else if (panelHistoryRef.current) {
      panelHistoryRef.current = false;
      window.history.back();
    }
  }, [mobile, panelOpen]);

  useEffect(() => {
    if (!mobile) return;
    const onPop = (): void => {
      if (!panelHistoryRef.current) return;
      panelHistoryRef.current = false;
      setPanelOpen(false);
      writePanelPrefs({ open: false });
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [mobile]);

  // Palette "Buka panel Git": buka panel lalu minta tab Git; preferensi ikut disimpan.
  const openGitPanel = useCallback((): void => {
    setPanelOpen(true);
    writePanelPrefs({ open: true, tab: "git" });
    setPanelTabRequest((current) => ({ tab: "git", nonce: (current?.nonce ?? 0) + 1 }));
  }, []);

  // Palette "Buka tab Rahasia": pola sama dengan tab Git.
  const openSecretsTab = useCallback((): void => {
    setPanelOpen(true);
    writePanelPrefs({ open: true, tab: "rahasia" });
    setPanelTabRequest((current) => ({ tab: "rahasia", nonce: (current?.nonce ?? 0) + 1 }));
  }, []);

  // Mode lebar dari tab Desain atau palet: membuka juga meminta tab Desain.
  const openDesignWide = useCallback((on: boolean): void => {
    setDesignWide(on);
    if (!on) return;
    // Panel dianggap terbuka selama mode lebar; preferensi panel tak diubah.
    setPanelTabRequest((current) => ({ tab: "design", nonce: (current?.nonce ?? 0) + 1 }));
  }, []);

  // Buka tab Rencana pada sebuah rencana (dari kartu ringkas di chat).
  const openPlanTab = useCallback((id: string): void => {
    setPlanFocus(id);
    setPanelOpen(true);
    writePanelPrefs({ open: true, tab: "plan" });
    setPanelTabRequest((current) => ({ tab: "plan", nonce: (current?.nonce ?? 0) + 1 }));
  }, []);

  // Buka tab Samping setelah pertanyaan `/btw` dikirim dari kolom pesan.
  const openAsideTab = useCallback((): void => {
    setPanelOpen(true);
    writePanelPrefs({ open: true, tab: "aside" });
    setPanelTabRequest((current) => ({ tab: "aside", nonce: (current?.nonce ?? 0) + 1 }));
  }, []);

  // Buka tab Laporan dari kartu ringkas di chat.
  const openReportTab = useCallback((): void => {
    setPanelOpen(true);
    writePanelPrefs({ open: true, tab: "report" });
    setPanelTabRequest((current) => ({ tab: "report", nonce: (current?.nonce ?? 0) + 1 }));
  }, []);

  // Lompat ke bukti di timeline dari tab Laporan; di layar sempit tutup panel dulu.
  const onJumpToSeq = useCallback(
    (seq: number): void => {
      if (sempit) onPanelOpenChange(false);
      setJumpRequest({ seq, nonce: ++jumpNonceRef.current });
    },
    [sempit, onPanelOpenChange],
  );

  // Pindah sesi: rencana yang difokuskan dan permintaan lompat tak berlaku untuk sesi lain.
  useEffect(() => {
    setPlanFocus(undefined);
    setJumpRequest(undefined);
  }, [selectedId]);

  const openPendingHit = usePendingJump(selectedId, timeline, (hit) =>
    setJumpRequest({ seq: hit.seq, terms: hit.terms, nonce: ++jumpNonceRef.current }),
  );

  // Rencana baru yang menunggu keputusan membuka panel Rencana; sekali per id
  // saja, jadi panel tak reopened setelah pengguna menutupnya.
  const pendingPlanIds = useMemo(
    () =>
      extractPlans(timeline.items ?? [])
        .filter((entry) => entry.status === "menunggu")
        .map((entry) => entry.id),
    [timeline.items],
  );
  const pendingPlanKey = pendingPlanIds.join(",");
  useEffect(() => {
    if (pendingPlanKey === "") return;
    const baru = pendingPlanKey
      .split(",")
      .filter((id) => !planOpenedRef.current.has(id));
    if (baru.length === 0) return;
    let terakhir: string | undefined;
    for (const id of baru) {
      planOpenedRef.current.add(id);
      terakhir = id;
    }
    if (terakhir === undefined) return;
    openPlanTab(terakhir);
  }, [pendingPlanKey, openPlanTab]);

  const onSaved = useCallback((): void => {
    void reload();
  }, [reload]);

  // Keyboard shortcuts global (Ctrl/Cmd+K, ?, /, n, p, Alt↑↓).
  // Saat overlay terbuka, tombol ditangani komponen overlay itu sendiri.
  useEffect(() => {
    if (paletteOpen || helpOpen) return;

    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.defaultPrevented) return;

      const targetKind = targetKindOf(event.target);
      const action = matchShortcut({
        key: event.key,
        ctrlKey: event.ctrlKey,
        metaKey: event.metaKey,
        altKey: event.altKey,
        shiftKey: event.shiftKey,
        isComposing: event.isComposing,
        targetKind,
      });
      if (action === undefined || action === "escape") return;

      if (action === "palette") {
        // Selalu cegah perilaku bawaan, termasuk saat fokus di kolom teks.
        event.preventDefault();
        previousFocusRef.current = document.activeElement;
        setPaletteOpen(true);
        return;
      }

      if (action === "help") {
        event.preventDefault();
        setHelpOpen(true);
        return;
      }

      if (action === "search") {
        // Input pencarian hanya ada saat sidebar punya sesi.
        const search = document.getElementById("jk-session-search");
        if (search === null) return;
        event.preventDefault();
        (search as HTMLInputElement).focus();
        return;
      }

      if (action === "new-session") {
        event.preventDefault();
        setPromptFocusTick(tick => tick + 1);
        navigate();
        return;
      }

      if (action === "attention") {
        if (firstAttentionId === undefined) return;
        event.preventDefault();
        navigate(firstAttentionId);
        return;
      }

      if (action === "toggle-panel") {
        if (selected === undefined) return;
        event.preventDefault();
        togglePanel();
        return;
      }

      // Pintasan alat panel: buka panel bila tertutup lalu pilih tab itu.
      if (
        action === "panel-changes" ||
        action === "panel-files" ||
        action === "panel-browser" ||
        action === "panel-terminal"
      ) {
        if (selected === undefined) return;
        // Ctrl+J di dalam terminal adalah line feed milik shell; biarkan lewat.
        if (
          action === "panel-terminal" &&
          event.target instanceof Element &&
          event.target.closest(".jk-terminal") !== null
        ) {
          return;
        }
        event.preventDefault();
        const tab: PanelTab =
          action === "panel-changes"
            ? "changes"
            : action === "panel-files"
              ? "files"
              : action === "panel-browser"
                ? "browser"
                : "terminal";
        setPanelOpen(true);
        writePanelPrefs({ open: true, tab });
        setPanelTabRequest((current) => ({ tab, nonce: (current?.nonce ?? 0) + 1 }));
        return;
      }

      if (action === "toggle-sidebar") {
        // Di ponsel sidebar berupa laci; pintasan ini hanya untuk desktop.
        if (mobile) return;
        event.preventDefault();
        toggleSidebar();
        return;
      }

      if (action === "prev-session" || action === "next-session") {
        event.preventDefault();
        // Urutan sama dengan daftar sidebar: per folder, terbaru dulu;
        // proyek tersembunyi dan terlipat dilewati.
        const ids = shortcutSessionIds(sessions, projectView);
        const next = adjacentSession(ids, selectedId, action === "next-session" ? "next" : "prev");
        if (next !== undefined) navigate(next);
      }
    };

    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [
    firstAttentionId,
    helpOpen,
    mobile,
    navigate,
    paletteOpen,
    projectView,
    selected,
    selectedId,
    sessions,
    togglePanel,
    toggleSidebar,
  ]);

  // Fokus ke textarea tugas setelah "Sesi baru" lewat pintasan.
  const handledPromptFocusRef = useRef(0);
  useEffect(() => {
    if (promptFocusTick === 0 || handledPromptFocusRef.current === promptFocusTick) return;
    if (routeView !== undefined || selected !== undefined) return;
    handledPromptFocusRef.current = promptFocusTick;
    const prompt = document.getElementById("jk-prompt");
    if (prompt !== null) (prompt as HTMLTextAreaElement).focus();
  }, [promptFocusTick, routeView, selected, selectedId]);

  // Peringatan perubahan folder asli hanya untuk sesi yang baru dibuat; hilang saat pindah sesi.
  useEffect(() => {
    setWorktreeNotice((current) =>
      current !== undefined && current.sessionId !== selectedId ? undefined : current,
    );
  }, [selectedId]);

  const closePalette = useCallback((): void => {
    setPaletteOpen(false);
    const focused = previousFocusRef.current;
    previousFocusRef.current = null;
    if (focused instanceof HTMLElement) focused.focus();
  }, []);

  const runCommand = useCallback(
    (run: CommandId | { session: string }): void => {
      if (typeof run === "object") {
        navigate(run.session);
        return;
      }
      switch (run) {
        case "new-session":
          setPromptFocusTick(tick => tick + 1);
          navigate(undefined);
          return;
        case "open-attention":
          if (firstAttentionId !== undefined) navigate(firstAttentionId);
          return;
        case "open-workspace":
          navigateToWorkspaces();
          return;
        case "open-mcp":
          navigateToMcp();
          return;
        case "open-audit":
          navigateToAudit();
          return;
        case "open-instruksi":
          navigateToInstruksi();
          return;
        case "open-schedules":
          navigateToSchedules();
          return;
        case "open-usage":
          navigateToUsage();
          return;
        case "open-memory":
          navigateToMemory();
          return;
        case "open-providers":
          navigateToProviders();
          return;
        case "toggle-panel":
          togglePanel();
          return;
        case "toggle-sidebar":
          // Mode lebar: sidebar tersembunyi; aksi ini keluar dari mode lebar
          // agar preferensi sidebar tak berubah diam-diam.
          if (wideActive) setDesignWide(false);
          else if (!mobile) toggleSidebar();
          return;
        case "toggle-design-wide":
          if (wideMungkin) openDesignWide(!wideActive);
          return;
        case "open-git":
          openGitPanel();
          return;
        case "open-secrets-tab":
          openSecretsTab();
          return;
        case "focus-search":
          document.getElementById("jk-session-search")?.focus();
          return;
        case "show-shortcuts":
          setHelpOpen(true);
          return;
        case "compact":
          if (selected !== undefined && selected.status !== "berjalan") {
            void api.sendMessage(selected.id, "/compact").then(() => refresh()).catch(() => undefined);
          }
          return;
      }
    },
    [api, firstAttentionId, mobile, wideMungkin, wideActive, selected, refresh, navigate, navigateToMcp, navigateToMemory, navigateToProviders, navigateToWorkspaces, navigateToAudit, navigateToInstruksi, navigateToSchedules, navigateToUsage, openGitPanel, openSecretsTab, openDesignWide, togglePanel, toggleSidebar],
  );

  const commands = useMemo(
    () =>
      buildCommands({
        sessions,
        hasSession: selected !== undefined,
        panelOpen,
        designWide: wideActive,
        wideAvailable: wideMungkin,
      }),
    [panelOpen, selected, sessions, wideActive, wideMungkin],
  );

  const onSelect = useCallback(
    (id: string): void => {
      navigate(id);
    },
    [navigate],
  );

  const searchSessions = useCallback(
    (query: string, signal: AbortSignal) => api.searchSessions(query, signal),
    [api],
  );

  const onOpenHit = useCallback(
    (hit: SearchHitTarget): void => {
      openPendingHit(hit);
      setDrawerOpen(false);
      // Di layar sempit panel menutupi chat.
      if (sempit) onPanelOpenChange(false);
      navigate(hit.sessionId);
    },
    [navigate, sempit, onPanelOpenChange, openPendingHit],
  );

  const onNew = useCallback((): void => {
    navigate();
  }, [navigate]);

  // Sesi baru di folder grup sidebar: beranda dengan folder kerja terisi.
  const onNewInFolder = useCallback(
    (cwd: string): void => {
      setPresetCwd({ id: Date.now(), cwd });
      navigate();
    },
    [navigate],
  );

  const onCreated = useCallback(
    (session: SessionInfo): void => {
      const warning = dirtyWarning(session.dirtyInSource);
      setWorktreeNotice(
        warning === undefined ? undefined : { sessionId: session.id, text: warning },
      );
      // Draf yang dipulihkan sudah dipakai; jangan restoration lagi.
      setRestoreDraft(undefined);
      void (async () => {
        await refresh();
        navigate(session.id);
      })();
    },
    [navigate, refresh],
  );

  // Batalkan tahanan: isinya dipulihkan jadi draf di komposer.
  const onCancelHeld = useCallback(
    async (id: string): Promise<void> => {
      try {
        const cancelled = await api.cancelHeld(id);
        setRestoreDraft({ id: cancelled.id, input: cancelled.input });
        // Komposer hanya tampil di beranda; ke sana supaya draf kelihatan.
        navigate();
      } catch {
        // Gagal membatalkan; daftar tahanan dimuat ulang oleh polling.
      }
      void refreshHeld();
    },
    [api, navigate, refreshHeld],
  );

  // Tutup kartu tahanan yang tak menunggu apa pun.
  const onDismissHeld = useCallback(
    (id: string): void => {
      void (async () => {
        try {
          await api.dismissHeld(id);
        } catch {
          // Kartu tetap ada sampai polling berikutnya.
        }
        void refreshHeld();
      })();
    },
    [api, refreshHeld],
  );

  // Prompt berhasil ditahan: muat ulang daftar tahanan.
  const onHeld = useCallback((): void => {
    void refreshHeld();
  }, [refreshHeld]);

  /** Sesi yang sedang berjalan; bisa dipilih sebagai sesi yang ditunggu. */
  const runningSessions = useMemo(
    () =>
      sessions
        .filter((session) => session.status === "berjalan")
        .map((session) => ({ id: session.id, title: session.title })),
    [sessions],
  );

  const onRenameSession = useCallback(
    async (id: string, title: string): Promise<void> => {
      await api.renameSession(id, title);
      await refresh();
    },
    [api, refresh],
  );

  const onArchiveSession = useCallback(
    async (id: string, archived: boolean): Promise<void> => {
      await api.archiveSession(id, archived);
      if (archived) {
        dropSessionDrafts(id);
        dropSessionFileEdits(id);
        dropAttachments(id);
      }
      await refresh();
      if (archived && id === selectedId) navigate();
    },
    [api, navigate, refresh, selectedId],
  );

  const onDeleteSession = useCallback(
    async (id: string): Promise<void> => {
      await api.deleteSession(id);
      dropSessionDrafts(id);
      dropSessionFileEdits(id);
      dropAttachments(id);
      await refresh();
      if (id === selectedId) navigate();
    },
    [api, navigate, refresh, selectedId],
  );

  const interruptId = selected?.id;
  // Menunggu jawaban "hentikan juga anak aktif?" pada sesi induk.
  const [stopAsk, setStopAsk] = useState(false);
  const onInterrupt = useCallback(
    (includeChildren = false): void => {
      if (interruptId === undefined) return;
      const targetId = interruptId;
      setInterrupting(true);
      setInterruptError(undefined);
      void (async () => {
        try {
          const aktif = includeChildren ? activeChildrenOf(sessions, targetId) : [];
          for (const child of aktif) {
            try {
              await api.interruptSession(child.id);
            } catch {
              // Anak bisa saja sudah selesai; induk tetap dihentikan.
            }
          }
          await api.interruptSession(targetId);
          await refresh();
        } catch (error) {
          const message = error instanceof Error ? error.message : "gagal menghentikan sesi";
          setInterruptError(message);
        } finally {
          setInterrupting(false);
        }
      })();
    },
    [api, interruptId, refresh, sessions],
  );
  // Hentikan giliran induk: tanya dulu bila ada anak yang masih berjalan.
  const onStopParent = useCallback((): void => {
    if (interruptId === undefined) return;
    if (activeChildrenOf(sessions, interruptId).length > 0) {
      setStopAsk(true);
      return;
    }
    onInterrupt();
  }, [interruptId, onInterrupt, sessions]);
  const aktifHentikan = interruptId === undefined ? 0 : activeChildrenOf(sessions, interruptId).length;

  // Aksi pita Goal: jeda, lanjut, atau hentikan tujuan.
  const goalAction = async (action: "pause" | "resume" | "stop"): Promise<void> => {
    if (selected === undefined || goalBusy) return;
    setGoalBusy(true);
    setGoalError(undefined);
    try {
      const result =
        action === "pause"
          ? await api.pauseGoal(selected.id)
          : action === "resume"
            ? await api.resumeGoal(selected.id)
            : await api.stopGoal(selected.id);
      setGoalOverride({ sessionId: selected.id, goal: result.goal });
      void refresh();
    } catch (caught) {
      setGoalError(
        caught instanceof ApiError ? caught.message : "gagal mengubah tujuan",
      );
    } finally {
      setGoalBusy(false);
    }
  };

  const sessionGoal = freshestGoal(
    selected?.goal,
    goalOverride !== undefined && goalOverride.sessionId === selectedId
      ? goalOverride.goal
      : undefined,
  );
  const goalVisible =
    sessionGoal !== undefined && sessionGoal !== null && !goalDismissed.includes(sessionGoal.id);

  // Lanjutkan sesi yang terputus karena aplikasi berhenti.
  const onContinue = useCallback(async (): Promise<void> => {
    if (selected === undefined) return;
    await api.continueSession(selected.id);
    void refresh();
  }, [api, refresh, selected]);

  const onDecide = useCallback(
    async (
      requestId: string,
      decision: "allow" | "deny",
      message?: string,
      answers?: Record<string, string>,
    ): Promise<void> => {
      if (interruptId === undefined) return;
      await api.decidePermission(interruptId, requestId, decision, message, answers);
      void refresh();
    },
    [api, interruptId, refresh],
  );

  const headerError = selected !== undefined ? interruptError : undefined;

  // Mundur percakapan: buang pesan dan sesudahnya, lalu taruh teksnya di input.
  const rewindable = useMemo(
    () => rewindableSeqs(timeline.events ?? []),
    [timeline.events],
  );
  // Saran prompt terakhir; chipnya tampil di atas komposer balasan.
  const suggestion = useMemo(
    () => latestSuggestion(timeline.events ?? []),
    [timeline.events],
  );
  // Sesi berjalan menurut aliran event (lebih cepat daripada polling); andal
  // hanya bila sambungan sehat.
  const liveRunning =
    timeline.connection === "galat" ? undefined : timeline.status === "berjalan";
  const { data: reportCard, setReport } = useReportCard(
    api,
    selected?.id,
    timeline.items,
    (timeline.status ?? selected?.status) === "berjalan",
  );
  const reloadTimeline = timeline.reload;
  const onRewind = useCallback(
    async (seq: number): Promise<void> => {
      if (selected === undefined) return;
      const result = await api.rewindConversation(selected.id, seq);
      reloadTimeline();
      draftNonceRef.current += 1;
      setDraft({
        sessionId: selected.id,
        text: result.text,
        nonce: draftNonceRef.current,
      });
      void refresh();
    },
    [api, refresh, reloadTimeline, selected],
  );
  const recentCwds = useMemo(() => {
    const seen: string[] = [];
    for (const session of sessions) {
      if (!seen.includes(session.cwd)) seen.push(session.cwd);
    }
    return seen;
  }, [sessions]);

  const memoryProjects = useMemo(() => {
    const seen = [...recentCwds];
    const cwd = info?.cwd;
    if (cwd !== undefined && cwd !== "" && !seen.includes(cwd)) seen.unshift(cwd);
    return seen;
  }, [info?.cwd, recentCwds]);

  const onMemoryChanged = useCallback((): void => {
    void refreshMemory();
  }, [refreshMemory]);

  const mainClass = `${
    showingProviders ||
    showingMemory ||
    showingWorkspaces ||
    showingMcp ||
    showingAudit ||
    showingInstruksi ||
    showingUsage ||
    selected !== undefined
      ? "jk-main"
      : "jk-main jk-main-home"
  }${focusActive ? " is-design-focus" : ""}`;

  // Ponsel: satu kolom dengan layar terpisah (daftar sesi, chat, panel).
  const screen = mobileScreen({
    mobile,
    hasSession: selected !== undefined,
    hasPage:
      showingProviders ||
      showingMemory ||
      showingWorkspaces ||
      showingMcp ||
      showingAudit ||
      showingInstruksi ||
      showingSchedules ||
      showingUsage,
  });
  const showingHome = screen === "sesi";

  // Tanpa TLS di luar loopback, kata sandi dan cookie berjalan sebagai teks biasa.
  const tlsWarning = useMemo(() => {
    if (auth?.required !== true) return false;
    if (typeof window === "undefined") return false;
    return needsTlsWarning(window.location.protocol, window.location.hostname);
  }, [auth]);

  // Auth aktif tapi belum masuk: layar login penuh, draf tetap tersimpan di state.
  if (auth !== undefined && auth.required && !auth.authenticated) {
    return (
      <div class="jk-app jk-app-login">
        <LoginScreen
          error={loginError}
          retryAfterSec={retryAfterSec}
          onLogin={onLogin}
        />
      </div>
    );
  }

  return (
    <div
      class={`jk-app${drawerOpen ? " jk-drawer-open" : ""}${sideHiddenNow && !mobile ? " jk-app-side-hidden" : ""}`}
      data-mobile={mobile ? "1" : undefined}
      style={{ "--side-w": `${sideWidthNow}px` }}
    >
      <Sidebar
        info={info}
        sessions={sessions}
        selectedId={
          showingProviders || showingMemory || showingWorkspaces || showingMcp || showingAudit || showingInstruksi || showingSchedules || showingUsage
            ? undefined
            : selectedId
        }
        onSelect={onSelect}
        searchSessions={searchSessions}
        onOpenHit={onOpenHit}
        onNew={onNew}
        onNewInFolder={onNewInFolder}
        onClose={closeDrawer}
        activeProfileLabel={activeProfileLabel}
        providersActive={showingProviders}
        memoryActive={showingMemory}
        workspacesActive={showingWorkspaces}
        mcpActive={showingMcp}
        auditActive={showingAudit}
        instruksiActive={showingInstruksi}
        schedulesActive={showingSchedules}
        usageActive={showingUsage}
        memoryProposed={memoryProposed}
        held={held}
        attention={attention.items}
        onMarkRead={attention.markAllRead}
        onCancelHeld={(id) => void onCancelHeld(id)}
        onDismissHeld={onDismissHeld}
        onRename={onRenameSession}
        onArchive={onArchiveSession}
        onDelete={onDeleteSession}
        notifyPrefs={notifyPrefs}
        onNotifyPrefsChange={onNotifyPrefsChange}
        onOpenPalette={openPalette}
        authRequired={canShowLogout(auth)}
        onLogout={onLogout}
        onHideSidebar={mobile ? undefined : toggleSidebar}
      />
      <div class="jk-scrim" onClick={closeDrawer} aria-hidden="true" />
      {!mobile && !sideHiddenNow && (
        <PaneResizer
          width={sideWidth}
          min={SIDEBAR_MIN}
          max={SIDEBAR_MAX}
          def={SIDEBAR_DEFAULT}
          label="Lebar sidebar"
          edge="end"
          style={{ left: `${sideWidth - 3}px` }}
          clamp={sidebarWidth.clamp}
          keyFor={(current, key) => sidebarWidth.forKey(current, key, "ArrowRight")}
          onChange={setSideWidth}
          onCommit={(width) => {
            setSideWidth(width);
            try {
              saveSidebarWidth(window.localStorage, width);
            } catch {
              // penyimpanan tidak tersedia
            }
          }}
        />
      )}

      <main class={mainClass}>
        {sideHiddenNow && !mobile && (
          <button
            type="button"
            class="jk-icon-btn jk-side-reveal"
            aria-label="Tampilkan sidebar"
            title="Tampilkan sidebar"
            onClick={() => {
              if (wideActive) {
                setDesignWide(false);
                return;
              }
              toggleSidebar();
            }}
          >
            <Icon name="sidebar" />
          </button>
        )}
        {tlsWarning && (
          <p class="jk-auth-banner" role="status">
            Tanpa HTTPS: kata sandi dan cookie sesi dikirim sebagai teks biasa di jaringan.
          </p>
        )}
        {showingProviders ? (
          <>
            <Topbar onMenu={openDrawer} />
            <div class="jk-page">
              <div class="jk-settings">
                <SettingsNav section={settingsSection} />
                {settingsSection === "provider" ? (
                  <ProviderSettings api={api} onSaved={onSaved} />
                ) : settingsSection === "keamanan" ? (
                  <>
                    <SandboxSettings api={api} />
                    <AccessSettings api={api} onAuthChanged={refreshAuth} />
                  </>
                ) : settingsSection === "biaya" ? (
                  <BudgetSettings api={api} />
                ) : settingsSection === "fitur" ? (
                  <>
                    <FeatureSettings api={api} />
                    <NaratorSettings api={api} registry={view} />
                    <CommitStyleSettings api={api} />
                    <SpeechVoiceSettings />
                    <NotifyToneSettings />
                    <AcpAgentSettings api={api} />
                  </>
                ) : settingsSection === "tampilan" ? (
                  <AppearanceSettings />
                ) : (
                  <>
                    <AppUpdateSettings sessions={sessions} />
                    <SdkSettings api={api} />
                  </>
                )}
              </div>
            </div>
          </>
        ) : showingMemory ? (
          <>
            <Topbar onMenu={openDrawer} />
            <div class="jk-page">
              <MemoryPage api={api} projects={memoryProjects} onChanged={onMemoryChanged} />
            </div>
          </>
        ) : showingWorkspaces ? (
          <>
            <Topbar onMenu={openDrawer} />
            <div class="jk-page">
              <WorkspacePage api={api} projects={memoryProjects} />
            </div>
          </>
        ) : showingMcp ? (
          <>
            <Topbar onMenu={openDrawer} />
            <div class="jk-page">
              <McpPage api={api} />
            </div>
          </>
        ) : showingAudit ? (
          <>
            <Topbar onMenu={openDrawer} />
            <div class="jk-page">
              <AuditPage api={api} sessions={sessions} />
            </div>
          </>
        ) : showingInstruksi ? (
          <>
            <Topbar onMenu={openDrawer} />
            <div class="jk-page">
              <InstruksiPage api={api} sessions={sessions} defaultCwd={info?.cwd} />
            </div>
          </>
        ) : showingSchedules ? (
          <>
            <Topbar onMenu={openDrawer} />
            <div class="jk-page">
              <SchedulesPage
                api={api}
                defaultCwd={info?.cwd}
                recentCwds={recentCwds}
              />
            </div>
          </>
        ) : showingUsage ? (
          <>
            <Topbar onMenu={openDrawer} />
            <div class="jk-page">
              <UsagePage api={api} sessions={sessions} />
            </div>
          </>
        ) : selected !== undefined ? (
          <>
            <SessionHeader
              session={selected}
              status={timeline.status ?? selected.status}
              onMenu={openDrawer}
              mobile={mobile}
              onBack={onNew}
              panelOpen={panelOpenNow}
              onTogglePanel={togglePanel}
              error={headerError}
            />
            <div class={`jk-main-body${focusActive ? " is-design-focus" : ""}`}>
              <div class="jk-main-col">
                {worktreeNotice !== undefined && worktreeNotice.sessionId === selected.id && (
                  <div class="jk-worktree-notice" role="status">
                    <span>{worktreeNotice.text}</span>
                    <button
                      type="button"
                      class="jk-link-btn"
                      aria-label="Tutup peringatan worktree"
                      onClick={() => setWorktreeNotice(undefined)}
                    >
                      Tutup
                    </button>
                  </div>
                )}
                {teamStrip !== undefined && (
                  <TeamStrip
                    parentTitle={teamStrip.parentTitle}
                    {...(teamStrip.parentId === undefined ? {} : { parentId: teamStrip.parentId })}
                    status={teamStrip.status}
                    pendingPermissions={teamStrip.pendingPermissions}
                    onOpenParent={onSelect}
                  />
                )}
                <Timeline
                  items={timeline.items}
                  connection={timeline.connection}
                  running={selected.status === "berjalan"}
                  sandboxed={selected.sandbox === "standar"}
                  cwd={selected.cwd}
                  sessionId={selected.id}
                  onDecide={onDecide}
                  rewindableSeqs={rewindable}
                  onRewind={onRewind}
                  onOpenPlan={openPlanTab}
                  canContinue={selected.canContinue === true}
                  onContinue={onContinue}
                  onOpenSession={onSelect}
                  reportCard={reportCard}
                  onOpenReport={openReportTab}
                  jumpRequest={jumpRequest}
                  startedAt={Date.parse(selected.createdAt)}
                />
                {goalVisible && sessionGoal !== undefined && sessionGoal !== null && (
                  <div class="jk-goal-slot">
                    <GoalBar
                      goal={sessionGoal}
                      busy={goalBusy}
                      permissionMode={selected.permissionMode}
                      onPause={() => void goalAction("pause")}
                      onResume={() => void goalAction("resume")}
                      onStop={() => void goalAction("stop")}
                      onDismiss={() =>
                        setGoalDismissed((list) =>
                          list.includes(sessionGoal.id) ? list : [...list, sessionGoal.id],
                        )
                      }
                    />
                    {goalError !== undefined && (
                      <p class="jk-error-line jk-goal-error" role="alert">
                        {goalError}
                      </p>
                    )}
                  </div>
                )}
                <SelectionToolbar
                  key={`blok-${selected.id}`}
                  within=".jk-timeline-scroll"
                  aside={selected.harness === undefined}
                  onAction={onSelectionAction}
                />
                <ReplyBar
                  key={selected.id}
                  api={api}
                  session={selected}
                  refresh={refresh}
                  context={contextUsage(timeline.context)}
                  registry={view}
                  draft={draft !== undefined && draft.sessionId === selected.id ? draft : undefined}
                  suggestion={suggestion}
                  liveRunning={liveRunning}
                  onGoalChanged={(goal) =>
                    setGoalOverride({ sessionId: selected.id, goal })
                  }
                  onInterrupt={onStopParent}
                  interrupting={interrupting}
                  onOpenAside={openAsideTab}
                  voiceMode={voiceMode}
                />
              </div>
              {panelOpenNow && (
                <Panel
                  key={selected.id}
                  api={api}
                  sessionId={selected.id}
                  session={selected}
                  eventCount={selected.eventCount}
                  status={timeline.status ?? selected.status}
                  timelineItems={timeline.items}
                  timelineEvents={timeline.events}
                  open={panelOpenNow}
                  onOpenChange={onPanelOpenChange}
                  focusedPlanId={planFocus}
                  onDecide={onDecide}
                  tabRequest={panelTabRequest}
                  onSessionChanged={() => void refresh()}
                  onQuote={onQuote}
                  onAddContext={onAddContext}
                  onAttach={onAttach}
                  width={focusActive ? undefined : panelNow}
                  wide={wideActive}
                  onWideChange={openDesignWide}
                  focus={focusActive}
                  onFocusChange={setDesignFocus}
                  sessions={sessions}
                  onOpenSession={onSelect}
                  onReport={setReport}
                  onJumpToSeq={onJumpToSeq}
                />
              )}
              {panelOpenNow && !sempit && !focusActive && (
                <PaneResizer
                  width={panelNow}
                  min={panelMinNow}
                  max={panelMaxNow}
                  def={panelDefNow}
                  label="Lebar panel"
                  edge="start"
                  style={{ right: `${panelNow - 3}px` }}
                  clamp={clampPanel}
                  keyFor={panelKeyFor}
                  onChange={onPanelWidth}
                  onCommit={onPanelWidthCommit}
                />
              )}
            </div>
          </>
        ) : (
          <>
            {showingHome ? (
              <header class="jk-mobile-top">
                <h1 class="jk-mobile-brand">Jejak</h1>
                <a
                  class="jk-icon-btn jk-mobile-settings"
                  href={providersHash()}
                  aria-label="Pengaturan"
                  title="Pengaturan"
                >
                  <Icon name="gear" />
                </a>
              </header>
            ) : (
              <Topbar onMenu={openDrawer} />
            )}
            <section
              class={`jk-home${showingHome ? " jk-home-mobile" : ""}`}
              aria-labelledby={showingHome ? undefined : "jk-greeting"}
            >
              {!showingHome && (
                <h2 id="jk-greeting" class="jk-greeting">
                  Mau mengerjakan apa hari ini?
                </h2>
              )}
              <div class="jk-home-wrap">
                <Composer
                  api={api}
                  defaultCwd={info?.cwd}
                  registry={view}
                  recentCwds={recentCwds}
                  workspaces={workspaces}
                  onCreated={onCreated}
                  runningSessions={runningSessions}
                  onHeld={onHeld}
                  restoreDraft={restoreDraft}
                  presetCwd={presetCwd}
                  mobile={showingHome}
                  voiceMode={voiceMode}
                />
              </div>
              <RecentSessions
                sessions={sessions}
                variant={showingHome ? "mobile" : "home"}
                projectView={projectView}
                attention={attention.items}
              />
            </section>
          </>
        )}
      </main>

      {paletteOpen && (
        <CommandPalette commands={commands} onRun={runCommand} onClose={closePalette} />
      )}
      {helpOpen && <ShortcutHelp onClose={() => setHelpOpen(false)} />}
      {/* Hentikan induk: tanyakan juga anak yang masih berjalan; bawaan hentikan semua. */}
      <ConfirmDialog
        open={stopAsk && aktifHentikan > 0}
        title={`Hentikan juga ${aktifHentikan} anak aktif?`}
        message="Anak yang sedang berjalan akan dihentikan bersamaan."
        confirmLabel="Hentikan semua"
        cancelLabel="Hanya induk"
        busy={interrupting}
        busyLabel="Menghentikan…"
        error={interruptError}
        confirmAriaLabel={`Hentikan induk dan ${aktifHentikan} anak aktif`}
        onConfirm={() => {
          setStopAsk(false);
          onInterrupt(true);
        }}
        onCancel={() => {
          setStopAsk(false);
          onInterrupt();
        }}
      />
    </div>
  );
}
