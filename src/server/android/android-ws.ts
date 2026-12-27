/** Jembatan WebSocket ke satu sesi scrcpy per soket. */

import type { ServerWebSocket } from "bun";
import type { AuditStore } from "../audit/audit-store";
import { recordAudit } from "../audit/record";
import { AndroidError, type AndroidDevice, type AndroidManager } from "./android-manager";
import {
  initialQuality,
  lowerQuality,
  MAX_STEP_DOWNS,
  SlowFrameDetector,
  type QualityChoice,
  type QualityLevel,
} from "./quality";
import {
  encodeKey,
  encodePaste,
  encodeResetVideo,
  encodeRotate,
  encodeScroll,
  encodeText,
  encodeTouch,
  FRAME_CONFIG,
  FRAME_KEY,
  parseClientMessage,
  type FrameType,
  type Size,
} from "./scrcpy-protocol";
import type { ScrcpySession } from "./scrcpy-session";

export interface AndroidSocketData {
  kind: "android";
  serial: string;
  quality: QualityChoice;
}

/** Di atas ini klien dianggap lambat dan bingkai dibuang. */
export const MAX_BUFFERED_BYTES = 1024 * 1024;
const MAX_POINTERS = 10;
const RESET_MIN_GAP_MS = 300;
/** Waktu bagi "up" sebelum soket perangkat ditutup. */
const RELEASE_GRACE_MS = 100;

export interface AndroidPeer {
  send(data: string | Uint8Array): unknown;
  getBufferedAmount(): number;
  close(): void;
}

/** Keadaan satu soket; terpisah dari Bun supaya bisa diuji langsung. */
export class AndroidConnection {
  private session: ScrcpySession | undefined;
  private size: Size | undefined;
  private device: AndroidDevice | undefined;
  private level: QualityLevel = "seimbang";
  private readonly detector = new SlowFrameDetector();
  private readonly pointers = new Map<number, { x: number; y: number }>();
  private release: (() => void) | undefined;
  private generation = 0;
  private stepDowns = 0;
  private closed = false;
  private ready = false;
  private connected = false;
  private sentSize = "";
  private pendingQuality: string | undefined;
  private dropping = false;
  private resetAsked = false;
  private config: Uint8Array | undefined;
  private lastReset = 0;
  private rotating: Promise<void> = Promise.resolve();

  constructor(
    private readonly peer: AndroidPeer,
    private readonly manager: AndroidManager,
    private readonly data: AndroidSocketData,
    private readonly audit?: AuditStore,
  ) {}

  async open(): Promise<void> {
    try {
      this.release = this.manager.acquireSlot((reason) => this.end(reason));
      this.device = await this.manager.requireDevice(this.data.serial);
      if (this.closed) return;
      this.level = initialQuality(this.data.quality, this.device.kind);
      await this.start();
    } catch (error) {
      this.fail(error);
    }
  }

  private async start(): Promise<void> {
    const generation = ++this.generation;
    const stale = () => this.closed || generation !== this.generation;
    const session = await this.manager.openSession(this.data.serial, this.level, {
      onSession: (width, height) => {
        if (!stale()) this.onSize(width, height);
      },
      onFrame: (type, pts, frame) => {
        if (!stale()) this.onFrame(type, pts, frame);
      },
      onEnd: (reason) => {
        if (!stale()) this.end(reason);
      },
    });
    if (stale()) return session.close();
    this.session = session;
    if (!this.connected) {
      this.connected = true;
      this.note("tersambung", "sambung");
    }
  }

  private json(payload: unknown): void {
    this.peer.send(JSON.stringify(payload));
  }

  private note(label: string, action: string): void {
    recordAudit(this.audit, {
      kind: "pengaturan",
      summary: `Android ${label}: ${this.data.serial}`,
      meta: { aksi: `android-${action}`, serial: this.data.serial },
    });
  }

  private onSize(width: number, height: number): void {
    this.size = { width, height };
    const key = `${width}x${height}`;
    if (!this.ready) {
      this.ready = true;
      this.json({ t: "ready", name: this.device!.name, kind: this.device!.kind, width, height, quality: this.level });
    } else {
      if (this.pendingQuality !== undefined) {
        this.json({ t: "quality", quality: this.level, reason: this.pendingQuality });
        this.pendingQuality = undefined;
      }
      if (key !== this.sentSize) this.json({ t: "size", width, height });
    }
    this.sentSize = key;
  }

  private onFrame(type: FrameType, pts: number, frame: Uint8Array): void {
    if (type === FRAME_CONFIG) this.config = frame;
    const congested = this.peer.getBufferedAmount() > MAX_BUFFERED_BYTES;
    if (!this.dropping && congested) {
      this.dropping = true;
      this.resetAsked = false;
      this.askKeyframe();
    }
    if (!this.dropping) {
      this.peer.send(frame);
    } else if (type === FRAME_KEY) {
      if (congested) {
        // Keyframe yang diminta ikut terbuang: minta lagi setelah lega.
        this.resetAsked = false;
      } else {
        this.dropping = false;
        if (this.config !== undefined) this.peer.send(this.config);
        this.peer.send(frame);
      }
    } else if (!congested) {
      this.askKeyframe();
    }
    if (type !== FRAME_CONFIG && this.detector.add(pts)) this.stepDown();
  }

  /** Klien lega lagi; layar diam tak akan memicu `onFrame`. */
  drain(): void {
    if (this.dropping && this.peer.getBufferedAmount() <= MAX_BUFFERED_BYTES) this.askKeyframe();
  }

  private askKeyframe(): void {
    if (this.resetAsked) return;
    this.resetAsked = true;
    this.session?.send(encodeResetVideo());
  }

  private stepDown(): void {
    const next = lowerQuality(this.level);
    if (this.data.quality !== "otomatis" || next === undefined || this.stepDowns >= MAX_STEP_DOWNS) return;
    // Sesi belum selesai dibuka: biarkan jendela berikutnya memutuskan.
    if (this.session === undefined) return;
    this.stepDowns++;
    this.level = next;
    this.pendingQuality = "Perangkat kewalahan; kualitas diturunkan.";
    this.stopSession();
    this.detector.reset();
    this.dropping = false;
    this.config = undefined;
    void this.start().catch((error) => this.fail(error));
  }

  private releasePointers(): boolean {
    const held = this.pointers.size > 0;
    if (this.size !== undefined) {
      for (const [id, { x, y }] of this.pointers) this.session?.send(encodeTouch("up", id, x, y, this.size));
    }
    this.pointers.clear();
    return held;
  }

  private stopSession(): void {
    const held = this.releasePointers();
    this.session?.close(held ? RELEASE_GRACE_MS : 0);
    this.session = undefined;
  }

  message(raw: string | Uint8Array): void {
    if (typeof raw !== "string" || this.session === undefined || this.size === undefined) return;
    const m = parseClientMessage(raw);
    if (m === undefined) return;
    const session = this.session;
    const size = this.size;
    switch (m.t) {
      case "touch": {
        const down = this.pointers.has(m.id);
        if (m.a === "down" ? down || this.pointers.size >= MAX_POINTERS : !down) return;
        if (m.a === "up" || m.a === "cancel") this.pointers.delete(m.id);
        else this.pointers.set(m.id, { x: m.x, y: m.y });
        session.send(encodeTouch(m.a, m.id, m.x, m.y, size));
        // Server scrcpy hanya melepas penunjuk pada "up", juga sesudah batal.
        if (m.a === "cancel") session.send(encodeTouch("up", m.id, m.x, m.y, size));
        return;
      }
      case "scroll":
        return session.send(encodeScroll(m.x, m.y, m.dx, m.dy, size));
      case "key":
        return session.send(encodeKey(m.k));
      case "text":
        return session.send(encodeText(m.text));
      case "paste":
        return session.send(encodePaste(m.text));
      case "rotate":
        // Berurutan: dua ketukan cepat tak boleh membaca keadaan yang sama.
        this.rotating = this.rotating
          .then(() => (this.closed ? true : this.manager.rotate(this.data.serial)))
          .then((ok) => {
            if (!ok) this.session?.send(encodeRotate());
          });
        return;
      case "keyframe": {
        const now = Date.now();
        if (now - this.lastReset < RESET_MIN_GAP_MS) return;
        this.lastReset = now;
        return session.send(encodeResetVideo());
      }
    }
  }

  private fail(error: unknown): void {
    if (this.closed) return;
    const code = error instanceof AndroidError ? error.code : "gagal";
    const message = error instanceof Error ? error.message : "Sesi Android gagal.";
    this.json({ t: "error", code, message });
    this.dispose();
    this.peer.close();
  }

  private end(reason: string): void {
    if (this.closed) return;
    this.json({ t: "end", reason });
    this.dispose();
    this.peer.close();
  }

  dispose(): void {
    if (this.closed) return;
    this.closed = true;
    this.stopSession();
    this.release?.();
    void this.rotating.then(() => this.manager.restoreRotation(this.data.serial));
    if (this.connected) this.note("terputus", "putus");
  }
}

/** Handler `websocket` untuk Android; `getManager` dibaca per soket. */
export function androidWebsocket(getManager: () => AndroidManager | undefined, audit?: AuditStore) {
  const connections = new WeakMap<object, AndroidConnection>();
  return {
    open(ws: ServerWebSocket<AndroidSocketData>): void {
      const manager = getManager();
      if (manager === undefined) {
        ws.send(JSON.stringify({ t: "error", code: "mati", message: "Fitur Android dimatikan." }));
        ws.close();
        return;
      }
      const connection = new AndroidConnection(ws, manager, ws.data, audit);
      connections.set(ws, connection);
      void connection.open();
    },
    message(ws: ServerWebSocket<AndroidSocketData>, message: string | Buffer): void {
      connections.get(ws)?.message(message);
    },
    drain(ws: ServerWebSocket<AndroidSocketData>): void {
      connections.get(ws)?.drain();
    },
    close(ws: ServerWebSocket<AndroidSocketData>): void {
      connections.get(ws)?.dispose();
      connections.delete(ws);
    },
  };
}
