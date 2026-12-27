import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { h, render } from "preact";
import { Panel } from "../src/client/components/Panel";
import type { ApiClient, TerminalOwner } from "../src/client/lib/api";
import {
  readFileEdit,
  resetFileEditsForTest,
  unsavedKeys,
  writeFileEdit,
} from "../src/client/lib/file-edits";
import type { PaneLayout } from "../src/client/lib/pane-layout";
import type { PanelTab } from "../src/client/lib/panel-prefs";
import { asElement, FakeNode, findAll, fire, installDom } from "./helpers/dom";

let bersihkan: (() => void) | undefined;
let penyimpanan = new Map<string, string>();
let sebelumnya: PropertyDescriptor | undefined;

beforeAll(() => {
  bersihkan = installDom();
  // ConfirmDialog memeriksa `instanceof HTMLElement`.
  (globalThis as Record<string, unknown>)["HTMLElement"] ??= class {};
  // Modal mengunci gulir `body`.
  (document as unknown as { body?: unknown }).body ??= new FakeNode("body");
  sebelumnya = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (key: string) => penyimpanan.get(key) ?? null,
      setItem: (key: string, value: string) => void penyimpanan.set(key, value),
      removeItem: (key: string) => void penyimpanan.delete(key),
    },
  });
});

afterAll(() => {
  if (sebelumnya === undefined) delete (globalThis as { localStorage?: unknown }).localStorage;
  else Object.defineProperty(globalThis, "localStorage", sebelumnya);
  bersihkan?.();
});

beforeEach(() => {
  penyimpanan = new Map();
  resetFileEditsForTest();
});

let lepas: (() => void) | undefined;
afterEach(() => {
  lepas?.();
  lepas = undefined;
});

async function tunggu(kondisi: () => boolean): Promise<void> {
  const batas = Date.now() + 2000;
  while (!kondisi()) {
    if (Date.now() > batas) throw new Error("kondisi tidak tercapai");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

/** API tiruan: terminal dan peluncur yang menjawab; sisanya menunggu selamanya. */
function apiPanel() {
  const closed: string[] = [];
  const runs: Array<TerminalOwner | undefined> = [];
  const dikenal: Record<string, unknown> = {
    listTerminals: async () => [
      { id: "satu", sessionId: "s1", slot: 1 },
      { id: "dua", sessionId: "s1", slot: 2 },
      { id: "empat", sessionId: "s1", slot: 4 },
      { id: "sesi-lain", sessionId: "s2", slot: 1 },
      { id: "tanpa-pemilik" },
    ],
    closeTerminal: async (id: string) => {
      closed.push(id);
    },
    listRunner: async () => ({
      commands: [{ id: "c1", label: "Tes", command: "bun test", source: "custom", confirmed: true }],
    }),
    runRunnerCommand: async (
      _cwd: string,
      _id: string,
      _confirm: boolean | undefined,
      owner?: TerminalOwner,
    ) => {
      runs.push(owner);
      return { terminalId: "baru" };
    },
  };
  const api = new Proxy(dikenal, {
    get: (target, name: string) => target[name] ?? (() => new Promise(() => {})),
  }) as unknown as ApiClient;
  return { api, closed, runs };
}

function simpan(layout: PaneLayout): void {
  penyimpanan.set("jejak.panes", JSON.stringify(layout));
}

function pasang(tab?: PanelTab) {
  const { api, closed, runs } = apiPanel();
  const root = asElement(new FakeNode("div")) as unknown as FakeNode;
  let tertutup = 0;
  let nonce = 0;
  const gambar = (request?: PanelTab): void => {
    if (request !== undefined) nonce += 1;
    const props = {
      api,
      sessionId: "s1",
      session: { id: "s1", cwd: "/tmp/proyek", status: "selesai" },
      eventCount: 0,
      status: "selesai",
      open: true,
      onOpenChange: () => (tertutup += 1),
      ...(request === undefined ? {} : { tabRequest: { tab: request, nonce } }),
    };
    render(h(Panel, props as never), root as unknown as HTMLElement);
  };
  gambar(tab);
  lepas = () => render(null, root as unknown as HTMLElement);
  const semua = (cocok: (node: FakeNode) => boolean): FakeNode[] => findAll(root, cocok);
  const tombol = (label: string): FakeNode | undefined =>
    semua((node) => node.localName === "button" && node.getAttribute("aria-label") === label)[0];
  const menuItem = (teks: string): FakeNode | undefined =>
    semua(
      (node) => node.getAttribute("role") === "menuitem" && node.textContent.trim() === teks,
    )[0];
  const badan = (key: string): FakeNode | undefined =>
    semua((node) => node.getAttribute("id") === `jk-panel-panel-${key}`)[0];
  const tabs = (): string[] =>
    semua((node) => node.getAttribute("role") === "tab").map((node) =>
      (node.getAttribute("id") ?? "").replace("jk-panel-tab-", ""),
    );
  const klik = async (cari: () => FakeNode | undefined): Promise<void> => {
    await tunggu(() => cari() !== undefined);
    fire(cari()!, "click");
  };
  const tambah = async (teks: string): Promise<void> => {
    await klik(() => tombol("Tambah tab"));
    await klik(() => menuItem(teks));
  };
  const pilih = (key: string): Promise<void> =>
    klik(() => semua((node) => node.getAttribute("id") === `jk-panel-tab-${key}`)[0]);
  return {
    closed,
    runs,
    gambar,
    tombol,
    badan,
    tabs,
    klik,
    tambah,
    pilih,
    semua,
    panelDitutup: () => tertutup,
  };
}

const tersembunyi = (node: FakeNode | undefined): boolean =>
  node !== undefined && node.getAttribute("hidden") !== null;

describe("Panel: tab ganda", () => {
  test("menu +: tab tambahan di atas, alat yang belum terbuka di bawahnya", async () => {
    const view = pasang("terminal");
    await view.klik(() => view.tombol("Tambah tab"));
    const isi = (): string[] =>
      view.semua((node) => node.getAttribute("role") === "menuitem").map((node) =>
        node.textContent.trim(),
      );
    await tunggu(() => isi().length > 0);
    expect(isi()[0]).toBe("Terminal baru");
    expect(isi()).toContain("Berkas");
    expect(isi()).not.toContain("Terminal");
  });

  test("menu menawarkan Terminal baru; rel dan permintaan tab memfokuskan yang ada", async () => {
    const view = pasang("terminal");
    await view.tambah("Terminal baru");
    await tunggu(() => view.tabs().length === 2);
    expect(view.tabs()).toEqual(["terminal", "terminal-2"]);

    await view.tambah("Berkas");
    await tunggu(() => view.tabs().length === 3);
    const duaTampil = (): boolean =>
      view.badan("terminal-2") !== undefined && !tersembunyi(view.badan("terminal-2"));

    await view.klik(() => view.tombol("Terminal"));
    await tunggu(duaTampil);

    await view.pilih("files");
    await tunggu(() => !duaTampil());
    view.gambar("terminal");
    await tunggu(duaTampil);
    expect(view.tabs()).toEqual(["terminal", "terminal-2", "files"]);
  });

  test("tab ganda yang pernah dilihat tetap terpasang; tab lain dilepas", async () => {
    const view = pasang("terminal");
    await view.tambah("Berkas");
    await view.tambah("Git");
    await tunggu(() => view.badan("git") !== undefined);
    const terminal = view.badan("terminal");
    expect(tersembunyi(terminal)).toBe(true);
    expect(tersembunyi(view.badan("files"))).toBe(true);

    await view.pilih("terminal");
    await tunggu(() => !tersembunyi(view.badan("terminal")));
    expect(view.badan("terminal")).toBe(terminal);
    expect(view.badan("git")).toBeUndefined();
  });

  test("tab ganda yang belum pernah dilihat tidak dipasang", async () => {
    simpan({
      panes: [{ id: "p1", tabs: ["terminal", "terminal-2"], active: "terminal" }],
      sizes: [1],
    });
    const view = pasang();
    await tunggu(() => view.tabs().length === 2);
    expect(view.badan("terminal")).toBeDefined();
    expect(view.badan("terminal-2")).toBeUndefined();
  });

  test("memperbesar jendela menyembunyikan, bukan melepas, tab ganda jendela lain", async () => {
    simpan({
      panes: [
        { id: "p1", tabs: ["terminal"], active: "terminal" },
        { id: "p2", tabs: ["files"], active: "files" },
      ],
      sizes: [0.5, 0.5],
    });
    const view = pasang();
    await tunggu(() => view.badan("files") !== undefined);
    const files = view.badan("files");
    await view.klik(() => view.tombol("Perbesar jendela"));
    await tunggu(() => view.tombol("Pulihkan ukuran") !== undefined);
    expect(view.badan("files")).toBe(files);
    expect(tersembunyi(files!.parentNode!)).toBe(true);
    expect(tersembunyi(view.badan("terminal")!.parentNode!)).toBe(false);
  });

  test("menutup tab Terminal 2 mematikan slot 2 sesi itu saja", async () => {
    const view = pasang("terminal");
    await view.tambah("Terminal baru");
    await view.klik(() => view.tombol("Tutup tab Terminal 2"));
    await tunggu(() => view.closed.length === 1);
    expect(view.closed).toEqual(["dua"]);
  });

  test("menutup jendela mematikan semua terminal di dalamnya", async () => {
    simpan({
      panes: [
        { id: "p1", tabs: ["files"], active: "files" },
        { id: "p2", tabs: ["terminal", "terminal-2"], active: "terminal" },
      ],
      sizes: [0.5, 0.5],
    });
    const view = pasang();
    await tunggu(() => view.tabs().length === 3);
    const tutup = view.semua((node) => node.getAttribute("aria-label") === "Tutup jendela");
    fire(tutup[1]!, "click");
    await tunggu(() => view.closed.length === 2);
    expect(view.closed).toEqual(["satu", "dua"]);
  });

  test("menutup panel tidak mematikan shell", async () => {
    const view = pasang("terminal");
    await view.klik(() => view.tombol("Tutup panel"));
    expect(view.panelDitutup()).toBe(1);
    expect(view.closed).toEqual([]);
  });

  test("perintah membuka terminal baru di slot yang bebas di layout dan server", async () => {
    const view = pasang("commands");
    await view.klik(() =>
      view.tombol("Jalankan Tes"),
    );
    await tunggu(() => view.tabs().includes("terminal-3"));
    expect(view.runs).toEqual([{ sessionId: "s1", slot: 3 }]);
  });
});

describe("Panel: tab Berkas ganda", () => {
  test("saringan tiap tab terpisah dan bertahan saat pindah tab", async () => {
    const view = pasang("files");
    await view.tambah("Berkas baru");
    await tunggu(() => view.tabs().includes("files-2") && view.badan("files-2") !== undefined);
    const saring = (key: string): FakeNode =>
      findAll(view.badan(key)!, (node) => node.localName === "input")[0]!;
    const isi = (key: string): unknown => (saring(key) as unknown as { value: unknown }).value;
    (saring("files-2") as unknown as { value: string }).value = "dua";
    fire(saring("files-2"), "input");

    await view.pilih("files");
    await tunggu(() => tersembunyi(view.badan("files-2")));
    expect(isi("files-2")).toBe("dua");
    expect(isi("files")).not.toBe("dua");
  });
});

describe("Panel: suntingan belum disimpan", () => {
  const sunting = (key: "files" | "files-2", path: string): void =>
    writeFileEdit("s1", key, {
      path,
      edit: {
        file: { path, size: 4, binary: false, truncated: false, content: "asli", version: "v1" },
        draft: "draf",
      },
    });
  const duaJendela: PaneLayout = {
    panes: [
      { id: "p1", tabs: ["git"], active: "git" },
      { id: "p2", tabs: ["terminal", "files", "files-2"], active: "terminal" },
    ],
    sizes: [0.5, 0.5],
  };
  const teks = (view: ReturnType<typeof pasang>): string =>
    view.semua((node) => node.getAttribute("role") === "alertdialog")[0]?.textContent ?? "";
  const tombolTeks = (view: ReturnType<typeof pasang>, isi: string): FakeNode | undefined =>
    view.semua((node) => node.localName === "button" && node.textContent.trim() === isi)[0];

  test("tab bersuntingan diberi titik; menutupnya bertanya, Batal tak mengubah apa pun", async () => {
    simpan(duaJendela);
    sunting("files", "a.ts");
    const view = pasang();
    await tunggu(() => view.tabs().length === 4);
    const titik = (): FakeNode[] =>
      view.semua((node) => node.className === "jk-pane-unsaved");
    expect(titik()).toHaveLength(1);
    expect(titik()[0]!.textContent).toBe("belum disimpan");
    expect(titik()[0]!.getAttribute("title")).toBe("belum disimpan");

    await view.klik(() => view.tombol("Tutup tab Berkas"));
    await tunggu(() => teks(view) !== "");
    expect(teks(view)).toContain("Buang perubahan yang belum disimpan?");
    expect(teks(view)).toContain("a.ts");
    await view.klik(() => tombolTeks(view, "Batal"));
    await tunggu(() => teks(view) === "");
    expect(view.tabs()).toHaveLength(4);
    expect(unsavedKeys("s1")).toEqual(["files"]);

    await view.klik(() => view.tombol("Tutup tab Berkas"));
    await view.klik(() => tombolTeks(view, "Buang dan tutup"));
    await tunggu(() => view.tabs().length === 3);
    expect(readFileEdit("s1", "files")).toBeUndefined();
  });

  test("menutup jendela mendaftar berkas; Batal tidak mematikan terminal", async () => {
    simpan(duaJendela);
    sunting("files", "a.ts");
    sunting("files-2", "b.ts");
    const view = pasang();
    await tunggu(() => view.tabs().length === 4);
    const tutupJendela = (): FakeNode =>
      view.semua((node) => node.getAttribute("aria-label") === "Tutup jendela")[1]!;
    fire(tutupJendela(), "click");
    await tunggu(() => teks(view) !== "");
    expect(teks(view)).toContain("a.ts");
    expect(teks(view)).toContain("b.ts");
    await view.klik(() => tombolTeks(view, "Batal"));
    await tunggu(() => teks(view) === "");
    expect(view.closed).toEqual([]);

    fire(tutupJendela(), "click");
    await view.klik(() => tombolTeks(view, "Buang dan tutup"));
    await tunggu(() => view.closed.length === 1);
    expect(view.tabs()).toEqual(["git"]);
    expect(unsavedKeys("s1")).toEqual([]);
  });

  test("tab yang hilang dari tata letak muncul lagi tanpa menjadi aktif", async () => {
    simpan({ panes: [{ id: "p1", tabs: ["git"], active: "git" }], sizes: [1] });
    sunting("files-2", "b.ts");
    const view = pasang();
    await tunggu(() => view.tabs().length === 2);
    expect(view.tabs()).toEqual(["git", "files-2"]);
    expect(view.badan("files-2")).toBeUndefined();
    expect(tersembunyi(view.badan("git"))).toBe(false);
  });
});
