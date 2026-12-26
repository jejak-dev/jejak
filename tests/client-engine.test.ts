import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { h } from "preact";
import { Composer } from "../src/client/components/Composer";
import { ReplyBar } from "../src/client/components/ReplyBar";
import { SessionHeader } from "../src/client/components/SessionHeader";
import { Timeline } from "../src/client/components/Timeline";
import type { AcpAgentInfo } from "../src/client/lib/acp-agents";
import type {
  AcpAgentModelsResult,
  ApiClient,
  SandboxState,
  SessionCreateInput,
} from "../src/client/lib/api";
import {
  agyModelLabel,
  effortUntukMesin,
  ENGINE_EFFORT_LEVELS,
  ENGINE_EFFORT_OPTIONS,
  ENGINE_PREFIX,
  engineEffortSubmenu,
  engineLabel,
  engineProviderValue,
  ENGINE_BYPASS_WARNING,
  harnessBadgeLabel,
  harnessBadgeModel,
  parseProviderValue,
  readEngineModel,
  STORAGE_ENGINE_MODEL,
  writeEngineModel,
  type StorageLike,
} from "../src/client/lib/engine";
import type { RegistryView } from "../src/client/lib/registry-view";
import type { SessionInfo } from "../src/server/sessions/session-manager";
import {
  fakeWindow,
  FakeNode,
  find,
  findAll,
  findByAttr,
  fire,
  flushEffects,
  installDom,
  mount,
} from "./helpers/dom";

/* ---------- Helper storage & DOM ---------- */

function createMemoryStorage(): {
  data: Map<string, string>;
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  clear(): void;
} {
  const data = new Map<string, string>();
  return {
    data,
    getItem(key: string): string | null {
      return data.get(key) ?? null;
    },
    setItem(key: string, value: string): void {
      data.set(key, value);
    },
    clear(): void {
      data.clear();
    },
  };
}

let bersihkanDom: (() => void) | undefined;
let previousResizeObserver: unknown;
let previousLocalStorage: unknown;
const memStorage = createMemoryStorage();

beforeAll(() => {
  bersihkanDom = installDom();
  const g = globalThis as Record<string, unknown>;
  previousResizeObserver = g["ResizeObserver"];
  g["ResizeObserver"] = class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  };
  const win = fakeWindow as unknown as Record<string, unknown>;
  previousLocalStorage = win["localStorage"];
  win["localStorage"] = memStorage;
});

beforeEach(() => {
  memStorage.clear();
});

afterAll(() => {
  const win = fakeWindow as unknown as Record<string, unknown>;
  if (previousLocalStorage === undefined) delete win["localStorage"];
  else win["localStorage"] = previousLocalStorage;
  const g = globalThis as Record<string, unknown>;
  if (previousResizeObserver === undefined) delete g["ResizeObserver"];
  else g["ResizeObserver"] = previousResizeObserver;
  bersihkanDom?.();
});

/* ---------- Data bantu ---------- */

const REGISTRY: RegistryView = {
  activeProfileId: "claude-utama",
  profiles: [
    {
      id: "claude-utama",
      name: "Claude Utama",
      hasKey: true,
      models: [
        { id: "claude-sonnet-4", label: "Sonnet 4" },
        { id: "claude-opus-4", label: "Opus 4" },
      ],
    },
    {
      id: "profil-kedua",
      name: "Profil Kedua",
      hasKey: true,
      models: [{ id: "claude-haiku-4", label: "Haiku 4" }],
    },
  ],
};

const ANTIGRAVITY_INSTALLED: AcpAgentInfo = {
  id: "antigravity",
  label: "Antigravity",
  installed: true,
  installHint: "Pasang agy",
  loginHint: "Jalankan agy acp --login",
};

const AGY_MODELS: AcpAgentModelsResult = {
  state: "siap",
  models: [
    { value: "gemini-2.5-pro", name: "Gemini 2.5 Pro" },
    { value: "claude-sonnet-agy", name: "Claude Sonnet" },
  ],
  thoughtLevels: ["low", "medium", "high", "xhigh"],
};

const SANDBOX_STANDAR: SandboxState = {
  config: {
    mode: "standar",
    allowedDomains: [],
    extraDenyRead: [],
    extraDenyWrite: [],
    extraAllowWrite: [],
    extraAllowUnixSockets: [],
    allowLocalBinding: false,
  },
  defaults: { allowedDomains: [], denyRead: [], denyWrite: [] },
  available: { ok: true, detail: "siap" },
};

const SESI_BIASA: SessionInfo = {
  id: "s1",
  title: "Perbaiki login",
  prompt: "Halo",
  cwd: "/tmp/proyek",
  profileId: "claude-utama",
  model: "claude-sonnet-4",
  permissionMode: "default",
  status: "selesai",
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  eventCount: 0,
  pendingPermissions: 0,
  queued: 0,
};

const SESI_HARNESS: SessionInfo = {
  ...SESI_BIASA,
  id: "s-agy",
  profileId: "antigravity",
  harness: "antigravity",
  model: "gemini-2.5-pro",
};

function isiTextarea(root: FakeNode, teks: string): void {
  const area = find(root, (node) => node.localName === "textarea");
  expect(area).toBeDefined();
  (area as unknown as { value: string }).value = teks;
  fire(area!, "input");
}

async function bukaDropdown(root: FakeNode, ariaLabel: string): Promise<FakeNode> {
  const btn = find(
    root,
    (node) => node.localName === "button" && node.getAttribute("aria-label") === ariaLabel,
  );
  expect(btn).toBeDefined();
  fire(btn!, "click");
  await flushEffects();
  const menu = find(
    root,
    (node) => node.getAttribute("role") === "menu" && node.getAttribute("aria-label") === ariaLabel,
  );
  expect(menu).toBeDefined();
  return menu!;
}

/* ---------- 1. Fungsi murni lib/engine.ts ---------- */

describe("lib/engine.ts", () => {
  test("parseProviderValue membedakan mesin:id dengan profileId biasa", () => {
    expect(ENGINE_PREFIX).toBe("mesin:");
    expect(engineProviderValue("antigravity")).toBe("mesin:antigravity");
    expect(parseProviderValue("mesin:antigravity")).toEqual({ engine: "antigravity" });
    expect(parseProviderValue("mesin:lain")).toEqual({ engine: "lain" });
    expect(parseProviderValue("mesin:")).toEqual({ profileId: "mesin:" });
    expect(parseProviderValue("claude-utama")).toEqual({ profileId: "claude-utama" });
    expect(parseProviderValue("")).toEqual({ profileId: "" });
  });

  test("engineLabel dan harnessBadgeLabel memformat nama mesin dan model", () => {
    expect(engineLabel("antigravity")).toBe("Antigravity");
    expect(engineLabel("codex")).toBe("codex");
    expect(harnessBadgeLabel("antigravity", "gemini-2.5-pro")).toBe(
      "Antigravity · gemini-2.5-pro",
    );
    expect(harnessBadgeLabel("antigravity", "")).toBe("Antigravity");
    expect(harnessBadgeLabel("antigravity", undefined)).toBe("Antigravity");
  });

  test("agyModelLabel mengembalikan nama dari daftar, jatuh ke value, kosong jadi bawaan agent", () => {
    const models = [
      { value: "gemini-2.5-pro", name: "Gemini 2.5 Pro" },
      { value: "tanpa-nama", name: "" },
    ];
    expect(agyModelLabel(models, "")).toBe("Model bawaan agent");
    expect(agyModelLabel(models, undefined)).toBe("Model bawaan agent");
    expect(agyModelLabel(models, "gemini-2.5-pro")).toBe("Gemini 2.5 Pro");
    expect(agyModelLabel(models, "tanpa-nama")).toBe("tanpa-nama");
    expect(agyModelLabel(models, "model-asing")).toBe("model-asing");
  });

  test("readEngineModel dan writeEngineModel menyimpan JSON per mesin dan aman terhadap data rusak", () => {
    const store = createMemoryStorage();
    expect(readEngineModel("antigravity", store)).toBe("");

    writeEngineModel("antigravity", "gemini-2.5-pro", store);
    writeEngineModel("lain", "model-x", store);
    expect(readEngineModel("antigravity", store)).toBe("gemini-2.5-pro");
    expect(readEngineModel("lain", store)).toBe("model-x");
    expect(JSON.parse(store.getItem(STORAGE_ENGINE_MODEL) ?? "{}")).toEqual({
      antigravity: "gemini-2.5-pro",
      lain: "model-x",
    });

    // JSON rusak tidak melempar dan ditimpa bersih saat ditulis ulang.
    store.setItem(STORAGE_ENGINE_MODEL, "{rusak");
    expect(readEngineModel("antigravity", store)).toBe("");
    writeEngineModel("antigravity", "gemini-flash", store);
    expect(readEngineModel("antigravity", store)).toBe("gemini-flash");

    // Nilai bukan objek atau nilai bukan string diabaikan.
    store.setItem(STORAGE_ENGINE_MODEL, '["bukan-objek"]');
    expect(readEngineModel("antigravity", store)).toBe("");
    store.setItem(STORAGE_ENGINE_MODEL, '{"antigravity": 123}');
    expect(readEngineModel("antigravity", store)).toBe("");

    // Storage yang melempar galat tidak mengganggu pemanggil.
    const broken: StorageLike = {
      getItem() {
        throw new Error("akses ditolak");
      },
      setItem() {
        throw new Error("penuh");
      },
    };
    expect(readEngineModel("antigravity", broken)).toBe("");
    expect(() => writeEngineModel("antigravity", "m1", broken)).not.toThrow();
  });

  test("effortUntukMesin memetakan max ke xhigh dan opsi mesin hanya low/medium/high/xhigh", () => {
    expect(ENGINE_EFFORT_LEVELS).toEqual(["low", "medium", "high", "xhigh"]);
    expect(ENGINE_EFFORT_OPTIONS.map((opt) => opt.value)).toEqual([
      "",
      "low",
      "medium",
      "high",
      "xhigh",
    ]);
    expect(effortUntukMesin("")).toBe("");
    expect(effortUntukMesin("low")).toBe("low");
    expect(effortUntukMesin("medium")).toBe("medium");
    expect(effortUntukMesin("high")).toBe("high");
    expect(effortUntukMesin("xhigh")).toBe("xhigh");
    expect(effortUntukMesin("max")).toBe("xhigh");

    const sub = engineEffortSubmenu("max", () => {});
    expect(sub.value).toBe("xhigh");
    expect(sub.valueLabel).toBe("Ekstra");
    expect(sub.options.some((opt) => opt.value === "max")).toBe(false);
  });
});

/* ---------- 2. Composer dengan mesin Antigravity ---------- */

describe("Composer: mesin Antigravity", () => {
  test("menampilkan opsi Antigravity saat terpasang, sembunyikan sandbox, tawarkan bypass, kirim engine tanpa profileId", async () => {
    const created: SessionCreateInput[] = [];
    const modelFetches: string[] = [];
    const api = {
      nativePickerAvailable: async () => false,
      getSandbox: async () => SANDBOX_STANDAR,
      getAcpAgents: async () => [ANTIGRAVITY_INSTALLED],
      getAcpAgentModels: async (id: string) => {
        modelFetches.push(id);
        return AGY_MODELS;
      },
      createSession: async (input: SessionCreateInput) => {
        created.push(input);
        return SESI_HARNESS;
      },
    } as unknown as ApiClient;

    const root = mount(
      h(Composer, {
        api,
        defaultCwd: "/tmp/proyek",
        registry: REGISTRY,
        onCreated: () => {},
      }),
    );
    await flushEffects();

    // Sebelum mesin dipilih, kontrol sandbox tampil.
    expect(findByAttr(root, "id", "jk-no-sandbox")).toBeDefined();

    // Buka dropdown Provider: ada section "Agent eksternal" dengan opsi "Antigravity".
    const providerMenu = await bukaDropdown(root, "Provider");
    expect(providerMenu.textContent).toContain("Agent eksternal");
    const agyItem = find(
      providerMenu,
      (node) =>
        node.getAttribute("role") === "menuitemradio" &&
        (node.textContent ?? "").includes("Antigravity"),
    );
    expect(agyItem).toBeDefined();
    fire(agyItem!, "click");
    await flushEffects();

    expect(modelFetches).toEqual(["antigravity"]);

    // Kontrol sandbox disembunyikan untuk mesin.
    expect(findByAttr(root, "id", "jk-no-sandbox")).toBeUndefined();

    // Mode izin bypass tetap ditawarkan untuk mesin.
    const modeMenu = await bukaDropdown(root, "Mode izin");
    expect(modeMenu.textContent).toContain("Lewati izin");
    // Tutup menu mode izin dengan klik tombolnya lagi.
    const modeBtn = find(
      root,
      (node) => node.localName === "button" && node.getAttribute("aria-label") === "Mode izin",
    );
    fire(modeBtn!, "click");
    await flushEffects();

    // Pilih model agy.
    const modelMenu = await bukaDropdown(root, "Model");
    expect(modelMenu.textContent).toContain("Model bawaan agent");
    const geminiItem = find(
      modelMenu,
      (node) =>
        node.getAttribute("role") === "menuitemradio" &&
        (node.textContent ?? "").includes("Gemini 2.5 Pro"),
    );
    expect(geminiItem).toBeDefined();
    fire(geminiItem!, "click");
    await flushEffects();

    // Kirim sesi: engine & engineModel dikirim TANPA profileId/model.
    isiTextarea(root, "Bantu cek repo");
    await flushEffects();
    const form = find(root, (node) => node.className.includes("jk-composer"));
    expect(form).toBeDefined();
    fire(form!, "submit");
    await flushEffects();

    expect(created).toHaveLength(1);
    expect(created[0]?.engine).toBe("antigravity");
    expect(created[0]?.engineModel).toBe("gemini-2.5-pro");
    expect(created[0]?.profileId).toBeUndefined();
    expect(created[0]?.model).toBeUndefined();
    expect(created[0]?.sandbox).toBeUndefined();

    // Pilihan mesin dan model terakhir tersimpan di localStorage.
    expect(memStorage.getItem("jejak.provider")).toBe("mesin:antigravity");
    expect(readEngineModel("antigravity", memStorage)).toBe("gemini-2.5-pro");
  });

  test("tidak menampilkan Agent eksternal bila antigravity tidak terpasang dan tidak memakai nilai tersimpan", async () => {
    memStorage.setItem("jejak.provider", "mesin:antigravity");
    const api = {
      nativePickerAvailable: async () => false,
      getSandbox: async () => {
        throw new Error("tak ada");
      },
      getAcpAgents: async () => [{ ...ANTIGRAVITY_INSTALLED, installed: false }],
      getAcpAgentModels: async () => AGY_MODELS,
      createSession: async () => SESI_BIASA,
    } as unknown as ApiClient;

    const root = mount(
      h(Composer, {
        api,
        defaultCwd: "/tmp/proyek",
        registry: REGISTRY,
        onCreated: () => {},
      }),
    );
    await flushEffects();

    const providerMenu = await bukaDropdown(root, "Provider");
    expect(providerMenu.textContent).not.toContain("Agent eksternal");
    expect(providerMenu.textContent).not.toContain("Antigravity");
  });

  test("state model bukan siap menampilkan hint server dan tombol kirim tetap aktif", async () => {
    memStorage.setItem("jejak.provider", "mesin:antigravity");
    const api = {
      nativePickerAvailable: async () => false,
      getSandbox: async () => {
        throw new Error("tak ada");
      },
      getAcpAgents: async () => [ANTIGRAVITY_INSTALLED],
      getAcpAgentModels: async () => ({
        state: "belum-login",
        models: [],
        thoughtLevels: [],
        hint: "Jalankan agy acp --login di terminal.",
      }),
      createSession: async () => SESI_HARNESS,
    } as unknown as ApiClient;

    const root = mount(
      h(Composer, {
        api,
        defaultCwd: "/tmp/proyek",
        registry: REGISTRY,
        onCreated: () => {},
      }),
    );
    await flushEffects();
    await flushEffects();
    await flushEffects();

    expect(root.textContent).toContain("Jalankan agy acp --login di terminal.");
    isiTextarea(root, "Tes kirim");
    await flushEffects();

    const sendBtn = find(root, (node) => node.className === "jk-send");
    expect(sendBtn).toBeDefined();
    expect(sendBtn!.getAttribute("disabled")).toBeNull();
  });

  test("mode izin bypass bertahan saat mesin Antigravity dipilih, dengan peringatan agent eksternal", async () => {
    const api = {
      nativePickerAvailable: async () => false,
      getSandbox: async () => {
        throw new Error("tak ada");
      },
      getAcpAgents: async () => [ANTIGRAVITY_INSTALLED],
      getAcpAgentModels: async () => AGY_MODELS,
      createSession: async () => SESI_HARNESS,
    } as unknown as ApiClient;

    const root = mount(
      h(Composer, {
        api,
        defaultCwd: "/tmp/proyek",
        registry: REGISTRY,
        onCreated: () => {},
      }),
    );
    await flushEffects();

    // Pilih bypass saat masih memakai profil biasa.
    const modeMenu = await bukaDropdown(root, "Mode izin");
    const bypassItem = find(
      modeMenu,
      (node) =>
        node.getAttribute("role") === "menuitemradio" &&
        (node.textContent ?? "").includes("Lewati izin"),
    );
    expect(bypassItem).toBeDefined();
    fire(bypassItem!, "click");
    await flushEffects();
    expect(root.textContent).toContain("Saya mengerti risikonya");

    expect(root.textContent).not.toContain(ENGINE_BYPASS_WARNING);

    // Pindah ke Antigravity: bypass tetap dipilih dan peringatan agent eksternal ikut tampil.
    const providerMenu = await bukaDropdown(root, "Provider");
    const agyItem = find(
      providerMenu,
      (node) =>
        node.getAttribute("role") === "menuitemradio" &&
        (node.textContent ?? "").includes("Antigravity"),
    );
    fire(agyItem!, "click");
    await flushEffects();

    const modeBtn = find(
      root,
      (node) => node.localName === "button" && node.getAttribute("aria-label") === "Mode izin",
    );
    expect(modeBtn?.textContent).toContain("Lewati izin");
    expect(root.textContent).toContain("Saya mengerti risikonya");
    expect(root.textContent).toContain(ENGINE_BYPASS_WARNING);
  });
});

/* ---------- 3. ReplyBar sesi harness ---------- */

describe("ReplyBar: sesi harness", () => {
  test("tidak menampilkan section Provider, memanggil setSessionProvider hanya dengan model, menyembunyikan sandbox, dan menawarkan bypass", async () => {
    const providerCalls: { id: string; selection: { profileId?: string; model?: string } }[] = [];
    let modelCalls = 0;
    const api = {
      getSandbox: async () => SANDBOX_STANDAR,
      getAcpAgentModels: async () => {
        modelCalls += 1;
        return AGY_MODELS;
      },
      setSessionProvider: async (
        id: string,
        selection: { profileId?: string; model?: string },
      ) => {
        providerCalls.push({ id, selection });
        return SESI_HARNESS;
      },
    } as unknown as ApiClient;

    const root = mount(
      h(ReplyBar, {
        api,
        session: SESI_HARNESS,
        refresh: async () => {},
        registry: REGISTRY,
        onInterrupt: () => {},
        interrupting: false,
      }),
    );
    await flushEffects();

    expect(modelCalls).toBe(1);

    // Dropdown sandbox tidak ada; teks keterangan sandbox tampil.
    expect(findByAttr(root, "aria-label", "Sandbox sesi")).toBeUndefined();
    expect(root.textContent).toContain("Sandbox Jejak tidak berlaku untuk agent eksternal");

    // Mode izin memuat opsi bypass.
    const modeMenu = await bukaDropdown(root, "Mode izin sesi");
    expect(modeMenu.textContent).toContain("Lewati izin");
    const modeBtn = find(
      root,
      (node) =>
        node.localName === "button" && node.getAttribute("aria-label") === "Mode izin sesi",
    );
    fire(modeBtn!, "click");
    await flushEffects();

    // Menu model: section Model ada, section Provider tidak ada, submenu Upaya ada.
    const modelMenu = await bukaDropdown(root, "Model sesi");
    const titles = findAll(modelMenu, (node) => node.className === "jk-dd-title").map(
      (node) => node.textContent,
    );
    expect(titles).toEqual(["Model"]);
    expect(modelMenu.textContent).not.toContain("Provider");
    expect(modelMenu.textContent).toContain("Upaya");

    const sonnetItem = find(
      modelMenu,
      (node) =>
        node.getAttribute("role") === "menuitemradio" &&
        (node.textContent ?? "").includes("Claude Sonnet"),
    );
    expect(sonnetItem).toBeDefined();
    fire(sonnetItem!, "click");
    await flushEffects();

    expect(providerCalls).toEqual([
      { id: SESI_HARNESS.id, selection: { model: "claude-sonnet-agy" } },
    ]);
    expect("profileId" in (providerCalls[0]?.selection ?? {})).toBe(false);
  });
});

/* ---------- 4. SessionHeader & Timeline footer result ---------- */

describe("SessionHeader: lencana harness", () => {
  test("menampilkan lencana Antigravity · model untuk sesi harness dan tidak untuk sesi biasa", () => {
    const withModel = mount(
      h(SessionHeader, {
        session: SESI_HARNESS,
        status: "selesai",
        onMenu: () => {},
        panelOpen: false,
        onTogglePanel: () => {},
      }),
    );
    const badge1 = find(withModel, (node) => node.className === "jk-harness-badge");
    expect(badge1?.textContent).toBe("Antigravity · gemini-2.5-pro");

    const withoutModel = mount(
      h(SessionHeader, {
        session: { ...SESI_HARNESS, model: undefined },
        status: "selesai",
        onMenu: () => {},
        panelOpen: false,
        onTogglePanel: () => {},
      }),
    );
    const badge2 = find(withoutModel, (node) => node.className === "jk-harness-badge");
    expect(badge2?.textContent).toBe("Antigravity");

    const regular = mount(
      h(SessionHeader, {
        session: SESI_BIASA,
        status: "selesai",
        onMenu: () => {},
        panelOpen: false,
        onTogglePanel: () => {},
      }),
    );
    expect(find(regular, (node) => node.className === "jk-harness-badge")).toBeUndefined();
  });
});

describe("Timeline: footer result token agent eksternal", () => {
  test("menampilkan jumlah token bila tidak ada biaya tetapi ada inputTokens/outputTokens", () => {
    const root = mount(
      h(Timeline, {
        items: [
          {
            kind: "result",
            ok: true,
            inputTokens: 1200,
            outputTokens: 350,
          },
        ],
        connection: "terhubung",
        cwd: "/tmp/proyek",
        onDecide: async () => {},
      }),
    );
    const footer = find(root, (node) => node.className === "jk-result");
    expect(footer).toBeDefined();
    const tokenSpan = find(
      footer!,
      (node) =>
        node.localName === "span" &&
        node.getAttribute("title") === "Token giliran ini; biaya ditanggung kuota akun agent",
    );
    expect(tokenSpan).toBeDefined();
    expect(tokenSpan?.textContent).toBe("1.550 token");
  });

  test("sesi SDK dengan costUsd tetap menampilkan biaya SDK tanpa label token", () => {
    const root = mount(
      h(Timeline, {
        items: [
          {
            kind: "result",
            ok: true,
            costUsd: 0.12,
            inputTokens: 1200,
            outputTokens: 350,
          },
        ],
        connection: "terhubung",
        cwd: "/tmp/proyek",
        onDecide: async () => {},
      }),
    );
    const footer = find(root, (node) => node.className === "jk-result");
    expect(footer?.textContent).toContain("SDK $0,12");
    expect(footer?.textContent).not.toContain("1.550 token");
  });
});

describe("Timeline: footer result durasi", () => {
  test("total sesi hanya tampil di result terakhir", () => {
    const root = mount(
      h(Timeline, {
        items: [
          { kind: "user", text: "satu" },
          { kind: "result", ok: true, durationMs: 1500, totalDurationMs: 1500 },
          { kind: "user", text: "dua" },
          { kind: "result", ok: true, durationMs: 2500, totalDurationMs: 4000 },
        ],
        connection: "terhubung",
        cwd: "/tmp/proyek",
        onDecide: async () => {},
      }),
    );
    const footers = findAll(root, (node) => node.className === "jk-result");
    expect(footers).toHaveLength(2);
    expect(footers[0]?.textContent).toContain("1 dtk");
    expect(footers[0]?.textContent).not.toContain("total sesi");
    expect(footers[1]?.textContent).toContain("2 dtk");
    expect(footers[1]?.textContent).toContain("total sesi 4 dtk");
  });
});

describe("harnessBadgeModel", () => {
  test("model bawaan memakai label model aktif dari agent", () => {
    expect(
      harnessBadgeModel({ harnessActiveModel: "gemini-4-neon", harnessActiveModelLabel: "Gemini 4 Neon" }),
    ).toBe("Gemini 4 Neon");
  });
  test("pilihan yang cocok dengan model aktif memakai labelnya", () => {
    expect(
      harnessBadgeModel({
        model: "gemini-4-carbon",
        harnessActiveModel: "gemini-4-carbon",
        harnessActiveModelLabel: "Gemini 4 Carbon",
      }),
    ).toBe("Gemini 4 Carbon");
  });
  test("pilihan baru yang belum dilaporkan agent memakai id pilihan", () => {
    expect(
      harnessBadgeModel({
        model: "claude-opus-5-5",
        harnessActiveModel: "gemini-4-carbon",
        harnessActiveModelLabel: "Gemini 4 Carbon",
      }),
    ).toBe("claude-opus-5-5");
  });
  test("tanpa label dan tanpa pilihan", () => {
    expect(harnessBadgeModel({ harnessActiveModel: "x-1" })).toBe("x-1");
    expect(harnessBadgeModel({})).toBeUndefined();
  });
});
