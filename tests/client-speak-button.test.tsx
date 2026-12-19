import { afterEach, describe, expect, test } from "bun:test";
import { h, render, type ComponentChild, type VNode } from "preact";
import { Markdown } from "../src/client/components/Markdown";
import { SpeakButton } from "../src/client/components/SpeakButton";
import { Timeline } from "../src/client/components/Timeline";
import type { DesktopBridge } from "../src/client/lib/desktop";
import {
  NATIVE_SPEECH_COMMANDS,
  NATIVE_SPEECH_EVENT,
  type SpeechEventTarget,
  type SpeechSynthesisHost,
  type SpeechSynthesisUtteranceLike,
  type SpeechSynthesisVoiceLike,
} from "../src/client/lib/speech-out";
import { createSpeechOutStore, resetSharedSpeechOut } from "../src/client/lib/use-speech-out";
import type { TimelineItem } from "../src/client/lib/timeline";
import { findAll, fire, flushEffects, installDom, mount, type FakeNode } from "./helpers/dom";

/* ---------- Helper VNode ---------- */

function propVNode(node: VNode): Record<string, unknown> {
  return node.props as Record<string, unknown>;
}

function cariVNode(node: ComponentChild, predikat: (vnode: VNode) => boolean): VNode[] {
  const hasil: VNode[] = [];
  const jalan = (child: ComponentChild): void => {
    if (child === null || child === undefined || typeof child !== "object") return;
    if (Array.isArray(child)) {
      for (const item of child) jalan(item);
      return;
    }
    const vnode = child as VNode;
    if (predikat(vnode)) hasil.push(vnode);
    const children = (vnode.props as { children?: ComponentChild } | undefined)?.children;
    if (children !== undefined) jalan(children);
  };
  jalan(node);
  return hasil;
}

function teksVNode(node: ComponentChild): string {
  if (node === null || node === undefined || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(teksVNode).join("");
  if (typeof node === "object") {
    const children = ((node as VNode).props as { children?: ComponentChild } | undefined)?.children;
    return teksVNode(children);
  }
  return "";
}

/* ---------- Tiruan ---------- */

function jembatanPalsu(
  jawab: Record<string, unknown | ((args?: Record<string, unknown>) => unknown)>,
) {
  const panggilan: { cmd: string; args?: Record<string, unknown> }[] = [];
  const bridge: DesktopBridge = {
    invoke<T = unknown>(cmd: string, args?: Record<string, unknown>): Promise<T> {
      panggilan.push(args === undefined ? { cmd } : { cmd, args });
      if (!(cmd in jawab)) return Promise.reject(new Error(`perintah tak dikenal: ${cmd}`));
      const nilai = jawab[cmd];
      if (nilai instanceof Error) return Promise.reject(nilai);
      const hasil =
        typeof nilai === "function" ? (nilai as (a?: unknown) => unknown)(args) : nilai;
      return Promise.resolve(hasil as T);
    },
  };
  return { bridge, panggilan };
}

function targetPalsu() {
  const pendengar = new Map<string, Set<(event: Event) => void>>();
  const target: SpeechEventTarget = {
    addEventListener(type, listener) {
      if (!pendengar.has(type)) pendengar.set(type, new Set());
      pendengar.get(type)!.add(listener);
    },
    removeEventListener(type, listener) {
      pendengar.get(type)?.delete(listener);
    },
  };
  return {
    target,
    kirim(detail: unknown) {
      for (const l of [...(pendengar.get(NATIVE_SPEECH_EVENT) ?? [])]) {
        l({ detail } as unknown as Event);
      }
    },
  };
}

class UtterancePalsu implements SpeechSynthesisUtteranceLike {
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

const tunda = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/* ---------- Store Bacakan ---------- */

describe("createSpeechOutStore", () => {
  test("memilih native, toggle memulai dan berhenti, serta selesai dari event membersihkan status", async () => {
    let nextId = 1;
    const { bridge, panggilan } = jembatanPalsu({
      bacakan_status: { tersedia: true, suara: "Damayanti", kualitas: "default" },
      bacakan: () => ({ id: nextId++, suara: "Damayanti" }),
      bacakan_berhenti: null,
    });
    const ev = targetPalsu();
    const store = createSpeechOutStore({ bridge, target: ev.target, synthesisHost: {} });

    expect(store.supported).toBe(false);
    expect(await store.detect()).toBe("native");
    expect(store.supported).toBe(true);
    expect(store.source).toBe("native");

    store.toggle("msg-1", "Halo **dunia**");
    expect(store.activeKey).toBe("msg-1");
    await tunda();
    expect(panggilan.at(-1)).toEqual({
      cmd: NATIVE_SPEECH_COMMANDS.speak,
      args: { teks: "Halo dunia", lang: "id-ID" },
    });

    // Event selesai mengembalikan tombol ke keadaan diam.
    ev.kirim({ jenis: "selesai", id: 1 });
    expect(store.activeKey).toBeNull();

    // Pindah ke pesan lain lalu klik lagi untuk berhenti.
    store.toggle("msg-1", "Pertama");
    await tunda();
    store.toggle("msg-2", "Kedua");
    expect(store.activeKey).toBe("msg-2");
    await tunda();
    // Event batal milik pesan pertama tak mengganggu pesan kedua.
    ev.kirim({ jenis: "batal", id: 2 });
    expect(store.activeKey).toBe("msg-2");

    store.toggle("msg-2", "Kedua");
    expect(store.activeKey).toBeNull();
    expect(panggilan.at(-1)?.cmd).toBe(NATIVE_SPEECH_COMMANDS.stop);
    store.dispose();
  });

  test("cadangan ke speechSynthesis di luar cangkang dan tidak tersedia bila keduanya absen", async () => {
    const ucapan: UtterancePalsu[] = [];
    const synthesisHost: SpeechSynthesisHost = {
      speechSynthesis: {
        speak(u) {
          ucapan.push(u as UtterancePalsu);
        },
        cancel() {},
      },
      SpeechSynthesisUtterance: UtterancePalsu,
    };
    const webStore = createSpeechOutStore({ synthesisHost });
    expect(webStore.supported).toBe(true);
    expect(webStore.source).toBe("web");
    webStore.toggle("a", "Isi pesan");
    expect(webStore.activeKey).toBe("a");
    expect(ucapan[0]?.text).toBe("Isi pesan");
    ucapan[0]?.onend?.();
    expect(webStore.activeKey).toBeNull();
    webStore.dispose();

    const kosong = createSpeechOutStore({ synthesisHost: {} });
    expect(kosong.supported).toBe(false);
    expect(kosong.source).toBeNull();
    kosong.dispose();
  });
});

/* ---------- Komponen SpeakButton & Markdown ---------- */

describe("SpeakButton", () => {
  test("keadaan diam menampilkan Bacakan dan ikon volume", () => {
    let diklik = 0;
    const vnode = SpeakButton({
      speaking: false,
      onToggle: () => {
        diklik += 1;
      },
    }) as VNode;
    expect(vnode.type).toBe("button");
    expect(propVNode(vnode)["aria-pressed"]).toBe(false);
    expect(propVNode(vnode)["aria-label"]).toBe("Bacakan");
    expect(String(propVNode(vnode)["class"])).not.toContain("jk-speak-active");
    expect(teksVNode(vnode)).toBe("Bacakan");
    (propVNode(vnode)["onClick"] as () => void)();
    expect(diklik).toBe(1);
  });

  test("keadaan membacakan berubah menjadi Berhenti dengan aria-pressed true", () => {
    const vnode = SpeakButton({ speaking: true, onToggle: () => {} }) as VNode;
    expect(propVNode(vnode)["aria-pressed"]).toBe(true);
    expect(propVNode(vnode)["aria-label"]).toBe("Berhenti");
    expect(String(propVNode(vnode)["class"])).toContain("jk-speak-active");
    expect(teksVNode(vnode)).toBe("Berhenti");
  });

  test("Markdown menaruh aksi tambahan di dekat tombol salin dalam .jk-md-actions", () => {
    const vnode = Markdown({
      text: "Halo",
      actions: h(SpeakButton, { speaking: false, onToggle: () => {} }),
    });
    const wadah = cariVNode(vnode, (n) => propVNode(n)["class"] === "jk-md-actions");
    expect(wadah).toHaveLength(1);
    const anak = propVNode(wadah[0]!)["children"] as VNode[];
    expect(anak).toHaveLength(2);
    expect(anak[0]?.type as unknown).toBe(SpeakButton);
  });
});

/* ---------- Integrasi DOM Timeline ---------- */

describe("Timeline dengan tombol Bacakan", () => {
  let bersihkanDom: (() => void) | undefined;
  let akarTerpasang: FakeNode | undefined;

  afterEach(async () => {
    if (akarTerpasang !== undefined) {
      render(null, akarTerpasang as unknown as HTMLElement);
      await flushEffects();
      akarTerpasang = undefined;
    }
    resetSharedSpeechOut();
    delete (globalThis as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
    bersihkanDom?.();
    bersihkanDom = undefined;
  });

  const tombolBacakan = (root: FakeNode) =>
    findAll(root, (n) => n.localName === "button" && n.className.split(" ").includes("jk-speak"));

  test("jawaban agent menampilkan Bacakan, berubah jadi Berhenti saat aktif, dan berhenti saat selesai", async () => {
    bersihkanDom = installDom();
    let nextId = 1;
    const panggilan: { cmd: string; args?: Record<string, unknown> }[] = [];
    (globalThis as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = {
      invoke(cmd: string, args?: Record<string, unknown>) {
        panggilan.push(args === undefined ? { cmd } : { cmd, args });
        if (cmd === "bacakan_status") {
          return Promise.resolve({ tersedia: true, suara: "Damayanti", kualitas: "default" });
        }
        if (cmd === "bacakan") {
          return Promise.resolve({ id: nextId++, suara: "Damayanti" });
        }
        return Promise.resolve(null);
      },
    };

    const items: TimelineItem[] = [
      { kind: "user", text: "Apa kabar?" },
      { kind: "text", text: "Baik! Lihat [panduan](https://jejak.dev).\n\n```ts\n1\n```", depth: 0 },
      { kind: "text", text: "Jawaban kedua.", depth: 0 },
      { kind: "text", text: "Masih mengalir", depth: 0, streaming: true },
    ];

    const root = mount(
      h(Timeline, {
        items,
        connection: "terhubung",
        cwd: "/tmp",
        sessionId: "s_bacakan",
        onDecide: async () => {},
      }),
    );
    akarTerpasang = root;
    await flushEffects();
    await tunda();
    await flushEffects();

    // Hanya 2 jawaban selesai yang punya tombol Bacakan (bukan pesan pengguna atau streaming).
    // Status Bacakan dibaca async; beri waktu pada mesin yang pewaktunya kasar (Windows).
    for (let i = 0; i < 50 && tombolBacakan(root).length < 2; i += 1) {
      await tunda();
      await flushEffects();
    }
    const tombol = tombolBacakan(root);
    expect(tombol).toHaveLength(2);
    expect(tombol[0]?.textContent).toBe("Bacakan");
    expect(tombol[1]?.textContent).toBe("Bacakan");

    // Klik Bacakan pada jawaban pertama.
    fire(tombol[0]!, "click");
    await flushEffects();
    await tunda();
    await flushEffects();
    expect(tombolBacakan(root)[0]?.textContent).toBe("Berhenti");
    expect(tombolBacakan(root)[1]?.textContent).toBe("Bacakan");
    expect(panggilan.find((p) => p.cmd === "bacakan")).toEqual({
      cmd: "bacakan",
      args: { teks: "Baik! Lihat panduan.\n(blok kode)", lang: "id-ID" },
    });

    // Klik Bacakan pada jawaban kedua: tombol pertama kembali Bacakan, kedua jadi Berhenti.
    fire(tombolBacakan(root)[1]!, "click");
    await flushEffects();
    await tunda();
    await flushEffects();
    expect(tombolBacakan(root)[0]?.textContent).toBe("Bacakan");
    expect(tombolBacakan(root)[1]?.textContent).toBe("Berhenti");

    // Event selesai dari cangkang mengembalikan tombol kedua ke Bacakan.
    (window as unknown as { emit: (type: string, ev: Record<string, unknown>) => void }).emit(
      NATIVE_SPEECH_EVENT,
      { detail: { jenis: "selesai", id: 2 } },
    );
    await flushEffects();
    expect(tombolBacakan(root)[1]?.textContent).toBe("Bacakan");
  });

  test("tanpa jembatan native dan tanpa speechSynthesis tombol Bacakan tidak muncul", async () => {
    bersihkanDom = installDom();
    const items: TimelineItem[] = [{ kind: "text", text: "Jawaban agent.", depth: 0 }];
    const root = mount(
      h(Timeline, {
        items,
        connection: "terhubung",
        cwd: "/tmp",
        sessionId: "s_tanpa",
        onDecide: async () => {},
      }),
    );
    akarTerpasang = root;
    await flushEffects();
    expect(tombolBacakan(root)).toHaveLength(0);
  });
});
