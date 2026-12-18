/**
 * Dikte lewat pengenal suara bawaan macOS di cangkang Swift Jejak.app.
 *
 * Cangkang menjawab perintah jembatan `dikte_status`, `dikte_mulai`, dan
 * `dikte_berhenti`, lalu mengirim hasil sebagai event `jejak-dikte` di
 * `window` dengan `detail = { jenis, teks?, pesan?, sesi }`. Pengenalan wajib
 * di perangkat: audio tidak keluar dari Mac.
 *
 * Adaptor ini menyajikan antarmuka `DictationController` yang sama dengan
 * Web Speech (`createDictation`), jadi `use-dictation.ts` tidak perlu tahu
 * sumbernya.
 */
import type { DesktopBridge } from "./desktop";
import {
  getRecognitionCtor,
  joinText,
  type DictationController,
  type DictationHandlers,
  type RecognitionHost,
} from "./dictation";

/** Nama perintah jembatan dikte; kontrak dengan `Bridge.swift`. */
export const NATIVE_DICTATION_COMMANDS = {
  status: "dikte_status",
  start: "dikte_mulai",
  stop: "dikte_berhenti",
} as const;

/** Nama event hasil dikte yang dikirim cangkang ke halaman. */
export const NATIVE_DICTATION_EVENT = "jejak-dikte";

/** Kode galat `onError` untuk pesan dari cangkang; teksnya di argumen kedua. */
export const NATIVE_ERROR_CODE = "native";

export type NativeDictationPermission = "granted" | "denied" | "undetermined" | "restricted";

/** Balasan `dikte_status`. */
export interface NativeDictationStatus {
  tersedia: boolean;
  onDevice: boolean;
  izin: NativeDictationPermission;
}

/** Isi `detail` event `jejak-dikte`. */
export type NativeDictationDetail =
  | { jenis: "sementara" | "final"; teks: string; sesi?: number }
  | { jenis: "galat"; pesan: string; sesi?: number }
  | { jenis: "selesai"; sesi?: number };

/** Target event minimal (`window` atau tiruan di tes). */
export interface DictationEventTarget {
  addEventListener(type: string, listener: (event: Event) => void): void;
  removeEventListener(type: string, listener: (event: Event) => void): void;
}

const PERMISSIONS: readonly NativeDictationPermission[] = [
  "granted",
  "denied",
  "undetermined",
  "restricted",
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function sessionOf(raw: Record<string, unknown>): { sesi?: number } {
  return typeof raw.sesi === "number" && Number.isFinite(raw.sesi) ? { sesi: raw.sesi } : {};
}

/** Balasan `dikte_status` yang tak dikenal menjadi `undefined`. */
export function parseNativeDictationStatus(raw: unknown): NativeDictationStatus | undefined {
  if (!isRecord(raw)) return undefined;
  if (typeof raw.tersedia !== "boolean" || typeof raw.onDevice !== "boolean") return undefined;
  const izin = PERMISSIONS.find((value) => value === raw.izin) ?? "undetermined";
  return { tersedia: raw.tersedia, onDevice: raw.onDevice, izin };
}

/** `detail` event yang tak dikenal menjadi `undefined` dan diabaikan. */
export function parseNativeDictationDetail(raw: unknown): NativeDictationDetail | undefined {
  if (!isRecord(raw)) return undefined;
  switch (raw.jenis) {
    case "sementara":
    case "final":
      if (typeof raw.teks !== "string") return undefined;
      return { jenis: raw.jenis, teks: raw.teks, ...sessionOf(raw) };
    case "galat":
      return {
        jenis: "galat",
        pesan: typeof raw.pesan === "string" && raw.pesan !== "" ? raw.pesan : "Dikte berhenti karena kesalahan.",
        ...sessionOf(raw),
      };
    case "selesai":
      return { jenis: "selesai", ...sessionOf(raw) };
    default:
      return undefined;
  }
}

function errorMessage(caught: unknown): string {
  if (caught instanceof Error && caught.message !== "") return caught.message;
  if (typeof caught === "string" && caught !== "") return caught;
  return "Dikte gagal dimulai.";
}

/**
 * Apakah dikte native bisa dipakai: jembatan menjawab `dikte_status` dengan
 * `tersedia: true`. Jembatan tanpa perintah ini (mis. Tauri Windows) atau
 * galat apa pun berarti tidak.
 */
export async function detectNativeDictation(
  bridge: DesktopBridge | undefined,
  lang?: string,
): Promise<boolean> {
  if (bridge === undefined) return false;
  try {
    const raw = await bridge.invoke<unknown>(
      NATIVE_DICTATION_COMMANDS.status,
      lang === undefined ? undefined : { lang },
    );
    return parseNativeDictationStatus(raw)?.tersedia === true;
  } catch {
    return false;
  }
}

/** Sumber dikte: pengenal bawaan macOS lewat cangkang, atau Web Speech. */
export type DictationSource = "native" | "web";

/**
 * Pilih sumber dikte: native bila jembatan desktop ada dan `dikte_status`
 * menjawab `tersedia: true`; selain itu Web Speech bila peramban mendukung;
 * `null` bila keduanya tidak ada.
 */
export async function chooseDictationSource({
  bridge,
  recognitionHost,
  lang,
}: {
  bridge: DesktopBridge | undefined;
  recognitionHost: RecognitionHost | null | undefined;
  lang?: string;
}): Promise<DictationSource | null> {
  if (await detectNativeDictation(bridge, lang)) return "native";
  return getRecognitionCtor(recognitionHost) === undefined ? null : "web";
}

export interface NativeDictationOptions extends DictationHandlers {
  bridge: DesktopBridge;
  target: DictationEventTarget;
  lang: string;
}

/**
 * Pengendali dikte native. Teks `final` dari cangkang adalah satu ucapan
 * yang selesai dan dikumpulkan; `sementara` adalah ucapan yang sedang
 * berlangsung. Event dari sesi lain (nomor `sesi` berbeda) diabaikan.
 */
export function createNativeDictation({
  bridge,
  target,
  lang,
  onResult,
  onError,
  onEnd,
}: NativeDictationOptions): DictationController {
  let finalText = "";
  let session: number | undefined;
  let listening = false;
  let ended = false;

  const detach = (): void => {
    if (!listening) return;
    listening = false;
    target.removeEventListener(NATIVE_DICTATION_EVENT, onEvent);
  };

  const end = (): void => {
    detach();
    if (ended) return;
    ended = true;
    onEnd();
  };

  function onEvent(event: Event): void {
    const detail = parseNativeDictationDetail((event as CustomEvent<unknown>).detail);
    if (detail === undefined) return;
    // Sebelum balasan `dikte_mulai` datang, nomor sesi belum diketahui.
    if (session === undefined || detail.sesi === undefined || detail.sesi !== session) return;
    switch (detail.jenis) {
      case "sementara":
        onResult(finalText, detail.teks.trim());
        return;
      case "final":
        finalText = joinText(finalText, detail.teks.trim());
        onResult(finalText, "");
        return;
      case "galat":
        onError(NATIVE_ERROR_CODE, detail.pesan);
        return;
      case "selesai":
        end();
        return;
    }
  }

  return {
    start: (): void => {
      listening = true;
      target.addEventListener(NATIVE_DICTATION_EVENT, onEvent);
      bridge
        .invoke<unknown>(NATIVE_DICTATION_COMMANDS.start, { lang })
        .then((raw) => {
          const sesi = isRecord(raw) && typeof raw.sesi === "number" ? raw.sesi : undefined;
          if (sesi === undefined) {
            onError(NATIVE_ERROR_CODE, "Balasan dikte_mulai tidak dikenal.");
            end();
            return;
          }
          session = sesi;
          // Dibatalkan sebelum cangkang menjawab: hentikan sesi yang baru dimulai.
          if (!listening) void bridge.invoke(NATIVE_DICTATION_COMMANDS.stop).catch(() => undefined);
        })
        .catch((caught: unknown) => {
          onError(NATIVE_ERROR_CODE, errorMessage(caught));
          end();
        });
    },
    stop: (): void => {
      // Tetap mendengar: hasil final terakhir dan `selesai` masih datang.
      void bridge.invoke(NATIVE_DICTATION_COMMANDS.stop).catch(() => undefined);
    },
    abort: (): void => {
      detach();
      ended = true;
      void bridge.invoke(NATIVE_DICTATION_COMMANDS.stop).catch(() => undefined);
    },
  };
}
