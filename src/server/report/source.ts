import { realpath } from "node:fs/promises";
import { basename } from "node:path";
import type { AuditStore } from "../audit/audit-store";
import { localDayStartIso } from "../budget/budget";
import type { BudgetStore } from "../budget/budget-store";
import type { UsageLedger } from "../budget/usage-ledger";
import { getChanges, type Changes } from "../files/changes";
import { sessionRepoView } from "../files/repo-root";
import type { RepoSelectionStore } from "../files/repo-selection";
import type {
  SequencedEvent,
  SessionInfo,
  SessionManager,
  WorkspaceResolver,
} from "../sessions/session-manager";
import type { AgentNote, RepoChanges, ReportInput } from "./types";

const AUDIT_SECRET_LIMIT = 500;

/** Hasil minimal pemeriksaan diff berkas per repo (kompatibel dengan `Changes`). */
export type ReportChangesResult = Pick<Changes, "files"> & {
  isRepo?: boolean;
  truncated?: boolean;
};

/** Bahan ringan dari `SessionManager.reportSource` tanpa membaca git. */
export interface ReportSourceData {
  info: SessionInfo;
  events: SequencedEvent[];
  costUsd: number;
  notes: AgentNote[];
}

export interface ReportSourceDeps {
  manager: Pick<SessionManager, "reportSource" | "reportDone">;
  workspaces?: WorkspaceResolver;
  /** Penyimpanan pilihan repo per folder untuk menyaring repo otomatis pada laporan. */
  repoSelection?: RepoSelectionStore;
  audit?: Pick<AuditStore, "list">;
  budget?: Pick<BudgetStore, "get">;
  ledger?: Pick<UsageLedger, "sumSince">;
  /** Bisa diganti di tes. Default: getChanges dari ../files/changes. */
  getChanges?: (root: string) => Promise<ReportChangesResult>;
  now?: () => Date;
}

/**
 * Menyusun `ReportInput` dari bahan sesi yang sudah diambil (memungkinkan rute
 * mengecek cache sebelum membaca git atau memanggil `reportSource` dua kali).
 */
export async function collectReportInputFromSource(
  id: string,
  source: ReportSourceData,
  deps: Omit<ReportSourceDeps, "manager">,
  doneIds?: string[],
): Promise<ReportInput> {
  const now = deps.now ?? (() => new Date());
  const fetchChanges = deps.getChanges ?? ((root: string) => getChanges(root));

  const events = source.events.map((item) => ({ seq: item.seq, event: item.event }));
  const firstEvent = source.events[0];
  const truncated = firstEvent !== undefined && firstEvent.seq > 1;

  const repoView = await sessionRepoView(source.info, deps.workspaces, {
    ...(deps.repoSelection === undefined ? {} : { selection: deps.repoSelection }),
  });

  const changes: RepoChanges[] = [];
  if (repoView !== undefined) {
    for (const repo of repoView.repos) {
      if (!repoView.shown.has(repo.name) || repo.missing) continue;
      try {
        const root = await realpath(repo.path);
        const result = await fetchChanges(root);
        if (result.isRepo === false || result.files.length === 0) continue;
        changes.push({
          repo: repo.name,
          files: result.files,
          ...(result.truncated === true ? { truncated: true } : {}),
        });
      } catch {
        // Lewati repo yang tidak bisa dibaca (bukan repo git, path hilang, dsb.).
      }
    }
  } else {
    try {
      const result = await fetchChanges(source.info.cwd);
      if (result.isRepo !== false && result.files.length > 0) {
        changes.push({
          repo: basename(source.info.cwd) || source.info.cwd,
          files: result.files,
          ...(result.truncated === true ? { truncated: true } : {}),
        });
      }
    } catch {
      // Lewati bila folder bukan repo git atau gagal dibaca.
    }
  }

  const uncommitted = changes.length > 0;

  const secrets =
    deps.audit === undefined
      ? undefined
      : {
          redacted: deps.audit.list({
            session: id,
            kind: "rahasia-disamarkan",
            limit: AUDIT_SECRET_LIMIT,
          }).length,
          blocked: deps.audit.list({
            session: id,
            kind: "rahasia-diblokir",
            limit: AUDIT_SECRET_LIMIT,
          }).length,
        };

  const usage = source.info.usage;
  const cost: NonNullable<ReportInput["cost"]> = {
    tokensIn: usage?.inputTokens ?? 0,
    tokensOut: usage?.outputTokens ?? 0,
    tokensCache: (usage?.cacheReadTokens ?? 0) + (usage?.cacheWriteTokens ?? 0),
  };
  if (source.costUsd > 0) {
    cost.usd = source.costUsd;
  }
  if (deps.budget !== undefined && deps.ledger !== undefined) {
    const dailyBudgetUsd = deps.budget.get().dailyUsd;
    if (dailyBudgetUsd !== undefined) {
      cost.dailyBudgetUsd = dailyBudgetUsd;
      cost.dailyUsedUsd = deps.ledger.sumSince(localDayStartIso(now()));
    }
  }

  return {
    sessionId: id,
    events,
    truncated,
    changes,
    uncommitted,
    cost,
    ...(secrets === undefined ? {} : { secrets }),
    ...(source.notes.length === 0
      ? {}
      : { agentNotes: source.notes.map((note) => ({ ...note })) }),
    ...(doneIds === undefined ? {} : { doneIds }),
  };
}

/** Mengumpulkan seluruh bahan laporan sesi dari manajer, git, audit, dan anggaran. */
export async function collectReportInput(
  id: string,
  deps: ReportSourceDeps,
): Promise<ReportInput> {
  const source = deps.manager.reportSource(id);
  const doneIds = deps.manager.reportDone(id);
  return collectReportInputFromSource(id, source, deps, doneIds);
}
