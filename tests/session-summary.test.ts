import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentEvent } from "../src/server/agent/events";
import { MemoryService } from "../src/server/memory/memory-service";
import { FileMemoryStore } from "../src/server/memory/memory-store";
import { SESSION_SUMMARY_PREFIX, buildSessionSummary } from "../src/server/memory/session-summary";
import { findSecret } from "../src/server/memory/secret-guard";
import { removeTemp } from "./helpers/temp";

const call = (name: string, input: unknown, id = name): AgentEvent => ({ type: "tool_call", id, name, input });
const result: AgentEvent = { type: "result", ok: true, summary: "Selesai memperbaiki login." };

describe("buildSessionSummary", () => {
  test("memuat permintaan, berkas diubah, jumlah perintah, dan jawaban akhir", () => {
    const summary = buildSessionSummary("Perbaiki login", [
      { type: "user_message", text: "Perbaiki login\n\nLampiran:\n- /tmp/x.png" },
      call("Bash", { command: "bun test" }),
      call("Edit", { file_path: "/p/a.ts" }, "e1"),
      call("Edit", { file_path: "/p/a.ts" }, "e2"),
      call("Write", { file_path: "/p/b.ts" }),
      result,
    ]);
    expect(summary?.title).toBe(`${SESSION_SUMMARY_PREFIX}Perbaiki login`);
    expect(summary?.body).toContain("Permintaan: Perbaiki login");
    expect(summary?.body).not.toContain("Lampiran");
    expect(summary?.body).toContain("Berkas diubah: /p/a.ts, /p/b.ts");
    expect(summary?.body).toContain("Perintah dijalankan: 1");
    expect(summary?.body).toContain("Jawaban akhir: Selesai memperbaiki login.");
  });

  test("sesi tanpa tool dan satu pesan tidak diringkas; subagent tidak dihitung", () => {
    expect(buildSessionSummary("Halo", [{ type: "user_message", text: "halo" }, result])).toBeUndefined();
    const sub: AgentEvent = { type: "tool_call", id: "s", name: "Bash", input: {}, parentToolUseId: "p" };
    expect(buildSessionSummary("Halo", [{ type: "user_message", text: "halo" }, sub, result])).toBeUndefined();
  });

  test("batas panjang judul dan isi", () => {
    const long = "x".repeat(10000);
    const summary = buildSessionSummary(long, [call("Bash", {}), { type: "result", ok: true, summary: long }]);
    expect(summary!.title.length).toBeLessThanOrEqual(120);
    expect(summary!.body.length).toBeLessThanOrEqual(8000);
  });

  test("jalur berkas ditulis relatif bila cwd diberikan", () => {
    const summary = buildSessionSummary(
      "Sunting modul",
      [call("Edit", { file_path: "/proj/src/server/memory/rahasia.ts" }), result],
      "/proj",
    );
    expect(summary?.body).toContain("Berkas diubah: src/server/memory/rahasia.ts");
  });

  test("jalur di luar cwd tetap absolut", () => {
    const summary = buildSessionSummary(
      "Sunting modul",
      [call("Edit", { file_path: "/lain/src/server/memory/rahasia.ts" }), result],
      "/proj",
    );
    expect(summary?.body).toContain("Berkas diubah: /lain/src/server/memory/rahasia.ts");
  });

  test("tanpa cwd jalur tetap absolut", () => {
    const summary = buildSessionSummary(
      "Sunting modul",
      [call("Edit", { file_path: "/proj/src/server/memory/rahasia.ts" }), result],
    );
    expect(summary?.body).toContain("Berkas diubah: /proj/src/server/memory/rahasia.ts");
  });

  test("ringkasan berisi jalur panjang lolos penjaga rahasia", () => {
    const summary = buildSessionSummary(
      "Sunting modul",
      [
        call("Edit", {
          file_path: "/Users/x/Developer/sandbox/ujicoba/project2/src/lib/storage",
        }),
        result,
      ],
      "/Users/x/Developer/sandbox/ujicoba/project2",
    );
    expect(summary?.body).toContain("Berkas diubah: src/lib/storage");
    expect(findSecret(summary!.title)).toBeNull();
    expect(findSecret(summary!.body)).toBeNull();
  });
});

describe("upsertSessionSummary", () => {
  let dir: string;
  let store: FileMemoryStore;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "jejak-sum-"));
    store = new FileMemoryStore({ dir });
  });
  afterEach(async () => {
    store.close();
    await removeTemp(dir);
  });

  const input = (body: string) => ({
    sessionId: "s_1",
    projectKey: "/proj",
    title: `${SESSION_SUMMARY_PREFIX}Uji`,
    body,
  });

  test("membuat usulan lalu memperbarui yang sama selama masih proposed", async () => {
    const svc = new MemoryService({ store });
    const first = await svc.upsertSessionSummary(input("satu"));
    expect(first?.status).toBe("proposed");
    expect(first?.origin.sessionId).toBe("s_1");
    await svc.upsertSessionSummary(input("dua"));
    const all = await store.list({ layer: "project", project: "/proj" });
    expect(all).toHaveLength(1);
    expect(all[0]?.body).toBe("dua");
  });

  test("yang sudah diterima tidak ditimpa", async () => {
    const svc = new MemoryService({ store });
    const made = await svc.upsertSessionSummary(input("satu"));
    await svc.accept(made!.id);
    expect(await svc.upsertSessionSummary(input("dua"))).toBeUndefined();
    expect((await store.get(made!.id))?.body).toBe("satu");
  });

  test("rahasia ditolak penjaga", async () => {
    const svc = new MemoryService({ store });
    await expect(svc.upsertSessionSummary(input("password=hunter2hunter2"))).rejects.toThrow();
  });

  test("ringkasan berisi sunting berkas di jalur panjang tersimpan", async () => {
    const svc = new MemoryService({ store });
    const summary = buildSessionSummary(
      "Perbaiki penyimpanan",
      [
        call("Edit", {
          file_path: "/Users/x/Developer/sandbox/ujicoba/project2/src/lib/storage",
        }),
        result,
      ],
      "/Users/x/Developer/sandbox/ujicoba/project2",
    );
    const tersimpan = await svc.upsertSessionSummary({
      sessionId: "s_2",
      projectKey: "/Users/x/Developer/sandbox/ujicoba/project2",
      title: summary!.title,
      body: summary!.body,
    });
    expect(tersimpan?.status).toBe("proposed");
    const semua = await store.list({ layer: "project", project: "/Users/x/Developer/sandbox/ujicoba/project2" });
    expect(semua).toHaveLength(1);
    expect(semua[0]?.body).toContain("Berkas diubah: src/lib/storage");
  });
});

describe("jawaban akhir panjang", () => {
  test("tak dipotong pendek dan markdown tetap berbaris", () => {
    const jawaban = `## Hasil\n\n${"- butir panjang yang perlu tetap utuh\n".repeat(40)}`;
    const summary = buildSessionSummary("t", [
      { type: "user_message", text: "tolong kerjakan" },
      { type: "tool_call", id: "1", name: "Bash", input: {} },
      { type: "text", text: jawaban },
    ] as never);
    expect(summary?.body).toContain("Jawaban akhir:\n## Hasil");
    expect(summary?.body.length).toBeGreaterThan(900);
    expect(summary?.body.length).toBeLessThanOrEqual(8000);
  });

  test("jawaban beberapa ribu karakter tersimpan utuh sampai kalimat akhir", () => {
    const jawaban = `## Hasil\n\n${"- butir panjang yang perlu tetap utuh\n".repeat(120)}\nKalimat penutup.`;
    const summary = buildSessionSummary("t", [
      { type: "user_message", text: "tolong kerjakan" },
      { type: "tool_call", id: "1", name: "Bash", input: {} },
      { type: "text", text: jawaban },
    ] as never);
    expect(jawaban.length).toBeGreaterThan(4000);
    expect(summary?.body.endsWith("Kalimat penutup.")).toBe(true);
  });

  test("jawaban di atas batas isi memory tetap dipangkas dengan penanda", () => {
    const summary = buildSessionSummary("t", [
      { type: "user_message", text: "tolong kerjakan" },
      { type: "tool_call", id: "1", name: "Bash", input: {} },
      { type: "text", text: "kata ".repeat(3000) },
    ] as never);
    expect(summary?.body.length).toBeLessThanOrEqual(8000);
    expect(summary?.body.endsWith("…")).toBe(true);
  });
});
