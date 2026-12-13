import type {
  ActionLevel,
  RepoChanges,
  ReportAction,
  SessionReport,
  TestRun,
} from "./api";

export type VerdictState = SessionReport["verdict"]["state"];
export type VerdictTone = "ok" | "bad" | "warn";
export type ActionLevelTone = "bad" | "warn" | "muted";

export interface ActionCounts {
  open: number;
  done: number;
  blockersOpen: number;
}

export interface TestSummary {
  passed: number;
  failed: number;
  skipped: number;
  unreadable: number;
}

export interface FileTotals {
  files: number;
  additions: number;
  deletions: number;
}

export function verdictLabel(state: VerdictState, blockers: number): string {
  switch (state) {
    case "siap":
      return "Siap merge menurut bukti yang ada";
    case "belum-siap":
      return `Belum siap merge · ${blockers} penghalang`;
    case "tanpa-bukti":
      return "Belum ada bukti yang cukup";
  }
}

export function verdictTone(state: VerdictState): VerdictTone {
  switch (state) {
    case "siap":
      return "ok";
    case "belum-siap":
      return "bad";
    case "tanpa-bukti":
      return "warn";
  }
}

export function levelLabel(level: ActionLevel): string {
  switch (level) {
    case "penghalang":
      return "Penghalang";
    case "perlu-dicek":
      return "Perlu dicek";
    case "saran":
      return "Saran";
  }
}

export function levelTone(level: ActionLevel): ActionLevelTone {
  switch (level) {
    case "penghalang":
      return "bad";
    case "perlu-dicek":
      return "warn";
    case "saran":
      return "muted";
  }
}

export function actionCounts(actions: readonly ReportAction[]): ActionCounts {
  let open = 0;
  let done = 0;
  let blockersOpen = 0;
  for (const action of actions) {
    if (action.done) {
      done += 1;
    } else {
      open += 1;
      if (action.level === "penghalang") blockersOpen += 1;
    }
  }
  return { open, done, blockersOpen };
}

export function sortActions(actions: readonly ReportAction[]): ReportAction[] {
  const open: ReportAction[] = [];
  const done: ReportAction[] = [];
  for (const action of actions) {
    if (action.done) done.push(action);
    else open.push(action);
  }
  return [...open, ...done];
}

export function testSummary(tests: readonly TestRun[]): TestSummary {
  let passed = 0;
  let failed = 0;
  let skipped = 0;
  let unreadable = 0;

  for (const run of tests) {
    const hasCounts =
      run.passed !== undefined || run.failed !== undefined || run.skipped !== undefined;
    if (hasCounts) {
      passed += run.passed ?? 0;
      failed += run.failed ?? 0;
      skipped += run.skipped ?? 0;
    } else {
      unreadable += 1;
    }
  }

  return { passed, failed, skipped, unreadable };
}

export function testSummaryText(tests: readonly TestRun[]): string {
  if (tests.length === 0) {
    return "Tidak ada tes yang dijalankan.";
  }
  const summary = testSummary(tests);
  if (summary.unreadable === tests.length) {
    return "Angka tes tidak terbaca.";
  }
  const base = `${summary.passed} lulus, ${summary.failed} gagal, ${summary.skipped} dilewati`;
  if (summary.unreadable > 0) {
    return `${base} · angka sebagian tidak terbaca`;
  }
  return base;
}

export function fileTotals(files: readonly RepoChanges[]): FileTotals {
  let totalFiles = 0;
  let additions = 0;
  let deletions = 0;

  for (const repo of files) {
    for (const file of repo.files) {
      totalFiles += 1;
      if (!file.binary) {
        additions += file.additions;
        deletions += file.deletions;
      }
    }
  }

  return { files: totalFiles, additions, deletions };
}

export function formatUsd(n: number): string {
  const safe = Number.isFinite(n) ? n : 0;
  const fixed = Math.abs(safe).toFixed(2).replace(".", ",");
  return safe < 0 ? `-$${fixed}` : `$${fixed}`;
}

export function formatTokens(n: number): string {
  const safe = Number.isFinite(n) ? Math.max(0, Math.round(n)) : 0;
  if (safe < 1_000) return String(safe);
  const k = Math.round(safe / 1_000);
  if (k < 1_000) return `${k}k`;
  return `${(safe / 1_000_000).toFixed(1).replace(".", ",")} jt`;
}

function escapeInline(text: string): string {
  return text.replace(/\r\n|\r|\n/g, " ").replace(/</g, "&lt;");
}

export function actionAsIssueMarkdown(action: ReportAction): string {
  const lines = [
    `### ${escapeInline(action.text)}`,
    "",
    `- Tingkat: ${levelLabel(action.level)}`,
  ];
  if (action.evidence.length > 0) {
    const evidence = action.evidence.map((item) => escapeInline(item.label)).join("; ");
    lines.push(`- Bukti: ${evidence}`);
  }
  return lines.join("\n");
}

/** Potongan teks butir: bagian di antara backtick tunggal ditandai sebagai kode. */
export interface TextPart {
  text: string;
  code: boolean;
}

/**
 * Pecah teks butir menjadi potongan biasa dan kode inline (`...`). Backtick
 * tanpa pasangan dibiarkan sebagai teks biasa.
 */
export function inlineCodeParts(text: string): TextPart[] {
  const parts: TextPart[] = [];
  const pattern = /`([^`]+)`/g;
  let last = 0;
  for (const match of text.matchAll(pattern)) {
    const start = match.index ?? 0;
    if (start > last) parts.push({ text: text.slice(last, start), code: false });
    parts.push({ text: match[1] ?? "", code: true });
    last = start + match[0].length;
  }
  if (last < text.length) parts.push({ text: text.slice(last), code: false });
  return parts;
}
