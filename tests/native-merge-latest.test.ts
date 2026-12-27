/**
 * Tes untuk `native/macos/scripts/merge-latest.sh`: penggabungan potongan
 * pembaru native ke `latest.json` rilis, termasuk jalur peralihan
 * Tauri -> Swift (kunci `darwin-<arch>` dan `darwin-<arch>-app` diarahkan ke
 * arsip cangkang Swift).
 *
 * Skrip memakai bash dan jq, jadi tes dilewati di Windows atau tanpa jq.
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { removeTemp } from "./helpers/temp";

const SKRIP = join(import.meta.dir, "..", "native", "macos", "scripts", "merge-latest.sh");
const VERSI = "0.2.0-beta.6";
const URL_RILIS = "https://github.com/jejak-dev/jejak/releases/download/beta";

interface Entri {
  signature: string;
  url: string;
}

interface Manifest {
  version: string;
  notes?: string;
  pub_date?: string;
  platforms: Record<string, Entri>;
}

interface Hasil {
  kode: number;
  keluar: string;
  galat: string;
}

/** Manifest Windows saja, seperti buatan tauri-action setelah baris macOS dihapus. */
const WINDOWS_SAJA: Manifest = {
  version: VERSI,
  notes: "catatan rilis",
  pub_date: "2026-12-17T05:00:00Z",
  platforms: {
    "windows-x86_64": { signature: "sig-win", url: `${URL_RILIS}/Jejak_${VERSI}_x64-setup.exe` },
    "windows-x86_64-nsis": {
      signature: "sig-win",
      url: `${URL_RILIS}/Jejak_${VERSI}_x64-setup.exe`,
    },
  },
};

const MAC_ARM: Entri = {
  signature: "sig-arm",
  url: `${URL_RILIS}/Jejak-native_${VERSI}_aarch64.app.tar.gz`,
};
const MAC_INTEL: Entri = {
  signature: "sig-intel",
  url: `${URL_RILIS}/Jejak-native_${VERSI}_x86_64.app.tar.gz`,
};

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "jejak-merge-latest-"));
});

afterEach(async () => {
  await removeTemp(dir);
});

/** Tulis JSON ke berkas di folder uji; mengembalikan alamatnya. */
async function tulis(nama: string, isi: unknown): Promise<string> {
  const path = join(dir, nama);
  await writeFile(path, JSON.stringify(isi), "utf8");
  return path;
}

/** Jalankan skrip dengan argumen dan env tambahan. */
async function gabung(argumen: string[], env: Record<string, string> = {}): Promise<Hasil> {
  const proses = Bun.spawn(["bash", SKRIP, ...argumen], {
    env: { PATH: process.env.PATH ?? "/usr/bin:/bin", ...env },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [keluar, galat] = await Promise.all([
    new Response(proses.stdout).text(),
    new Response(proses.stderr).text(),
  ]);
  return { kode: await proses.exited, keluar, galat };
}

/** Potongan aarch64 dan x86_64 seperti buatan job native-macos. */
async function potonganMac(): Promise<string[]> {
  return [
    await tulis("p-aarch64.json", { "darwin-aarch64-native": MAC_ARM }),
    await tulis("p-x86_64.json", { "darwin-x86_64-native": MAC_INTEL }),
  ];
}

describe.skipIf(process.platform === "win32" || Bun.which("jq") === null)("merge-latest.sh", () => {
  test("latest.json Windows saja + potongan mac: enam kunci darwin, Windows dan versi utuh", async () => {
    const latest = await tulis("latest.json", WINDOWS_SAJA);
    const hasil = await gabung([latest, ...(await potonganMac())]);
    expect(hasil.kode).toBe(0);
    const baru = JSON.parse(hasil.keluar) as Manifest;

    expect(baru.version).toBe(VERSI);
    expect(baru.notes).toBe("catatan rilis");
    expect(baru.pub_date).toBe("2026-12-17T05:00:00Z");
    const darwin = Object.keys(baru.platforms)
      .filter((kunci) => kunci.startsWith("darwin-"))
      .sort();
    expect(darwin).toEqual([
      "darwin-aarch64",
      "darwin-aarch64-app",
      "darwin-aarch64-native",
      "darwin-x86_64",
      "darwin-x86_64-app",
      "darwin-x86_64-native",
    ]);
    for (const kunci of ["darwin-aarch64", "darwin-aarch64-app", "darwin-aarch64-native"]) {
      expect(baru.platforms[kunci]).toEqual(MAC_ARM);
    }
    for (const kunci of ["darwin-x86_64", "darwin-x86_64-app", "darwin-x86_64-native"]) {
      expect(baru.platforms[kunci]).toEqual(MAC_INTEL);
    }
    expect(baru.platforms["windows-x86_64"]).toEqual(WINDOWS_SAJA.platforms["windows-x86_64"]);
    expect(baru.platforms["windows-x86_64-nsis"]).toEqual(
      WINDOWS_SAJA.platforms["windows-x86_64-nsis"],
    );
    expect(Object.keys(baru.platforms)).toHaveLength(8);
  });

  test("entri Tauri macOS lama ditimpa arsip Swift", async () => {
    const latest = await tulis("latest.json", {
      ...WINDOWS_SAJA,
      platforms: {
        ...WINDOWS_SAJA.platforms,
        "darwin-aarch64": { signature: "lama", url: `${URL_RILIS}/Jejak_aarch64.app.tar.gz` },
        "darwin-aarch64-app": { signature: "lama", url: `${URL_RILIS}/Jejak_aarch64.app.tar.gz` },
      },
    });
    const hasil = await gabung([latest, ...(await potonganMac())]);
    expect(hasil.kode).toBe(0);
    const baru = JSON.parse(hasil.keluar) as Manifest;
    expect(baru.platforms["darwin-aarch64"]).toEqual(MAC_ARM);
    expect(baru.platforms["darwin-aarch64-app"]).toEqual(MAC_ARM);
  });

  test("potongan Windows dan Linux native tak membuat kunci Tauri", async () => {
    const latest = await tulis("latest.json", WINDOWS_SAJA);
    const win = { signature: "sig-wn", url: `${URL_RILIS}/Jejak-native_${VERSI}_x64-windows.zip` };
    const linux = { signature: "sig-ln", url: `${URL_RILIS}/jejak_${VERSI}_amd64.tar.gz` };
    const hasil = await gabung([
      latest,
      await tulis("p-win.json", { "windows-x86_64-native": win }),
      await tulis("p-linux.json", { "linux-x86_64-native": linux }),
    ]);
    expect(hasil.kode).toBe(0);
    const baru = JSON.parse(hasil.keluar) as Manifest;
    expect(baru.platforms["windows-x86_64-native"]).toEqual(win);
    expect(baru.platforms["linux-x86_64-native"]).toEqual(linux);
    expect(baru.platforms["windows-x86_64"]).toEqual(WINDOWS_SAJA.platforms["windows-x86_64"]);
    expect(baru.platforms["linux-x86_64"]).toBeUndefined();
    expect(baru.platforms["linux-x86_64-app"]).toBeUndefined();
  });

  test("kunci .deb Linux diterima berdampingan dengan tar.gz", async () => {
    const latest = await tulis("latest.json", WINDOWS_SAJA);
    const tgz = { signature: "sig-tgz", url: `${URL_RILIS}/Jejak-native_${VERSI}_amd64-linux.tar.gz` };
    const deb = { signature: "sig-deb", url: `${URL_RILIS}/jejak_${VERSI}_amd64.deb` };
    const potongan = await tulis("p.json", {
      "linux-x86_64-native": tgz,
      "linux-x86_64-native-deb": deb,
    });
    const hasil = await gabung([latest, potongan]);
    expect(hasil.kode).toBe(0);
    const baru = JSON.parse(hasil.keluar) as Manifest;
    expect(baru.platforms["linux-x86_64-native"]).toEqual(tgz);
    expect(baru.platforms["linux-x86_64-native-deb"]).toEqual(deb);
  });

  test("akhiran -deb di luar Linux native dan kunci sembarang ditolak", async () => {
    const latest = await tulis("latest.json", WINDOWS_SAJA);
    for (const kunci of ["darwin-aarch64-native-deb", "windows-x86_64-native-deb", "linux-x86_64-deb", "apa-saja"]) {
      const hasil = await gabung([latest, await tulis("p.json", { [kunci]: MAC_ARM })]);
      expect(hasil.kode).toBe(1);
      expect(hasil.galat).toContain("potongan tak valid");
    }
  });

  test("potongan berkunci Tauri ditolak", async () => {
    const latest = await tulis("latest.json", WINDOWS_SAJA);
    const hasil = await gabung([latest, await tulis("p.json", { "darwin-aarch64": MAC_ARM })]);
    expect(hasil.kode).toBe(1);
    expect(hasil.galat).toContain("potongan tak valid");
  });

  test("potongan dengan url bukan https ditolak", async () => {
    const latest = await tulis("latest.json", WINDOWS_SAJA);
    const hasil = await gabung([
      latest,
      await tulis("p.json", { "darwin-aarch64-native": { signature: "s", url: "http://x/a.tar.gz" } }),
    ]);
    expect(hasil.kode).toBe(1);
  });

  test("tanpa VERSI_RILIS, latest.json yang hilang membuat skrip gagal", async () => {
    const hasil = await gabung([join(dir, "tak-ada.json"), ...(await potonganMac())]);
    expect(hasil.kode).not.toBe(0);
  });

  test("VERSI_RILIS sama: dasar dipakai apa adanya", async () => {
    const latest = await tulis("latest.json", WINDOWS_SAJA);
    const hasil = await gabung([latest, ...(await potonganMac())], { VERSI_RILIS: VERSI });
    expect(hasil.kode).toBe(0);
    const baru = JSON.parse(hasil.keluar) as Manifest;
    expect(baru.notes).toBe("catatan rilis");
    expect(baru.platforms["windows-x86_64"]).toEqual(WINDOWS_SAJA.platforms["windows-x86_64"]);
  });

  test("VERSI_RILIS dan latest.json tak ada: manifest baru berisi potongan saja", async () => {
    const hasil = await gabung([join(dir, "tak-ada.json"), ...(await potonganMac())], {
      VERSI_RILIS: VERSI,
    });
    expect(hasil.kode).toBe(0);
    expect(hasil.galat).toContain("peringatan");
    const baru = JSON.parse(hasil.keluar) as Manifest;
    expect(baru.version).toBe(VERSI);
    expect(Number.isNaN(Date.parse(baru.pub_date ?? ""))).toBe(false);
    expect(Object.keys(baru.platforms).sort()).toEqual([
      "darwin-aarch64",
      "darwin-aarch64-app",
      "darwin-aarch64-native",
      "darwin-x86_64",
      "darwin-x86_64-app",
      "darwin-x86_64-native",
    ]);
  });

  test("VERSI_RILIS lain dari latest.json lama: entri versi lama dibuang", async () => {
    const latest = await tulis("latest.json", { ...WINDOWS_SAJA, version: "0.2.0-beta.5" });
    const hasil = await gabung([latest, ...(await potonganMac())], { VERSI_RILIS: `v${VERSI}` });
    expect(hasil.kode).toBe(0);
    const baru = JSON.parse(hasil.keluar) as Manifest;
    expect(baru.version).toBe(VERSI);
    expect(baru.platforms["windows-x86_64"]).toBeUndefined();
    expect(baru.platforms["darwin-x86_64-app"]).toEqual(MAC_INTEL);
  });

  test("tanpa potongan macOS (0 potongan): semua kunci darwin-* dihapus, Windows dan Linux utuh", async () => {
    const linuxLama = { signature: "sig-linux", url: `${URL_RILIS}/Jejak-native_${VERSI}_amd64-linux.tar.gz` };
    const darwinLama = { signature: "lama", url: `${URL_RILIS}/Jejak-native_0.2.0-beta.5_aarch64.app.tar.gz` };
    const latest = await tulis("latest.json", {
      ...WINDOWS_SAJA,
      platforms: {
        ...WINDOWS_SAJA.platforms,
        "linux-x86_64-native": linuxLama,
        "darwin-aarch64": darwinLama,
        "darwin-aarch64-app": darwinLama,
        "darwin-aarch64-native": darwinLama,
        "darwin-x86_64": darwinLama,
        "darwin-x86_64-app": darwinLama,
        "darwin-x86_64-native": darwinLama,
      },
    });
    const hasil = await gabung([latest], { VERSI_RILIS: VERSI });
    expect(hasil.kode).toBe(0);
    const baru = JSON.parse(hasil.keluar) as Manifest;
    expect(baru.version).toBe(VERSI);
    expect(baru.notes).toBe("catatan rilis");
    expect(Object.keys(baru.platforms).filter((kunci) => kunci.startsWith("darwin-"))).toEqual([]);
    expect(baru.platforms["windows-x86_64"]).toEqual(WINDOWS_SAJA.platforms["windows-x86_64"]);
    expect(baru.platforms["windows-x86_64-nsis"]).toEqual(
      WINDOWS_SAJA.platforms["windows-x86_64-nsis"],
    );
    expect(baru.platforms["linux-x86_64-native"]).toEqual(linuxLama);
  });

  test("tanpa potongan macOS (hanya potongan Windows/Linux): semua kunci darwin-* lama dihapus", async () => {
    const darwinLama = { signature: "lama", url: `${URL_RILIS}/Jejak-native_0.2.0-beta.5_aarch64.app.tar.gz` };
    const winBaru = { signature: "sig-wn", url: `${URL_RILIS}/Jejak-native_${VERSI}_x64-windows.zip` };
    const linuxBaru = { signature: "sig-ln", url: `${URL_RILIS}/Jejak-native_${VERSI}_amd64-linux.tar.gz` };
    const latest = await tulis("latest.json", {
      ...WINDOWS_SAJA,
      platforms: {
        ...WINDOWS_SAJA.platforms,
        "darwin-aarch64": darwinLama,
        "darwin-aarch64-app": darwinLama,
        "darwin-aarch64-native": darwinLama,
        "darwin-x86_64": darwinLama,
        "darwin-x86_64-app": darwinLama,
        "darwin-x86_64-native": darwinLama,
      },
    });
    const hasil = await gabung(
      [
        latest,
        await tulis("p-win.json", { "windows-x86_64-native": winBaru }),
        await tulis("p-linux.json", { "linux-x86_64-native": linuxBaru }),
      ],
      { VERSI_RILIS: VERSI },
    );
    expect(hasil.kode).toBe(0);
    const baru = JSON.parse(hasil.keluar) as Manifest;
    expect(Object.keys(baru.platforms).filter((kunci) => kunci.startsWith("darwin-"))).toEqual([]);
    expect(baru.platforms["windows-x86_64"]).toEqual(WINDOWS_SAJA.platforms["windows-x86_64"]);
    expect(baru.platforms["windows-x86_64-nsis"]).toEqual(
      WINDOWS_SAJA.platforms["windows-x86_64-nsis"],
    );
    expect(baru.platforms["windows-x86_64-native"]).toEqual(winBaru);
    expect(baru.platforms["linux-x86_64-native"]).toEqual(linuxBaru);
  });

  test("hanya satu arsitektur macOS: arsitektur macOS lain yang usang ikut terhapus", async () => {
    const darwinLama = { signature: "lama", url: `${URL_RILIS}/Jejak-native_0.2.0-beta.5_x86_64.app.tar.gz` };
    const latest = await tulis("latest.json", {
      ...WINDOWS_SAJA,
      platforms: {
        ...WINDOWS_SAJA.platforms,
        "darwin-x86_64": darwinLama,
        "darwin-x86_64-app": darwinLama,
        "darwin-x86_64-native": darwinLama,
      },
    });
    const hasil = await gabung(
      [latest, await tulis("p-aarch64.json", { "darwin-aarch64-native": MAC_ARM })],
      { VERSI_RILIS: VERSI },
    );
    expect(hasil.kode).toBe(0);
    const baru = JSON.parse(hasil.keluar) as Manifest;
    expect(
      Object.keys(baru.platforms)
        .filter((kunci) => kunci.startsWith("darwin-"))
        .sort(),
    ).toEqual(["darwin-aarch64", "darwin-aarch64-app", "darwin-aarch64-native"]);
    expect(baru.platforms["darwin-aarch64"]).toEqual(MAC_ARM);
    expect(baru.platforms["windows-x86_64"]).toEqual(WINDOWS_SAJA.platforms["windows-x86_64"]);
  });

  test("latest.json awal tak ada + VERSI_RILIS + tanpa potongan macOS: manifest baru tanpa kunci darwin", async () => {
    const winBaru = { signature: "sig-wn", url: `${URL_RILIS}/Jejak-native_${VERSI}_x64-windows.zip` };
    const denganWin = await gabung(
      [join(dir, "tak-ada.json"), await tulis("p-win.json", { "windows-x86_64-native": winBaru })],
      { VERSI_RILIS: VERSI },
    );
    expect(denganWin.kode).toBe(0);
    const manifestWin = JSON.parse(denganWin.keluar) as Manifest;
    expect(manifestWin.version).toBe(VERSI);
    expect(Object.keys(manifestWin.platforms)).toEqual(["windows-x86_64-native"]);
    expect(manifestWin.platforms["windows-x86_64-native"]).toEqual(winBaru);

    const kosong = await gabung([join(dir, "tak-ada.json")], { VERSI_RILIS: VERSI });
    expect(kosong.kode).toBe(0);
    const manifestKosong = JSON.parse(kosong.keluar) as Manifest;
    expect(manifestKosong.version).toBe(VERSI);
    expect(manifestKosong.platforms).toEqual({});
  });
});

describe("workflow release.yml native-gabung", () => {
  test("tetap berjalan bila gerbang sukses walau native-macos gagal atau dilewati", async () => {
    const teks = await Bun.file(
      join(import.meta.dir, "..", ".github", "workflows", "release.yml"),
    ).text();
    const doc = Bun.YAML.parse(teks) as {
      jobs?: Record<string, { if?: string; needs?: string[] }>;
    };
    const job = doc.jobs?.["native-gabung"];
    expect(job?.needs).toContain("gerbang");
    expect(job?.needs).toContain("native-macos");
    expect(job?.if).toContain("needs.gerbang.result == 'success'");
    expect(job?.if).not.toContain("needs.native-macos.result");
  });
});
