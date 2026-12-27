/**
 * Aliran layar Android: WebSocket, dekoder H.264, dan gambar ke canvas.
 *
 * Bingkai tidak pernah lewat state Preact. Satu bingkai digambar per
 * `requestAnimationFrame`; setiap `VideoFrame` selalu ditutup.
 */

import {
  isAndroidQuality,
  type AndroidClientMessage,
  type AndroidQuality,
  type FrameScheduler,
} from "./android-input";

export const PACKET_DELTA = 0;
export const PACKET_CONFIG = 1;
export const PACKET_KEY = 2;

/** Antrean dekoder di atas ini berarti tertinggal. */
const MAX_DECODE_QUEUE = 8;
/** Jeda lebih panjang dari ini dianggap layar diam, bukan patah. */
const IDLE_GAP_MS = 200;
const HEADER_BYTES = 9;
/**
 * Bingkai yang boleh menunggu digambar. Video dan layar sama-sama 60 Hz, jadi
 * dua bingkai kadang tiba dalam satu ketukan layar; yang kedua ditahan untuk
 * ketukan berikutnya, bukan dibuang, supaya gerakannya rata.
 */
const MAX_WAITING_FRAMES = 2;
/** Dekoder yang sudah berjalan selancar ini boleh dibuat ulang lagi bila gagal. */
const HEALTHY_FRAMES = 300;

export interface VideoPacket {
  type: number;
  /** Mikrodetik. */
  pts: number;
  data: Uint8Array;
}

/** Urai satu pesan biner tanpa menyalin isinya. */
export function parsePacket(buffer: ArrayBuffer): VideoPacket | undefined {
  if (buffer.byteLength <= HEADER_BYTES) return undefined;
  const view = new DataView(buffer);
  const type = view.getUint8(0);
  if (type !== PACKET_DELTA && type !== PACKET_CONFIG && type !== PACKET_KEY) return undefined;
  const pts = view.getUint32(1) * 2 ** 32 + view.getUint32(5);
  return { type, pts, data: new Uint8Array(buffer, HEADER_BYTES) };
}

/** `avc1.PPCCLL` dari SPS pertama pada data Annex B. */
export function codecFromConfig(data: Uint8Array): string | undefined {
  for (let i = 0; i + 6 < data.length; i += 1) {
    if (data[i] !== 0 || data[i + 1] !== 0 || data[i + 2] !== 1) continue;
    if (((data[i + 3] ?? 0) & 0x1f) !== 7) continue;
    const hex = [...data.subarray(i + 4, i + 7)]
      .map((byte) => byte.toString(16).padStart(2, "0"))
      .join("");
    return `avc1.${hex}`;
  }
  return undefined;
}

export interface FrameLike {
  readonly displayWidth: number;
  readonly displayHeight: number;
  close(): void;
}

export interface DecoderLike {
  readonly decodeQueueSize: number;
  configure(config: { codec: string; optimizeForLatency: boolean }): void;
  decode(chunk: unknown): void;
  close(): void;
}

export interface DecoderHandlers {
  output: (frame: FrameLike) => void;
  error: (error: unknown) => void;
}

export type DecoderFactory = (handlers: DecoderHandlers) => DecoderLike;

export interface ChunkInit {
  type: "key" | "delta";
  timestamp: number;
  data: Uint8Array;
}

export type ChunkFactory = (init: ChunkInit) => unknown;

/** Dekoder bawaan peramban; `undefined` bila WebCodecs tidak tersedia. */
export function nativeDecoderFactory(): DecoderFactory | undefined {
  if (typeof VideoDecoder === "undefined") return undefined;
  return (handlers) =>
    new VideoDecoder(handlers as unknown as VideoDecoderInit) as unknown as DecoderLike;
}

const nativeChunk: ChunkFactory = (init) => new EncodedVideoChunk(init as EncodedVideoChunkInit);

export function nativeScheduler(): FrameScheduler {
  return {
    raf: (fn) => requestAnimationFrame(fn),
    cancelRaf: (handle) => cancelAnimationFrame(handle),
  };
}

export interface PipelineOptions extends FrameScheduler {
  createDecoder: DecoderFactory;
  createChunk?: ChunkFactory;
  /** Gambar satu bingkai; pipa yang menutupnya. */
  draw: (frame: FrameLike) => void;
  requestKeyframe: () => void;
  onFailure: (message: string) => void;
  now?: () => number;
}

export interface PipelineStats {
  /** Bingkai yang didekode per detik. */
  fps: number;
  /** Bingkai video yang diterima per detik. */
  received: number;
  /** Bingkai yang digambar per detik. */
  drawn: number;
  /** Persentil 95 jeda antar gambar (ms), tanpa jeda layar diam. */
  gapP95: number;
}

export class VideoPipeline {
  private decoder: DecoderLike | undefined;
  private config: Uint8Array | undefined;
  private codec: string | undefined;
  private needKey = true;
  private keyRequested = false;
  private recreated = false;
  private closed = false;
  private waiting: FrameLike[] = [];
  private sinceRecreate = 0;
  private handle: number | undefined;
  private received = 0;
  private decoded = 0;
  private drawn = 0;
  private gaps: number[] = [];
  private lastDraw: number | undefined;
  private since: number;
  private now: () => number;

  constructor(private options: PipelineOptions) {
    this.now = options.now ?? (() => performance.now());
    this.since = this.now();
  }

  handlePacket(packet: VideoPacket): void {
    if (this.closed) return;
    if (packet.type === PACKET_CONFIG) {
      this.config = packet.data;
      this.codec = codecFromConfig(packet.data);
      this.needKey = true;
      // Config baru selalu diikuti keyframe (awal, rotasi, ganti kualitas).
      this.configure();
      return;
    }
    this.received += 1;
    const key = packet.type === PACKET_KEY;
    const decoder = this.decoder;
    if (decoder === undefined) return;
    if (!key) {
      if (this.needKey) return;
      if (decoder.decodeQueueSize > MAX_DECODE_QUEUE) {
        this.needKey = true;
        this.askKeyframe();
        return;
      }
    }
    let data = packet.data;
    if (key && this.config !== undefined) {
      data = new Uint8Array(this.config.length + packet.data.length);
      data.set(this.config);
      data.set(packet.data, this.config.length);
    }
    try {
      const create = this.options.createChunk ?? nativeChunk;
      decoder.decode(create({ type: key ? "key" : "delta", timestamp: packet.pts, data }));
      if (key) {
        this.needKey = false;
        this.keyRequested = false;
      }
    } catch {
      this.recover();
    }
  }

  takeStats(): PipelineStats {
    const now = this.now();
    const seconds = Math.max(0.001, (now - this.since) / 1000);
    const sorted = this.gaps.sort((a, b) => a - b);
    const stats = {
      fps: Math.round(this.decoded / seconds),
      received: Math.round(this.received / seconds),
      drawn: Math.round(this.drawn / seconds),
      gapP95: Math.round(sorted[Math.max(0, Math.ceil(sorted.length * 0.95) - 1)] ?? 0),
    };
    this.since = now;
    this.received = 0;
    this.decoded = 0;
    this.drawn = 0;
    this.gaps = [];
    return stats;
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    if (this.handle !== undefined) this.options.cancelRaf(this.handle);
    this.handle = undefined;
    for (const frame of this.waiting) frame.close();
    this.waiting = [];
    this.dropDecoder();
  }

  private askKeyframe(): void {
    if (this.keyRequested) return;
    this.keyRequested = true;
    this.options.requestKeyframe();
  }

  private dropDecoder(): void {
    const decoder = this.decoder;
    this.decoder = undefined;
    try {
      decoder?.close();
    } catch {
      // Dekoder yang gagal sudah tertutup sendiri.
    }
  }

  private configure(): void {
    if (this.codec === undefined) return;
    try {
      if (this.decoder === undefined) {
        const created: DecoderLike = this.options.createDecoder({
          output: (frame) => this.onFrame(frame),
          error: () => {
            // Galat dari dekoder lama yang sudah diganti diabaikan.
            if (this.decoder === created) this.recover();
          },
        });
        this.decoder = created;
      }
      this.decoder.configure({ codec: this.codec, optimizeForLatency: true });
    } catch {
      this.recover();
    }
  }

  /** Buat ulang dekoder sekali; galat kedua ditampilkan. */
  private recover(): void {
    if (this.closed) return;
    this.dropDecoder();
    if (this.recreated) {
      this.options.onFailure("Video tidak bisa didekode oleh peramban ini.");
      return;
    }
    this.recreated = true;
    this.sinceRecreate = 0;
    this.needKey = true;
    this.keyRequested = false;
    this.configure();
    if (this.decoder !== undefined) this.askKeyframe();
  }

  private onFrame(frame: FrameLike): void {
    if (this.closed) {
      frame.close();
      return;
    }
    this.decoded += 1;
    if (this.recreated && ++this.sinceRecreate >= HEALTHY_FRAMES) this.recreated = false;
    this.waiting.push(frame);
    if (this.waiting.length > MAX_WAITING_FRAMES) this.waiting.shift()?.close();
    if (this.handle !== undefined) return;
    this.handle = this.options.raf(() => this.paint());
  }

  private paint(): void {
    this.handle = undefined;
    const frame = this.waiting.shift();
    if (frame === undefined) return;
    if (this.waiting.length > 0) this.handle = this.options.raf(() => this.paint());
    try {
      this.options.draw(frame);
      this.drawn += 1;
      const now = this.now();
      if (this.lastDraw !== undefined && now - this.lastDraw <= IDLE_GAP_MS) {
        this.gaps.push(now - this.lastDraw);
      }
      this.lastDraw = now;
    } finally {
      frame.close();
    }
  }
}

/** Samakan ukuran bitmap canvas; hanya diubah bila berbeda karena mengosongkan isi. */
export function sizeCanvas(canvas: HTMLCanvasElement, width: number, height: number): void {
  if (width <= 0 || height <= 0) return;
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
}

export function canvasPainter(
  canvas: () => HTMLCanvasElement | null,
): (frame: FrameLike) => void {
  let target: HTMLCanvasElement | undefined;
  let context: CanvasRenderingContext2D | null = null;
  return (frame) => {
    const element = canvas();
    if (element === null) return;
    if (element !== target) {
      target = element;
      context = element.getContext("2d", { alpha: false });
    }
    sizeCanvas(element, frame.displayWidth, frame.displayHeight);
    context?.drawImage(frame as unknown as CanvasImageSource, 0, 0);
  };
}

/* ---------- Sambungan ---------- */

export interface AndroidSocketLike {
  binaryType: string;
  send(data: string): void;
  close(): void;
  onmessage: ((event: { data: unknown }) => void) | null;
  onclose: ((event: unknown) => void) | null;
  onerror: ((event: unknown) => void) | null;
}

export type AndroidPhase =
  | "menyambung"
  | "tersambung"
  | "menyambung-ulang"
  /** Percobaan sambung ulang habis. */
  | "putus"
  /** Server mengakhiri sesi. */
  | "selesai";

export interface AndroidStreamOptions {
  url: string;
  canvas: () => HTMLCanvasElement | null;
  createDecoder: DecoderFactory;
  createChunk?: ChunkFactory;
  createSocket?: (url: string) => AndroidSocketLike;
  scheduler?: FrameScheduler;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
  backoffMs?: readonly number[];
  statsMs?: number;
  onPhase: (phase: AndroidPhase) => void;
  onMessage: (message: string) => void;
  onQuality?: (quality: AndroidQuality, reason: string) => void;
}

export interface AndroidStream {
  send(message: AndroidClientMessage): void;
  close(): void;
}

const BACKOFF_MS = [1000, 2000, 4000] as const;

export function androidWsUrl(
  serial: string,
  quality: AndroidQuality,
  location: { protocol: string; host: string } = globalThis.location,
): string {
  const scheme = location.protocol === "https:" ? "wss:" : "ws:";
  const query = new URLSearchParams({ serial, quality });
  return `${scheme}//${location.host}/api/android/ws?${query.toString()}`;
}

export function connectAndroid(options: AndroidStreamOptions): AndroidStream {
  const backoff = options.backoffMs ?? BACKOFF_MS;
  const setTimer = options.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
  const clearTimer =
    options.clearTimer ?? ((handle) => clearTimeout(handle as ReturnType<typeof setTimeout>));
  const createSocket =
    options.createSocket ?? ((url: string) => new WebSocket(url) as AndroidSocketLike);
  const scheduler = options.scheduler ?? nativeScheduler();
  const draw = canvasPainter(options.canvas);

  let socket: AndroidSocketLike | undefined;
  let pipeline: VideoPipeline | undefined;
  let timer: unknown;
  let ready = false;
  let stopped = false;
  let retries = 0;

  const send = (message: AndroidClientMessage): void => {
    if (ready) socket?.send(JSON.stringify(message));
  };

  const stats = setInterval(() => {
    const canvas = options.canvas();
    if (pipeline === undefined || canvas === null) return;
    const value = pipeline.takeStats();
    canvas.setAttribute("data-fps", String(value.fps));
    canvas.setAttribute("data-terima", String(value.received));
    canvas.setAttribute("data-gambar", String(value.drawn));
    canvas.setAttribute("data-jeda-p95", String(value.gapP95));
  }, options.statsMs ?? 1000);

  const release = (): void => {
    ready = false;
    pipeline?.close();
    pipeline = undefined;
    const current = socket;
    socket = undefined;
    current?.close();
  };

  const finish = (phase: "putus" | "selesai"): void => {
    stopped = true;
    clearInterval(stats);
    release();
    options.onPhase(phase);
  };

  const onText = (raw: string): void => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return;
    }
    if (typeof parsed !== "object" || parsed === null) return;
    const message = parsed as Record<string, unknown>;
    if (message.t === "ready" || message.t === "size") {
      const canvas = options.canvas();
      if (canvas !== null && typeof message.width === "number" && typeof message.height === "number") {
        sizeCanvas(canvas, message.width, message.height);
      }
      if (message.t === "ready") {
        ready = true;
        options.onPhase("tersambung");
      }
    } else if (message.t === "quality") {
      if (isAndroidQuality(message.quality)) {
        options.onQuality?.(
          message.quality,
          typeof message.reason === "string" ? message.reason : "",
        );
      }
    } else if (message.t === "error") {
      options.onMessage(
        typeof message.message === "string" ? message.message : "Galat sambungan Android.",
      );
    } else if (message.t === "end") {
      if (typeof message.reason === "string") options.onMessage(message.reason);
      finish("selesai");
    }
  };

  const open = (): void => {
    const next = createSocket(options.url);
    next.binaryType = "arraybuffer";
    socket = next;
    pipeline = new VideoPipeline({
      ...scheduler,
      createDecoder: options.createDecoder,
      ...(options.createChunk === undefined ? {} : { createChunk: options.createChunk }),
      draw,
      requestKeyframe: () => send({ t: "keyframe" }),
      onFailure: (message) => {
        options.onMessage(message);
        finish("selesai");
      },
    });
    next.onmessage = (event) => {
      if (socket !== next) return;
      if (typeof event.data === "string") {
        onText(event.data);
        return;
      }
      if (!(event.data instanceof ArrayBuffer)) return;
      const packet = parsePacket(event.data);
      if (packet === undefined) return;
      retries = 0;
      pipeline?.handlePacket(packet);
    };
    next.onclose = () => {
      if (socket !== next || stopped) return;
      const delay = backoff[retries];
      if (delay === undefined) {
        finish("putus");
        return;
      }
      retries += 1;
      release();
      options.onPhase("menyambung-ulang");
      timer = setTimer(() => {
        timer = undefined;
        open();
      }, delay);
    };
    next.onerror = () => {};
  };

  options.onPhase("menyambung");
  open();

  return {
    send,
    close(): void {
      stopped = true;
      clearInterval(stats);
      if (timer !== undefined) clearTimer(timer);
      timer = undefined;
      release();
    },
  };
}
