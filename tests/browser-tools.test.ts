import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SqliteAuditStore } from "../src/server/audit/audit-store";
import {
  BrowserError,
  BrowserManager,
  type BrowserProcess,
  type BrowserState,
  type LogMark,
  type PageSnapshot,
} from "../src/server/browser/browser-manager";
import {
  BROWSER_AGENT_LABELS,
  BROWSER_DISABLED_MESSAGE,
  BROWSER_READ_TOOL_NAMES,
  BROWSER_RESULT_MAX_CHARS,
  BROWSER_TOOL_NAMES,
  BrowserTools,
  WEB_CONTENT_FOOTER,
  WEB_CONTENT_HEADER,
} from "../src/server/browser/browser-tools";
import { KoneksiPalsu } from "./browser-fake-cdp";
import { removeTemp } from "./helpers/temp";

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "jejak-browser-tools-"));
});

afterEach(async () => {
  await removeTemp(dir);
});

/** Proses Chrome palsu: tak pernah keluar sendiri. */
function prosesPalsu(): BrowserProcess {
  return {
    pid: 4242,
    exited: new Promise<number>(() => undefined),
    kill: (): void => undefined,
  };
}

/** Manajer browser sungguhan dengan koneksi CDP palsu. */
function buatManager(koneksi: KoneksiPalsu): BrowserManager {
  return new BrowserManager({
    env: { JEJAK_HOME: dir, JEJAK_CHROME_PATH: "/fake/chrome" },
    platform: "linux",
    exists: (path) => path === "/fake/chrome",
    spawn: () => prosesPalsu(),
    connect: async () => koneksi,
    readDevToolsPort: () => ({ port: 9222, path: "/devtools/browser/abc" }),
  });
}

/** State browser kosong untuk manajer palsu. */
function stateKosong(): BrowserState {
  return {
    status: "menyala",
    tabs: [],
    url: "",
    title: "",
    canGoBack: false,
    canGoForward: false,
    loading: false,
    viewport: { width: 1280, height: 800 },
  };
}

/** Manajer palsu: galat dan snapshot dikendalikan manual. */
class ManajerPalsu {
  galat: unknown = undefined;
  snapshotPalsu: PageSnapshot = { url: "", title: "", text: "", elements: [] };
  tabPalsu = [{ id: "T1", title: "Judul", url: "https://contoh.test/", active: true, loading: false }];
  /** Label aktivitas agent yang dicatat (urutan pemanggilan). */
  readonly catatanAgent: string[] = [];

  logMark(): LogMark {
    return { tabId: "T1", tabIds: new Set(["T1"]), totals: { galat: 0, gagal: 0 } };
  }

  logSince(): { galat: number; gagal: number } {
    return { galat: 0, gagal: 0 };
  }

  noteAgent(action: string): void {
    this.catatanAgent.push(action);
  }

  async tabs(): Promise<typeof this.tabPalsu> {
    return this.tabPalsu;
  }

  async snapshot(): Promise<PageSnapshot> {
    return this.snapshotPalsu;
  }

  async screenshotForAgent(): Promise<{
    data: string;
    mimeType: "image/jpeg";
    width: number;
    height: number;
    url: string;
    title: string;
  }> {
    if (this.galat !== undefined) throw this.galat;
    return {
      data: "YmFzZTY0",
      mimeType: "image/jpeg",
      width: 1280,
      height: 800,
      url: "https://contoh.test/",
      title: "Judul",
    };
  }

  async navigate(): Promise<BrowserState> {
    if (this.galat !== undefined) throw this.galat;
    return stateKosong();
  }

  async newTab(): Promise<BrowserState> {
    if (this.galat !== undefined) throw this.galat;
    return stateKosong();
  }

  async activateTab(): Promise<BrowserState> {
    if (this.galat !== undefined) throw this.galat;
    return stateKosong();
  }

  async closeTab(): Promise<BrowserState> {
    if (this.galat !== undefined) throw this.galat;
    return stateKosong();
  }

  async back(): Promise<BrowserState> {
    if (this.galat !== undefined) throw this.galat;
    return stateKosong();
  }

  async clickRef(): Promise<BrowserState> {
    if (this.galat !== undefined) throw this.galat;
    return stateKosong();
  }

  async typeRef(): Promise<BrowserState> {
    if (this.galat !== undefined) throw this.galat;
    return stateKosong();
  }

  async pressKey(): Promise<BrowserState> {
    if (this.galat !== undefined) throw this.galat;
    return stateKosong();
  }

  async scroll(): Promise<BrowserState> {
    if (this.galat !== undefined) throw this.galat;
    return stateKosong();
  }

  state(): BrowserState {
    return stateKosong();
  }
}

function sebagaiManager(palsu: ManajerPalsu): BrowserManager {
  return palsu as unknown as BrowserManager;
}

describe("definisi tool browser", () => {
  test("nama tool persis dan skema ketat", () => {
    const tools = new BrowserTools({ resolve: () => undefined });
    expect(tools.definitions.map((tool) => tool.name)).toEqual([
      "browser_tabs",
      "browser_snapshot",
      "browser_screenshot",
      "browser_navigate",
      "browser_new_tab",
      "browser_switch_tab",
      "browser_close_tab",
      "browser_back",
      "browser_click",
      "browser_type",
      "browser_press",
      "browser_scroll",
      "browser_console",
      "browser_network",
      "browser_wait",
      "browser_hover",
      "browser_upload",
    ]);
    for (const definisi of tools.definitions) {
      expect(definisi.description.length).toBeGreaterThan(10);
      expect(definisi.inputSchema).toMatchObject({ type: "object", additionalProperties: false });
    }
    const cari = (nama: string) =>
      tools.definitions.find((tool) => tool.name === nama)?.inputSchema as Record<string, unknown>;
    expect(cari("browser_navigate").required).toEqual(["url"]);
    expect(cari("browser_click").required).toEqual(["ref"]);
    expect(cari("browser_type").required).toEqual(["ref", "text"]);
    expect(cari("browser_press").required).toEqual(["key"]);
    expect(cari("browser_scroll").required).toEqual(["direction"]);
    expect(cari("browser_switch_tab").required).toEqual(["id"]);
    expect(cari("browser_close_tab").required).toEqual(["id"]);
    expect(cari("browser_new_tab").required).toBeUndefined();
    expect(cari("browser_back").required).toBeUndefined();
    const arah = (cari("browser_scroll").properties as Record<string, Record<string, unknown>>)
      .direction;
    expect(arah?.enum).toEqual(["up", "down"]);
  });

  test("screenshot adalah tool baca-saja", () => {
    expect(BROWSER_READ_TOOL_NAMES).toContain("browser_screenshot");
    expect(BROWSER_TOOL_NAMES).toContain("browser_screenshot");
    expect(BROWSER_AGENT_LABELS.browser_screenshot).toBe("mengambil screenshot");
  });
});

describe("BrowserTools", () => {
  test("fitur browser mati menolak semua panggilan", async () => {
    const tools = new BrowserTools({ resolve: () => undefined });
    expect(tools.aktif()).toBe(false);
    for (const nama of ["browser_tabs", "browser_snapshot", "browser_screenshot", "browser_click"]) {
      const hasil = await tools.call(nama, {});
      expect(hasil.isError).toBe(true);
      expect(hasil.text).toBe(BROWSER_DISABLED_MESSAGE);
    }
  });

  test("isi halaman dibungkus penanda data tidak tepercaya", async () => {
    const koneksi = new KoneksiPalsu();
    koneksi.snapshot = {
      url: "https://contoh.test/halaman",
      title: "Judul Halaman",
      text: "Isi teks halaman lokal",
      elements: [{ ref: 1, tag: "button", name: "Kirim", x: 10, y: 20 }],
    };
    const manager = buatManager(koneksi);
    const tools = new BrowserTools({ resolve: () => manager });

    const hasil = await tools.call("browser_snapshot", {});
    expect(hasil.isError).toBe(false);
    expect(hasil.text.startsWith(WEB_CONTENT_HEADER)).toBe(true);
    expect(hasil.text.endsWith(WEB_CONTENT_FOOTER)).toBe(true);
    expect(hasil.text).toContain("Isi teks halaman lokal");
    expect(hasil.text).toContain("[1] button");
    expect(hasil.text).toContain("https://contoh.test/halaman");

    const tab = await tools.call("browser_tabs", {});
    expect(tab.text.startsWith(WEB_CONTENT_HEADER)).toBe(true);
    expect(tab.text.endsWith(WEB_CONTENT_FOOTER)).toBe(true);
  });

  test("hasil dipotong pada batas karakter", async () => {
    const palsu = new ManajerPalsu();
    palsu.snapshotPalsu = {
      url: "https://contoh.test/",
      title: "Panjang",
      text: "x".repeat(90_000),
      elements: [],
    };
    const tools = new BrowserTools({ resolve: () => sebagaiManager(palsu) });

    const hasil = await tools.call("browser_snapshot", {});
    expect(hasil.isError).toBe(false);
    expect(hasil.text.length).toBeLessThanOrEqual(BROWSER_RESULT_MAX_CHARS);
    expect(hasil.text).toContain("[Isi dipotong.]");
    expect(hasil.text.endsWith(WEB_CONTENT_FOOTER)).toBe(true);
  });

  test("tool aksi mengembalikan ringkasan, bukan snapshot penuh", async () => {
    const koneksi = new KoneksiPalsu();
    koneksi.snapshot = {
      url: "https://contoh.test/",
      title: "Judul",
      text: "Teks halaman yang panjang sekali",
      elements: [{ ref: 1, tag: "button", name: "Kirim", x: 10, y: 20 }],
    };
    koneksi.aksi = { x: 10, y: 20 };
    const manager = buatManager(koneksi);
    const tools = new BrowserTools({ resolve: () => manager });

    await tools.call("browser_snapshot", {});
    const hasil = await tools.call("browser_click", { ref: 1 });
    expect(hasil.isError).toBe(false);
    expect(hasil.text).toContain("Klik dilakukan.");
    expect(hasil.text).toContain("URL:");
    expect(hasil.text).toContain("Judul:");
    expect(hasil.text).toContain("Elemen:");
    expect(hasil.text).not.toContain("Teks halaman yang panjang sekali");
  });

  test("audit mencatat nama tool dan URL, tak pernah teks atau nilai elemen", async () => {
    const store = new SqliteAuditStore(":memory:");
    try {
      const koneksi = new KoneksiPalsu();
      koneksi.snapshot = {
        url: "https://contoh.test/",
        title: "Judul",
        text: "halo",
        elements: [{ ref: 1, tag: "input", name: "Kotak", value: "nilai-elemen", x: 1, y: 2 }],
      };
      koneksi.aksi = { x: 10, y: 20 };
      const manager = buatManager(koneksi);
      const tools = new BrowserTools({ resolve: () => manager, audit: store });

      await tools.call("browser_snapshot", {});
      await tools.call("browser_type", { ref: 1, text: "halo-dunia-123" });
      await tools.call("browser_navigate", { url: "http://127.0.0.1:8080/halaman" });

      const entri = store.list();
      const semua = JSON.stringify(entri);
      expect(semua).not.toContain("halo-dunia-123");
      expect(semua).not.toContain("nilai-elemen");
      expect(entri.some((item) => item.meta.tool === "browser_type")).toBe(true);
      const nav = entri.find((item) => item.meta.tool === "browser_navigate");
      expect(String(nav?.meta.url ?? "")).toContain("127.0.0.1:8080");
    } finally {
      store.close();
    }
  });

  test("argumen divalidasi: ref, tombol, URL, dan field tak dikenal", async () => {
    const koneksi = new KoneksiPalsu();
    const manager = buatManager(koneksi);
    const tools = new BrowserTools({ resolve: () => manager });

    const ref = await tools.call("browser_click", { ref: 1.5 });
    expect(ref.isError).toBe(true);
    expect(ref.text).toContain("bilangan bulat");

    const refNol = await tools.call("browser_click", { ref: 0 });
    expect(refNol.isError).toBe(true);

    const tombol = await tools.call("browser_press", { key: "Meta+X" });
    expect(tombol.isError).toBe(true);
    expect(tombol.text).toContain("tidak diizinkan");

    const url = await tools.call("browser_navigate", { url: "file:///etc/passwd" });
    expect(url.isError).toBe(true);
    expect(url.text).toContain("tidak diizinkan");

    const takDikenal = await tools.call("browser_click", { ref: 1, warna: "merah" });
    expect(takDikenal.isError).toBe(true);
    expect(takDikenal.text).toContain("tidak dikenal");

    const arah = await tools.call("browser_scroll", { direction: "samping" });
    expect(arah.isError).toBe(true);
  });

  test("BrowserError diterjemahkan, galat tak dikenal jadi pesan umum", async () => {
    const palsu = new ManajerPalsu();
    palsu.galat = new BrowserError("Tab tidak ditemukan.", "tidak-ditemukan");
    const tools = new BrowserTools({ resolve: () => sebagaiManager(palsu) });

    const hasil = await tools.call("browser_click", { ref: 1 });
    expect(hasil.isError).toBe(true);
    expect(hasil.text).toBe("Tab tidak ditemukan.");

    palsu.galat = new Error("rahasia stack internal");
    const umum = await tools.call("browser_click", { ref: 1 });
    expect(umum.isError).toBe(true);
    expect(umum.text).toBe("Aksi browser gagal dijalankan.");
    expect(umum.text).not.toContain("stack");
  });

  test("screenshot mengembalikan blok gambar dan teks ringkas", async () => {
    const koneksi = new KoneksiPalsu();
    const manager = buatManager(koneksi);
    const tools = new BrowserTools({ resolve: () => manager });

    const hasil = await tools.call("browser_screenshot", {});
    expect(hasil.isError).toBe(false);
    expect(hasil.image?.data).toBe("YmVuaWgtMTE=");
    expect(hasil.image?.mimeType).toBe("image/jpeg");
    expect(hasil.text.startsWith(WEB_CONTENT_HEADER)).toBe(true);
    expect(hasil.text.endsWith(WEB_CONTENT_FOOTER)).toBe(true);
    expect(hasil.text).toContain("URL:");
    expect(hasil.text).toContain("Judul:");
    expect(hasil.text).toContain("1280x800");
    expect(hasil.text).toContain("[Screenshot 1280x800, 1 KB]");
    // Teks tak pernah memuat data gambar.
    expect(hasil.text).not.toContain("YmVuaWgtMTE=");
  });

  test("screenshot menolak argumen tak dikenal dan mencatat galat", async () => {
    const palsu = new ManajerPalsu();
    const tools = new BrowserTools({ resolve: () => sebagaiManager(palsu) });

    const argumen = await tools.call("browser_screenshot", { fullPage: true });
    expect(argumen.isError).toBe(true);
    expect(argumen.text).toContain("tidak dikenal");

    palsu.galat = new BrowserError("Screenshot terlalu besar.", "batas");
    const gagal = await tools.call("browser_screenshot", {});
    expect(gagal.isError).toBe(true);
    expect(gagal.text).toBe("Screenshot terlalu besar.");
    expect(gagal.image).toBeUndefined();
  });

  test("navigate memakai manajer sehingga skema berbahaya ditolak", async () => {
    const koneksi = new KoneksiPalsu();
    const manager = buatManager(koneksi);
    const tools = new BrowserTools({ resolve: () => manager });

    const hasil = await tools.call("browser_navigate", { url: "javascript:alert(1)" });
    expect(hasil.isError).toBe(true);
    expect(hasil.text).toContain("tidak diizinkan");
    expect(koneksi.calls("Page.navigate")).toHaveLength(0);
  });
});

describe("aktivitas agent di tool browser", () => {
  test("setiap tool mencatat label tetap sebelum bertindak", async () => {
    const palsu = new ManajerPalsu();
    const tools = new BrowserTools({ resolve: () => sebagaiManager(palsu) });

    await tools.call("browser_tabs", {});
    await tools.call("browser_snapshot", {});
    await tools.call("browser_screenshot", {});
    await tools.call("browser_navigate", { url: "https://rahasia.test/token" });
    await tools.call("browser_new_tab", {});
    await tools.call("browser_switch_tab", { id: "T1" });
    await tools.call("browser_close_tab", { id: "T1" });
    await tools.call("browser_back", {});
    await tools.call("browser_click", { ref: 3 });
    await tools.call("browser_type", { ref: 3, text: "kata-sandi-rahasia" });
    await tools.call("browser_press", { key: "Enter" });
    await tools.call("browser_scroll", { direction: "down" });

    expect(palsu.catatanAgent).toEqual([
      "membaca halaman",
      "membaca halaman",
      "mengambil screenshot",
      "membuka alamat",
      "membuka tab baru",
      "berpindah tab",
      "menutup tab",
      "kembali",
      "mengeklik elemen",
      "mengetik",
      "menekan tombol",
      "menggulir",
    ]);
  });

  test("label tak pernah memuat URL, isi halaman, atau teks yang diketik", async () => {
    const palsu = new ManajerPalsu();
    const tools = new BrowserTools({ resolve: () => sebagaiManager(palsu) });
    await tools.call("browser_navigate", { url: "https://rahasia.test/token" });
    await tools.call("browser_type", { ref: 1, text: "kata-sandi-rahasia" });
    const gabungan = palsu.catatanAgent.join(" ");
    expect(gabungan).not.toContain("rahasia");
    expect(gabungan).not.toContain("http");
    expect(gabungan).not.toContain("kata-sandi");
    for (const label of palsu.catatanAgent) {
      expect(label.length).toBeLessThanOrEqual(60);
    }
  });
});

/** Tab siap pakai dengan sesi "S-T1" pada koneksi palsu. */
async function siapkanLog() {
  const koneksi = new KoneksiPalsu();
  koneksi.addTarget("T1", "https://contoh.test/", "Judul");
  const manager = buatManager(koneksi);
  await manager.ensure();
  const tools = new BrowserTools({ resolve: () => manager });
  const kirim = (event: string, params: unknown, sesi = "S-T1") =>
    koneksi.emit(event, params, sesi);
  const pesan = (type: string, value: string, sesi?: string) =>
    kirim("Runtime.consoleAPICalled", { type, args: [{ type: "string", value }] }, sesi);
  const minta = (requestId: string, url: string, type = "Fetch", sesi?: string) =>
    kirim(
      "Network.requestWillBeSent",
      {
        requestId,
        type,
        timestamp: 1,
        request: {
          url,
          method: "POST",
          headers: { Authorization: "header-rahasia" },
          postData: "kiriman-rahasia",
        },
      },
      sesi,
    );
  const jawab = (requestId: string, status: number, mimeType = "application/json") => {
    kirim("Network.responseReceived", {
      requestId,
      response: { status, mimeType, headers: { "Set-Cookie": "kue-rahasia" } },
    });
    kirim("Network.loadingFinished", { requestId, timestamp: 1.034 });
  };
  return { koneksi, manager, tools, kirim, pesan, minta, jawab };
}

describe("console dan jaringan", () => {
  test("daftar nama, skema, label, dan status baca-saja", () => {
    const tools = new BrowserTools({ resolve: () => undefined });
    for (const nama of ["browser_console", "browser_network"]) {
      expect(BROWSER_TOOL_NAMES).toContain(nama as (typeof BROWSER_TOOL_NAMES)[number]);
      expect(BROWSER_READ_TOOL_NAMES as readonly string[]).toContain(nama);
      const def = tools.definitions.find((tool) => tool.name === nama);
      expect(def?.inputSchema).toMatchObject({ type: "object", additionalProperties: false });
      expect(def?.inputSchema.required).toBeUndefined();
    }
    expect(BROWSER_AGENT_LABELS.browser_console).toBe("membaca console");
    expect(BROWSER_AGENT_LABELS.browser_network).toBe("membaca jaringan");
  });

  test("console: ringkasan, filter level, limit, dan gabungan", async () => {
    const { tools, pesan } = await siapkanLog();
    const kosong = await tools.call("browser_console", {});
    expect(kosong.text).toContain("Tidak ada pesan console.");

    pesan("log", "halo");
    pesan("warning", "awas");
    pesan("error", "rusak");
    pesan("error", "rusak");

    const semua = await tools.call("browser_console", {});
    expect(semua.text.startsWith(WEB_CONTENT_HEADER)).toBe(true);
    expect(semua.text).toContain("URL: https://contoh.test/");
    expect(semua.text).toContain("Galat: 2 | Peringatan: 1 | Lainnya: 1");
    expect(semua.text).toContain("[info] halo\n[warning] awas\n[error] rusak x2");

    const galat = await tools.call("browser_console", { level: "error" });
    expect(galat.text).not.toContain("awas");
    const peringatan = await tools.call("browser_console", { level: "warning" });
    expect(peringatan.text).toContain("awas");
    expect(peringatan.text).toContain("rusak");
    expect(peringatan.text).not.toContain("halo");

    const satu = await tools.call("browser_console", { limit: 1 });
    expect(satu.text).toContain("(2 pesan lebih lama disembunyikan.)");
    expect(satu.text).not.toContain("awas");
  });

  test("keluaran panjang membuang entri tertua, bukan terbaru", async () => {
    const { tools, pesan } = await siapkanLog();
    for (let i = 0; i < 100; i += 1) pesan("log", `${i}:${"x".repeat(990)}`);
    const hasil = await tools.call("browser_console", { limit: 200 });
    expect(hasil.text).toContain("99:x");
    expect(hasil.text).not.toContain("[info] 0:x");
    expect(hasil.text).toContain("disembunyikan");
    expect(hasil.text.length).toBeLessThanOrEqual(BROWSER_RESULT_MAX_CHARS);
  });

  test("network: filter, urlContains, limit, dan detail id", async () => {
    const { koneksi, tools, minta, jawab, kirim } = await siapkanLog();
    minta("1", "https://contoh.test/api/a");
    jawab("1", 200);
    minta("2", "https://contoh.test/gaya.css", "Stylesheet");
    jawab("2", 200, "text/css");
    minta("3", "https://contoh.test/hilang.png", "Image");
    jawab("3", 404, "image/png");
    minta("4", "https://contoh.test/api/putus");
    kirim("Network.loadingFailed", { requestId: "4", timestamp: 2, errorText: "net::ERR_FAILED" });
    minta("5", "https://contoh.test/api/lama");

    const api = await tools.call("browser_network", {});
    expect(api.text).toContain("[#1] POST 200 Fetch 34ms https://contoh.test/api/a");
    expect(api.text).toContain("[#3] POST 404 Image");
    expect(api.text).toContain("GAGAL net::ERR_FAILED");
    expect(api.text).toContain("[#5] POST ... Fetch https://contoh.test/api/lama");
    expect(api.text).toContain("1 aset disembunyikan");
    expect(api.text).not.toContain("gaya.css");

    const gagalSaja = await tools.call("browser_network", { filter: "failed" });
    expect(gagalSaja.text).not.toContain("api/a");
    expect(gagalSaja.text).toContain("hilang.png");
    const semua = await tools.call("browser_network", { filter: "all", urlContains: "gaya" });
    expect(semua.text).toContain("gaya.css");
    expect(semua.text).not.toContain("api/a");
    const satu = await tools.call("browser_network", { limit: 1 });
    expect(satu.text).toContain("3 permintaan lebih lama disembunyikan");

    const detail = await tools.call("browser_network", { id: 1 });
    expect(detail.text).toContain("Permintaan #1");
    expect(detail.text).toContain("Isi respons:");
    expect(koneksi.calls("Network.getResponseBody")[0]?.sessionId).toBe("S-T1");
    const gambar = await tools.call("browser_network", { id: 3 });
    expect(gambar.text).toContain("Isi respons tidak diambil:");
    const tiada = await tools.call("browser_network", { id: 99 });
    expect(tiada.isError).toBe(true);
    for (const hasil of [api, semua, detail]) {
      expect(hasil.text).not.toContain("header-rahasia");
      expect(hasil.text).not.toContain("kiriman-rahasia");
      expect(hasil.text).not.toContain("kue-rahasia");
    }
  });

  test("isi respons: base64 didekode, dipotong, dan rahasia disamarkan", async () => {
    const { koneksi, tools, minta, jawab, pesan } = await siapkanLog();
    const asli = koneksi.send.bind(koneksi);
    let body = JSON.stringify({ password: "sandi-sangat-rahasia", isi: "y".repeat(9000) });
    koneksi.send = async (method, params, sessionId) => {
      if (method !== "Network.getResponseBody") return asli(method, params, sessionId);
      return { body: Buffer.from(body).toString("base64"), base64Encoded: true };
    };
    minta("1", "https://contoh.test/api?access_token=abcdefgh12345678");
    jawab("1", 200);

    const daftar = await tools.call("browser_network", {});
    expect(daftar.text).not.toContain("abcdefgh12345678");
    const detail = await tools.call("browser_network", { id: 1 });
    expect(detail.text).toContain('"password":"[disembunyikan:kredensial]"');
    expect(detail.text).not.toContain("sandi-sangat-rahasia");
    expect(detail.text).not.toContain("abcdefgh12345678");
    expect(detail.text).toContain("[Isi respons dipotong.]");

    pesan("log", "token=abcdefgh12345678");
    const konsol = await tools.call("browser_console", {});
    expect(konsol.text).not.toContain("abcdefgh12345678");

    body = "";
    koneksi.send = async (method, params, sessionId) => {
      if (method === "Network.getResponseBody") throw new Error("No resource");
      return asli(method, params, sessionId);
    };
    const hilang = await tools.call("browser_network", { id: 1 });
    expect(hilang.text).toContain("Isi respons tidak tersedia lagi.");
  });

  test("argumen tak dikenal atau salah tipe ditolak", async () => {
    const { tools } = await siapkanLog();
    const kasus: Array<[string, Record<string, unknown>]> = [
      ["browser_console", { warna: 1 }],
      ["browser_console", { level: "info" }],
      ["browser_console", { limit: 0 }],
      ["browser_console", { limit: 201 }],
      ["browser_console", { previous: "ya" }],
      ["browser_network", { filter: "xhr" }],
      ["browser_network", { urlContains: 1 }],
      ["browser_network", { urlContains: "a".repeat(201) }],
      ["browser_network", { id: 1.5 }],
      ["browser_network", { id: 1, filter: "all" }],
      ["browser_network", { header: true }],
    ];
    for (const [nama, args] of kasus) {
      expect((await tools.call(nama, args)).isError).toBe(true);
    }
  });

  test("audit hanya mencatat nama tool", async () => {
    const store = new SqliteAuditStore(":memory:");
    try {
      const manager = buatManager(new KoneksiPalsu());
      const tools = new BrowserTools({ resolve: () => manager, audit: store });
      await tools.call("browser_console", {});
      await tools.call("browser_network", { urlContains: "rahasia" });
      expect(store.list().map((item) => item.meta)).toEqual(
        expect.arrayContaining([{ tool: "browser_console" }, { tool: "browser_network" }]),
      );
    } finally {
      store.close();
    }
  });

  test("pemberitahuan Baru: hanya muncul bila ada galat sesudah aksi", async () => {
    const { koneksi, tools, pesan, minta, jawab } = await siapkanLog();
    koneksi.aksi = { x: 1, y: 1 };
    pesan("error", "galat lama");
    const bersih = await tools.call("browser_press", { key: "Enter" });
    expect(bersih.text).not.toContain("Baru:");

    const asli = koneksi.send.bind(koneksi);
    koneksi.send = async (method, params, sessionId) => {
      if (method === "Input.dispatchKeyEvent" && (params as { type?: string }).type === "keyUp") {
        pesan("error", "a");
        pesan("error", "a");
        minta("9", "https://contoh.test/api");
        jawab("9", 500);
      }
      return asli(method, params, sessionId);
    };
    const hasil = await tools.call("browser_press", { key: "Enter" });
    expect(hasil.text).toContain(
      "| Baru: 2 galat console, 1 permintaan gagal (lihat browser_console / browser_network)",
    );
  });
});

describe("catatan per tab di manajer", () => {
  test("pendengar dipasang sebelum Runtime.enable", async () => {
    const koneksi = new KoneksiPalsu();
    koneksi.addTarget("T1");
    const asli = koneksi.send.bind(koneksi);
    // Chrome mengulang pesan lama tepat saat domain dinyalakan.
    koneksi.send = async (method, params, sessionId) => {
      if (method === "Runtime.enable") {
        koneksi.emit(
          "Runtime.consoleAPICalled",
          { type: "error", args: [{ type: "string", value: "lama" }] },
          sessionId,
        );
      }
      return asli(method, params, sessionId);
    };
    const manager = buatManager(koneksi);
    expect((await manager.consoleEntries()).map((entry) => entry.text)).toEqual(["lama"]);
    expect(koneksi.calls("Log.enable")).toHaveLength(1);
    expect(koneksi.calls("Network.enable")[0]?.params).toEqual({
      maxTotalBufferSize: 20 * 1024 * 1024,
      maxResourceBufferSize: 5 * 1024 * 1024,
    });
  });

  test("kegagalan satu domain tak membatalkan yang lain", async () => {
    const koneksi = new KoneksiPalsu();
    const asli = koneksi.send.bind(koneksi);
    koneksi.send = async (method, params, sessionId) => {
      const hasil = await asli(method, params, sessionId);
      if (method === "Runtime.enable") throw new Error("tak didukung");
      return hasil;
    };
    await buatManager(koneksi).ensure();
    expect(koneksi.calls("Network.enable")).toHaveLength(1);
  });

  test("peristiwa masuk ke tab sesinya dan penanda mengikuti tab", async () => {
    const { manager, pesan, minta, kirim } = await siapkanLog();
    const penanda = manager.logMark();
    await manager.newTab();
    pesan("error", "di tab lama");
    pesan("error", "di tab baru", "S-X1");
    minta("1", "https://contoh.test/api", "Fetch", "S-X1");
    expect((await manager.consoleEntries()).map((entry) => entry.text)).toEqual(["di tab baru"]);
    const jaringan = await manager.networkEntries();
    expect(jaringan).toHaveLength(1);
    expect(JSON.stringify(jaringan)).not.toContain("rahasia");
    expect(manager.logSince(penanda)).toEqual({ galat: 1, gagal: 0 });

    const diBaru = manager.logMark();
    await manager.activateTab("T1");
    expect(manager.logSince(diBaru)).toEqual({ galat: 0, gagal: 0 });
    expect((await manager.consoleEntries()).map((entry) => entry.text)).toEqual(["di tab lama"]);

    // Navigasi frame utama membuka halaman baru; frame anak tidak.
    kirim("Page.frameNavigated", { frame: { id: "F2", parentId: "F1", loaderId: "L2" } });
    expect(await manager.consoleEntries()).toHaveLength(1);
    kirim("Page.frameNavigated", { frame: { id: "F1", url: "https://b.test/", loaderId: "L2" } });
    expect(await manager.consoleEntries()).toHaveLength(0);
    expect(await manager.consoleEntries({ previous: true })).toHaveLength(1);
  });
});

/** Ganti jawaban skrip tunggu; `jawab` dipanggil tiap jajak. */
function jawabTunggu(koneksi: KoneksiPalsu, jawab: (ekspresi: string) => unknown): string[] {
  const ekspresi: string[] = [];
  const asli = koneksi.send.bind(koneksi);
  koneksi.send = async (method, params, sessionId) => {
    const skrip = (params as { expression?: string } | undefined)?.expression ?? "";
    if (method !== "Runtime.evaluate" || !skrip.includes("__jejakTunggu")) {
      return asli(method, params, sessionId);
    }
    ekspresi.push(skrip);
    return { result: { value: await jawab(skrip) } };
  };
  return ekspresi;
}

describe("browser_wait", () => {
  const skrip = [{ text: "Selesai" }, { textGone: "Memuat" }, { selector: "#hasil" }];

  test("text, textGone, dan selector: langsung maupun tertunda", async () => {
    for (const kondisi of skrip) {
      for (const tunda of [0, 2]) {
        const { koneksi, tools } = await siapkanLog();
        let jajak = 0;
        const ekspresi = jawabTunggu(koneksi, () => ({ ok: jajak++ >= tunda }));
        const hasil = await tools.call("browser_wait", { ...kondisi, timeoutMs: 2000 });
        expect(hasil.isError).toBe(false);
        expect(hasil.text).toContain("Terpenuhi");
        expect(hasil.text).toMatch(/setelah \d+ms/);
        expect(ekspresi).toHaveLength(tunda + 1);
      }
    }
  });

  test("url: langsung dan sesudah navigasi", async () => {
    const { tools, kirim } = await siapkanLog();
    const langsung = await tools.call("browser_wait", { url: "contoh.test", timeoutMs: 500 });
    expect(langsung.isError).toBe(false);
    setTimeout(
      () => kirim("Page.frameNavigated", { frame: { id: "F1", url: "https://contoh.test/dasbor" } }),
      30,
    );
    const tertunda = await tools.call("browser_wait", { url: "/dasbor", timeoutMs: 2000 });
    expect(tertunda.isError).toBe(false);
    expect(tertunda.text).toContain("/dasbor");
  });

  test("networkIdle: menunggu selesai dan mengulang bila ada permintaan baru", async () => {
    const { tools, minta, jawab } = await siapkanLog();
    minta("1", "https://contoh.test/api");
    setTimeout(() => jawab("1", 200), 50);
    // Mulai dan selesai di antara dua jajak; tetap harus mengulang hitungan tenang.
    setTimeout(() => {
      minta("2", "https://contoh.test/api/2");
      jawab("2", 200);
    }, 350);
    const mulai = Date.now();
    const hasil = await tools.call("browser_wait", { networkIdle: true, timeoutMs: 3000 });
    expect(hasil.isError).toBe(false);
    expect(Date.now() - mulai).toBeGreaterThanOrEqual(830);
  });

  test("timeout menyebut galat yang muncul selama menunggu", async () => {
    const { koneksi, tools } = await siapkanLog();
    jawabTunggu(koneksi, () => ({ ok: false }));
    const sesi = [...koneksi.sesi.keys()][0];
    setTimeout(() => {
      koneksi.emit("Runtime.exceptionThrown", { exceptionDetails: { text: "Uncaught gagal" } }, sesi);
    }, 30);
    const hasil = await tools.call("browser_wait", { text: "tak ada", timeoutMs: 150 });
    expect(hasil.isError).toBe(true);
    expect(hasil.text).toContain("Baru: 1 galat console");
  });

  test("timeout: isError, menyebut kondisi, lama, dan permintaan berjalan", async () => {
    const { koneksi, tools, minta } = await siapkanLog();
    jawabTunggu(koneksi, () => ({ ok: false }));
    const teks = await tools.call("browser_wait", { text: "tak ada", timeoutMs: 150 });
    expect(teks.isError).toBe(true);
    expect(teks.text).toContain('Waktu tunggu habis (150ms): teks muncul "tak ada"');
    minta("1", "https://contoh.test/api");
    const jaringan = await tools.call("browser_wait", { networkIdle: true, timeoutMs: 150 });
    expect(jaringan.isError).toBe(true);
    expect(jaringan.text).toContain("Masih 1 permintaan berjalan.");
  });

  test("tepat satu kondisi dan batas nilai", async () => {
    const { tools } = await siapkanLog();
    const kasus: Array<Record<string, unknown>> = [
      {},
      { timeoutMs: 500 },
      { text: "a", url: "b" },
      { text: "" },
      { textGone: "  " },
      { selector: "a".repeat(501) },
      { url: 3 },
      { networkIdle: false },
      { text: "a", timeoutMs: 99 },
      { text: "a", timeoutMs: 20_001 },
      { text: "a", jeda: 1 },
    ];
    for (const args of kasus) {
      expect((await tools.call("browser_wait", args)).isError).toBe(true);
    }
  });

  test("selector tak valid gagal segera", async () => {
    const { koneksi, tools } = await siapkanLog();
    jawabTunggu(koneksi, () => ({ invalid: true }));
    const mulai = Date.now();
    const hasil = await tools.call("browser_wait", { selector: "div[", timeoutMs: 5000 });
    expect(hasil.text).toBe("Selector tidak valid.");
    expect(Date.now() - mulai).toBeLessThan(1000);
  });

  test("evaluasi yang menolak sementara dianggap belum terpenuhi", async () => {
    const { koneksi, tools } = await siapkanLog();
    let jajak = 0;
    jawabTunggu(koneksi, () => {
      if (jajak++ < 2) throw new Error("Execution context was destroyed.");
      return { ok: true };
    });
    const hasil = await tools.call("browser_wait", { text: "a", timeoutMs: 2000 });
    expect(hasil.isError).toBe(false);
  });

  test("evaluasi menggantung tak melewati tenggat dan tak ditumpuk", async () => {
    const { koneksi, tools } = await siapkanLog();
    const ekspresi = jawabTunggu(koneksi, () => new Promise<never>(() => undefined));
    const mulai = Date.now();
    const hasil = await tools.call("browser_wait", { text: "a", timeoutMs: 250 });
    expect(hasil.isError).toBe(true);
    expect(Date.now() - mulai).toBeLessThan(1000);
    expect(ekspresi).toHaveLength(1);
  });

  test("tab ditutup saat menunggu gagal segera, juga bila evaluasi menggantung", async () => {
    const { koneksi, manager, tools } = await siapkanLog();
    jawabTunggu(koneksi, () => new Promise<never>(() => undefined));
    setTimeout(() => void manager.closeTab("T1"), 50);
    const mulai = Date.now();
    const hasil = await tools.call("browser_wait", { text: "a", timeoutMs: 5000 });
    expect(hasil.text).toBe("Tab yang ditunggu sudah ditutup.");
    expect(Date.now() - mulai).toBeLessThan(1000);
  });

  test("masukan agent tetap data di dalam skrip", async () => {
    const { koneksi, tools } = await siapkanLog();
    const nilai = `"'\\ </script> \${alert(1)} \`x\`); alert(2); (`;
    const ekspresi = jawabTunggu(koneksi, () => ({ ok: true }));
    await tools.call("browser_wait", { text: nilai, timeoutMs: 500 });
    const skripJalan = ekspresi[0] ?? "";
    expect(skripJalan.endsWith(`(${JSON.stringify({ kind: "text", value: nilai })})`)).toBe(true);
    // Skrip dijalankan dengan DOM tiruan: nilainya dicari apa adanya.
    const jalankan = new Function("document", `return ${skripJalan};`) as (doc: unknown) => unknown;
    expect(jalankan({ body: { innerText: `x ${nilai} y` } })).toEqual({ ok: true });
  });

  test("galat baru disebut sesudah terpenuhi", async () => {
    const { koneksi, tools, pesan } = await siapkanLog();
    jawabTunggu(koneksi, () => {
      pesan("error", "rusak");
      return { ok: true };
    });
    const hasil = await tools.call("browser_wait", { text: "a", timeoutMs: 500 });
    expect(hasil.text).toContain("| Baru: 1 galat console (lihat");
  });
});

describe("browser_hover", () => {
  test("hanya mengirim gerakan dan tidak mengambil snapshot", async () => {
    const { koneksi, tools } = await siapkanLog();
    koneksi.snapshot = {
      url: "https://contoh.test/",
      title: "Judul",
      text: "",
      elements: [{ ref: 1, tag: "button", name: "Menu", x: 1, y: 1 }],
    };
    koneksi.aksi = { x: 12, y: 34 };
    await tools.call("browser_snapshot", {});
    const snapshotAwal = koneksi
      .calls("Runtime.evaluate")
      .filter((c) => JSON.stringify(c.params).includes("__jejakSnapshot")).length;

    const hasil = await tools.call("browser_hover", { ref: 1 });
    expect(hasil.isError).toBe(false);
    expect(hasil.text).toContain("Ambil browser_snapshot baru");
    const mouse = koneksi.calls("Input.dispatchMouseEvent").map((c) => c.params);
    expect(mouse).toHaveLength(1);
    expect(mouse[0]).toMatchObject({ type: "mouseMoved", x: 12, y: 34 });
    const snapshotAkhir = koneksi
      .calls("Runtime.evaluate")
      .filter((c) => JSON.stringify(c.params).includes("__jejakSnapshot")).length;
    expect(snapshotAkhir).toBe(snapshotAwal);

    expect((await tools.call("browser_hover", { ref: 9 })).isError).toBe(true);
    expect((await tools.call("browser_hover", {})).isError).toBe(true);
    expect(BROWSER_READ_TOOL_NAMES as readonly string[]).not.toContain("browser_hover");
    expect(BROWSER_READ_TOOL_NAMES as readonly string[]).toContain("browser_wait");
    expect(BROWSER_AGENT_LABELS.browser_hover).toBe("mengarahkan kursor");
    expect(BROWSER_AGENT_LABELS.browser_wait).toBe("menunggu halaman");
  });
});
