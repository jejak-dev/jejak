import { describe, expect, test } from "bun:test";
import type { RepoChanges, ReportAction, TestRun } from "../src/client/lib/api";
import {
  actionAsIssueMarkdown,
  actionCounts,
  fileTotals,
  formatTokens,
  formatUsd,
  levelLabel,
  levelTone,
  sortActions,
  testSummary,
  testSummaryText,
  verdictLabel,
  verdictTone,
  type VerdictState,
  inlineCodeParts,
} from "../src/client/lib/report";

function makeAction(overrides: Partial<ReportAction> = {}): ReportAction {
  return {
    id: "0123456789abcdef",
    rule: "migrasi-baru",
    level: "penghalang",
    text: "Uji migrasi di staging",
    evidence: [],
    done: false,
    ...overrides,
  };
}

describe("verdictLabel & verdictTone", () => {
  test("mengembalikan label dan nada untuk setiap state", () => {
    expect(verdictLabel("siap", 0)).toBe("Siap merge menurut bukti yang ada");
    expect(verdictLabel("belum-siap", 2)).toBe("Belum siap merge · 2 penghalang");
    expect(verdictLabel("tanpa-bukti", 0)).toBe("Belum ada bukti yang cukup");

    expect(verdictTone("siap")).toBe("ok");
    expect(verdictTone("belum-siap")).toBe("bad");
    expect(verdictTone("tanpa-bukti")).toBe("warn");
  });

  test("kata 'aman' tidak pernah muncul di label kesimpulan", () => {
    const states: VerdictState[] = ["siap", "belum-siap", "tanpa-bukti"];
    for (const state of states) {
      expect(verdictLabel(state, 3).toLowerCase()).not.toContain("aman");
    }
  });
});

describe("levelLabel & levelTone", () => {
  test("memetakan semua tingkat tindakan", () => {
    expect(levelLabel("penghalang")).toBe("Penghalang");
    expect(levelLabel("perlu-dicek")).toBe("Perlu dicek");
    expect(levelLabel("saran")).toBe("Saran");

    expect(levelTone("penghalang")).toBe("bad");
    expect(levelTone("perlu-dicek")).toBe("warn");
    expect(levelTone("saran")).toBe("muted");
  });
});

describe("actionCounts & sortActions", () => {
  test("menghitung terbuka, selesai, dan penghalang terbuka", () => {
    const actions: ReportAction[] = [
      makeAction({ id: "a1", level: "penghalang", done: false }),
      makeAction({ id: "a2", level: "penghalang", done: true }),
      makeAction({ id: "a3", level: "perlu-dicek", done: false }),
      makeAction({ id: "a4", level: "saran", done: true }),
    ];
    expect(actionCounts(actions)).toEqual({ open: 2, done: 2, blockersOpen: 1 });
    expect(actionCounts([])).toEqual({ open: 0, done: 0, blockersOpen: 0 });
  });

  test("mengurutkan belum dicentang dulu dan mempertahankan urutan asli tanpa mutasi", () => {
    const actions: ReportAction[] = [
      makeAction({ id: "done-1", done: true }),
      makeAction({ id: "open-1", done: false }),
      makeAction({ id: "done-2", done: true }),
      makeAction({ id: "open-2", done: false }),
    ];
    const snapshot = actions.map((item) => item.id);
    const sorted = sortActions(actions);
    expect(sorted.map((item) => item.id)).toEqual(["open-1", "open-2", "done-1", "done-2"]);
    expect(actions.map((item) => item.id)).toEqual(snapshot);
  });
});

describe("testSummary & testSummaryText", () => {
  test("daftar kosong menghasilkan nol dan pesan kosong", () => {
    expect(testSummary([])).toEqual({ passed: 0, failed: 0, skipped: 0, unreadable: 0 });
    expect(testSummaryText([])).toBe("Tidak ada tes yang dijalankan.");
  });

  test("menjumlahkan angka dari run yang terbaca", () => {
    const runs: TestRun[] = [
      { seq: 1, command: "bun test", framework: "bun", ok: false, passed: 2, failed: 1 },
      { seq: 2, command: "go test ./...", framework: "go", ok: true, passed: 1, skipped: 2 },
    ];
    expect(testSummary(runs)).toEqual({ passed: 3, failed: 1, skipped: 2, unreadable: 0 });
    expect(testSummaryText(runs)).toBe("3 lulus, 1 gagal, 2 dilewati");
  });

  test("menandai angka sebagian tidak terbaca bila ada run tanpa angka", () => {
    const runs: TestRun[] = [
      { seq: 1, command: "bun test", framework: "bun", ok: true, passed: 3, failed: 1, skipped: 2 },
      { seq: 2, command: "npm test", framework: "unknown", ok: true },
    ];
    expect(testSummary(runs)).toEqual({ passed: 3, failed: 1, skipped: 2, unreadable: 1 });
    expect(testSummaryText(runs)).toBe(
      "3 lulus, 1 gagal, 2 dilewati · angka sebagian tidak terbaca",
    );
  });

  test("menangani seluruh run tanpa angka", () => {
    const runs: TestRun[] = [
      { seq: 1, command: "make test", framework: "unknown", ok: true },
    ];
    expect(testSummary(runs)).toEqual({ passed: 0, failed: 0, skipped: 0, unreadable: 1 });
    expect(testSummaryText(runs)).toBe("Angka tes tidak terbaca.");
  });
});

describe("fileTotals", () => {
  test("menjumlahkan berkas lintas repo dan melewati penambahan/penghapusan berkas biner", () => {
    const files: RepoChanges[] = [
      {
        repo: "api",
        files: [
          { path: "a.ts", status: "M", additions: 10, deletions: 3, binary: false, diffId: "d1", hunks: [] },
          { path: "logo.png", status: "A", additions: 99, deletions: 0, binary: true, diffId: "d2", hunks: [] },
        ],
      },
      {
        repo: "web",
        files: [
          { path: "b.tsx", status: "A", additions: 25, deletions: 2, binary: false, diffId: "d3", hunks: [] },
        ],
      },
    ];
    expect(fileTotals(files)).toEqual({ files: 3, additions: 35, deletions: 5 });
    expect(fileTotals([])).toEqual({ files: 0, additions: 0, deletions: 0 });
  });
});

describe("formatUsd & formatTokens", () => {
  test("memformat USD dengan koma dan dua digit desimal", () => {
    expect(formatUsd(0.42)).toBe("$0,42");
    expect(formatUsd(0)).toBe("$0,00");
    expect(formatUsd(12.5)).toBe("$12,50");
    expect(formatUsd(-1.25)).toBe("-$1,25");
    expect(formatUsd(Number.NaN)).toBe("$0,00");
  });

  test("memformat jumlah token sesuai skala", () => {
    expect(formatTokens(0)).toBe("0");
    expect(formatTokens(999)).toBe("999");
    expect(formatTokens(1_000)).toBe("1k");
    expect(formatTokens(312_400)).toBe("312k");
    expect(formatTokens(999_400)).toBe("999k");
    expect(formatTokens(1_000_000)).toBe("1,0 jt");
    expect(formatTokens(1_240_000)).toBe("1,2 jt");
    expect(formatTokens(-10)).toBe("0");
  });
});

describe("actionAsIssueMarkdown", () => {
  test("menghasilkan Markdown dengan judul, tingkat, dan bukti", () => {
    const md = actionAsIssueMarkdown(
      makeAction({
        level: "perlu-dicek",
        text: "Cek <script> tag\nbaris baru",
        evidence: [
          { label: "giliran 4 <diff>" },
          { label: "hasil tes" },
        ],
      }),
    );
    expect(md).toBe(
      "### Cek &lt;script> tag baris baru\n\n- Tingkat: Perlu dicek\n- Bukti: giliran 4 &lt;diff>; hasil tes",
    );
  });

  test("menghilangkan baris bukti bila tidak ada bukti", () => {
    const md = actionAsIssueMarkdown(
      makeAction({
        level: "saran",
        text: "Pindahkan konstanta ke konfigurasi",
        evidence: [],
      }),
    );
    expect(md).toBe("### Pindahkan konstanta ke konfigurasi\n\n- Tingkat: Saran");
  });
});

describe("inlineCodeParts", () => {
  test("memisahkan kode inline dari teks biasa", () => {
    expect(inlineCodeParts("Uji `a.sql` dan `b.ts`.")).toEqual([
      { text: "Uji ", code: false },
      { text: "a.sql", code: true },
      { text: " dan ", code: false },
      { text: "b.ts", code: true },
      { text: ".", code: false },
    ]);
  });

  test("backtick tanpa pasangan tetap teks biasa", () => {
    expect(inlineCodeParts("tanpa `pasangan")).toEqual([{ text: "tanpa `pasangan", code: false }]);
    expect(inlineCodeParts("")).toEqual([]);
  });
});
