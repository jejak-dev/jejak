/**
 * Antarmuka proses dan soket (bisa dipalsukan di tes) serta pembacaan
 * keluaran adb. Semua perintah berupa array argumen, tanpa shell lokal.
 */

import { connect as netConnect, createServer } from "node:net";
import type { DeviceKind } from "./quality";

export interface ExecResult {
  code: number;
  stdout: Uint8Array;
  stderr: string;
}

export interface ChildHandle {
  readonly exited: Promise<number>;
  kill(): void;
}

export interface SocketLike {
  on(event: "data", listener: (chunk: Uint8Array) => void): unknown;
  on(event: "close" | "error", listener: () => void): unknown;
  write(bytes: Uint8Array): unknown;
  end(): unknown;
  destroy(): unknown;
}

export interface AndroidSystem {
  exec(command: string[], timeoutMs?: number): Promise<ExecResult>;
  /** Hanya untuk jalur keluar proses, yang tak bisa menunggu. */
  execSync(command: string[]): void;
  spawn(command: string[]): ChildHandle;
  /** Sambung ke 127.0.0.1; TCP_NODELAY menyala. */
  connect(port: number): SocketLike;
  isPortFree(port: number): Promise<boolean>;
}

function portFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const server = createServer();
    server.once("error", () => resolve(false));
    server.listen(port, "127.0.0.1", () => server.close(() => resolve(true)));
  });
}

export const realSystem: AndroidSystem = {
  async exec(command, timeoutMs = 10_000) {
    try {
      const child = Bun.spawn(command, { stdin: "ignore", stdout: "pipe", stderr: "pipe", timeout: timeoutMs });
      const [stdout, stderr, code] = await Promise.all([
        new Response(child.stdout).arrayBuffer(),
        new Response(child.stderr).text(),
        child.exited,
      ]);
      return { code, stdout: new Uint8Array(stdout), stderr };
    } catch (error) {
      return { code: -1, stdout: new Uint8Array(), stderr: error instanceof Error ? error.message : String(error) };
    }
  },
  execSync(command) {
    try {
      Bun.spawnSync(command, { stdin: "ignore", stdout: "ignore", stderr: "ignore", timeout: 3000 });
    } catch {
      // Sedang keluar: tak ada yang bisa dilakukan.
    }
  },
  spawn(command) {
    return Bun.spawn(command, { stdin: "ignore", stdout: "ignore", stderr: "ignore" });
  },
  connect(port) {
    const socket = netConnect(port, "127.0.0.1");
    socket.setNoDelay(true);
    return socket;
  },
  isPortFree: portFree,
};

export function text(result: ExecResult): string {
  return new TextDecoder().decode(result.stdout);
}

export type DeviceState = "siap" | "belum-diizinkan" | "offline";

export interface AdbDevice {
  serial: string;
  kind: DeviceKind;
  state: DeviceState;
  model?: string;
}

/** Urai `adb devices -l`; baris judul dan pesan daemon dilewati. */
export function parseDevices(output: string): AdbDevice[] {
  const devices: AdbDevice[] = [];
  for (const line of output.split(/\r?\n/)) {
    // Serial mDNS boleh mengandung spasi, jadi status yang jadi pembatas.
    const match =
      /^(\S.*?)[ \t]+(device|unauthorized|authorizing|offline|connecting|recovery|sideload|bootloader|no permissions)\b(.*)$/.exec(
        line,
      );
    if (match === null) continue;
    const [, serial, status, rest] = match as unknown as [string, string, string, string];
    if (serial.startsWith("*") || serial.startsWith("-")) continue;
    const model = /\bmodel:(\S+)/.exec(rest)?.[1]?.replaceAll("_", " ");
    devices.push({
      serial,
      kind: serial.startsWith("emulator-") ? "emulator" : "fisik",
      state: status === "device" ? "siap" : status === "unauthorized" ? "belum-diizinkan" : "offline",
      ...(model === undefined ? {} : { model }),
    });
  }
  return devices;
}

/** Nama AVD yang sah; baris INFO dari `emulator -list-avds` tersaring. */
export function parseAvdList(output: string): string[] {
  return output
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => /^[A-Za-z0-9_][A-Za-z0-9._-]*$/.test(line));
}
