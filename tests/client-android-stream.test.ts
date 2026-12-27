import { describe, expect, test } from "bun:test";
import {
  codecFromConfig,
  connectAndroid,
  parsePacket,
  androidWsUrl,
  VideoPipeline,
  PACKET_CONFIG,
  PACKET_DELTA,
  PACKET_KEY,
  type AndroidPhase,
  type AndroidSocketLike,
  type DecoderHandlers,
  type FrameLike,
} from "../src/client/lib/android-stream";

const SPS = new Uint8Array([0, 0, 0, 1, 0x67, 0x42, 0xc0, 0x29, 0xaa, 0, 0, 0, 1, 0x68, 1]);

function packet(type: number, bytes: ArrayLike<number>, pts = 0): ArrayBuffer {
  const out = new Uint8Array(9 + bytes.length);
  const view = new DataView(out.buffer);
  view.setUint8(0, type);
  view.setBigUint64(1, BigInt(pts));
  out.set(bytes, 9);
  return out.buffer;
}

function decoderPalsu() {
  const log = {
    handlers: [] as DecoderHandlers[],
    configured: [] as { codec: string; optimizeForLatency: boolean }[],
    chunks: [] as { type: string; data: Uint8Array; timestamp: number }[],
    closed: 0,
    queue: 0,
  };
  const create = (handlers: DecoderHandlers) => {
    log.handlers.push(handlers);
    return {
      get decodeQueueSize() {
        return log.queue;
      },
      configure: (config: { codec: string; optimizeForLatency: boolean }) => {
        log.configured.push(config);
      },
      decode: (chunk: unknown) => {
        log.chunks.push(chunk as (typeof log.chunks)[number]);
      },
      close: () => {
        log.closed += 1;
      },
    };
  };
  return { create, log };
}

function rafPalsu() {
  const queue = new Map<number, () => void>();
  let next = 0;
  return {
    raf: (fn: () => void) => {
      queue.set(++next, fn);
      return next;
    },
    cancelRaf: (handle: number) => {
      queue.delete(handle);
    },
    flush: () => {
      const jobs = [...queue.values()];
      queue.clear();
      for (const job of jobs) job();
    },
    size: () => queue.size,
  };
}

function frame(name: string, closed: string[]): FrameLike {
  return { displayWidth: 2, displayHeight: 4, close: () => closed.push(name) };
}

function pipa() {
  const decoder = decoderPalsu();
  const raf = rafPalsu();
  const drawn: FrameLike[] = [];
  const events = { keyframes: 0, failures: [] as string[] };
  const pipeline = new VideoPipeline({
    createDecoder: decoder.create,
    createChunk: (init) => init,
    raf: raf.raf,
    cancelRaf: raf.cancelRaf,
    draw: (value) => drawn.push(value),
    requestKeyframe: () => {
      events.keyframes += 1;
    },
    onFailure: (message) => events.failures.push(message),
  });
  const push = (type: number, bytes: ArrayLike<number> = [9], pts = 0) =>
    pipeline.handlePacket(parsePacket(packet(type, bytes, pts))!);
  return { pipeline, decoder: decoder.log, raf, drawn, events, push };
}

describe("paket dan codec", () => {
  test("pts 64 bit dan isi tanpa kepala", () => {
    const parsed = parsePacket(packet(PACKET_KEY, [1, 2], 2 ** 33 + 5))!;
    expect(parsed.type).toBe(PACKET_KEY);
    expect(parsed.pts).toBe(2 ** 33 + 5);
    expect([...parsed.data]).toEqual([1, 2]);
    expect(parsePacket(new ArrayBuffer(9))).toBeUndefined();
    expect(parsePacket(packet(7, [1]))).toBeUndefined();
  });

  test("codec dibaca dari SPS", () => {
    expect(codecFromConfig(SPS)).toBe("avc1.42c029");
    expect(codecFromConfig(new Uint8Array([0, 0, 1, 0x68, 1, 2, 3, 4]))).toBeUndefined();
  });

  test("alamat soket", () => {
    expect(androidWsUrl("emulator-5580", "lancar", { protocol: "https:", host: "h:1" })).toBe(
      "wss://h:1/api/android/ws?serial=emulator-5580&quality=lancar",
    );
  });
});

describe("VideoPipeline", () => {
  test("delta sebelum keyframe dibuang; config digabung di depan keyframe", () => {
    const p = pipa();
    p.push(PACKET_CONFIG, SPS);
    expect(p.decoder.configured).toEqual([{ codec: "avc1.42c029", optimizeForLatency: true }]);
    p.push(PACKET_DELTA, [1]);
    expect(p.decoder.chunks).toHaveLength(0);
    p.push(PACKET_KEY, [2], 40);
    p.push(PACKET_DELTA, [3]);
    expect(p.decoder.chunks.map((c) => c.type)).toEqual(["key", "delta"]);
    expect([...p.decoder.chunks[0]!.data]).toEqual([...SPS, 2]);
    expect(p.decoder.chunks[0]!.timestamp).toBe(40);
  });

  test("satu bingkai per ketukan layar; paling banyak satu ditahan, semuanya ditutup", () => {
    const p = pipa();
    const closed: string[] = [];
    p.push(PACKET_CONFIG, SPS);
    const { output } = p.decoder.handlers[0]!;
    output(frame("a", closed));
    output(frame("b", closed));
    output(frame("c", closed));
    // Tertinggal lebih dari satu bingkai: yang terlama dibuang.
    expect(closed).toEqual(["a"]);
    expect(p.raf.size()).toBe(1);
    p.raf.flush();
    expect(p.drawn).toHaveLength(1);
    expect(closed).toEqual(["a", "b"]);
    // Bingkai yang ditahan digambar pada ketukan berikutnya, bukan dibuang.
    p.raf.flush();
    expect(p.drawn).toHaveLength(2);
    expect(closed).toEqual(["a", "b", "c"]);
    expect(p.raf.size()).toBe(0);
    output(frame("d", closed));
    p.pipeline.close();
    output(frame("e", closed));
    expect(closed).toEqual(["a", "b", "c", "d", "e"]);
    expect(p.raf.size()).toBe(0);
  });

  test("antrean penuh: buang sampai keyframe dan minta sekali", () => {
    const p = pipa();
    p.push(PACKET_CONFIG, SPS);
    p.push(PACKET_KEY);
    p.decoder.queue = 9;
    p.push(PACKET_DELTA);
    p.push(PACKET_DELTA);
    p.decoder.queue = 0;
    p.push(PACKET_DELTA);
    expect(p.events.keyframes).toBe(1);
    expect(p.decoder.chunks).toHaveLength(1);
    p.push(PACKET_KEY);
    p.push(PACKET_DELTA);
    expect(p.decoder.chunks).toHaveLength(3);
  });

  test("galat dekoder: dibuat ulang sekali, lalu dilaporkan", () => {
    const p = pipa();
    p.push(PACKET_CONFIG, SPS);
    p.decoder.handlers[0]!.error(new Error("rusak"));
    expect(p.decoder.handlers).toHaveLength(2);
    expect(p.events.keyframes).toBe(1);
    expect(p.events.failures).toHaveLength(0);
    p.decoder.handlers[1]!.error(new Error("rusak"));
    expect(p.events.failures).toHaveLength(1);
    expect(p.decoder.handlers).toHaveLength(2);
  });
});

/* ---------- Sambungan ---------- */

class SoketPalsu implements AndroidSocketLike {
  binaryType = "";
  sent: string[] = [];
  closed = false;
  onmessage: AndroidSocketLike["onmessage"] = null;
  onclose: AndroidSocketLike["onclose"] = null;
  onerror: AndroidSocketLike["onerror"] = null;
  send(data: string): void {
    this.sent.push(data);
  }
  close(): void {
    this.closed = true;
  }
  text(value: unknown): void {
    this.onmessage?.({ data: JSON.stringify(value) });
  }
}

function sambungan() {
  const sockets: SoketPalsu[] = [];
  const phases: AndroidPhase[] = [];
  const timers: { fn: () => void; ms: number }[] = [];
  const messages: string[] = [];
  const canvas = { width: 0, height: 0, setAttribute: () => {} } as unknown as HTMLCanvasElement;
  const stream = connectAndroid({
    url: "ws://x",
    canvas: () => canvas,
    createDecoder: decoderPalsu().create,
    createChunk: (init) => init,
    createSocket: () => {
      const socket = new SoketPalsu();
      sockets.push(socket);
      return socket;
    },
    scheduler: rafPalsu(),
    setTimer: (fn, ms) => timers.push({ fn, ms }),
    clearTimer: () => {},
    onPhase: (phase) => phases.push(phase),
    onMessage: (message) => messages.push(message),
  });
  return { stream, sockets, phases, timers, messages, canvas };
}

describe("connectAndroid", () => {
  test("kirim hanya setelah ready, ukuran mengikuti ready dan size", () => {
    const s = sambungan();
    s.stream.send({ t: "rotate" });
    s.sockets[0]!.text({ t: "ready", width: 100, height: 200 });
    s.stream.send({ t: "rotate" });
    expect(s.sockets[0]!.sent).toEqual(['{"t":"rotate"}']);
    expect([s.canvas.width, s.canvas.height]).toEqual([100, 200]);
    s.sockets[0]!.text({ t: "size", width: 200, height: 100 });
    expect([s.canvas.width, s.canvas.height]).toEqual([200, 100]);
    s.stream.close();
    expect(s.sockets[0]!.closed).toBe(true);
  });

  test("sambung ulang 1, 2, 4 detik lalu menyerah", () => {
    const s = sambungan();
    for (let i = 0; i < 4; i += 1) {
      s.sockets[i]!.onclose?.({});
      s.timers[i]?.fn();
    }
    expect(s.timers.map((t) => t.ms)).toEqual([1000, 2000, 4000]);
    expect(s.sockets).toHaveLength(4);
    expect(s.phases.at(-1)).toBe("putus");
  });

  test("video yang diterima mengulang hitungan jeda", () => {
    const s = sambungan();
    s.sockets[0]!.onclose?.({});
    s.timers[0]!.fn();
    s.sockets[1]!.onmessage?.({ data: packet(PACKET_KEY, [1]) });
    s.sockets[1]!.onclose?.({});
    expect(s.timers.map((t) => t.ms)).toEqual([1000, 1000]);
    s.stream.close();
  });

  test("end mengakhiri tanpa sambung ulang", () => {
    const s = sambungan();
    s.sockets[0]!.text({ t: "end", reason: "Perangkat dicabut." });
    s.sockets[0]!.onclose?.({});
    expect(s.phases.at(-1)).toBe("selesai");
    expect(s.messages).toEqual(["Perangkat dicabut."]);
    expect(s.timers).toHaveLength(0);
  });
});
