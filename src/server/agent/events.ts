import type { EffortLevel } from "./effort";
import type { ResolvedProvider } from "../provider";
import type { TurnSpeed } from "./speed-meter";
import type { CommitStyleSettings } from "../../shared/commit-style";

export type PermissionMode = "default" | "acceptEdits" | "plan" | "bypassPermissions";

export type AgentEvent =
  | { type: "session"; sessionId: string; model?: string; modelLabel?: string }
  | { type: "text"; text: string; parentToolUseId?: string }
  | { type: "thinking"; text: string; parentToolUseId?: string }
  /** Potongan teks yang sedang mengalir; transien (tidak disimpan), digantikan event `text` final. */
  | { type: "text_delta"; text: string; parentToolUseId?: string }
  /** Ukuran konteks (token) setelah satu panggilan model; tampil sebagai cincin penggunaan. */
  | { type: "context"; tokens: number; window?: number }
  | { type: "tool_call"; id: string; name: string; input: unknown; parentToolUseId?: string }
  | { type: "tool_result"; id: string; output: string; isError: boolean }
  | {
      type: "result";
      ok: boolean;
      summary?: string;
      error?: string;
      costUsd?: number;
      inputTokens?: number;
      outputTokens?: number;
      cacheReadTokens?: number;
      cacheWriteTokens?: number;
      estimatedCostUsd?: number;
      numTurns?: number;
      /** Giliran berakhir galat karena batas langkah (`error_max_turns`). */
      maxTurns?: boolean;
      /** Ukuran konteks (token) pada panggilan model terakhir giliran ini. */
      contextTokens?: number;
      /** `contextTokens` adalah perkiraan (usage per pesan tak bisa dipercaya). */
      contextEstimated?: boolean;
      /** Jendela konteks model menurut SDK; perkiraan untuk model non-Claude. */
      contextWindow?: number;
      /**
       * `uuid` pesan assistant terakhir giliran ini; jangkar untuk mundur
       * percakapan. Tidak ada bila runner tidak memberi uuid.
       */
      anchorUuid?: string;
      /** Lama giliran ini (waktu dinding) sejak mulai jalan sampai `result`. */
      durationMs?: number;
      /** Jumlah durasi semua giliran sesi sampai dan termasuk giliran ini. */
      totalDurationMs?: number;
      /** Kecepatan model menulis pada giliran ini; tak ada bila tak terukur. */
      speed?: TurnSpeed;
    }
  | { type: "error"; message: string }
  | {
      type: "permission_request";
      id: string;
      toolUseId?: string;
      name: string;
      input: unknown;
      /** Batas waktu keputusan (ISO); setelah itu izin ditolak otomatis. */
      expiresAt?: string;
    }
  | {
      type: "permission_resolved";
      id: string;
      decision: "allow" | "deny";
      message?: string;
      /** Jawaban pengguna untuk AskUserQuestion (pertanyaan -> jawaban). */
      answers?: Record<string, string>;
    }
  | { type: "notice"; text: string; level?: "info" | "warn" }
  /**
   * Saran prompt berikutnya (pesan SDK `prompt_suggestion`).
   *
   * Transien: tidak mengubah status sesi dan tidak dihitung sebagai event
   * percakapan, jadi tak bisa dimundurkan.
   */
  | { type: "suggestion"; text: string }
  /**
   * Pesan pengguna. `auto: "goal"` menandai pesan yang dibuat otomatis oleh
   * loop Goal (bukan ketikan pengguna); pesan ini tidak bisa dimundurkan.
   * `at` = waktu pesan masuk (ms epoch); tidak ada di event lama.
   */
  | { type: "user_message"; text: string; auto?: "goal"; at?: number }
  /**
   * Perubahan satu tugas latar belakang (pesan SDK `task_started`,
   * `task_updated`, `task_notification`). `status` "running" untuk awal;
   * lainnya status akhir. `at` = waktu event (ms epoch) untuk lama berjalan.
   */
  | {
      type: "bg_task";
      taskId: string;
      status: BackgroundTaskStatus;
      at: number;
      description?: string;
      /** Jenis tugas SDK, mis. `local_bash`, `local_agent`, `monitor`. */
      kind?: string;
      toolUseId?: string;
      summary?: string;
      /** `false` untuk tugas latar depan (tak masuk daftar tugas latar). */
      background?: boolean;
    }
  /** Himpunan id tugas latar yang masih hidup (`background_tasks_changed`; ganti total). */
  | { type: "bg_tasks_sync"; taskIds: string[]; at: number };

export type BackgroundTaskStatus = "running" | "completed" | "failed" | "stopped";

export const PERMISSION_EXPIRED_MESSAGE = "waktu izin habis";
export const PERMISSION_STOPPED_MESSAGE = "sesi dihentikan";
/** Izin yang menggantung karena proses mati mendadak (aplikasi berhenti). */
export const PERMISSION_INTERRUPTED_MESSAGE = "sesi terputus";

export interface PermissionRequest { toolUseId?: string; name: string; input: unknown }
export type PermissionDecision =
  | { behavior: "allow"; updatedInput?: unknown }
  | { behavior: "deny"; message: string };
export type PermissionHandler = (request: PermissionRequest, signal: AbortSignal) => Promise<PermissionDecision>;

export interface RunMemory {
  url?: string;
  token?: string;
  indexLine: string;
  /** Nama tool yang tersedia untuk sesi ini (tanpa awalan `mcp__`). */
  tools?: string[];
  call(
    name: string,
    args: unknown,
  ): Promise<{
    text: string;
    isError: boolean;
    /** Gambar hasil tool (base64); tak pernah ikut ke event yang disimpan. */
    image?: { data: string; mimeType: string };
  }>;
}

export interface RunWorkspace {
  name: string;
  repos: { name: string; path: string; kind: string }[];
  additionalDirectories: string[];
}

/** Pengaturan sumber Claude untuk satu giliran (dihitung pemanggil). */
export interface RunClaudeConfig {
  /** Muat `~/.claude` lewat `settingSources: ["project","user"]`. */
  userSettings: boolean;
  /** `false` -> `settings: { disableAllHooks: true }` (hook Jejak tetap aktif). */
  hooksEnabled: boolean;
  /** Bila terdefinisi, hanya skill ini yang diaktifkan (filter konteks SDK). */
  skills?: string[];
  /** Path absolut plugin Claude Code yang aktif; diteruskan ke SDK. */
  plugins?: string[];
}

/** Server MCP eksternal yang aktif, diselesaikan per giliran dari layanan. */
export type ResolvedMcpServer =
  | { name: string; transport: "stdio"; command: string; args: string[]; env: Record<string, string> }
  | { name: string; transport: "http"; url: string; headers: Record<string, string> };

export interface RunInput {
  prompt: string;
  cwd: string;
  provider: ResolvedProvider;
  permissionMode?: PermissionMode;
  /** Tingkat upaya model; tanpa field ini opsi `effort` SDK tidak dikirim. */
  effort?: EffortLevel;
  signal?: AbortSignal;
  requestPermission?: PermissionHandler;
  resumeSessionId?: string;
  /**
   * Lanjutkan dari `resumeSessionId` tetapi simpan sebagai sesi SDK baru
   * (percakapan dicabang; riwayat sesi asal tidak berubah).
   */
  fork?: boolean;
  /**
   * Jangkar percakapan: uuid pesan assistant tempat percakapan dilanjutkan
   * (opsi SDK `resumeSessionAt`). Dipakai bersama `resumeSessionId` dan `fork`.
   */
  resumeAt?: string;
  /** Tanpa tool sama sekali (tool bawaan, MCP memory, dan MCP eksternal). */
  noTools?: boolean;
  /**
   * Alat tetap terdeklarasi tetapi semua pemakaiannya ditolak (chat samping):
   * riwayat yang di-fork berisi pemakaian alat, dan tanpa deklarasi sebagian
   * model menulis panggilan alat sebagai teks jawaban.
   */
  denyTools?: boolean;
  /**
   * System prompt kustom pengganti preset `claude_code` bawaan (mis. narator).
   * Tanpa field ini runner tetap memakai preset bawaan seperti biasa.
   */
  systemPrompt?: string;
  /**
   * Gaya pesan commit (dibaca per giliran): catatan system prompt, atribusi
   * SDK, dan penolak atribusi AI. Tanpa field ini perilaku lama persis.
   */
  commitStyle?: CommitStyleSettings;
  memory?: RunMemory;
  workspace?: RunWorkspace;
  /** Server MCP eksternal (nilai penuh); tidak pernah dikirim ke klien. */
  mcpServers?: ResolvedMcpServer[];
  /** Pengaturan sumber Claude; tanpa field ini perilaku lama persis. */
  claude?: RunClaudeConfig;
  /**
   * Skill Jejak untuk agent eksternal (ACP): nama, deskripsi singkat, dan jalur
   * SKILL.md yang boleh dibaca agent. Runner SDK mengabaikannya.
   */
  agentSkills?: { name: string; description: string; path: string }[];
  /**
   * Memory Claude Code proyek untuk agent eksternal (ACP): folder memory dan
   * isi MEMORY.md. Runner SDK mengabaikannya karena Claude Code membacanya sendiri.
   */
  agentClaudeMemory?: { dir: string; index: string };
  /** Folder tambahan yang boleh dibaca agent tanpa kartu izin (mis. lampiran pesan). */
  extraDirectories?: string[];
  /** Opsi `sandbox` SDK (opaque); tanpa field ini perilaku lama persis. */
  sandbox?: Record<string, unknown>;
  /**
   * Batas percobaan ulang API di dalam SDK (`CLAUDE_CODE_MAX_RETRIES`). Diisi saat
   * ada profil cadangan agar fallback tidak menunggu retry SDK yang panjang.
   */
  maxRetries?: number;
  /**
   * Kebijakan penolakan akses berkas rahasia. Mengembalikan alasan bila tool harus
   * ditolak lewat hook `PreToolUse`; `undefined` berarti diteruskan.
   */
  secretGuard?: (call: {
    toolName: string;
    toolInput: unknown;
    agentId?: string;
  }) => { reason: string; rule?: string } | undefined;
  /**
   * Berkas `.env` yang isinya dipakai sebagai variabel lingkungan perintah
   * Bash. Nilainya tak pernah dikirim ke model: `env` diteruskan ke opsi `env`
   * SDK dan output disamarkan lewat hook `PostToolUse`.
   */
  commandEnv?: {
    file: string;
    values: string[];
    keys: string[];
    env: Record<string, string>;
  };
  /**
   * Bila diisi, runner memakai input streaming dan memanggil callback ini dengan
   * fungsi `steer(text)` begitu giliran mulai, lalu dengan `undefined` saat giliran
   * berakhir. `steer` mengembalikan true bila pesan diterima giliran yang masih
   * berjalan, false bila giliran sudah tidak menerima pesan (pemanggil harus
   * menganggap pesan belum terkirim).
   */
  registerSteer?: (steer: ((text: string) => boolean) | undefined) => void;
  /**
   * Mendaftarkan fungsi penghenti tugas latar (`Query.stopTask`) selama giliran
   * berjalan, lalu `undefined` saat giliran berakhir.
   */
  registerStopTask?: (stop: ((taskId: string) => Promise<void>) | undefined) => void;
}

/** Satu perintah slash yang tersedia untuk sebuah folder kerja. */
export interface CommandInfo {
  /** Nama perintah tanpa garis miring (mis. `compact`). */
  name: string;
  description: string;
  /** Petunjuk argumen (mis. `<file>`); string kosong bila tak ada. */
  argumentHint: string;
  /** Nama lain yang menerima perintah sama. */
  aliases?: string[];
}

/** Masukan untuk membaca daftar perintah yang tersedia. */
export interface ListCommandsInput {
  cwd: string;
  /** Pengaturan sumber Claude; sama seperti saat satu giliran berjalan. */
  claude?: RunClaudeConfig;
  /** Provider aktif; dipakai untuk menyusun env SDK. */
  provider?: ResolvedProvider;
}

export interface AgentRunner {
  run(input: RunInput): AsyncIterable<AgentEvent>;
  /**
   * Daftar perintah slash yang tersedia.
   *
   * Opsional: runner lama (atau runner tiruan) tak punya, dan pemanggil
   * lalu memakai daftar bawaan.
   */
  listCommands?(input: ListCommandsInput): Promise<CommandInfo[]>;
}
