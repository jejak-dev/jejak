/** Bagian murni tab Android: bentuk data server, koordinat, tombol, dan sentuhan. */

export const ANDROID_QUALITIES = ["otomatis", "lancar", "seimbang", "tajam"] as const;
export type AndroidQuality = (typeof ANDROID_QUALITIES)[number];

export const ANDROID_QUALITY_LABELS: Record<AndroidQuality, string> = {
  otomatis: "Otomatis",
  lancar: "Lancar",
  seimbang: "Seimbang",
  tajam: "Tajam",
};

const QUALITY_KEY = "jejak.android.quality";

export function isAndroidQuality(value: unknown): value is AndroidQuality {
  return typeof value === "string" && (ANDROID_QUALITIES as readonly string[]).includes(value);
}

export function readAndroidQuality(): AndroidQuality {
  try {
    const raw = globalThis.localStorage.getItem(QUALITY_KEY);
    return isAndroidQuality(raw) ? raw : "otomatis";
  } catch {
    return "otomatis";
  }
}

export function writeAndroidQuality(quality: AndroidQuality): void {
  try {
    globalThis.localStorage.setItem(QUALITY_KEY, quality);
  } catch {
    // Penyimpanan tidak tersedia; pilihan berlaku selama tab hidup.
  }
}

/* ---------- Status perangkat ---------- */

export interface AndroidDevice {
  serial: string;
  name: string;
  kind: "emulator" | "fisik";
  state: "siap" | "belum-diizinkan" | "offline";
  avd?: string;
  tablet?: true;
  owned: boolean;
}

export interface AndroidAvd {
  name: string;
  serial?: string;
}

export interface AndroidStatus {
  tools: { adb: boolean; scrcpy: string | null; emulator: boolean; problem?: string };
  devices: AndroidDevice[];
  avds: AndroidAvd[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function deviceFrom(raw: unknown): AndroidDevice | undefined {
  if (!isRecord(raw)) return undefined;
  const { serial, name, kind, state, avd, tablet, owned } = raw;
  if (typeof serial !== "string" || typeof name !== "string") return undefined;
  if (kind !== "emulator" && kind !== "fisik") return undefined;
  if (state !== "siap" && state !== "belum-diizinkan" && state !== "offline") return undefined;
  return {
    serial,
    name,
    kind,
    state,
    owned: owned === true,
    ...(typeof avd === "string" ? { avd } : {}),
    ...(tablet === true ? { tablet } : {}),
  };
}

export function parseAndroidStatus(raw: unknown): AndroidStatus | undefined {
  if (!isRecord(raw) || !isRecord(raw.tools)) return undefined;
  if (!Array.isArray(raw.devices) || !Array.isArray(raw.avds)) return undefined;
  const tools = raw.tools;
  const devices: AndroidDevice[] = [];
  for (const entry of raw.devices) {
    const device = deviceFrom(entry);
    if (device !== undefined) devices.push(device);
  }
  const avds: AndroidAvd[] = [];
  for (const entry of raw.avds) {
    if (!isRecord(entry) || typeof entry.name !== "string") continue;
    avds.push({
      name: entry.name,
      ...(typeof entry.serial === "string" ? { serial: entry.serial } : {}),
    });
  }
  return {
    tools: {
      adb: tools.adb === true,
      scrcpy: typeof tools.scrcpy === "string" ? tools.scrcpy : null,
      emulator: tools.emulator === true,
      ...(typeof tools.problem === "string" ? { problem: tools.problem } : {}),
    },
    devices,
    avds,
  };
}

/* ---------- Pesan klien ke server ---------- */

export type AndroidKey =
  | "back"
  | "home"
  | "recents"
  | "power"
  | "volume-up"
  | "volume-down"
  | "enter"
  | "backspace"
  | "delete"
  | "tab"
  | "up"
  | "down"
  | "left"
  | "right"
  | "home-key"
  | "end-key";

export type TouchAction = "down" | "move" | "up" | "cancel";

export type AndroidClientMessage =
  | { t: "touch"; a: TouchAction; id: number; x: number; y: number }
  | { t: "scroll"; x: number; y: number; dx: number; dy: number }
  | { t: "key"; k: AndroidKey }
  | { t: "text"; text: string }
  | { t: "paste"; text: string }
  | { t: "rotate" }
  | { t: "keyframe" };

export const MAX_TEXT = 300;
export const MAX_PASTE = 10_000;

/** Potongan paling panjang `max`, tanpa membelah pasangan surogat. */
export function chunkText(text: string, max: number): string[] {
  const chunks: string[] = [];
  let start = 0;
  while (start < text.length) {
    let end = Math.min(text.length, start + max);
    const code = text.charCodeAt(end - 1);
    if (end < text.length && code >= 0xd800 && code <= 0xdbff) end -= 1;
    chunks.push(text.slice(start, end));
    start = end;
  }
  return chunks;
}

/**
 * Teks yang diketik menjadi pesan. `text` hanya andal untuk ASCII tercetak;
 * selain itu (termasuk baris baru) lewat clipboard perangkat dengan `paste`.
 */
export function inputMessages(text: string): AndroidClientMessage[] {
  const plain = /^[\x20-\x7e]*$/.test(text);
  return chunkText(text, plain ? MAX_TEXT : MAX_PASTE).map((chunk) => ({
    t: plain ? "text" : "paste",
    text: chunk,
  }));
}

export function pasteMessage(text: string): AndroidClientMessage | undefined {
  const first = chunkText(text, MAX_PASTE)[0];
  return first === undefined ? undefined : { t: "paste", text: first };
}

/* ---------- Papan ketik ---------- */

/** Penjaga lebar nol di textarea; terhapusnya berarti Backspace dari papan ketik HP. */
export const INPUT_GUARD = "\u200B";

/** Isi textarea setelah peristiwa `input` menjadi pesan untuk perangkat. */
export function typedMessages(value: string, inputType = ""): AndroidClientMessage[] {
  if (value === "") {
    return inputType === "" || inputType.startsWith("delete") ? [{ t: "key", k: "backspace" }] : [];
  }
  const text = value.replace(INPUT_GUARD, "");
  // Enter papan ketik HP datang sebagai baris baru, bukan `keydown`.
  if (text === "\n" && (inputType === "insertLineBreak" || inputType === "insertParagraph")) {
    return [{ t: "key", k: "enter" }];
  }
  return inputMessages(text);
}

const SPECIAL_KEYS: Record<string, AndroidKey> = {
  Enter: "enter",
  Backspace: "backspace",
  Delete: "delete",
  Tab: "tab",
  ArrowUp: "up",
  ArrowDown: "down",
  ArrowLeft: "left",
  ArrowRight: "right",
  Home: "home-key",
  End: "end-key",
};

export interface KeyInput {
  key: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  isComposing?: boolean;
  keyCode?: number;
}

/**
 * Terjemahan satu `keydown`: tombol khusus untuk perangkat, `"lepas"` (Esc melepas
 * fokus), atau `undefined`. Karakter datang lewat `input`; kombinasi
 * Ctrl/Cmd/Alt milik aplikasi dan peramban.
 */
export function keyAction(event: KeyInput): AndroidClientMessage | "lepas" | undefined {
  // Selagi IME menyusun, hasilnya dikirim utuh saat komposisi selesai.
  if (event.isComposing === true || event.keyCode === 229) return undefined;
  if (event.key === "Escape") return "lepas";
  if (event.ctrlKey === true || event.metaKey === true || event.altKey === true) return undefined;
  const special = SPECIAL_KEYS[event.key];
  return special === undefined ? undefined : { t: "key", k: special };
}

/* ---------- Koordinat ---------- */

export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface Point {
  x: number;
  y: number;
}

/** Kotak gambar di dalam elemen ber-`object-fit: contain`. */
export function contentBox(box: Box, videoWidth: number, videoHeight: number): Box {
  if (box.width <= 0 || box.height <= 0 || videoWidth <= 0 || videoHeight <= 0) return box;
  const scale = Math.min(box.width / videoWidth, box.height / videoHeight);
  const width = videoWidth * scale;
  const height = videoHeight * scale;
  return {
    left: box.left + (box.width - width) / 2,
    top: box.top + (box.height - height) / 2,
    width,
    height,
  };
}

const clamp = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value));

/** Titik layar peramban menjadi 0..1 relatif layar perangkat. */
export function toDevicePoint(
  clientX: number,
  clientY: number,
  content: Box,
): Point & { inside: boolean } {
  if (content.width <= 0 || content.height <= 0) return { x: 0, y: 0, inside: false };
  const x = (clientX - content.left) / content.width;
  const y = (clientY - content.top) / content.height;
  return {
    x: clamp(x, 0, 1),
    y: clamp(y, 0, 1),
    inside: x >= 0 && x <= 1 && y >= 0 && y <= 1,
  };
}

/** Satu takik roda tetikus dalam px peramban. */
const WHEEL_STEP = 100;
/** Nilai penuh (1) pada pesan gulir scrcpy setara sekian takik. */
const NOTCHES_PER_UNIT = 16;

/**
 * Delta `wheel` menjadi nilai gulir kontrak (-1..1). Tanda `dy` mengikuti Android:
 * negatif berarti isi digulir ke bawah.
 */
export function wheelDelta(
  deltaX: number,
  deltaY: number,
  deltaMode = 0,
): { dx: number; dy: number } {
  const unit = deltaMode === 1 ? 33 : deltaMode === 2 ? WHEEL_STEP : 1;
  return {
    dx: (deltaX * unit) / (WHEEL_STEP * NOTCHES_PER_UNIT),
    dy: -(deltaY * unit) / (WHEEL_STEP * NOTCHES_PER_UNIT),
  };
}

/* ---------- Sentuhan dan gulir ---------- */

export interface FrameScheduler {
  raf: (fn: () => void) => number;
  cancelRaf: (handle: number) => void;
}

const MAX_FINGERS = 10;

/**
 * Multi-jari: `down`/`up` dikirim seketika, `move` paling banyak satu per jari per
 * bingkai (posisi terakhir). Gulir dikumpulkan dengan jadwal yang sama.
 */
export class PointerSender {
  private fingers = new Map<number, { id: number; last: Point; pending?: Point }>();
  private scrollPending: (Point & { dx: number; dy: number }) | undefined;
  private handle: number | undefined;

  constructor(
    private send: (message: AndroidClientMessage) => void,
    private scheduler: FrameScheduler,
  ) {}

  has(pointerId: number): boolean {
    return this.fingers.has(pointerId);
  }

  down(pointerId: number, point: Point): void {
    if (this.fingers.has(pointerId)) return;
    const used = new Set([...this.fingers.values()].map((finger) => finger.id));
    let id = 0;
    while (used.has(id)) id += 1;
    if (id >= MAX_FINGERS) return;
    this.fingers.set(pointerId, { id, last: point });
    this.send({ t: "touch", a: "down", id, x: point.x, y: point.y });
  }

  move(pointerId: number, point: Point): void {
    const finger = this.fingers.get(pointerId);
    if (finger === undefined) return;
    finger.last = point;
    finger.pending = point;
    this.schedule();
  }

  up(pointerId: number, point: Point): void {
    this.end(pointerId, "up", point);
  }

  cancel(pointerId: number): void {
    this.end(pointerId, "cancel");
  }

  scroll(point: Point, dx: number, dy: number): void {
    const pending = this.scrollPending;
    this.scrollPending = {
      x: point.x,
      y: point.y,
      dx: (pending?.dx ?? 0) + dx,
      dy: (pending?.dy ?? 0) + dy,
    };
    this.schedule();
  }

  /** Angkat semua jari (fokus hilang, sambungan ditutup). */
  cancelAll(): void {
    for (const pointerId of [...this.fingers.keys()]) this.cancel(pointerId);
    this.scrollPending = undefined;
    if (this.handle !== undefined) this.scheduler.cancelRaf(this.handle);
    this.handle = undefined;
  }

  private end(pointerId: number, action: "up" | "cancel", point?: Point): void {
    const finger = this.fingers.get(pointerId);
    if (finger === undefined) return;
    // Posisi tertunda dikirim dulu supaya geseran cepat tidak terbaca sebagai ketukan.
    if (action === "up") this.flushMove(finger);
    this.fingers.delete(pointerId);
    const at = point ?? finger.last;
    this.send({ t: "touch", a: action, id: finger.id, x: at.x, y: at.y });
  }

  private flushMove(finger: { id: number; pending?: Point }): void {
    const point = finger.pending;
    if (point === undefined) return;
    finger.pending = undefined;
    this.send({ t: "touch", a: "move", id: finger.id, x: point.x, y: point.y });
  }

  private schedule(): void {
    if (this.handle !== undefined) return;
    this.handle = this.scheduler.raf(() => {
      this.handle = undefined;
      for (const finger of this.fingers.values()) this.flushMove(finger);
      const scroll = this.scrollPending;
      this.scrollPending = undefined;
      if (scroll === undefined) return;
      this.send({
        t: "scroll",
        x: scroll.x,
        y: scroll.y,
        dx: clamp(scroll.dx, -1, 1),
        dy: clamp(scroll.dy, -1, 1),
      });
    });
  }
}
