import {
  isCodeFile,
  isMigrationFile,
  isSensitiveConfig,
  isTestFile,
  resolveEditedFile,
  type RuleContext,
} from "./rules";
import type { FocusFile } from "./types";

const MAX_FOCUS_FILES = 3;

interface Candidate {
  repo: string;
  path: string;
  churn: number;
  score: number;
  reasons: string[];
}

/**
 * Memilih maksimal 3 berkas fokus review berdasarkan skor heuristik.
 * Hanya mempertimbangkan berkas kode, migrasi, atau konfigurasi sensitif.
 */
export function pickFocusFiles(ctx: RuleContext): FocusFile[] {
  const failedTestSeqs = ctx.collected.tests
    .filter((run) => !run.ok)
    .map((run) => run.seq);
  const firstFailSeq = failedTestSeqs.length > 0 ? Math.min(...failedTestSeqs) : undefined;

  const repoHasTestFile = new Map<string, boolean>();
  for (const repoChange of ctx.input.changes) {
    repoHasTestFile.set(
      repoChange.repo,
      repoChange.files.some((file) => isTestFile(file.path)),
    );
  }

  const rawCandidates: { repo: string; path: string; churn: number }[] = [];
  for (const repoChange of ctx.input.changes) {
    for (const file of repoChange.files) {
      if (!isCodeFile(file.path) && !isMigrationFile(file.path) && !isSensitiveConfig(file.path)) {
        continue;
      }
      rawCandidates.push({
        repo: repoChange.repo,
        path: file.path,
        churn: file.additions + file.deletions,
      });
    }
  }

  if (rawCandidates.length === 0) return [];
  const maxChurn = rawCandidates.reduce((max, item) => Math.max(max, item.churn), 0);

  const scored: Candidate[] = [];
  for (const item of rawCandidates) {
    let score = 0;
    const reasons: string[] = [];

    if (isMigrationFile(item.path)) {
      score += 3;
      reasons.push("Migrasi skema");
    }

    if (firstFailSeq !== undefined) {
      const editedAfterFail = ctx.collected.fileEdits.some((edit) => {
        if (edit.seq <= firstFailSeq) return false;
        const resolved = resolveEditedFile(edit.path, ctx.input.changes);
        return resolved.repo === item.repo && resolved.path === item.path;
      });
      if (editedAfterFail) {
        score += 3;
        reasons.push("Diubah lagi setelah tes gagal");
      }
    }

    if (isCodeFile(item.path) && repoHasTestFile.get(item.repo) === false) {
      score += 2;
      reasons.push("Logika berubah tanpa tes ikut berubah");
    }

    if (isSensitiveConfig(item.path)) {
      score += 2;
      reasons.push("Konfigurasi keamanan/lingkungan");
    }

    if (maxChurn > 0 && item.churn === maxChurn) {
      score += 1;
      reasons.push("Perubahan terbesar");
    }

    if (score > 0) {
      scored.push({
        repo: item.repo,
        path: item.path,
        churn: item.churn,
        score,
        reasons,
      });
    }
  }

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (b.churn !== a.churn) return b.churn - a.churn;
    if (a.path !== b.path) return a.path < b.path ? -1 : 1;
    if (a.repo !== b.repo) return a.repo < b.repo ? -1 : 1;
    return 0;
  });

  return scored.slice(0, MAX_FOCUS_FILES).map(({ repo, path, reasons }) => ({
    repo,
    path,
    reasons,
  }));
}
