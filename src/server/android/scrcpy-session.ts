/** Satu sesi scrcpy: push server, forward, jalankan, sambung video + kendali. */

import type { AndroidSystem, ChildHandle, SocketLike } from "./adb";
import { QUALITY_PRESETS, type QualityLevel } from "./quality";
import { VideoParser, type VideoHandlers } from "./scrcpy-protocol";

export interface SessionHandlers extends VideoHandlers {
  /** Aliran putus di luar kehendak kita. */
  onEnd(reason: string): void;
}

export interface ScrcpySession {
  send(bytes: Uint8Array): void;
  /** `graceMs` memberi waktu pesan kendali terakhir diproses perangkat. */
  close(graceMs?: number): void;
}

export interface SessionOptions {
  system: AndroidSystem;
  adb: string;
  serial: string;
  version: string;
  quality: QualityLevel;
  jarPath: string;
  handlers: SessionHandlers;
  retryMs?: number;
  connectTimeoutMs?: number;
}

export function jarPathFor(version: string): string {
  return `/data/local/tmp/jejak-scrcpy-${version}.jar`;
}

export function randomScid(): string {
  const [value] = crypto.getRandomValues(new Uint32Array(1));
  return (value! & 0x7fffffff).toString(16).padStart(8, "0");
}

export function serverArgs(jarPath: string, version: string, scid: string, quality: QualityLevel): string[] {
  const preset = QUALITY_PRESETS[quality];
  return [
    `CLASSPATH=${jarPath}`,
    "app_process",
    "/",
    "com.genymobile.scrcpy.Server",
    version,
    `scid=${scid}`,
    "tunnel_forward=true",
    "audio=false",
    "control=true",
    "cleanup=false",
    "video_codec=h264",
    `max_size=${preset.maxSize}`,
    "max_fps=60",
    `video_bit_rate=${preset.bitRate}`,
  ];
}

export async function startScrcpySession(options: SessionOptions): Promise<ScrcpySession> {
  const { system, adb, serial, handlers } = options;
  const run = [adb, "-s", serial];
  const scid = randomScid();

  const forward = await system.exec([...run, "forward", "tcp:0", `localabstract:scrcpy_${scid}`]);
  const port = Number(new TextDecoder().decode(forward.stdout).trim());
  if (forward.code !== 0 || !Number.isInteger(port) || port <= 0) {
    throw new Error("adb forward gagal.");
  }

  let child: ChildHandle | undefined;
  let video: SocketLike | undefined;
  let control: SocketLike | undefined;
  let closed = false;

  const destroy = (): void => {
    video?.destroy();
    control?.destroy();
    child?.kill();
  };
  const close = (graceMs = 0): void => {
    if (closed) return;
    closed = true;
    if (graceMs <= 0) return destroy();
    control?.end();
    setTimeout(destroy, graceMs);
  };
  const fail = (reason: string): void => {
    if (closed) return;
    close();
    handlers.onEnd(reason);
  };

  try {
    child = system.spawn([...run, "shell", ...serverArgs(options.jarPath, options.version, scid, options.quality)]);
    let serverExited = false;
    void child.exited.then(() => {
      serverExited = true;
    });

    const parser = new VideoParser(handlers);
    const feed = (chunk: Uint8Array): void => {
      if (closed) return;
      try {
        parser.push(chunk);
      } catch (error) {
        fail(error instanceof Error ? error.message : "Aliran video rusak.");
      }
    };

    // adb bisa menerima sambungan sebelum server siap lalu memutusnya.
    const retryMs = options.retryMs ?? 100;
    const deadline = Date.now() + (options.connectTimeoutMs ?? 5000);
    while (video === undefined) {
      const socket = system.connect(port);
      let connected = false;
      const first = await new Promise<Uint8Array | undefined>((resolve) => {
        const timer = setTimeout(() => resolve(undefined), Math.max(retryMs, deadline - Date.now()));
        const done = (chunk?: Uint8Array) => {
          clearTimeout(timer);
          resolve(chunk);
        };
        socket.on("data", (chunk) => {
          if (connected) return feed(chunk);
          connected = true;
          // Buka kendali sebelum potongan berikutnya sempat tiba.
          control = system.connect(port);
          // Data perangkat (clipboard) dibuang, tak pernah diteruskan.
          control.on("data", () => {});
          control.on("error", () => {});
          control.on("close", () => fail("Sambungan kendali terputus."));
          done(chunk);
        });
        socket.on("error", () => done());
        socket.on("close", () => (connected ? fail("Sambungan ke perangkat terputus.") : done()));
      });
      if (first !== undefined) {
        video = socket;
        feed(first);
        break;
      }
      socket.destroy();
      if (serverExited || Date.now() >= deadline) throw new Error("Server scrcpy di perangkat tidak menjawab.");
      await Bun.sleep(retryMs);
    }
  } catch (error) {
    close();
    throw error;
  } finally {
    // Sambungan yang sudah terbentuk tetap hidup tanpa forward.
    void system.exec([...run, "forward", "--remove", `tcp:${port}`]);
  }

  return {
    send(bytes) {
      if (!closed) control?.write(bytes);
    },
    close,
  };
}
