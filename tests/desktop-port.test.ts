import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  DESKTOP_PORT_FILENAME,
  desktopPortPath,
  isAddressInUseError,
  loadDesktopPort,
  parseDesktopPort,
  saveDesktopPort,
  waitForDesktopPort,
} from "../src/server/desktop-port";
import { removeTemp } from "./helpers/temp";

let home: string;

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "jejak-desktop-port-"));
});

afterEach(async () => {
  await removeTemp(home);
});

describe("parseDesktopPort", () => {
  test("menerima angka port yang sah termasuk batas dan spasi", () => {
    expect(parseDesktopPort("1024")).toBe(1024);
    expect(parseDesktopPort("65535")).toBe(65535);
    expect(parseDesktopPort(" 41234\n")).toBe(41234);
  });

  test("mengabaikan isi rusak dan di luar rentang", () => {
    expect(parseDesktopPort("")).toBeUndefined();
    expect(parseDesktopPort("   ")).toBeUndefined();
    expect(parseDesktopPort("1023")).toBeUndefined();
    expect(parseDesktopPort("65536")).toBeUndefined();
    expect(parseDesktopPort("0")).toBeUndefined();
    expect(parseDesktopPort("-3000")).toBeUndefined();
    expect(parseDesktopPort("3000.5")).toBeUndefined();
    expect(parseDesktopPort("3000abc")).toBeUndefined();
    expect(parseDesktopPort("abc")).toBeUndefined();
    expect(parseDesktopPort(null)).toBeUndefined();
    expect(parseDesktopPort(undefined)).toBeUndefined();
  });
});

describe("loadDesktopPort / saveDesktopPort", () => {
  const env = (): Record<string, string> => ({ JEJAK_HOME: home });

  test("menyimpan lalu membaca kembali port di JEJAK_HOME", async () => {
    expect(desktopPortPath(env())).toBe(join(home, DESKTOP_PORT_FILENAME));
    await saveDesktopPort(43210, env());
    expect((await readFile(desktopPortPath(env()), "utf8")).trim()).toBe("43210");
    expect(await loadDesktopPort(env())).toBe(43210);
  });

  test("berkas hilang atau isinya rusak dianggap tidak ada", async () => {
    expect(await loadDesktopPort(env())).toBeUndefined();
    await writeFile(desktopPortPath(env()), "bukan-port", "utf8");
    expect(await loadDesktopPort(env())).toBeUndefined();
    await writeFile(desktopPortPath(env()), "80", "utf8");
    expect(await loadDesktopPort(env())).toBeUndefined();
  });

  test("gagal tulis tidak melempar galat", async () => {
    const path = join(home, "berkas-biasa");
    await writeFile(path, "isi", "utf8");
    // JEJAK_HOME menunjuk berkas, bukan folder: membuat folder/berkas gagal.
    await expect(saveDesktopPort(43210, { JEJAK_HOME: path })).resolves.toBeUndefined();
    expect(await loadDesktopPort({ JEJAK_HOME: path })).toBeUndefined();
  });

  test("port di luar rentang tidak ditulis", async () => {
    await saveDesktopPort(80, env());
    expect(await loadDesktopPort(env())).toBeUndefined();
    await saveDesktopPort(0, env());
    expect(await loadDesktopPort(env())).toBeUndefined();
  });
});

describe("isAddressInUseError", () => {
  test("mengenali kode, pesan, dan cause", () => {
    expect(isAddressInUseError(Object.assign(new Error("x"), { code: "EADDRINUSE" }))).toBe(true);
    expect(isAddressInUseError(new Error("Failed to start server. Is port 1 in use? EADDRINUSE"))).toBe(true);
    expect(isAddressInUseError(new Error("lain", { cause: { code: "EADDRINUSE" } }))).toBe(true);
    expect(isAddressInUseError(new Error("bukan"))).toBe(false);
    expect(isAddressInUseError(undefined)).toBe(false);
  });
});

describe("waitForDesktopPort", () => {
  test("menunggu proses lama melepas port, lalu menyerah bila tetap dipakai", async () => {
    const lama = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response("lama") });
    const port = lama.port!;
    expect(await waitForDesktopPort("127.0.0.1", port, 150)).toBe(false);
    setTimeout(() => void lama.stop(true), 200);
    expect(await waitForDesktopPort("127.0.0.1", port, 5_000)).toBe(true);
  });
});
