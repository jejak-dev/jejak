import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentRunner } from "../src/server/agent";
import type { ResolvedProvider } from "../src/server/provider";
import {
  REPORT_NOTE_MAX,
  REPORT_NOTE_MAX_CHARS,
  ReportNotePortHolder,
  ReportNoteTools,
  type ReportNotePort,
} from "../src/server/report/report-note-tools";
import { SessionManager } from "../src/server/sessions/session-manager";
import { SqliteSessionStore } from "../src/server/sessions/session-store";
import { removeTemp } from "./helpers/temp";

const PROVIDER: ResolvedProvider = { profileId: "lokal", apiKey: "kunci", model: "model-uji" };

describe("ReportNoteTools (port palsu)", () => {
  function fakePort() {
    const calls: Array<{
      sessionId: string;
      note: { text: string; level: "perlu-dicek" | "saran" };
    }> = [];
    const port: ReportNotePort = {
      add(sessionId, note) {
        calls.push({ sessionId, note });
        return { ok: true, count: calls.length };
      },
    };
    return { port, calls };
  }

  test("definisi tool benar: nama report_note, enum level tanpa penghalang", () => {
    const { port } = fakePort();
    const tools = new ReportNoteTools(port);
    expect(tools.definitions).toHaveLength(1);
    const def = tools.definitions[0]!;
    expect(def.name).toBe("report_note");
    expect(def.description).toContain("Perlu tindakan Anda");

    const schema = def.inputSchema as {
      type: string;
      required: string[];
      additionalProperties: boolean;
      properties: {
        text: { type: string; minLength: number; maxLength: number };
        level: { type: string; enum: string[]; default: string };
      };
    };
    expect(schema.type).toBe("object");
    expect(schema.required).toEqual(["text"]);
    expect(schema.additionalProperties).toBe(false);
    expect(schema.properties.text).toEqual({
      type: "string",
      minLength: 1,
      maxLength: REPORT_NOTE_MAX_CHARS,
    });
    expect(schema.properties.level).toEqual({
      type: "string",
      enum: ["perlu-dicek", "saran"],
      default: "perlu-dicek",
    });
    expect(schema.properties.level.enum).not.toContain("penghalang");
  });

  test("argumen salah ditolak tanpa memanggil port", () => {
    const { port, calls } = fakePort();
    const tools = new ReportNoteTools(port);
    const ctx = { sessionId: "s1" };

    const invalidCases: Array<{ args: unknown; match: string }> = [
      { args: null, match: "objek" },
      { args: "teks", match: "objek" },
      { args: ["teks"], match: "objek" },
      { args: { text: "Cek env", extra: true }, match: 'Argumen "extra" tidak dikenal.' },
      { args: { text: 123 }, match: "teks" },
      { args: { text: "" }, match: "1-300" },
      { args: { text: "   \n\t  " }, match: "1-300" },
      { args: { text: "a".repeat(301) }, match: "1-300" },
      {
        args: { text: "Cek migrasi", level: "penghalang" },
        match: "Field level harus 'perlu-dicek' atau 'saran'.",
      },
      {
        args: { text: "Cek migrasi", level: "kritis" },
        match: "Field level harus 'perlu-dicek' atau 'saran'.",
      },
    ];

    for (const item of invalidCases) {
      const outcome = tools.call(ctx, "report_note", item.args);
      expect(outcome.isError).toBe(true);
      expect(outcome.text).toContain(item.match);
    }
    expect(calls).toEqual([]);
  });

  test("text multi-baris dirapikan jadi satu baris dan default level perlu-dicek", () => {
    const { port, calls } = fakePort();
    const tools = new ReportNoteTools(port);

    const first = tools.call({ sessionId: "s1" }, "report_note", {
      text: "  Pastikan nilai\n\tWEBHOOK_TIMEOUT   di produksi\r\n  sesuai SLA.  ",
    });
    expect(first).toEqual({
      text: `Catatan laporan tercatat (1/${REPORT_NOTE_MAX}).`,
      isError: false,
    });
    expect(calls[0]).toEqual({
      sessionId: "s1",
      note: {
        text: "Pastikan nilai WEBHOOK_TIMEOUT di produksi sesuai SLA.",
        level: "perlu-dicek",
      },
    });

    const second = tools.call({ sessionId: "s1" }, "report_note", {
      text: "Pertimbangkan menambah indeks komposit bila tabel tumbuh.",
      level: "saran",
    });
    expect(second).toEqual({
      text: `Catatan laporan tercatat (2/${REPORT_NOTE_MAX}).`,
      isError: false,
    });
    expect(calls[1]).toEqual({
      sessionId: "s1",
      note: {
        text: "Pertimbangkan menambah indeks komposit bila tabel tumbuh.",
        level: "saran",
      },
    });
  });

  test("text berisi token rahasia ditolak dan port tidak dipanggil", () => {
    const { port, calls } = fakePort();
    const tools = new ReportNoteTools(port);
    const token = "Bearer abcdefghijklmnopqrstuvwxyz0123456789";

    const outcome = tools.call({ sessionId: "s1" }, "report_note", {
      text: `Periksa header Authorization: ${token} di gateway produksi.`,
    });

    expect(outcome).toEqual({
      text: "Catatan memuat rahasia; tulis ulang tanpa nilai rahasia.",
      isError: true,
    });
    expect(calls).toEqual([]);
  });

  test("holder belum ditautkan menjawab galat belum siap; setelah ditautkan meneruskan", () => {
    const holder = new ReportNotePortHolder();
    const tools = new ReportNoteTools(holder);

    const before = tools.call({ sessionId: "s1" }, "report_note", {
      text: "Cek jadwal cron sebelum deploy.",
    });
    expect(before.isError).toBe(true);
    expect(before.text).toBe("Laporan sesi belum siap di server ini.");

    const { port, calls } = fakePort();
    holder.attach(port);
    const after = tools.call({ sessionId: "s1" }, "report_note", {
      text: "Cek jadwal cron sebelum deploy.",
    });
    expect(after).toEqual({
      text: "Catatan laporan tercatat (1/5).",
      isError: false,
    });
    expect(calls).toHaveLength(1);
  });
});

describe("SessionManager reportNotes & addReportNote", () => {
  let dir: string;
  let store: SqliteSessionStore | undefined;

  const simpleRunner: AgentRunner = {
    async *run() {
      yield { type: "text", text: "Selesai mengerjakan tugas." };
      yield { type: "result", ok: true, summary: "Selesai." };
    },
  };

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "jejak-report-notes-"));
  });

  afterEach(async () => {
    store?.close();
    store = undefined;
    await removeTemp(dir);
  });

  function openManager(dbPath: string): { manager: SessionManager; store: SqliteSessionStore } {
    const s = new SqliteSessionStore(dbPath);
    const m = new SessionManager({
      runner: simpleRunner,
      resolveProvider: async () => PROVIDER,
      store: s,
    });
    return { manager: m, store: s };
  }

  test("batas 5, idempoten, seq terisi, bertahan setelah restart, done lama terjaga, viewInfo bebas report", async () => {
    const dbPath = join(dir, "sessions.db");
    const first = openManager(dbPath);
    store = first.store;
    const mgr = first.manager;

    expect(mgr.addReportNote("tidak-ada", { text: "Cek X", level: "perlu-dicek" })).toEqual({
      ok: false,
      error: "Sesi tidak ditemukan.",
    });

    const created = await mgr.create({ prompt: "Kerjakan fitur", cwd: dir });
    await mgr.done(created.id);

    // Centang tindakan lama sebelum menambah catatan.
    const existingActionId = "0123456789abcdef";
    mgr.setReportDone(created.id, existingActionId, true);

    const lastSeq = mgr.reportSource(created.id).events.at(-1)?.seq;
    expect(lastSeq).toBeDefined();
    expect(lastSeq!).toBeGreaterThan(0);

    // Tambah 5 catatan berbeda.
    for (let i = 1; i <= REPORT_NOTE_MAX; i += 1) {
      const res = mgr.addReportNote(created.id, {
        text: `Catatan penting nomor ${i}`,
        level: i % 2 === 0 ? "saran" : "perlu-dicek",
      });
      expect(res).toEqual({ ok: true, count: i });
    }

    // Idempoten: teks identik tidak menambah (bahkan saat sudah 5).
    expect(
      mgr.addReportNote(created.id, {
        text: "Catatan penting nomor 3",
        level: "perlu-dicek",
      }),
    ).toEqual({ ok: true, count: REPORT_NOTE_MAX });

    // Catatan ke-6 ditolak.
    expect(
      mgr.addReportNote(created.id, {
        text: "Catatan keenam melampaui batas",
        level: "saran",
      }),
    ).toEqual({
      ok: false,
      error: "Batas 5 catatan laporan per sesi sudah tercapai.",
    });

    const notesBefore = mgr.reportNotes(created.id);
    expect(notesBefore).toHaveLength(REPORT_NOTE_MAX);
    expect(notesBefore[0]).toEqual({
      text: "Catatan penting nomor 1",
      level: "perlu-dicek",
      seq: lastSeq,
    });
    expect(notesBefore[1]).toEqual({
      text: "Catatan penting nomor 2",
      level: "saran",
      seq: lastSeq,
    });

    // done lama tidak hilang saat menambah catatan.
    expect(mgr.reportDone(created.id)).toEqual([existingActionId]);

    // Mengubah done lagi tidak menghilangkan catatan.
    const secondActionId = "fedcba9876543210";
    mgr.setReportDone(created.id, secondActionId, true);
    expect(mgr.reportNotes(created.id)).toHaveLength(REPORT_NOTE_MAX);

    // viewInfo (hasil manager.get) tidak memuat report.
    const view = mgr.get(created.id);
    expect(view).toBeDefined();
    expect("report" in (view as unknown as Record<string, unknown>)).toBe(false);

    // Tutup store dan buat ulang manajer untuk memastikan persistensi.
    first.store.close();
    const second = openManager(dbPath);
    store = second.store;
    const restored = second.manager;

    expect(restored.reportNotes(created.id)).toEqual(notesBefore);
    expect(restored.reportDone(created.id)).toEqual([existingActionId, secondActionId]);
    expect(restored.reportSource(created.id).notes).toEqual(notesBefore);
    expect("report" in (restored.get(created.id) as unknown as Record<string, unknown>)).toBe(false);
  });

  test("state centang lama tanpa notes tetap terbaca dan butir rusak dibuang", async () => {
    const dbPath = join(dir, "legacy.db");
    const s = new SqliteSessionStore(dbPath);
    store = s;

    const baseInfo = {
      id: "sesi-lama",
      title: "Lama",
      prompt: "Halo",
      cwd: dir,
      profileId: "lokal",
      permissionMode: "default" as const,
      status: "selesai" as const,
      createdAt: "2026-04-01T00:00:00.000Z",
      updatedAt: "2026-04-01T00:01:00.000Z",
      eventCount: 0,
      pendingPermissions: 0,
      queued: 0,
    };

    // Simpan sesi lama tanpa field notes.
    s.saveSession(
      {
        ...baseInfo,
        report: { done: ["0123456789abcdef"], updatedAt: "2026-04-01T00:01:00.000Z" },
      },
      undefined,
    );

    // Simpan sesi dengan campuran catatan valid & rusak.
    s.saveSession(
      {
        ...baseInfo,
        id: "sesi-campur",
        report: {
          done: [],
          updatedAt: "2026-04-01T00:01:00.000Z",
          notes: [
            { text: "  Sah satu  ", level: "perlu-dicek", seq: 4 },
            { text: "   ", level: "saran" },
            { text: "Level salah", level: "penghalang" as "saran" },
            { text: "Seq negatif", level: "saran", seq: -1 },
            { text: "Sah dua", level: "saran" },
          ],
        },
      },
      undefined,
    );
    s.close();

    const reopened = openManager(dbPath);
    store = reopened.store;
    const mgr = reopened.manager;

    expect(mgr.reportDone("sesi-lama")).toEqual(["0123456789abcdef"]);
    expect(mgr.reportNotes("sesi-lama")).toEqual([]);

    expect(mgr.reportNotes("sesi-campur")).toEqual([
      { text: "Sah satu", level: "perlu-dicek", seq: 4 },
      { text: "Sah dua", level: "saran" },
    ]);

    // Sesi tanpa event menyimpan catatan tanpa seq.
    const res = mgr.addReportNote("sesi-lama", { text: "Catatan tanpa event", level: "saran" });
    expect(res).toEqual({ ok: true, count: 1 });
    expect(mgr.reportNotes("sesi-lama")).toEqual([{ text: "Catatan tanpa event", level: "saran" }]);
  });
});
