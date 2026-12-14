import { createHash } from "node:crypto";
import {
  PERMISSION_INTERRUPTED_MESSAGE,
  PERMISSION_STOPPED_MESSAGE,
} from "../agent/events";
import type { CollectedEvents } from "./collect";
import { normalizeCommand } from "./test-detect";
import type {
  ActionLevel,
  ActionRule,
  Evidence,
  ReportAction,
  ReportInput,
  TestRun,
} from "./types";

export interface RuleContext {
  input: ReportInput;
  collected: CollectedEvents;
}

export type RuleFn = (ctx: RuleContext) => ReportAction[];

const CODE_EXTENSIONS = new Set([
  "ts",
  "tsx",
  "js",
  "jsx",
  "go",
  "php",
  "java",
  "kt",
  "py",
  "rb",
  "rs",
  "cs",
  "vue",
  "svelte",
  "sql",
]);

const CONFIG_EXTENSIONS = new Set([
  "yml",
  "yaml",
  "json",
  "toml",
  "ini",
  "conf",
  "cfg",
  "properties",
  "xml",
]);

const TODO_MARKER_RE = /\b(?:TODO|FIXME|HACK)\b/;
const MAX_SANDBOX_ACTIONS = 5;
const MAX_AGENT_NOTES = 5;
const MAX_AGENT_NOTE_CHARS = 300;
const MAX_MENTIONED_FILES = 3;

const LEVEL_ORDER: Record<ActionLevel, number> = {
  penghalang: 0,
  "perlu-dicek": 1,
  saran: 2,
};

const RULE_ORDER: Record<ActionRule, number> = {
  "migrasi-baru": 0,
  "tes-gagal-lalu-lulus": 1,
  "tanpa-bukti-tes": 2,
  "tes-gagal-terakhir": 3,
  "tes-dilewati": 4,
  "sandbox-ditolak": 5,
  "izin-ditolak": 6,
  rahasia: 7,
  "todo-baru": 8,
  "logika-tanpa-tes": 9,
  "belum-dikomit": 10,
  anggaran: 11,
  "catatan-agent": 12,
  "riwayat-terpotong": 13,
};

function normalizePath(path: string): string {
  return path.replace(/\\/g, "/").replace(/^\.\//, "");
}

function baseName(path: string): string {
  const norm = normalizePath(path);
  const slash = norm.lastIndexOf("/");
  return slash === -1 ? norm : norm.slice(slash + 1);
}

function extensionOf(path: string): string {
  const base = baseName(path);
  const dot = base.lastIndexOf(".");
  if (dot <= 0) return "";
  return base.slice(dot + 1).toLowerCase();
}

function clipText(text: string, max: number): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length <= max ? flat : `${flat.slice(0, Math.max(0, max - 1)).trimEnd()}…`;
}

/** ID deterministik 16 karakter hex sha256 dari `rule + "|" + kunci`. */
export function actionId(rule: ActionRule, key: string): string {
  return createHash("sha256").update(`${rule}|${key}`, "utf8").digest("hex").slice(0, 16);
}

function makeAction(
  rule: ActionRule,
  key: string,
  level: ActionLevel,
  text: string,
  evidence: Evidence[],
): ReportAction {
  return {
    id: actionId(rule, key),
    rule,
    level,
    text,
    evidence,
    done: false,
  };
}

/** Mencocokkan jalur berkas dari tool Edit/Write (bisa absolut) dengan jalur diff relatif. */
export function resolveEditedFile(
  editPath: string,
  changes: ReportInput["changes"],
): { path: string; repo?: string } {
  const normEdit = normalizePath(editPath);
  for (const repoChange of changes) {
    for (const file of repoChange.files) {
      const normFile = normalizePath(file.path);
      if (
        normEdit === normFile ||
        (repoChange.repo !== "" &&
          (normEdit === `${repoChange.repo}/${normFile}` ||
            normEdit.endsWith(`/${repoChange.repo}/${normFile}`)))
      ) {
        return { path: file.path, repo: repoChange.repo };
      }
    }
  }
  for (const repoChange of changes) {
    for (const file of repoChange.files) {
      const normFile = normalizePath(file.path);
      if (normEdit.endsWith(`/${normFile}`)) {
        return { path: file.path, repo: repoChange.repo };
      }
    }
  }
  return { path: normEdit };
}

/** Apakah jalur merupakan berkas tes. */
export function isTestFile(path: string): boolean {
  const norm = normalizePath(path);
  if (/(?:^|\/)(?:tests|test|__tests__)\//i.test(norm)) return true;
  const base = baseName(norm);
  if (/_test\.go$/.test(base)) return true;
  if (/\.(?:test|spec)\.(?:[cm]?[jt]sx?)$/i.test(base)) return true;
  if (/Tests?\.java$/.test(base)) return true;
  if (/^test_.*\.py$/.test(base) || /_test\.py$/.test(base)) return true;
  if (/Test\.php$/.test(base)) return true;
  return false;
}

/** Apakah jalur merupakan berkas migrasi skema database. */
export function isMigrationFile(path: string): boolean {
  const norm = normalizePath(path);
  if (/(?:^|\/)database\/migrations\//i.test(norm)) return true;
  if (/(?:^|\/)db\/migrations?\//i.test(norm)) return true;
  if (/(?:^|\/)migrations\//i.test(norm)) return true;
  if (/(?:^|\/)src\/main\/resources\/db\//i.test(norm)) return true;
  if (/(?:^|\/)db\/changelog\/.+\.(?:xml|ya?ml|sql)$/i.test(norm)) return true;
  return false;
}

/** Apakah jalur merupakan berkas kode (bukan berkas tes dan bukan aset/dokumen). */
export function isCodeFile(path: string): boolean {
  if (isTestFile(path)) return false;
  return CODE_EXTENSIONS.has(extensionOf(path));
}

/** Apakah jalur merupakan berkas konfigurasi keamanan/lingkungan/CI sensitif. */
export function isSensitiveConfig(path: string): boolean {
  if (isTestFile(path)) return false;
  const norm = normalizePath(path);
  const base = baseName(norm);
  const baseLower = base.toLowerCase();
  const lower = norm.toLowerCase();

  if (baseLower === ".env" || baseLower.startsWith(".env.")) return true;
  if (
    baseLower === "dockerfile" ||
    baseLower.startsWith("dockerfile.") ||
    baseLower.endsWith(".dockerfile")
  ) {
    return true;
  }
  if (baseLower === ".gitlab-ci.yml" || baseLower === ".gitlab-ci.yaml") return true;
  if (/(?:^|\/)config\/.+\.ya?ml$/i.test(norm)) return true;

  const hasSecurityOrAuth = lower.includes("security") || lower.includes("auth");
  if (hasSecurityOrAuth) {
    if (/(?:^|\/)config\//i.test(norm)) return true;
    if (CONFIG_EXTENSIONS.has(extensionOf(norm))) return true;
    if (/(?:security|auth).*config|config.*(?:security|auth)/i.test(baseLower)) return true;
  }
  return false;
}

/** 1. Migrasi baru (penghalang): tiap berkas migrasi baru (`A` atau untracked `U`). */
export function ruleMigrasiBaru(ctx: RuleContext): ReportAction[] {
  const actions: ReportAction[] = [];
  for (const repoChange of ctx.input.changes) {
    for (const file of repoChange.files) {
      if ((file.status === "A" || file.status === "U") && isMigrationFile(file.path)) {
        actions.push(
          makeAction(
            "migrasi-baru",
            `${repoChange.repo}:${file.path}`,
            "penghalang",
            `Uji migrasi \`${file.path}\` ke database staging sebelum merge.`,
            [{ label: file.path, path: file.path, repo: repoChange.repo }],
          ),
        );
      }
    }
  }
  return actions;
}

/** 2. Tes gagal lalu lulus (penghalang): perintah tes sama gagal lalu lulus dengan edit kode di antaranya. */
export function ruleTesGagalLaluLulus(ctx: RuleContext): ReportAction[] {
  const byCommand = new Map<string, TestRun[]>();
  for (const run of ctx.collected.tests) {
    const key = normalizeCommand(run.command);
    const list = byCommand.get(key) ?? [];
    list.push(run);
    byCommand.set(key, list);
  }

  const actions: ReportAction[] = [];
  for (const [normCmd, runs] of byCommand) {
    let lastFail: TestRun | undefined;
    let matched:
      | { fail: TestRun; pass: TestRun; edited: { path: string; repo?: string }[] }
      | undefined;

    for (const run of runs) {
      if (!run.ok) {
        lastFail = run;
        continue;
      }
      if (lastFail === undefined) continue;
      const seen = new Set<string>();
      const edited: { path: string; repo?: string }[] = [];
      for (const edit of ctx.collected.fileEdits) {
        if (edit.seq <= lastFail.seq || edit.seq >= run.seq) continue;
        if (!isCodeFile(edit.path)) continue;
        const resolved = resolveEditedFile(edit.path, ctx.input.changes);
        const dedupKey = `${resolved.repo ?? ""}:${resolved.path}`;
        if (seen.has(dedupKey)) continue;
        seen.add(dedupKey);
        edited.push(resolved);
      }
      if (edited.length > 0) {
        matched = { fail: lastFail, pass: run, edited };
      }
    }

    if (matched === undefined) continue;
    const shown = matched.edited.slice(0, MAX_MENTIONED_FILES);
    const fileList = shown.map((item) => `\`${item.path}\``).join(", ");
    const evidence: Evidence[] = [
      { label: `Gagal #${matched.fail.seq}`, seq: matched.fail.seq },
      { label: `Lulus #${matched.pass.seq}`, seq: matched.pass.seq },
      ...shown.map((item) => ({
        label: item.path,
        path: item.path,
        ...(item.repo !== undefined ? { repo: item.repo } : {}),
      })),
    ];
    actions.push(
      makeAction(
        "tes-gagal-lalu-lulus",
        normCmd,
        "penghalang",
        `Tinjau perubahan pada ${fileList} setelah \`${matched.pass.command}\` sempat gagal lalu lulus.`,
        evidence,
      ),
    );
  }
  return actions;
}

/** 3. Tanpa bukti tes (penghalang): ada berkas kode berubah tanpa TestRun setelah edit terakhir. */
export function ruleTanpaBuktiTes(ctx: RuleContext): ReportAction[] {
  const codeFiles: { repo: string; path: string }[] = [];
  for (const repoChange of ctx.input.changes) {
    for (const file of repoChange.files) {
      if (isCodeFile(file.path)) {
        codeFiles.push({ repo: repoChange.repo, path: file.path });
      }
    }
  }
  if (codeFiles.length === 0) return [];

  const { tests, lastEditSeq } = ctx.collected;
  const threshold = lastEditSeq ?? -1;
  const hasTestAfterEdit = tests.some((run) => run.seq > threshold);
  if (hasTestAfterEdit) return [];

  const evidence: Evidence[] = [];
  if (lastEditSeq !== undefined) {
    evidence.push({ label: `Edit terakhir #${lastEditSeq}`, seq: lastEditSeq });
  }
  for (const item of codeFiles.slice(0, MAX_MENTIONED_FILES)) {
    evidence.push({ label: item.path, path: item.path, repo: item.repo });
  }

  const text =
    tests.length === 0
      ? "Jalankan tes untuk memverifikasi perubahan kode sebelum merge."
      : "Jalankan ulang tes setelah suntingan berkas terakhir sebelum merge.";

  return [makeAction("tanpa-bukti-tes", "all", "penghalang", text, evidence)];
}

/** 4. Tes gagal terakhir (penghalang): TestRun terakhir berakhir gagal. */
export function ruleTesGagalTerakhir(ctx: RuleContext): ReportAction[] {
  const last = ctx.collected.tests[ctx.collected.tests.length - 1];
  if (last === undefined || last.ok) return [];
  const normCmd = normalizeCommand(last.command);
  return [
    makeAction(
      "tes-gagal-terakhir",
      `${normCmd}|${last.seq}`,
      "penghalang",
      `Perbaiki kegagalan pada perintah tes \`${last.command}\` sebelum merge.`,
      [{ label: `${last.command} (#${last.seq})`, seq: last.seq }],
    ),
  ];
}

/** 5. Tes dilewati (perlu-dicek): TestRun terakhir per perintah memiliki skipped > 0. */
export function ruleTesDilewati(ctx: RuleContext): ReportAction[] {
  const latestByCommand = new Map<string, TestRun>();
  for (const run of ctx.collected.tests) {
    latestByCommand.set(normalizeCommand(run.command), run);
  }
  const actions: ReportAction[] = [];
  for (const [normCmd, run] of latestByCommand) {
    if (run.skipped !== undefined && run.skipped > 0) {
      actions.push(
        makeAction(
          "tes-dilewati",
          normCmd,
          "perlu-dicek",
          `Periksa ${run.skipped} tes yang dilewati pada \`${run.command}\`.`,
          [{ label: `${run.skipped} dilewati (#${run.seq})`, seq: run.seq }],
        ),
      );
    }
  }
  return actions;
}

/** 6. Sandbox ditolak (perlu-dicek): satu butir per baris pelanggaran unik (maks 5). */
export function ruleSandboxDitolak(ctx: RuleContext): ReportAction[] {
  const seen = new Set<string>();
  const actions: ReportAction[] = [];
  for (const item of ctx.collected.sandbox) {
    if (seen.has(item.line)) continue;
    seen.add(item.line);
    actions.push(
      makeAction(
        "sandbox-ditolak",
        item.line,
        "perlu-dicek",
        `Periksa pelanggaran sandbox yang ditolak: ${item.line}.`,
        [{ label: `Sandbox #${item.seq}`, seq: item.seq }],
      ),
    );
    if (actions.length >= MAX_SANDBOX_ACTIONS) break;
  }
  return actions;
}

/** 7. Izin ditolak (perlu-dicek): satu butir per penolakan, kecuali sesi dihentikan/terputus. */
export function ruleIzinDitolak(ctx: RuleContext): ReportAction[] {
  const actions: ReportAction[] = [];
  for (const item of ctx.collected.permissions.denied) {
    if (
      item.message === PERMISSION_STOPPED_MESSAGE ||
      item.message === PERMISSION_INTERRUPTED_MESSAGE
    ) {
      continue;
    }
    const text =
      item.detail !== ""
        ? `Pastikan penolakan izin ${item.name} (\`${item.detail}\`) memang disengaja.`
        : `Pastikan penolakan izin ${item.name} memang disengaja.`;
    const label = item.detail !== "" ? `${item.name}: ${item.detail}` : item.name;
    actions.push(
      makeAction(
        "izin-ditolak",
        `${item.seq}|${item.name}|${item.detail}`,
        "perlu-dicek",
        text,
        [{ label, seq: item.seq }],
      ),
    );
  }
  return actions;
}

/** 8. Rahasia: blocked > 0 → perlu-dicek; redacted > 0 → saran. */
export function ruleRahasia(ctx: RuleContext): ReportAction[] {
  const secrets = ctx.input.secrets;
  if (secrets === undefined) return [];
  const actions: ReportAction[] = [];
  if (secrets.blocked > 0) {
    actions.push(
      makeAction(
        "rahasia",
        "blocked",
        "perlu-dicek",
        `Periksa ${secrets.blocked} akses rahasia yang diblokir selama sesi.`,
        [{ label: `${secrets.blocked} diblokir` }],
      ),
    );
  }
  if (secrets.redacted > 0) {
    actions.push(
      makeAction(
        "rahasia",
        "redacted",
        "saran",
        `Pastikan tidak ada rahasia tersisa (${secrets.redacted} nilai sempat disamarkan).`,
        [{ label: `${secrets.redacted} disamarkan` }],
      ),
    );
  }
  return actions;
}

/** 9. TODO baru (saran): baris tambah pada hunk mengandung TODO/FIXME/HACK (satu butir per berkas). */
export function ruleTodoBaru(ctx: RuleContext): ReportAction[] {
  const actions: ReportAction[] = [];
  for (const repoChange of ctx.input.changes) {
    for (const file of repoChange.files) {
      let count = 0;
      for (const hunk of file.hunks) {
        for (const line of hunk.lines) {
          if (line.t === "add" && TODO_MARKER_RE.test(line.text)) {
            count += 1;
          }
        }
      }
      if (count > 0) {
        actions.push(
          makeAction(
            "todo-baru",
            `${repoChange.repo}:${file.path}`,
            "saran",
            `Tinjau ${count} penanda TODO/FIXME/HACK baru di \`${file.path}\`.`,
            [{ label: `${file.path} (${count})`, path: file.path, repo: repoChange.repo }],
          ),
        );
      }
    }
  }
  return actions;
}

/** 10. Logika tanpa tes (saran): di satu repo ada berkas kode berubah tanpa berkas tes berubah. */
export function ruleLogikaTanpaTes(ctx: RuleContext): ReportAction[] {
  const actions: ReportAction[] = [];
  for (const repoChange of ctx.input.changes) {
    const codeFiles = repoChange.files.filter((file) => isCodeFile(file.path));
    const hasTestFile = repoChange.files.some((file) => isTestFile(file.path));
    if (codeFiles.length > 0 && !hasTestFile) {
      const evidence: Evidence[] = codeFiles.slice(0, MAX_MENTIONED_FILES).map((file) => ({
        label: file.path,
        path: file.path,
        repo: repoChange.repo,
      }));
      actions.push(
        makeAction(
          "logika-tanpa-tes",
          repoChange.repo,
          "saran",
          `Tambahkan atau perbarui tes di repo \`${repoChange.repo}\` untuk perubahan kode.`,
          evidence,
        ),
      );
    }
  }
  return actions;
}

/** 11. Belum dikomit (saran): uncommitted=true dan ada berkas berubah. */
export function ruleBelumDikomit(ctx: RuleContext): ReportAction[] {
  if (!ctx.input.uncommitted) return [];
  const totalFiles = ctx.input.changes.reduce((sum, repo) => sum + repo.files.length, 0);
  if (totalFiles === 0) return [];
  return [
    makeAction(
      "belum-dikomit",
      "uncommitted",
      "saran",
      "Komit perubahan yang masih belum dikomit sebelum merge.",
      [{ label: `${totalFiles} berkas berubah` }],
    ),
  ];
}

/** 12. Anggaran (saran): penggunaan harian >= 80% dari anggaran harian. */
export function ruleAnggaran(ctx: RuleContext): ReportAction[] {
  const cost = ctx.input.cost;
  if (
    cost === undefined ||
    cost.dailyBudgetUsd === undefined ||
    cost.dailyUsedUsd === undefined ||
    cost.dailyBudgetUsd <= 0
  ) {
    return [];
  }
  if (cost.dailyUsedUsd < 0.8 * cost.dailyBudgetUsd) return [];
  const pct = Math.round((cost.dailyUsedUsd / cost.dailyBudgetUsd) * 100);
  return [
    makeAction(
      "anggaran",
      "daily-budget",
      "saran",
      `Pantau penggunaan anggaran harian yang sudah mencapai ${pct}% ($${cost.dailyUsedUsd.toFixed(2)} dari $${cost.dailyBudgetUsd.toFixed(2)}).`,
      [{ label: `${pct}% anggaran harian` }],
    ),
  ];
}

/** 13. Catatan agent: dari agentNotes, dibatasi maks "perlu-dicek" (tak pernah penghalang), maks 5. */
export function ruleCatatanAgent(ctx: RuleContext): ReportAction[] {
  const notes = ctx.input.agentNotes;
  if (notes === undefined || notes.length === 0) return [];
  const actions: ReportAction[] = [];
  for (const note of notes) {
    const trimmed = clipText(note.text, MAX_AGENT_NOTE_CHARS);
    if (trimmed === "") continue;
    const level: ActionLevel = note.level === "saran" ? "saran" : "perlu-dicek";
    const key = note.seq !== undefined ? `${note.seq}|${trimmed}` : trimmed;
    const evidence: Evidence[] =
      note.seq !== undefined
        ? [{ label: `Catatan agent #${note.seq}`, seq: note.seq }]
        : [{ label: "Catatan agent" }];
    actions.push(makeAction("catatan-agent", key, level, trimmed, evidence));
    if (actions.length >= MAX_AGENT_NOTES) break;
  }
  return actions;
}

/** 14. Riwayat terpotong (perlu-dicek): sebagian event awal sesi sudah terpotong. */
export function ruleRiwayatTerpotong(ctx: RuleContext): ReportAction[] {
  if (!ctx.input.truncated) return [];
  return [
    makeAction(
      "riwayat-terpotong",
      "truncated",
      "perlu-dicek",
      "Periksa ulang konteks karena sebagian riwayat event awal sesi sudah terpotong.",
      [{ label: "Riwayat terpotong" }],
    ),
  ];
}

export const ALL_RULES: readonly RuleFn[] = [
  ruleMigrasiBaru,
  ruleTesGagalLaluLulus,
  ruleTanpaBuktiTes,
  ruleTesGagalTerakhir,
  ruleTesDilewati,
  ruleSandboxDitolak,
  ruleIzinDitolak,
  ruleRahasia,
  ruleTodoBaru,
  ruleLogikaTanpaTes,
  ruleBelumDikomit,
  ruleAnggaran,
  ruleCatatanAgent,
  ruleRiwayatTerpotong,
];

/** Menjalankan seluruh aturan, deduplikasi per id, dan mengurutkan sesuai tingkat dan urutan aturan. */
export function evaluateRules(ctx: RuleContext): ReportAction[] {
  const deduped: ReportAction[] = [];
  const seenIds = new Set<string>();

  for (const rule of ALL_RULES) {
    for (const action of rule(ctx)) {
      if (seenIds.has(action.id)) continue;
      seenIds.add(action.id);
      deduped.push(action);
    }
  }

  return deduped.sort((a, b) => {
    const levelDiff = LEVEL_ORDER[a.level] - LEVEL_ORDER[b.level];
    if (levelDiff !== 0) return levelDiff;
    return RULE_ORDER[a.rule] - RULE_ORDER[b.rule];
  });
}
