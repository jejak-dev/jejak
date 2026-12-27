/** Proses adb/scrcpy palsu: tes tak butuh Android terpasang. */

import type { AndroidSystem, ChildHandle, ExecResult, SocketLike } from "../../src/server/android/adb";
import type { AndroidTools } from "../../src/server/android/android-tools";
import { AndroidManager } from "../../src/server/android/android-manager";

export const TOOLS: AndroidTools = {
  adb: "/x/adb",
  scrcpy: "/x/scrcpy",
  version: "5.1",
  server: "/x/scrcpy-server",
  emulator: "/x/emulator",
};

export function bytes(...parts: Array<Uint8Array | number[]>): Uint8Array {
  return new Uint8Array(Buffer.concat(parts.map((part) => Uint8Array.from(part))));
}

function u32(value: number): number[] {
  return [(value >>> 24) & 255, (value >>> 16) & 255, (value >>> 8) & 255, value & 255];
}

export function preamble(name = "Perangkat Uji", codec = "h264"): Uint8Array {
  const block = new Uint8Array(65);
  block.set(new TextEncoder().encode(name), 1);
  return bytes(block, new TextEncoder().encode(codec));
}

export function sessionPacket(width: number, height: number): Uint8Array {
  return bytes(u32(0x80000000), u32(width), u32(height));
}

export function mediaPacket(kind: "config" | "key" | "delta", ptsUs: number, payload: number[]): Uint8Array {
  const flags = kind === "config" ? 0x40000000 : kind === "key" ? 0x20000000 : 0;
  const high = (Math.floor(ptsUs / 2 ** 32) | flags) >>> 0;
  return bytes(u32(high), u32(ptsUs % 2 ** 32), u32(payload.length), payload);
}

export class FakeSocket implements SocketLike {
  readonly written: Uint8Array[] = [];
  destroyed = false;
  ended = false;
  private readonly listeners: Record<string, Array<(chunk?: Uint8Array) => void>> = {};

  on(event: string, listener: (chunk: Uint8Array) => void): void {
    (this.listeners[event] ??= []).push(listener as (chunk?: Uint8Array) => void);
  }
  emit(event: "data" | "close" | "error", chunk?: Uint8Array): void {
    for (const listener of this.listeners[event] ?? []) listener(chunk);
  }
  write(chunk: Uint8Array): void {
    this.written.push(chunk);
  }
  end(): void {
    this.ended = true;
  }
  destroy(): void {
    this.destroyed = true;
  }
}

export class FakeChild implements ChildHandle {
  killed = false;
  exit!: (code: number) => void;
  readonly exited = new Promise<number>((resolve) => {
    this.exit = resolve;
  });
  kill(): void {
    this.killed = true;
    this.exit(0);
  }
}

export class FakeSystem implements AndroidSystem {
  devices = "List of devices attached\nemulator-5580 device model:sdk_uji\n";
  avds = "Pixel_Uji\nLain\n";
  avdName = "Pixel_Uji";
  booted = "1";
  /** Jawaban `user-rotation`; kosong berarti perintahnya tak dikenal. */
  rotation = "";
  png = bytes([0x89], new TextEncoder().encode("PNG\r\nisi"));
  readonly commands: string[][] = [];
  readonly syncCommands: string[][] = [];
  readonly spawned: Array<{ command: string[]; child: FakeChild }> = [];
  readonly videos: FakeSocket[] = [];
  readonly controls: FakeSocket[] = [];
  /** Berapa sambungan video pertama yang diputus sebelum menjawab. */
  refuse = 0;
  private expectControl = false;

  async exec(command: string[]): Promise<ExecResult> {
    this.commands.push(command);
    const joined = command.join(" ");
    let out: string | Uint8Array = "";
    if (joined.endsWith("devices -l")) out = this.devices;
    else if (joined.endsWith("-list-avds")) out = this.avds;
    else if (joined.endsWith("emu avd name")) out = `${this.avdName}\nOK\n`;
    else if (joined.includes("forward tcp:0")) out = "40000\n";
    else if (joined.includes("sys.boot_completed")) out = `${this.booted}\n`;
    else if (joined.includes("screencap")) out = this.png;
    else if (joined.endsWith("user-rotation")) out = `${this.rotation}\n`;
    return { code: 0, stdout: typeof out === "string" ? new TextEncoder().encode(out) : out, stderr: "" };
  }
  execSync(command: string[]): void {
    this.syncCommands.push(command);
  }
  spawn(command: string[]): ChildHandle {
    const child = new FakeChild();
    this.spawned.push({ command, child });
    return child;
  }
  connect(): SocketLike {
    const socket = new FakeSocket();
    if (this.expectControl) {
      this.expectControl = false;
      this.controls.push(socket);
    } else if (this.refuse > 0) {
      this.refuse--;
      queueMicrotask(() => socket.emit("close"));
    } else {
      this.videos.push(socket);
      this.expectControl = true;
      // Byte pertama (0x00) tiba sendiri, seperti server sungguhan.
      setTimeout(() => socket.emit("data", preamble().subarray(0, 1)), 0);
    }
    return socket;
  }
  async isPortFree(): Promise<boolean> {
    return true;
  }
  /** Kirim sisa pembukaan dan paket sesi ke sambungan video terakhir. */
  hello(width = 1000, height = 2000): FakeSocket {
    const video = this.videos.at(-1)!;
    video.emit("data", bytes(preamble().subarray(1), sessionPacket(width, height)));
    return video;
  }
}

export function fakeManager(system = new FakeSystem(), tools: AndroidTools = TOOLS): AndroidManager {
  return new AndroidManager({ system, tools: async () => tools, retryMs: 1, connectTimeoutMs: 200 });
}
