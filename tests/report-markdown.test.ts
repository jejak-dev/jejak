import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  MR_SECTIONS,
  REPORT_SECTIONS,
  code,
  parseSections,
  renderReportMarkdown,
  type MarkdownMeta,
} from "../src/server/report/markdown";
import type { ChangedFile, SessionReport } from "../src/server/report/types";

const FIXTURES_DIR = join(import.meta.dir, "fixtures", "report");

function file(path: string, opts: Partial<ChangedFile> = {}): ChangedFile {
  return {
    path,
    status: opts.status ?? "M",
    diffId: opts.diffId ?? `diff-${path}`,
    additions: opts.additions ?? 10,
    deletions: opts.deletions ?? 2,
    binary: opts.binary ?? false,
    hunks: opts.hunks ?? [],
  };
}

const RICH_META: MarkdownMeta = {
  title: "Tambah validasi dan migrasi indeks",
  status: "selesai",
  model: "claude-sonnet-4-5",
  generatedAt: "2026-12-13T15:00:00.000Z",
};

const RICH_REPORT: SessionReport = {
  sessionId: "sesi-kaya-01",
  basedOnSeq: 42,
  truncated: true,
  verdict: { state: "belum-siap", blockers: 1 },
  actions: [
    {
      id: "1111111111111111",
      rule: "migrasi-baru",
      level: "penghalang",
      text: "Tinjau migrasi baru sebelum dijalankan di produksi.",
      evidence: [
        { label: "api/database/migrations/20261213_add_index.sql", repo: "api" },
        { label: "18 baris baru" },
      ],
      done: true,
    },
    {
      id: "2222222222222222",
      rule: "tes-gagal-lalu-lulus",
      level: "penghalang",
      text: "Tes sempat gagal lalu lulus; pastikan bukan flaky atau diperbaiki setengah.",
      evidence: [{ label: "go test -v ./...", seq: 2 }],
      done: false,
    },
    {
      id: "3333333333333333",
      rule: "izin-ditolak",
      level: "perlu-dicek",
      text: "Ada 1 permintaan izin yang ditolak.",
      evidence: [{ label: "Bash: rm -rf vendor", seq: 7 }],
      done: false,
    },
    {
      id: "4444444444444444",
      rule: "belum-dikomit",
      level: "saran",
      text: "Perubahan belum dikomit ke git.",
      evidence: [],
      done: false,
    },
  ],
  focus: [
    {
      repo: "api",
      path: "database/migrations/20261213_add_index.sql",
      reasons: ["Migrasi baru"],
    },
    {
      repo: "api",
      path: "pkg/validator.go",
      reasons: ["Banyak perubahan", "Disunting berulang"],
    },
    {
      repo: "web",
      path: "src/hantu.ts",
      reasons: ["Disebut dalam catatan"],
    },
  ],
  summary: {
    source: "agent",
    text: [
      "# Ringkasan Perubahan",
      "",
      "Validasi batas atas dan migrasi indeks selesai dikerjakan.",
      "",
      "## Catatan",
      "- Indeks ditambahkan pada tabel utama.",
    ].join("\n"),
  },
  tests: [
    {
      seq: 2,
      command: "go test -v ./...",
      framework: "go",
      ok: false,
      passed: 1,
      failed: 1,
    },
    {
      seq: 10,
      command: "go test -v ./...",
      framework: "go",
      ok: true,
      passed: 2,
      skipped: 2,
    },
    {
      seq: 14,
      command: "bun test",
      framework: "bun",
      ok: true,
    },
  ],
  commands: [
    { seq: 2, command: "go test -v ./...", ok: false },
    { seq: 8, command: "go mod tidy", ok: false },
    { seq: 10, command: "go test -v ./...", ok: true },
    { seq: 14, command: "bun test", ok: true },
  ],
  permissions: {
    asked: 3,
    allowed: 2,
    denied: [{ seq: 7, name: "Bash", detail: "rm -rf vendor" }],
  },
  sandbox: [{ seq: 9, line: "network denied: proxy.golang.org:443" }],
  files: [
    {
      repo: "api",
      files: [
        file("database/migrations/20261213_add_index.sql", {
          status: "A",
          additions: 18,
          deletions: 0,
        }),
        file("pkg/validator.go", {
          status: "M",
          additions: 45,
          deletions: 12,
        }),
        file("assets/logo.png", {
          status: "A",
          additions: 0,
          deletions: 0,
          binary: true,
        }),
      ],
    },
    {
      repo: "web",
      files: [
        file("src/components/Form.tsx", {
          status: "M",
          additions: 22,
          deletions: 6,
        }),
      ],
    },
  ],
  cost: {
    usd: 0.42,
    tokensIn: 312_400,
    tokensOut: 850,
    tokensCache: 1_240_000,
    dailyBudgetUsd: 5,
    dailyUsedUsd: 1.5,
  },
};

const EMPTY_META: MarkdownMeta = {
  title: "Sesi kosong",
  status: "selesai",
  generatedAt: "2026-12-13T15:00:00.000Z",
};

const EMPTY_REPORT: SessionReport = {
  sessionId: "sesi-kosong",
  basedOnSeq: 0,
  truncated: false,
  verdict: { state: "tanpa-bukti", blockers: 0 },
  actions: [],
  focus: [],
  summary: { text: "", source: "kosong" },
  tests: [],
  commands: [],
  permissions: { asked: 0, allowed: 0, denied: [] },
  sandbox: [],
  files: [],
};

describe("renderReportMarkdown: golden", () => {
  test("lengkap.md cocok byte demi byte", () => {
    const actual = renderReportMarkdown(RICH_REPORT, RICH_META, REPORT_SECTIONS);
    const expected = readFileSync(join(FIXTURES_DIR, "lengkap.md"), "utf8");
    expect(actual).toBe(expected);
  });

  test("mr.md cocok byte demi byte", () => {
    const actual = renderReportMarkdown(RICH_REPORT, RICH_META, MR_SECTIONS);
    const expected = readFileSync(join(FIXTURES_DIR, "mr.md"), "utf8");
    expect(actual).toBe(expected);
  });

  test("kosong.md cocok byte demi byte", () => {
    const actual = renderReportMarkdown(EMPTY_REPORT, EMPTY_META, REPORT_SECTIONS);
    const expected = readFileSync(join(FIXTURES_DIR, "kosong.md"), "utf8");
    expect(actual).toBe(expected);
  });
});

describe("renderReportMarkdown: label kesimpulan dan keamanan", () => {
  test('kata "aman" tidak muncul di label kesimpulan mana pun', () => {
    const states: SessionReport["verdict"][] = [
      { state: "siap", blockers: 0 },
      { state: "belum-siap", blockers: 2 },
      { state: "tanpa-bukti", blockers: 0 },
    ];
    for (const verdict of states) {
      const md = renderReportMarkdown({ ...EMPTY_REPORT, verdict }, EMPTY_META, []);
      const verdictLine = md.split("\n").find((line) => line.startsWith("- **Kesimpulan merge:**"));
      expect(verdictLine).toBeDefined();
      expect(verdictLine!.toLowerCase()).not.toContain("aman");
    }
  });

  test("code() mengamankan backtick dan baris baru", () => {
    expect(code("biasa")).toBe("`biasa`");
    expect(code("a`b")).toBe("``a`b``");
    expect(code("``x``")).toBe("``` ``x`` ```");
    expect(code("`awal")).toBe("`` `awal ``");
    expect(code("akhir`")).toBe("`` akhir` ``");
    expect(code("baris1\nbaris2\r\nbaris3")).toBe("`baris1 baris2 baris3`");
  });

  test("<script> di text tindakan dan ringkasan ter-escape serta heading diturunkan", () => {
    const report: SessionReport = {
      ...EMPTY_REPORT,
      actions: [
        {
          id: "aaaaaaaaaaaaaaaa",
          rule: "catatan-agent",
          level: "perlu-dicek",
          text: "Cek <script>alert(1)</script>\nbaris kedua",
          evidence: [{ label: "<img src=x>" }],
          done: false,
        },
      ],
      summary: {
        source: "agent",
        text: [
          "# Judul Satu",
          "## Judul Dua",
          "### Judul Tiga",
          "#### Judul Empat",
          "Teks dengan <script>alert(2)</script> di dalamnya.",
        ].join("\n"),
      },
    };
    const md = renderReportMarkdown(report, EMPTY_META, ["actions", "summary"]);
    expect(md).not.toContain("<script>");
    expect(md).not.toContain("<img");
    expect(md).toContain("&lt;script>alert(1)&lt;/script> baris kedua");
    expect(md).toContain("&lt;img src=x>");
    expect(md).toContain("#### Judul Satu");
    expect(md).toContain("##### Judul Dua");
    expect(md).toContain("###### Judul Tiga");
    expect(md).toContain("###### Judul Empat");
    expect(md).toContain("Teks dengan &lt;script>alert(2)&lt;/script> di dalamnya.");
  });

  test("token Bearer di ringkasan disamarkan pada keluaran akhir", () => {
    const token = "Bearer abcdefghijklmnopqrstuvwxyz0123456789";
    const report: SessionReport = {
      ...EMPTY_REPORT,
      summary: {
        source: "agent",
        text: `Selesai memakai ${token} untuk verifikasi.`,
      },
    };
    const md = renderReportMarkdown(report, EMPTY_META, ["summary"]);
    expect(md).not.toContain("abcdefghijklmnopqrstuvwxyz0123456789");
    expect(md).toContain("[disembunyikan:token Bearer]");
  });

  test("batas 30 perintah dan 10 pelanggaran sandbox diterapkan, serta keluaran diakhiri tepat satu newline", () => {
    const commands = Array.from({ length: 34 }, (_, i) => ({
      seq: i + 1,
      command: `echo langkah-${i + 1}`,
      ok: true,
    }));
    const sandbox = Array.from({ length: 12 }, (_, i) => ({
      seq: i + 1,
      line: `blocked-${i + 1}`,
    }));
    const report: SessionReport = {
      ...EMPTY_REPORT,
      commands,
      sandbox,
      cost: { tokensIn: 500, tokensOut: 2_400, tokensCache: 0 },
    };
    const md = renderReportMarkdown(report, EMPTY_META, ["commands", "permissions", "cost"]);
    expect(md).toContain("- `echo langkah-30`: lulus");
    expect(md).not.toContain("langkah-31");
    expect(md).toContain("- … dan 4 perintah lain");
    expect(md).toContain("- **Sandbox:** 12 pelanggaran");
    expect(md).toContain("  - blocked-10");
    expect(md).not.toContain("blocked-11");
    expect(md).not.toContain("**Biaya sesi:**");
    expect(md).toContain("- **Token:** 500 masuk / 2k keluar / 0 cache");
    expect(md.endsWith("\n")).toBe(true);
    expect(md.endsWith("\n\n")).toBe(false);
  });
});

describe("parseSections", () => {
  test("mengembalikan semua bagian bila sections dan preset keduanya tak ada", () => {
    expect(parseSections(undefined, undefined)).toEqual([...REPORT_SECTIONS]);
    expect(parseSections("", undefined)).toEqual([...REPORT_SECTIONS]);
  });

  test("mengurutkan menurut REPORT_SECTIONS dan membuang duplikat", () => {
    expect(parseSections("tests, actions, focus, actions, tests", undefined)).toEqual([
      "actions",
      "focus",
      "tests",
    ]);
  });

  test("melempar galat Indonesia bila nama bagian tidak dikenal", () => {
    expect(() => parseSections("actions,aneh", undefined)).toThrow('Bagian "aneh" tidak dikenal.');
  });

  test("preset mr mengembalikan MR_SECTIONS dan preset lain melempar galat", () => {
    expect(parseSections(undefined, "mr")).toEqual([...MR_SECTIONS]);
    expect(() => parseSections(undefined, "lain")).toThrow('Prasetel "lain" tidak dikenal.');
  });

  test("melempar galat bila sections dan preset keduanya diberikan", () => {
    expect(() => parseSections("actions", "mr")).toThrow();
  });
});
