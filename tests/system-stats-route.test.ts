import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../src/server";
import {
  createServerStatsSampler,
  systemRoutes,
  type ProcessProbe,
  type SystemStatsResponse,
} from "../src/server/routes/system";
import { removeTemp } from "./helpers/temp";

const MB = 1024 * 1024;
const HOST = { host: "127.0.0.1:3000" };

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "jejak-system-route-"));
});
afterEach(async () => {
  await removeTemp(dir);
});

function makeApp(auth = false): ReturnType<typeof createApp> {
  return createApp({
    providersPath: join(dir, "providers.json"),
    env: { MOCK: "true", JEJAK_HOME: join(dir, "home") },
    ...(auth ? { auth: { password: "sandi-uji-123", port: 3000 } } : {}),
  });
}

/** Probe tiruan: angka diatur manual per langkah. */
function fakeProbe(): ProcessProbe & {
  set(next: { rss?: number; cpu?: number; now?: number }): void;
} {
  let rss = 63 * MB;
  let cpu = 0;
  let now = 0;
  return {
    pid: 4242,
    rss: () => rss,
    cpuUsage: () => ({ user: cpu * 0.75, system: cpu * 0.25 }),
    now: () => now,
    set(next) {
      if (next.rss !== undefined) rss = next.rss;
      if (next.cpu !== undefined) cpu = next.cpu;
      if (next.now !== undefined) now = next.now;
    },
  };
}

describe("createServerStatsSampler", () => {
  test("sampel pertama cpuPercent null, berikutnya dari selisih cpuUsage", () => {
    const probe = fakeProbe();
    const sample = createServerStatsSampler(probe);
    probe.set({ cpu: 1_000_000, now: 10_000 });
    expect(sample()).toEqual({
      processes: [{ role: "server", pid: 4242, memoryMb: 63, cpuPercent: null, memorySource: "rss" }],
    });
    // 0,5 detik CPU dalam 5 detik dinding = 10%.
    probe.set({ cpu: 1_500_000, now: 15_000, rss: 70.04 * MB });
    const second = sample().processes[0];
    expect(second?.cpuPercent).toBe(10);
    expect(second?.memoryMb).toBe(70);
  });

  test("lebih dari satu inti boleh melewati 100", () => {
    const probe = fakeProbe();
    const sample = createServerStatsSampler(probe);
    probe.set({ cpu: 0, now: 0 });
    sample();
    probe.set({ cpu: 3_000_000, now: 2_000 });
    expect(sample().processes[0]?.cpuPercent).toBe(150);
  });

  test("waktu dinding tak maju atau CPU mundur menjadi null", () => {
    const probe = fakeProbe();
    const sample = createServerStatsSampler(probe);
    probe.set({ cpu: 5_000, now: 1_000 });
    sample();
    probe.set({ cpu: 6_000, now: 1_000 });
    expect(sample().processes[0]?.cpuPercent).toBeNull();
    probe.set({ cpu: 1_000, now: 2_000 });
    expect(sample().processes[0]?.cpuPercent).toBeNull();
    // Acuan baru tetap disimpan: sampel berikutnya kembali terhitung.
    probe.set({ cpu: 101_000, now: 3_000 });
    expect(sample().processes[0]?.cpuPercent).toBe(10);
  });
});

describe("GET /api/system/stats", () => {
  test("rute dengan probe tiruan mengembalikan bentuk balasan jembatan", async () => {
    const probe = fakeProbe();
    probe.set({ cpu: 0, now: 0 });
    const app = systemRoutes({ probe });
    const first = await app.handle(new Request("http://127.0.0.1:3000/api/system/stats"));
    expect(first.status).toBe(200);
    expect(((await first.json()) as SystemStatsResponse).processes[0]?.cpuPercent).toBeNull();
    probe.set({ cpu: 200_000, now: 1_000 });
    const second = await app.handle(new Request("http://127.0.0.1:3000/api/system/stats"));
    expect(((await second.json()) as SystemStatsResponse).processes[0]?.cpuPercent).toBe(20);
  });

  test("server nyata: hanya entri server dengan angka masuk akal", async () => {
    const app = makeApp();
    const get = () =>
      app.handle(new Request("http://127.0.0.1:3000/api/system/stats", { headers: HOST }));
    const res = await get();
    expect(res.status).toBe(200);
    const body = (await res.json()) as SystemStatsResponse;
    expect(body.processes).toHaveLength(1);
    const entry = body.processes[0]!;
    expect(entry.role).toBe("server");
    expect(entry.pid).toBe(process.pid);
    expect(entry.memorySource).toBe("rss");
    expect(entry.memoryMb).toBeGreaterThan(1);
    expect(entry.memoryMb).toBeLessThan(64 * 1024);
    expect(entry.cpuPercent).toBeNull();
    await new Promise((resolve) => setTimeout(resolve, 20));
    const next = ((await (await get()).json()) as SystemStatsResponse).processes[0]!;
    expect(typeof next.cpuPercent).toBe("number");
    expect(next.cpuPercent!).toBeGreaterThanOrEqual(0);
  });

  test("dengan auth aktif tanpa cookie menjawab 401", async () => {
    const res = await makeApp(true).handle(
      new Request("http://127.0.0.1:3000/api/system/stats", { headers: HOST }),
    );
    expect(res.status).toBe(401);
  });

  test("Host asing ditolak", async () => {
    const res = await makeApp().handle(
      new Request("http://127.0.0.1:3000/api/system/stats", { headers: { host: "evil.test" } }),
    );
    expect(res.status).toBe(403);
  });
});
