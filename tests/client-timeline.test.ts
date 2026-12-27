import { describe, expect, test } from "bun:test";
import type { AgentEvent } from "../src/server/agent/events";
import {
  dedupeToolPermission,
  reduceTimeline,
  startTimeline,
  summarizeToolInput,
  type TimelineItem,
} from "../src/client/lib/timeline";

function reduceAll(events: AgentEvent[], initial: TimelineItem[] = []): TimelineItem[] {
  return events.reduce((items, event) => reduceTimeline(items, event), initial);
}

describe("startTimeline", () => {
  test("membuat item user dari prompt", () => {
    expect(startTimeline("Halo")).toEqual([{ kind: "user", text: "Halo" }]);
  });
});

describe("reduceTimeline", () => {
  test("pesan pengguna memakai nomor urut event bila ada", () => {
    const items = reduceTimeline([], { type: "user_message", text: "halo" }, { seq: 7 });
    expect(items).toEqual([{ kind: "user", text: "halo", seq: 7 }]);
  });

  test("pesan pengguna tanpa nomor urut tetap tanpa seq", () => {
    const items = reduceTimeline([], { type: "user_message", text: "halo" });
    expect(items).toEqual([{ kind: "user", text: "halo" }]);
  });
});

describe("summarizeToolInput", () => {
  test("file_path lalu path", () => {
    expect(summarizeToolInput("Read", { file_path: "/a/b.ts" })).toBe("/a/b.ts");
    expect(summarizeToolInput("Read", { path: "/c/d.ts" })).toBe("/c/d.ts");
    expect(summarizeToolInput("Read", { file_path: "/a", path: "/b" })).toBe("/a");
  });

  test("command memakai baris pertama", () => {
    expect(summarizeToolInput("Bash", { command: "bun test\nbun run typecheck" })).toBe("bun test");
  });

  test("pattern dan url", () => {
    expect(summarizeToolInput("Grep", { pattern: "TODO" })).toBe("TODO");
    expect(summarizeToolInput("WebFetch", { url: "https://contoh.test" })).toBe(
      "https://contoh.test",
    );
  });

  test("selain itu kosong", () => {
    expect(summarizeToolInput("X", { foo: 1 })).toBe("");
    expect(summarizeToolInput("X", null)).toBe("");
    expect(summarizeToolInput("X", undefined)).toBe("");
  });

  test("memotong 80 karakter dengan elipsis", () => {
    const long = "a".repeat(100);
    const summary = summarizeToolInput("X", { path: long });
    expect(summary).toBe(`${"a".repeat(80)}…`);
    expect(summarizeToolInput("X", { path: "a".repeat(80) })).toBe("a".repeat(80));
  });

  test("command panjang dipotong setelah baris pertama", () => {
    const long = `bun x ${"b".repeat(100)}\nkedua`;
    expect(summarizeToolInput("Bash", { command: long })).toBe(
      `${`bun x ${"b".repeat(100)}`.slice(0, 80)}…`,
    );
  });
});

describe("reduceTimeline", () => {
  test("session tidak mengubah isi tetapi mengembalikan salinan", () => {
    const items: TimelineItem[] = [{ kind: "user", text: "Halo" }];
    const next = reduceTimeline(items, { type: "session", sessionId: "s1" });

    expect(next).toEqual(items);
    expect(next).not.toBe(items);
  });

  test("user_message menambah item user tanpa mengubah item sebelumnya", () => {
    const items: TimelineItem[] = [{ kind: "text", text: "jawaban", depth: 0 }];
    const next = reduceTimeline(items, { type: "user_message", text: "pesan kedua" });

    expect(next).toEqual([
      { kind: "text", text: "jawaban", depth: 0 },
      { kind: "user", text: "pesan kedua" },
    ]);
    expect(items).toEqual([{ kind: "text", text: "jawaban", depth: 0 }]);
  });

  test("text dan thinking dengan depth dari parentToolUseId", () => {
    const next = reduceAll([
      { type: "text", text: "a" },
      { type: "thinking", text: "b" },
      { type: "text", text: "c", parentToolUseId: "t1" },
      { type: "thinking", text: "d", parentToolUseId: "t1" },
    ]);

    expect(next).toEqual([
      { kind: "text", text: "a", depth: 0 },
      { kind: "thinking", text: "b", depth: 0 },
      { kind: "text", text: "c", depth: 1 },
      { kind: "thinking", text: "d", depth: 1 },
    ]);
  });

  test("tool_call membuat item berjalan dengan summary", () => {
    const next = reduceAll([
      { type: "tool_call", id: "t1", name: "Read", input: { file_path: "/a.ts" } },
    ]);

    expect(next).toEqual([
      {
        kind: "tool",
        id: "t1",
        name: "Read",
        input: { file_path: "/a.ts" },
        summary: "/a.ts",
        status: "berjalan",
        depth: 0,
      },
    ]);
  });

  test("tool_result menempel ke tool yang tepat pada dua tool paralel", () => {
    const next = reduceAll([
      { type: "tool_call", id: "t1", name: "Read", input: { file_path: "/a.ts" } },
      { type: "tool_call", id: "t2", name: "Bash", input: { command: "ls" } },
      { type: "tool_result", id: "t2", output: "isi", isError: false },
    ]);

    const tools = next.filter((item) => item.kind === "tool");
    expect(tools).toEqual([
      expect.objectContaining({ id: "t1", status: "berjalan" }),
      expect.objectContaining({ id: "t2", status: "selesai", output: "isi" }),
    ]);
  });

  test("tool_result error menjadi gagal", () => {
    const next = reduceAll([
      { type: "tool_call", id: "t1", name: "Bash", input: { command: "x" } },
      { type: "tool_result", id: "t1", output: "gagal", isError: true },
    ]);

    expect(next[0]).toMatchObject({ kind: "tool", status: "gagal", output: "gagal" });
  });

  test("tool_result yatim menambah item tool", () => {
    const next = reduceAll([{ type: "tool_result", id: "x", output: "out", isError: false }]);

    expect(next).toEqual([
      {
        kind: "tool",
        id: "x",
        name: "(tidak diketahui)",
        input: undefined,
        summary: "",
        status: "selesai",
        output: "out",
        depth: 0,
      },
    ]);
  });

  test("error menambah item error", () => {
    expect(reduceAll([{ type: "error", message: "rusak" }])).toEqual([
      { kind: "error", message: "rusak" },
    ]);
  });

  test("result menutup tool yang menggantung dan hanya ada satu result", () => {
    const next = reduceAll([
      { type: "tool_call", id: "t1", name: "Read", input: { file_path: "/a" } },
      {
        type: "tool_call",
        id: "t2",
        name: "Read",
        input: { file_path: "/b" },
        parentToolUseId: "t1",
      },
      { type: "tool_result", id: "t1", output: "ok", isError: false },
      { type: "result", ok: true, summary: "selesai", costUsd: 0.01, numTurns: 2 },
      { type: "result", ok: false, error: "gagal", inputTokens: 3, outputTokens: 4 },
    ]);

    const results = next.filter((item) => item.kind === "result");
    expect(results).toEqual([
      { kind: "result", ok: false, error: "gagal", inputTokens: 3, outputTokens: 4 },
    ]);
    expect(next.filter((item) => item.kind === "tool")).toEqual([
      expect.objectContaining({ id: "t1", status: "selesai" }),
      expect.objectContaining({ id: "t2", status: "gagal" }),
    ]);
  });

  test("dua giliran menghasilkan dua item result terpisah", () => {
    const next = reduceAll([
      { type: "user_message", text: "giliran 1" },
      { type: "text", text: "jawaban 1" },
      { type: "result", ok: true, summary: "giliran 1 selesai", costUsd: 0.01 },
      { type: "user_message", text: "giliran 2" },
      { type: "text", text: "jawaban 2" },
      { type: "result", ok: false, error: "giliran 2 gagal", costUsd: 0.02 },
    ]);

    expect(next).toEqual([
      { kind: "user", text: "giliran 1" },
      { kind: "text", text: "jawaban 1", depth: 0 },
      { kind: "result", ok: true, summary: "giliran 1 selesai", costUsd: 0.01 },
      { kind: "user", text: "giliran 2" },
      { kind: "text", text: "jawaban 2", depth: 0 },
      { kind: "result", ok: false, error: "giliran 2 gagal", costUsd: 0.02 },
    ]);
  });

  test("dua result berurutan tanpa item lain tetap satu, yang terakhir menang", () => {
    const next = reduceAll([
      { type: "result", ok: true, summary: "pertama" },
      { type: "result", ok: false, error: "kedua" },
    ]);

    expect(next).toEqual([{ kind: "result", ok: false, error: "kedua" }]);
  });

  test("result membawa field opsional yang ada saja", () => {
    const next = reduceAll([{ type: "result", ok: true }]);
    expect(next).toEqual([{ kind: "result", ok: true }]);
    expect(next[0]).not.toHaveProperty("summary");
  });

  test("result menyimpan token cache dan estimatedCostUsd", () => {
    const next = reduceAll([
      {
        type: "result",
        ok: true,
        inputTokens: 10,
        outputTokens: 20,
        cacheReadTokens: 30,
        cacheWriteTokens: 40,
        estimatedCostUsd: 0.0021,
        costUsd: 9,
      },
    ]);
    expect(next[0]).toEqual({
      kind: "result",
      ok: true,
      inputTokens: 10,
      outputTokens: 20,
      cacheReadTokens: 30,
      cacheWriteTokens: 40,
      estimatedCostUsd: 0.0021,
      costUsd: 9,
    });
  });

  test("result meneruskan durationMs dan totalDurationMs", () => {
    const next = reduceAll([
      { type: "result", ok: true, durationMs: 1500, totalDurationMs: 4000 },
    ]);
    expect(next[0]).toEqual({
      kind: "result",
      ok: true,
      durationMs: 1500,
      totalDurationMs: 4000,
    });
  });

  test("tidak memutasi input", () => {
    const items: readonly TimelineItem[] = [
      { kind: "user", text: "Halo" },
      { kind: "tool", id: "t1", name: "Read", input: {}, summary: "", status: "berjalan", depth: 0 },
    ];
    const snapshot = JSON.parse(JSON.stringify(items)) as TimelineItem[];

    reduceTimeline(items, { type: "text", text: "a" });
    reduceTimeline(items, { type: "tool_result", id: "t1", output: "o", isError: false });
    reduceTimeline(items, { type: "result", ok: true });
    reduceTimeline(items, { type: "error", message: "e" });

    expect(items).toEqual(snapshot);
    expect((items[1] as { status: string }).status).toBe("berjalan");
  });
});

describe("reduceTimeline: izin", () => {
  const request: AgentEvent = {
    type: "permission_request",
    id: "p1",
    name: "Write",
    input: { file_path: "a.txt" },
    expiresAt: "2026-11-08T10:10:00.000Z",
  };

  test("permission_request menambah kartu berstatus menunggu", () => {
    expect(reduceAll([request])).toEqual([
      {
        kind: "permission",
        id: "p1",
        name: "Write",
        input: { file_path: "a.txt" },
        expiresAt: "2026-11-08T10:10:00.000Z",
        status: "menunggu",
      },
    ]);
  });

  test("allow menjadi diizinkan", () => {
    const items = reduceAll([request, { type: "permission_resolved", id: "p1", decision: "allow" }]);
    expect(items[0]).toMatchObject({ kind: "permission", status: "diizinkan" });
  });

  test("allow membawa jawaban pertanyaan agent", () => {
    const items = reduceAll([
      request,
      { type: "permission_resolved", id: "p1", decision: "allow", answers: { "Lanjut?": "Ya" } },
    ]);
    expect(items[0]).toMatchObject({ status: "diizinkan", answers: { "Lanjut?": "Ya" } });
  });

  test("deny membawa alasan pengguna", () => {
    const items = reduceAll([
      request,
      { type: "permission_resolved", id: "p1", decision: "deny", message: "pakai tests/ saja" },
    ]);
    expect(items[0]).toMatchObject({ status: "ditolak", message: "pakai tests/ saja" });
  });

  test("pesan sistem dipetakan ke kedaluwarsa dan dihentikan tanpa alasan", () => {
    const expired = reduceAll([
      request,
      { type: "permission_resolved", id: "p1", decision: "deny", message: "waktu izin habis" },
    ]);
    expect(expired[0]).toMatchObject({ status: "kedaluwarsa" });
    expect(expired[0]).not.toHaveProperty("message");

    const stopped = reduceAll([
      request,
      { type: "permission_resolved", id: "p1", decision: "deny", message: "sesi dihentikan" },
    ]);
    expect(stopped[0]).toMatchObject({ status: "dihentikan" });
  });

  test("pesan terputus dipetakan ke status terputus tanpa alasan", () => {
    const items = reduceAll([
      request,
      { type: "permission_resolved", id: "p1", decision: "deny", message: "sesi terputus" },
    ]);
    expect(items[0]).toMatchObject({ status: "terputus" });
    expect(items[0]).not.toHaveProperty("message");
  });

  test("resolved untuk id lain tidak mengubah kartu", () => {
    const items = reduceAll([request, { type: "permission_resolved", id: "lain", decision: "allow" }]);
    expect(items[0]).toMatchObject({ status: "menunggu" });
  });

  test("replay sesudah restart menandai kartu ExitPlanMode sebagai dihentikan", () => {
    const items = reduceAll([
      { type: "permission_request", id: "p1", name: "ExitPlanMode", input: { plan: "rencana" } },
      { type: "permission_resolved", id: "p1", decision: "deny", message: "sesi dihentikan" },
    ]);
    expect(items[0]).toMatchObject({
      kind: "permission",
      name: "ExitPlanMode",
      status: "dihentikan",
    });
    expect(items[0]).not.toHaveProperty("message");
  });
});

describe("reduceTimeline: notice", () => {
  test("notice menambah baris dengan level default info", () => {
    const next = reduceAll([{ type: "notice", text: "Anggaran sesi 80% terpakai." }]);
    expect(next).toEqual([
      { kind: "notice", text: "Anggaran sesi 80% terpakai.", level: "info" },
    ]);
  });

  test("notice warn mempertahankan level dan tidak memengaruhi item lain", () => {
    const items = reduceAll([
      { type: "text", text: "jawaban" },
      { type: "notice", text: "Anggaran terlewati.", level: "warn" },
    ]);
    expect(items).toEqual([
      { kind: "text", text: "jawaban", depth: 0 },
      { kind: "notice", text: "Anggaran terlewati.", level: "warn" },
    ]);
  });
});

describe("penghentian dan baris dobel", () => {
  test("error dibatalkan menjadi catatan netral, bukan galat", () => {
    const items = reduceAll([{ type: "error", message: "dibatalkan" }]);
    expect(items).toEqual([{ kind: "notice", text: "Sesi dihentikan.", level: "info" }]);
    expect(reduceAll([{ type: "error", message: "koneksi putus" }])[0]).toMatchObject({ kind: "error" });
  });

  test("dedupeToolPermission: satu baris per aksi tool", () => {
    const call = { type: "tool_call", id: "tu1", name: "Write", input: { file_path: "a.txt" } } as const;
    const ask = {
      type: "permission_request",
      id: "p1",
      toolUseId: "tu1",
      name: "Write",
      input: { file_path: "a.txt" },
    } as const;
    const kinds = (events: AgentEvent[]) =>
      dedupeToolPermission(reduceAll(events)).map((item) => item.kind);

    // menunggu: hanya kartu izin
    expect(kinds([call, ask])).toEqual(["permission"]);
    // diizinkan: hanya baris tool
    expect(
      kinds([call, ask, { type: "permission_resolved", id: "p1", decision: "allow" }]),
    ).toEqual(["tool"]);
    // ditolak: kartu izin dengan alasan, baris tool disembunyikan
    expect(
      kinds([call, ask, { type: "permission_resolved", id: "p1", decision: "deny", message: "tidak" }]),
    ).toEqual(["permission"]);
    // tanpa toolUseId: tidak ada yang dibuang
    expect(kinds([call, { ...ask, toolUseId: undefined }])).toEqual(["tool", "permission"]);
  });
});

describe("teks mengalir", () => {
  test("delta digabung, teks final menggantikannya", () => {
    const mid = reduceAll([
      { type: "text_delta", text: "ha" },
      { type: "text_delta", text: "lo" },
    ]);
    expect(mid).toEqual([{ kind: "text", text: "halo", depth: 0, streaming: true }]);
    const done = reduceAll([{ type: "text", text: "halo dunia" }], mid);
    expect(done).toEqual([{ kind: "text", text: "halo dunia", depth: 0 }]);
  });

  test("delta setelah item lain memulai teks baru", () => {
    const items = reduceAll([
      { type: "text", text: "satu" },
      { type: "text_delta", text: "dua" },
    ]);
    expect(items).toEqual([
      { kind: "text", text: "satu", depth: 0 },
      { kind: "text", text: "dua", depth: 0, streaming: true },
    ]);
  });

  test("pesan antrean di tengah aliran tidak memecah atau menggandakan teks", () => {
    const items = reduceAll([
      { type: "text_delta", text: "ha" },
      { type: "user_message", text: "tambahan" },
      { type: "text_delta", text: "lo" },
    ]);
    expect(items).toEqual([
      { kind: "text", text: "halo", depth: 0, streaming: true },
      { kind: "user", text: "tambahan" },
    ]);
    expect(reduceAll([{ type: "text", text: "halo dunia" }], items)).toEqual([
      { kind: "text", text: "halo dunia", depth: 0 },
      { kind: "user", text: "tambahan" },
    ]);
  });

  test("result dan error menghentikan status mengalir tanpa membuang teks", () => {
    const streaming = reduceAll([{ type: "text_delta", text: "setengah" }]);
    expect(reduceAll([{ type: "result", ok: false, error: "x" }], streaming)[0]).toEqual({
      kind: "text",
      text: "setengah",
      depth: 0,
    });
    expect(reduceAll([{ type: "error", message: "putus" }], streaming)[0]).toEqual({
      kind: "text",
      text: "setengah",
      depth: 0,
    });
  });
});

describe("kecepatan di item result", () => {
  test("speed diteruskan; tanpa speed field tak ada", () => {
    const speed = { outputTokens: 162, genMs: 8160, calls: 1 };
    expect(reduceAll([{ type: "result", ok: true, speed }])).toEqual([
      { kind: "result", ok: true, speed },
    ]);
    expect(reduceAll([{ type: "result", ok: true }])).toEqual([{ kind: "result", ok: true }]);
  });
});
