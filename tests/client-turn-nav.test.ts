import { describe, expect, test } from "bun:test";
import {
  activeTurn,
  formatTurnTime,
  plainPreview,
  turnEntries,
} from "../src/client/lib/turn-nav";
import { reduceTimeline, startTimeline, type TimelineItem } from "../src/client/lib/timeline";

describe("turnEntries", () => {
  test("satu entri per pesan pengguna dengan awal jawaban agent", () => {
    const items: TimelineItem[] = [
      { kind: "user", text: "coba dong testing" },
      { kind: "thinking", text: "pikir", depth: 0 },
      { kind: "text", text: "jawaban anak", depth: 1 },
      { kind: "text", text: "## Hasil\n\nVideo **27** sudah [dirender](x.md).", depth: 0 },
      { kind: "text", text: "jawaban kedua", depth: 0 },
      { kind: "user", text: "lanjut", seq: 9, at: 1_000 },
    ];
    expect(turnEntries(items, 500)).toEqual([
      { turn: 0, prompt: "coba dong testing", reply: "Hasil Video 27 sudah dirender.", at: 500 },
      { turn: 1, prompt: "lanjut", reply: "", at: 1_000 },
    ]);
  });

  test("pesan otomatis Goal dilewati dan urutan tetap rapat", () => {
    const items: TimelineItem[] = [
      { kind: "user", text: "a" },
      { kind: "user", text: "lanjutkan tujuan", auto: "goal" },
      { kind: "text", text: "isi", depth: 0 },
      { kind: "user", text: "b" },
    ];
    const entries = turnEntries(items);
    expect(entries.map((entry) => [entry.turn, entry.prompt, entry.reply])).toEqual([
      [0, "a", "isi"],
      [1, "b", ""],
    ]);
    expect(entries[0]?.at).toBeUndefined();
    expect(turnEntries(items, Number.NaN)[0]?.at).toBeUndefined();
  });

  test("pesan panjang dipotong dan pesan hanya lampiran diberi label", () => {
    const panjang = "x".repeat(400);
    const lampiran = "\n\nLampiran:\n- /h/attachments/0123456789ab/foto.png";
    const entries = turnEntries([
      { kind: "user", text: panjang },
      { kind: "user", text: lampiran },
    ]);
    expect(entries[0]?.prompt.length).toBe(160);
    expect(entries[0]?.prompt.endsWith("…")).toBe(true);
    expect(entries[1]?.prompt).toBe("(1 lampiran)");
  });

  test("cap waktu event user_message dibawa ke item timeline", () => {
    const awal = startTimeline("halo");
    const sesudah = reduceTimeline(awal, { type: "user_message", text: "lagi", at: 42 }, { seq: 3 });
    expect(sesudah[1]).toEqual({ kind: "user", text: "lagi", seq: 3, at: 42 });
  });
});

describe("plainPreview", () => {
  test("membuang blok kode, judul, daftar, dan penekanan", () => {
    expect(plainPreview("# Judul\n- satu\n```ts\nkode\n```\n`a` dan *b*")).toBe("Judul satu a dan b");
  });
});

describe("activeTurn", () => {
  test("pesan terakhir yang sudah melewati garis baca", () => {
    expect(activeTurn([100, 400, 900], 50)).toBe(0);
    expect(activeTurn([100, 400, 900], 450)).toBe(1);
    expect(activeTurn([100, 400, 900], 2000)).toBe(2);
    expect(activeTurn([], 10)).toBe(0);
  });
});

describe("formatTurnTime", () => {
  test("memakai bulan bahasa Indonesia", () => {
    expect(formatTurnTime(Date.UTC(2026, 11, 7, 7, 25))).toContain("Desember 2026");
  });
});
