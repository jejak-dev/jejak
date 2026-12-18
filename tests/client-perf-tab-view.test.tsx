import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { h } from "preact";
import { PerfTab } from "../src/client/components/PerfTab";
import type { DesktopBridge } from "../src/client/lib/desktop";
import { PerfHistory, type PerfTimers, type PerfVisibility } from "../src/client/lib/perf-stats";
import { find, findAll, fire, flushEffects, installDom, mount, type FakeNode } from "./helpers/dom";

let bersihkan: () => void;
beforeAll(() => {
  bersihkan = installDom();
});
afterAll(() => bersihkan());

const kelas = (nama: string) => (node: FakeNode) => node.className.split(" ").includes(nama);
const tag = (nama: string) => (node: FakeNode) => node.localName === nama;
const baris = (root: FakeNode, role: string) =>
  find(root, (node) => node.getAttribute("data-role") === role);

/** Timer manual supaya tes tidak menunggu 5 detik. */
function manualTimers(): PerfTimers & { run(): void } {
  const queue = new Map<number, () => void>();
  let next = 1;
  return {
    set(fn) {
      const id = next;
      next += 1;
      queue.set(id, fn);
      return id;
    },
    clear(handle) {
      queue.delete(handle as number);
    },
    run() {
      const fns = [...queue.values()];
      queue.clear();
      for (const fn of fns) fn();
    },
  };
}

const visible: PerfVisibility = {
  visibilityState: "visible",
  addEventListener() {},
  removeEventListener() {},
};

function desktopReply(webMb: number, cpu: number | null) {
  return {
    processes: [
      { role: "shell", pid: 11, memoryMb: 26.4, cpuPercent: cpu, memorySource: "footprint" },
      { role: "server", pid: 12, memoryMb: 63, cpuPercent: cpu, memorySource: "footprint" },
      { role: "web", pid: 13, memoryMb: webMb, cpuPercent: cpu, memorySource: "footprint" },
    ],
  };
}

const serverApi = {
  getSystemStats: async () => ({
    processes: [{ role: "server", pid: 9, memoryMb: 80.5, cpuPercent: 2.5, memorySource: "rss" }],
  }),
};

describe("PerfTab", () => {
  test("jembatan desktop: baris Cangkang, Server, Tampilan, Total, grafik, dan sumber", async () => {
    const replies = [desktopReply(245.1, null), desktopReply(250, 1.5)];
    const calls: string[] = [];
    const bridge: DesktopBridge = {
      invoke: async <T,>(cmd: string): Promise<T> => {
        calls.push(cmd);
        return (replies.shift() ?? desktopReply(250, 1.5)) as T;
      },
    };
    const timers = manualTimers();
    let serverCalls = 0;
    const api = {
      getSystemStats: async () => {
        serverCalls += 1;
        return {};
      },
    };
    const root = mount(
      h(PerfTab, { api, active: true, bridge, history: new PerfHistory(), visibility: visible, timers }),
    );
    await flushEffects();

    expect(baris(root, "shell")?.textContent).toBe("Cangkang26,4 MB–");
    expect(baris(root, "server")?.textContent).toBe("Server63,0 MB–");
    expect(baris(root, "web")?.textContent).toBe("Tampilan245,1 MB–");
    expect(find(root, kelas("jk-perf-total"))?.textContent).toBe("Total334,5 MB–");
    expect(find(root, kelas("jk-perf-source"))?.textContent).toBe("Sumber: footprint macOS");
    // Satu sampel belum cukup untuk garis.
    expect(findAll(root, tag("polyline"))).toHaveLength(0);
    expect(find(root, kelas("jk-perf-chart-empty"))?.textContent).toContain("sampel kedua");
    expect(find(root, kelas("jk-perf-warn"))).toBeUndefined();

    // Sampel kedua: CPU terisi dan grafik punya dua titik per garis.
    timers.run();
    await flushEffects();
    expect(baris(root, "web")?.textContent).toBe("Tampilan250,0 MB1,5%");
    expect(find(root, kelas("jk-perf-total"))?.textContent).toBe("Total339,4 MB4,5%");
    expect(findAll(root, tag("polyline"))).toHaveLength(3);
    expect(find(root, kelas("jk-perf-chart-empty"))).toBeUndefined();
    const garisWeb = find(root, (node) => node.localName === "polyline" && kelas("jk-perf-web")(node));
    expect(garisWeb?.getAttribute("points")?.split(" ")).toHaveLength(2);
    expect(calls).toEqual(["desktop_stats", "desktop_stats"]);
    expect(serverCalls).toBe(0);
  });

  test("jembatan menolak: memakai endpoint server dan menyebut RSS server", async () => {
    const bridge: DesktopBridge = {
      invoke: async () => {
        throw new Error("perintah tak dikenal: desktop_stats");
      },
    };
    const root = mount(
      h(PerfTab, {
        api: serverApi,
        active: true,
        bridge,
        history: new PerfHistory(),
        visibility: visible,
        timers: manualTimers(),
      }),
    );
    await flushEffects();
    expect(baris(root, "server")?.textContent).toBe("Server80,5 MB2,5%");
    expect(baris(root, "web")).toBeUndefined();
    expect(find(root, kelas("jk-perf-source"))?.textContent).toContain("Sumber: RSS server");
    expect(find(root, kelas("jk-perf-source"))?.textContent).toContain("Hanya proses server");
  });

  test("Tampilan di atas 600 MB memunculkan saran dan tombol muat ulang", async () => {
    const bridge: DesktopBridge = { invoke: async <T,>() => desktopReply(713.4, 3) as T };
    let reloads = 0;
    const root = mount(
      h(PerfTab, {
        api: serverApi,
        active: true,
        bridge,
        history: new PerfHistory(),
        visibility: visible,
        timers: manualTimers(),
        onReload: () => {
          reloads += 1;
        },
      }),
    );
    await flushEffects();
    const saran = find(root, kelas("jk-perf-warn"));
    expect(saran?.textContent).toContain("713,4 MB");
    const tombol = find(saran!, tag("button"))!;
    expect(tombol.textContent).toBe("Muat ulang tampilan");
    fire(tombol, "click");
    expect(reloads).toBe(1);
  });

  test("tab tidak aktif tidak mengambil sampel", async () => {
    let calls = 0;
    const bridge: DesktopBridge = {
      invoke: async <T,>() => {
        calls += 1;
        return desktopReply(100, null) as T;
      },
    };
    const root = mount(
      h(PerfTab, {
        api: serverApi,
        active: false,
        bridge,
        history: new PerfHistory(),
        visibility: visible,
        timers: manualTimers(),
      }),
    );
    await flushEffects();
    expect(calls).toBe(0);
    expect(root.textContent).toContain("Mengambil data kinerja");
  });

  test("halaman tersembunyi: tidak mengambil sampel", async () => {
    let calls = 0;
    const api = {
      getSystemStats: async () => {
        calls += 1;
        return serverApi.getSystemStats();
      },
    };
    const hidden: PerfVisibility = { ...visible, visibilityState: "hidden" };
    mount(
      h(PerfTab, {
        api,
        active: true,
        bridge: null,
        history: new PerfHistory(),
        visibility: hidden,
        timers: manualTimers(),
      }),
    );
    await flushEffects();
    expect(calls).toBe(0);
  });

  test("galat tanpa data menampilkan pesan galat", async () => {
    const api = {
      getSystemStats: async () => {
        throw new Error("tidak dapat terhubung ke server");
      },
    };
    const root = mount(
      h(PerfTab, {
        api,
        active: true,
        bridge: null,
        history: new PerfHistory(),
        visibility: visible,
        timers: manualTimers(),
      }),
    );
    await flushEffects();
    expect(find(root, kelas("jk-error-line"))?.textContent).toBe(
      "Gagal mengambil data kinerja: tidak dapat terhubung ke server",
    );
  });
});
