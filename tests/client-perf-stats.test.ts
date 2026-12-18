import { describe, expect, test } from "bun:test";
import { createApiClient } from "../src/client/lib/api";
import type { DesktopBridge } from "../src/client/lib/desktop";
import {
  PERF_HISTORY_MAX,
  PERF_INTERVAL_MS,
  PerfHistory,
  buildPerfChart,
  createPerfSource,
  formatCpu,
  formatMb,
  parsePerfStats,
  perfSourceLabel,
  perfTotal,
  startPerfPolling,
  webMemoryHigh,
  type PerfSnapshot,
  type PerfTimers,
  type PerfVisibility,
} from "../src/client/lib/perf-stats";

const DESKTOP_REPLY = {
  processes: [
    { role: "shell", pid: 1, memoryMb: 26.4, cpuPercent: 0.8, memorySource: "footprint" },
    { role: "server", pid: 2, memoryMb: 63.0, cpuPercent: 1.2, memorySource: "footprint" },
    { role: "web", pid: 3, memoryMb: 245.1, cpuPercent: 3.0, memorySource: "footprint" },
  ],
};

const SERVER_REPLY = {
  processes: [{ role: "server", pid: 9, memoryMb: 80.5, cpuPercent: null, memorySource: "rss" }],
};

function snapshot(at: number, web = 100): PerfSnapshot {
  return {
    at,
    source: "desktop",
    processes: [
      { role: "shell", pid: 1, memoryMb: 20, cpuPercent: 1, memorySource: "footprint" },
      { role: "web", pid: 3, memoryMb: web, cpuPercent: null, memorySource: "footprint" },
    ],
  };
}

describe("parsePerfStats", () => {
  test("balasan sah diurai berurutan cangkang, server, tampilan", () => {
    const parsed = parsePerfStats(
      { processes: [DESKTOP_REPLY.processes[2], DESKTOP_REPLY.processes[0], DESKTOP_REPLY.processes[1]] },
      "footprint",
    );
    expect(parsed?.map((entry) => entry.role)).toEqual(["shell", "server", "web"]);
    expect(parsed?.[2]).toEqual({
      role: "web",
      pid: 3,
      memoryMb: 245.1,
      cpuPercent: 3,
      memorySource: "footprint",
    });
  });

  test("angka negatif, NaN, role tak dikenal, dan pid tak sah dibuang", () => {
    const parsed = parsePerfStats(
      {
        processes: [
          { role: "shell", pid: 1, memoryMb: -5, cpuPercent: 1 },
          { role: "server", pid: 2, memoryMb: Number.NaN, cpuPercent: 1 },
          { role: "gpu", pid: 4, memoryMb: 10, cpuPercent: 1 },
          { role: "web", pid: 0, memoryMb: 10, cpuPercent: 1 },
          { role: "web", pid: 3, memoryMb: 12, cpuPercent: -1 },
          { role: "web", pid: 5, memoryMb: 99, cpuPercent: 1 },
          "rusak",
        ],
      },
      "footprint",
    );
    // CPU negatif menjadi null; role ganda memakai yang pertama.
    expect(parsed).toEqual([
      { role: "web", pid: 3, memoryMb: 12, cpuPercent: null, memorySource: "footprint" },
    ]);
  });

  test("cpuPercent null atau tak ada menjadi null; sumber memori bawaan dipakai", () => {
    const parsed = parsePerfStats(
      { processes: [{ role: "server", pid: 2, memoryMb: 1 }] },
      "rss",
    );
    expect(parsed).toEqual([
      { role: "server", pid: 2, memoryMb: 1, cpuPercent: null, memorySource: "rss" },
    ]);
  });

  test("bentuk asing menghasilkan undefined", () => {
    expect(parsePerfStats(null, "rss")).toBeUndefined();
    expect(parsePerfStats({}, "rss")).toBeUndefined();
    expect(parsePerfStats({ processes: "x" }, "rss")).toBeUndefined();
    expect(parsePerfStats([], "rss")).toBeUndefined();
  });
});

describe("ringkasan", () => {
  test("total memori dan CPU", () => {
    const parsed = parsePerfStats(DESKTOP_REPLY, "footprint")!;
    expect(perfTotal(parsed)).toEqual({ memoryMb: 334.5, cpuPercent: 5 });
    expect(perfTotal(parsePerfStats(SERVER_REPLY, "rss")!)).toEqual({
      memoryMb: 80.5,
      cpuPercent: null,
    });
  });

  test("format angka memakai koma desimal", () => {
    expect(formatMb(245.1)).toBe("245,1 MB");
    expect(formatMb(63)).toBe("63,0 MB");
    expect(formatCpu(120.25)).toBe("120,3%");
    expect(formatCpu(null)).toBe("–");
  });

  test("label sumber dan saran muat ulang di atas 600 MB", () => {
    expect(perfSourceLabel(parsePerfStats(DESKTOP_REPLY, "footprint")!)).toBe("footprint macOS");
    expect(perfSourceLabel(parsePerfStats(SERVER_REPLY, "rss")!)).toBe("RSS server");
    expect(webMemoryHigh(snapshot(0, 600).processes)).toBe(false);
    expect(webMemoryHigh(snapshot(0, 600.1).processes)).toBe(true);
    expect(webMemoryHigh(parsePerfStats(SERVER_REPLY, "rss")!)).toBe(false);
  });
});

describe("PerfHistory", () => {
  test("bawaan 720 sampel tiap 5 detik (1 jam)", () => {
    expect(PERF_HISTORY_MAX).toBe(720);
    expect(PERF_INTERVAL_MS).toBe(5000);
    expect((PERF_HISTORY_MAX * PERF_INTERVAL_MS) / 60_000).toBe(60);
    expect(new PerfHistory().capacity).toBe(720);
  });

  test("ring membuang sampel tertua", () => {
    const history = new PerfHistory(3);
    for (let i = 1; i <= 5; i += 1) history.push(snapshot(i));
    expect(history.length).toBe(3);
    expect(history.samples().map((item) => item.at)).toEqual([3, 4, 5]);
    expect(history.latest()?.at).toBe(5);
  });

  test("riwayat penuh 720 tetap 720 setelah sampel ke-721", () => {
    const history = new PerfHistory();
    for (let i = 0; i < 721; i += 1) history.push(snapshot(i));
    expect(history.length).toBe(720);
    expect(history.samples()[0]?.at).toBe(1);
  });

  test("pelanggan diberi tahu dan clear mengosongkan", () => {
    const history = new PerfHistory(2);
    let calls = 0;
    const off = history.subscribe(() => {
      calls += 1;
    });
    history.push(snapshot(1));
    history.clear();
    off();
    history.push(snapshot(2));
    expect(calls).toBe(2);
    expect(history.samples().map((item) => item.at)).toEqual([2]);
  });
});

describe("createPerfSource", () => {
  test("jembatan desktop_stats dipakai bila berhasil", async () => {
    const calls: string[] = [];
    const bridge: DesktopBridge = {
      invoke: async <T,>(cmd: string): Promise<T> => {
        calls.push(cmd);
        return DESKTOP_REPLY as T;
      },
    };
    let server = 0;
    const source = createPerfSource({
      bridge,
      fetchServer: async () => {
        server += 1;
        return SERVER_REPLY;
      },
      now: () => 42,
    });
    expect(source.kind()).toBeUndefined();
    const first = await source.sample();
    expect(first.source).toBe("desktop");
    expect(first.at).toBe(42);
    expect(first.processes).toHaveLength(3);
    await source.sample();
    expect(calls).toEqual(["desktop_stats", "desktop_stats"]);
    expect(server).toBe(0);
    expect(source.kind()).toBe("desktop");
  });

  test("jembatan menolak (Tauri Windows): server dipakai untuk seterusnya", async () => {
    let bridgeCalls = 0;
    const bridge: DesktopBridge = {
      invoke: async () => {
        bridgeCalls += 1;
        throw new Error("perintah tak dikenal: desktop_stats");
      },
    };
    const source = createPerfSource({ bridge, fetchServer: async () => SERVER_REPLY });
    const first = await source.sample();
    expect(first.source).toBe("server");
    expect(first.processes[0]?.memorySource).toBe("rss");
    await source.sample();
    await source.sample();
    expect(bridgeCalls).toBe(1);
    expect(source.kind()).toBe("server");
  });

  test("balasan jembatan tak dikenal juga jatuh ke server", async () => {
    const bridge: DesktopBridge = { invoke: async <T,>() => ({ ok: true }) as T };
    const source = createPerfSource({ bridge, fetchServer: async () => SERVER_REPLY });
    expect((await source.sample()).source).toBe("server");
  });

  test("tanpa jembatan (peramban/PWA) langsung server; balasan rusak melempar", async () => {
    const source = createPerfSource({ fetchServer: async () => ({ nope: 1 }) });
    expect(source.kind()).toBe("server");
    await expect(source.sample()).rejects.toThrow("tidak dikenal");
  });

  test("klien API memanggil GET /api/system/stats", async () => {
    const urls: string[] = [];
    const api = createApiClient({
      fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
        urls.push(`${init?.method ?? "GET"} ${String(input)}`);
        return new Response(JSON.stringify(SERVER_REPLY), {
          headers: { "content-type": "application/json" },
        });
      }) as typeof fetch,
    });
    const source = createPerfSource({ fetchServer: () => api.getSystemStats() });
    const result = await source.sample();
    expect(urls).toEqual(["GET /api/system/stats"]);
    expect(result.processes[0]?.memoryMb).toBe(80.5);
  });
});

/** Timer manual: `run()` menjalankan semua timer yang terjadwal. */
function manualTimers(): PerfTimers & { pending(): number; run(): void; delays: number[] } {
  const queue = new Map<number, () => void>();
  const delays: number[] = [];
  let next = 1;
  return {
    delays,
    set(fn, ms) {
      const id = next;
      next += 1;
      queue.set(id, fn);
      delays.push(ms);
      return id;
    },
    clear(handle) {
      queue.delete(handle as number);
    },
    pending: () => queue.size,
    run() {
      const fns = [...queue.values()];
      queue.clear();
      for (const fn of fns) fn();
    },
  };
}

function fakeVisibility(): PerfVisibility & { set(state: string): void } {
  const listeners = new Set<() => void>();
  let state = "visible";
  return {
    get visibilityState() {
      return state;
    },
    addEventListener: (_type, fn) => listeners.add(fn),
    removeEventListener: (_type, fn) => listeners.delete(fn),
    set(value) {
      state = value;
      for (const fn of listeners) fn();
    },
  };
}

const tickAsync = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("startPerfPolling", () => {
  test("sampel segera lalu tiap 5 detik; berhenti saat halaman tersembunyi", async () => {
    const timers = manualTimers();
    const visibility = fakeVisibility();
    let samples = 0;
    const got: number[] = [];
    const stop = startPerfPolling({
      sample: async () => snapshot(++samples),
      onSample: (s) => got.push(s.at),
      timers,
      visibility,
    });
    await tickAsync();
    expect(got).toEqual([1]);
    expect(timers.pending()).toBe(1);
    expect(timers.delays).toEqual([5000]);

    timers.run();
    await tickAsync();
    expect(got).toEqual([1, 2]);

    visibility.set("hidden");
    expect(timers.pending()).toBe(0);
    await tickAsync();
    expect(got).toEqual([1, 2]);

    visibility.set("visible");
    await tickAsync();
    expect(got).toEqual([1, 2, 3]);
    expect(timers.pending()).toBe(1);

    stop();
    expect(timers.pending()).toBe(0);
    visibility.set("hidden");
    visibility.set("visible");
    await tickAsync();
    expect(got).toEqual([1, 2, 3]);
  });

  test("tidak mengambil sampel bila mulai saat tersembunyi; galat dilaporkan dan polling lanjut", async () => {
    const timers = manualTimers();
    const visibility = fakeVisibility();
    visibility.set("hidden");
    let calls = 0;
    const errors: unknown[] = [];
    const stop = startPerfPolling({
      sample: async () => {
        calls += 1;
        throw new Error("putus");
      },
      onSample: () => {},
      onError: (error) => errors.push(error),
      timers,
      visibility,
    });
    await tickAsync();
    expect(calls).toBe(0);
    visibility.set("visible");
    await tickAsync();
    expect(calls).toBe(1);
    expect(errors).toHaveLength(1);
    expect(timers.pending()).toBe(1);
    stop();
  });
});

describe("buildPerfChart", () => {
  test("titik per proses dari tertua ke terbaru dengan skala ke memori terbesar", () => {
    const chart = buildPerfChart([snapshot(1, 100), snapshot(2, 200)], 100, 50);
    expect(chart.maxMb).toBe(200);
    expect(chart.series.map((s) => s.role)).toEqual(["shell", "web"]);
    expect(chart.series[0]?.points).toBe("0,45 100,45");
    expect(chart.series[1]?.points).toBe("0,25 100,0");
  });

  test("riwayat kosong tanpa garis; proses hilang dilewati", () => {
    const kosong = buildPerfChart([], 100, 50);
    expect(kosong.series).toEqual([]);
    expect(kosong.maxMb).toBe(0);
    const tanpaWeb: PerfSnapshot = { ...snapshot(2), processes: [snapshot(2).processes[0]!] };
    const chart = buildPerfChart([snapshot(1, 40), tanpaWeb, snapshot(3, 40)], 100, 40);
    expect(chart.series.find((s) => s.role === "web")?.points).toBe("0,0 100,0");
  });

  test("ruang atas menurunkan garis puncak tanpa mengubah angka puncak", () => {
    const chart = buildPerfChart([snapshot(1, 100), snapshot(2, 100)], 100, 50, 1.25);
    expect(chart.maxMb).toBe(100);
    // Puncak 100 MB pada skala 125 MB: 20% dari atas.
    expect(chart.series.find((s) => s.role === "web")?.points).toBe("0,10 100,10");
  });
});
