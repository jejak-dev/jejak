import type {
  ActionLevel,
  ActionRule,
  Evidence,
  RepoChanges,
  ReportAction,
  SessionReport,
  SessionReportView,
  TestRun,
} from "./api";
import type { TimelineItem } from "./timeline";

export const REPORT_SECTION_IDS = [
  "actions",
  "focus",
  "summary",
  "files",
  "commands",
  "tests",
  "permissions",
  "cost",
] as const;

export type ReportSectionId = (typeof REPORT_SECTION_IDS)[number];

export const REPORT_SECTION_LABELS: Record<ReportSectionId, string> = {
  actions: "Perlu tindakan",
  focus: "Fokus review",
  summary: "Ringkasan",
  files: "Berkas",
  commands: "Perintah",
  tests: "Tes",
  permissions: "Izin dan sandbox",
  cost: "Biaya",
};

export const MR_SECTION_IDS: readonly ReportSectionId[] = [
  "actions",
  "focus",
  "summary",
  "tests",
];

export const FILE_EDIT_TOOL_NAMES = new Set([
  "Edit",
  "Write",
  "MultiEdit",
  "NotebookEdit",
]);

export interface ReportCardData {
  verdictState: VerdictState;
  blockers: number;
  openActions: number;
  files: number;
  testsText: string;
  costText?: string;
}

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

/** Urutkan bagian terpilih sesuai `REPORT_SECTION_IDS` tanpa duplikat. */
export function orderedSections(selected: Iterable<ReportSectionId>): ReportSectionId[] {
  const picked = new Set<ReportSectionId>(selected);
  return REPORT_SECTION_IDS.filter((id) => picked.has(id));
}

/**
 * True bila giliran terakhir sudah selesai (`result`) dan berisi minimal satu
 * pemanggilan tool pengubah berkas yang tidak gagal sejak pesan pengguna terakhir.
 */
export function lastTurnChangedFiles(items: readonly TimelineItem[]): boolean {
  const last = items[items.length - 1];
  if (last === undefined || last.kind !== "result") return false;
  for (let index = items.length - 2; index >= 0; index -= 1) {
    const item = items[index];
    if (item === undefined) continue;
    if (item.kind === "user") break;
    if (item.kind === "tool" && FILE_EDIT_TOOL_NAMES.has(item.name) && item.status !== "gagal") {
      return true;
    }
  }
  return false;
}

/** Aturan tindakan yang tidak cocok diminta ulang ke agent. */
export const AGENT_EXCLUDED_RULES: ReadonlySet<ActionRule> = new Set([
  "anggaran",
  "riwayat-terpotong",
  "izin-ditolak",
  "sandbox-ditolak",
]);

/** True bila butir belum selesai dan aturannya cocok dikerjakan ulang oleh agent. */
export function canAskAgent(action: ReportAction): boolean {
  return !action.done && !AGENT_EXCLUDED_RULES.has(action.rule);
}

/** Susun prompt untuk meminta agent mengerjakan satu butir tindakan laporan. */
export function actionAgentPrompt(action: ReportAction): string {
  const lines = [
    "Tolong kerjakan butir dari laporan sesi ini:",
    "",
    `[${levelLabel(action.level)}] ${action.text}`,
    "",
  ];
  if (action.evidence.length > 0) {
    lines.push("Bukti:");
    for (const item of action.evidence) {
      if (item.path !== undefined && item.path !== "") {
        const loc =
          item.repo !== undefined && item.repo !== "" ? `${item.repo}/${item.path}` : item.path;
        lines.push(`- ${item.label} (${loc})`);
      } else {
        lines.push(`- ${item.label}`);
      }
    }
    lines.push("");
  }
  lines.push("Setelah selesai, jelaskan singkat apa yang diubah dan jalankan tes yang relevan.");
  return lines.join("\n");
}

/** Nomor urut terbesar yang `<= target`; undefined bila tidak ada yang memenuhi. */
export function nearestSeqTarget(seqs: readonly number[], target: number): number | undefined {
  let best: number | undefined = undefined;
  for (const seq of seqs) {
    if (seq <= target && (best === undefined || seq > best)) {
      best = seq;
    }
  }
  return best;
}

/** Tujuan lompat dari satu bukti: nomor urut event didahulukan, lalu berkas. */
export function evidenceTarget(
  e: Evidence,
): { kind: "seq"; seq: number } | { kind: "file"; path: string; repo?: string } | undefined {
  if (e.seq !== undefined) {
    return { kind: "seq", seq: e.seq };
  }
  if (e.path !== undefined && e.path !== "") {
    return e.repo !== undefined && e.repo !== ""
      ? { kind: "file", path: e.path, repo: e.repo }
      : { kind: "file", path: e.path };
  }
  return undefined;
}

/** Ringkas laporan sesi menjadi angka-angka kartu di timeline. */
export function reportCardData(report: SessionReportView): ReportCardData {
  const counts = actionCounts(report.actions);
  const totals = fileTotals(report.files);
  const data: ReportCardData = {
    verdictState: report.verdict.state,
    blockers: report.verdict.blockers,
    openActions: counts.open,
    files: totals.files,
    testsText: testSummaryText(report.tests),
  };
  if (report.cost?.usd !== undefined) {
    data.costText = formatUsd(report.cost.usd);
  }
  return data;
}
