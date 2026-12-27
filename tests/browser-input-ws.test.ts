import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../src/server";
import { BrowserError } from "../src/server/browser/browser-error";
import {
  BrowserInputConnection,
  DISABLED,
  MAX_BODY_BYTES,
} from "../src/server/browser/browser-input-ws";
import type { BrowserManager } from "../src/server/browser/browser-manager";
import { FileFeatureStore } from "../src/server/features/feature-store";
import { BROWSER_UPGRADE_HEADER, maybeUpgradeBrowser } from "../src/server/routes/browser";
import { removeTemp } from "./helpers/temp";

const tunggu = () => new Promise<void>((resolve) => setImmediate(resolve));

/** Manajer palsu: input dan kursor diselesaikan manual bila diminta. */
class ManajerPalsu {
  readonly batch: unknown[] = [];
  readonly titik: Array<[number, number]> = [];
  readonly dilepas: unknown[] = [];
  tahan = false;
  readonly selesai: Array<() => void> = [];
  galat: unknown;
  kursor = "pointer";

  dispatchInput(events: unknown): Promise<unknown> {
    this.batch.push(events);
    if (this.galat !== undefined) return Promise.reject(this.galat);
    if (!this.tahan) return Promise.resolve({});
    return new Promise<void>((resolve) => this.selesai.push(resolve));
  }

  async cursorAt(x: number, y: number): Promise<string> {
    this.titik.push([x, y]);
    return this.kursor;
  }

  async releaseMouse(buttons: unknown, x: number, y: number): Promise<void> {
    this.dilepas.push([buttons, x, y]);
  }
}

function sambung(manajer: ManajerPalsu | undefined = new ManajerPalsu()) {
  const terkirim: Array<Record<string, unknown>> = [];
  let waktu = 1_000;
  const timer: Array<{ jalan: () => void; pada: number; batal: boolean }> = [];
  const connection = new BrowserInputConnection(
    { send: (data) => terkirim.push(JSON.parse(data)) },
    () => manajer as unknown as BrowserManager | undefined,
    {
      now: () => waktu,
      schedule: (jalan, jeda) => {
        const item = { jalan, pada: waktu + jeda, batal: false };
        timer.push(item);
        return () => {
          item.batal = true;
        };
      },
    },
  );
  return {
    connection,
    terkirim,
    timer,
    manajer: manajer as ManajerPalsu,
    kirim: async (id: unknown, events: unknown) => {
      connection.message(JSON.stringify({ id, events }));
      await tunggu();
    },
    maju: async (ms: number) => {
      waktu += ms;
      for (const item of timer.splice(0)) {
        if (item.batal) continue;
        if (item.pada <= waktu) item.jalan();
        else timer.push(item);
      }
      await tunggu();
    },
  };
}

const gerak = (x: number) => ({ kind: "mouse", type: "move", x, y: 5 });
const tombol = (type: "down" | "up", x: number, button = "left") => ({
  kind: "mouse",
  type,
  x,
  y: 5,
  button,
});

describe("soket input browser", () => {
  test("membalas setelah batch diterapkan", async () => {
    const s = sambung();
    s.manajer.tahan = true;
    await s.kirim(7, [{ kind: "text", text: "a" }]);
    expect(s.terkirim).toEqual([]);
    s.manajer.selesai[0]?.();
    await tunggu();
    expect(s.terkirim).toEqual([{ id: 7, ok: true }]);
    // Tanpa event mouse tak ada pemeriksaan kursor.
    expect(s.manajer.titik).toEqual([]);
  });

  test("bentuk rusak ditolak bila id terbaca, selain itu diabaikan", async () => {
    const s = sambung();
    s.connection.message("{rusak");
    s.connection.message("null");
    s.connection.message(new Uint8Array([1]));
    await s.kirim("1", []);
    await s.kirim(0, []);
    await s.kirim(1.5, []);
    expect(s.terkirim).toEqual([]);
    await s.kirim(1, "bukan larik");
    s.connection.message(JSON.stringify({ id: 2, events: [], lain: 1 }));
    await s.kirim(3, [{ kind: "text", text: "x".repeat(MAX_BODY_BYTES) }]);
    expect(s.terkirim.map((m) => [m.id, m.ok])).toEqual([[1, false], [2, false], [3, false]]);
    expect(s.manajer.batch).toEqual([]);
  });

  test("lebih dari 32 batch belum selesai ditolak, lalu pulih", async () => {
    const s = sambung();
    s.manajer.tahan = true;
    for (let id = 1; id <= 33; id += 1) await s.kirim(id, []);
    expect(s.manajer.batch).toHaveLength(32);
    expect(s.terkirim).toEqual([{ id: 33, ok: false, error: expect.any(String) }]);
    s.manajer.selesai[0]?.();
    await tunggu();
    await s.kirim(34, []);
    expect(s.manajer.batch).toHaveLength(33);
  });

  test("fitur mati dibalas pesan yang sama dengan rute", async () => {
    let manajer: ManajerPalsu | undefined;
    const terkirim: unknown[] = [];
    const connection = new BrowserInputConnection(
      { send: (data) => terkirim.push(JSON.parse(data)) },
      () => manajer as unknown as BrowserManager | undefined,
    );
    connection.message(JSON.stringify({ id: 1, events: [] }));
    expect(terkirim).toEqual([{ id: 1, ok: false, error: DISABLED }]);
    manajer = new ManajerPalsu();
    connection.message(JSON.stringify({ id: 2, events: [] }));
    await tunggu();
    expect(terkirim[1]).toEqual({ id: 2, ok: true });
    connection.dispose();
  });

  test("galat tak membawa isi input maupun jawaban CDP", async () => {
    const s = sambung();
    s.manajer.galat = new BrowserError("Batas laju input terlampaui.", "batas");
    await s.kirim(1, [gerak(1)]);
    s.manajer.galat = new BrowserError("Browser menolak perintah: rahasia", "gagal");
    await s.kirim(2, [gerak(1)]);
    s.manajer.galat = new Error("rahasia");
    await s.kirim(3, [gerak(1)]);
    expect(s.terkirim[0]).toEqual({ id: 1, ok: false, error: "Batas laju input terlampaui." });
    expect(JSON.stringify(s.terkirim)).not.toContain("rahasia");
    expect(s.manajer.titik).toEqual([]);
  });

  test("kursor dibatasi 80 ms, posisi terakhir menyusul, dan hanya dikirim bila berubah", async () => {
    const s = sambung();
    await s.kirim(1, [gerak(1)]);
    await s.kirim(2, [gerak(2)]);
    await s.kirim(3, [gerak(3)]);
    expect(s.manajer.titik).toEqual([[1, 5]]);
    expect(s.timer).toHaveLength(1);
    await s.maju(79);
    expect(s.manajer.titik).toHaveLength(1);
    await s.maju(1);
    expect(s.manajer.titik).toEqual([[1, 5], [3, 5]]);
    expect(s.terkirim.filter((m) => "cursor" in m)).toEqual([{ cursor: "pointer" }]);
    s.manajer.kursor = "text";
    await s.maju(80);
    await s.kirim(4, [gerak(4)]);
    expect(s.terkirim.at(-1)).toEqual({ cursor: "text" });
  });

  test("tombol yang masih ditekan dilepas di titik terakhir saat soket ditutup", async () => {
    const s = sambung();
    await s.kirim(1, [tombol("down", 1), tombol("down", 1, "right"), tombol("up", 1, "right")]);
    await s.kirim(2, [gerak(9)]);
    expect(s.timer).toHaveLength(1);
    s.connection.dispose();
    s.connection.dispose();
    expect(s.manajer.dilepas).toEqual([[["left"], 9, 5]]);
    // Tak ada timer tertinggal, dan soket tertutup tak mengirim apa pun.
    expect(s.timer.every((item) => item.batal)).toBe(true);
    const sebelum = s.terkirim.length;
    await s.kirim(3, [gerak(1)]);
    expect(s.terkirim).toHaveLength(sebelum);
  });

  test("tanpa tombol tertekan tak ada yang dilepas", async () => {
    const s = sambung();
    await s.kirim(1, [tombol("down", 1), tombol("up", 2)]);
    s.connection.dispose();
    expect(s.manajer.dilepas).toEqual([]);
  });
});

describe("rute upgrade input browser", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "jejak-browser-ws-"));
  });
  afterEach(async () => {
    await removeTemp(dir);
  });

  function minta(headers: Record<string, string>, extra: Record<string, unknown> = {}) {
    const app = createApp({
      env: { MOCK: "true", JEJAK_HOME: join(dir, "home"), JEJAK_WORKTREES: "0" },
      features: new FileFeatureStore(":memory:"),
      ...extra,
    });
    return app.handle(
      new Request("http://127.0.0.1:3000/api/browser/input/ws", {
        headers: { host: "127.0.0.1:3000", ...headers },
      }),
    );
  }

  const UPGRADE = { upgrade: "websocket" };
  const aktif = { browser: new ManajerPalsu() as unknown as BrowserManager };

  test("503 mati, 403 origin asing, 426 tanpa upgrade, lalu penanda", async () => {
    expect((await minta(UPGRADE)).status).toBe(503);
    expect((await minta({ ...UPGRADE, origin: "http://evil.example" }, aktif)).status).toBe(403);
    expect((await minta({}, aktif)).status).toBe(426);
    const ok = await minta({ ...UPGRADE, origin: "http://127.0.0.1:3000" }, aktif);
    expect(ok.status).toBe(204);
    expect(ok.headers.get(BROWSER_UPGRADE_HEADER)).toBe("1");
    let data: unknown;
    const upgraded = maybeUpgradeBrowser(new Request("http://x/"), ok, {
      upgrade: (_request, options) => {
        data = (options as { data: unknown }).data;
        return true;
      },
    });
    expect(upgraded).toBeUndefined();
    expect(data).toEqual({ kind: "browser" });
  });

  test("butuh login bila autentikasi aktif", async () => {
    const res = await minta(UPGRADE, {
      ...aktif,
      auth: { password: "sandi-uji-123", port: 3000 },
    });
    expect(res.status).toBe(401);
  });
});
