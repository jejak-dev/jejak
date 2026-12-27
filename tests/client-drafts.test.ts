import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { h, render } from "preact";
import { ReplyBar } from "../src/client/components/ReplyBar";
import { Sidebar } from "../src/client/components/Sidebar";
import type { ApiClient } from "../src/client/lib/api";
import {
  DRAFTS_KEY,
  MAX_DRAFT_CHARS,
  MAX_DRAFTS,
  asideDraftKey,
  draftKeys,
  dropSessionDrafts,
  readDraft,
  resetDraftsForTest,
  settleDraft,
  writeDraft,
} from "../src/client/lib/drafts";
import type { SessionInfo } from "../src/server/sessions/session-manager";
import { find, findAll, fire, flushEffects, installDom, mount, type FakeNode } from "./helpers/dom";

let bersihkan: (() => void) | undefined;
let isi: Map<string, string>;
let rusak = false;

beforeAll(() => {
  bersihkan = installDom();
  (globalThis as Record<string, unknown>)["ResizeObserver"] = class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  };
});

afterAll(() => {
  delete (window as unknown as Record<string, unknown>)["localStorage"];
  bersihkan?.();
});

beforeEach(() => {
  isi = new Map();
  rusak = false;
  resetDraftsForTest();
  (window as unknown as Record<string, unknown>)["localStorage"] = {
    getItem: (kunci: string) => {
      if (rusak) throw new Error("diblokir");
      return isi.get(kunci) ?? null;
    },
    setItem: (kunci: string, nilai: string) => {
      if (rusak) throw new Error("penuh");
      isi.set(kunci, nilai);
    },
  };
});

const terpasang: FakeNode[] = [];
const lepas = (root: FakeNode): void => render(null, root as unknown as HTMLElement);
afterEach(() => {
  for (const root of terpasang.splice(0)) lepas(root);
});

const tersimpan = (): Record<string, { text: string }> => JSON.parse(isi.get(DRAFTS_KEY) ?? "{}");

describe("penyimpanan draf", () => {
  test("simpan lalu pulih; teks kosong menghapus", () => {
    writeDraft("s1", "halo");
    expect(tersimpan()["s1"]?.text).toBe("halo");
    expect(readDraft("s1")).toBe("halo");
    writeDraft("s1", "");
    expect(tersimpan()["s1"]).toBeUndefined();
    expect(draftKeys().size).toBe(0);
  });

  test("maksimal 50 draf, yang terlama dibuang", () => {
    for (let nomor = 0; nomor <= MAX_DRAFTS; nomor += 1) writeDraft(`s${nomor}`, "x");
    expect(Object.keys(tersimpan())).toHaveLength(MAX_DRAFTS);
    expect(readDraft("s0")).toBe("");
    expect(readDraft(`s${MAX_DRAFTS}`)).toBe("x");
  });

  test("draf terlalu panjang hanya di memori", () => {
    writeDraft("s1", "pendek");
    const panjang = "a".repeat(MAX_DRAFT_CHARS + 1);
    writeDraft("s1", panjang);
    expect(tersimpan()["s1"]).toBeUndefined();
    expect(readDraft("s1")).toBe(panjang);
    expect(draftKeys().has("s1")).toBe(true);
  });

  test("JSON rusak dan storage yang melempar tidak menggagalkan", () => {
    isi.set(DRAFTS_KEY, "{rusak");
    expect(readDraft("s1")).toBe("");
    rusak = true;
    writeDraft("s1", "tetap ada");
    expect(readDraft("s1")).toBe("tetap ada");
    writeDraft("s1", "");
    expect(readDraft("s1")).toBe("");
  });

  test("hapus setelah kirim hanya bila isinya masih sama", () => {
    writeDraft("s1", "terkirim");
    settleDraft("s1", "terkirim");
    expect(readDraft("s1")).toBe("");
    writeDraft("s1", "ketikan baru");
    settleDraft("s1", "terkirim");
    expect(readDraft("s1")).toBe("ketikan baru");
  });

  test("sesi dibuang: draf balasan dan samping ikut hilang", () => {
    writeDraft("s1", "a");
    writeDraft(asideDraftKey("s1"), "b");
    dropSessionDrafts("s1");
    expect(draftKeys().size).toBe(0);
  });
});

/* ---------- ReplyBar ---------- */

const sesi = (id: string): SessionInfo => ({
  id,
  title: `Sesi ${id}`,
  prompt: "Halo",
  cwd: "/tmp/alfa",
  profileId: "lokal",
  permissionMode: "default",
  status: "selesai",
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  eventCount: 0,
  pendingPermissions: 0,
  queued: 0,
});

function api(sendMessage: (id: string, text: string) => Promise<void> = async () => {}): ApiClient {
  return {
    sendMessage,
    getSandbox: async () => {
      throw new Error("tak ada");
    },
    listCommands: async () => ({ source: "sdk", commands: [] }),
  } as unknown as ApiClient;
}

async function balas(id: string, klien = api()): Promise<FakeNode> {
  const root = mount(
    h(ReplyBar, {
      api: klien,
      session: sesi(id),
      refresh: async () => {},
      onInterrupt: () => {},
      interrupting: false,
    }),
  );
  terpasang.push(root);
  await flushEffects();
  return root;
}

const kolom = (root: FakeNode): FakeNode => find(root, (node) => node.localName === "textarea")!;
const nilai = (root: FakeNode): string =>
  String((kolom(root) as unknown as { value?: string }).value ?? kolom(root).getAttribute("value") ?? "");

async function ketik(root: FakeNode, teks: string): Promise<void> {
  const elemen = kolom(root);
  (elemen as unknown as { value: string }).value = teks;
  fire(elemen, "input");
  await flushEffects();
}

const kirim = (root: FakeNode): void => {
  fire(kolom(root), "keydown", { key: "Enter" });
};

describe("ReplyBar: draf", () => {
  test("teks bertahan saat pindah sesi lalu kembali", async () => {
    const a = await balas("a");
    await ketik(a, "belum selesai");
    lepas(a); // segera disimpan, tanpa menunggu jeda
    expect(readDraft("a")).toBe("belum selesai");
    const b = await balas("b");
    expect(nilai(b)).toBe("");
    lepas(b);
    expect(nilai(await balas("a"))).toBe("belum selesai");
  });

  test("kirim gagal: teks dan draf tetap ada", async () => {
    const root = await balas(
      "a",
      api(async () => {
        throw new Error("putus");
      }),
    );
    await ketik(root, "coba");
    kirim(root);
    await flushEffects();
    expect(nilai(root)).toBe("coba");
    lepas(root);
    expect(readDraft("a")).toBe("coba");
  });

  test("kirim lalu langsung pindah sesi tidak menghidupkan draf lagi", async () => {
    let selesai = (): void => {};
    const tertunda = api(() => new Promise<void>((resolve) => (selesai = resolve)));
    const a = await balas("a", tertunda);
    await ketik(a, "pesan");
    kirim(a);
    lepas(a);
    const lagi = await balas("a");
    expect(nilai(lagi)).toBe("pesan");
    selesai();
    await flushEffects();
    expect(nilai(lagi)).toBe("");
    lepas(lagi);
    expect(readDraft("a")).toBe("");
  });

  test("ketikan baru sesudah mengirim tidak ikut terhapus", async () => {
    let selesai = (): void => {};
    const tertunda = api(() => new Promise<void>((resolve) => (selesai = resolve)));
    const a = await balas("a", tertunda);
    await ketik(a, "pesan");
    kirim(a);
    lepas(a);
    const lagi = await balas("a");
    await ketik(lagi, "yang baru");
    selesai();
    await flushEffects();
    expect(nilai(lagi)).toBe("yang baru");
    lepas(lagi);
    expect(readDraft("a")).toBe("yang baru");
  });
});

describe("Sidebar: tanda Draf", () => {
  test("tampil pada sesi berdraf yang bukan sesi terbuka", async () => {
    writeDraft("a", "x");
    writeDraft("b", "y");
    const root = mount(
      h(Sidebar, {
        sessions: [sesi("a"), sesi("b"), sesi("c")],
        selectedId: "b",
        onSelect: () => {},
        onNew: () => {},
        onClose: () => {},
        onRename: async () => {},
        onArchive: async () => {},
        onDelete: async () => {},
        notifyPrefs: { enabled: false, sound: false },
        onNotifyPrefsChange: () => {},
      }),
    );
    terpasang.push(root);
    await flushEffects();
    const tanda = (): number =>
      findAll(root, (node) => node.getAttribute("class") === "jk-session-draft").length;
    expect(tanda()).toBe(1);
    writeDraft("c", "z");
    await flushEffects();
    expect(tanda()).toBe(2);
  });
});
