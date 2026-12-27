/** WebSocket input panel Browser: batch event masuk, balasan dan bentuk kursor keluar. */

import type { ServerWebSocket } from "bun";
import { BrowserError } from "./browser-error";
import type { BrowserManager, BrowserMouseButton } from "./browser-manager";

export interface BrowserSocketData {
  kind: "browser";
}

export const DISABLED =
  "Browser dimatikan. Jalankan Jejak dengan JEJAK_BROWSER=1 untuk menyalakannya.";
/** Batas ukuran satu permintaan input (256 KB), untuk rute HTTP dan soket. */
export const MAX_BODY_BYTES = 256 * 1024;
/** Batas batch yang belum selesai per soket. */
const MAX_PENDING = 32;
/** Jeda minimal antar pemeriksaan kursor (ms). */
const CURSOR_GAP_MS = 80;
const GAGAL = "Input gagal diterapkan.";
const BUTTONS: ReadonlySet<unknown> = new Set(["left", "middle", "right"]);

export interface BrowserPeer {
  send(data: string): unknown;
}

export interface BrowserConnectionOptions {
  now?: () => number;
  schedule?: (callback: () => void, delayMs: number) => () => void;
}

function scheduleTimeout(callback: () => void, delayMs: number): () => void {
  const timer = setTimeout(callback, delayMs);
  return () => clearTimeout(timer);
}

/** Keadaan satu soket; terpisah dari Bun supaya bisa diuji langsung. */
export class BrowserInputConnection {
  private readonly now: () => number;
  private readonly schedule: (callback: () => void, delayMs: number) => () => void;
  private pending = 0;
  private closed = false;
  /** Manajer terakhir yang dipakai; untuk melepas tombol saat putus. */
  private manager: BrowserManager | undefined;
  private readonly held = new Set<BrowserMouseButton>();
  private point: { x: number; y: number } | undefined;
  /** Titik yang kursornya belum diperiksa. */
  private wanted: { x: number; y: number } | undefined;
  private checking = false;
  private lastCheck = Number.NEGATIVE_INFINITY;
  private cancelCheck: (() => void) | undefined;
  private cursor: string | undefined;

  constructor(
    private readonly peer: BrowserPeer,
    private readonly getManager: () => BrowserManager | undefined,
    options: BrowserConnectionOptions = {},
  ) {
    this.now = options.now ?? (() => Date.now());
    this.schedule = options.schedule ?? scheduleTimeout;
  }

  message(raw: string | Uint8Array): void {
    if (this.closed || typeof raw !== "string") return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return;
    }
    if (typeof parsed !== "object" || parsed === null) return;
    const { id, events, ...lain } = parsed as Record<string, unknown>;
    // Tanpa id yang sah tak ada yang bisa dibalas.
    if (typeof id !== "number" || !Number.isSafeInteger(id) || id <= 0) return;
    const tolak = (error: string): void => this.reply({ id, ok: false, error });
    if (Buffer.byteLength(raw) > MAX_BODY_BYTES) return tolak("Body permintaan terlalu besar.");
    if (!Array.isArray(events) || Object.keys(lain).length > 0) {
      return tolak("Permintaan tidak valid.");
    }
    if (this.pending >= MAX_PENDING) return tolak("Terlalu banyak input yang belum selesai.");
    const manager = this.getManager();
    if (manager === undefined) return tolak(DISABLED);
    this.manager = manager;
    const adaMouse = this.track(events);
    const point = this.point;
    this.pending += 1;
    void manager
      .dispatchInput(events)
      .then(
        () => {
          this.reply({ id, ok: true });
          if (!adaMouse || this.closed) return;
          this.wanted = point;
          this.checkCursor();
        },
        (error: unknown) => {
          // Pesan "gagal" bisa memuat jawaban CDP; jangan diteruskan.
          tolak(error instanceof BrowserError && error.code !== "gagal" ? error.message : GAGAL);
        },
      )
      .finally(() => {
        this.pending -= 1;
      });
  }

  /** Catat titik mouse terakhir dan tombol yang ditekan; true bila ada event mouse. */
  private track(events: unknown[]): boolean {
    let adaMouse = false;
    for (const item of events) {
      if (typeof item !== "object" || item === null) continue;
      const event = item as Record<string, unknown>;
      const { x, y, type } = event;
      if (event.kind !== "mouse" || typeof x !== "number" || typeof y !== "number") continue;
      adaMouse = true;
      this.point = { x, y };
      const button = event.button ?? "left";
      if (!BUTTONS.has(button)) continue;
      // Manajer hanya melepas yang benar-benar tertekan, jadi boleh optimistis.
      if (type === "down") this.held.add(button as BrowserMouseButton);
      else if (type === "up") this.held.delete(button as BrowserMouseButton);
    }
    return adaMouse;
  }

  /** Paling banyak satu pemeriksaan berjalan; posisi terakhir selalu dicek. */
  private checkCursor(): void {
    if (this.closed || this.checking || this.cancelCheck !== undefined) return;
    const point = this.wanted;
    const manager = this.manager;
    if (point === undefined || manager === undefined) return;
    const wait = this.lastCheck + CURSOR_GAP_MS - this.now();
    if (wait > 0) {
      this.cancelCheck = this.schedule(() => {
        this.cancelCheck = undefined;
        this.checkCursor();
      }, wait);
      return;
    }
    this.wanted = undefined;
    this.checking = true;
    this.lastCheck = this.now();
    void manager
      .cursorAt(point.x, point.y)
      .then((cursor) => {
        if (this.closed || cursor === this.cursor) return;
        this.cursor = cursor;
        this.reply({ cursor });
      })
      .catch(() => undefined)
      .finally(() => {
        this.checking = false;
        this.checkCursor();
      });
  }

  private reply(payload: unknown): void {
    if (!this.closed) this.peer.send(JSON.stringify(payload));
  }

  dispose(): void {
    if (this.closed) return;
    this.closed = true;
    this.cancelCheck?.();
    this.cancelCheck = undefined;
    // Tanpa ini halaman tersangkut dalam keadaan menyeret.
    if (this.held.size > 0 && this.point !== undefined) {
      void this.manager
        ?.releaseMouse([...this.held], this.point.x, this.point.y)
        .catch(() => undefined);
    }
    this.held.clear();
  }
}

/** Handler `websocket` input browser; `getManager` dibaca per pesan. */
export function browserInputWebsocket(getManager: () => BrowserManager | undefined) {
  const connections = new WeakMap<object, BrowserInputConnection>();
  return {
    open(ws: ServerWebSocket<BrowserSocketData>): void {
      connections.set(ws, new BrowserInputConnection(ws, getManager));
    },
    message(ws: ServerWebSocket<BrowserSocketData>, message: string | Buffer): void {
      connections.get(ws)?.message(message);
    },
    close(ws: ServerWebSocket<BrowserSocketData>): void {
      connections.get(ws)?.dispose();
      connections.delete(ws);
    },
  };
}
