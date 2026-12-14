import { redactSecrets } from "../security/redact";
import type { ActionLevel, ChangedFile, SessionReport } from "./types";

export const REPORT_SECTIONS = [
  "actions",
  "focus",
  "summary",
  "files",
  "commands",
  "tests",
  "permissions",
  "cost",
] as const;

export type ReportSection = (typeof REPORT_SECTIONS)[number];

/** Prasetel "Ringkas untuk MR". */
export const MR_SECTIONS: readonly ReportSection[] = ["actions", "focus", "summary", "tests"];

export interface MarkdownMeta {
  title: string;
  status: string;
  model?: string;
  generatedAt: string;
}

const REPORT_SECTION_SET = new Set<string>(REPORT_SECTIONS);
const MAX_COMMANDS = 30;
const MAX_SANDBOX_LINES = 10;

const ACTION_LEVEL_LABEL: Record<ActionLevel, string> = {
  penghalang: "Penghalang",
  "perlu-dicek": "Perlu dicek",
  saran: "Saran",
};

/**
 * Bungkus teks sebagai kode inline CommonMark: pilih jumlah backtick lebih
 * banyak dari deretan terpanjang di teks, beri spasi bila diawali/diakhiri
 * backtick, dan ganti baris baru dengan spasi.
 */
export function code(text: string): string {
  const normalized = text.replace(/\r\n|\r|\n/g, " ");
  let maxTicks = 0;
  for (const match of normalized.matchAll(/`+/g)) {
    if (match[0].length > maxTicks) maxTicks = match[0].length;
  }
  const fence = "`".repeat(maxTicks + 1);
  if (normalized.startsWith("`") || normalized.endsWith("`")) {
    return `${fence} ${normalized} ${fence}`;
  }
  return `${fence}${normalized}${fence}`;
}

/** Teks bebas satu baris: ganti baris baru dengan spasi dan escape `<`. */
function safeText(text: string): string {
  return text.replace(/\r\n|\r|\n/g, " ").replace(/</g, "&lt;");
}

/** Ringkasan Markdown agent: escape `<` dan turunkan heading ATX minimal level 4 (maks 6). */
function formatSummaryMarkdown(text: string): string {
  const normalized = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n").replace(/^\n+|\n+$/g, "");
  return normalized
    .split("\n")
    .map((line) => {
      const match = /^(#{1,6})(\s.*)$/.exec(line);
      const shifted = match
        ? `${"#".repeat(Math.min(match[1]!.length + 3, 6))}${match[2]!}`
        : line;
      return shifted.replace(/</g, "&lt;");
    })
    .join("\n");
}

function verdictLabel(verdict: SessionReport["verdict"]): string {
  switch (verdict.state) {
    case "siap":
      return "Siap merge menurut bukti yang ada";
    case "belum-siap":
      return `Belum siap merge · ${verdict.blockers} penghalang`;
    case "tanpa-bukti":
      return "Belum ada bukti yang cukup";
  }
}

function formatUsdComma(usd: number): string {
  return `$${usd.toFixed(2).replace(".", ",")}`;
}

function formatTokens(n: number): string {
  const safe = Math.max(0, Math.round(n));
  if (safe < 1_000) return String(safe);
  const k = Math.round(safe / 1_000);
  if (k < 1_000) return `${k}k`;
  return `${(safe / 1_000_000).toFixed(1).replace(".", ",")} jt`;
}

/** Urai `?sections=a,b` / `?preset=mr`. Lempar Error berpesan Indonesia bila nama tak dikenal. */
export function parseSections(sections: unknown, preset: unknown): ReportSection[] {
  const hasSections =
    sections !== undefined && !(typeof sections === "string" && sections.trim() === "");
  const hasPreset =
    preset !== undefined && !(typeof preset === "string" && preset.trim() === "");

  if (hasSections && hasPreset) {
    throw new Error('Gunakan salah satu antara "sections" atau "preset", tidak keduanya.');
  }

  if (hasPreset) {
    if (preset === "mr") {
      return [...MR_SECTIONS];
    }
    throw new Error(`Prasetel "${String(preset)}" tidak dikenal.`);
  }

  if (!hasSections) {
    return [...REPORT_SECTIONS];
  }

  if (typeof sections !== "string") {
    throw new Error('Parameter "sections" harus berupa teks.');
  }

  const picked = new Set<ReportSection>();
  for (const rawPart of sections.split(",")) {
    const part = rawPart.trim();
    if (part === "") continue;
    if (!REPORT_SECTION_SET.has(part)) {
      throw new Error(`Bagian "${part}" tidak dikenal.`);
    }
    picked.add(part as ReportSection);
  }

  if (picked.size === 0) {
    throw new Error("Daftar bagian tidak boleh kosong.");
  }

  return REPORT_SECTIONS.filter((section) => picked.has(section));
}

function renderHeader(report: SessionReport, meta: MarkdownMeta): string {
  const nonEmptyRepos = report.files.filter((repo) => repo.files.length > 0);
  const bullets: string[] = [
    `- **Kesimpulan merge:** ${verdictLabel(report.verdict)}`,
    `- **Status sesi:** ${safeText(meta.status)}`,
  ];

  if (nonEmptyRepos.length > 0) {
    const repoList = nonEmptyRepos.map((repo) => code(repo.repo)).join(", ");
    bullets.push(`- **Repo:** ${repoList}`);
  }
  if (meta.model !== undefined && meta.model.trim() !== "") {
    bullets.push(`- **Model:** ${code(meta.model)}`);
  }
  bullets.push(`- **Dibuat:** ${safeText(meta.generatedAt)}`);

  const parts = [`# Laporan sesi: ${safeText(meta.title)}`, bullets.join("\n")];
  if (report.truncated) {
    parts.push(
      "> Riwayat awal sesi sudah dipangkas; laporan hanya mencakup event yang tersisa.",
    );
  }
  return parts.join("\n\n");
}

function renderActions(report: SessionReport): string {
  const intro =
    "_Disusun otomatis dari tes, izin, sandbox, dan diff; bukan hanya dari catatan agent._";
  if (report.actions.length === 0) {
    return `## Perlu tindakan Anda\n\n${intro}\n\nTidak ada tindakan.`;
  }

  const lines = report.actions.map((action) => {
    const check = action.done ? "x" : " ";
    const level = ACTION_LEVEL_LABEL[action.level];
    const base = `- [${check}] **[${level}]** ${safeText(action.text)}`;
    if (action.evidence.length === 0) return base;
    const evidence = action.evidence.map((item) => safeText(item.label)).join("; ");
    return `${base} _(Bukti: ${evidence})_`;
  });

  return `## Perlu tindakan Anda\n\n${intro}\n\n${lines.join("\n")}`;
}

function renderFocus(report: SessionReport): string {
  if (report.focus.length === 0) {
    return "## Fokus review\n\nTidak ada berkas yang perlu diutamakan.";
  }

  const fileLookup = new Map<string, ChangedFile>();
  for (const repo of report.files) {
    for (const file of repo.files) {
      fileLookup.set(`${repo.repo}\0${file.path}`, file);
    }
  }

  const lines = report.focus.map((item, index) => {
    const matched = fileLookup.get(`${item.repo}\0${item.path}`);
    const stats =
      matched === undefined
        ? ""
        : matched.binary
          ? " (biner)"
          : ` (+${matched.additions} / -${matched.deletions})`;
    const reasons = item.reasons.map(safeText).join("; ");
    const suffix = reasons === "" ? "" : `: ${reasons}`;
    return `${index + 1}. ${code(`${item.repo}/${item.path}`)}${stats}${suffix}`;
  });

  return [
    "## Fokus review",
    lines.join("\n"),
    "_Urutan baca yang disarankan, bukan penilaian kebenaran._",
  ].join("\n\n");
}

function renderSummary(report: SessionReport): string {
  if (report.summary.source === "kosong" || report.summary.text.trim() === "") {
    return "## Ringkasan\n\n_Agent tidak menulis ringkasan._";
  }
  return `## Ringkasan\n\n${formatSummaryMarkdown(report.summary.text)}`;
}

function renderFiles(report: SessionReport): string {
  const nonEmptyRepos = report.files.filter((repo) => repo.files.length > 0);
  if (nonEmptyRepos.length === 0) {
    return "## Berkas berubah\n\nTidak ada berkas berubah.";
  }

  let totalFiles = 0;
  let totalAdd = 0;
  let totalDel = 0;
  const repoBlocks: string[] = [];

  for (const repo of nonEmptyRepos) {
    let repoAdd = 0;
    let repoDel = 0;
    const fileLines: string[] = [];

    for (const file of repo.files) {
      totalFiles += 1;
      if (!file.binary) {
        repoAdd += file.additions;
        repoDel += file.deletions;
      }
      const stat = file.binary ? "(biner)" : `(+${file.additions} / -${file.deletions})`;
      fileLines.push(`- ${code(file.status)} ${code(file.path)} ${stat}`);
    }

    totalAdd += repoAdd;
    totalDel += repoDel;
    repoBlocks.push(`### ${code(repo.repo)} (+${repoAdd} / -${repoDel})\n\n${fileLines.join("\n")}`);
  }

  return `## Berkas berubah (${totalFiles} berkas · +${totalAdd} / -${totalDel})\n\n${repoBlocks.join("\n\n")}`;
}

function renderCommands(report: SessionReport): string {
  if (report.commands.length === 0) {
    return "## Perintah yang dijalankan\n\nTidak ada perintah.";
  }

  const shown = report.commands.slice(0, MAX_COMMANDS);
  const lines = shown.map((cmd) => `- ${code(cmd.command)}: ${cmd.ok ? "lulus" : "gagal"}`);
  const remaining = report.commands.length - shown.length;
  if (remaining > 0) {
    lines.push(`- … dan ${remaining} perintah lain`);
  }

  return `## Perintah yang dijalankan\n\n${lines.join("\n")}`;
}

function renderTests(report: SessionReport): string {
  if (report.tests.length === 0) {
    return "## Hasil tes\n\nTidak ada tes yang dijalankan.";
  }

  let totalPassed = 0;
  let totalFailed = 0;
  let totalSkipped = 0;
  let readableRuns = 0;
  let unreadableRuns = 0;

  for (const run of report.tests) {
    const hasCounts =
      run.passed !== undefined || run.failed !== undefined || run.skipped !== undefined;
    if (hasCounts) {
      readableRuns += 1;
      totalPassed += run.passed ?? 0;
      totalFailed += run.failed ?? 0;
      totalSkipped += run.skipped ?? 0;
    } else {
      unreadableRuns += 1;
    }
  }

  const lines: string[] = [];
  if (readableRuns > 0) {
    const partialNote = unreadableRuns > 0 ? " (angka sebagian tidak terbaca)" : "";
    lines.push(
      `- **Ringkasan:** ${totalPassed} lulus, ${totalFailed} gagal, ${totalSkipped} dilewati${partialNote}`,
    );
  } else {
    lines.push("- **Ringkasan:** angka tidak terbaca");
  }

  for (const run of report.tests) {
    const countParts: string[] = [];
    if (run.passed !== undefined) countParts.push(`${run.passed} lulus`);
    if (run.failed !== undefined) countParts.push(`${run.failed} gagal`);
    if (run.skipped !== undefined) countParts.push(`${run.skipped} dilewati`);
    const countsSuffix = countParts.length > 0 ? ` (${countParts.join(", ")})` : "";
    lines.push(
      `- ${code(run.command)} (${safeText(run.framework)}): ${run.ok ? "lulus" : "gagal"}${countsSuffix}`,
    );
  }

  return `## Hasil tes\n\n${lines.join("\n")}`;
}

function renderPermissions(report: SessionReport): string {
  const { asked, allowed, denied } = report.permissions;
  const lines: string[] = [
    `- **Izin diminta:** ${asked} (${allowed} disetujui, ${denied.length} ditolak)`,
  ];

  for (const item of denied) {
    const detail = safeText(item.detail).trim();
    const detailSuffix = detail === "" ? "" : ` ${detail}`;
    lines.push(`  - Ditolak: ${code(item.name)}${detailSuffix}`);
  }

  if (report.sandbox.length === 0) {
    lines.push("- **Sandbox:** tidak ada pelanggaran");
  } else {
    lines.push(`- **Sandbox:** ${report.sandbox.length} pelanggaran`);
    for (const item of report.sandbox.slice(0, MAX_SANDBOX_LINES)) {
      lines.push(`  - ${safeText(item.line)}`);
    }
  }

  return `## Izin dan sandbox\n\n${lines.join("\n")}`;
}

function renderCost(report: SessionReport): string {
  if (report.cost === undefined) {
    return "## Biaya dan token\n\nTidak ada data biaya.";
  }

  const { usd, tokensIn, tokensOut, tokensCache, dailyBudgetUsd } = report.cost;
  const lines: string[] = [];

  if (usd !== undefined) {
    let costLine = `- **Biaya sesi:** ${formatUsdComma(usd)}`;
    if (dailyBudgetUsd !== undefined && dailyBudgetUsd > 0) {
      const pct = ((usd / dailyBudgetUsd) * 100).toFixed(1).replace(".", ",");
      costLine += ` (${pct}% dari anggaran harian ${formatUsdComma(dailyBudgetUsd)})`;
    }
    lines.push(costLine);
  }

  lines.push(
    `- **Token:** ${formatTokens(tokensIn)} masuk / ${formatTokens(tokensOut)} keluar / ${formatTokens(tokensCache)} cache`,
  );

  return `## Biaya dan token\n\n${lines.join("\n")}`;
}

function renderSection(section: ReportSection, report: SessionReport): string {
  switch (section) {
    case "actions":
      return renderActions(report);
    case "focus":
      return renderFocus(report);
    case "summary":
      return renderSummary(report);
    case "files":
      return renderFiles(report);
    case "commands":
      return renderCommands(report);
    case "tests":
      return renderTests(report);
    case "permissions":
      return renderPermissions(report);
    case "cost":
      return renderCost(report);
  }
}

/** Murni, deterministik. Seluruh keluaran akhir melewati redactSecrets. */
export function renderReportMarkdown(
  report: SessionReport,
  meta: MarkdownMeta,
  sections: readonly ReportSection[],
): string {
  const selected = new Set<ReportSection>(sections);
  const blocks: string[] = [renderHeader(report, meta)];

  for (const section of REPORT_SECTIONS) {
    if (!selected.has(section)) continue;
    blocks.push(renderSection(section, report));
  }

  const redacted = redactSecrets(blocks.join("\n\n")).text;
  return `${redacted.replace(/\n+$/, "")}\n`;
}
