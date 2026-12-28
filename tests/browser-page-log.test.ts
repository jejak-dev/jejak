import { describe, expect, test } from "bun:test";
import {
  bermasalah,
  MAX_CONSOLE_ENTRIES,
  MAX_NETWORK_ENTRIES,
  PageLog,
} from "../src/server/browser/page-log";

const str = (value: string) => ({ type: "string", value });

function konsol(log: PageLog, args: unknown[], type = "log"): void {
  log.consoleApi({ type, args });
}

function minta(log: PageLog, requestId: string, extra: Record<string, unknown> = {}): void {
  log.requestWillBeSent({
    requestId,
    type: "Fetch",
    timestamp: 10,
    request: { url: `https://contoh.test/${requestId}`, method: "GET" },
    ...extra,
  });
}

function jawab(log: PageLog, requestId: string, status: number, mimeType = "text/plain"): void {
  log.responseReceived({ requestId, response: { status, mimeType } });
}

const teks = (log: PageLog, previous = false) =>
  log.consoleEntries(previous).map((entry) => entry.text);
const url = (log: PageLog, previous = false) =>
  log.networkEntries(previous).map((entry) => entry.url.replace("https://contoh.test/", ""));

describe("console", () => {
  test("format %s, %d, %c, %% dan sisa argumen", () => {
    const log = new PageLog();
    konsol(log, [str("%cHalo %s ke-%d 100%% %o"), str("color: red"), str("Budi"), { type: "number", value: 2 }]);
    konsol(log, [str("a"), str("b %s")]);
    expect(teks(log)).toEqual(["Halo Budi ke-2 100% %o", "a b %s"]);
  });

  test("primitif, preview objek dan array, Error", () => {
    const log = new PageLog();
    konsol(log, [
      { type: "undefined" },
      { type: "object", subtype: "null", value: null },
      { type: "number", unserializableValue: "NaN" },
      { type: "boolean", value: false },
    ]);
    konsol(log, [
      {
        type: "object",
        description: "Object",
        preview: {
          properties: [
            { name: "a", type: "number", value: "1" },
            { name: "b", type: "string", value: "x" },
          ],
        },
      },
      {
        type: "object",
        subtype: "array",
        preview: {
          overflow: true,
          properties: [
            { name: "0", type: "number", value: "1" },
            { name: "1", type: "number", value: "2" },
          ],
        },
      },
      {
        type: "object",
        subtype: "error",
        description: "Error: rusak\n    at x",
        preview: { properties: [] },
      },
    ]);
    expect(teks(log)).toEqual([
      "undefined null NaN false",
      '{a: 1, b: "x"} [1, 2, …] Error: rusak\n    at x',
    ]);
  });

  test("tipe jadi level, sebagian diabaikan, lokasi mulai dari 1", () => {
    const log = new PageLog();
    for (const type of ["assert", "warning", "debug", "clear", "endGroup", "profile", "profileEnd"]) {
      konsol(log, [str(type)], type);
    }
    log.consoleApi({
      type: "error",
      args: [str("di sini")],
      stackTrace: { callFrames: [{ url: "https://a.test/x.js", lineNumber: 0 }] },
    });
    expect(log.consoleEntries().map((e) => e.level)).toEqual(["error", "warning", "info", "error"]);
    expect(log.consoleEntries()[3]?.location).toBe("https://a.test/x.js:1");
  });

  test("exception dan Log.entryAdded", () => {
    const log = new PageLog();
    log.exception({
      exceptionDetails: {
        text: "Uncaught",
        url: "https://a.test/y.js",
        lineNumber: 4,
        exception: { type: "object", description: "TypeError: x" },
      },
    });
    log.exception({ exceptionDetails: { text: "Uncaught", exception: { type: "string", value: "duh" } } });
    log.logEntry({ entry: { level: "verbose", text: "catatan", url: "https://a.test/", lineNumber: 2 } });
    expect(teks(log)).toEqual(["TypeError: x", "Uncaught duh", "catatan"]);
    expect(log.consoleEntries()[0]?.location).toBe("https://a.test/y.js:5");
    expect(log.consoleEntries()[2]?.level).toBe("info");
    expect(log.ringkas()).toEqual({ galat: 2, gagal: 0 });
  });

  test("pesan sama berurutan digabung; teks dan jumlah dibatasi", () => {
    const log = new PageLog();
    konsol(log, [str("x")]);
    konsol(log, [str("x")]);
    konsol(log, [str("x")], "error");
    expect(log.consoleEntries().map((e) => e.count)).toEqual([2, 1]);

    konsol(log, [str("p".repeat(5000))]);
    expect(log.consoleEntries().at(-1)?.text.length).toBe(1000);
    for (let i = 0; i < MAX_CONSOLE_ENTRIES + 10; i += 1) konsol(log, [str(`n${i}`)]);
    expect(log.consoleEntries()).toHaveLength(MAX_CONSOLE_ENTRIES);
    expect(teks(log)[0]).toBe("n10");
  });
});

describe("jaringan", () => {
  test("batas jumlah dan URL; data: dan blob: diabaikan", () => {
    const log = new PageLog();
    minta(log, "d", { request: { url: "data:text/plain,x", method: "GET" } });
    minta(log, "b", { request: { url: "blob:https://a.test/1", method: "GET" } });
    expect(log.networkEntries()).toHaveLength(0);
    minta(log, "p", { request: { url: `https://a.test/${"q".repeat(900)}`, method: "GET" } });
    expect(log.networkEntries()[0]?.url.length).toBe(500);
    for (let i = 0; i < MAX_NETWORK_ENTRIES + 5; i += 1) minta(log, `r${i}`);
    expect(log.networkEntries()).toHaveLength(MAX_NETWORK_ENTRIES);
  });

  test("redirect menutup entri lama dan membuat entri baru", () => {
    const log = new PageLog();
    minta(log, "1");
    minta(log, "1", {
      timestamp: 10.5,
      redirectResponse: { status: 302 },
      request: { url: "https://contoh.test/baru", method: "GET" },
    });
    jawab(log, "1", 200);
    log.loadingFinished({ requestId: "1", timestamp: 11 });
    const [lama, baru] = log.networkEntries();
    expect(lama).toMatchObject({ status: 302, state: "selesai", durationMs: 500, redirected: true });
    expect(baru).toMatchObject({ status: 200, state: "selesai", durationMs: 500 });
  });

  test("gagal dibedakan dari dibatalkan", () => {
    const log = new PageLog();
    minta(log, "1");
    minta(log, "2");
    log.loadingFailed({ requestId: "1", timestamp: 11, errorText: "net::ERR_X", blockedReason: "csp" });
    log.loadingFailed({ requestId: "2", timestamp: 11, errorText: "net::ERR_ABORTED", canceled: true });
    const [a, b] = log.networkEntries();
    expect(a).toMatchObject({ state: "gagal", error: "net::ERR_X (csp)" });
    expect(b?.state).toBe("dibatalkan");
    expect([a, b].map((e) => e !== undefined && bermasalah(e))).toEqual([true, false]);
    expect(log.ringkas().gagal).toBe(1);
  });

  test("penghitung kumulatif: gagal sesudah penanda dan 404 sekali", () => {
    const log = new PageLog();
    minta(log, "1");
    konsol(log, [str("x")], "error");
    const penanda = log.ringkas();
    jawab(log, "1", 404);
    log.loadingFinished({ requestId: "1", timestamp: 11 });
    log.loadingFailed({ requestId: "1", timestamp: 12, errorText: "net::ERR_X" });
    log.logEntry({ entry: { source: "network", level: "error", text: "Failed to load: 404" } });
    // Pesan yang digabung tetap terhitung.
    konsol(log, [str("y")], "error");
    konsol(log, [str("y")], "error");
    expect(log.ringkas(penanda)).toEqual({ galat: 2, gagal: 1 });
    expect(teks(log)).toContain("Failed to load: 404");
  });

  test("berjalan() mengabaikan koneksi panjang dan halaman lama", () => {
    const log = new PageLog();
    minta(log, "lama");
    log.tandaiHalaman("L1");
    minta(log, "a");
    minta(log, "es", { type: "EventSource" });
    minta(log, "ws", { type: "WebSocket" });
    minta(log, "ping", { type: "Ping" });
    minta(log, "sse");
    jawab(log, "sse", 200, "text/event-stream");
    expect(log.berjalan()).toBe(1);
  });

  test("params rusak tidak melempar", () => {
    const log = new PageLog();
    const rusak = [
      undefined,
      null,
      7,
      "x",
      [],
      {},
      { type: "log" },
      { type: "log", args: [null, 3] },
      { entry: 1 },
      { exceptionDetails: {} },
      { requestId: 1, request: null },
      { requestId: "z", response: 5 },
    ];
    for (const params of rusak) {
      expect(() => {
        log.consoleApi(params);
        log.exception(params);
        log.logEntry(params);
        log.requestWillBeSent(params);
        log.responseReceived(params);
        log.loadingFinished(params);
        log.loadingFailed(params);
        log.tandaiHalaman(params);
      }).not.toThrow();
    }
  });
});

describe("batas halaman", () => {
  test("loaderId ditemukan: permintaan dokumen ikut halaman baru", () => {
    const log = new PageLog();
    konsol(log, [str("satu")]);
    minta(log, "a");
    minta(log, "L2", { loaderId: "L2" });
    minta(log, "css");
    log.tandaiHalaman("L2");
    konsol(log, [str("satu")]);
    expect(url(log)).toEqual(["L2", "css"]);
    expect(url(log, true)).toEqual(["a"]);
    expect(teks(log)).toEqual(["satu"]);
    expect(teks(log, true)).toEqual(["satu"]);
  });

  test("loaderId tak ditemukan; halaman lebih lama dibuang", () => {
    const log = new PageLog();
    konsol(log, [str("satu")]);
    minta(log, "a");
    log.tandaiHalaman("L2");
    expect(url(log)).toEqual([]);
    expect(url(log, true)).toEqual(["a"]);
    konsol(log, [str("dua")]);
    log.tandaiHalaman();
    expect(teks(log, true)).toEqual(["dua"]);
    expect(url(log, true)).toEqual([]);
    // Peristiwa susulan untuk entri yang sudah dibuang diabaikan.
    jawab(log, "a", 500);
    expect(log.ringkas().gagal).toBe(0);
  });
});
