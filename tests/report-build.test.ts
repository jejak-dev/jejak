import { describe, expect, test } from "bun:test";
import { buildSessionReport } from "../src/server/report/build-report";
import type { ChangedFile, ReportEvent, ReportInput } from "../src/server/report/types";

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

describe("buildSessionReport", () => {
  test("skenario lengkap seperti mockup menghasilkan belum-siap, urutan benar, dan fokus tepat", () => {
    const events: ReportEvent[] = [
      { seq: 1, event: { type: "user_message", text: "Tambahkan validasi dan migrasi indeks" } },
      {
        seq: 2,
        event: {
          type: "tool_call",
          id: "t1",
          name: "Bash",
          input: { command: "go test -v ./..." },
        },
      },
      {
        seq: 3,
        event: {
          type: "tool_result",
          id: "t1",
          output: "--- PASS: TestInit (0.00s)\n--- FAIL: TestValidate (0.01s)\nFAIL",
          isError: true,
        },
      },
      {
        seq: 4,
        event: {
          type: "tool_call",
          id: "e1",
          name: "Edit",
          input: { file_path: "/ws/api/pkg/validator.go" },
        },
      },
      {
        seq: 5,
        event: {
          type: "tool_result",
          id: "e1",
          output: "updated",
          isError: false,
        },
      },
      {
        seq: 6,
        event: {
          type: "permission_request",
          id: "perm1",
          name: "Bash",
          input: { command: "rm -rf vendor" },
        },
      },
      {
        seq: 7,
        event: {
          type: "permission_resolved",
          id: "perm1",
          decision: "deny",
          message: "ditolak pengguna",
        },
      },
      {
        seq: 8,
        event: {
          type: "tool_call",
          id: "b1",
          name: "Bash",
          input: { command: "go mod tidy" },
        },
      },
      {
        seq: 9,
        event: {
          type: "tool_result",
          id: "b1",
          output:
            "download failed\n<sandbox_violations>\nnetwork denied: proxy.golang.org:443\n</sandbox_violations>",
          isError: true,
        },
      },
      {
        seq: 10,
        event: {
          type: "tool_call",
          id: "t2",
          name: "Bash",
          input: { command: "go test -v ./..." },
        },
      },
      {
        seq: 11,
        event: {
          type: "tool_result",
          id: "t2",
          output: [
            "--- PASS: TestInit (0.00s)",
            "--- PASS: TestValidate (0.00s)",
            "--- SKIP: TestIntegrationA (0.00s)",
            "--- SKIP: TestIntegrationB (0.00s)",
            "PASS",
          ].join("\n"),
          isError: false,
        },
      },
      {
        seq: 12,
        event: {
          type: "result",
          ok: true,
          summary: "Validasi dan migrasi indeks selesai dikerjakan.",
        },
      },
    ];

    const input: ReportInput = {
      sessionId: "sesi-mockup",
      events,
      truncated: false,
      uncommitted: true,
      changes: [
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
              hunks: [
                {
                  id: "h1",
                  header: "@@ -10,2 +10,4 @@",
                  oldStart: 10,
                  oldLines: 2,
                  newStart: 10,
                  newLines: 4,
                  lines: [{ t: "add", text: "// TODO: tambah validasi batas atas" }],
                },
              ],
            }),
            file("pkg/validator_test.go", {
              status: "M",
              additions: 30,
              deletions: 4,
            }),
          ],
        },
        {
          repo: "web",
          files: [
            file("src/components/Form.tsx", { status: "M", additions: 22, deletions: 6 }),
            file("config/auth.yml", { status: "M", additions: 5, deletions: 1 }),
          ],
        },
      ],
    };

    const report = buildSessionReport(input);

    expect(report.sessionId).toBe("sesi-mockup");
    expect(report.basedOnSeq).toBe(12);
    expect(report.verdict).toEqual({ state: "belum-siap", blockers: 2 });
    expect(report.summary).toEqual({
      text: "Validasi dan migrasi indeks selesai dikerjakan.",
      source: "agent",
    });

    // 2 penghalang: migrasi-baru dan tes-gagal-lalu-lulus
    const blockers = report.actions.filter((a) => a.level === "penghalang");
    expect(blockers.map((a) => a.rule)).toEqual(["migrasi-baru", "tes-gagal-lalu-lulus"]);

    // Urutan tingkat: penghalang -> perlu-dicek -> saran
    const rank = { penghalang: 0, "perlu-dicek": 1, saran: 2 };
    for (let i = 1; i < report.actions.length; i += 1) {
      expect(rank[report.actions[i]!.level]).toBeGreaterThanOrEqual(
        rank[report.actions[i - 1]!.level],
      );
    }

    // Aturan perlu-dicek & saran yang diharapkan muncul
    const rules = new Set(report.actions.map((a) => a.rule));
    expect(rules.has("tes-dilewati")).toBe(true);
    expect(rules.has("sandbox-ditolak")).toBe(true);
    expect(rules.has("izin-ditolak")).toBe(true);
    expect(rules.has("todo-baru")).toBe(true);
    expect(rules.has("logika-tanpa-tes")).toBe(true);
    expect(rules.has("belum-dikomit")).toBe(true);

    // Fokus maks 3, memuat validator.go dan migrasi baru
    expect(report.focus.length).toBeLessThanOrEqual(3);
    const focusPaths = report.focus.map((f) => f.path);
    expect(focusPaths).toContain("pkg/validator.go");
    expect(focusPaths).toContain("database/migrations/20261213_add_index.sql");

    // Izin & sandbox tercatat
    expect(report.permissions.asked).toBe(1);
    expect(report.permissions.allowed).toBe(0);
    expect(report.permissions.denied).toEqual([
      { seq: 7, name: "Bash", detail: "rm -rf vendor" },
    ]);
    expect(report.sandbox).toEqual([
      { seq: 9, line: "network denied: proxy.golang.org:443" },
    ]);

    // doneIds mengurangi blockers hingga berubah jadi siap
    const partial = buildSessionReport({ ...input, doneIds: [blockers[0]!.id] });
    expect(partial.verdict).toEqual({ state: "belum-siap", blockers: 1 });
    expect(partial.actions.find((a) => a.id === blockers[0]!.id)?.done).toBe(true);

    const allDone = buildSessionReport({
      ...input,
      doneIds: blockers.map((b) => b.id),
    });
    expect(allDone.verdict).toEqual({ state: "siap", blockers: 0 });
  });

  test("sesi kosong menghasilkan verdict tanpa-bukti dan ringkasan kosong", () => {
    const report = buildSessionReport({
      sessionId: "kosong",
      events: [],
      truncated: false,
      changes: [],
      uncommitted: false,
    });
    expect(report.basedOnSeq).toBe(0);
    expect(report.verdict).toEqual({ state: "tanpa-bukti", blockers: 0 });
    expect(report.summary).toEqual({ text: "", source: "kosong" });
    expect(report.actions).toEqual([]);
    expect(report.focus).toEqual([]);
  });

  test("perubahan non-kode saja tanpa tes tetap menghasilkan siap", () => {
    const report = buildSessionReport({
      sessionId: "docs-only",
      events: [
        { seq: 1, event: { type: "text", text: "Memperbarui dokumentasi.", parentToolUseId: undefined } },
        { seq: 2, event: { type: "text", text: "Subagent teks", parentToolUseId: "sub1" } },
      ],
      truncated: false,
      changes: [
        { repo: "docs", files: [file("README.md"), file("assets/style.css")] },
      ],
      uncommitted: false,
    });
    expect(report.verdict).toEqual({ state: "siap", blockers: 0 });
    expect(report.summary).toEqual({ text: "Memperbarui dokumentasi.", source: "agent" });
  });

  test("perubahan kode tanpa tes bila penghalang dicentang menghasilkan tanpa-bukti", () => {
    const base: ReportInput = {
      sessionId: "no-tests",
      events: [],
      truncated: false,
      changes: [{ repo: "api", files: [file("src/main.ts")] }],
      uncommitted: false,
    };
    const first = buildSessionReport(base);
    expect(first.verdict).toEqual({ state: "belum-siap", blockers: 1 });
    const blockerId = first.actions.find((a) => a.rule === "tanpa-bukti-tes")!.id;

    const checked = buildSessionReport({ ...base, doneIds: [blockerId] });
    expect(checked.verdict).toEqual({ state: "tanpa-bukti", blockers: 0 });
  });

  test("pemotongan panjang teks perintah, detail izin, dan ringkasan", () => {
    const longCmd = `echo ${"a".repeat(400)}`;
    const longPath = `/repo/${"x".repeat(200)}.ts`;
    const longSummary = "Ringkasan ".repeat(100);
    const report = buildSessionReport({
      sessionId: "clip",
      events: [
        { seq: 1, event: { type: "tool_call", id: "c1", name: "Bash", input: { command: longCmd } } },
        { seq: 2, event: { type: "tool_result", id: "c1", output: "ok", isError: false } },
        { seq: 3, event: { type: "permission_request", id: "p1", name: "Write", input: { file_path: longPath } } },
        { seq: 4, event: { type: "permission_resolved", id: "p1", decision: "deny", message: "tidak" } },
        { seq: 5, event: { type: "result", ok: true, summary: longSummary } },
      ],
      truncated: false,
      changes: [],
      uncommitted: false,
    });
    expect(report.commands[0]!.command.length).toBeLessThanOrEqual(300);
    expect(report.permissions.denied[0]!.detail.length).toBeLessThanOrEqual(120);
    expect(report.summary.text.length).toBeLessThanOrEqual(600);
  });
});

describe("buildSessionReport: redaksi rahasia", () => {
  test("perintah, detail izin, dan ringkasan tidak memuat token mentah", () => {
    const token = "Bearer abcdefghijklmnopqrstuvwxyz0123456789";
    const events: ReportEvent[] = [
      { seq: 1, event: { type: "tool_call", id: "b1", name: "Bash", input: { command: `curl -H "Authorization: ${token}" https://api.contoh.test` } } },
      { seq: 2, event: { type: "tool_result", id: "b1", output: "ok", isError: false } },
      { seq: 3, event: { type: "permission_request", id: "p1", name: "Bash", input: { command: `curl -H "Authorization: ${token}" https://x.test` } } },
      { seq: 4, event: { type: "permission_resolved", id: "p1", decision: "deny" } },
      { seq: 5, event: { type: "result", ok: true, summary: `Selesai memakai ${token}` } },
    ];
    const report = buildSessionReport({ sessionId: "s", events, truncated: false, changes: [], uncommitted: false });
    const json = JSON.stringify(report);
    expect(json).not.toContain("abcdefghijklmnopqrstuvwxyz0123456789");
    expect(report.commands).toHaveLength(1);
    expect(report.permissions.denied).toHaveLength(1);
  });
});
