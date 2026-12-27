import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { h, render } from "preact";
import { AndroidTab, type AndroidStreamDeps } from "../src/client/components/AndroidTab";
import { ReplyBar } from "../src/client/components/ReplyBar";
import { dropAttachments } from "../src/client/components/useAttachments";
import type { SessionInfo } from "../src/server/sessions/session-manager";
import { ApiError, type ApiClient } from "../src/client/lib/api";
import type { AndroidStatus } from "../src/client/lib/android-input";
import type { AndroidSocketLike } from "../src/client/lib/android-stream";
import { activeElement, asElement, FakeNode, find, findAll, fire, installDom } from "./helpers/dom";

let bersihkan: (() => void) | undefined;
let pulihkan: (() => void) | undefined;

beforeAll(() => {
  bersihkan = installDom();
  const globals = globalThis as Record<string, unknown>;
  const sebelumnya = globals["location"];
  globals["location"] = { protocol: "http:", host: "localhost:7777", hash: "" };
  pulihkan = () => {
    globals["location"] = sebelumnya;
  };
});

afterAll(() => {
  bersihkan?.();
  pulihkan?.();
});

function status(patch: Partial<AndroidStatus> = {}): AndroidStatus {
  return {
    tools: { adb: true, scrcpy: "5.1", emulator: true },
    devices: [],
    avds: [],
    ...patch,
  };
}

const EMULATOR = {
  serial: "emulator-5580",
  name: "Pixel",
  kind: "emulator",
  state: "siap",
  owned: true,
} as const;

function pasang(value: AndroidStatus | ApiError, extra: Record<string, unknown> = {}) {
  const calls: string[] = [];
  const api = {
    getAndroid: async () => {
      if (value instanceof ApiError) throw value;
      return value;
    },
    getFeatures: async () => ({ android: { enabled: false, locked: false } }),
    startAndroidAvd: async (name: string) => void calls.push(`start ${name}`),
    stopAndroidAvd: async (serial: string) => void calls.push(`stop ${serial}`),
    androidScreenshot: async () => new Blob(["png"], { type: "image/png" }),
  } as unknown as ApiClient;
  const sockets: { url: string; socket: AndroidSocketLike; sent: string[]; closed: boolean }[] = [];
  const deps: AndroidStreamDeps = {
    createDecoder: () => ({
      decodeQueueSize: 0,
      configure: () => {},
      decode: () => {},
      close: () => {},
    }),
    createSocket: (url) => {
      const entry = { url, sent: [] as string[], closed: false, socket: {} as AndroidSocketLike };
      entry.socket = {
        binaryType: "",
        send: (data) => void entry.sent.push(data),
        close: () => {
          entry.closed = true;
        },
        onmessage: null,
        onclose: null,
        onerror: null,
      };
      sockets.push(entry);
      return entry.socket;
    },
    scheduler: { raf: () => 1, cancelRaf: () => {} },
  };
  const root = asElement(new FakeNode("div"));
  render(h(AndroidTab, { api, deps, ...extra }), root as unknown as HTMLElement);
  return { root, calls, sockets, lepas: () => render(null, root as unknown as HTMLElement) };
}

async function tunggu(kondisi: () => boolean): Promise<void> {
  const batas = Date.now() + 2000;
  while (!kondisi()) {
    if (Date.now() > batas) throw new Error("kondisi tidak tercapai");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

const tombol = (root: FakeNode, teks: string) =>
  findAll(root, (n) => n.localName === "button").find((n) => n.textContent.trim() === teks);

describe("AndroidTab", () => {
  test("fitur mati menunjuk ke Pengaturan", async () => {
    const t = pasang(new ApiError("mati", 503));
    await tunggu(() => t.root.textContent.includes("Aktifkan di Pengaturan"));
    expect(t.root.textContent).toContain("Android dimatikan");
    t.lepas();
  });

  test("alat tak ada menampilkan pesan server", async () => {
    const t = pasang(
      status({
        tools: { adb: false, scrcpy: null, emulator: false, problem: "brew install scrcpy" },
      }),
    );
    await tunggu(() => t.root.textContent.includes("brew install scrcpy"));
    t.lepas();
  });

  test("tanpa perangkat", async () => {
    const t = pasang(status());
    await tunggu(() => t.root.textContent.includes("Nyalakan emulator atau hubungkan HP"));
    expect(t.sockets).toHaveLength(0);
    t.lepas();
  });

  test("tablet diberi label Tablet", async () => {
    const t = pasang(
      status({
        devices: [{ serial: "P1", name: "Redmi Pad Pro", kind: "fisik", state: "siap", tablet: true, owned: false }],
      }),
    );
    await tunggu(() => t.root.textContent.includes("Redmi Pad Pro · Tablet"));
    t.lepas();
  });

  test("belum diizinkan menjelaskan USB debugging", async () => {
    const t = pasang(
      status({
        devices: [
          { serial: "R1", name: "HP", kind: "fisik", state: "belum-diizinkan", owned: false },
        ],
      }),
    );
    await tunggu(() => t.root.textContent.includes("USB debugging"));
    expect(t.sockets).toHaveLength(0);
    t.lepas();
  });

  test("tanpa VideoDecoder dijelaskan", async () => {
    const t = pasang(status({ devices: [{ ...EMULATOR }] }), { deps: {} });
    await tunggu(() => t.root.textContent.includes("WebCodecs"));
    t.lepas();
  });

  test("satu perangkat siap tersambung sendiri; tombol, lampiran, dan lepas", async () => {
    const files: File[] = [];
    const t = pasang(status({ devices: [{ ...EMULATOR }] }), {
      onAttach: (value: File[]) => files.push(...value),
    });
    await tunggu(() => t.sockets.length === 1);
    expect(t.sockets[0]!.url).toContain("serial=emulator-5580&quality=otomatis");
    t.sockets[0]!.socket.onmessage?.({
      data: JSON.stringify({ t: "ready", width: 100, height: 200 }),
    });
    await tunggu(() => t.root.textContent.includes("Tersambung"));

    fire(tombol(t.root, "Kembali")!, "click");
    expect(t.sockets[0]!.sent).toEqual(['{"t":"key","k":"back"}']);

    fire(tombol(t.root, "Lampirkan ke chat")!, "click");
    await tunggu(() => files.length === 1);
    expect(files[0]!.name).toMatch(/^android-.*\.png$/);

    expect(tombol(t.root, "Matikan emulator")).toBeDefined();
    t.lepas();
    await tunggu(() => t.sockets[0]!.closed);
  });
});

type Area = FakeNode & { value: string };

async function tersambung() {
  const t = pasang(status({ devices: [{ ...EMULATOR }] }));
  await tunggu(() => t.sockets.length === 1);
  t.sockets[0]!.socket.onmessage?.({
    data: JSON.stringify({ t: "ready", width: 100, height: 200 }),
  });
  await tunggu(() => t.root.textContent.includes("Tersambung"));
  const area = find(t.root, (n) => n.localName === "textarea") as Area;
  const canvas = find(t.root, (n) => n.localName === "canvas")!;
  const sent = () => t.sockets[0]!.sent.map((raw) => JSON.parse(raw) as Record<string, unknown>);
  const emit = (type: string, extra: Record<string, unknown> = {}, target: FakeNode = area) => {
    const event: Record<string, unknown> = {
      type,
      target,
      key: "",
      stopped: false,
      defaultPrevented: false,
      preventDefault: () => void (event.defaultPrevented = true),
      stopPropagation: () => void (event.stopped = true),
      ...extra,
    };
    target.emit(type, event);
    return event;
  };
  const ketik = (text: string, extra: Record<string, unknown> = {}) => {
    area.value += text;
    emit("input", { inputType: "insertText", isComposing: false, ...extra });
  };
  area.value = "";
  emit("focus");
  return { ...t, area, canvas, sent, emit, ketik };
}

describe("textarea ketik", () => {
  test("teks dikirim dari input lalu textarea dikosongkan", async () => {
    const t = await tersambung();
    expect(t.area.getAttribute("aria-label")).toBe("Ketik ke perangkat Android");
    expect(t.canvas.getAttribute("tabindex")).toBeNull();
    t.ketik("halo");
    t.ketik("é");
    expect(t.sent()).toEqual([
      { t: "text", text: "halo" },
      { t: "paste", text: "é" },
    ]);
    expect(t.area.value).toBe("\u200B");
    t.lepas();
  });

  test("Backspace papan ketik HP dan tombol khusus", async () => {
    const t = await tersambung();
    t.emit("keydown", { key: "Unidentified", keyCode: 229 });
    t.area.value = "";
    t.emit("input", { inputType: "deleteContentBackward" });
    const enter = t.emit("keydown", { key: "Enter" });
    expect(enter.defaultPrevented).toBe(true);
    expect(t.sent()).toEqual([
      { t: "key", k: "backspace" },
      { t: "key", k: "enter" },
    ]);
    t.lepas();
  });

  test("huruf tidak bocor ke pintasan Jejak; pintasan aplikasi tidak dikirim; Esc melepas", async () => {
    const t = await tersambung();
    for (const key of ["n", "p", "/"]) {
      const event = t.emit("keydown", { key });
      expect(event.stopped).toBe(true);
      expect(event.defaultPrevented).toBe(false);
    }
    for (const key of ["k", "j"]) {
      const event = t.emit("keydown", { key, metaKey: true });
      expect([event.stopped, event.defaultPrevented]).toEqual([false, false]);
    }
    t.area.focus();
    expect(t.emit("keydown", { key: "Escape" }).stopped).toBe(true);
    expect(activeElement()).not.toBe(t.area);
    expect(t.sent()).toEqual([]);
    t.lepas();
  });

  test("komposisi urutan Chromium: input lalu compositionend", async () => {
    const t = await tersambung();
    t.emit("compositionstart");
    t.ketik("に", { inputType: "insertCompositionText", isComposing: true });
    expect(t.sent()).toEqual([]);
    t.emit("compositionend", { data: "に" });
    t.emit("input", { inputType: "insertText", isComposing: false });
    expect(t.sent()).toEqual([{ t: "paste", text: "に" }]);
    t.lepas();
  });

  test("komposisi urutan WebKit: insertFromComposition, compositionend, keydown 229", async () => {
    const t = await tersambung();
    t.emit("compositionstart");
    t.ketik("に", { inputType: "insertFromComposition", isComposing: false });
    t.emit("compositionend", { data: "に" });
    t.emit("keydown", { key: "Enter", keyCode: 229 });
    expect(t.sent()).toEqual([{ t: "paste", text: "に" }]);
    t.lepas();
  });

  test("komposisi urutan compositionend lalu input", async () => {
    const t = await tersambung();
    t.emit("compositionstart");
    t.area.value += "ab";
    t.emit("compositionend", { data: "ab" });
    t.emit("input", { inputType: "insertCompositionText", isComposing: false });
    expect(t.sent()).toEqual([{ t: "text", text: "ab" }]);
    t.lepas();
  });

  test("mouse dan pen memfokuskan textarea, sentuhan tidak; tombol Papan ketik", async () => {
    const t = await tersambung();
    const tekan = (pointerType: string, pointerId: number) =>
      t.emit(
        "pointerdown",
        { pointerType, pointerId, button: 0, clientX: 100, clientY: 16 },
        t.canvas,
      );
    t.area.blur();
    tekan("touch", 1);
    expect(activeElement()).not.toBe(t.area);
    tekan("mouse", 2);
    expect(activeElement()).toBe(t.area);
    t.area.blur();
    tekan("pen", 3);
    expect(activeElement()).toBe(t.area);
    fire(tombol(t.root, "Papan ketik")!, "click");
    expect(activeElement()).not.toBe(t.area);
    fire(tombol(t.root, "Papan ketik")!, "click");
    expect(activeElement()).toBe(t.area);
    t.lepas();
  });
});

describe("lampiran dari panel", () => {
  test("draf berkas diunggah sekali, juga setelah ReplyBar dipasang ulang", async () => {
    const globals = globalThis as Record<string, unknown>;
    const lama = [globals["ResizeObserver"], globals["FileReader"]];
    globals["ResizeObserver"] = class {
      observe(): void {}
      disconnect(): void {}
    };
    globals["FileReader"] = class {
      result = "data:image/png;base64,cG5n";
      onload: (() => void) | null = null;
      readAsDataURL(): void {
        queueMicrotask(() => this.onload?.());
      }
    };
    const uploads: string[] = [];
    const api = {
      getSandbox: async () => {
        throw new Error("tak tersedia");
      },
      listCommands: async () => ({ commands: [], source: "sdk" }),
      uploadAttachment: async (file: { name: string }) => {
        uploads.push(file.name);
        return { id: "a", name: file.name, path: `/x/${file.name}`, size: 3, image: true };
      },
    } as unknown as ApiClient;
    const draft = {
      text: "",
      nonce: 1,
      files: [new File(["png"], "android-1.png", { type: "image/png" })],
    };
    const props = {
      api,
      session: { id: "s1", cwd: "/tmp", status: "selesai", eventCount: 0 } as SessionInfo,
      refresh: async () => undefined,
      onInterrupt: () => undefined,
      interrupting: false,
      draft,
    };
    for (let i = 0; i < 2; i += 1) {
      const root = asElement(new FakeNode("div"));
      render(h(ReplyBar, props), root as unknown as HTMLElement);
      await new Promise((resolve) => setTimeout(resolve, 80));
      render(null, root as unknown as HTMLElement);
    }
    expect(uploads).toEqual(["android-1.png"]);
    // Lampiran per sesi hidup di tingkat modul; jangan bocor ke berkas tes lain.
    dropAttachments("s1");
    [globals["ResizeObserver"], globals["FileReader"]] = lama;
  });
});
