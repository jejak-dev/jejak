import type { LineRange } from "../lib/file-mention";
import { Fragment } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { SessionInfo } from "../../server/sessions/session-manager";
import type { ApiClient, SessionReportView } from "../lib/api";
import {
  canMoveTab,
  closePane,
  closeTab,
  evenBoundary,
  flattenForNarrow,
  focusTarget,
  moveTab,
  openTool,
  openTools,
  paneOfTool,
  resizeBoundary,
  resizeBoundaryByKey,
  setActive,
  toggleMaximize,
  visibleLayout,
  type MoveDirection,
  type Pane,
  type PaneLayout,
} from "../lib/pane-layout";
import { useNarrowViewport } from "../lib/pane-narrow";
import { readPaneLayout, writePaneLayout } from "../lib/pane-prefs";
import type { PanelTab } from "../lib/panel-prefs";
import {
  PANEL_RAIL_GROUPS,
  TABS_WITH_REFRESH,
  TABS_WITH_REPO,
  nextPanelTabIndex,
} from "../lib/panel-rail";
import { launcherItems } from "../lib/panel-launcher";
import { isMacPlatform } from "../lib/shortcuts";
import type { TimelineItem } from "../lib/timeline";
import type { RewindEvent } from "../lib/rewind";
import { computeTelemetry, type Telemetry } from "../lib/telemetry";
import { extractPlans, pendingPlans, type PlanEntry } from "../lib/plans";
import { latestTodos, todoProgress, type TodoItem } from "../lib/todos";
import {
  REPO_ALL_VALUE,
  REPO_MANAGE_VALUE,
  allFilesOption,
  effectivePanelRepo,
  checkpointRepoNote,
  hasRepoChoice,
  panelRepoOptions,
  repoForRequest,
  repoManageLabel,
} from "../lib/workspace";
import { useSessionRepos } from "../hooks";
import { ChangesTab } from "./ChangesTab";
import { AndroidTab } from "./AndroidTab";
import { BrowserTab } from "./BrowserTab";
import { CheckpointsTab } from "./CheckpointsTab";
import { ContextTab } from "./ContextTab";
import { DesignTab } from "./DesignTab";
import { FilesTab } from "./FilesTab";
import { GitTab } from "./GitTab";
import { AsideTab } from "./AsideTab";
import { PerfTab } from "./PerfTab";
import { Icon } from "./Icon";
import { PanelLauncher } from "./PanelLauncher";
import { PanelRail } from "./PanelRail";
import { PaneDivider } from "./PaneDivider";
import { PaneWindow } from "./PaneWindow";
import { PlanTab } from "./PlanTab";
import { RepoSelectionDialog } from "./RepoSelectionDialog";
import { ReportTab } from "./ReportTab";
import { RunnerTab } from "./RunnerTab";
import { SecretsTab } from "./SecretsTab";
import { TerminalTab } from "./TerminalTab";
import { TeamTab } from "./TeamTab";
import { TodosTab } from "./TodosTab";
import { TasksTab } from "./TasksTab";
import { foldBackgroundTasks, type BackgroundTask } from "../lib/background-tasks";
import { WikiTab } from "./WikiTab";

export interface PanelProps {
  /** Lebar panel dalam px; default dari CSS bila kosong. */
  width?: number;
  api: ApiClient;
  sessionId: string;
  /** Sesi terpilih; diteruskan ke tab Git untuk kotak worktree. */
  session?: SessionInfo;
  eventCount: number;
  status: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Item timeline berjalan; sumber daftar langkah agent (tool TodoWrite). */
  timelineItems?: readonly TimelineItem[];
  /** Event mentah sesi; sumber telemetri tab Konteks. */
  timelineEvents?: readonly RewindEvent[];
  /** Rencana yang difokuskan di tab Rencana; undefined = yang terbaru. */
  focusedPlanId?: string;
  /** Kirim keputusan rencana dari tab Rencana. */
  onDecide?: (
    requestId: string,
    decision: "allow" | "deny",
    message?: string,
  ) => Promise<void>;
  /** Permintaan pindah tab dari luar (palette); `nonce` memaksa ulang. */
  tabRequest?: { tab: PanelTab; nonce: number };
  /** Dipanggil setelah aksi yang mengubah sesi (mis. hapus/pulihkan worktree). */
  onSessionChanged?: () => void;
  /** Kutipan wiki yang ditempel ke kolom pesan; tidak mengirim apa pun. */
  onQuote?: (text: string) => void;
  /** Tambah referensi berkas ke kolom pesan; tidak mengirim apa pun. */
  onAddContext?: (path: string, repo?: string, lines?: LineRange) => void;
  /** Lampirkan berkas ke pesan utama; tidak mengirim apa pun. */
  onAttach?: (files: File[]) => void;
  /** Mode lebar: panel mengambil sisa jendela, batas lebar CSS dilepas. */
  wide?: boolean;
  /** Nyalakan atau matikan mode lebar dari tab Desain. */
  onWideChange?: (on: boolean) => void;
  /** Mode fokus: kanvas mengisi seluruh badan, baris pesan melayang. */
  focus?: boolean;
  /** Nyalakan atau matikan mode fokus dari tab Desain. */
  onFocusChange?: (on: boolean) => void;
  /** Semua sesi yang diketahui; sumber daftar anak di tab Tim. */
  sessions?: readonly SessionInfo[];
  /** Pindah ke sesi lain dari tab Tim (Buka pada anak). */
  onOpenSession?: (id: string) => void;
  /** Dipanggil setiap laporan sesi berhasil dimuat atau diperbarui di tab Laporan. */
  onReport?: (report: SessionReportView) => void;
  /** Lompat ke bukti di timeline dari tab Laporan. */
  onJumpToSeq?: (seq: number) => void;
}

const PANEL_LABEL =
  "Perubahan, langkah, tugas latar, tim, konteks, berkas, git, checkpoint, rahasia, wiki, perintah, terminal, browser, Android, rencana, dan kinerja";

/** Kunci navigasi keyboard pada rel ikon. */
const RAIL_KEYS = new Set(["ArrowUp", "ArrowDown", "Home", "End"]);

/** Isi satu tab panel; dipisah dari Panel agar bisa dipakai tiap jendela. */
interface PanelTabBodyProps {
  tab: PanelTab;
  api: ApiClient;
  sessionId: string;
  session?: SessionInfo;
  open: boolean;
  eventCount: number;
  status: string;
  refreshToken: number;
  repo?: string;
  todos: readonly TodoItem[];
  backgroundTasks: readonly BackgroundTask[];
  plans: readonly PlanEntry[];
  /** Telemetri sesi untuk tab Konteks. */
  telemetry: Telemetry;
  focusedPlanId?: string;
  onDecide?: (
    requestId: string,
    decision: "allow" | "deny",
    message?: string,
  ) => Promise<void>;
  checkpointNote?: string;
  commitDraft: string;
  terminalToAttach?: string;
  /** Penutupan shell tab Terminal yang masih berjalan. */
  terminalClosing?: Promise<unknown>;
  onTerminalDetach: () => void;
  onDraftChange: (value: string) => void;
  onOpenChanges: () => void;
  onOpenTerminal: (terminalId: string) => void;
  onFileCount: (count: number | undefined) => void;
  onGitCount: (count: number | undefined) => void;
  onCheckpointCount: (count: number | undefined) => void;
  onChanged: () => void;
  onSessionChanged?: () => void;
  onQuote?: (text: string) => void;
  /** Tambah referensi berkas ke kolom pesan sesi aktif. */
  onAddContext?: (path: string, repo?: string, lines?: LineRange) => void;
  /** Lampirkan berkas ke pesan utama. */
  onAttach?: (files: File[]) => void;
  /** Perbesar atau pulihkan jendela panel; cadangan tombol layar penuh browser. */
  onToggleMaximize?: () => void;
  /** Jendela panel sedang diperbesar? */
  maximized?: boolean;
  /** Mode lebar sedang aktif. */
  wide?: boolean;
  /** Nyalakan atau matikan mode lebar dari tab Desain. */
  onWideChange?: (on: boolean) => void;
  /** Mode fokus sedang aktif. */
  focus?: boolean;
  /** Nyalakan atau matikan mode fokus dari tab Desain. */
  onFocusChange?: (on: boolean) => void;
  sessions?: readonly SessionInfo[];
  onOpenSession?: (id: string) => void;
  onReport?: (report: SessionReportView) => void;
  changesFocusRequest?: { path: string; nonce: number };
  onJumpToSeq?: (seq: number) => void;
  onOpenFile?: (path: string, repo?: string) => void;
}

/** Badan tab yang aktif; hanya tab aktif yang dipasang di jendela. */
function PanelTabBody(props: PanelTabBodyProps) {
  const {
    tab,
    api,
    sessionId,
    session,
    open,
    eventCount,
    status,
    refreshToken,
    repo,
    todos,
    backgroundTasks,
    plans,
    telemetry,
    focusedPlanId,
    onDecide,
    checkpointNote,
    commitDraft,
    terminalToAttach,
    terminalClosing,
    onTerminalDetach,
    onDraftChange,
    onOpenChanges,
    onOpenTerminal,
    onFileCount,
    onGitCount,
    onCheckpointCount,
    onChanged,
    onSessionChanged,
    onQuote,
    onAddContext,
    onAttach,
    onToggleMaximize,
    maximized,
    wide,
    onWideChange,
    focus,
    onFocusChange,
    sessions,
    onOpenSession,
    onReport,
    changesFocusRequest,
    onJumpToSeq,
    onOpenFile,
  } = props;

  if (tab === "team" && session !== undefined) {
    return (
      <TeamTab
        api={api}
        session={session}
        sessions={sessions ?? [session]}
        onOpenSession={onOpenSession ?? ((): void => {})}
        onChanged={onSessionChanged}
      />
    );
  }

  if (tab === "changes") {
    return (
      <ChangesTab
        api={api}
        sessionId={sessionId}
        open={open}
        eventCount={eventCount}
        status={status}
        refreshToken={refreshToken}
        repo={repo}
        focusRequest={changesFocusRequest}
        onAddContext={onAddContext}
        onFileCount={onFileCount}
      />
    );
  }
  if (tab === "todos") return <TodosTab todos={todos} />;
  if (tab === "tasks") {
    return <TasksTab api={api} sessionId={sessionId} status={status} tasks={backgroundTasks} />;
  }
  if (tab === "context") {
    return (
      <ContextTab
        telemetry={telemetry}
        model={session?.model}
        profileId={session?.profileId}
      />
    );
  }
  if (tab === "plan") {
    return (
      <PlanTab plans={plans} focusedPlanId={focusedPlanId} onDecide={onDecide} />
    );
  }
  if (tab === "report") {
    return (
      <ReportTab
        api={api}
        sessionId={sessionId}
        open={open}
        eventCount={eventCount}
        status={status}
        refreshToken={refreshToken}
        onReport={onReport}
        onJumpToSeq={onJumpToSeq}
        onOpenFile={onOpenFile}
      />
    );
  }
  if (tab === "checkpoints") {
    return (
      <CheckpointsTab
        api={api}
        sessionId={sessionId}
        open={open}
        eventCount={eventCount}
        status={status}
        refreshToken={refreshToken}
        repoNote={checkpointNote}
        onCount={onCheckpointCount}
        onChanged={onChanged}
      />
    );
  }
  if (tab === "git") {
    return (
      <GitTab
        api={api}
        sessionId={sessionId}
        session={session}
        open={open}
        eventCount={eventCount}
        status={status}
        refreshToken={refreshToken}
        repo={repo}
        draft={commitDraft}
        onDraftChange={onDraftChange}
        onOpenChanges={onOpenChanges}
        onCount={onGitCount}
        onChanged={onChanged}
        onSessionChanged={onSessionChanged}
      />
    );
  }
  if (tab === "rahasia") return <SecretsTab api={api} sessionId={sessionId} />;
  if (tab === "aside") {
    return (
      <AsideTab
        api={api}
        sessionId={sessionId}
        enabled={session?.harness === undefined}
        onSent={onSessionChanged}
      />
    );
  }
  if (tab === "perf") return <PerfTab api={api} active={open} />;
  if (tab === "design") {
    return (
      <DesignTab
        api={api}
        sessionId={sessionId}
        repo={repo}
        active={open}
        wide={wide === true}
        onWideChange={onWideChange ?? ((): void => {})}
        focus={focus === true}
        onFocusChange={onFocusChange ?? ((): void => {})}
        onQuote={onQuote ?? ((): void => {})}
      />
    );
  }
  if (tab === "wiki") {
    return <WikiTab api={api} cwd={session?.cwd ?? ""} onQuote={onQuote} />;
  }
  if (tab === "commands") {
    return <RunnerTab api={api} cwd={session?.cwd ?? ""} onOpenTerminal={onOpenTerminal} />;
  }
  if (tab === "terminal") {
    return (
      <TerminalTab
        api={api}
        cwd={session?.cwd ?? ""}
        sessionId={sessionId}
        attachId={terminalToAttach}
        onDetach={onTerminalDetach}
        menunggu={terminalClosing}
      />
    );
  }
  if (tab === "browser") {
    return (
      <BrowserTab api={api} onToggleMaximize={onToggleMaximize} maximized={maximized} />
    );
  }
  if (tab === "android") return <AndroidTab api={api} onAttach={onAttach} />;
  return (
    <FilesTab
      api={api}
      sessionId={sessionId}
      open={open}
      refreshToken={refreshToken}
      repo={repo}
      sessionRunning={status === "berjalan"}
      onAddContext={onAddContext}
    />
  );
}

export function Panel({
  width,
  api,
  sessionId,
  session,
  eventCount,
  status,
  open,
  onOpenChange,
  timelineItems,
  timelineEvents,
  focusedPlanId,
  onDecide,
  tabRequest,
  onSessionChanged,
  onQuote,
  onAddContext,
  onAttach,
  wide,
  onWideChange,
  focus,
  onFocusChange,
  sessions,
  onOpenSession,
  onReport,
  onJumpToSeq,
}: PanelProps) {
  const [layout, setLayout] = useState<PaneLayout>(() => readPaneLayout());
  // Jendela yang terakhir difokuskan; menentukan tab aktif pada rel ikon.
  const [focusPaneId, setFocusPaneId] = useState<string | undefined>(undefined);
  // Layar sempit: satu jendela dengan seluruh tab digabung.
  const sempit = useNarrowViewport();
  // Sedang menyeret pembatas; penyimpanan ditunda sampai pembatas dilepas.
  const [menggeser, setMenggeser] = useState(false);
  // Permintaan memfokuskan sebuah tombol tab setelah tata letak berubah.
  const [fokusTab, setFokusTab] = useState<{ paneId: string; tab: PanelTab } | undefined>(
    undefined,
  );
  // Indeks tombol rel yang punya fokus keyboard.
  const [railFocus, setRailFocus] = useState(0);
  const [fileCount, setFileCount] = useState<number | undefined>(undefined);
  const [gitCount, setGitCount] = useState<number | undefined>(undefined);
  const [checkpointCount, setCheckpointCount] = useState<number | undefined>(undefined);
  const [refreshToken, setRefreshToken] = useState(0);
  // Draf pesan commit bertahan saat pindah tab selama panel (per sesi) hidup.
  const [commitDraft, setCommitDraft] = useState("");
  // Pilihan repo hanya disimpan di state; panel dipasang ulang per sesi, jadi
  // pindah sesi kembali ke repo utama.
  const [repoChoice, setRepoChoice] = useState<string | undefined>(undefined);
  const [repoDialogOpen, setRepoDialogOpen] = useState(false);
  // Terminal yang dibuat peluncur perintah; tab Terminal menempel ke sana.
  const [terminalToAttach, setTerminalToAttach] = useState<string | undefined>(undefined);
  // Penutupan shell yang berjalan; tab Terminal yang dibuka lagi menunggunya.
  const terminalClosingRef = useRef<Promise<unknown> | undefined>(undefined);
  // Permintaan buka & sorot berkas di tab Perubahan dari tab Laporan.
  const [changesFocus, setChangesFocus] = useState<{ path: string; nonce: number } | undefined>(
    undefined,
  );
  const closeRef = useRef<HTMLButtonElement | null>(null);
  const railRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  // Tombol tab per jendela; dipakai untuk memfokuskan tab yang berpindah.
  const tabRefs = useRef<Record<string, Record<string, HTMLButtonElement | null>>>({});

  const {
    repos,
    source,
    truncated: reposTruncated,
    reload: reloadRepos,
  } = useSessionRepos(api, sessionId, status);
  const multiRepo = repos !== undefined && hasRepoChoice(repos);
  const effective = multiRepo ? effectivePanelRepo(repos, repoChoice) : undefined;
  const repo = multiRepo ? repoForRequest(repos, repoChoice) : undefined;
  const repoOptions = multiRepo
    ? [
        ...panelRepoOptions(repos),
        ...(source === "otomatis"
          ? [
              {
                value: REPO_MANAGE_VALUE,
                label: repoManageLabel(repos, reposTruncated),
                missing: false,
              },
            ]
          : []),
      ]
    : [];
  // Tab Berkas boleh menampilkan seluruh folder sesi; tab lain tetap per repo
  // karena pilihan "Semua berkas" tak dikenal effectivePanelRepo.
  const allFiles = multiRepo ? allFilesOption(repos) : undefined;
  const filesShowAll = allFiles !== undefined && repoChoice === REPO_ALL_VALUE;
  const repoTitle = source === "otomatis" ? "Repo terdeteksi di folder ini" : undefined;
  const checkpointNote = checkpointRepoNote(repos);

  useEffect(() => {
    setRepoDialogOpen(false);
  }, [sessionId]);

  const handleRepoChange = (value: string): void => {
    if (value === REPO_MANAGE_VALUE) {
      setRepoDialogOpen(true);
      return;
    }
    setRepoChoice(value);
  };

  // Daftar langkah agent berasal dari tool TodoWrite di timeline berjalan.
  const todos = useMemo(() => latestTodos(timelineItems ?? []), [timelineItems]);
  const todoProgressValue = todoProgress(todos);
  const todoPending = todoProgressValue.total - todoProgressValue.done;

  // Tugas latar belakang dilipat dari event sesi.
  const backgroundTasks = useMemo(
    () => foldBackgroundTasks((timelineEvents ?? []).map((entry) => entry.event)),
    [timelineEvents],
  );
  const backgroundRunning = backgroundTasks.filter((task) => task.status === "running").length;

  // Dokumen rencana (ExitPlanMode) tak pernah tampil di chat; hidup di tab Rencana.
  const plans = useMemo(() => extractPlans(timelineItems ?? []), [timelineItems]);
  const planPending = pendingPlans(plans).length;

  // Telemetri sesi untuk tab Konteks; dihitung dari event mentah yang sama.
  const telemetry = useMemo(
    () => computeTelemetry((timelineEvents ?? []).map((entry) => entry.event)),
    [timelineEvents],
  );

  // Jendela yang sedang difokuskan; jatuh ke jendela terakhir bila hilang.
  const paneTerfokus = useMemo(
    () =>
      layout.panes.find((pane) => pane.id === focusPaneId) ??
      layout.panes[layout.panes.length - 1],
    [layout, focusPaneId],
  );
  // Tab Tim hanya relevan untuk sesi induk yang punya anak.
  const hasTeam = useMemo(
    () => (sessions ?? []).some((entry) => entry.team?.parentId === sessionId),
    [sessions, sessionId],
  );
  const railGroups = useMemo(
    () =>
      PANEL_RAIL_GROUPS.map((group) => ({
        ...group,
        tabs: group.tabs.filter((entry) => entry.parentOnly !== true || hasTeam),
      })),
    [hasTeam],
  );
  const railTabs = useMemo(() => railGroups.flatMap((group) => group.tabs), [railGroups]);
  const railActiveId = paneTerfokus?.active;
  const terbuka = useMemo(() => new Set(openTools(layout)), [layout]);
  const tersedia = useMemo(
    () => railTabs.filter((entry) => !terbuka.has(entry.id)),
    [railTabs, terbuka],
  );

  // Tata letak yang digambar: layar sempit menggabungkan seluruh tab, dan
  // jendela yang diperbesar menyembunyikan jendela lain tanpa melepasnya.
  const renderLayout = useMemo(() => {
    if (sempit) return flattenForNarrow(layout, focusPaneId);
    return visibleLayout(layout);
  }, [sempit, layout, focusPaneId]);

  // Penyimpanan ditunda selama pembatas diseret; ditulis lagi saat dilepas.
  useEffect(() => {
    if (menggeser) return;
    writePaneLayout(layout);
  }, [layout, menggeser]);

  useEffect(() => {
    if (open) closeRef.current?.focus();
  }, [open]);

  // Fokus rel mengikuti tab aktif jendela yang difokuskan.
  useEffect(() => {
    const index = railTabs.findIndex((entry) => entry.id === railActiveId);
    if (index >= 0) setRailFocus(index);
  }, [railActiveId, railTabs]);

  // Tab yang baru berpindah atau jendela yang baru jadi aktif difokuskan.
  useEffect(() => {
    if (fokusTab === undefined) return;
    const tombol = tabRefs.current[fokusTab.paneId]?.[fokusTab.tab];
    if (tombol !== undefined && tombol !== null) tombol.focus();
    setFokusTab(undefined);
  }, [fokusTab, layout]);

  /** Buka sebuah alat; tab baru masuk ke jendela yang difokuskan. */
  const bukaTool = (tab: PanelTab, paneId?: string): void => {
    const fokus = paneId ?? focusPaneId ?? focusTarget(layout);
    const next = openTool(layout, tab, fokus);
    setLayout(next);
    const pemilik = paneOfTool(next, tab);
    if (pemilik !== undefined) setFocusPaneId(pemilik.id);
  };

  /** Jadikan tab aktif pada sebuah jendela dan fokuskan jendela itu. */
  const pilihTab = (paneId: string, tab: PanelTab): void => {
    // Layar sempit menggabungkan jendela; tab aktif mengikuti pemiliknya.
    if (sempit) {
      const pemilik = paneOfTool(layout, tab);
      if (pemilik === undefined) return;
      setLayout((current) => setActive(current, pemilik.id, tab));
      setFocusPaneId(pemilik.id);
      return;
    }
    setLayout((current) => setActive(current, paneId, tab));
    setFocusPaneId(paneId);
  };

  /**
   * Matikan shell tab Terminal sesi ini. Hanya untuk penutupan tab atau jendela;
   * menutup panel, pindah tab/sesi, dan muat ulang membiarkannya hidup.
   */
  const matikanShell = (): void => {
    terminalClosingRef.current = (async () => {
      const list = await api.listTerminals();
      await Promise.all(
        list
          .filter((entry) => entry.sessionId === sessionId && entry.slot === 1)
          .map((entry) => api.closeTerminal(entry.id)),
      );
    })().catch(() => undefined);
  };

  /** Tutup sebuah tab; jendela yang jadi kosong ikut hilang. */
  const tutupTab = (tab: PanelTab): void => {
    if (tab === "terminal") matikanShell();
    const pemilik = paneOfTool(layout, tab);
    const next = closeTab(layout, tab);
    setLayout(next);
    // Jendela yang jadi kosong hilang; fokus pindah ke jendela tetangga.
    if (pemilik === undefined) return;
    if (next.panes.some((entry) => entry.id === pemilik.id)) return;
    const index = layout.panes.findIndex((entry) => entry.id === pemilik.id);
    const tetangga = next.panes[index] ?? next.panes[index - 1] ?? next.panes[0];
    if (tetangga === undefined) return;
    setFocusPaneId(tetangga.id);
    setFokusTab({ paneId: tetangga.id, tab: tetangga.active });
  };

  /** Tutup sebuah jendela beserta seluruh tabnya. */
  const tutupJendela = (paneId: string): void => {
    const index = layout.panes.findIndex((entry) => entry.id === paneId);
    const next = closePane(layout, paneId);
    if (layout.panes[index]?.tabs.includes("terminal") === true) matikanShell();
    setLayout(next);
    setFocusPaneId((current) => (current === paneId ? undefined : current));
    // Fokus tidak boleh hilang; pindah ke tab aktif jendela tetangga.
    const tetangga = next.panes[index] ?? next.panes[index - 1] ?? next.panes[0];
    if (tetangga === undefined) return;
    setFocusPaneId(tetangga.id);
    setFokusTab({ paneId: tetangga.id, tab: tetangga.active });
  };

  /** Pindahkan tab aktif sebuah jendela ke arah atas atau bawah. */
  const pindahkanTab = (tab: PanelTab, arah: MoveDirection): void => {
    const next = moveTab(layout, tab, arah);
    if (next === layout) return;
    setLayout(next);
    const pemilik = paneOfTool(next, tab);
    if (pemilik === undefined) return;
    setFocusPaneId(pemilik.id);
    setFokusTab({ paneId: pemilik.id, tab });
  };

  /** Perbesar atau pulihkan ukuran sebuah jendela. */
  const perbesar = (paneId: string): void => {
    setLayout((current) => toggleMaximize(current, paneId));
  };

  /** Geser pembatas; dipakai saat pembatas diseret. */
  const geserPembatas = (index: number, sizeAbove: number): void => {
    setLayout((current) => {
      const delta = sizeAbove - (current.sizes[index] ?? 0);
      return resizeBoundary(current, index, delta);
    });
  };

  /** Geser pembatas dengan keyboard. */
  const geserPembatasKunci = (index: number, key: string): void => {
    setLayout((current) => resizeBoundaryByKey(current, index, key) ?? current);
  };

  /** Bagi rata dua jendela tetangga di sekitar pembatas. */
  const bagiRata = (index: number): void => {
    setLayout((current) => evenBoundary(current, index));
  };

  /** Bolehkah tab aktif sebuah jendela dipindah ke arah tertentu? */
  const bisaPindah = (pane: Pane, arah: MoveDirection): boolean => {
    if (sempit) return false;
    if (layout.maximized !== undefined) return false;
    return canMoveTab(layout, pane.active, arah);
  };

  useEffect(() => {
    if (tabRequest === undefined) return;
    bukaTool(tabRequest.tab);
  }, [tabRequest?.nonce]);

  /** Lencana jumlah pada rel ikon; 0 atau tidak diketahui disembunyikan. */
  const countFor = (id: PanelTab): number | undefined => {
    switch (id) {
      case "todos":
        return todoPending;
      case "tasks":
        return backgroundRunning > 0 ? backgroundRunning : undefined;
      case "changes":
        return fileCount;
      case "git":
        return gitCount;
      case "checkpoints":
        return checkpointCount;
      case "plan":
        return planPending > 0 ? planPending : undefined;
      default:
        return undefined;
    }
  };

  /** Terminal baru dari peluncur perintah: buka tab Terminal dan menempel. */
  const onOpenTerminal = (terminalId: string): void => {
    setTerminalToAttach(terminalId);
    bukaTool("terminal");
  };

  /** Buka diff satu berkas dari tab Laporan: sesuaikan repo, buka tab Perubahan, lalu sorot. */
  const onOpenFile = (path: string, targetRepo?: string): void => {
    if (multiRepo && targetRepo !== undefined && repos.some((entry) => entry.name === targetRepo)) {
      setRepoChoice(targetRepo);
    }
    bukaTool("changes");
    setChangesFocus((current) => ({ path, nonce: (current?.nonce ?? 0) + 1 }));
  };

  // Baris peluncur hanya dipakai saat belum ada tab sama sekali.
  const launcherTools =
    renderLayout.panes.length === 0
      ? launcherItems(railGroups, countFor, isMacPlatform())
      : [];

  const onRailKeyDown = (event: KeyboardEvent, index: number): void => {
    if (!RAIL_KEYS.has(event.key)) return;
    event.preventDefault();
    const next = railTabs[nextPanelTabIndex(event.key, index, railTabs.length)];
    if (!next) return;
    setRailFocus(railTabs.findIndex((entry) => entry.id === next.id));
    railRefs.current[next.id]?.focus();
  };

  return (
    // Layar sempit: panel jadi lapisan penuh; biarkan CSS yang menentukan
    // lebar (inline width akan menimpanya dan membuat panel hanya memakai
    // sebagian sisi).
    <aside
      class={`jk-panel${wide ? " jk-panel-wide" : ""}`}
      style={sempit || width === undefined ? undefined : { width: `${width}px` }}
      aria-label={PANEL_LABEL}>
      <div class="jk-pane-stack">
        {renderLayout.panes.length === 0 && (
          <section class="jk-pane jk-pane-launcher" aria-label="Panel alat">
            <div class="jk-pane-head">
              <span class="jk-launcher-title">Panel</span>
              <button
                ref={closeRef}
                type="button"
                class="jk-icon-btn jk-panel-close"
                aria-label="Tutup panel"
                title="Tutup panel"
                onClick={() => onOpenChange(false)}
              >
                <Icon name="close" />
              </button>
            </div>
            <PanelLauncher tools={launcherTools} onOpen={(id) => bukaTool(id)} />
          </section>
        )}
        {renderLayout.panes.map((pane, index) => {
          const refsTab = tabRefs.current[pane.id] ?? (tabRefs.current[pane.id] = {});
          return (
            <Fragment key={pane.id}>
              {index > 0 && (
                <PaneDivider
                  index={index - 1}
                  sizeAbove={renderLayout.sizes[index - 1] ?? 0}
                  onDragStart={() => setMenggeser(true)}
                  onResize={(size) => geserPembatas(index - 1, size)}
                  onCommit={() => setMenggeser(false)}
                  onKeyResize={(key) => geserPembatasKunci(index - 1, key)}
                  onEven={() => bagiRata(index - 1)}
                />
              )}
              <PaneWindow
                pane={pane}
                size={renderLayout.sizes[index] ?? 1}
                isFirst={index === 0}
                paneCount={renderLayout.panes.length}
                availableTools={tersedia}
                countFor={countFor}
                showRepo={multiRepo && TABS_WITH_REPO.includes(pane.active)}
                repoLabel={pane.active === "files" && filesShowAll ? REPO_ALL_VALUE : effective}
                repoOptions={
                  pane.active === "files" && allFiles !== undefined
                    ? [allFiles, ...repoOptions]
                    : repoOptions
                }
                repoTitle={repoTitle}
                onRepoChange={handleRepoChange}
                onManageRepos={() => setRepoDialogOpen(true)}
                showRefresh={TABS_WITH_REFRESH.includes(pane.active)}
                narrow={sempit}
                maximized={layout.maximized === pane.id}
                canMoveUp={bisaPindah(pane, "atas")}
                canMoveDown={bisaPindah(pane, "bawah")}
                onSelectTab={(tab) => pilihTab(pane.id, tab)}
                onCloseTab={tutupTab}
                onOpenTool={(tab) => bukaTool(tab, pane.id)}
                onClosePane={() => tutupJendela(pane.id)}
                onClosePanel={() => onOpenChange(false)}
                onRefresh={() => setRefreshToken((value) => value + 1)}
                onMoveUp={() => pindahkanTab(pane.active, "atas")}
                onMoveDown={() => pindahkanTab(pane.active, "bawah")}
                onToggleMaximize={() => perbesar(pane.id)}
                closeRef={index === 0 ? closeRef : undefined}
                tabRefs={refsTab}
              >
                <PanelTabBody
                  tab={pane.active}
                  api={api}
                  sessionId={sessionId}
                  session={session}
                  open={open}
                  eventCount={eventCount}
                  status={status}
                  refreshToken={refreshToken}
                  repo={pane.active === "files" && filesShowAll ? undefined : repo}
                  todos={todos}
                  backgroundTasks={backgroundTasks}
                  plans={plans}
                  telemetry={telemetry}
                  focusedPlanId={focusedPlanId}
                  onDecide={onDecide}
                  checkpointNote={checkpointNote}
                  commitDraft={commitDraft}
                  terminalToAttach={terminalToAttach}
                  terminalClosing={terminalClosingRef.current}
                  onTerminalDetach={() => setTerminalToAttach(undefined)}
                  onDraftChange={setCommitDraft}
                  onOpenChanges={() => bukaTool("changes")}
                  onOpenTerminal={onOpenTerminal}
                  onFileCount={setFileCount}
                  onGitCount={setGitCount}
                  onCheckpointCount={setCheckpointCount}
                  onChanged={() => setRefreshToken((value) => value + 1)}
                  onSessionChanged={onSessionChanged}
                  onQuote={onQuote}
                  onAddContext={onAddContext}
                  onAttach={onAttach}
                  onToggleMaximize={sempit ? undefined : () => perbesar(pane.id)}
                  maximized={layout.maximized === pane.id}
                  wide={wide}
                  onWideChange={onWideChange}
                  focus={focus}
                  onFocusChange={onFocusChange}
                  sessions={sessions}
                  onOpenSession={onOpenSession}
                  onReport={onReport}
                  changesFocusRequest={changesFocus}
                  onJumpToSeq={onJumpToSeq}
                  onOpenFile={onOpenFile}
                />
              </PaneWindow>
            </Fragment>
          );
        })}
      </div>

      <PanelRail
        openTabs={[...terbuka]}
        activeTab={railActiveId}
        focusIndex={railFocus}
        countFor={countFor}
        onOpen={(id) => bukaTool(id)}
        onKeyDown={(event, index) => onRailKeyDown(event, index)}
        railRefs={railRefs.current}
        groups={railGroups}
      />

      {source === "otomatis" && repos !== undefined && (
        <RepoSelectionDialog
          api={api}
          sessionId={sessionId}
          open={repoDialogOpen}
          repos={repos}
          truncated={reposTruncated}
          onClose={() => setRepoDialogOpen(false)}
          onSaved={reloadRepos}
        />
      )}
    </aside>
  );
}
