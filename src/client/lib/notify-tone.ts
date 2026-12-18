/**
 * Nada notifikasi unggahan pengguna. Disimpan sebagai data URL di
 * localStorage perangkat ini; tanpa nada khusus dipakai bip bawaan.
 */
import { playBeep } from "./notify";

export interface NotifyTone {
  /** Nama berkas asli, untuk ditampilkan. */
  name: string;
  /** Isi audio sebagai `data:audio/...;base64,...`. */
  dataUrl: string;
}

export interface ToneFileInfo {
  name: string;
  size: number;
  type: string;
}

export const NOTIFY_TONE_STORAGE_KEY = "jejak.notify.nada";
/** Batas ukuran berkas: base64 membengkak ~33% dan localStorage hanya ~5 MB. */
export const MAX_TONE_BYTES = 1_000_000;
/** Nada panjang dipotong supaya notifikasi tidak memutar lagu utuh. */
export const MAX_TONE_SECONDS = 5;
export const DEFAULT_TONE_LABEL = "Bip bawaan";

const AUDIO_EXTENSIONS = /\.(mp3|wav|m4a|aac|ogg|oga|opus|aif|aiff|caf|flac|webm)$/i;

type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function defaultStorage(): StorageLike | undefined {
  try {
    return globalThis.localStorage ?? undefined;
  } catch {
    return undefined;
  }
}

/** Baca nada dari string JSON; bentuk asing atau bukan audio jatuh ke `undefined`. */
export function parseNotifyTone(raw: string | null): NotifyTone | undefined {
  if (raw === null || raw === "") return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return undefined;
  }
  if (typeof parsed !== "object" || parsed === null) return undefined;
  const value = parsed as Record<string, unknown>;
  if (typeof value.name !== "string" || typeof value.dataUrl !== "string") return undefined;
  if (!value.dataUrl.startsWith("data:audio/")) return undefined;
  return { name: value.name, dataUrl: value.dataUrl };
}

export function readNotifyTone(storage: StorageLike | undefined = defaultStorage()): NotifyTone | undefined {
  try {
    return parseNotifyTone(storage?.getItem(NOTIFY_TONE_STORAGE_KEY) ?? null);
  } catch {
    return undefined;
  }
}

/** Simpan atau hapus (`undefined`) nada; `false` bila penyimpanan menolak (mis. kuota penuh). */
export function writeNotifyTone(
  tone: NotifyTone | undefined,
  storage: StorageLike | undefined = defaultStorage(),
): boolean {
  if (storage === undefined) return false;
  try {
    if (tone === undefined) storage.removeItem(NOTIFY_TONE_STORAGE_KEY);
    else storage.setItem(NOTIFY_TONE_STORAGE_KEY, JSON.stringify(tone));
    return true;
  } catch {
    return false;
  }
}

/** Pesan galat untuk berkas yang tidak layak jadi nada; `undefined` bila layak. */
export function toneFileError(file: ToneFileInfo): string | undefined {
  const audio = file.type.startsWith("audio/") || (file.type === "" && AUDIO_EXTENSIONS.test(file.name));
  if (!audio) return "Berkas bukan audio. Pilih MP3, WAV, M4A, AIFF, atau OGG.";
  if (file.size === 0) return "Berkas audio kosong.";
  if (file.size > MAX_TONE_BYTES) return "Berkas terlalu besar. Batasnya 1 MB.";
  return undefined;
}

/** Ubah data URL tanpa tipe audio (dari ekstensi) menjadi `data:audio/...`. */
export function audioDataUrl(dataUrl: string, name: string): string | undefined {
  if (dataUrl.startsWith("data:audio/")) return dataUrl;
  const match = /^data:[^;,]*(;base64)?,/.exec(dataUrl);
  const ext = AUDIO_EXTENSIONS.exec(name)?.[1]?.toLowerCase();
  if (match === null || ext === undefined) return undefined;
  const mime = ext === "mp3" ? "mpeg" : ext === "m4a" ? "mp4" : ext === "aif" ? "aiff" : ext;
  return `data:audio/${mime}${match[1] ?? ""},${dataUrl.slice(match[0].length)}`;
}

function dataUrlBytes(dataUrl: string): ArrayBuffer | undefined {
  const comma = dataUrl.indexOf(",");
  if (comma < 0) return undefined;
  const meta = dataUrl.slice(0, comma);
  const body = dataUrl.slice(comma + 1);
  try {
    const text = meta.endsWith(";base64") ? atob(body) : decodeURIComponent(body);
    const bytes = new Uint8Array(text.length);
    for (let index = 0; index < text.length; index += 1) bytes[index] = text.charCodeAt(index) & 0xff;
    return bytes.buffer;
  } catch {
    return undefined;
  }
}

/**
 * Putar nada lewat WebAudio (jalur yang sama dengan bip, jadi tetap bunyi saat
 * jendela tidak fokus). `false` bila tidak bisa diputar.
 */
export async function playTone(dataUrl: string): Promise<boolean> {
  try {
    const Ctor = (globalThis as { AudioContext?: typeof AudioContext }).AudioContext;
    const bytes = dataUrlBytes(dataUrl);
    if (Ctor === undefined || bytes === undefined) return false;
    const context = new Ctor();
    try {
      const buffer = await context.decodeAudioData(bytes);
      const source = context.createBufferSource();
      source.buffer = buffer;
      source.connect(context.destination);
      source.onended = () => {
        void context.close();
      };
      source.start();
      source.stop(context.currentTime + MAX_TONE_SECONDS);
      return true;
    } catch {
      void context.close();
      return false;
    }
  } catch {
    return false;
  }
}

/** Bunyi notifikasi: nada unggahan bila ada dan bisa diputar, selain itu bip bawaan. */
export async function playNotifySound(tone: NotifyTone | undefined = readNotifyTone()): Promise<void> {
  if (tone !== undefined && (await playTone(tone.dataUrl))) return;
  playBeep();
}
