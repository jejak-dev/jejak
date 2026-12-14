import { describe, expect, test } from "bun:test";
import {
  PERMISSION_INTERRUPTED_MESSAGE,
  PERMISSION_STOPPED_MESSAGE,
} from "../src/server/agent/events";
import { collectFromEvents } from "../src/server/report/collect";
import {
  actionId,
  evaluateRules,
  isCodeFile,
  isMigrationFile,
  isSensitiveConfig,
  isTestFile,
  ruleAnggaran,
  ruleBelumDikomit,
  ruleCatatanAgent,
  ruleIzinDitolak,
  ruleLogikaTanpaTes,
  ruleMigrasiBaru,
  ruleRahasia,
  ruleRiwayatTerpotong,
  ruleSandboxDitolak,
  ruleTanpaBuktiTes,
  ruleTesDilewati,
  ruleTesGagalLaluLulus,
  ruleTesGagalTerakhir,
  ruleTodoBaru,
  type RuleContext,
} from "../src/server/report/rules";
import type { ChangedFile, ReportEvent, ReportInput } from "../src/server/report/types";

function makeFile(
  path: string,
  opts: Partial<ChangedFile> = {},
): ChangedFile {
  return {
    path,
    status: opts.status ?? "M",
    diffId: opts.diffId ?? `diff-${path}`,
    additions: opts.additions ?? 5,
    deletions: opts.deletions ?? 1,
    binary: opts.binary ?? false,
    hunks: opts.hunks ?? [],
  };
}

function makeCtx(overrides: Partial<ReportInput> = {}): RuleContext {
  const input: ReportInput = {
    sessionId: "s-1",
    events: [],
    truncated: false,
    changes: [],
    uncommitted: false,
    ...overrides,
  };
  return { input, collected: collectFromEvents(input.events) };
}

function bashPair(
  callSeq: number,
  id: string,
  command: string,
  output: string,
  isError = false,
): ReportEvent[] {
  return [
    { seq: callSeq, event: { type: "tool_call", id, name: "Bash", input: { command } } },
    { seq: callSeq + 1, event: { type: "tool_result", id, output, isError } },
  ];
}

describe("klasifikasi berkas", () => {
  test("isTestFile, isMigrationFile, isCodeFile, isSensitiveConfig", () => {
    expect(isTestFile("pkg/validator_test.go")).toBe(true);
    expect(isTestFile("src/app.test.ts")).toBe(true);
    expect(isTestFile("src/app.spec.tsx")).toBe(true);
    expect(isTestFile("src/UserTest.java")).toBe(true);
    expect(isTestFile("src/UserTests.java")).toBe(true);
    expect(isTestFile("app/test_auth.py")).toBe(true);
    expect(isTestFile("app/auth_test.py")).toBe(true);
    expect(isTestFile("tests/helper.ts")).toBe(true);
    expect(isTestFile("src/__tests__/a.js")).toBe(true);
    expect(isTestFile("app/LoginTest.php")).toBe(true);
    expect(isTestFile("pkg/validator.go")).toBe(false);

    expect(isMigrationFile("database/migrations/2026_init.php")).toBe(true);
    expect(isMigrationFile("db/migration/V1__init.sql")).toBe(true);
    expect(isMigrationFile("db/migrations/001_up.sql")).toBe(true);
    expect(isMigrationFile("migrations/002.sql")).toBe(true);
    expect(isMigrationFile("src/main/resources/db/V2__idx.sql")).toBe(true);
    expect(isMigrationFile("db/changelog/001-init.xml")).toBe(true);
    expect(isMigrationFile("db/changelog/002-init.yaml")).toBe(true);
    expect(isMigrationFile("src/db/query.sql")).toBe(false);

    expect(isCodeFile("src/index.ts")).toBe(true);
    expect(isCodeFile("pkg/validator.go")).toBe(true);
    expect(isCodeFile("migrations/001.sql")).toBe(true);
    expect(isCodeFile("pkg/validator_test.go")).toBe(false);
    expect(isCodeFile("README.md")).toBe(false);
    expect(isCodeFile("styles/app.css")).toBe(false);
    expect(isCodeFile("bun.lock")).toBe(false);
    expect(isCodeFile("logo.png")).toBe(false);

    expect(isSensitiveConfig(".env")).toBe(true);
    expect(isSensitiveConfig(".env.production")).toBe(true);
    expect(isSensitiveConfig("Dockerfile")).toBe(true);
    expect(isSensitiveConfig(".gitlab-ci.yml")).toBe(true);
    expect(isSensitiveConfig("config/app.yml")).toBe(true);
    expect(isSensitiveConfig("config/auth.php")).toBe(true);
    expect(isSensitiveConfig("src/main/resources/security.yml")).toBe(true);
    expect(isSensitiveConfig("pkg/validator.go")).toBe(false);
  });
});

describe("aturan individual", () => {
  test("1. migrasi-baru: positif status A, negatif status M dan non-migrasi", () => {
    const pos = ruleMigrasiBaru(
      makeCtx({
        changes: [
          {
            repo: "api",
            files: [makeFile("database/migrations/20261213_add_col.sql", { status: "A" })],
          },
        ],
      }),
    );
    expect(pos).toHaveLength(1);
    expect(pos[0]?.level).toBe("penghalang");
    expect(pos[0]?.text).toContain("database/migrations/20261213_add_col.sql");

    const neg = ruleMigrasiBaru(
      makeCtx({
        changes: [
          {
            repo: "api",
            files: [
              makeFile("database/migrations/20261213_add_col.sql", { status: "M" }),
              makeFile("src/service.ts", { status: "A" }),
            ],
          },
        ],
      }),
    );
    expect(neg).toHaveLength(0);
  });

  test("2. tes-gagal-lalu-lulus: positif bila ada edit kode di antara gagal dan lulus", () => {
    const pos = ruleTesGagalLaluLulus(
      makeCtx({
        changes: [{ repo: "api", files: [makeFile("pkg/validator.go")] }],
        events: [
          ...bashPair(1, "t1", "go test ./...", "FAIL", true),
          { seq: 3, event: { type: "tool_call", id: "e1", name: "Edit", input: { file_path: "/ws/api/pkg/validator.go" } } },
          ...bashPair(4, "t2", "go   test ./...", "ok", false),
        ],
      }),
    );
    expect(pos).toHaveLength(1);
    expect(pos[0]?.level).toBe("penghalang");
    expect(pos[0]?.text).toContain("pkg/validator.go");
    expect(pos[0]?.evidence.some((e) => e.seq === 1)).toBe(true);
    expect(pos[0]?.evidence.some((e) => e.seq === 4)).toBe(true);

    // Negatif: hanya edit berkas tes di antaranya
    const negOnlyTestEdit = ruleTesGagalLaluLulus(
      makeCtx({
        events: [
          ...bashPair(1, "t1", "go test ./...", "FAIL", true),
          { seq: 3, event: { type: "tool_call", id: "e1", name: "Edit", input: { file_path: "pkg/validator_test.go" } } },
          ...bashPair(4, "t2", "go test ./...", "ok", false),
        ],
      }),
    );
    expect(negOnlyTestEdit).toHaveLength(0);
  });

  test("3. tanpa-bukti-tes: berlaku untuk kode, tidak berlaku untuk md/css saja", () => {
    // Positif: kode berubah, edit terakhir sesudah tes
    const pos = ruleTanpaBuktiTes(
      makeCtx({
        changes: [{ repo: "api", files: [makeFile("src/handler.ts")] }],
        events: [
          ...bashPair(1, "t1", "bun test", "5 pass", false),
          { seq: 4, event: { type: "tool_call", id: "e1", name: "Edit", input: { file_path: "src/handler.ts" } } },
        ],
      }),
    );
    expect(pos).toHaveLength(1);
    expect(pos[0]?.level).toBe("penghalang");

    // Negatif: hanya perubahan md dan css tanpa tes
    const negNonCode = ruleTanpaBuktiTes(
      makeCtx({
        changes: [
          {
            repo: "web",
            files: [makeFile("README.md"), makeFile("styles/main.css")],
          },
        ],
      }),
    );
    expect(negNonCode).toHaveLength(0);

    // Negatif: ada TestRun sesudah edit terakhir
    const negTested = ruleTanpaBuktiTes(
      makeCtx({
        changes: [{ repo: "api", files: [makeFile("src/handler.ts")] }],
        events: [
          { seq: 1, event: { type: "tool_call", id: "e1", name: "Edit", input: { file_path: "src/handler.ts" } } },
          ...bashPair(2, "t1", "bun test", "5 pass", false),
        ],
      }),
    );
    expect(negTested).toHaveLength(0);
  });

  test("4. tes-gagal-terakhir: positif bila run terakhir gagal, negatif bila lulus", () => {
    const pos = ruleTesGagalTerakhir(
      makeCtx({
        events: [
          ...bashPair(1, "t1", "bun test", "5 pass", false),
          ...bashPair(3, "t2", "bun test", "4 pass\n1 fail", false), // failed>0 memaksa ok=false
        ],
      }),
    );
    expect(pos).toHaveLength(1);
    expect(pos[0]?.level).toBe("penghalang");

    const neg = ruleTesGagalTerakhir(
      makeCtx({
        events: [...bashPair(1, "t1", "bun test", "5 pass", false)],
      }),
    );
    expect(neg).toHaveLength(0);
  });

  test("5. tes-dilewati: memeriksa run terakhir per perintah dengan skipped > 0", () => {
    const pos = ruleTesDilewati(
      makeCtx({
        events: [...bashPair(1, "t1", "bun test", "10 pass\n2 skip", false)],
      }),
    );
    expect(pos).toHaveLength(1);
    expect(pos[0]?.level).toBe("perlu-dicek");
    expect(pos[0]?.text).toContain("2");

    // Negatif: run terbaru untuk perintah sama tidak lagi skip
    const neg = ruleTesDilewati(
      makeCtx({
        events: [
          ...bashPair(1, "t1", "bun test", "10 pass\n2 skip", false),
          ...bashPair(3, "t2", "bun test", "12 pass\n0 skip", false),
        ],
      }),
    );
    expect(neg).toHaveLength(0);
  });

  test("6. sandbox-ditolak: unik per baris pelanggaran dan maksimal 5", () => {
    const lines = [
      "network denied: a.example.com",
      "network denied: b.example.com",
      "network denied: a.example.com",
      "network denied: c.example.com",
      "network denied: d.example.com",
      "network denied: e.example.com",
      "network denied: f.example.com",
    ];
    const events: ReportEvent[] = lines.map((line, idx) => ({
      seq: idx + 1,
      event: {
        type: "tool_result",
        id: `r${idx}`,
        output: `<sandbox_violations>\n${line}\n</sandbox_violations>`,
        isError: true,
      },
    }));
    const pos = ruleSandboxDitolak(makeCtx({ events }));
    expect(pos).toHaveLength(5);
    expect(pos[0]?.level).toBe("perlu-dicek");

    const neg = ruleSandboxDitolak(makeCtx());
    expect(neg).toHaveLength(0);
  });

  test("7. izin-ditolak: positif untuk deny biasa; sesi dihentikan/terputus tidak jadi butir", () => {
    const pos = ruleIzinDitolak(
      makeCtx({
        events: [
          { seq: 1, event: { type: "permission_request", id: "p1", name: "Bash", input: { command: "rm -rf vendor" } } },
          { seq: 2, event: { type: "permission_resolved", id: "p1", decision: "deny", message: "ditolak pengguna" } },
          { seq: 3, event: { type: "permission_request", id: "p2", name: "Bash", input: { command: "ls" } } },
          { seq: 4, event: { type: "permission_resolved", id: "p2", decision: "deny", message: PERMISSION_STOPPED_MESSAGE } },
          { seq: 5, event: { type: "permission_request", id: "p3", name: "Bash", input: { command: "pwd" } } },
          { seq: 6, event: { type: "permission_resolved", id: "p3", decision: "deny", message: PERMISSION_INTERRUPTED_MESSAGE } },
        ],
      }),
    );
    expect(pos).toHaveLength(1);
    expect(pos[0]?.level).toBe("perlu-dicek");
    expect(pos[0]?.text).toContain("rm -rf vendor");

    const neg = ruleIzinDitolak(
      makeCtx({
        events: [
          { seq: 1, event: { type: "permission_request", id: "p1", name: "Bash", input: { command: "ls" } } },
          { seq: 2, event: { type: "permission_resolved", id: "p1", decision: "allow" } },
        ],
      }),
    );
    expect(neg).toHaveLength(0);
  });

  test("8. rahasia: blocked -> perlu-dicek, redacted -> saran", () => {
    const pos = ruleRahasia(makeCtx({ secrets: { blocked: 1, redacted: 2 } }));
    expect(pos).toHaveLength(2);
    expect(pos.find((a) => a.level === "perlu-dicek")?.text).toContain("1");
    expect(pos.find((a) => a.level === "saran")?.text).toContain("2");

    expect(ruleRahasia(makeCtx({ secrets: { blocked: 0, redacted: 0 } }))).toHaveLength(0);
    expect(ruleRahasia(makeCtx())).toHaveLength(0);
  });

  test("9. todo-baru: hanya baris add dengan kata utuh TODO/FIXME/HACK", () => {
    const pos = ruleTodoBaru(
      makeCtx({
        changes: [
          {
            repo: "api",
            files: [
              makeFile("src/a.ts", {
                hunks: [
                  {
                    id: "h1",
                    header: "@@ -1,1 +1,4 @@",
                    oldStart: 1,
                    oldLines: 1,
                    newStart: 1,
                    newLines: 4,
                    lines: [
                      { t: "ctx", text: "// TODO lama" },
                      { t: "del", text: "// FIXME dihapus" },
                      { t: "add", text: "// TODO: rapikan validasi" },
                      { t: "add", text: "// HACK sementara" },
                    ],
                  },
                ],
              }),
            ],
          },
        ],
      }),
    );
    expect(pos).toHaveLength(1);
    expect(pos[0]?.level).toBe("saran");
    expect(pos[0]?.text).toContain("2");

    // Negatif: bukan kata utuh atau bukan baris add
    const neg = ruleTodoBaru(
      makeCtx({
        changes: [
          {
            repo: "api",
            files: [
              makeFile("src/b.ts", {
                hunks: [
                  {
                    id: "h2",
                    header: "@@ -1,1 +1,2 @@",
                    oldStart: 1,
                    oldLines: 1,
                    newStart: 1,
                    newLines: 2,
                    lines: [
                      { t: "ctx", text: "// TODO konteks" },
                      { t: "add", text: "const TODOS = 'hackathon';" },
                    ],
                  },
                ],
              }),
            ],
          },
        ],
      }),
    );
    expect(neg).toHaveLength(0);
  });

  test("10. logika-tanpa-tes: positif per repo tanpa berkas tes, negatif bila tes ikut berubah", () => {
    const pos = ruleLogikaTanpaTes(
      makeCtx({
        changes: [{ repo: "api", files: [makeFile("src/service.ts")] }],
      }),
    );
    expect(pos).toHaveLength(1);
    expect(pos[0]?.level).toBe("saran");

    const neg = ruleLogikaTanpaTes(
      makeCtx({
        changes: [
          {
            repo: "api",
            files: [makeFile("src/service.ts"), makeFile("tests/service.test.ts")],
          },
        ],
      }),
    );
    expect(neg).toHaveLength(0);
  });

  test("11. belum-dikomit: positif bila uncommitted dan ada changes", () => {
    const pos = ruleBelumDikomit(
      makeCtx({
        uncommitted: true,
        changes: [{ repo: "api", files: [makeFile("src/a.ts")] }],
      }),
    );
    expect(pos).toHaveLength(1);
    expect(pos[0]?.level).toBe("saran");

    expect(ruleBelumDikomit(makeCtx({ uncommitted: true, changes: [] }))).toHaveLength(0);
    expect(
      ruleBelumDikomit(
        makeCtx({
          uncommitted: false,
          changes: [{ repo: "api", files: [makeFile("src/a.ts")] }],
        }),
      ),
    ).toHaveLength(0);
  });

  test("12. anggaran: positif bila >= 80% anggaran harian", () => {
    const pos = ruleAnggaran(
      makeCtx({
        cost: {
          tokensIn: 100,
          tokensOut: 50,
          tokensCache: 0,
          dailyBudgetUsd: 10,
          dailyUsedUsd: 8,
        },
      }),
    );
    expect(pos).toHaveLength(1);
    expect(pos[0]?.level).toBe("saran");

    const neg = ruleAnggaran(
      makeCtx({
        cost: {
          tokensIn: 100,
          tokensOut: 50,
          tokensCache: 0,
          dailyBudgetUsd: 10,
          dailyUsedUsd: 7.9,
        },
      }),
    );
    expect(neg).toHaveLength(0);
  });

  test("13. catatan-agent: tak bisa jadi penghalang dan dibatasi maks 5", () => {
    const notes = [
      { text: "Cek kompatibilitas API", level: "penghalang" as unknown as "perlu-dicek", seq: 10 },
      { text: "Catatan 2", level: "saran" as const },
      { text: "Catatan 3", level: "perlu-dicek" as const },
      { text: "Catatan 4", level: "saran" as const },
      { text: "Catatan 5", level: "saran" as const },
      { text: "Catatan 6 berlebih", level: "saran" as const },
    ];
    const pos = ruleCatatanAgent(makeCtx({ agentNotes: notes }));
    expect(pos).toHaveLength(5);
    expect(pos[0]?.level).toBe("perlu-dicek");
    expect(pos.every((a) => a.level !== "penghalang")).toBe(true);

    expect(ruleCatatanAgent(makeCtx({ agentNotes: [] }))).toHaveLength(0);
  });

  test("14. riwayat-terpotong: positif bila truncated=true", () => {
    const pos = ruleRiwayatTerpotong(makeCtx({ truncated: true }));
    expect(pos).toHaveLength(1);
    expect(pos[0]?.level).toBe("perlu-dicek");

    expect(ruleRiwayatTerpotong(makeCtx({ truncated: false }))).toHaveLength(0);
  });

  test("id deterministik 16 hex dan urutan hasil mengikuti tingkat lalu urutan aturan", () => {
    const id1 = actionId("migrasi-baru", "api:migrations/001.sql");
    const id2 = actionId("migrasi-baru", "api:migrations/001.sql");
    expect(id1).toBe(id2);
    expect(id1).toMatch(/^[0-9a-f]{16}$/);

    const ctx = makeCtx({
      truncated: true,
      uncommitted: true,
      secrets: { blocked: 1, redacted: 1 },
      changes: [
        {
          repo: "api",
          files: [makeFile("migrations/001.sql", { status: "A" })],
        },
      ],
    });
    const actions = evaluateRules(ctx);
    const levels = actions.map((a) => a.level);
    const order = { penghalang: 0, "perlu-dicek": 1, saran: 2 };
    for (let i = 1; i < levels.length; i += 1) {
      expect(order[levels[i]!]).toBeGreaterThanOrEqual(order[levels[i - 1]!]);
    }
    // Identik antar pemanggilan
    expect(evaluateRules(ctx).map((a) => a.id)).toEqual(actions.map((a) => a.id));
  });
});
