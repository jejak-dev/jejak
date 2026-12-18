import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import type { ComponentChild, VNode } from "preact";
import { SpeechVoiceSettingsView } from "../src/client/components/SpeechVoiceSettings";
import { Select } from "../src/client/components/Select";
import type { DesktopBridge } from "../src/client/lib/desktop";
import { createNativeSpeechOut, NATIVE_SPEECH_COMMANDS, type SpeechEventTarget } from "../src/client/lib/speech-out";
import {
  AUTO_VOICE_LABEL,
  NATIVE_VOICES_COMMAND,
  SPEECH_VOICE_STORAGE_KEY,
  hasHighQualityVoice,
  listNativeVoices,
  parseNativeVoices,
  readSpeechVoice,
  voiceLabel,
  voiceOptions,
  writeSpeechVoice,
  type NativeVoice,
} from "../src/client/lib/speech-voice";

const DAMAYANTI: NativeVoice = {
  id: "com.apple.voice.compact.id-ID.Damayanti",
  nama: "Damayanti",
  bahasa: "id-ID",
  kualitas: "default",
};
const PREMIUM: NativeVoice = {
  id: "com.apple.voice.premium.id-ID.Damayanti",
  nama: "Damayanti",
  bahasa: "id-ID",
  kualitas: "premium",
};

class MemStorage {
  data = new Map<string, string>();
  getItem(key: string): string | null {
    return this.data.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.data.set(key, value);
  }
  removeItem(key: string): void {
    this.data.delete(key);
  }
}

let asli: unknown;
let storage: MemStorage;
beforeEach(() => {
  asli = (globalThis as { localStorage?: unknown }).localStorage;
  storage = new MemStorage();
  (globalThis as { localStorage?: unknown }).localStorage = storage;
});
afterEach(() => {
  (globalThis as { localStorage?: unknown }).localStorage = asli;
});

function jembatan(jawab: (cmd: string, args?: Record<string, unknown>) => unknown) {
  const panggilan: { cmd: string; args?: Record<string, unknown> }[] = [];
  const bridge: DesktopBridge = {
    invoke<T = unknown>(cmd: string, args?: Record<string, unknown>): Promise<T> {
      panggilan.push({ cmd, ...(args === undefined ? {} : { args }) });
      try {
        return Promise.resolve(jawab(cmd, args) as T);
      } catch (caught) {
        return Promise.reject(caught);
      }
    },
  };
  return { bridge, panggilan };
}

describe("speech-voice", () => {
  test("parseNativeVoices membuang entri rusak dan menormalkan kualitas", () => {
    expect(
      parseNativeVoices([
        { id: PREMIUM.id, nama: "Damayanti", bahasa: "id-ID", kualitas: "premium" },
        { id: "x", nama: "Aneh", bahasa: "id-ID", kualitas: "super" },
        { id: "", nama: "Kosong" },
        "bukan objek",
        { nama: "Tanpa id" },
      ]),
    ).toEqual([PREMIUM, { id: "x", nama: "Aneh", bahasa: "id-ID", kualitas: "default" }]);
    expect(parseNativeVoices(null)).toEqual([]);
  });

  test("listNativeVoices: undefined tanpa jembatan atau perintah tak dikenal", async () => {
    expect(await listNativeVoices(undefined, "id-ID")).toBeUndefined();
    const gagal = jembatan(() => {
      throw new Error("perintah tak dikenal");
    });
    expect(await listNativeVoices(gagal.bridge, "id-ID")).toBeUndefined();
    const ok = jembatan(() => [PREMIUM]);
    expect(await listNativeVoices(ok.bridge, "id-ID")).toEqual([PREMIUM]);
    expect(ok.panggilan).toEqual([{ cmd: NATIVE_VOICES_COMMAND, args: { lang: "id-ID" } }]);
  });

  test("label dan opsi: otomatis dulu, pilihan yang hilang tetap tampil", () => {
    expect(voiceLabel(PREMIUM)).toBe("Damayanti · Premium");
    expect(voiceLabel({ ...DAMAYANTI, kualitas: "enhanced" })).toBe("Damayanti · Ditingkatkan");
    expect(voiceOptions([PREMIUM, DAMAYANTI], "").map((o) => o.value)).toEqual(["", PREMIUM.id, DAMAYANTI.id]);
    expect(voiceOptions([PREMIUM], "")[0]!.label).toBe(AUTO_VOICE_LABEL);
    const hilang = voiceOptions([DAMAYANTI], "suara.lama");
    expect(hilang.at(-1)!.value).toBe("suara.lama");
    expect(hasHighQualityVoice([DAMAYANTI])).toBe(false);
    expect(hasHighQualityVoice([DAMAYANTI, PREMIUM])).toBe(true);
  });

  test("simpan dan baca pilihan; string kosong kembali ke otomatis", () => {
    expect(readSpeechVoice()).toBeUndefined();
    writeSpeechVoice(PREMIUM.id);
    expect(storage.getItem(SPEECH_VOICE_STORAGE_KEY)).toBe(PREMIUM.id);
    expect(readSpeechVoice()).toBe(PREMIUM.id);
    writeSpeechVoice("");
    expect(readSpeechVoice()).toBeUndefined();
  });

  test("Bacakan native mengirim suara pilihan, dan tidak mengirimnya saat otomatis", async () => {
    const target: SpeechEventTarget = { addEventListener() {}, removeEventListener() {} };
    const { bridge, panggilan } = jembatan(() => ({ id: 1 }));
    const player = createNativeSpeechOut({ bridge, target });
    await player.speak("Halo");
    writeSpeechVoice(PREMIUM.id);
    await player.speak("Halo lagi");
    expect(panggilan.filter((p) => p.cmd === NATIVE_SPEECH_COMMANDS.speak).map((p) => p.args)).toEqual([
      { teks: "Halo", lang: "id-ID" },
      { teks: "Halo lagi", lang: "id-ID", suara: PREMIUM.id },
    ]);
    player.dispose();
  });
});

function textOf(node: ComponentChild): string {
  if (node === null || node === undefined || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join("");
  const vnode = node as VNode;
  if (typeof vnode.type === "function") {
    if (vnode.type === Select) return "";
    return textOf((vnode.type as (props: unknown) => ComponentChild)(vnode.props));
  }
  return textOf((vnode.props as { children?: ComponentChild }).children);
}

describe("SpeechVoiceSettingsView", () => {
  const noop = (): void => undefined;
  const view = (voices: NativeVoice[] | undefined) =>
    textOf(
      SpeechVoiceSettingsView({ voices, selected: "", error: undefined, onSelect: noop, onPreview: noop, onReload: noop }),
    );

  test("menampilkan petunjuk unduh bila belum ada suara Premium/Ditingkatkan", () => {
    expect(view([DAMAYANTI])).toContain("Kelola");
    expect(view([DAMAYANTI, PREMIUM])).not.toContain("Kelola");
    expect(view([PREMIUM])).toContain("Coba dengar");
  });

  test("status memuat", () => {
    expect(view(undefined)).toContain("Memuat daftar suara");
  });
});
