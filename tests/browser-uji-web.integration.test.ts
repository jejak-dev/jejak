import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { locateChrome } from "../src/server/browser/chrome-locator";
import { BrowserManager } from "../src/server/browser/browser-manager";
import { BrowserTools } from "../src/server/browser/browser-tools";
import { removeTemp } from "./helpers/temp";

/** Alat uji web untuk agent di Chrome nyata; hanya bila JEJAK_TEST_CHROME=1. */
const chrome = locateChrome(process.env, process.platform, existsSync);
const boleh = process.env.JEJAK_TEST_CHROME?.trim() === "1" && chrome !== undefined;

const HALAMAN = `<!doctype html><html><head><meta charset="utf-8"><title>uji-web</title>
<link rel="icon" href="data:,"></head><body>
<button id="galat" onclick="tidakAda()">Galat</button>
<button id="simpan" onclick="fetch('/api/simpan?access_token=rahasia-sekali-123', {method:'POST', headers:{Authorization:'Bearer kunci-header-999'}, body:'isi-kiriman-777'})">Simpan</button>
<a href="/kedua">Lanjut</a>
<script>console.log("mulai %s", "uji", {a: 1, b: "x"}); console.warn("awas"); new EventSource("/arus");</script>
</body></html>`;

describe.skipIf(!boleh)("alat uji web (Chrome nyata)", () => {
  let dir = "";
  let manager: BrowserManager;
  let tools: BrowserTools;
  let server: ReturnType<typeof Bun.serve>;
  let asal = "";

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), "jejak-uji-web-"));
    server = Bun.serve({
      port: 0,
      fetch(request) {
        const { pathname } = new URL(request.url);
        if (pathname === "/pindah") return Response.redirect("/kedua", 302);
        if (pathname === "/api/simpan") {
          return Response.json({ pesan: "stok habis", password: "sandi-rahasia-1" }, { status: 500 });
        }
        if (pathname === "/arus") {
          return new Response(new ReadableStream({ start: (c) => c.enqueue("data: a\n\n") }), {
            headers: { "content-type": "text/event-stream" },
          });
        }
        const isi = pathname === "/kedua" ? "<title>kedua</title><p>halaman kedua</p>" : HALAMAN;
        return new Response(isi, { headers: { "content-type": "text/html; charset=utf-8" } });
      },
    });
    asal = `http://localhost:${server.port}`;
    manager = new BrowserManager({
      env: { JEJAK_HOME: dir, JEJAK_CHROME_PATH: chrome },
      platform: process.platform,
      exists: existsSync,
    });
    tools = new BrowserTools({ resolve: () => manager });
  }, 30_000);

  afterAll(async () => {
    await manager?.close();
    await server?.stop(true);
    await removeTemp(dir);
  }, 30_000);

  async function panggil(name: string, args: unknown = {}): Promise<string> {
    const hasil = await tools.call(name, args);
    if (hasil.isError) throw new Error(`${name}: ${hasil.text}`);
    return hasil.text;
  }

  /** Nomor elemen bernama `nama` dari snapshot baru. */
  async function ref(nama: string): Promise<number> {
    const cocok = new RegExp(`\\[(\\d+)\\][^\\n]*"${nama}"`).exec(await panggil("browser_snapshot"));
    if (cocok === null) throw new Error(`elemen ${nama} tak ditemukan`);
    return Number(cocok[1]);
  }

  test("console, galat baru sesudah klik, jaringan, dan batas halaman", async () => {
    const buka = await panggil("browser_navigate", { url: `${asal}/` });
    expect(buka).not.toContain("Baru:");
    await Bun.sleep(300);
    const awal = await panggil("browser_console");
    expect(awal).toContain('[info] mulai uji {a: 1, b: "x"}');
    expect(awal).toContain("[warning] awas");
    expect(awal).toContain("Galat: 0");

    expect(await panggil("browser_click", { ref: await ref("Galat") })).toContain(
      "Baru: 1 galat console",
    );
    expect(await panggil("browser_console", { level: "error" })).toContain("tidakAda is not defined");

    expect(await panggil("browser_click", { ref: await ref("Simpan") })).toContain(
      "Baru: 1 permintaan gagal",
    );
    const jaringan = await panggil("browser_network", { filter: "failed" });
    expect(jaringan).toContain("POST 500 Fetch");
    expect(jaringan).not.toContain("rahasia-sekali-123");
    const id = Number(/\[#(\d+)\] POST/.exec(jaringan)?.[1]);
    const detail = await panggil("browser_network", { id });
    expect(detail).toContain("stok habis");
    for (const rahasia of ["sandi-rahasia-1", "kunci-header-999", "isi-kiriman-777"]) {
      expect(detail).not.toContain(rahasia);
    }

    await panggil("browser_click", { ref: await ref("Lanjut") });
    expect(await panggil("browser_console")).toContain("Tidak ada pesan console.");
    expect(await panggil("browser_console", { previous: true })).toContain("tidakAda is not defined");
    expect(await panggil("browser_network")).toContain("/kedua");
    expect(await panggil("browser_network")).not.toContain("/api/simpan");

    await panggil("browser_navigate", { url: `${asal}/pindah` });
    const pindah = await panggil("browser_network");
    expect(pindah).toContain("GET 302 Document");
    expect(pindah).toContain("GET 200 Document");
  }, 45_000);
});
