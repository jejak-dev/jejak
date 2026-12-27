import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../src/server";
import { SqliteAuditStore } from "../src/server/audit/audit-store";
import { FileFeatureStore } from "../src/server/features/feature-store";
import { ANDROID_UPGRADE_HEADER, maybeUpgradeAndroid } from "../src/server/routes/android";
import type { AndroidManager } from "../src/server/android/android-manager";
import { fakeManager, FakeSystem } from "./helpers/android-fake";
import { removeTemp } from "./helpers/temp";

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "jejak-android-"));
});
afterEach(async () => {
  await removeTemp(dir);
});

function setup(android?: AndroidManager) {
  const audit = new SqliteAuditStore(":memory:");
  const app = createApp({
    env: { MOCK: "true", JEJAK_HOME: join(dir, "home") },
    audit,
    features: new FileFeatureStore(":memory:"),
    ...(android === undefined ? {} : { android }),
  });
  const req = (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) =>
    app.handle(
      new Request(`http://127.0.0.1:3000${path}`, {
        method,
        headers: {
          host: "127.0.0.1:3000",
          ...(body === undefined ? {} : { "content-type": "application/json" }),
          ...headers,
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }),
    );
  return { req, audit };
}

const WS = "/api/android/ws?serial=emulator-5580";
const UPGRADE = { upgrade: "websocket" };

describe("rute Android", () => {
  test("semua rute 503 saat fitur mati", async () => {
    const { req } = setup();
    expect((await req("GET", "/api/android")).status).toBe(503);
    for (const path of ["avds/start", "avds/stop", "screenshot"]) {
      expect((await req("POST", `/api/android/${path}`, { serial: "x" })).status).toBe(503);
    }
    expect((await req("GET", WS, undefined, UPGRADE)).status).toBe(503);
  });

  test("daftar perangkat dan AVD", async () => {
    const { req } = setup(fakeManager());
    expect(await (await req("GET", "/api/android")).json()).toEqual({
      tools: { adb: true, scrcpy: "5.1", emulator: true },
      devices: [
        { serial: "emulator-5580", name: "Pixel Uji", kind: "emulator", state: "siap", avd: "Pixel_Uji", owned: false },
      ],
      avds: [{ name: "Pixel_Uji", serial: "emulator-5580" }, { name: "Lain" }],
    });
  });

  test("perangkat fisik memakai nama dagang dan ditandai tablet; dibaca sekali", async () => {
    const system = new FakeSystem();
    system.devices = "PAD1 device model:2405CRPFDG\nHP1 device model:SM_X1\nHP2 unauthorized\n";
    const labels: Record<string, string> = {
      PAD1: "Redmi Pad Pro\n\n\ntablet,nosdcard\n",
      HP1: "\n\n\ndefault\n",
    };
    let asked = 0;
    const exec = system.exec.bind(system);
    system.exec = async (command, ...rest) => {
      const output = command[3] === "shell" ? labels[command[2]!] : undefined;
      if (output === undefined || !command[4]!.includes("marketname")) return exec(command, ...rest);
      asked += 1;
      return { code: 0, stdout: new TextEncoder().encode(output), stderr: "" } as never;
    };
    const manager = fakeManager(system);
    await manager.overview();
    expect((await manager.overview()).devices).toEqual([
      { serial: "PAD1", name: "Redmi Pad Pro", kind: "fisik", state: "siap", tablet: true, owned: false },
      { serial: "HP1", name: "SM X1", kind: "fisik", state: "siap", owned: false },
      { serial: "HP2", name: "HP2", kind: "fisik", state: "belum-diizinkan", owned: false },
    ]);
    expect(asked).toBe(2);
  });

  test("nyalakan AVD: port bebas, siap sesudah boot, hanya milik sendiri yang dimatikan", async () => {
    const system = new FakeSystem();
    const manager = fakeManager(system);
    const { req, audit } = setup(manager);
    expect((await req("POST", "/api/android/avds/start", {})).status).toBe(400);
    expect((await req("POST", "/api/android/avds/start", { name: "Hantu" })).status).toBe(404);
    expect((await req("POST", "/api/android/avds/start", { name: "Pixel_Uji" })).status).toBe(409);
    expect((await req("POST", "/api/android/avds/start", { name: "Lain" })).status).toBe(202);
    const { command } = system.spawned[0]!;
    expect(command).toEqual([
      "/x/emulator", "-avd", "Lain", "-port", "5582",
      "-no-window", "-no-audio", "-no-boot-anim", "-gpu", "host",
    ]);
    expect((await req("POST", "/api/android/avds/start", { name: "Lain" })).status).toBe(409);

    system.devices += "emulator-5582 device model:x\n";
    system.booted = "";
    const listed = async () =>
      ((await (await req("GET", "/api/android")).json()) as { devices: Array<Record<string, unknown>> }).devices[1];
    expect(await listed()).toMatchObject({ state: "offline", owned: true, avd: "Lain" });
    system.booted = "1";
    expect(await listed()).toMatchObject({ state: "siap", owned: true });

    expect((await req("POST", "/api/android/avds/stop", { serial: "emulator-5580" })).status).toBe(409);
    expect((await req("POST", "/api/android/avds/stop", { serial: "emulator-5582" })).status).toBe(200);
    expect(system.commands.filter((entry) => entry.includes("kill"))).toEqual([
      ["/x/adb", "-s", "emulator-5582", "emu", "kill"],
    ]);
    expect(audit.list({ kind: "pengaturan", limit: 10 })).toHaveLength(2);
  });

  test("server berhenti hanya mematikan emulator milik Jejak", async () => {
    const system = new FakeSystem();
    const manager = fakeManager(system);
    await manager.overview();
    await manager.startAvd("Lain");
    manager.shutdownSync();
    expect(system.syncCommands).toEqual([["/x/adb", "-s", "emulator-5582", "emu", "kill"]]);
  });

  test("tangkapan layar", async () => {
    const system = new FakeSystem();
    const { req } = setup(fakeManager(system));
    const ok = await req("POST", "/api/android/screenshot", { serial: "emulator-5580" });
    expect(ok.headers.get("content-type")).toBe("image/png");
    expect(new Uint8Array(await ok.arrayBuffer())).toEqual(new Uint8Array(system.png));
    expect((await req("POST", "/api/android/screenshot", { serial: "lain" })).status).toBe(404);
    expect((await req("POST", "/api/android/screenshot", { serial: 1 })).status).toBe(400);
    system.devices = "emulator-5580 unauthorized\n";
    expect((await req("POST", "/api/android/screenshot", { serial: "emulator-5580" })).status).toBe(409);
  });

  test("websocket: origin, parameter, perangkat, lalu penanda upgrade", async () => {
    const { req } = setup(fakeManager());
    expect((await req("GET", WS, undefined, { ...UPGRADE, origin: "http://evil.example" })).status).toBe(403);
    expect((await req("GET", "/api/android/ws", undefined, UPGRADE)).status).toBe(400);
    expect((await req("GET", `${WS}&quality=ultra`, undefined, UPGRADE)).status).toBe(400);
    expect((await req("GET", WS)).status).toBe(426);
    expect((await req("GET", "/api/android/ws?serial=lain", undefined, UPGRADE)).status).toBe(404);
    const ok = await req("GET", WS, undefined, UPGRADE);
    expect(ok.status).toBe(204);
    expect(ok.headers.get(ANDROID_UPGRADE_HEADER)).not.toBeNull();
    let data = undefined as unknown;
    const upgraded = maybeUpgradeAndroid(new Request("http://x/"), ok, {
      upgrade: (_request, options) => {
        data = (options as { data: unknown }).data;
        return true;
      },
    });
    expect(upgraded).toBeUndefined();
    expect(data).toEqual({ kind: "android", serial: "emulator-5580", quality: "otomatis" });
  });

  test("fitur dinyalakan dan dimatikan lewat Pengaturan", async () => {
    const { req } = setup();
    const on = await req("PUT", "/api/features", { android: true });
    expect(((await on.json()) as Record<string, unknown>).android).toEqual({ enabled: true, locked: false });
    await req("PUT", "/api/features", { android: false });
    expect((await req("GET", "/api/android")).status).toBe(503);
  });
});
