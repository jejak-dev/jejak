/**
 * Protokol scrcpy 5.x: pengurai aliran video, penyandi pesan kendali, dan
 * pengurai pesan masukan dari klien. Semuanya murni (tanpa I/O).
 *
 * Format aliran video (tunnel_forward): 1 byte 0x00, 64 byte nama perangkat,
 * 4 byte codec, lalu kepala 12 byte per paket. Bit 31 menyala = paket sesi
 * (lebar, tinggi); selain itu pts u64 (bit 62 config, bit 61 keyframe) +
 * panjang u32 + data.
 */

export const FRAME_DELTA = 0;
export const FRAME_CONFIG = 1;
export const FRAME_KEY = 2;
export type FrameType = typeof FRAME_DELTA | typeof FRAME_CONFIG | typeof FRAME_KEY;

/** Kepala frame biner ke klien: 1 byte jenis + 8 byte pts mikrodetik. */
export const FRAME_HEADER_BYTES = 9;

const PREAMBLE_BYTES = 1 + 64 + 4;
const PACKET_HEADER_BYTES = 12;
const MAX_PACKET_BYTES = 32 * 1024 * 1024;

export interface VideoHandlers {
  onMeta?(deviceName: string, codec: string): void;
  onSession(width: number, height: number): void;
  /** `frame` sudah berkepala dan siap dikirim ke klien apa adanya. */
  onFrame(type: FrameType, ptsUs: number, frame: Uint8Array): void;
}

/** Antrean potongan: byte disalin paling banyak sekali, tanpa gabung ulang. */
class ByteQueue {
  private chunks: Uint8Array[] = [];
  private offset = 0;
  length = 0;

  push(chunk: Uint8Array): void {
    if (chunk.length === 0) return;
    this.chunks.push(chunk);
    this.length += chunk.length;
  }

  /** Salin `target.length` byte terdepan ke `target` tanpa membuangnya. */
  peek(target: Uint8Array): void {
    let written = 0;
    let offset = this.offset;
    for (let i = 0; written < target.length; i++) {
      const chunk = this.chunks[i]!;
      const part = chunk.subarray(offset, offset + target.length - written);
      target.set(part, written);
      written += part.length;
      offset = 0;
    }
  }

  skip(count: number): void {
    this.length -= count;
    let left = count;
    let done = 0;
    while (left > 0) {
      const chunk = this.chunks[done]!;
      const available = chunk.length - this.offset;
      if (left < available) {
        this.offset += left;
        break;
      }
      left -= available;
      this.offset = 0;
      done++;
    }
    if (done > 0) this.chunks.splice(0, done);
  }

  readInto(target: Uint8Array): void {
    this.peek(target);
    this.skip(target.length);
  }
}

/** Pengurai aliran video; tiap paket diteruskan begitu lengkap. */
export class VideoParser {
  private readonly queue = new ByteQueue();
  private readonly header = new Uint8Array(PACKET_HEADER_BYTES);
  private readonly view = new DataView(this.header.buffer);
  private started = false;

  constructor(private readonly handlers: VideoHandlers) {}

  /** Melempar bila aliran tak sesuai format; sesi harus diakhiri. */
  push(chunk: Uint8Array): void {
    const queue = this.queue;
    queue.push(chunk);
    if (!this.started) {
      if (queue.length < PREAMBLE_BYTES) return;
      const preamble = new Uint8Array(PREAMBLE_BYTES);
      queue.readInto(preamble);
      this.started = true;
      const decoder = new TextDecoder();
      const name = decoder.decode(preamble.subarray(1, 65)).replace(/\0.*$/s, "");
      const codec = decoder.decode(preamble.subarray(65));
      if (codec !== "h264") throw new Error(`Codec video tak didukung: ${JSON.stringify(codec)}`);
      this.handlers.onMeta?.(name, codec);
    }
    while (queue.length >= PACKET_HEADER_BYTES) {
      queue.peek(this.header);
      const high = this.view.getUint32(0);
      if ((high & 0x80000000) !== 0) {
        queue.skip(PACKET_HEADER_BYTES);
        this.handlers.onSession(this.view.getUint32(4), this.view.getUint32(8));
        continue;
      }
      const size = this.view.getUint32(8);
      if (size > MAX_PACKET_BYTES) throw new Error("Paket video terlalu besar.");
      if (queue.length < PACKET_HEADER_BYTES + size) return;
      queue.skip(PACKET_HEADER_BYTES);
      const config = (high & 0x40000000) !== 0;
      const type: FrameType = config ? FRAME_CONFIG : (high & 0x20000000) !== 0 ? FRAME_KEY : FRAME_DELTA;
      const pts = config ? 0 : (high & 0x1fffffff) * 2 ** 32 + this.view.getUint32(4);
      const frame = new Uint8Array(FRAME_HEADER_BYTES + size);
      frame[0] = type;
      new DataView(frame.buffer).setBigUint64(1, BigInt(pts));
      queue.readInto(frame.subarray(FRAME_HEADER_BYTES));
      this.handlers.onFrame(type, pts, frame);
    }
  }
}

export const TOUCH_ACTIONS = { down: 0, up: 1, move: 2, cancel: 3 } as const;
export type TouchAction = keyof typeof TOUCH_ACTIONS;

export const KEYCODES = {
  back: 4,
  home: 3,
  recents: 187,
  power: 26,
  "volume-up": 24,
  "volume-down": 25,
  enter: 66,
  backspace: 67,
  delete: 112,
  tab: 61,
  up: 19,
  down: 20,
  left: 21,
  right: 22,
  "home-key": 122,
  "end-key": 123,
} as const;
export type KeyName = keyof typeof KEYCODES;

export interface Size {
  width: number;
  height: number;
}

function message(length: number): { bytes: Uint8Array; view: DataView } {
  const bytes = new Uint8Array(length);
  return { bytes, view: new DataView(bytes.buffer) };
}

/** Koordinat 0..1 menjadi piksel video, plus ukuran video yang dipakai. */
function writePosition(view: DataView, at: number, x: number, y: number, size: Size): void {
  view.setInt32(at, Math.min(size.width - 1, Math.round(x * size.width)));
  view.setInt32(at + 4, Math.min(size.height - 1, Math.round(y * size.height)));
  view.setUint16(at + 8, size.width);
  view.setUint16(at + 10, size.height);
}

export function encodeTouch(
  action: TouchAction,
  pointerId: number,
  x: number,
  y: number,
  size: Size,
): Uint8Array {
  const { bytes, view } = message(32);
  view.setUint8(0, 2);
  view.setUint8(1, TOUCH_ACTIONS[action]);
  view.setBigInt64(2, BigInt(pointerId));
  writePosition(view, 10, x, y, size);
  view.setUint16(22, action === "up" ? 0 : 0xffff);
  return bytes;
}

/** `dx`/`dy` -1..1; tanda mengikuti Android (dy positif = gulir ke atas). */
export function encodeScroll(x: number, y: number, dx: number, dy: number, size: Size): Uint8Array {
  const { bytes, view } = message(21);
  view.setUint8(0, 3);
  writePosition(view, 1, x, y, size);
  view.setInt16(13, Math.round(dx * 0x7fff));
  view.setInt16(15, Math.round(dy * 0x7fff));
  return bytes;
}

/** Tekan lalu lepas satu tombol (dua pesan digabung). */
export function encodeKey(key: KeyName): Uint8Array {
  const { bytes, view } = message(28);
  for (const action of [0, 1]) {
    const at = action * 14;
    view.setUint8(at, 0);
    view.setUint8(at + 1, action);
    view.setUint32(at + 2, KEYCODES[key]);
  }
  return bytes;
}

export function encodeText(text: string): Uint8Array {
  const body = new TextEncoder().encode(text);
  const { bytes, view } = message(5 + body.length);
  view.setUint8(0, 1);
  view.setUint32(1, body.length);
  bytes.set(body, 5);
  return bytes;
}

/** Isi clipboard perangkat lalu tempel; urutan 0 = tanpa balasan. */
export function encodePaste(text: string): Uint8Array {
  const body = new TextEncoder().encode(text);
  const { bytes, view } = message(14 + body.length);
  view.setUint8(0, 9);
  view.setUint8(9, 1);
  view.setUint32(10, body.length);
  bytes.set(body, 14);
  return bytes;
}

export function encodeRotate(): Uint8Array {
  return new Uint8Array([11]);
}

export function encodeResetVideo(): Uint8Array {
  return new Uint8Array([17]);
}

export const MAX_TEXT_CHARS = 300;
export const MAX_PASTE_CHARS = 10_000;
/** Cukup untuk `paste` terpanjang walau setiap karakter di-escape `\uXXXX`. */
const MAX_MESSAGE_CHARS = 64 * 1024;

export type ClientMessage =
  | { t: "touch"; a: TouchAction; id: number; x: number; y: number }
  | { t: "scroll"; x: number; y: number; dx: number; dy: number }
  | { t: "key"; k: KeyName }
  | { t: "text"; text: string }
  | { t: "paste"; text: string }
  | { t: "rotate" }
  | { t: "keyframe" };

function clamp(value: unknown, min: number, max: number): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value)) return undefined;
  return Math.min(max, Math.max(min, value));
}

/** Pesan tak sah menghasilkan `undefined`; pemanggil mengabaikannya. */
export function parseClientMessage(raw: string): ClientMessage | undefined {
  if (raw.length > MAX_MESSAGE_CHARS) return undefined;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return undefined;
  }
  if (typeof value !== "object" || value === null) return undefined;
  const m = value as Record<string, unknown>;
  switch (m.t) {
    case "touch": {
      const x = clamp(m.x, 0, 1);
      const y = clamp(m.y, 0, 1);
      if (typeof m.a !== "string" || !Object.hasOwn(TOUCH_ACTIONS, m.a)) return undefined;
      if (!Number.isSafeInteger(m.id) || (m.id as number) < 0) return undefined;
      if (x === undefined || y === undefined) return undefined;
      return { t: "touch", a: m.a as TouchAction, id: m.id as number, x, y };
    }
    case "scroll": {
      const x = clamp(m.x, 0, 1);
      const y = clamp(m.y, 0, 1);
      const dx = clamp(m.dx, -1, 1);
      const dy = clamp(m.dy, -1, 1);
      if (x === undefined || y === undefined || dx === undefined || dy === undefined) return undefined;
      return { t: "scroll", x, y, dx, dy };
    }
    case "key":
      if (typeof m.k !== "string" || !Object.hasOwn(KEYCODES, m.k)) return undefined;
      return { t: "key", k: m.k as KeyName };
    case "text":
    case "paste": {
      const limit = m.t === "text" ? MAX_TEXT_CHARS : MAX_PASTE_CHARS;
      if (typeof m.text !== "string" || m.text === "" || m.text.length > limit) return undefined;
      return { t: m.t, text: m.text };
    }
    case "rotate":
    case "keyframe":
      return { t: m.t };
    default:
      return undefined;
  }
}
