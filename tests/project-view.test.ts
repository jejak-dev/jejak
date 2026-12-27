import { describe, expect, test } from "bun:test";
import type { SessionInfo } from "../src/server/sessions/session-manager";
import {
  PROJECT_VIEW_KEY,
  filterHiddenProjectSessions,
  hideProject,
  isProjectCollapsed,
  isProjectHidden,
  loadProjectView,
  parseProjectView,
  saveProjectView,
  shortcutSessionIds,
  showProject,
  subscribeProjectView,
  toggleProjectCollapsed,
  toggleProjectHidden,
  type ProjectViewState,
  type ProjectViewStorage,
} from "../src/client/lib/project-view";

function storagePalsu(awal?: string): ProjectViewStorage & { isi: Map<string, string> } {
  const isi = new Map<string, string>();
  if (awal !== undefined) isi.set(PROJECT_VIEW_KEY, awal);
  return {
    isi,
    getItem: (key) => isi.get(key) ?? null,
    setItem: (key, value) => {
      isi.set(key, value);
    },
  };
}

function sesi(id: string, lain: Partial<SessionInfo> = {}): SessionInfo {
  return {
    id,
    title: `Judul ${id}`,
    prompt: "",
    cwd: `/tmp/${id}`,
    profileId: "p",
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

describe("parseProjectView", () => {
  test("membaca state sah dan membuang duplikat/entri tak sah", () => {
    expect(
      parseProjectView(
        JSON.stringify({
          collapsed: ["/tmp/a", "/tmp/a", "", 3, "/tmp/b"],
          hidden: ["/tmp/c"],
          lain: "abaikan",
        }),
      ),
    ).toEqual({ collapsed: ["/tmp/a", "/tmp/b"], hidden: ["/tmp/c"] });
  });

  test("JSON rusak atau bentuk salah menjadi state kosong", () => {
    expect(parseProjectView("{rusak")).toEqual({ collapsed: [], hidden: [] });
    expect(parseProjectView("null")).toEqual({ collapsed: [], hidden: [] });
    expect(parseProjectView("[]")).toEqual({ collapsed: [], hidden: [] });
    expect(parseProjectView('{"collapsed":"x","hidden":5}')).toEqual({
      collapsed: [],
      hidden: [],
    });
    expect(parseProjectView(null)).toEqual({ collapsed: [], hidden: [] });
    expect(parseProjectView("")).toEqual({ collapsed: [], hidden: [] });
  });
});

describe("load/save dan langganan project-view", () => {
  test("roundtrip lewat storage", () => {
    const storage = storagePalsu();
    const state: ProjectViewState = { collapsed: ["/tmp/a"], hidden: ["/tmp/b"] };
    saveProjectView(state, storage);
    expect(JSON.parse(storage.isi.get(PROJECT_VIEW_KEY) ?? "{}")).toEqual(state);
    expect(loadProjectView(storage)).toEqual(state);
  });

  test("storage melempar galat tidak menggagalkan baca/tulis", () => {
    const rusak: ProjectViewStorage = {
      getItem: () => {
        throw new Error("diblokir");
      },
      setItem: () => {
        throw new Error("penuh");
      },
    };
    const state: ProjectViewState = { collapsed: ["/tmp/x"], hidden: [] };
    expect(() => saveProjectView(state, rusak)).not.toThrow();
    expect(loadProjectView(rusak)).toEqual(state);
  });

  test("toggle melipat, menyembunyikan, menampilkan, dan memberi tahu pelanggan", () => {
    const storage = storagePalsu();
    const diterima: ProjectViewState[] = [];
    const berhenti = subscribeProjectView((state) => diterima.push(state));

    let state = toggleProjectCollapsed("/tmp/a", storage);
    expect(state).toEqual({ collapsed: ["/tmp/a"], hidden: [] });
    expect(isProjectCollapsed(state, "/tmp/a")).toBe(true);
    expect(isProjectCollapsed(state, "/tmp/b")).toBe(false);

    state = toggleProjectCollapsed("/tmp/a", storage);
    expect(state.collapsed).toEqual([]);

    state = hideProject("/tmp/b", storage);
    expect(isProjectHidden(state, "/tmp/b")).toBe(true);
    state = toggleProjectHidden("/tmp/b", storage);
    expect(state.hidden).toEqual([]);
    state = hideProject("/tmp/b", storage);
    state = hideProject("/tmp/b", storage);
    expect(state.hidden).toEqual(["/tmp/b"]);
    state = showProject("/tmp/b", storage);
    expect(state.hidden).toEqual([]);
    expect(loadProjectView(storage)).toEqual(state);

    expect(diterima.length).toBeGreaterThanOrEqual(4);
    expect(diterima[diterima.length - 1]).toEqual(state);
    berhenti();
    toggleProjectCollapsed("/tmp/c", storage);
    expect(diterima).toHaveLength(7);
  });
});

describe("filterHiddenProjectSessions", () => {
  test("melewati sesi proyek tersembunyi kecuali berjalan atau menunggu izin", () => {
    const sessions = [
      sesi("a-biasa", { cwd: "/tmp/a" }),
      sesi("a-jalan", { cwd: "/tmp/a", status: "berjalan" }),
      sesi("a-izin", { cwd: "/tmp/a", pendingPermissions: 1 }),
      sesi("b-biasa", { cwd: "/tmp/b" }),
      sesi("worktree", { cwd: "/tmp/wt", worktree: { repoRoot: "/tmp/a" } as SessionInfo["worktree"] }),
    ];
    const pakai = filterHiddenProjectSessions(sessions, {
      collapsed: [],
      hidden: ["/tmp/a"],
    });
    expect(pakai.map((s) => s.id)).toEqual(["a-jalan", "a-izin", "b-biasa"]);
  });
});

describe("shortcutSessionIds", () => {
  const sessions = [
    sesi("a-lama", { cwd: "/tmp/a", updatedAt: "2026-01-02T00:00:00.000Z" }),
    sesi("a-baru", { cwd: "/tmp/a", updatedAt: "2026-01-05T00:00:00.000Z" }),
    sesi("b", { cwd: "/tmp/b", updatedAt: "2026-01-04T00:00:00.000Z" }),
    sesi("c", { cwd: "/tmp/c", updatedAt: "2026-01-03T00:00:00.000Z" }),
    sesi("arsip", { cwd: "/tmp/a", updatedAt: "2026-01-06T00:00:00.000Z", archivedAt: "2026-01-07T00:00:00.000Z" }),
  ];

  test("urutan per folder terbaru dulu tanpa arsip", () => {
    expect(shortcutSessionIds(sessions, { collapsed: [], hidden: [] })).toEqual([
      "a-baru",
      "a-lama",
      "b",
      "c",
    ]);
  });

  test("melewati proyek tersembunyi dan terlipat", () => {
    expect(shortcutSessionIds(sessions, { collapsed: [], hidden: ["/tmp/b"] })).toEqual([
      "a-baru",
      "a-lama",
      "c",
    ]);
    expect(shortcutSessionIds(sessions, { collapsed: ["/tmp/a"], hidden: [] })).toEqual([
      "b",
      "c",
    ]);
    expect(
      shortcutSessionIds(sessions, { collapsed: ["/tmp/a", "/tmp/c"], hidden: ["/tmp/b"] }),
    ).toEqual([]);
  });
});
