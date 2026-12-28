import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, realpath, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SqliteAuditStore } from "../src/server/audit/audit-store";
import { BrowserManager } from "../src/server/browser/browser-manager";
import {
  BROWSER_AGENT_LABELS,
  BROWSER_READ_TOOL_NAMES,
  BrowserTools,
} from "../src/server/browser/browser-tools";
import { siapkanUnggahan } from "../src/server/browser/upload-files";
import { KoneksiPalsu } from "./browser-fake-cdp";
import { WINDOWS } from "./helpers/platform";
import { removeTemp } from "./helpers/temp";

let dir: string;
let cwd: string;
let jejakDir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "jejak-unggah-"));
  cwd = join(dir, "proyek");
  jejakDir = join(dir, "data");
  await mkdir(cwd);
  await mkdir(jejakDir);
  await writeFile(join(cwd, "a.png"), "aaaa");
  await writeFile(join(cwd, "b.pdf"), "bbbb");
});

afterEach(async () => {
  await removeTemp(dir);
});

const siap = (paths: string[], opsi: { maxBytes?: number; platform?: NodeJS.Platform } = {}) =>
  siapkanUnggahan(cwd, paths, { jejakDir, ...opsi });
const asli = (nama: string) => realpath(join(cwd, nama));

describe("siapkanUnggahan", () => {
  test("relatif dan absolut lolos; duplikat digabung", async () => {
    expect(await siap(["a.png", join(cwd, "b.pdf"), "./a.png", await asli("a.png")])).toEqual([
      await asli("a.png"),
      await asli("b.pdf"),
    ]);
  });

  test.skipIf(WINDOWS)("cwd berupa symlink: absolut lewat dua bentuknya", async () => {
    const tautan = join(dir, "tautan");
    await symlink(cwd, tautan);
    const opsi = { jejakDir };
    expect(await siapkanUnggahan(tautan, [join(tautan, "a.png")], opsi)).toEqual([
      await asli("a.png"),
    ]);
    expect(await siapkanUnggahan(tautan, [await asli("a.png")], opsi)).toEqual([
      await asli("a.png"),
    ]);
  });

  test("di luar folder kerja, hilang, dan folder ditolak dengan pesan jelas", async () => {
    await writeFile(join(dir, "luar.txt"), "x");
    await mkdir(join(cwd, "sub"));
    await expect(siap(["../luar.txt"])).rejects.toThrow("di luar folder kerja: ../luar.txt");
    await expect(siap([join(dir, "luar.txt")])).rejects.toThrow("di luar folder kerja");
    await expect(siap(["tak-ada.png"])).rejects.toThrow("tidak ditemukan: tak-ada.png");
    await expect(siap(["sub"])).rejects.toThrow("Bukan berkas biasa: sub");
    // Satu yang ditolak membatalkan semuanya.
    await expect(siap(["a.png", "tak-ada.png"])).rejects.toThrow("tidak ditemukan");
  });

  test("sesi worktree boleh mengunggah berkasnya, bukan data Jejak lain", async () => {
    const akar = join(jejakDir, "worktrees");
    const pohon = join(akar, "s_1");
    await mkdir(pohon, { recursive: true });
    await writeFile(join(pohon, "c.png"), "c");
    await writeFile(join(pohon, ".env"), "A=1");
    await writeFile(join(jejakDir, "providers.json"), "{}");
    const opsi = { jejakDir };
    expect(await siapkanUnggahan(pohon, ["c.png"], opsi)).toEqual([
      await realpath(join(pohon, "c.png")),
    ]);
    await expect(siapkanUnggahan(pohon, [".env"], opsi)).rejects.toThrow("rahasia");
    await expect(siapkanUnggahan(pohon, ["../../providers.json"], opsi)).rejects.toThrow(
      "di luar folder kerja",
    );
    // Folder worktrees itu sendiri bukan sesi.
    await expect(siapkanUnggahan(akar, ["s_1/c.png"], opsi)).rejects.toThrow("data Jejak");
  });

  test.skipIf(WINDOWS)("symlink keluar cwd ditolak tanpa membocorkan tujuannya", async () => {
    await writeFile(join(dir, "tujuan-rahasia.txt"), "x");
    await symlink(join(dir, "tujuan-rahasia.txt"), join(cwd, "tautan.txt"));
    const galat = await siap(["tautan.txt"]).catch((error: Error) => error.message);
    expect(galat).toBe("Berkas di luar folder kerja: tautan.txt");
  });

  test("berkas rahasia ditolak", async () => {
    for (const nama of [".env", "server.key", "id_rsa"]) {
      await writeFile(join(cwd, nama), "x");
      await expect(siap([nama])).rejects.toThrow(`rahasia tidak boleh diunggah: ${nama}`);
    }
  });

  test.skipIf(WINDOWS)("symlink ke .env di dalam cwd ditolak", async () => {
    await writeFile(join(cwd, ".env"), "x");
    await symlink(join(cwd, ".env"), join(cwd, "polos.txt"));
    await expect(siap(["polos.txt"])).rejects.toThrow("rahasia tidak boleh diunggah: polos.txt");
  });

  test.skipIf(WINDOWS)("di macOS nama rahasia dan data Jejak tak peka huruf", async () => {
    await writeFile(join(cwd, ".ENV"), "x");
    await expect(siap([".ENV"], { platform: "darwin" })).rejects.toThrow("rahasia");
    await mkdir(join(cwd, "Data"));
    await writeFile(join(cwd, "Data", "x.txt"), "x");
    // Folder data ditulis dengan huruf lain dan belum tentu ada di disk.
    const hasil = siapkanUnggahan(cwd, ["Data/x.txt"], {
      jejakDir: join(await realpath(cwd), "DATA"),
      platform: "darwin",
    });
    await expect(hasil).rejects.toThrow("data Jejak");
  });

  test("data Jejak ditolak saat cwd induknya", async () => {
    await writeFile(join(jejakDir, "catatan.txt"), "x");
    await expect(siapkanUnggahan(dir, ["data/catatan.txt"], { jejakDir })).rejects.toThrow(
      "data Jejak tidak boleh diunggah: data/catatan.txt",
    );
  });

  test("total ukuran dibatasi; duplikat dihitung sekali", async () => {
    await expect(siap(["a.png", "b.pdf"], { maxBytes: 7 })).rejects.toThrow("melebihi 100 MB");
    expect(await siap(["a.png", "a.png"], { maxBytes: 4 })).toHaveLength(1);
  });
});

/** Manajer sungguhan dengan CDP palsu; klik membuka pemilih sesuai `pemilih`. */
async function siapkan(pemilih?: Record<string, unknown>) {
  const koneksi = new KoneksiPalsu();
  koneksi.addTarget("T1", "https://contoh.test/");
  const manager = new BrowserManager({
    env: { JEJAK_HOME: jejakDir, JEJAK_CHROME_PATH: "/fake/chrome" },
    platform: "linux",
    exists: (path) => path === "/fake/chrome",
    spawn: () => ({ pid: 4242, exited: new Promise<number>(() => undefined), kill: () => undefined }),
    connect: async () => koneksi,
    readDevToolsPort: () => ({ port: 9222, path: "/devtools/browser/abc" }),
    fileChooserTimeoutMs: 50,
  });
  koneksi.snapshot = {
    url: "https://contoh.test/",
    title: "J",
    text: "",
    elements: [{ ref: 1, tag: "input", name: "Berkas", x: 1, y: 1 }],
  };
  koneksi.aksi = { x: 5, y: 6 };
  await manager.snapshot();
  const kirim = koneksi.send.bind(koneksi);
  koneksi.send = async (method, params, sessionId) => {
    const hasil = await kirim(method, params, sessionId);
    const type = (params as { type?: string } | undefined)?.type;
    if (method === "Input.dispatchMouseEvent" && type === "mouseReleased" && pemilih) {
      koneksi.emit("Page.fileChooserOpened", pemilih, "S-T1");
    }
    return hasil;
  };
  const awal = koneksi.panggilan.length;
  const metode = () => koneksi.panggilan.slice(awal).map((c) => c.method);
  const intercept = () =>
    koneksi
      .calls("Page.setInterceptFileChooserDialog")
      .map((c) => (c.params as { enabled: boolean }).enabled);
  const tools = new BrowserTools({ resolve: () => manager });
  const unggah = (paths: unknown, ref = 1) =>
    tools.call("browser_upload", { ref, paths }, { cwd });
  return { koneksi, manager, tools, unggah, metode, intercept };
}

describe("browser_upload", () => {
  test("urutan CDP: sadap, klik, pasang berkas, matikan", async () => {
    const { koneksi, unggah, metode, intercept } = await siapkan({
      backendNodeId: 77,
      mode: "selectMultiple",
    });
    const hasil = await unggah(["a.png", "b.pdf"]);
    expect(hasil.isError).toBe(false);
    expect(hasil.text).toContain("2 berkas dipasang ke input: a.png, b.pdf");
    expect(metode().filter((m) => /Intercept|Mouse|setFileInputFiles/.test(m))).toEqual([
      "Page.setInterceptFileChooserDialog",
      "Input.dispatchMouseEvent",
      "Input.dispatchMouseEvent",
      "Input.dispatchMouseEvent",
      "DOM.setFileInputFiles",
      "Page.setInterceptFileChooserDialog",
    ]);
    expect(intercept()).toEqual([true, false]);
    const pasang = koneksi.calls("DOM.setFileInputFiles")[0];
    expect(pasang?.sessionId).toBe("S-T1");
    expect(pasang?.params).toEqual({
      files: [await asli("a.png"), await asli("b.pdf")],
      backendNodeId: 77,
    });
    // Ref lama tetap berlaku: tak ada snapshot baru.
    expect(
      metode().length > 0 &&
        koneksi
          .calls("Runtime.evaluate")
          .filter((c) => JSON.stringify(c.params).includes("__jejakSnapshot")),
    ).toHaveLength(1);
  });

  test("selectSingle menerima satu berkas saja", async () => {
    const { koneksi, unggah, intercept } = await siapkan({ backendNodeId: 1, mode: "selectSingle" });
    const dua = await unggah(["a.png", "b.pdf"]);
    expect(dua.text).toBe("Input ini hanya menerima satu berkas.");
    expect(koneksi.calls("DOM.setFileInputFiles")).toHaveLength(0);
    expect((await unggah(["a.png"])).isError).toBe(false);
    expect(intercept()).toEqual([true, false, true, false]);
  });

  test("tanpa pemilih atau tanpa backendNodeId: galat, sadapan dimatikan", async () => {
    for (const pemilih of [undefined, { mode: "selectSingle" }]) {
      const { unggah, intercept } = await siapkan(pemilih);
      const hasil = await unggah(["a.png"]);
      expect(hasil.text).toBe("Elemen itu tidak membuka pemilih berkas.");
      expect(intercept()).toEqual([true, false]);
    }
  });

  test("klik gagal tetap mematikan sadapan", async () => {
    const { unggah, intercept } = await siapkan({ backendNodeId: 1 });
    expect((await unggah(["a.png"], 9)).isError).toBe(true);
    expect(intercept()).toEqual([true, false]);
  });

  test("dua unggahan bersamaan bergiliran", async () => {
    const { unggah, intercept } = await siapkan({ backendNodeId: 1 });
    const hasil = await Promise.all([unggah(["a.png"]), unggah(["b.pdf"])]);
    expect(hasil.map((h) => h.isError)).toEqual([false, false]);
    expect(intercept()).toEqual([true, false, true, false]);
  });

  test("validasi gagal: tak ada satu pun perintah CDP", async () => {
    await writeFile(join(cwd, ".env"), "x");
    const { tools, unggah, metode } = await siapkan({ backendNodeId: 1 });
    const kasus: unknown[] = [
      ["a.png", ".env"],
      ["tak-ada"],
      [],
      Array.from({ length: 11 }, () => "a.png"),
      [""],
      ["x".repeat(1001)],
      [1],
      "a.png",
    ];
    for (const paths of kasus) expect((await unggah(paths)).isError).toBe(true);
    const tanpaCwd = await tools.call("browser_upload", { ref: 1, paths: ["a.png"] });
    expect(tanpaCwd.text).toBe("Folder kerja sesi tidak diketahui.");
    expect(metode()).toEqual([]);
  });

  test("audit tanpa path; bukan tool baca; label aktivitas", async () => {
    const store = new SqliteAuditStore(":memory:");
    try {
      const { manager } = await siapkan({ backendNodeId: 1 });
      const tools = new BrowserTools({ resolve: () => manager, audit: store });
      await tools.call("browser_upload", { ref: 1, paths: ["a.png"] }, { cwd });
      expect(store.list().map((item) => item.meta)).toEqual([{ tool: "browser_upload" }]);
      expect(JSON.stringify(store.list())).not.toContain("a.png");
      expect(manager.state().agent?.action).toBe("mengunggah berkas");
    } finally {
      store.close();
    }
    expect(BROWSER_AGENT_LABELS.browser_upload).toBe("mengunggah berkas");
    expect(BROWSER_READ_TOOL_NAMES as readonly string[]).not.toContain("browser_upload");
  });
});
