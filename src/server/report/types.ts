import type { AgentEvent } from "../agent/events";
import type { ChangedFile, ChangeStatus } from "../files/changes";

export type { AgentEvent, ChangedFile, ChangeStatus };

export interface ReportEvent {
  seq: number;
  event: AgentEvent;
}

export interface RepoChanges {
  repo: string;
  files: ChangedFile[];
  truncated?: boolean;
}

export type ActionLevel = "penghalang" | "perlu-dicek" | "saran";

export type ActionRule =
  | "migrasi-baru"
  | "tes-gagal-lalu-lulus"
  | "tanpa-bukti-tes"
  | "tes-gagal-terakhir"
  | "tes-dilewati"
  | "sandbox-ditolak"
  | "izin-ditolak"
  | "rahasia"
  | "todo-baru"
  | "logika-tanpa-tes"
  | "belum-dikomit"
  | "anggaran"
  | "catatan-agent"
  | "riwayat-terpotong";

export interface Evidence {
  label: string;
  seq?: number;
  path?: string;
  repo?: string;
}

export interface ReportAction {
  id: string;
  rule: ActionRule;
  level: ActionLevel;
  text: string;
  evidence: Evidence[];
  done: boolean;
}

export interface TestRun {
  seq: number;
  command: string;
  framework: string;
  ok: boolean;
  passed?: number;
  failed?: number;
  skipped?: number;
}

export interface CommandRun {
  seq: number;
  command: string;
  ok: boolean;
}

export interface FocusFile {
  repo: string;
  path: string;
  reasons: string[];
}

export interface AgentNote {
  text: string;
  level: "perlu-dicek" | "saran";
  seq?: number;
}

export interface ReportInput {
  sessionId: string;
  events: ReportEvent[];
  truncated: boolean;
  changes: RepoChanges[];
  uncommitted: boolean;
  secrets?: { redacted: number; blocked: number };
  cost?: {
    usd?: number;
    tokensIn: number;
    tokensOut: number;
    tokensCache: number;
    dailyBudgetUsd?: number;
    dailyUsedUsd?: number;
  };
  agentNotes?: AgentNote[];
  doneIds?: string[];
}

export interface SessionReport {
  sessionId: string;
  basedOnSeq: number;
  truncated: boolean;
  verdict: { state: "siap" | "belum-siap" | "tanpa-bukti"; blockers: number };
  actions: ReportAction[];
  focus: FocusFile[];
  summary: { text: string; source: "agent" | "kosong" };
  tests: TestRun[];
  commands: CommandRun[];
  permissions: {
    asked: number;
    allowed: number;
    denied: { seq: number; name: string; detail: string }[];
  };
  sandbox: { seq: number; line: string }[];
  files: RepoChanges[];
  cost?: ReportInput["cost"];
}
