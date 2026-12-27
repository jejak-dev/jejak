import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { h, render } from "preact";
import { TerminalTab } from "../src/client/components/TerminalTab";
import type { ApiClient } from "../src/client/lib/api";
import type { TerminalSocket, TerminalSocketOptions } from "../src/client/lib/terminal-socket";
import type { TerminalEngine } from "../src/client/lib/xterm-engine";
import { asElement, FakeNode, findAll, fire, installDom } from "./helpers/dom";

let bersihkan: (() => void) | undefined;
let pulihkanLocation: (() => void) | undefined;

beforeAll(() => {
  bersihkan = installDom();
  const globals = globalThis as Record<string, unknown>;
  const sebelumnya = globals["location"];
  globals["location"] = { protocol: "http:", host: "localhost:7777" };
  pulihkanLocation = () => {
    globals["location"] = sebelumnya;
  };
  // Komponen memasang ResizeObserver; di DOM tiruan cukup stub kosong.
  globals["ResizeObserver"] = class {
    observe(): void {}
    disconnect(): void {}
  };
});

afterAll(() => {
  bersihkan?.();
  pulihkanLocation?.();
});

/* ---------- Bantuan ---------- */

interface EngineLog {
  writes: Uint8Array[];
  dones: Array<() => void>;
  resets: number;
  fits: number;
  focuses: number;
  disposed: number;
  data: Array<(text: string) => void>;
}

function enginePalsu(): { factory: (container: HTMLElement) => Promise<TerminalEngine>; log: EngineLog } {
  const log: EngineLog = { writes: [], dones: [], resets: 0, fits: 0, focuses: 0, disposed: 0, data: [] };
  const engine: TerminalEngine = {
    cols: 100,
    rows: 28,
    write(bytes, done) {
      log.writes.push(bytes);
      if (done !== undefined) log.dones.push(done);
    },
    reset() {
      log.resets += 1;
    },
    fit() {
      log.fits += 1;
    },
    focus() {
      log.focuses += 1;
    },
    onData(cb) {
      log.data.push(cb);
    },
    dispose() {
      log.disposed += 1;
    },
  };
  return { factory: async () => engine, log };
}

interface SocketLog {
  options: TerminalSocketOptions[];
  inputs: string[];
  resizes: Array<[number, number]>;
  closed: number;
}

function connectPalsu(): { connect: (options: TerminalSocketOptions) => TerminalSocket; log: SocketLog } {
  const log: SocketLog = { options: [], inputs: [], resizes: [], closed: 0 };
  return {
    log,
    connect(options) {
      log.options.push(options);
      return {
        sendInput(text) {
          log.inputs.push(text);
        },
        resize(cols, rows) {
          log.resizes.push([cols, rows]);
        },
        close() {
          log.closed += 1;
        },
      };
    },
  };
}

function apiPalsu() {
  const calls: string[] = [];
  const api = {
    createTerminal: async () => {
      calls.push("create");
      return { id: "t1" };
    },
    closeTerminal: async () => {
      calls.push("close");
    },
    getFeatures: async () => ({ terminal: { enabled: true, locked: false } }),
  } as unknown as ApiClient;
  return { api, calls };
}

function tombol(root: FakeNode): FakeNode[] {
  return findAll(root, (node) => node.localName === "button");
}

function teksTombol(root: FakeNode, teks: string): FakeNode | undefined {
  return tombol(root).find((node) => node.textContent.trim() === teks);
}

/** Tunggu sampai kondisi benar; gagal setelah ±2 detik. */
async function tunggu(kondisi: () => boolean): Promise<void> {
  const batas = Date.now() + 2000;
  while (!kondisi()) {
    if (Date.now() > batas) throw new Error("kondisi tidak tercapai");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

function pasang(props: Record<string, unknown>): { root: FakeNode; lepas: () => void } {
  const root = asElement(new FakeNode("div"));
  render(h(TerminalTab, props as never), root as unknown as HTMLElement);
  return { root, lepas: () => render(null, root as unknown as HTMLElement) };
}

/* ---------- Tes ---------- */

describe("TerminalTab dengan mesin xterm", () => {
  test("buka otomatis: createTerminal memakai ukuran mesin, connect ke URL soket", async () => {
    const { api, calls } = apiPalsu();
    const { factory, log: engineLog } = enginePalsu();
    const { connect, log: socketLog } = connectPalsu();
    const { lepas } = pasang({ api, cwd: "/tmp/proyek", engineFactory: factory, connect });

    await tunggu(() => socketLog.options.length === 1);
    expect(calls.filter((c) => c === "create")).toHaveLength(1);
    expect(socketLog.options[0]?.url).toBe("ws://localhost:7777/api/terminal/t1/ws");
    expect(engineLog.fits).toBeGreaterThan(0);
    lepas();
  });

  test("onOutput menulis ke mesin, onReset mereset layar", async () => {
    const { api } = apiPalsu();
    const { factory, log: engineLog } = enginePalsu();
    const { connect, log: socketLog } = connectPalsu();
    const { lepas } = pasang({ api, cwd: "/tmp/proyek", engineFactory: factory, connect });

    await tunggu(() => socketLog.options.length === 1);
    const options = socketLog.options[0] as TerminalSocketOptions;
    options.onOutput(new Uint8Array([104, 105]), false);
    options.onReset();
    expect(engineLog.writes).toHaveLength(1);
    expect(engineLog.resets).toBe(1);
    lepas();
  });

  test("jawaban xterm atas riwayat yang diputar ulang tidak sampai ke shell", async () => {
    const { api } = apiPalsu();
    const { factory, log: engineLog } = enginePalsu();
    const { connect, log: socketLog } = connectPalsu();
    const { lepas } = pasang({ api, cwd: "/tmp/proyek", engineFactory: factory, connect });

    await tunggu(() => socketLog.options.length === 1);
    const options = socketLog.options[0] as TerminalSocketOptions;
    const ketik = (text: string): void => engineLog.data.forEach((cb) => cb(text));
    options.onOutput(new Uint8Array([1]), true);
    ketik("\x1b[2;1R");
    expect(socketLog.inputs).toEqual([]);
    engineLog.dones.forEach((done) => done());
    ketik("ls");
    options.onOutput(new Uint8Array([2]), false);
    ketik("\x1b[3;1R");
    expect(socketLog.inputs).toEqual(["ls", "\x1b[3;1R"]);
    lepas();
  });

  test("onExit menampilkan status Selesai", async () => {
    const { api } = apiPalsu();
    const { factory } = enginePalsu();
    const { connect, log: socketLog } = connectPalsu();
    const { root, lepas } = pasang({ api, cwd: "/tmp/proyek", engineFactory: factory, connect });

    await tunggu(() => socketLog.options.length === 1);
    socketLog.options[0]?.onExit(0);
    await tunggu(() => root.textContent.includes("Selesai"));
    expect(root.textContent).toContain("Selesai");
    lepas();
  });

  test("onStatus terputus menampilkan Menyambung ulang", async () => {
    const { api } = apiPalsu();
    const { factory } = enginePalsu();
    const { connect, log: socketLog } = connectPalsu();
    const { root, lepas } = pasang({ api, cwd: "/tmp/proyek", engineFactory: factory, connect });

    await tunggu(() => socketLog.options.length === 1);
    socketLog.options[0]?.onStatus?.("terputus");
    await tunggu(() => root.textContent.includes("Menyambung ulang"));
    expect(root.textContent).toContain("Menyambung ulang");
    lepas();
  });

  test("klik Ctrl+C mengirim \\x03 lewat soket", async () => {
    const { api } = apiPalsu();
    const { factory } = enginePalsu();
    const { connect, log: socketLog } = connectPalsu();
    const { root, lepas } = pasang({ api, cwd: "/tmp/proyek", engineFactory: factory, connect });

    await tunggu(() => teksTombol(root, "Ctrl+C") !== undefined);
    const tombolCtrlC = teksTombol(root, "Ctrl+C") as FakeNode;
    fire(tombolCtrlC, "click");
    expect(socketLog.inputs).toEqual(["\x03"]);
    lepas();
  });

  test("unmount menutup soket dan membuang mesin tanpa DELETE", async () => {
    const { api, calls } = apiPalsu();
    const { factory, log: engineLog } = enginePalsu();
    const { connect, log: socketLog } = connectPalsu();
    const { lepas } = pasang({ api, cwd: "/tmp/proyek", engineFactory: factory, connect });

    await tunggu(() => socketLog.options.length === 1);
    lepas();
    expect(socketLog.closed).toBe(1);
    expect(engineLog.disposed).toBe(1);
    expect(calls).not.toContain("close");
  });

});

/** API yang meniru server: satu terminal per slot, `fresh` membuat id baru. */
function apiSlot(options: { exited?: boolean } = {}) {
  const owners: unknown[] = [];
  const closed: string[] = [];
  const hidup = new Map<string, string>();
  let nomor = 0;
  const api = {
    createTerminal: async (
      _cwd: string,
      _size: unknown,
      owner: { sessionId: string; slot: number; fresh?: boolean },
    ) => {
      owners.push(owner);
      const kunci = `${owner.sessionId}:${owner.slot}`;
      if (owner.fresh === true || !hidup.has(kunci)) hidup.set(kunci, `t${++nomor}`);
      return { id: hidup.get(kunci)!, exited: options.exited === true && owner.fresh !== true };
    },
    listTerminals: async () => [...hidup.values()].map((id) => ({ id })),
    closeTerminal: async (id: string) => {
      closed.push(id);
    },
  } as unknown as ApiClient;
  return { api, owners, closed, hidup };
}

/** Janji yang diselesaikan dari luar, untuk menguji balapan. */
function tertunda<T>(): { janji: Promise<T>; selesai: (nilai: T) => void } {
  let selesai!: (nilai: T) => void;
  const janji = new Promise<T>((resolve) => (selesai = resolve));
  return { janji, selesai };
}

function siapkan(api: ApiClient, props: Record<string, unknown> = {}) {
  const engine = enginePalsu();
  const socket = connectPalsu();
  const view = pasang({
    api,
    cwd: "/tmp/proyek",
    sessionId: "s1",
    engineFactory: engine.factory,
    connect: socket.connect,
    ...props,
  });
  return { ...view, engine: engine.log, socket: socket.log };
}

describe("TerminalTab: shell bertahan", () => {
  test("pasang ulang memakai id yang sama", async () => {
    const { api, owners } = apiSlot();
    const satu = siapkan(api);
    await tunggu(() => satu.socket.options.length === 1);
    satu.lepas();
    const dua = siapkan(api);
    await tunggu(() => dua.socket.options.length === 1);
    expect(dua.socket.options[0]?.url).toBe(satu.socket.options[0]!.url);
    expect(owners).toEqual([
      { sessionId: "s1", slot: 1 },
      { sessionId: "s1", slot: 1 },
    ]);
    dua.lepas();
  });

  test("terminal selesai tampil Selesai; Buka lagi memakai fresh", async () => {
    const { api, owners } = apiSlot({ exited: true });
    const view = siapkan(api);
    await tunggu(() => teksTombol(view.root, "Buka lagi") !== undefined);
    expect(view.root.textContent).toContain("Selesai");
    expect(view.socket.options).toHaveLength(1);
    fire(teksTombol(view.root, "Buka lagi")!, "click");
    await tunggu(() => view.socket.options.length === 2);
    expect(owners[1]).toEqual({ sessionId: "s1", slot: 1, fresh: true });
    expect(view.socket.options[1]?.url).toContain("/t2/");
    view.lepas();
  });

  test("tombol Tutup tetap DELETE", async () => {
    const { api, closed } = apiSlot();
    const view = siapkan(api);
    await tunggu(() => teksTombol(view.root, "Tutup") !== undefined && view.socket.options.length === 1);
    fire(teksTombol(view.root, "Tutup")!, "click");
    await tunggu(() => closed.length === 1);
    expect(closed).toEqual(["t1"]);
    view.lepas();
  });

  test("galat tidak-ditemukan menampilkan Selesai, bukan Aktif", async () => {
    const { api } = apiSlot();
    const view = siapkan(api);
    await tunggu(() => view.socket.options.length === 1);
    view.socket.options[0]!.onError("Terminal tidak ditemukan.", "tidak-ditemukan");
    await tunggu(() => teksTombol(view.root, "Buka lagi") !== undefined);
    expect(view.root.textContent).not.toContain("Aktif");
    view.lepas();
  });

  test("server dimulai ulang: putus dan id hilang dari daftar menjadi Selesai", async () => {
    const { api, hidup } = apiSlot();
    const view = siapkan(api);
    await tunggu(() => view.socket.options.length === 1);
    hidup.clear();
    view.socket.options[0]!.onStatus?.("terputus");
    await tunggu(() => teksTombol(view.root, "Buka lagi") !== undefined);
    expect(view.socket.closed).toBe(1);
    view.lepas();
  });

  test("lepas selagi mesin dibuat: mesin dibuang, tak ada terminal atau soket", async () => {
    const { api, owners } = apiSlot();
    const mesin = tertunda<TerminalEngine>();
    const palsu = enginePalsu();
    let diminta = false;
    const view = siapkan(api, {
      engineFactory: () => {
        diminta = true;
        return mesin.janji;
      },
    });
    await tunggu(() => diminta);
    view.lepas();
    mesin.selesai(await palsu.factory(undefined as never));
    await mesin.janji;
    expect(palsu.log.disposed).toBe(1);
    expect(owners).toHaveLength(0);
    expect(view.socket.options).toHaveLength(0);
  });

  test("lepas selagi createTerminal menunggu: tak ada soket, tak ada DELETE", async () => {
    const { api, closed } = apiSlot();
    const buat = tertunda<{ id: string }>();
    let diminta = false;
    api.createTerminal = (() => {
      diminta = true;
      return buat.janji;
    }) as unknown as ApiClient["createTerminal"];
    const view = siapkan(api);
    await tunggu(() => diminta);
    view.lepas();
    buat.selesai({ id: "t1" });
    await buat.janji;
    expect(view.socket.options).toHaveLength(0);
    expect(view.engine.disposed).toBe(1);
    expect(closed).toEqual([]);
  });
});

describe("TerminalTab: tab tersembunyi", () => {
  test("tidak merebut fokus atau mengirim ukuran; tampil lagi fit, resize, fokus", async () => {
    const { api, owners } = apiSlot();
    const engine = enginePalsu();
    const socket = connectPalsu();
    const root = asElement(new FakeNode("div"));
    const gambar = (aktif: boolean): void => {
      const props = {
        api,
        cwd: "/tmp/proyek",
        sessionId: "s1",
        slot: 2,
        aktif,
        engineFactory: engine.factory,
        connect: socket.connect,
      };
      render(h(TerminalTab, props), root as unknown as HTMLElement);
    };
    gambar(false);
    await tunggu(() => socket.log.options.length === 1);
    expect(owners).toEqual([{ sessionId: "s1", slot: 2 }]);
    await tunggu(() => (root as unknown as FakeNode).textContent.includes("Aktif"));
    expect(engine.log.focuses).toBe(0);
    expect(socket.log.resizes).toEqual([]);
    const fits = engine.log.fits;

    gambar(true);
    await tunggu(() => engine.log.focuses > 0);
    expect(engine.log.fits).toBeGreaterThan(fits);
    expect(socket.log.resizes).toEqual([[100, 28]]);
    render(null, root as unknown as HTMLElement);
  });
});
