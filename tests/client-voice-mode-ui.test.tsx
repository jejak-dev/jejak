import { afterEach, describe, expect, test } from "bun:test";
import { h, render, type ComponentChild, type VNode } from "preact";
import type { SessionInfo } from "../src/server/sessions/session-manager";
import { Composer } from "../src/client/components/Composer";
import { Icon } from "../src/client/components/Icon";
import { ReplyBar } from "../src/client/components/ReplyBar";
import { VoiceModeButton } from "../src/client/components/VoiceModeButton";
import { VoiceModePanel } from "../src/client/components/VoiceModePanel";
import { createApiClient, type ApiClient } from "../src/client/lib/api";
import type {
  SpeechRecognitionErrorEventLike,
  SpeechRecognitionEventLike,
  SpeechRecognitionLike,
} from "../src/client/lib/dictation";
import type {
  SpeechSynthesisLike,
  SpeechSynthesisUtteranceLike,
  SpeechSynthesisVoiceLike,
} from "../src/client/lib/speech-out";
import {
  isVoiceModeAvailable,
  useVoiceMode,
  type VoiceModeState,
} from "../src/client/lib/use-voice-mode";
import {
  fakeWindow,
  find,
  findAll,
  fire,
  fireDocument,
  flushEffects,
  installDom,
  mount,
} from "./helpers/dom";

/* ---------- Helper VNode ---------- */

function findVNodes(node: ComponentChild, predicate: (vnode: VNode) => boolean): VNode[] {
  if (node === null || node === undefined || typeof node === "boolean") return [];
  if (typeof node === "string" || typeof node === "number") return [];
  if (Array.isArray(node)) return node.flatMap((child) => findVNodes(child, predicate));
  const vnode = node as VNode;
  const self = predicate(vnode) ? [vnode] : [];
  const children = (vnode.props as { children?: ComponentChild } | undefined)?.children;
  return self.concat(findVNodes(children, predicate));
}

function textVNode(node: ComponentChild): string {
  if (node === null || node === undefined || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textVNode).join("");
  const vnode = node as VNode;
  return textVNode((vnode.props as { children?: ComponentChild } | undefined)?.children);
}

const NOOP = (): void => {};

function voiceState(overrides: Partial<VoiceModeState> = {}): VoiceModeState {
  return {
    available: true,
    active: false,
    phase: "diam",
    transcript: "",
    answer: "",
    tapButton: NOOP,
    interruptSpeaking: NOOP,
    stop: NOOP,
    dismissNotice: NOOP,
    ...overrides,
  };
}

/* ---------- Pengujian ketersediaan & VNode ---------- */

describe("isVoiceModeAvailable", () => {
  test("hanya tersedia bila dikte DAN bacakan tersedia", () => {
    expect(isVoiceModeAvailable("native", "native")).toBe(true);
    expect(isVoiceModeAvailable("web", "web")).toBe(true);
    expect(isVoiceModeAvailable("native", "web")).toBe(true);
    expect(isVoiceModeAvailable("web", null)).toBe(false);
    expect(isVoiceModeAvailable(null, "web")).toBe(false);
    expect(isVoiceModeAvailable(null, null)).toBe(false);
  });
});

describe("VoiceModeButton", () => {
  test("tidak dirender saat mode suara tidak tersedia", () => {
    expect(VoiceModeButton({ voice: undefined })).toBeNull();
    expect(VoiceModeButton({ voice: voiceState({ available: false }) })).toBeNull();
  });

  test("menampilkan tombol berikon gelombang dengan tooltip 'Bicara dengan Jejak'", () => {
    const calls: string[] = [];
    const tree = VoiceModeButton({
      voice: voiceState({
        tapButton: () => calls.push("tap"),
      }),
      onBeforeStart: () => calls.push("before"),
    }) as unknown as ComponentChild;

    const btn = findVNodes(
      tree,
      (v) => v.type === "button" && String((v.props as Record<string, unknown>).class ?? "").includes("jk-voice-btn"),
    )[0];
    expect(btn).toBeDefined();
    const props = btn!.props as Record<string, unknown>;
    expect(props.title).toBe("Bicara dengan Jejak");
    expect(props["aria-label"]).toBe("Bicara dengan Jejak");
    expect(props["aria-pressed"]).toBe(false);

    const icons = findVNodes(btn!, (v) => v.type === Icon);
    expect(icons).toHaveLength(1);
    expect((icons[0]!.props as Record<string, unknown>).name).toBe("waveform");

    (props.onClick as () => void)();
    expect(calls).toEqual(["before", "tap"]);
  });

  test("saat berbicara tooltip menunjukkan aksi potong dan tidak memanggil onBeforeStart", () => {
    const calls: string[] = [];
    const tree = VoiceModeButton({
      voice: voiceState({
        active: true,
        phase: "berbicara",
        tapButton: () => calls.push("tap"),
      }),
      onBeforeStart: () => calls.push("before"),
    }) as unknown as ComponentChild;

    const btn = findVNodes(
      tree,
      (v) => v.type === "button" && String((v.props as Record<string, unknown>).class ?? "").includes("jk-voice-btn"),
    )[0];
    const props = btn!.props as Record<string, unknown>;
    expect(props["aria-pressed"]).toBe(true);
    expect(props.title).toBe("Potong dan dengarkan lagi");

    (props.onClick as () => void)();
    expect(calls).toEqual(["tap"]);
  });

  test("menampilkan popover pesan singkat saat diam dan tombol tutup memanggil dismissNotice", () => {
    let dismissed = false;
    const tree = VoiceModeButton({
      voice: voiceState({
        active: false,
        notice: "Tidak ada suara selama 30 detik. Mode suara berhenti.",
        dismissNotice: () => {
          dismissed = true;
        },
      }),
    }) as unknown as ComponentChild;

    expect(textVNode(tree)).toContain("Tidak ada suara selama 30 detik");
    const closeBtn = findVNodes(
      tree,
      (v) => v.type === "button" && (v.props as Record<string, unknown>)["aria-label"] === "Tutup pesan mode suara",
    )[0];
    expect(closeBtn).toBeDefined();
    ((closeBtn!.props as Record<string, unknown>).onClick as () => void)();
    expect(dismissed).toBe(true);
  });
});

describe("VoiceModePanel", () => {
  test("tidak tampil saat mode suara diam", () => {
    expect(VoiceModePanel({ voice: undefined })).toBeNull();
    expect(VoiceModePanel({ voice: voiceState({ active: false }) })).toBeNull();
  });

  test("menampilkan indikator Mendengarkan…, Berpikir…, dan Berbicara… beserta transkrip, jawaban, dan tombol Selesai", () => {
    // Mendengarkan (belum ada teks -> petunjuk awal)
    const listening = VoiceModePanel({
      voice: voiceState({ active: true, phase: "mendengar" }),
    }) as unknown as ComponentChild;
    expect(textVNode(listening)).toContain("Mendengarkan…");
    expect(textVNode(listening)).toContain("Progresnya gimana?");
    expect(textVNode(listening)).toContain("Selesai");

    // Berpikir (ada transkrip & delta jawaban)
    const thinking = VoiceModePanel({
      voice: voiceState({
        active: true,
        phase: "berpikir",
        transcript: "Ada yang nunggu izin?",
        answer: "Satu sesi di erp-kis sedang menunggu izin.",
      }),
    }) as unknown as ComponentChild;
    expect(textVNode(thinking)).toContain("Berpikir…");
    expect(textVNode(thinking)).toContain("Ada yang nunggu izin?");
    expect(textVNode(thinking)).toContain("Satu sesi di erp-kis sedang menunggu izin.");

    // Berbicara (menampilkan tombol Potong dan Selesai)
    let cutCalled = false;
    let stopCalled = false;
    const speaking = VoiceModePanel({
      voice: voiceState({
        active: true,
        phase: "berbicara",
        transcript: "Progresnya gimana?",
        answer: "Semua sesi sudah selesai.",
        interruptSpeaking: () => {
          cutCalled = true;
        },
        stop: () => {
          stopCalled = true;
        },
      }),
    }) as unknown as ComponentChild;
    expect(textVNode(speaking)).toContain("Berbicara…");
    expect(textVNode(speaking)).toContain("Semua sesi sudah selesai.");
    expect(textVNode(speaking)).not.toContain("via ");
    const withModel = VoiceModePanel({
      voice: voiceState({
        active: true,
        phase: "berbicara",
        answer: "Semua sesi sudah selesai.",
        answeredBy: "kenari-id · deepseek-v4-1-flash",
      }),
    }) as unknown as ComponentChild;
    expect(textVNode(withModel)).toContain("via kenari-id · deepseek-v4-1-flash");

    const buttons = findVNodes(speaking, (v) => v.type === "button");
    const cutBtn = buttons.find((b) => textVNode(b) === "Potong");
    const doneBtn = buttons.find((b) => textVNode(b) === "Selesai");
    expect(cutBtn).toBeDefined();
    expect(doneBtn).toBeDefined();

    ((cutBtn!.props as Record<string, unknown>).onClick as () => void)();
    ((doneBtn!.props as Record<string, unknown>).onClick as () => void)();
    expect(cutCalled).toBe(true);
    expect(stopCalled).toBe(true);
  });
});

/* ---------- Pengujian hook useVoiceMode + Esc lewat DOM minimal ---------- */

class FakeRecognition implements SpeechRecognitionLike {
  static instances: FakeRecognition[] = [];
  continuous = false;
  interimResults = false;
  lang = "";
  started = false;
  aborted = false;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null = null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null = null;
  onend: (() => void) | null = null;
  constructor() {
    FakeRecognition.instances.push(this);
  }
  start(): void {
    this.started = true;
  }
  stop(): void {
    this.onend?.();
  }
  abort(): void {
    this.aborted = true;
  }
}

class FakeUtterance implements SpeechSynthesisUtteranceLike {
  readonly text: string;
  lang = "";
  voice: SpeechSynthesisVoiceLike | null = null;
  onstart: (() => void) | null = null;
  onend: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(text: string) {
    this.text = text;
  }
}

describe("useVoiceMode (DOM mount + Esc)", () => {
  const cleanups: Array<() => void> = [];

  afterEach(() => {
    while (cleanups.length > 0) cleanups.pop()?.();
    FakeRecognition.instances = [];
    const win = fakeWindow as unknown as Record<string, unknown>;
    delete win.SpeechRecognition;
    delete win.speechSynthesis;
    delete win.SpeechSynthesisUtterance;
    delete win.isSecureContext;
    delete (globalThis as Record<string, unknown>).__TAURI_INTERNALS__;
  });

  function installWebSpeech(opts: { recognition: boolean; synthesis: boolean }): void {
    const win = fakeWindow as unknown as Record<string, unknown>;
    win.isSecureContext = true;
    if (opts.recognition) {
      win.SpeechRecognition = FakeRecognition;
    }
    if (opts.synthesis) {
      const synth: SpeechSynthesisLike = {
        speak() {},
        cancel() {},
        getVoices() {
          return [];
        },
      };
      win.speechSynthesis = synth;
      win.SpeechSynthesisUtterance = FakeUtterance;
    }
  }

  function Harness({ api }: { api: ApiClient }) {
    const voice = useVoiceMode({ api });
    return h(
      "div",
      {},
      h(VoiceModePanel, { voice }),
      h(VoiceModeButton, { voice }),
    );
  }

  const fakeApi = {
    async streamNarator() {
      return { answer: "Semua aman." };
    },
  } as unknown as ApiClient;

  test("tombol disembunyikan bila hanya dikte yang tersedia (tanpa bacakan)", async () => {
    cleanups.push(installDom());
    installWebSpeech({ recognition: true, synthesis: false });
    const root = mount(h(Harness, { api: fakeApi }));
    cleanups.push(() => render(null, root as unknown as HTMLElement));
    await flushEffects();

    const buttons = findAll(root, (node) => node.localName === "button");
    expect(buttons).toHaveLength(0);
  });

  test("tombol tampil bila dikte dan bacakan tersedia, klik membuka panel, dan Esc menutupnya", async () => {
    cleanups.push(installDom());
    installWebSpeech({ recognition: true, synthesis: true });
    const root = mount(h(Harness, { api: fakeApi }));
    cleanups.push(() => render(null, root as unknown as HTMLElement));
    await flushEffects();

    const voiceBtn = find(
      root,
      (node) => node.localName === "button" && node.getAttribute("title") === "Bicara dengan Jejak",
    );
    expect(voiceBtn).toBeDefined();

    // Klik tombol -> panel terbuka dengan status "Mendengarkan…"
    fire(voiceBtn!, "click");
    await flushEffects();

    const panel = find(
      root,
      (node) =>
        node.getAttribute("role") === "region" &&
        node.getAttribute("aria-label") === "Mode suara narator",
    );
    expect(panel).toBeDefined();
    expect(panel!.textContent).toContain("Mendengarkan…");
    expect(FakeRecognition.instances).toHaveLength(1);
    expect(FakeRecognition.instances[0]?.started).toBe(true);

    // Tekan Esc -> panel tertutup & dikte dihentikan
    fireDocument("keydown", { key: "Escape" });
    await flushEffects();

    const panelAfter = find(root, (node) => node.getAttribute("role") === "region");
    expect(panelAfter).toBeUndefined();
    expect(FakeRecognition.instances[0]?.aborted).toBe(true);
  });

  test("di cangkang native tombol hanya tampil bila dikte_status dan bacakan_status keduanya tersedia", async () => {
    cleanups.push(installDom());
    (globalThis as Record<string, unknown>).__TAURI_INTERNALS__ = {
      invoke(cmd: string) {
        if (cmd === "dikte_status") return Promise.resolve({ tersedia: true, onDevice: true, izin: "granted" });
        if (cmd === "bacakan_status") return Promise.resolve({ tersedia: true, suara: "Damayanti", kualitas: "enhanced" });
        return Promise.reject(new Error(`tak dikenal: ${cmd}`));
      },
    };
    const root = mount(h(Harness, { api: fakeApi }));
    cleanups.push(() => render(null, root as unknown as HTMLElement));
    await flushEffects();
    await flushEffects();

    const voiceBtn = find(
      root,
      (node) => node.localName === "button" && node.getAttribute("title") === "Bicara dengan Jejak",
    );
    expect(voiceBtn).toBeDefined();
  });

  test("Composer dan ReplyBar menampilkan tombol mode suara di samping tombol dikte serta panel saat aktif", async () => {
    cleanups.push(installDom());
    installWebSpeech({ recognition: true, synthesis: true });
    const prevRO = (globalThis as Record<string, unknown>).ResizeObserver;
    (globalThis as Record<string, unknown>).ResizeObserver = class {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    };
    cleanups.push(() => {
      if (prevRO === undefined) delete (globalThis as Record<string, unknown>).ResizeObserver;
      else (globalThis as Record<string, unknown>).ResizeObserver = prevRO;
    });
    const fullApi = createApiClient({
      baseUrl: "http://127.0.0.1:3000",
      fetch: (async (url: RequestInfo | URL) => {
        const href = String(url);
        if (href.includes("/api/sandbox")) {
          return new Response(JSON.stringify({ config: { mode: "standar" }, defaults: {}, available: true }));
        }
        if (href.includes("/api/acp/agents")) {
          return new Response(JSON.stringify({ agents: [] }));
        }
        if (href.includes("/api/commands")) {
          return new Response(JSON.stringify({ commands: [], source: "bawaan" }));
        }
        return new Response(JSON.stringify({ ok: true }));
      }) as unknown as typeof fetch,
    });

    const activeVoice = voiceState({
      available: true,
      active: true,
      phase: "mendengar",
      transcript: "Halo Jejak",
    });

    const compRoot = mount(
      h(Composer, {
        api: fullApi,
        defaultCwd: "/tmp/projek",
        onCreated: NOOP,
        voiceMode: activeVoice,
      }),
    );
    cleanups.push(() => render(null, compRoot as unknown as HTMLElement));
    await flushEffects();

    expect(
      find(compRoot, (node) => node.localName === "button" && node.getAttribute("aria-label") === "Mulai dikte"),
    ).toBeDefined();
    expect(
      find(compRoot, (node) => node.localName === "button" && node.getAttribute("aria-label") === "Hentikan mode suara"),
    ).toBeDefined();
    expect(
      find(compRoot, (node) => node.getAttribute("role") === "region" && node.getAttribute("aria-label") === "Mode suara narator"),
    ).toBeDefined();

    const session: SessionInfo = {
      id: "s_1",
      title: "Sesi uji",
      prompt: "Halo",
      cwd: "/tmp/projek",
      profileId: "default",
      permissionMode: "default",
      status: "selesai",
      createdAt: "2026-12-18T10:00:00.000Z",
      updatedAt: "2026-12-18T10:05:00.000Z",
      eventCount: 2,
      pendingPermissions: 0,
      queued: 0,
    };
    const replyRoot = mount(
      h(ReplyBar, {
        api: fullApi,
        session,
        refresh: async () => {},
        onInterrupt: NOOP,
        interrupting: false,
        voiceMode: voiceState({ available: true, active: false }),
      }),
    );
    cleanups.push(() => render(null, replyRoot as unknown as HTMLElement));
    await flushEffects();

    expect(
      find(replyRoot, (node) => node.localName === "button" && node.getAttribute("aria-label") === "Mulai dikte"),
    ).toBeDefined();
    expect(
      find(replyRoot, (node) => node.localName === "button" && node.getAttribute("title") === "Bicara dengan Jejak"),
    ).toBeDefined();
  });
});
