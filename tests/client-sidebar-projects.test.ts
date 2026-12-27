import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { h } from "preact";
import { Sidebar } from "../src/client/components/Sidebar";
import { saveProjectView } from "../src/client/lib/project-view";
import type { SessionInfo } from "../src/server/sessions/session-manager";
import { findAll, findByAttr, fire, installDom, mount } from "./helpers/dom";

let bersihkan: (() => void) | undefined;

beforeAll(() => {
  bersihkan = installDom();
  (globalThis as Record<string, unknown>)["ResizeObserver"] = class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  };
});

afterAll(() => {
  saveProjectView({ collapsed: [], hidden: [] });
  bersihkan?.();
});

beforeEach(() => {
  saveProjectView({ collapsed: [], hidden: [] });
});

function sesi(id: string, proyek: string, lain: Partial<SessionInfo> = {}): SessionInfo {
  return {
    id,
    title: `Sesi ${id}`,
    prompt: "Halo",
    cwd: `/tmp/${proyek}`,
    profileId: "lokal",
    permissionMode: "default",
    status: "selesai",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    eventCount: 0,
    pendingPermissions: 0,
    queued: 0,
    ...lain,
  };
}

function sidebar(sessions: SessionInfo[]): ReturnType<typeof mount> {
  return mount(
    h(Sidebar, {
      sessions,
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
}

type Root = ReturnType<typeof mount>;

function berkelas(node: { getAttribute(name: string): string | null }, kelas: string): boolean {
  return (node.getAttribute("class") ?? "").split(/\s+/).includes(kelas);
}

const kelas = (root: Root, nama: string) => findAll(root, (node) => berkelas(node, nama));
const judulSesi = (root: Root): string[] =>
  kelas(root, "jk-session-title").map((node) => node.textContent ?? "");
const jeda = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 20));

describe("proyek di sidebar", () => {
  test("melipat proyek menyembunyikan barisnya dan bisa dibuka lagi", async () => {
    const root = sidebar([sesi("a", "alfa"), sesi("b", "beta")]);
    const tombol = kelas(root, "jk-group-toggle").find((n) => n.textContent?.includes("alfa"))!;
    expect(tombol.getAttribute("aria-expanded")).toBe("true");
    fire(tombol, "click");
    await jeda();
    expect(judulSesi(root)).toEqual(["Sesi b"]);
    expect(tombol.getAttribute("aria-expanded")).toBe("false");
    fire(tombol, "click");
    await jeda();
    expect(judulSesi(root).sort()).toEqual(["Sesi a", "Sesi b"]);
  });

  test("proyek disembunyikan pindah ke bagian tersembunyi, lalu ditampilkan lagi", async () => {
    const root = sidebar([sesi("a", "alfa"), sesi("b", "beta")]);
    fire(findByAttr(root, "aria-label", "Sembunyikan proyek alfa")!, "click");
    await jeda();
    expect(judulSesi(root)).toEqual(["Sesi b"]);
    expect(kelas(root, "jk-hidden-projects")[0]?.textContent).toContain("Proyek tersembunyi (1)");
    fire(findByAttr(root, "aria-label", "Tampilkan proyek alfa")!, "click");
    await jeda();
    expect(judulSesi(root).sort()).toEqual(["Sesi a", "Sesi b"]);
    expect(kelas(root, "jk-hidden-projects")).toHaveLength(0);
  });

  test("izin yang menunggu tetap terlihat walau proyek terlipat atau tersembunyi", () => {
    saveProjectView({ collapsed: ["/tmp/beta"], hidden: ["/tmp/alfa"] });
    const root = sidebar([
      sesi("a", "alfa", { pendingPermissions: 1 }),
      sesi("b", "beta", { status: "berjalan" }),
    ]);
    const tersembunyi = kelas(root, "jk-hidden-projects")[0]!;
    expect(findByAttr(tersembunyi, "aria-label", "Menunggu izin")).toBeDefined();
    const judul = kelas(root, "jk-group-toggle")[0]!;
    expect(findByAttr(judul, "aria-label", "Berjalan")).toBeDefined();
  });

  test("pencarian mencakup proyek tersembunyi dan terlipat", async () => {
    saveProjectView({ collapsed: ["/tmp/beta"], hidden: ["/tmp/alfa"] });
    const root = sidebar([sesi("a", "alfa"), sesi("b", "beta")]);
    expect(judulSesi(root)).toEqual([]);
    const cari = findByAttr(root, "aria-label", "Cari sesi")!;
    (cari as unknown as { value: string }).value = "Sesi";
    fire(cari, "input");
    await jeda();
    expect(judulSesi(root).sort()).toEqual(["Sesi a", "Sesi b"]);
  });
});
