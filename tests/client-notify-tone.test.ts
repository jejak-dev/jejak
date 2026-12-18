import { describe, expect, test } from "bun:test";
import type { ComponentChild, VNode } from "preact";
import { NotifyToneSettingsView } from "../src/client/components/NotifyToneSettings";
import {
  MAX_TONE_BYTES,
  NOTIFY_TONE_STORAGE_KEY,
  audioDataUrl,
  parseNotifyTone,
  readNotifyTone,
  toneFileError,
  writeNotifyTone,
} from "../src/client/lib/notify-tone";

class MemStorage {
  data = new Map<string, string>();
  full = false;
  getItem(key: string): string | null {
    return this.data.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    if (this.full) throw new Error("QuotaExceededError");
    this.data.set(key, value);
  }
  removeItem(key: string): void {
    this.data.delete(key);
  }
}

const TONE = { name: "ding.mp3", dataUrl: "data:audio/mpeg;base64,SUQz" };

describe("nada notifikasi", () => {
  test("simpan, baca, lalu hapus kembali ke bip bawaan", () => {
    const storage = new MemStorage();
    expect(readNotifyTone(storage)).toBeUndefined();
    expect(writeNotifyTone(TONE, storage)).toBe(true);
    expect(readNotifyTone(storage)).toEqual(TONE);
    expect(writeNotifyTone(undefined, storage)).toBe(true);
    expect(storage.data.has(NOTIFY_TONE_STORAGE_KEY)).toBe(false);
  });

  test("kuota penuh dilaporkan, tidak melempar", () => {
    const storage = new MemStorage();
    storage.full = true;
    expect(writeNotifyTone(TONE, storage)).toBe(false);
  });

  test("isi tersimpan yang bukan audio ditolak", () => {
    expect(parseNotifyTone("{rusak")).toBeUndefined();
    expect(parseNotifyTone(JSON.stringify({ name: "x", dataUrl: "data:text/html,<b>" }))).toBeUndefined();
    expect(parseNotifyTone(JSON.stringify(TONE))).toEqual(TONE);
  });

  test("validasi berkas: jenis dan ukuran", () => {
    expect(toneFileError({ name: "a.mp3", size: 1000, type: "audio/mpeg" })).toBeUndefined();
    expect(toneFileError({ name: "a.aiff", size: 1000, type: "" })).toBeUndefined();
    expect(toneFileError({ name: "a.png", size: 1000, type: "image/png" })).toContain("bukan audio");
    expect(toneFileError({ name: "a.mp3", size: 0, type: "audio/mpeg" })).toContain("kosong");
    expect(toneFileError({ name: "a.mp3", size: MAX_TONE_BYTES + 1, type: "audio/mpeg" })).toContain("1 MB");
  });

  test("data URL tanpa tipe audio dibetulkan dari ekstensi", () => {
    expect(audioDataUrl("data:audio/wav;base64,AA", "x.wav")).toBe("data:audio/wav;base64,AA");
    expect(audioDataUrl("data:application/octet-stream;base64,AA", "x.m4a")).toBe("data:audio/mp4;base64,AA");
    expect(audioDataUrl("data:;base64,AA", "x.mp3")).toBe("data:audio/mpeg;base64,AA");
    expect(audioDataUrl("data:;base64,AA", "x.txt")).toBeUndefined();
  });
});

function textOf(node: ComponentChild): string {
  if (node === null || node === undefined || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join("");
  const vnode = node as VNode;
  if (typeof vnode.type === "function") {
    return textOf((vnode.type as (props: unknown) => ComponentChild)(vnode.props));
  }
  return textOf((vnode.props as { children?: ComponentChild }).children);
}

describe("NotifyToneSettingsView", () => {
  const noop = (): void => undefined;
  const view = (tone: typeof TONE | undefined, error?: string) =>
    textOf(NotifyToneSettingsView({ tone, error, onFile: noop, onPreview: noop, onReset: noop }));

  test("tanpa nada khusus memakai bip bawaan", () => {
    const text = view(undefined);
    expect(text).toContain("Nada: Bip bawaan");
    expect(text).toContain("Unggah nada");
    expect(text).not.toContain("Pakai bip bawaan");
  });

  test("nada khusus menampilkan nama berkas dan tombol kembali ke bawaan", () => {
    const text = view(TONE, "Berkas terlalu besar.");
    expect(text).toContain("Nada: ding.mp3");
    expect(text).toContain("Pakai bip bawaan");
    expect(text).toContain("Berkas terlalu besar.");
  });
});
