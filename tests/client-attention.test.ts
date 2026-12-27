import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { h, render } from "preact";
import { RecentSessions } from "../src/client/components/RecentSessions";
import { Sidebar } from "../src/client/components/Sidebar";
import {
  attentionList,
  loadSeen,
  markSeen,
  resetSeenForTest,
  SEEN_KEY,
} from "../src/client/lib/attention";
import { buildCommands } from "../src/client/lib/commands";
import { sortMobileSessions } from "../src/client/lib/mobile";
import { saveProjectView } from "../src/client/lib/project-view";
import { matchShortcut, SHORTCUT_LIST } from "../src/client/lib/shortcuts";
import { useAttention } from "../src/client/lib/use-attention";
import type { SessionInfo } from "../src/server/sessions/session-manager";
import {
  fakeDocument,
  fakeWindow,
  findAll,
  fire,
  flushEffects,
  installDom,
  mount,
  type FakeNode,
} from "./helpers/dom";

let bersihkan: (() => void) | undefined;
let isi: Map<string, string>;
let fokus = true;

beforeAll(() => {
  bersihkan = installDom();
  (fakeDocument as unknown as Record<string, unknown>)["hasFocus"] = () => fokus;
  (globalThis as Record<string, unknown>)["ResizeObserver"] = class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  };
});

afterAll(() => {
  delete (fakeDocument as unknown as Record<string, unknown>)["hasFocus"];
  delete (fakeWindow as unknown as Record<string, unknown>)["localStorage"];
  saveProjectView({ collapsed: [], hidden: [] });
  bersihkan?.();
});

const terpasang: FakeNode[] = [];

beforeEach(() => {
  // Penanda sudah ada: perangkat yang pernah dipakai.
  isi = new Map([[SEEN_KEY, "{}"]]);
  fokus = true;
  resetSeenForTest();
  (fakeWindow as unknown as Record<string, unknown>)["localStorage"] = {
    getItem: (kunci: string) => isi.get(kunci) ?? null,
    setItem: (kunci: string, nilai: string) => void isi.set(kunci, nilai),
  };
  saveProjectView({ collapsed: [], hidden: [] });
});

afterEach(() => {
  for (const root of terpasang.splice(0)) render(null, root as unknown as HTMLElement);
});

const jam = (nomor: number): string => `2026-01-01T0${nomor}:00:00.000Z`;

function sesi(id: string, lain: Partial<SessionInfo> = {}): SessionInfo {
  return {
    id,
    title: `Sesi ${id}`,
    prompt: "Halo",
    cwd: "/tmp/alfa",
    profileId: "lokal",
    permissionMode: "default",
    status: "selesai",
    createdAt: jam(0),
    updatedAt: jam(0),
    eventCount: 0,
    pendingPermissions: 0,
    queued: 0,
    lastResultAt: jam(1),
    ...lain,
  };
}

const ringkas = (sesiList: SessionInfo[], seen = {}, buka?: string): string[] =>
  attentionList(sesiList, seen, buka).map((item) => `${item.reason}:${item.session.id}`);

describe("daftar perlu perhatian", () => {
  test("urutan: menunggu, gagal, selesai; terbaru dulu", () => {
    expect(
      ringkas([
        sesi("s-lama"),
        sesi("g", { status: "gagal" }),
        sesi("s-baru", { lastResultAt: jam(3) }),
        sesi("m", { status: "berjalan", pendingPermissions: 1 }),
      ]),
    ).toEqual(["menunggu:m", "gagal:g", "selesai:s-baru", "selesai:s-lama"]);
  });

  test("pengecualian", () => {
    const tujuan = { status: "active" } as SessionInfo["goal"];
    const anak = { parentId: "induk" } as SessionInfo["team"];
    expect(
      ringkas(
        [
          sesi("arsip", { archivedAt: jam(2), pendingPermissions: 1 }),
          sesi("anak", { team: anak }),
          sesi("goal", { goal: tujuan }),
          sesi("batal", { status: "dibatalkan" }),
          sesi("jalan", { status: "berjalan" }),
          sesi("lawas", { lastResultAt: undefined }),
          sesi("dilihat"),
          sesi("terbuka"),
          sesi("anak-tunggu", { team: anak, pendingPermissions: 1 }),
          sesi("goal-tunggu", { goal: tujuan, pendingPermissions: 1 }),
        ],
        { dilihat: jam(1) },
        "terbuka",
      ).sort(),
    ).toEqual(["menunggu:anak-tunggu", "menunggu:goal-tunggu"]);
  });

  test("penanda dilihat membuang id yang sudah tidak ada", () => {
    const a = sesi("a");
    const next = markSeen({ hilang: jam(1) }, [a], [a]);
    expect(next).toEqual({ a: jam(1) });
    expect(JSON.parse(isi.get(SEEN_KEY)!)).toEqual({ a: jam(1) });
  });
});

function Uji({ sessions, openId }: { sessions: SessionInfo[]; openId?: string }) {
  const attention = useAttention(sessions, openId);
  return h(Sidebar, {
    sessions,
    selectedId: openId,
    attention: attention.items,
    onMarkRead: attention.markAllRead,
    onSelect: () => {},
    onNew: () => {},
    onClose: () => {},
    onRename: async () => {},
    onArchive: async () => {},
    onDelete: async () => {},
    notifyPrefs: { enabled: false, sound: false },
    onNotifyPrefsChange: () => {},
  });
}

async function sidebar(sessions: SessionInfo[], openId?: string): Promise<FakeNode> {
  const root = mount(h(Uji, { sessions, openId }));
  terpasang.push(root);
  await flushEffects();
  return root;
}

const berkelas = (root: FakeNode, nama: string): FakeNode[] =>
  findAll(root, (node) => (node.getAttribute("class") ?? "").split(/\s+/).includes(nama));
const baris = (root: FakeNode): string[] =>
  berkelas(root, "jk-attention-title").map((node) => node.textContent);

describe("sidebar: Perlu perhatian", () => {
  test("hilang bila tak ada yang perlu", async () => {
    const root = await sidebar([sesi("a", { lastResultAt: undefined })]);
    expect(berkelas(root, "jk-attention")).toHaveLength(0);
  });

  test("perangkat baru: hasil lama dianggap terbaca, yang menunggu tetap tampil", async () => {
    isi.clear();
    const root = await sidebar([sesi("a"), sesi("m", { pendingPermissions: 1 })]);
    expect(baris(root)).toEqual(["Sesi m"]);
    expect(JSON.parse(isi.get(SEEN_KEY)!)).toEqual({ a: jam(1), m: jam(1) });
  });

  test("memuat sesi proyek tersembunyi; Tandai dibaca menyisakan yang menunggu", async () => {
    saveProjectView({ collapsed: [], hidden: ["/tmp/alfa"] });
    const root = await sidebar([sesi("a"), sesi("m", { pendingPermissions: 1 })]);
    expect(baris(root)).toEqual(["Sesi m", "Sesi a"]);
    fire(findAll(root, (node) => node.textContent === "Tandai dibaca" && node.localName === "button")[0]!, "click");
    await flushEffects();
    expect(baris(root)).toEqual(["Sesi m"]);
  });

  test("maks 5 baris, sisanya lewat tombol", async () => {
    const root = await sidebar(Array.from({ length: 7 }, (_, nomor) => sesi(`s${nomor}`)));
    expect(baris(root)).toHaveLength(5);
    expect(berkelas(root, "jk-session-unread")).toHaveLength(7);
    fire(findAll(root, (node) => node.textContent === "2 lainnya" && node.localName === "button")[0]!, "click");
    await flushEffects();
    expect(baris(root)).toHaveLength(7);
  });

  test("sesi terbuka baru ditandai dilihat saat jendela fokus", async () => {
    fokus = false;
    const root = await sidebar([sesi("a")], "a");
    expect(baris(root)).toEqual(["Sesi a"]);
    expect(loadSeen()).toEqual({});
    fokus = true;
    fakeWindow.emit("focus", {});
    await flushEffects();
    expect(loadSeen()).toEqual({ a: jam(1) });
    expect(baris(root)).toEqual([]);
  });
});

describe("daftar ponsel, pintasan, dan palet", () => {
  test("belum dibuka tepat di bawah yang menunggu", () => {
    const urut = sortMobileSessions(
      [
        sesi("biasa", { updatedAt: jam(5) }),
        sesi("belum"),
        sesi("tunggu", { pendingPermissions: 1 }),
      ],
      new Set(["belum"]),
    ).map((item) => item.id);
    expect(urut).toEqual(["tunggu", "belum", "biasa"]);
  });

  test("baris ponsel menampilkan alasan dan judul tebal", async () => {
    const list = [sesi("a")];
    const root = mount(
      h(RecentSessions, { sessions: list, variant: "mobile", attention: attentionList(list, {}) }),
    );
    terpasang.push(root);
    expect(berkelas(root, "jk-home-recent-reason")[0]?.textContent).toBe("Selesai, belum dibuka");
    expect(berkelas(root, "jk-session-unread")).toHaveLength(1);
  });

  test("pintasan a, diabaikan saat mengetik", () => {
    const tekan = (targetKind: "input" | "other") =>
      matchShortcut({
        key: "a",
        ctrlKey: false,
        metaKey: false,
        altKey: false,
        shiftKey: false,
        targetKind,
      });
    expect(tekan("other")).toBe("attention");
    expect(tekan("input")).toBeUndefined();
    expect(SHORTCUT_LIST.some((item) => item.keys === "a")).toBe(true);
    expect(
      buildCommands({ sessions: [], hasSession: false, panelOpen: false }).some(
        (command) => command.run === "open-attention",
      ),
    ).toBe(true);
  });
});
