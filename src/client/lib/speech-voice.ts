/**
 * Pilihan suara Bacakan dan narator di cangkang macOS.
 *
 * Daftar suara datang dari perintah jembatan `bacakan_suara`; pilihan pengguna
 * disimpan di `localStorage` perangkat ini karena suara terpasang berbeda di
 * tiap Mac. Nilai kosong berarti otomatis (suara terbaik yang terpasang).
 */
import type { DesktopBridge } from "./desktop";
import type { SelectOption } from "./select";

/** Perintah jembatan daftar suara; kontrak dengan `Bridge.swift`. */
export const NATIVE_VOICES_COMMAND = "bacakan_suara";

/** Kunci penyimpanan identifier suara pilihan. */
export const SPEECH_VOICE_STORAGE_KEY = "jejak.bacakan.suara";

/** Label pilihan otomatis. */
export const AUTO_VOICE_LABEL = "Otomatis (suara terbaik yang terpasang)";

/** Kalimat contoh untuk tombol Coba dengar. */
export const VOICE_SAMPLE_TEXT = "Halo, ini suara narator Jejak. Sesi yang sedang kamu buka sudah selesai.";

export type VoiceQuality = "premium" | "enhanced" | "default";

/** Satu suara terpasang dari `bacakan_suara`. */
export interface NativeVoice {
  id: string;
  nama: string;
  bahasa: string;
  kualitas: VoiceQuality;
}

const QUALITY_LABEL: Record<VoiceQuality, string> = {
  premium: "Premium",
  enhanced: "Ditingkatkan",
  default: "Standar",
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Balasan `bacakan_suara`; entri rusak dibuang, kualitas tak dikenal jadi `default`. */
export function parseNativeVoices(raw: unknown): NativeVoice[] {
  if (!Array.isArray(raw)) return [];
  const out: NativeVoice[] = [];
  for (const item of raw) {
    if (!isRecord(item)) continue;
    if (typeof item.id !== "string" || item.id === "") continue;
    if (typeof item.nama !== "string" || item.nama === "") continue;
    const kualitas: VoiceQuality =
      item.kualitas === "premium" || item.kualitas === "enhanced" ? item.kualitas : "default";
    out.push({
      id: item.id,
      nama: item.nama,
      bahasa: typeof item.bahasa === "string" ? item.bahasa : "",
      kualitas,
    });
  }
  return out;
}

/**
 * Suara terpasang untuk `lang` lewat jembatan. `undefined` bila tak ada
 * jembatan atau cangkang belum mengenal perintahnya (build lama, Tauri).
 */
export async function listNativeVoices(
  bridge: DesktopBridge | undefined,
  lang: string,
): Promise<NativeVoice[] | undefined> {
  if (bridge === undefined) return undefined;
  try {
    return parseNativeVoices(await bridge.invoke<unknown>(NATIVE_VOICES_COMMAND, { lang }));
  } catch {
    return undefined;
  }
}

/** "Damayanti · Premium". */
export function voiceLabel(voice: NativeVoice): string {
  return `${voice.nama} · ${QUALITY_LABEL[voice.kualitas]}`;
}

/**
 * Opsi pemilih suara: otomatis lebih dulu, lalu suara terpasang. Pilihan
 * tersimpan yang sudah tak terpasang tetap tampil supaya pengguna tahu.
 */
export function voiceOptions(voices: readonly NativeVoice[], selected: string): SelectOption[] {
  const options: SelectOption[] = [{ value: "", label: AUTO_VOICE_LABEL }];
  for (const voice of voices) options.push({ value: voice.id, label: voiceLabel(voice) });
  if (selected !== "" && !voices.some((voice) => voice.id === selected)) {
    options.push({ value: selected, label: "Suara tersimpan (tidak terpasang lagi, memakai otomatis)" });
  }
  return options;
}

/** Apakah ada suara berkualitas tinggi (Premium atau Ditingkatkan) terpasang. */
export function hasHighQualityVoice(voices: readonly NativeVoice[]): boolean {
  return voices.some((voice) => voice.kualitas !== "default");
}

/** Identifier suara pilihan; `undefined` berarti otomatis. */
export function readSpeechVoice(): string | undefined {
  try {
    const value = globalThis.localStorage?.getItem(SPEECH_VOICE_STORAGE_KEY);
    return typeof value === "string" && value !== "" ? value : undefined;
  } catch {
    return undefined;
  }
}

/** Simpan pilihan suara; string kosong kembali ke otomatis. */
export function writeSpeechVoice(id: string): void {
  try {
    if (id === "") globalThis.localStorage?.removeItem(SPEECH_VOICE_STORAGE_KEY);
    else globalThis.localStorage?.setItem(SPEECH_VOICE_STORAGE_KEY, id);
  } catch {
    // Penyimpanan tidak tersedia; Bacakan tetap memakai suara otomatis.
  }
}
