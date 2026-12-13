import { collectFromEvents } from "./collect";
import { pickFocusFiles } from "./focus";
import { evaluateRules, isCodeFile, type RuleContext } from "./rules";
import type { ReportInput, SessionReport } from "./types";

/**
 * Menyusun laporan akhir sesi secara murni dan deterministik dari event,
 * diff berkas per repo, audit rahasia, anggaran, catatan agent, dan state centang.
 */
export function buildSessionReport(input: ReportInput): SessionReport {
  const collected = collectFromEvents(input.events);
  const ctx: RuleContext = { input, collected };

  const doneSet = new Set(input.doneIds ?? []);
  const actions = evaluateRules(ctx).map((action) => ({
    ...action,
    done: doneSet.has(action.id),
  }));

  const focus = pickFocusFiles(ctx);

  const blockers = actions.filter(
    (action) => action.level === "penghalang" && !action.done,
  ).length;

  const totalFiles = input.changes.reduce((sum, repo) => sum + repo.files.length, 0);
  const hasCodeChanges = input.changes.some((repo) =>
    repo.files.some((file) => isCodeFile(file.path)),
  );

  let state: "siap" | "belum-siap" | "tanpa-bukti";
  if (blockers > 0) {
    state = "belum-siap";
  } else if (totalFiles === 0 || (hasCodeChanges && collected.tests.length === 0)) {
    state = "tanpa-bukti";
  } else {
    state = "siap";
  }

  return {
    sessionId: input.sessionId,
    basedOnSeq: collected.basedOnSeq,
    truncated: input.truncated,
    verdict: { state, blockers },
    actions,
    focus,
    summary: collected.summary,
    tests: collected.tests,
    commands: collected.commands,
    permissions: {
      asked: collected.permissions.asked,
      allowed: collected.permissions.allowed,
      denied: collected.permissions.denied.map(({ seq, name, detail }) => ({
        seq,
        name,
        detail,
      })),
    },
    sandbox: collected.sandbox,
    files: input.changes,
    ...(input.cost === undefined ? {} : { cost: input.cost }),
  };
}
