import { Elysia } from "elysia";
import { networkInterfaces as osNetworkInterfaces } from "node:os";
import { join } from "node:path";
import { VERSION } from "../shared/version";
import { createRunner, type AgentRunner } from "./agent";
import { ACP_AGENTS, getAcpAgent } from "./acp/agent-defs";
import type { AcpAgentStatus } from "./acp/agent-probe";
import { createAcpRunner, type AcpRunner } from "./acp/acp-runner";
import { defaultAuditStore, type AuditStore } from "./audit/audit-store";
import { authGuard } from "./auth/auth-guard";
import { createVerifier, type PasswordVerifier } from "./auth/password";
import {
  createStoreVerifier,
  defaultPasswordStore,
  isStoreVerifier,
  type PasswordStore,
} from "./auth/password-store";
import { createSessionCodec } from "./auth/session-cookie";
import { createThrottle } from "./auth/throttle";
import { CheckpointService } from "./checkpoints/checkpoint-service";
import type { BudgetStore } from "./budget/budget-store";
import { defaultBudgetStore } from "./budget/budget-store";
import { defaultUsageLedger, type UsageLedger, usageRetentionDays } from "./budget/usage-ledger";
import {
  defaultClaudeConfigStore,
  type ClaudeConfigStore,
} from "./claude-config/config-store";
import {
  desktopEnterRoutes,
  DESKTOP_ENTER_PATH,
  DESKTOP_SESSION_TTL_MS,
} from "./desktop";
import { removeSessionUndo } from "./files/revert";
import { createRepoSelectionStore, repoSelectionPath } from "./files/repo-selection";
import { localGuard, DEFAULT_ALLOWED_HOSTS } from "./guard";
import { isAllowedNetworkHost, isLoopbackHostname } from "./network/network-host";
import { mainFetch } from "./network/network-fetch";
import {
  NetworkManager,
  type NetworkInterfaceEntry,
} from "./network/network-manager";
import { defaultNetworkStore } from "./network/network-store";
import { defaultTunnelTokenStore } from "./network/token-store";
import { TunnelManager, spawnCloudflared, whichBinary } from "./network/tunnel-manager";
import { tunnelRoutes } from "./routes/tunnel";
import { GoalReporterHolder } from "./goals/goal-reporter";
import {
  TeamPortHolder,
  type TeamChildDetail,
  type TeamChildReport,
  type TeamChildView,
} from "./team/team-tools";
import { ReportNotePortHolder } from "./report/report-note-tools";
import { createMemoryBridge, type MemoryBridge } from "./memory/memory-bridge";
import { defaultMemoryStore } from "./memory/memory-store";
import { MemoryService } from "./memory/memory-service";
import { projectKeyFor } from "./memory/memory-tools";
import { buildSessionSummary } from "./memory/session-summary";
import type { McpServerService } from "./mcp/mcp-service";
import { fallbackSelection, resolveProvider as resolveRegistryProvider } from "./provider";
import { createWindowDetector } from "./window-detect";
import { jejakHome, loadRegistry, providersPath } from "./provider-store";
import { loadEnvValuesFromDir } from "./security/env-values";
import {
  defaultSecretAllowStore,
  type SecretAllowStore,
} from "./security/secret-allow-store";
import {
  defaultCommandEnvStore,
  type CommandEnvStore,
} from "./security/command-env-store";
import { AttachmentStore } from "./attachments/store";
import { attachmentRoutes } from "./routes/attachments";
import { authRoutes } from "./routes/auth";
import { checkpointRoutes } from "./routes/checkpoints";
import { auditRoutes } from "./routes/audit";
import { clientRoutes, type ClientRoutesOptions } from "./routes/client";
import { designRoutes } from "./routes/design";
import { CaptureBroker } from "./design/capture-broker";
import { fileRoutes } from "./routes/files";
import { fsRoutes } from "./routes/fs";
import { goalRoutes } from "./routes/goal";
import { reportRoutes } from "./routes/report";
import { naratorRoutes } from "./routes/narator";
import { NaratorService } from "./narator/service";
import {
  defaultNaratorSettingsStore,
  type NaratorSettingsStore,
} from "./narator/settings-store";
import { gitRoutes } from "./routes/git";
import { commitStyleRoutes } from "./routes/commit-style";
import { defaultCommitStyleStore, type CommitStyleStore } from "./commit/style-store";
import { worktreeRoutes } from "./routes/worktree";
import { secretAllowRoutes } from "./routes/secret-allow";
import { commandEnvRoutes } from "./routes/command-env";
import { budgetRoutes } from "./routes/budget";
import { usageRoutes } from "./routes/usage";
import { claudeConfigRoutes } from "./routes/claude-config";
import { pluginMarketRoutes } from "./routes/plugin-market";
import {
  createPluginInstaller,
  type PluginInstaller,
} from "./claude-config/plugin-installer";
import { sandboxRoutes } from "./routes/sandbox";
import { infoRoutes } from "./routes/info";
import { systemRoutes } from "./routes/system";
import { networkRoutes } from "./routes/network";
import { mcpServerRoutes, defaultMcpServerService } from "./routes/mcp-servers";
import { memoryRoutes } from "./routes/memory";
import { claudeMemoryRoutes } from "./routes/claude-memory";
import { claudeMemorySyncRoutes } from "./routes/claude-memory-sync";
import { ClaudeMemorySync } from "./memory/claude-memory-sync";
import {
  defaultMemorySyncStore,
  resolveMemorySync,
  type MemorySyncStore,
} from "./memory/memory-sync-store";
import {
  claudeConfigRoot,
  claudeProjectEntries,
  type ClaudeProjectEntry,
  type ClaudeProjectSeed,
} from "./memory/claude-memory";
import { featuresRoutes } from "./routes/features";
import { acpAgentsRoutes } from "./routes/acp-agents";
import { terminalRoutes } from "./routes/terminal";
import { androidRoutes, maybeUpgradeAndroid } from "./routes/android";
import { AndroidManager } from "./android/android-manager";
import { androidWebsocket } from "./android/android-ws";
import { muxWebsocket } from "./websocket-mux";
import { TerminalManager } from "./terminal/terminal-manager";
import { maybeUpgradeTerminal, terminalWebsocket } from "./terminal/terminal-ws";
import { browserRoutes, maybeUpgradeBrowser } from "./routes/browser";
import { browserInputWebsocket } from "./browser/browser-input-ws";
import { BrowserManager } from "./browser/browser-manager";
import { runnerRoutes } from "./routes/runner";
import { RunnerService } from "./runner/runner-service";
import { FileRunnerStore, runnerPath as runnerStorePath } from "./runner/runner-store";
import { indexerRoutes } from "./routes/indexer";
import { wikiRoutes } from "./routes/wiki";
import { defaultGitProviderStore, type GitProviderStore } from "./gitprovider/provider-store";
import { FeatureGate } from "./features/feature-gate";
import {
  defaultFeatureStore,
  resolveFeature,
  FEATURE_ENV,
  FEATURE_NAMES,
  type FeatureName,
  type FeatureState,
  type FeatureStore,
} from "./features/feature-store";
import type { AdapterDeps } from "./gitprovider/adapters";
import { RepoIndexer, indexRoot } from "./indexer/repo-indexer";
import { WikiService, defaultResolveRepo, wikiRoot } from "./wiki/wiki-service";
import { questionRoutes } from "./routes/questions";
import { QuestionService } from "./questions/question-service";
import { defaultQuestionStore, type QuestionStore } from "./questions/question-store";
import { providerRoutes } from "./routes/providers";
import { sessionRoutes } from "./routes/sessions";
import { heldRoutes } from "./routes/held";
import {
  defaultHeldPromptStore,
  HeldPromptService,
  MemoryHeldPromptStore,
  type HeldPromptStore,
} from "./sessions/held-prompts";
import { scheduleRoutes } from "./routes/schedules";
import { commandRoutes } from "./routes/commands";
import { CommandCatalog } from "./sessions/command-catalog";
import {
  defaultScheduledTaskStore,
  MemoryScheduledTaskStore,
  ScheduledTaskService,
  type ScheduledTaskStore,
} from "./sessions/scheduled-tasks";
import { sdkRoutes } from "./routes/sdk";
import type { LocateOptions } from "./sdk/claude-locator";
import { locateClaude } from "./sdk/claude-locator";
import { defaultWorkspaceService, workspaceRoutes } from "./routes/workspaces";
import {
  SessionManager,
  type HarnessRunner,
  type SessionInfo,
  type SessionManagerOptions,
  type WorkspaceResolver,
} from "./sessions/session-manager";
import { defaultSessionStore, type SessionStore } from "./sessions/session-store";
import { WorktreeService } from "./git/worktree-service";
import { defaultSandboxStore, type SandboxStore } from "./sandbox/sandbox-config";
import type { WorkspaceService } from "./workspaces/workspace-service";

export interface ServeOptions {
  host?: string;
  port?: number;
  /** Kata sandi aktif (atau verifier siap pakai); bila diisi, autentikasi aktif. */
  password?: string | PasswordVerifier;
  /** Host tambahan yang diizinkan (dari `--allow-host`). */
  allowHosts?: string[];
  /** Paksa penanda `Secure` pada cookie sesi. */
  secureCookie?: boolean;
  /** Sertifikat dan kunci TLS (isi PEM) untuk `Bun.serve`. */
  tls?: { cert: string; key: string };
  /** Mode desktop: token masuk sekali pakai untuk rute `/__desktop/enter`. */
  desktopToken?: string;
  /** Masa berlaku cookie sesi (ms); mode desktop memakai 30 hari. */
  sessionTtlMs?: number;
}

/** Hasil `startServer`: aplikasi, alamat nyata, dan cara menghentikannya. */
export interface ServeHandle {
  /** Aplikasi Elysia yang melayani permintaan. */
  app: ReturnType<typeof createApp>;
  /** Host binding yang dipakai. */
  host: string;
  /** Port nyata (berbeda dari yang diminta bila diminta port 0). */
  port: number;
  /** Hentikan server. */
  stop(): Promise<void>;
}

/** Opsi autentikasi untuk `createApp`. */
export interface AuthOptions {
  /** Kata sandi aktif atau verifier siap pakai. */
  password: string | PasswordVerifier;
  /** Port server; dipakai pada nama cookie sesi. */
  port: number;
  /** Paksa penanda `Secure` pada cookie sesi. */
  secureCookie?: boolean;
}

export interface CreateAppOptions {
  providersPath?: string;
  env?: Record<string, string | undefined>;
  cwd?: string;
  fetch?: typeof fetch;
  runner?: AgentRunner;
  sessions?: SessionManager;
  sessionStore?: SessionStore;
  client?: ClientRoutesOptions;
  /** Direktori snapshot undo; default `<jejakHome(env)>/undo`. */
  undoDir?: string;
  /** Lokasi berkas pilihan repo; default `<jejakHome(env)>/repo-pilihan.json`. */
  repoSelectionPath?: string;
  /** Layanan memory; tanpa opsi ini semua rute `/api/memory*` menjawab 503. */
  memory?: MemoryService;
  /** URL publik `/mcp` yang dipakai agent untuk menjangkau tool memory. */
  mcpUrl?: string;
  /** Folder lampiran pesan; default `<jejakHome(env)>/attachments`. */
  attachmentsDir?: string;
  /** Layanan checkpoint; tanpa opsi ini rute checkpoint menjawab 503. */
  checkpoints?: CheckpointService;
  /** Direktori checkpoint; default `<jejakHome(env)>/checkpoints`. */
  checkpointDir?: string;
  /** Layanan workspace; tanpa opsi ini semua rute `/api/workspaces*` menjawab 503. */
  workspaces?: WorkspaceService;
  /** Layanan server MCP; tanpa opsi ini semua rute `/api/mcp-servers*` menjawab 503. */
  mcpServers?: McpServerService;
  /** Layanan worktree; default dibuat kecuali `JEJAK_WORKTREES=0`. */
  worktrees?: WorktreeService;
  /** Folder awal penelusur folder; default `os.homedir()`. */
  fsHome?: string;
  /** Penyimpanan log audit; tanpa opsi ini semua rute `/api/audit*` menjawab 503. */
  audit?: AuditStore;
  /** Daftar izin berkas rahasia; tanpa opsi ini rute `secret-allow` menjawab 503. */
  secretAllow?: SecretAllowStore;
  /** Berkas env perintah Bash per proyek; tanpa opsi ini rute `command-env` menjawab 503. */
  commandEnv?: CommandEnvStore;
  /** Pengaturan anggaran; tanpa opsi ini semua rute `/api/budget*` menjawab 503. */
  budget?: BudgetStore;
  /** Buku pemakaian biaya untuk status anggaran dan peringatan sesi. */
  usageLedger?: UsageLedger;
  /** Pengaturan sumber Claude (CLAUDE.md/skills/hooks); tanpa store rute 503. */
  claudeConfig?: ClaudeConfigStore;
  /**
   * Pemasang plugin; tanpa ini rute install/uninstall menjawab 503.
   *
   * Bawaan memakai CLI `claude` milik pengguna; dimatikan bila
   * `JEJAK_CLAUDE_CONFIG=0`.
   */
  pluginInstaller?: PluginInstaller;
  /** Sandbox Bash; tanpa store rute 503 dan `input.sandbox` tidak diisi. */
  sandbox?: SandboxStore;
  /** Antrean pertanyaan wawancara; tanpa store rute 503 dan tool question_ask tidak ada. */
  questions?: QuestionStore;
  /** Penyedia git dan indexer repo; tanpa keduanya rute 503 dan tool index_* tidak ada. */
  gitProviders?: GitProviderStore;
  indexer?: RepoIndexer;
  /** Layanan wiki proyek; tanpa ini rute wiki menjawab 503. */
  wikiService?: WikiService;
  /** Folder cache wiki; default `<jejakHome(env)>/cache/wikis`. */
  wikiRoot?: string;
  /** Dependensi adapter git (mis. fetch palsu untuk tes). */
  gitAdapterDeps?: AdapterDeps;
  /** Terminal PTY (akses shell penuh, tanpa sandbox); disuntikkan berarti fitur menyala. */
  terminal?: TerminalManager;
  /** Browser headless (satu Chromium per proses); disuntikkan berarti fitur menyala. */
  browser?: BrowserManager;
  /** Perangkat dan emulator Android; disuntikkan berarti fitur menyala. */
  android?: AndroidManager;
  /** Penyimpanan status fitur (terminal, browser, android); default berkas di JEJAK_HOME. */
  features?: FeatureStore;
  /** Penyimpanan pengaturan model narator; default berkas di JEJAK_HOME. */
  naratorSettings?: NaratorSettingsStore;
  /** Penyimpanan gaya pesan commit; default berkas di JEJAK_HOME. */
  commitStyle?: CommitStyleStore;
  /** Probe agent ACP; disuntikkan tes agar tidak menjalankan agent sungguhan. */
  acpProbe?: (id: string) => Promise<AcpAgentStatus | undefined>;
  /** Pencari perintah di PATH untuk daftar agent; bawaan `Bun.which`. */
  acpWhich?: (cmd: string) => string | null;
  /** Penyimpanan status sinkron memory ke Claude Code; default berkas di JEJAK_HOME. */
  memorySync?: MemorySyncStore;
  /** Layanan peluncur perintah; tanpa opsi ini dibuat dari store bawaan. */
  runnerService?: RunnerService;
  /** Lokasi berkas `runner.json`; default `<jejakHome(env)>/runner.json`. */
  runnerPath?: string;
  /** Direktori home pengguna untuk `~/.claude`; default `os.homedir()`. */
  home?: string;
  /** Host yang diizinkan pada penjaga Host/Origin; default hanya loopback. */
  allowedHosts?: string[];
  /** Pengaturan SDK terpasang; `root` menimpa folder penyimpanan bawaan. */
  sdk?: { root?: string; locate?: LocateOptions; verifyCli?: LocateOptions["runVersion"]; isCompiled?: () => boolean };
  /** Autentikasi opsional; bila diisi, guard dan rute auth dipasang. */
  auth?: AuthOptions;
  /** Penyimpanan sandi milik pengguna; default berkas `auth.json` di JEJAK_HOME. */
  passwordStore?: PasswordStore;
  /** Manajer akses dari jaringan; tanpa ini rute jaringan menjawab 404. */
  network?: NetworkManager;
  /** Manajer Cloudflare Tunnel; tanpa ini rute tunnel menjawab 404. */
  tunnel?: TunnelManager;
  /** Layanan prompt tertahan; tanpa ini dibuat dari store bawaan. */
  heldPrompts?: HeldPromptService;
  /** Penyimpanan prompt tertahan; default store memori (persistensi di server). */
  heldPromptStore?: HeldPromptStore;
  /** Layanan tugas terjadwal; tanpa ini dibuat dari store bawaan. */
  scheduledTasks?: ScheduledTaskService;
  /** Penyimpanan tugas terjadwal; default store memori (persistensi di server). */
  scheduledTaskStore?: ScheduledTaskStore;
  /**
   * Runner agent eksternal per id (mis. antigravity) untuk sesi tim ber-harness.
   * Bawaan: dibuat dari `ACP_AGENTS` kecuali mode MOCK.
   */
  harnessRunners?: Record<string, HarnessRunner>;
  /** Mode desktop: rute masuk sekali pakai dan cookie sesi 30 hari. */
  desktop?: DesktopOptions;
}

/** Opsi mode desktop untuk `createApp`. */
export interface DesktopOptions {
  /** Token masuk sekali pakai. */
  token: string;
  /** Masa berlaku cookie sesi; default 30 hari. */
  sessionTtlMs?: number;
}

/** Gerbang fitur yang dipakai aplikasi; dipakai untuk menutup saat berhenti. */
export interface FeatureGates {
  terminal: FeatureGate<TerminalManager>;
  browser: FeatureGate<BrowserManager>;
  android: FeatureGate<AndroidManager>;
}

/** Ringkasan otomatis akhir sesi menjadi usulan memory proyek (lapis episodik). */
function autoSummary(memory: MemoryService): NonNullable<SessionManagerOptions["onTurnEnd"]> {
  return async ({ sessionId, title, cwd, events }) => {
    const summary = buildSessionSummary(title, events, cwd);
    if (summary === undefined) return;
    try {
      const saved = await memory.upsertSessionSummary({
        sessionId,
        projectKey: await projectKeyFor(cwd),
        title: summary.title,
        body: summary.body,
      });
      // Pembersihan ringkasan basi sparing: paling sering sekali per 6 jam.
      if (saved !== undefined) void pruneSessionSummaries(memory);
    } catch (error) {
      // Kegagalan tak boleh menggagalkan giliran; tapi tak boleh hilang tanpa
      // jejak juga. Isi ringkasan tak pernah ikut dicetak.
      const alasan = error instanceof Error ? error.message : "alasan tak diketahui";
      console.warn("Ringkasan sesi tidak disimpan:", alasan);
    }
  };
}

/** Selang minimum dua pemangkasan ringkasan sesi (6 jam). */
const SESSION_SUMMARY_PRUNE_INTERVAL_MS = 6 * 60 * 60 * 1000;
/** Waktu pemangkasan terakhir; penanda proses, bukan disk. */
let lastSessionSummaryPrune = 0;

/**
 * Menolak ringkasan sesi lama yang masih berupa usulan. Tak pernah menggagalkan
 * pemanggil: kegagalan hanya dicatat. paling sering dijalankan sekali per
 * 6 jam; `force` melewati selang itu (dipakai saat server mulai).
 */
async function pruneSessionSummaries(memory: MemoryService, force = false): Promise<void> {
  const now = Date.now();
  if (!force && now - lastSessionSummaryPrune < SESSION_SUMMARY_PRUNE_INTERVAL_MS) return;
  lastSessionSummaryPrune = now;
  try {
    const pruned = await memory.pruneStaleSessionSummaries();
    if (pruned > 0) console.warn(`Ringkasan sesi basi ditolak: ${pruned}.`);
  } catch (error) {
    // Percobaan berikutnya boleh mengulang bila yang ini gagal.
    lastSessionSummaryPrune = 0;
    const alasan = error instanceof Error ? error.message : "alasan tak diketahui";
    console.warn("Pembersihan ringkasan sesi gagal:", alasan);
  }
}

/**
 * Pemasang plugin bawaan: memakai CLI `claude` milik pengguna.
 *
 * `undefined` bila pengaturan Claude dimatikan lewat `JEJAK_CLAUDE_CONFIG=0`.
 * CLI tak pernah dijalankan sampai ada permintaan pemasangan.
 */
function defaultPluginInstaller(
  env: Record<string, string | undefined>,
  home: string | undefined,
): PluginInstaller | undefined {
  if (env.JEJAK_CLAUDE_CONFIG?.trim() === "0") return undefined;
  return createPluginInstaller({
    env,
    ...(home === undefined ? {} : { home }),
    locate: async () => {
      const ditemukan = await locateClaude({ env, home });
      return ditemukan === null ? null : { path: ditemukan.path };
    },
  });
}

/** Plafon biaya tim dari env; nilai tak valid diabaikan. */
function teamCostCapFromEnv(env: Record<string, string | undefined>): number | undefined {
  const raw = env.JEJAK_TEAM_COST_CAP_USD?.trim();
  if (raw === undefined || raw === "") return undefined;
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? value : undefined;
}

export function createApp(options: CreateAppOptions = {}) {
  const env = options.env ?? process.env;
  const teamCostCapUsd = teamCostCapFromEnv(env);
  const path = options.providersPath ?? providersPath(env);
  // Pemasang plugin: CLI `claude` milik pengguna, tak pernah dijalankan
  // sebelum ada permintaan pemasangan.
  const pluginInstaller =
    options.pluginInstaller ?? defaultPluginInstaller(env, options.home);

  // Probe agent ACP: di mode MOCK tak pernah menjalankan agent sungguhan;
  // tanpa suntikan, jawabannya "tidak-terpasang" tanpa spawn.
  const modeMock = env.MOCK?.trim().toLowerCase() === "true";
  const acpProbe =
    options.acpProbe ??
    (modeMock
      ? async (id: string): Promise<AcpAgentStatus | undefined> => {
          const def = getAcpAgent(id);
          if (def === undefined) return undefined;
          return { id: def.id, label: def.label, state: "tidak-terpasang", hint: def.installHint };
        }
      : undefined);

  // Fitur (terminal, browser, android) mati secara default. Saklar ada di Pengaturan;
  // env `JEJAK_TERMINAL`/`JEJAK_BROWSER`/`JEJAK_ANDROID` tetap menang atas berkas.
  const featureStore = options.features ?? defaultFeatureStore(env);
  const storedFeatures = featureStore.get();
  const terminalGate = new FeatureGate<TerminalManager>({
    create: () => {
      if (options.terminal !== undefined) return options.terminal;
      const manager = new TerminalManager();
      manager.start();
      return manager;
    },
    close: (manager) => manager.closeAll(),
  });
  const browserGate = new FeatureGate<BrowserManager>({
    create: () => {
      if (options.browser !== undefined) return options.browser;
      return new BrowserManager();
    },
    close: (manager) => manager.close(),
  });
  const androidGate = new FeatureGate<AndroidManager>({
    create: () => options.android ?? new AndroidManager({ env }),
    close: (manager) => manager.close(),
  });
  if (options.android !== undefined || resolveFeature("android", env, storedFeatures).enabled) {
    androidGate.enable();
  }
  if (options.terminal !== undefined) {
    terminalGate.enable();
  } else if (resolveFeature("terminal", env, storedFeatures).enabled) {
    terminalGate.enable();
  }
  if (options.browser !== undefined) {
    browserGate.enable();
  } else if (resolveFeature("browser", env, storedFeatures).enabled) {
    browserGate.enable();
  }
  // Env mengunci fitur: nilainya menang, juga saat manajer disuntikkan.
  const envLocked = (name: FeatureName): "1" | "0" | undefined => {
    const raw = env[FEATURE_ENV[name]]?.trim();
    return raw === "1" || raw === "0" ? raw : undefined;
  };
  const gateOf = { terminal: terminalGate, browser: browserGate, android: androidGate };
  for (const name of FEATURE_NAMES) {
    if (envLocked(name) === "0") void gateOf[name].disable().catch(() => undefined);
  }
  /** Status efektif fitur: gerbang menentukan menyala, env menentukan terkunci. */
  const featureState = (name: FeatureName): FeatureState => ({
    enabled: gateOf[name].isEnabled,
    locked: envLocked(name) !== undefined,
  });
  /** Terapkan status fitur: mematikan menutup sesi atau proses berjalan. */
  const applyFeature = async (name: FeatureName, enabled: boolean): Promise<void> => {
    if (enabled) gateOf[name].enable();
    else await gateOf[name].disable();
  };

  const questionService =
    options.questions === undefined
      ? undefined
      : new QuestionService({
          store: options.questions,
          ...(options.memory === undefined ? {} : { memory: options.memory }),
        });

  // Jembatan MCP dibuat sebelum manajer sesi; pelapor tujuan ditautkan
  // begitu manajer siap (tool `goal_update` menolak sebelum itu).
  const goalReporter = new GoalReporterHolder();

  // Adaptor tim juga ditautkan setelah manajer siap; sebelum itu tool tim
  // tidak tampil dan panggilannya dijawab galat.
  const teamPort = new TeamPortHolder();

  // Adaptor catatan laporan sesi juga ditautkan setelah manajer siap.
  const reportNotePort = new ReportNotePortHolder();

  // Tool browser ikut jembatan supaya agent memakai browser yang sama dengan
  // panel. Sumber manajer dibaca setiap permintaan: saklar fitur berlaku
  // seketika (tool tak tampil dan panggilan ditolak saat browser mati).
  // Jembatan selalu dibuat; Mode Goal tetap butuh tool `goal_update` yang
  // hanya ada bila layanan memory tersedia.
  // Satu broker tangkapan dipakai jembatan MCP dan rute desain: agent
  // meminta, klien yang mem-poll stamp menangkap lalu mengunggah.
  const captures = new CaptureBroker();

  const memoryBridge = createMemoryBridge({
    ...(options.memory === undefined ? {} : { service: options.memory }),
    ...(options.workspaces === undefined ? {} : { workspaces: options.workspaces }),
    ...(questionService === undefined ? {} : { questions: questionService }),
    ...(options.indexer === undefined ? {} : { indexer: options.indexer }),
    browser: {
      resolve: () => browserGate.get(),
      ...(options.audit === undefined ? {} : { audit: options.audit }),
    },
    design: {
      editEnabled: () => env.JEJAK_FILE_EDIT?.trim() !== "0",
      ...(options.audit === undefined ? {} : { audit: options.audit }),
      captures,
    },
    goalReporter: (sessionId, report) => goalReporter.report(sessionId, report),
    goalActive: (sessionId) => goalReporter.hasGoal(sessionId),
    team: { port: teamPort },
    reportNotes: { port: reportNotePort },
    mcpUrl: options.mcpUrl,
  });

  const attachments = new AttachmentStore({
    root: options.attachmentsDir ?? join(jejakHome(env), "attachments"),
  });

  const checkpoints =
    options.checkpoints ??
    (options.checkpointDir === undefined
      ? undefined
      : new CheckpointService({ root: options.checkpointDir }));

  const workspaceResolver: WorkspaceResolver | undefined =
    options.workspaces === undefined
      ? undefined
      : {
          get: async (id) => {
            const view = await options.workspaces!.get(id);
            if (view === undefined || view === null) return undefined;
            return {
              id: view.id,
              name: view.name,
              repos: view.repos.map((repo) => ({
                name: repo.name,
                path: repo.path,
                kind: repo.card.kind,
                missing: repo.missing,
              })),
            };
          },
        };

  const repoSelection = createRepoSelectionStore(
    options.repoSelectionPath ?? repoSelectionPath(env),
  );
  const worktrees =
    options.worktrees ??
    (env.JEJAK_WORKTREES?.trim() === "0"
      ? undefined
      : new WorktreeService({ root: join(jejakHome(env), "worktrees") }));

  const secretsMode = env.JEJAK_SECRETS?.trim();
  // Satu runner dipakai sesi dan katalog perintah, supaya keduanya
  // membaca perintah dari sumber yang sama.
  const agentRunner = options.runner ?? createRunner(env);
  // Runner agent eksternal (ACP) untuk sesi tim ber-harness. Mode MOCK tak
  // membuat runner nyata supaya tes dan demo tak menjalankan `agy`.
  const acpRunners: AcpRunner[] = [];
  const harnessRunners: Record<string, HarnessRunner> =
    options.harnessRunners ??
    (env.MOCK?.trim().toLowerCase() === "true"
      ? {}
      : Object.fromEntries(
          Object.values(ACP_AGENTS).map((def) => {
            const runner = createAcpRunner(def);
            acpRunners.push(runner);
            return [def.id, runner];
          }),
        ));
  const detectWindow = createWindowDetector();
  const commitStyleStore = options.commitStyle ?? defaultCommitStyleStore(env);

  const manager =
    options.sessions ??
    new SessionManager({
      runner: agentRunner,
      harnessRunners,
      resolveProvider: async (selection) =>
        detectWindow(resolveRegistryProvider(await loadRegistry(path, env), selection)),
      fallback: async (profileId) => {
        const registry = await loadRegistry(path, env);
        const selection = fallbackSelection(registry, profileId);
        return selection === undefined
          ? undefined
          : detectWindow(resolveRegistryProvider(registry, selection));
      },
      store: options.sessionStore,
      memoryBridge: memoryBridge?.bridge,
      ...(options.memory === undefined || env.JEJAK_AUTO_SUMMARY?.trim() === "0"
        ? {}
        : { onTurnEnd: autoSummary(options.memory) }),
      checkpoints,
      workspaces: workspaceResolver,
      extraDirectories: [attachments.root],
      mcpServers: options.mcpServers,
      commitStyle: () => commitStyleStore.get(),
      worktrees,
      allowBypass: env.JEJAK_ALLOW_BYPASS?.trim() !== "0",
      audit: options.audit,
      ...(options.claudeConfig === undefined ? {} : { claude: options.claudeConfig }),
      ...(options.sandbox === undefined
        ? {}
        : {
            sandbox: {
              store: options.sandbox,
              ...(options.home === undefined ? {} : { home: options.home }),
            },
          }),
      ...(options.home === undefined ? {} : { home: options.home }),
      ...(options.budget === undefined
        ? {}
        : {
            budget: {
              ...(options.usageLedger === undefined ? {} : { ledger: options.usageLedger }),
              store: options.budget,
            },
          }),
      secrets: {
        mode: secretsMode === "off" || secretsMode === "warn" ? secretsMode : "redact",
        blockPaths: env.JEJAK_SECRET_BLOCK?.trim() !== "0",
        ...(options.secretAllow === undefined ? {} : { allow: options.secretAllow }),
        ...(env.JEJAK_SECRETS_ENV?.trim() === "1"
          ? { loadEnvValues: loadEnvValuesFromDir }
          : {}),
      },
      ...(options.commandEnv === undefined ? {} : { commandEnv: options.commandEnv }),
      ...(teamCostCapUsd === undefined ? {} : { team: { costCapUsd: teamCostCapUsd } }),
      onSessionDeleted: (id) => {
        terminalGate.get()?.closeSession(id);
        return removeSessionUndo(
          options.undoDir ?? join(jejakHome(env), "undo"),
          id,
        );
      },
    });

  goalReporter.attach(
    (sessionId, report) => manager.reportGoal(sessionId, report),
    (sessionId) => manager.hasActiveGoal(sessionId),
  );

  // Adaptor tim: tipis di atas manajer sesi. Kepemilikan id diperiksa oleh
  // manajer (`childrenOf`/`childDetail`/`childReport`), bukan di sini.
  const childViewOf = (info: SessionInfo): TeamChildView => {
    const view: TeamChildView = {
      id: info.id,
      title: info.title,
      status: info.status,
    };
    if (info.team?.role !== undefined) view.role = info.team.role;
    return view;
  };
  // Rincian per anak dipakai agar giliran dan biaya ikut terisi.
  const childView = (parentId: string, info: SessionInfo): TeamChildView => {
    const detail = manager.childDetail(parentId, info.id);
    if (detail === undefined) return childViewOf(info);
    return {
      id: detail.id,
      title: detail.title,
      status: detail.status,
      ...(detail.role === undefined ? {} : { role: detail.role }),
      ...(detail.turns === undefined ? {} : { turns: detail.turns }),
      ...(detail.costUsd === undefined ? {} : { costUsd: detail.costUsd }),
    };
  };
  teamPort.attach({
    canSpawn: (sessionId) => manager.teamAvailable(sessionId),
    spawn: async (parentId, input) => {
      const info = await manager.spawnChild(parentId, input);
      return childView(parentId, info);
    },
    list: (parentId) => manager.childrenOf(parentId).map((info) => childView(parentId, info)),
    status: (parentId, childId): TeamChildDetail | undefined =>
      manager.childDetail(parentId, childId),
    result: (parentId, childId): TeamChildReport | undefined =>
      manager.childReport(parentId, childId),
    message: async (parentId, childId, text) => {
      // Kepemilikan diperiksa lebih dulu: `send`/`interrupt` tak memeriksanya.
      if (manager.childDetail(parentId, childId) === undefined) return undefined;
      return manager.send(childId, text);
    },
    stop: (parentId, childId) => {
      if (manager.childDetail(parentId, childId) === undefined) return undefined;
      return manager.interrupt(childId);
    },
  });

  reportNotePort.attach({
    add: (sessionId, note) => manager.addReportNote(sessionId, note),
  });

  // Katalog perintah slash: daftar dibaca dari SDK lalu disimpan sebentar
  // per folder kerja.
  const commandCatalog = new CommandCatalog({ runner: agentRunner });

  // Prompt tertahan: dibuat bersama manajer sesi. Tanpa store yang disuntik
  // isinya hanya di memori; server yang berjalan memakai store SQLite.
  const heldPrompts =
    options.heldPrompts ??
    new HeldPromptService({
      manager,
      store: options.heldPromptStore ?? new MemoryHeldPromptStore(),
    });

  // Tugas terjadwal: prompt yang dijalankan otomatis sebagai sesi baru.
  const scheduledTasks =
    options.scheduledTasks ??
    new ScheduledTaskService({
      manager,
      store: options.scheduledTaskStore ?? new MemoryScheduledTaskStore(),
    });

  // Folder yang boleh dipakai: folder sesi aktif (dan worktree miliknya).
  const sessionCwds = (): string[] => {
    const paths: string[] = [];
    for (const session of manager.list()) {
      if (session.archivedAt !== undefined) continue;
      paths.push(session.cwd);
      if (session.worktree?.path !== undefined) paths.push(session.worktree.path);
    }
    return paths;
  };

  // Proyek yang dikenal untuk pembacaan memory Claude Code (baca-saja):
  // folder kerja sesi beserta repo asal worktree miliknya. Daftar ini
  // harus sama dengan daftar proyek yang dilihat klien.
  const claudeProjects = (): ClaudeProjectEntry[] => {
    const seeds: ClaudeProjectSeed[] = [];
    for (const session of manager.list()) {
      const worktree = session.worktree;
      seeds.push({
        cwd: session.cwd,
        ...(worktree === undefined
          ? {}
          : { worktree: { path: worktree.path, repoRoot: worktree.repoRoot } }),
      });
    }
    return claudeProjectEntries(seeds, [options.cwd ?? process.cwd()]);
  };

  // Sinkron memory proyek Jejak ke folder memory Claude Code. Saklar default
  // mati; env `JEJAK_CLAUDE_SYNC` mengunci nilainya.
  const memorySyncStore = options.memorySync ?? defaultMemorySyncStore(env);
  const claudeSync = new ClaudeMemorySync({
    configRoot: claudeConfigRoot(env, options.home),
    enabled: () => resolveMemorySync(env, memorySyncStore.get()).enabled,
    projects: claudeProjects,
    ...(options.memory === undefined
      ? {}
      : { memories: () => options.memory?.listProjectMemories() ?? Promise.resolve([]) }),
  });
  // Perubahan memory memicu sinkron per peristiwa; kegagalannya tak pernah
  // menggagalkan operasi memory Jejak.
  const memoryService = options.memory;
  if (memoryService !== undefined) {
    memoryService.setChangeListener((event) =>
      event.kind === "simpan"
        ? claudeSync.apply(event.memory).then(() => undefined)
        : claudeSync.remove(event.memory).then(() => undefined),
    );
  }

  // Peluncur perintah: folder yang boleh dipakai adalah folder sesi aktif
  // (dan worktree miliknya); perintah hanya dijalankan lewat terminal.
  const runnerService =
    options.runnerService ??
    new RunnerService({
      store: new FileRunnerStore(options.runnerPath ?? runnerStorePath(env)),
      terminal: () => terminalGate.get(),
      allowedCwds: sessionCwds,
      audit: options.audit,
    });

  // Wiki proyek: hanya aktif bila ada penyedia git.
  const wikiService =
    options.wikiService ??
    (options.gitProviders === undefined
      ? undefined
      : new WikiService({
          root: options.wikiRoot ?? wikiRoot(env),
          providers: options.gitProviders,
          resolveRepo: defaultResolveRepo(options.gitProviders, options.gitAdapterDeps),
        }));

  // Autentikasi opsional: penjaga dipasang sesudah penjaga lokal (Host/Origin),
  // rute auth dipasang lebih dulu agar status dan login terjangkau.
  const authOptions = options.auth;
  const desktop = options.desktop;
  // Penyimpanan sandi milik pengguna; dibaca dinamis (perubahan langsung berlaku).
  const passwordStore = options.passwordStore ?? defaultPasswordStore(env);
  const internalVerifier: PasswordVerifier | undefined =
    authOptions === undefined
      ? undefined
      : typeof authOptions.password === "string"
        ? createVerifier(authOptions.password)
        : authOptions.password;
  // Verifier gabungan: sandi internal/CLI ATAU sandi tersimpan milik pengguna.
  const verifier: PasswordVerifier | undefined =
    internalVerifier === undefined
      ? undefined
      : isStoreVerifier(internalVerifier)
        ? internalVerifier
        : {
            verify(input: string): boolean {
              const candidate = typeof input === "string" ? input : "";
              if (internalVerifier.verify(candidate)) return true;
              return passwordStore.verify(candidate);
            },
          };
  const codec =
    authOptions === undefined
      ? undefined
      : createSessionCodec({
          port: authOptions.port,
          ...(desktop === undefined
            ? {}
            : { ttlMs: desktop.sessionTtlMs ?? DESKTOP_SESSION_TTL_MS }),
        });
  const throttle = createThrottle();
  const authPlugins: Elysia[] = [];

  if (codec !== undefined) {
    authPlugins.push(
      authGuard({
        codec,
        ...(desktop === undefined ? {} : { openPaths: [DESKTOP_ENTER_PATH] }),
      }),
    );
  }
  authPlugins.push(
    authRoutes({
      ...(verifier === undefined ? {} : { verifier }),
      ...(codec === undefined ? {} : { codec }),
      passwordStore,
      throttle,
      audit: options.audit,
      ...(desktop === undefined ? {} : { desktop: true }),
      ...(options.network === undefined ? {} : { network: options.network }),
      ...(authOptions?.secureCookie === undefined
        ? {}
        : { secureCookie: authOptions.secureCookie }),
    }),
  );
  // Rute masuk sekali pakai hanya ada pada mode desktop.
  if (desktop !== undefined && codec !== undefined) {
    authPlugins.push(
      desktopEnterRoutes({
        token: desktop.token,
        codec,
        throttle,
        ...(authOptions?.secureCookie === undefined
          ? {}
          : { secureCookie: authOptions.secureCookie }),
      }),
    );
  }

  let app = new Elysia()
    .use(
      localGuard({
        ...(options.allowedHosts === undefined
          ? {}
          : // Daftar host diizinkan diperluas, bukan mengganti daftar bawaan.
            { allowedHosts: [...DEFAULT_ALLOWED_HOSTS, ...options.allowedHosts] }),
        // Rute masuk desktop juga wajib lolos penjaga Host/Origin.
        ...(desktop === undefined ? {} : { guardedPrefixes: ["/api/", "/__desktop/"] }),
        // Listener jaringan hanya boleh melayani host privat, dan hanya lewat
        // jalur yang ditandai server sendiri (header tak bisa dipalsukan klien).
        // Hostname publik tunnel tersimpan juga diterima (persis).
        extraHostAllowed:
          options.network === undefined
            ? undefined
            : (hostname, request) =>
                isAllowedNetworkHost(
                  hostname,
                  request,
                  options.tunnel === undefined ? undefined : () => options.tunnel?.publicHost(),
                ),
      }),
    )
    .use(authPlugins)
    .use(providerRoutes({ path: options.providersPath, env: options.env, fetch: options.fetch, audit: options.audit }))
    .use(
      sdkRoutes({
        ...(options.sdk?.root === undefined ? {} : { root: options.sdk.root }),
        ...(options.sdk?.locate === undefined ? {} : { locate: options.sdk.locate }),
        ...(options.sdk?.verifyCli === undefined ? {} : { verifyCli: options.sdk.verifyCli }),
        ...(options.sdk?.isCompiled === undefined ? {} : { isCompiled: options.sdk.isCompiled }),
        env: options.env,
        fetch: options.fetch,
        audit: options.audit,
      }),
    )
    .use(
      sessionRoutes({
        manager,
        workspaces: workspaceResolver,
        repoSelection,
        audit: options.audit,
      }),
    )
    .use(heldRoutes({ service: heldPrompts, manager }))
    .use(goalRoutes({ manager, audit: options.audit }))
    .use(worktreeRoutes({ manager, service: worktrees, audit: options.audit }))
    .use(
      secretAllowRoutes({
        manager,
        store: options.secretAllow,
        audit: options.audit,
      }),
    )
    .use(
      fileRoutes({
        manager,
        workspaces: workspaceResolver,
        repoSelection,
        env: options.env,
        undoDir: options.undoDir,
        editEnabled: env.JEJAK_FILE_EDIT?.trim() !== "0",
        audit: options.audit,
      }),
    )
    .use(attachmentRoutes({ store: attachments }))
    .use(checkpointRoutes({ manager, service: checkpoints, audit: options.audit }))
    .use(
      gitRoutes({
        manager,
        workspaces: workspaceResolver,
        enabled: env.JEJAK_GIT?.trim() !== "0",
        writeEnabled: env.JEJAK_GIT_WRITE?.trim() !== "0",
        audit: options.audit,
        commitStyle: () => commitStyleStore.get(),
        draft: {
          runner: agentRunner,
          cwd: jejakHome(env),
          // Model sesi; sesi ber-harness atau profil terhapus jatuh ke profil aktif.
          resolveProvider: async (session) => {
            const registry = await loadRegistry(path, env);
            if (session.harness === undefined && session.profileId !== "") {
              try {
                return await detectWindow(
                  resolveRegistryProvider(registry, {
                    profileId: session.profileId,
                    ...(session.model === undefined ? {} : { model: session.model }),
                  }),
                );
              } catch {
                // Profil sesi sudah dihapus.
              }
            }
            return detectWindow(resolveRegistryProvider(registry, {}));
          },
        },
      }),
    )
    .use(memoryRoutes({ service: options.memory, audit: options.audit }))
    .use(
      claudeMemoryRoutes({
        projects: claudeProjects,
        env,
        ...(options.home === undefined ? {} : { home: options.home }),
      }),
    )
    .use(
      claudeMemorySyncRoutes({
        store: memorySyncStore,
        env,
        sync: claudeSync,
        audit: options.audit,
      }),
    )
    .use(
      featuresRoutes({
        store: featureStore,
        env,
        state: featureState,
        apply: applyFeature,
        audit: options.audit,
      }),
    )
    .use(terminalRoutes({ manager: () => terminalGate.get(), audit: options.audit }))
    .use(browserRoutes({ manager: () => browserGate.get(), audit: options.audit }))
    .use(runnerRoutes({ runner: runnerService }))
    .use(questionRoutes({ service: questionService, audit: options.audit }))
    .use(
      indexerRoutes({
        providers: options.gitProviders,
        indexer: options.indexer,
        audit: options.audit,
        adapterDeps: options.gitAdapterDeps,
      }),
    )
    .use(
      wikiRoutes({
        wiki: wikiService,
        providers: options.gitProviders,
        audit: options.audit,
        allowedCwds: sessionCwds,
      }),
    )
    .use(workspaceRoutes({ service: options.workspaces, audit: options.audit }))
    .use(
      fsRoutes({
        ...(options.fsHome === undefined ? {} : { home: options.fsHome }),
        enabled: env.JEJAK_FS_BROWSE?.trim() !== "0",
      }),
    )
    .use(mcpServerRoutes({ service: options.mcpServers, fetch: options.fetch, audit: options.audit }))
    .use(auditRoutes({ store: options.audit }))
    .use(networkRoutes({ network: options.network, audit: options.audit }))
    .use(
      budgetRoutes({
        store: options.budget,
        ledger: options.usageLedger,
        ...(options.sessions !== undefined ||
          options.usageLedger === undefined ||
          options.budget === undefined
          ? {}
          : { sessionCostUsd: (id: string) => manager.sessionCostUsd(id) }),
        audit: options.audit,
      }),
    )
    .use(
      usageRoutes({
        ...(options.usageLedger === undefined ? {} : { ledger: options.usageLedger }),
        retentionDays: usageRetentionDays(env),
        // Judul sesi diambil dari manajer sesi; tanpa itu klien memakai daftarnya.
        titles: (ids) => {
          const wanted = new Set(ids);
          const found: Record<string, string> = {};
          for (const session of manager.list()) {
            if (!wanted.has(session.id)) continue;
            found[session.id] = session.title;
          }
          return found;
        },
      }),
    )
    .use(
      claudeConfigRoutes({
        store: options.claudeConfig,
        ...(options.home === undefined ? {} : { home: options.home }),
        audit: options.audit,
      }),
    )
    .use(sandboxRoutes({ store: options.sandbox, audit: options.audit }))
    .get("/api/health", () => ({ ok: true, name: "jejak", version: VERSION }))
    .use(
      infoRoutes({
        cwd: options.cwd,
        mock: env.MOCK?.trim().toLowerCase() === "true",
      }),
    );
  if (memoryBridge !== undefined) {
    app = app.use(memoryBridge.routes);
  }
  // Rute tugas terjadwal dipasang sebelum rute klien. Rantai `.use()` yang
  // terlalu panjang membuat tipe Elysia terlalu dalam untuk dihitung
  // TypeScript, jadi pemasangan ini dibiarkan di luar rantai.
  (app as unknown as Elysia).use(scheduleRoutes({ service: scheduledTasks }));
  // Rute agent ACP (Pengaturan) juga di luar rantai demi alasan yang sama.
  (app as unknown as Elysia).use(
    acpAgentsRoutes({
      ...(acpProbe === undefined ? {} : { probe: acpProbe }),
      ...(options.acpWhich === undefined ? {} : { which: options.acpWhich }),
      cwd: jejakHome(env),
      audit: options.audit,
    }),
  );
  // Rute desain dipasang di luar rantai demi alasan yang sama.
  (app as unknown as Elysia).use(
    designRoutes({
      manager,
      workspaces: workspaceResolver,
      allowGoogleFonts: env.JEJAK_DESIGN_GOOGLE_FONTS?.trim() === "1",
      editEnabled: env.JEJAK_FILE_EDIT?.trim() !== "0",
      audit: options.audit,
      captures,
    }),
  );
  // Rute tunnel dipasang di luar rantai demi alasan yang sama.
  (app as unknown as Elysia).use(
    tunnelRoutes({ tunnel: options.tunnel, audit: options.audit }),
  );
  // Statistik proses server (tab Kinerja) juga di luar rantai.
  (app as unknown as Elysia).use(systemRoutes());
  // Rute env perintah dipasang di luar rantai demi alasan yang sama.
  (app as unknown as Elysia).use(
    commandEnvRoutes({
      manager,
      store: options.commandEnv,
      audit: options.audit,
    }),
  );
  // Rute perintah slash dipasang di luar rantai demi alasan yang sama.
  (app as unknown as Elysia).use(
    commandRoutes({ catalog: commandCatalog, manager }),
  );
  // Rute marketplace dan pemasangan plugin juga di luar rantai.
  (app as unknown as Elysia).use(
    pluginMarketRoutes({
      store: options.claudeConfig,
      ...(options.home === undefined ? {} : { home: options.home }),
      audit: options.audit,
      ...(pluginInstaller === undefined ? {} : { installer: pluginInstaller }),
    }),
  );
  // Rute laporan sesi dipasang di luar rantai karena batas kedalaman tipe Elysia.
  (app as unknown as Elysia).use(
    reportRoutes({
      manager,
      ...(workspaceResolver === undefined ? {} : { workspaces: workspaceResolver }),
      repoSelection,
      ...(options.audit === undefined ? {} : { audit: options.audit }),
      ...(options.budget === undefined ? {} : { budget: options.budget }),
      ...(options.usageLedger === undefined ? {} : { ledger: options.usageLedger }),
    }),
  );
  // Rute gaya pesan commit dipasang di luar rantai demi alasan yang sama.
  (app as unknown as Elysia).use(
    commitStyleRoutes({ store: commitStyleStore, audit: options.audit }),
  );
  // Rute narator dipasang di luar rantai karena batas kedalaman tipe Elysia.
  const naratorSettingsStore = options.naratorSettings ?? defaultNaratorSettingsStore(env);
  const naratorService = new NaratorService({
    runner: agentRunner,
    manager,
    resolveProvider: async (selection) =>
      detectWindow(resolveRegistryProvider(await loadRegistry(path, env), selection)),
    selection: () => naratorSettingsStore.get(),
    cwd: jejakHome(env),
    heldPrompts,
    ...(questionService === undefined ? {} : { questions: questionService }),
    // Runner tiruan tidak memanggil server model, jadi sambungannya tak perlu dicek.
    ...(modeMock ? { probe: async () => true } : {}),
  });
  (app as unknown as Elysia).use(
    naratorRoutes({
      service: naratorService,
      settings: naratorSettingsStore,
      loadRegistry: () => loadRegistry(path, env),
      audit: options.audit,
    }),
  );
  // Di luar rantai: satu `.use` lagi membuat tipe Elysia terlalu dalam (TS2589).
  app.use(androidRoutes({ manager: () => androidGate.get(), audit: options.audit }));
  const result = app.use(clientRoutes(options.client));
  if (memoryBridge !== undefined) {
    // Seam untuk tes dan integrasi in-process: membuka sesi memory tanpa HTTP.
    (result as unknown as { memoryBridge?: MemoryBridge }).memoryBridge =
      memoryBridge.bridge;
  }
  // Seam untuk penutupan: manajer fitur ditutup saat server berhenti.
  (result as unknown as { featureGates?: FeatureGates }).featureGates = {
    terminal: terminalGate,
    browser: browserGate,
    android: androidGate,
  };
  // Seam untuk penutupan runner ACP yang dibuat di sini.
  (result as unknown as { acpRunners?: AcpRunner[] }).acpRunners = acpRunners;
  // Seam untuk jam tahanan: server menyalakan dan mematikan layanannya.
  (result as unknown as { heldPrompts?: HeldPromptService }).heldPrompts = heldPrompts;
  // Seam untuk jam tugas terjadwal: sama seperti tahanan.
  (result as unknown as { scheduledTasks?: ScheduledTaskService }).scheduledTasks =
    scheduledTasks;
  // Seam untuk katalog perintah: dipakai tes dan integrasi in-process.
  (result as unknown as { commands?: CommandCatalog }).commands = commandCatalog;
  return result;
}

/** Upgrade WebSocket terminal, Android, lalu input browser. */
function maybeUpgradeSockets(
  request: Request,
  response: Response,
  server: Parameters<typeof maybeUpgradeTerminal>[2],
): Response | undefined {
  const lanjut = maybeUpgradeAndroid(
    request,
    maybeUpgradeTerminal(request, response, server),
    server,
  );
  return maybeUpgradeBrowser(request, lanjut, server);
}

function mcpUrlFor(host: string, port: number, secure: boolean): string {
  const safeHost = host === "0.0.0.0" || host === "::" ? "127.0.0.1" : host;
  return `${secure ? "https" : "http"}://${safeHost}:${port}/mcp`;
}

/** Daftar antarmuka jaringan lokal; dipakai menyusun URL akses jaringan. */
function localNetworkInterfaces(): NetworkInterfaceEntry[] {
  const entries: NetworkInterfaceEntry[] = [];
  for (const list of Object.values(osNetworkInterfaces())) {
    for (const item of list ?? []) {
      entries.push({
        address: item.address,
        family: item.family,
        internal: item.internal,
      });
    }
  }
  return entries;
}

export function startServer(options: ServeOptions = {}): ServeHandle {
  const host = options.host ?? process.env.HOST ?? "127.0.0.1";
  const requestedPort = options.port ?? Number(process.env.PORT ?? 3000);
  const store = defaultSessionStore(process.env);
  // Prompt tertahan disimpan di server supaya bertahan dari muat ulang.
  const heldStore = defaultHeldPromptStore(process.env);
  // Tugas terjadwal juga disimpan di server: jadwal harus tetap berlaku
  // setelah server mati.
  const scheduleStore = defaultScheduledTaskStore(process.env);
  const memoryStore = defaultMemoryStore(process.env);
  const memory =
    memoryStore === undefined
      ? undefined
      : new MemoryService({ store: memoryStore, cwd: process.cwd() });
  // Sekali saat server mulai: ringkasan sesi lama yang masih usulan ditolak.
  if (memory !== undefined) void pruneSessionSummaries(memory, true);
  const checkpointsDisabled = process.env.JEJAK_CHECKPOINTS?.trim() === "0";
  const checkpoints = checkpointsDisabled
    ? undefined
    : new CheckpointService({ root: join(jejakHome(), "checkpoints") });
  const workspaces = defaultWorkspaceService(process.env);
  const mcpServers = defaultMcpServerService(process.env);
  const audit = defaultAuditStore(process.env);
  const secretAllow = defaultSecretAllowStore(process.env);
  const commandEnv = defaultCommandEnvStore(process.env);
  const budget = defaultBudgetStore(process.env);
  const usageLedger = defaultUsageLedger(process.env);
  const claudeConfig = defaultClaudeConfigStore(process.env);
  const sandbox = defaultSandboxStore(process.env);
  const questions = defaultQuestionStore(process.env);
  // Terminal dan browser dibuat malas oleh gerbang fitur: statusnya berasal
  // dari env dan saklar di Pengaturan, bukan dari pembuatan di awal.
  const gitProviders = defaultGitProviderStore(process.env);
  const indexer =
    gitProviders === undefined ? undefined : new RepoIndexer({ root: indexRoot(process.env) });

  // Server diikat lebih dulu supaya port NYATA diketahui (mode desktop memakai
  // port acak dari OS). Aplikasi dirakit sesudah port diketahui, sehingga nama
  // cookie sesi, URL MCP, dan pesan log memakai port yang benar.
  const holder: { app?: ReturnType<typeof createApp> } = {};
  // Manajer terminal dibaca per soket dari gerbang fitur aplikasi; aplikasi
  // baru dirakit setelah port diketahui.
  const terminalManager = (): TerminalManager | undefined =>
    (holder.app as unknown as { featureGates?: FeatureGates } | undefined)?.featureGates
      ?.terminal.get();
  const androidManager = (): AndroidManager | undefined =>
    (holder.app as unknown as { featureGates?: FeatureGates } | undefined)?.featureGates
      ?.android.get();
  const browserManager = (): BrowserManager | undefined =>
    (holder.app as unknown as { featureGates?: FeatureGates } | undefined)?.featureGates
      ?.browser.get();
  // Penyimpanan sandi dan jaringan dipakai bersama oleh aplikasi dan manajer.
  const passwordStore = defaultPasswordStore(process.env);
  const networkStore = defaultNetworkStore(process.env);
  // Tanpa sandi dari flag: pakai sandi tersimpan milik pengguna sebagai sumber
  // autentikasi. Ini juga menjamin listener jaringan selalu di belakang
  // penjaga autentikasi (cookie).
  const storedPassword =
    options.password === undefined && passwordStore.has()
      ? createStoreVerifier(passwordStore)
      : undefined;
  // Autentikasi aktif bila aplikasi memakai penjaga cookie. Listener jaringan
  // hanya boleh hidup kalau penjaga ini aktif.
  const authActive = options.password !== undefined || storedPassword !== undefined;
  // Manajer akses dari jaringan hanya dibuat bila listener utama loopback:
  // server yang sudah terbuka ke jaringan tak boleh menambah listener kedua.
  // Tunnel Cloudflare hanya ada bersama manajer jaringan (butuh listener-nya).
  // Satu handler websocket untuk semua listener.
  const websocket = muxWebsocket(
    terminalWebsocket(terminalManager),
    androidWebsocket(androidManager, audit),
    browserInputWebsocket(browserManager),
  );
  const tunnelTokenStore = defaultTunnelTokenStore(process.env);
  const tunnel: TunnelManager | undefined =
    isLoopbackHostname(host)
      ? new TunnelManager({
          spawn: spawnCloudflared,
          which: (name) => whichBinary(name),
          store: networkStore,
          tokenStore: tunnelTokenStore,
          passwordStore,
          network: {
            status: (): { listening: boolean } => ({
              listening: network?.status().listening === true,
            }),
          },
        })
      : undefined;
  const network: NetworkManager | undefined = isLoopbackHostname(host)
    ? new NetworkManager({
        serve: (opts) =>
          Bun.serve({
            hostname: opts.hostname,
            port: opts.port,
            idleTimeout: 30,
            websocket,
            fetch: async (request, srv) =>
              maybeUpgradeSockets(request, await opts.fetch(request, srv), srv),
          }),
        networkInterfaces: localNetworkInterfaces,
        passwordStore,
        store: networkStore,
        authActive: () => authActive,
        ...(tunnel === undefined ? {} : { publicHost: () => tunnel.publicHost() }),
        // Jaringan dimatikan berarti tunnel ikut berhenti.
        ...(tunnel === undefined
          ? {}
          : {
              onStopped: () => {
                void tunnel.disable();
              },
            }),
        handle: (request) => {
          const pending = holder.app;
          if (pending === undefined) {
            return new Response("Jejak belum siap", { status: 503 });
          }
          return pending.handle(request);
        },
        ...(audit === undefined ? {} : { audit }),
      })
    : undefined;
  // Pembungkus listener utama: header penanda dari klien dibuang dan
  // `x-jejak-peer` diisi dari socket sendiri.
  const mainHandler = mainFetch(
    (request) => {
      const pending = holder.app;
      if (pending === undefined) {
        return new Response("Jejak belum siap", { status: 503 });
      }
      return pending.handle(request);
    },
    (request, srv) => srv?.requestIP?.(request)?.address,
  );
  const server = Bun.serve({
    hostname: host,
    port: requestedPort,
    // Sama dengan bawaan `.listen` Elysia (30 dtk); bawaan Bun (10 dtk) lebih pendek
    // dari jeda ping SSE (15 dtk) sehingga aliran sesi bisa terputus.
    idleTimeout: 30,
    websocket,
    fetch: async (request, srv) =>
      maybeUpgradeSockets(request, await mainHandler(request, srv), srv),
    ...(options.tls === undefined ? {} : { tls: options.tls }),
  });
  const port = server.port ?? requestedPort;
  const mcpUrl = mcpUrlFor(host, port, options.tls !== undefined);

  const app = createApp({
    sessionStore: store,
    heldPromptStore: heldStore,
    scheduledTaskStore: scheduleStore,
    memory,
    mcpUrl,
    checkpoints,
    workspaces,
    passwordStore,
    ...(network === undefined ? {} : { network }),
    ...(tunnel === undefined ? {} : { tunnel }),
    ...(options.allowHosts === undefined ? {} : { allowHosts: options.allowHosts }),
    ...(options.password === undefined && storedPassword === undefined
      ? {}
      : {
          auth: {
            password: options.password ?? storedPassword!,
            port,
            ...(options.secureCookie === undefined ? {} : { secureCookie: options.secureCookie }),
          },
        }),
    ...(options.desktopToken === undefined
      ? {}
      : {
          desktop: {
            token: options.desktopToken,
            ...(options.sessionTtlMs === undefined ? {} : { sessionTtlMs: options.sessionTtlMs }),
          },
        }),
    ...(mcpServers === undefined ? {} : { mcpServers }),
    ...(audit === undefined ? {} : { audit }),
    ...(secretAllow === undefined ? {} : { secretAllow }),
    ...(commandEnv === undefined ? {} : { commandEnv }),
    ...(budget === undefined ? {} : { budget }),
    ...(usageLedger === undefined ? {} : { usageLedger }),
    ...(claudeConfig === undefined ? {} : { claudeConfig }),
    ...(sandbox === undefined ? {} : { sandbox }),
    ...(questions === undefined ? {} : { questions }),
    ...(gitProviders === undefined || indexer === undefined ? {} : { gitProviders, indexer }),
  });
  holder.app = app;
  // Supaya konteks permintaan punya `server` (alamat socket untuk throttle).
  app.server = server;
  const gates = (app as unknown as { featureGates?: FeatureGates }).featureGates;
  // Jam tahanan dinyalakan di server yang berjalan, bukan di createApp:
  // tes memakai sapuan manual.
  const heldService = (app as unknown as { heldPrompts?: HeldPromptService }).heldPrompts;
  if (heldService !== undefined) heldService.start();
  // Jam tugas terjadwal dinyalakan di server yang berjalan, bukan di
  // createApp: tes memakai sapuan manual.
  const scheduledService = (app as unknown as { scheduledTasks?: ScheduledTaskService })
    .scheduledTasks;
  if (scheduledService !== undefined) scheduledService.start();
  // Listener jaringan (bila diizinkan sebelumnya) dinyalakan lagi. Tunnel
  // menyala sesudahnya: syaratnya listener jaringan menyala.
  if (network !== undefined) {
    void network.start().then(() => tunnel?.start());
  }

  console.log(
    `Jejak ${VERSION} siap di ${options.tls === undefined ? "http" : "https"}://${host}:${port}`,
  );
  const closers: Array<() => void> = [];
  if (tunnel !== undefined) closers.push(() => void tunnel.stop());
  if (network !== undefined) closers.push(() => void network.stop());
  if (store !== undefined) closers.push(() => store.close());
  if (heldService !== undefined) closers.push(() => heldService.close());
  if (scheduledService !== undefined) closers.push(() => scheduledService.close());
  if (memoryStore !== undefined) closers.push(() => memoryStore.close());
  if (audit !== undefined) closers.push(() => audit.close());
  if (usageLedger !== undefined) closers.push(() => usageLedger.close());
  // Proses agent eksternal (ACP) ditutup saat server berhenti.
  const acpRunners = (app as unknown as { acpRunners?: AcpRunner[] }).acpRunners;
  if (acpRunners !== undefined) {
    closers.push(() => {
      for (const runner of acpRunners) {
        try {
          runner.dispose();
        } catch {
          // Penutupan proses agent tak boleh menahan penghentian server.
        }
      }
    });
  }
  // Jalur keluar proses (sinyal/`exit`) tak boleh menunggu: bunuh Chrome seketika.
  if (gates !== undefined) {
    closers.push(() => {
      void gates.terminal.shutdown().catch(() => undefined);
      // Manajer diambil lebih dulu: `shutdown()` melepasnya dari gerbang.
      const browser = gates.browser.peek();
      void gates.browser.shutdown().catch(() => undefined);
      // Penanda permanen: setelah keluar, browser tak boleh menyalakan
      // Chrome lagi (Chrome yang baru luncur tak boleh jadi yatim).
      browser?.shutdownSync();
      const android = gates.android.peek();
      android?.shutdownSync();
      void gates.android.shutdown().catch(() => undefined);
    });
  }
  // Penutup yang boleh menunggu (dipakai `stop()`).
  const asyncClosers: Array<() => Promise<void>> = [];
  if (tunnel !== undefined) asyncClosers.push(async () => tunnel.stop());
  if (network !== undefined) asyncClosers.push(async () => network.stop());
  if (gates !== undefined) {
    asyncClosers.push(async () => {
      await gates.terminal.shutdown();
      await gates.browser.shutdown();
      await gates.android.shutdown();
    });
  }
  let sudahTutup = false;
  const close = (): void => {
    if (sudahTutup) return;
    sudahTutup = true;
    for (const closer of closers) closer();
  };
  if (closers.length > 0) {
    process.once("exit", close);
    for (const signal of ["SIGINT", "SIGTERM"] as const) {
      process.once(signal, () => {
        close();
        process.exit(0);
      });
    }
  }
  return {
    app,
    host,
    port,
    async stop(): Promise<void> {
      close();
      await server.stop(true);
      for (const closer of asyncClosers) await closer();
    },
  };
}
