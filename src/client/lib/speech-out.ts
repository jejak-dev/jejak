/**
 * Pembacaan teks (Bacakan / TTS) di sisi klien.
 *
 * Di dalam cangkang macOS Jejak.app dipakai jembatan native (`bacakan_status`,
 * `bacakan`, `bacakan_berhenti`, dan event `jejak-bacakan` di `window`).
 * Di luar cangkang (peramban biasa, PWA, atau Tauri tanpa perintah ini) dipakai
 * `window.speechSynthesis`. Bila keduanya tidak ada, fitur tidak tersedia.
 *
 * Sebelum dibacakan, teks Markdown dibersihkan: blok kode diganti "(blok kode)",
 * tautan dibacakan teksnya saja, dan simbol Markdown dihilangkan.
 */
import type { DesktopBridge } from "./desktop";
import { parseMarkdown, type MdBlock, type MdInline } from "./markdown";
import { readSpeechVoice } from "./speech-voice";

/** Nama perintah jembatan Bacakan; kontrak dengan `Bridge.swift`. */
export const NATIVE_SPEECH_COMMANDS = {
  status: "bacakan_status",
  speak: "bacakan",
  stop: "bacakan_berhenti",
} as const;

/** Nama event status Bacakan yang dikirim cangkang ke halaman. */
export const NATIVE_SPEECH_EVENT = "jejak-bacakan";

/** Pengganti blok kode saat teks Markdown dibacakan. */
export const CODE_BLOCK_SPEECH_TEXT = "(blok kode)";

/** Bahasa bawaan Bacakan. */
export const DEFAULT_SPEECH_LANG = "id-ID";

/** Sumber Bacakan: synthesizer bawaan macOS lewat cangkang, atau Web Speech Synthesis. */
export type SpeechOutSource = "native" | "web";

/** Balasan `bacakan_status`. */
export interface NativeSpeechStatus {
  tersedia: boolean;
  suara?: string;
  kualitas?: string;
}

/** Isi `detail` event `jejak-bacakan`. */
export interface NativeSpeechDetail {
  jenis: "mulai" | "selesai" | "batal";
  id?: number;
}

/** Target event minimal (`window` atau tiruan di tes). */
export interface SpeechEventTarget {
  addEventListener(type: string, listener: (event: Event) => void): void;
  removeEventListener(type: string, listener: (event: Event) => void): void;
}

/** Suara pada `window.speechSynthesis` (antarmuka minimal agar mudah ditiru tes). */
export interface SpeechSynthesisVoiceLike {
  readonly lang: string;
  readonly name: string;
  readonly default?: boolean;
  readonly localService?: boolean;
}

/** Satu ucapan pada Web Speech Synthesis. */
export interface SpeechSynthesisUtteranceLike {
  lang: string;
  voice: SpeechSynthesisVoiceLike | null;
  onstart: (() => void) | null;
  onend: (() => void) | null;
  onerror: (() => void) | null;
}

/** Pembangun ucapan Web Speech Synthesis. */
export type SpeechSynthesisUtteranceCtor = new (text: string) => SpeechSynthesisUtteranceLike;

/** Pengendali `window.speechSynthesis` minimal. */
export interface SpeechSynthesisLike {
  speak(utterance: SpeechSynthesisUtteranceLike): void;
  cancel(): void;
  getVoices?: () => readonly SpeechSynthesisVoiceLike[];
}

/** Jendela yang mungkin memuat Web Speech Synthesis. */
export interface SpeechSynthesisHost {
  speechSynthesis?: SpeechSynthesisLike;
  SpeechSynthesisUtterance?: SpeechSynthesisUtteranceCtor;
}

export interface SpeechOutHandlers {
  /** Ucapan mulai dibacakan. */
  onStart?: () => void;
  /** Ucapan selesai dibacakan sampai akhir. */
  onEnd?: () => void;
  /** Ucapan dihentikan sebelum selesai. */
  onCancel?: () => void;
  /** Ucapan gagal dimulai atau berhenti karena galat. */
  onError?: (message: string) => void;
}

export interface SpeakOptions extends SpeechOutHandlers {
  lang?: string;
}

/** Pengendali Bacakan seragam untuk sumber native maupun peramban. */
export interface SpeechOutPlayer {
  readonly source: SpeechOutSource;
  /**
   * Bersihkan Markdown lalu bacakan. Mengembalikan `false` bila tak ada teks
   * tersisa setelah pembersihan; `true` bila ucapan dikirim ke synthesizer.
   * Ucapan lama yang sedang berjalan dihentikan otomatis.
   */
  speak(markdown: string, options?: SpeakOptions): Promise<boolean>;
  /** Hentikan ucapan yang sedang berjalan. */
  stop(): void;
  /** Lepas pendengar event; panggil saat pengendali tak lagi dipakai. */
  dispose(): void;
}

/* ---------- Pembersih Markdown ---------- */

const MAX_PARSE_CHUNK = 150_000;

/**
 * Ganti tautan gaya referensi (`[teks][ref]`) menjadi teksnya di luar kode
 * inline, supaya tanda `[` tak ikut tertelan tautan berikutnya di parser.
 */
function stripReferenceLinksInLine(line: string): string {
  // Pisahkan potongan kode inline (`...`) agar isinya tidak disentuh.
  return line.replace(/(`+[^`]*`+)|\[([^\[\]\n]+)\]\[[^\[\]\n]*\]/g, (match, code: string | undefined, label: string | undefined) => {
    if (code !== undefined) return match;
    return label ?? match;
  });
}

/**
 * Buang definisi tautan referensi (`[id]: https://...`) dan ratakan tautan
 * referensi di luar blok kode berpagar agar URL referensi tidak ikut dibacakan.
 */
function stripReferenceDefinitions(source: string): string {
  const lines = source.split("\n");
  const kept: string[] = [];
  let fenceChar: string | undefined;
  let fenceLen = 0;

  for (const line of lines) {
    if (fenceChar === undefined) {
      const open = /^ {0,3}(`{3,}|~{3,})/.exec(line);
      if (open !== null) {
        fenceChar = open[1]![0];
        fenceLen = open[1]!.length;
        kept.push(line);
        continue;
      }
      if (/^ {0,3}\[[^\]]+\]:[ \t]+\S/.test(line)) {
        continue;
      }
      kept.push(stripReferenceLinksInLine(line));
    } else {
      const close = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(line);
      if (close !== null && close[1]![0] === fenceChar && close[1]!.length >= fenceLen) {
        fenceChar = undefined;
        fenceLen = 0;
      }
      kept.push(line);
    }
  }
  return kept.join("\n");
}

/** Bersihkan sisa simbol Markdown pada node teks polos (di luar kode inline). */
function cleanPlainText(text: string): string {
  let out = text;
  // Tautan yang ditolak parser (mis. URL tak aman) atau gaya referensi: ambil teksnya saja.
  out = out.replace(/!\[([^\]]*)\]\([^)\n]+\)/g, "$1");
  out = out.replace(/\[([^\]]+)\]\([^)\n]+\)/g, "$1");
  out = out.replace(/\[([^\]]+)\]\[[^\]]*\]/g, "$1");
  // Teks coret GFM (~~teks~~).
  out = out.replace(/~~([^~\n]+)~~/g, "$1");
  // Pagar atau tanda kutip Markdown tersisa di awal baris.
  out = out.replace(/(^|\n)[ \t]*#{1,6}[ \t]+/g, "$1");
  return out;
}

function flattenInlines(nodes: readonly MdInline[]): string {
  const parts: string[] = [];
  for (let i = 0; i < nodes.length; i += 1) {
    const node = nodes[i]!;
    // `***teks***` / `___teks___` dipecah parseMarkdown menjadi text("*") + strong + text("*").
    if (node.type === "text") {
      let raw = node.text;
      const prev = nodes[i - 1];
      const prevPrev = nodes[i - 2];
      if (
        prev?.type === "strong" &&
        prevPrev?.type === "text" &&
        ((prevPrev.text.endsWith("*") && raw.startsWith("*")) ||
          (prevPrev.text.endsWith("_") && raw.startsWith("_")))
      ) {
        raw = raw.slice(1);
      }
      const next = nodes[i + 1];
      const nextNext = nodes[i + 2];
      if (
        next?.type === "strong" &&
        nextNext?.type === "text" &&
        ((raw.endsWith("*") && nextNext.text.startsWith("*")) ||
          (raw.endsWith("_") && nextNext.text.startsWith("_")))
      ) {
        raw = raw.slice(0, -1);
      }
      parts.push(cleanPlainText(raw));
      continue;
    }
    switch (node.type) {
      case "strong":
      case "em":
      case "link":
        parts.push(flattenInlines(node.children));
        break;
      case "code":
        parts.push(node.text);
        break;
      case "image":
        if (node.alt.trim() !== "") parts.push(node.alt.trim());
        break;
      case "break":
        parts.push(" ");
        break;
    }
  }
  return parts.join("").replace(/[ \t]+/g, " ").trim();
}

function stripTaskPrefix(text: string): string {
  return text.replace(/^\[(?: |x|X)\]\s+/, "");
}

function flattenBlocks(blocks: readonly MdBlock[]): string[] {
  const out: string[] = [];
  for (const block of blocks) {
    switch (block.type) {
      case "code":
        out.push(CODE_BLOCK_SPEECH_TEXT);
        break;
      case "heading":
      case "paragraph": {
        const text = flattenInlines(block.children);
        if (text !== "") out.push(text);
        break;
      }
      case "list":
        for (const item of block.items) {
          const itemLines = flattenBlocks(item);
          if (itemLines.length === 0) continue;
          const first = stripTaskPrefix(itemLines[0]!);
          if (first !== "") out.push(first);
          for (let j = 1; j < itemLines.length; j += 1) {
            out.push(itemLines[j]!);
          }
        }
        break;
      case "quote":
        out.push(...flattenBlocks(block.children));
        break;
      case "table": {
        const header = block.header.map((cell) => flattenInlines(cell)).filter((cell) => cell !== "");
        if (header.length > 0) out.push(header.join(", "));
        for (const row of block.rows) {
          const cells = row.map((cell) => flattenInlines(cell)).filter((cell) => cell !== "");
          if (cells.length > 0) out.push(cells.join(", "));
        }
        break;
      }
      case "rule":
        break;
    }
  }
  return out;
}

/**
 * Bersihkan teks Markdown sebelum dibacakan:
 * - blok kode berpagar menjadi `(blok kode)`;
 * - tautan dibacakan teksnya saja (tanpa URL);
 * - heading, tebal/miring/coret, kode inline, daftar, kutipan, tabel, dan garis
 *   dibersihkan dari simbol Markdown.
 */
export function cleanMarkdownForSpeech(source: string): string {
  if (source.trim() === "") return "";
  const normalized = stripReferenceDefinitions(source.replace(/\r\n?/g, "\n"));
  if (normalized.trim() === "") return "";

  const chunks: string[] = [];
  if (normalized.length <= MAX_PARSE_CHUNK) {
    chunks.push(normalized);
  } else {
    // Teks sangat panjang: pecah per batas paragraf agar tidak jatuh ke batas 200k parser.
    let offset = 0;
    while (offset < normalized.length) {
      const limit = Math.min(offset + MAX_PARSE_CHUNK, normalized.length);
      if (limit === normalized.length) {
        chunks.push(normalized.slice(offset));
        break;
      }
      const splitAt = normalized.lastIndexOf("\n\n", limit);
      const next = splitAt > offset ? splitAt + 2 : limit;
      chunks.push(normalized.slice(offset, next));
      offset = next;
    }
  }

  const lines: string[] = [];
  for (const chunk of chunks) {
    const blocks = parseMarkdown(chunk, { relativeLinks: true, images: true });
    lines.push(...flattenBlocks(blocks));
  }
  return lines
    .map((line) => line.replace(/[ \t]+/g, " ").trim())
    .filter((line) => line !== "")
    .join("\n");
}

/* ---------- Deteksi & Parser ---------- */

const SPEAK_EVENTS: readonly NativeSpeechDetail["jenis"][] = ["mulai", "selesai", "batal"];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function errorMessage(caught: unknown): string {
  if (caught instanceof Error && caught.message !== "") return caught.message;
  if (typeof caught === "string" && caught !== "") return caught;
  return "Gagal membacakan teks.";
}

/** Balasan `bacakan_status` yang tak dikenal menjadi `undefined`. */
export function parseNativeSpeechStatus(raw: unknown): NativeSpeechStatus | undefined {
  if (!isRecord(raw) || typeof raw.tersedia !== "boolean") return undefined;
  const status: NativeSpeechStatus = { tersedia: raw.tersedia };
  if (typeof raw.suara === "string" && raw.suara !== "") status.suara = raw.suara;
  if (typeof raw.kualitas === "string" && raw.kualitas !== "") status.kualitas = raw.kualitas;
  return status;
}

/** `detail` event `jejak-bacakan` yang tak dikenal menjadi `undefined`. */
export function parseNativeSpeechDetail(raw: unknown): NativeSpeechDetail | undefined {
  if (!isRecord(raw)) return undefined;
  const jenis = SPEAK_EVENTS.find((value) => value === raw.jenis);
  if (jenis === undefined) return undefined;
  if (typeof raw.id === "number" && Number.isFinite(raw.id)) {
    return { jenis, id: raw.id };
  }
  return { jenis };
}

/**
 * Apakah Bacakan native tersedia: jembatan menjawab `bacakan_status` dengan
 * `tersedia: true`. Tanpa jembatan, perintah tak dikenal (mis. Tauri Windows),
 * atau galat berarti `false`.
 */
export async function detectNativeSpeech(
  bridge: DesktopBridge | undefined,
  lang?: string,
): Promise<boolean> {
  if (bridge === undefined) return false;
  try {
    const raw = await bridge.invoke<unknown>(
      NATIVE_SPEECH_COMMANDS.status,
      lang === undefined ? undefined : { lang },
    );
    return parseNativeSpeechStatus(raw)?.tersedia === true;
  } catch {
    return false;
  }
}

/** Apakah Web Speech Synthesis tersedia pada jendela ini. */
export function hasWebSpeechSynthesis(host: SpeechSynthesisHost | null | undefined): boolean {
  if (host === null || host === undefined) return false;
  const synth = host.speechSynthesis;
  return (
    synth !== undefined &&
    typeof synth.speak === "function" &&
    typeof synth.cancel === "function" &&
    typeof host.SpeechSynthesisUtterance === "function"
  );
}

/**
 * Pilih sumber Bacakan:
 * - di cangkang, pakai jembatan native bila `bacakan_status` menjawab `tersedia: true`;
 * - di luar cangkang (atau jembatan tanpa Bacakan native), pakai `speechSynthesis`;
 * - bila keduanya tidak ada, kembalikan `null`.
 */
export async function chooseSpeechOutSource({
  bridge,
  synthesisHost,
  lang,
}: {
  bridge: DesktopBridge | undefined;
  synthesisHost: SpeechSynthesisHost | null | undefined;
  lang?: string;
}): Promise<SpeechOutSource | null> {
  if (await detectNativeSpeech(bridge, lang)) return "native";
  return hasWebSpeechSynthesis(synthesisHost) ? "web" : null;
}

/** Pilih suara Web Speech terbaik untuk `lang` (locale sama dulu, lalu bahasa sama). */
export function pickWebVoice(
  voices: readonly SpeechSynthesisVoiceLike[],
  lang: string,
): SpeechSynthesisVoiceLike | null {
  const target = lang.replace(/_/g, "-").toLowerCase();
  const base = target.split("-")[0] ?? target;
  let best: SpeechSynthesisVoiceLike | null = null;
  let bestScore = -1;

  for (const voice of voices) {
    const code = voice.lang.replace(/_/g, "-").toLowerCase();
    let score = -1;
    if (code === target) score = 4;
    else if (code === base || code.startsWith(`${base}-`)) score = 2;
    else continue;
    if (voice.localService === true) score += 1;
    if (score > bestScore) {
      bestScore = score;
      best = voice;
    }
  }
  return best;
}

/* ---------- Pengendali Native & Web ---------- */

/**
 * Pengendali Bacakan native di atas jembatan cangkang Swift.
 * Satu ucapan pada satu waktu: panggilan `speak` baru menghentikan ucapan lama.
 */
export function createNativeSpeechOut({
  bridge,
  target,
  voice = readSpeechVoice,
}: {
  bridge: DesktopBridge;
  target: SpeechEventTarget;
  /** Identifier suara pilihan pengguna, dibaca tiap ucapan; `undefined` = otomatis. */
  voice?: () => string | undefined;
}): SpeechOutPlayer {
  let token = 0;
  let active: { token: number; id?: number; handlers: SpeechOutHandlers } | undefined;
  let listening = false;

  const ensureListening = (): void => {
    if (listening) return;
    listening = true;
    target.addEventListener(NATIVE_SPEECH_EVENT, onEvent);
  };

  const detach = (): void => {
    if (!listening) return;
    listening = false;
    target.removeEventListener(NATIVE_SPEECH_EVENT, onEvent);
  };

  function onEvent(event: Event): void {
    const detail = parseNativeSpeechDetail((event as CustomEvent<unknown>).detail);
    if (detail === undefined || active === undefined) return;
    if (active.id === undefined || detail.id === undefined || detail.id !== active.id) return;
    const current = active;
    if (detail.jenis === "mulai") {
      current.handlers.onStart?.();
      return;
    }
    active = undefined;
    if (detail.jenis === "selesai") {
      current.handlers.onEnd?.();
    } else {
      current.handlers.onCancel?.();
    }
  }

  return {
    source: "native",
    async speak(markdown: string, options?: SpeakOptions): Promise<boolean> {
      const cleaned = cleanMarkdownForSpeech(markdown);
      if (cleaned === "") return false;

      const previous = active;
      token += 1;
      const myToken = token;
      const handlers: SpeechOutHandlers = {
        onStart: options?.onStart,
        onEnd: options?.onEnd,
        onCancel: options?.onCancel,
        onError: options?.onError,
      };
      active = { token: myToken, handlers };
      if (previous !== undefined) previous.handlers.onCancel?.();
      ensureListening();

      try {
        const suara = voice();
        const raw = await bridge.invoke<unknown>(NATIVE_SPEECH_COMMANDS.speak, {
          teks: cleaned,
          lang: options?.lang ?? DEFAULT_SPEECH_LANG,
          ...(suara === undefined ? {} : { suara }),
        });
        const id = isRecord(raw) && typeof raw.id === "number" && Number.isFinite(raw.id)
          ? raw.id
          : undefined;
        if (token !== myToken) {
          // Dihentikan atau diganti saat `bacakan` belum sempat menjawab.
          if (active === undefined) {
            void bridge.invoke(NATIVE_SPEECH_COMMANDS.stop).catch(() => undefined);
          }
          return false;
        }
        if (id === undefined) {
          active = undefined;
          handlers.onError?.("Balasan bacakan tidak dikenal.");
          return false;
        }
        if (active !== undefined && active.token === myToken) {
          active.id = id;
        }
        return true;
      } catch (caught: unknown) {
        if (active?.token === myToken) {
          active = undefined;
          handlers.onError?.(errorMessage(caught));
        }
        return false;
      }
    },
    stop(): void {
      token += 1;
      const previous = active;
      active = undefined;
      if (previous !== undefined) previous.handlers.onCancel?.();
      void bridge.invoke(NATIVE_SPEECH_COMMANDS.stop).catch(() => undefined);
    },
    dispose(): void {
      token += 1;
      const previous = active;
      active = undefined;
      detach();
      if (previous !== undefined) {
        previous.handlers.onCancel?.();
        void bridge.invoke(NATIVE_SPEECH_COMMANDS.stop).catch(() => undefined);
      }
    },
  };
}

/**
 * Pengendali Bacakan di peramban memakai `window.speechSynthesis`.
 * Satu ucapan pada satu waktu: `speak` baru membatalkan ucapan lama lebih dulu.
 */
export function createWebSpeechOut({
  host,
}: {
  host: SpeechSynthesisHost;
}): SpeechOutPlayer {
  let token = 0;
  let active: { token: number; handlers: SpeechOutHandlers } | undefined;

  return {
    source: "web",
    async speak(markdown: string, options?: SpeakOptions): Promise<boolean> {
      const cleaned = cleanMarkdownForSpeech(markdown);
      if (cleaned === "") return false;
      const synth = host.speechSynthesis;
      const Ctor = host.SpeechSynthesisUtterance;
      if (synth === undefined || Ctor === undefined) return false;

      const previous = active;
      token += 1;
      const myToken = token;
      const handlers: SpeechOutHandlers = {
        onStart: options?.onStart,
        onEnd: options?.onEnd,
        onCancel: options?.onCancel,
        onError: options?.onError,
      };
      active = { token: myToken, handlers };
      if (previous !== undefined) previous.handlers.onCancel?.();

      const lang = options?.lang ?? DEFAULT_SPEECH_LANG;
      const utterance = new Ctor(cleaned);
      utterance.lang = lang;
      const voices = synth.getVoices?.() ?? [];
      const voice = pickWebVoice(voices, lang);
      if (voice !== null) utterance.voice = voice;

      utterance.onstart = (): void => {
        if (active?.token !== myToken) return;
        handlers.onStart?.();
      };
      utterance.onend = (): void => {
        if (active?.token !== myToken) return;
        active = undefined;
        handlers.onEnd?.();
      };
      utterance.onerror = (): void => {
        if (active?.token !== myToken) return;
        active = undefined;
        handlers.onError?.("Gagal membacakan teks.");
      };

      try {
        synth.cancel();
        synth.speak(utterance);
        return true;
      } catch (caught: unknown) {
        if (active?.token === myToken) {
          active = undefined;
          handlers.onError?.(errorMessage(caught));
        }
        return false;
      }
    },
    stop(): void {
      token += 1;
      const previous = active;
      active = undefined;
      if (previous !== undefined) previous.handlers.onCancel?.();
      try {
        host.speechSynthesis?.cancel();
      } catch {
        // Abaikan galat pembersihan peramban.
      }
    },
    dispose(): void {
      this.stop();
    },
  };
}

/** Buat pengendali sesuai sumber terpilih; `undefined` bila sumber tidak tersedia. */
export function createSpeechOut({
  source,
  bridge,
  target,
  synthesisHost,
}: {
  source: SpeechOutSource | null;
  bridge: DesktopBridge | undefined;
  target: SpeechEventTarget | undefined;
  synthesisHost: SpeechSynthesisHost | null | undefined;
}): SpeechOutPlayer | undefined {
  if (source === "native" && bridge !== undefined && target !== undefined) {
    return createNativeSpeechOut({ bridge, target });
  }
  if (source === "web" && synthesisHost !== null && synthesisHost !== undefined && hasWebSpeechSynthesis(synthesisHost)) {
    return createWebSpeechOut({ host: synthesisHost });
  }
  return undefined;
}
