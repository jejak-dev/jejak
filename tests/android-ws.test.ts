import { describe, expect, test } from "bun:test";
import { androidWebsocket, AndroidConnection, type AndroidSocketData } from "../src/server/android/android-ws";
import { encodeResetVideo, encodeTouch } from "../src/server/android/scrcpy-protocol";
import { SqliteAuditStore } from "../src/server/audit/audit-store";
import { browserInputWebsocket } from "../src/server/browser/browser-input-ws";
import { muxWebsocket } from "../src/server/websocket-mux";
import type { terminalWebsocket } from "../src/server/terminal/terminal-ws";
import { fakeManager, FakeSystem, mediaPacket } from "./helpers/android-fake";

async function until(check: () => boolean): Promise<void> {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > 2000) throw new Error("waktu habis menunggu");
    await Bun.sleep(1);
  }
}

class Peer {
  sent: Array<string | Uint8Array> = [];
  buffered = 0;
  closed = false;
  send(data: string | Uint8Array): void {
    this.sent.push(data);
  }
  getBufferedAmount(): number {
    return this.buffered;
  }
  close(): void {
    this.closed = true;
  }
  get json(): Array<Record<string, unknown>> {
    return this.sent.filter((item): item is string => typeof item === "string").map((item) => JSON.parse(item));
  }
  /** Byte jenis tiap frame biner. */
  get kinds(): number[] {
    return this.sent.filter((item): item is Uint8Array => typeof item !== "string").map((item) => item[0]!);
  }
}

async function connect(data: Partial<AndroidSocketData> = {}, system = new FakeSystem()) {
  const peer = new Peer();
  const manager = fakeManager(system);
  const audit = new SqliteAuditStore(":memory:");
  const connection = new AndroidConnection(
    peer,
    manager,
    { kind: "android", serial: "emulator-5580", quality: "otomatis", ...data },
    audit,
  );
  await connection.open();
  const video = system.hello();
  const send = (value: unknown) => connection.message(JSON.stringify(value));
  const control = () => system.controls.at(-1)!;
  return { system, peer, manager, audit, connection, video, send, control };
}

describe("sambungan Android", () => {
  test("ready, meneruskan frame, dan mencatat audit tanpa isi", async () => {
    const { system, peer, connection, video, send, audit } = await connect();
    expect(peer.json).toEqual([
      { t: "ready", name: "Pixel Uji", kind: "emulator", width: 1000, height: 2000, quality: "seimbang" },
    ]);
    video.emit("data", mediaPacket("config", 0, [9]));
    video.emit("data", mediaPacket("key", 1, [8]));
    expect(peer.kinds).toEqual([1, 2]);
    send({ t: "paste", text: "rahasia" });
    connection.dispose();
    const summaries = audit.list({ kind: "pengaturan", limit: 10 }).map((entry) => entry.summary);
    expect(summaries).toEqual(["Android terputus: emulator-5580", "Android tersambung: emulator-5580"]);
    expect(JSON.stringify(audit.list({ limit: 10 }))).not.toContain("rahasia");
    const server = system.spawned.at(-1)!.command.join(" ");
    expect(server).toContain("max_size=1024 max_fps=60 video_bit_rate=4000000");
    expect(server).toMatch(/scid=[0-7][0-9a-f]{7} /);
    expect(system.commands.some((command) => command.includes("--remove"))).toBe(true);
    audit.close();
  });

  test("mengulang sambungan yang putus sebelum server siap", async () => {
    const system = new FakeSystem();
    system.refuse = 3;
    const { peer } = await connect({}, system);
    expect(peer.json[0]?.t).toBe("ready");
    expect(system.videos).toHaveLength(1);
    expect(system.controls).toHaveLength(1);
  });

  test("sentuhan diteruskan; yang tak sah diabaikan; jari dilepas saat ditutup", async () => {
    const { send, control, connection, video } = await connect();
    const size = { width: 1000, height: 2000 };
    send({ t: "touch", a: "move", id: 1, x: 0.5, y: 0.5 });
    connection.message("{rusak");
    connection.message(new Uint8Array([1]));
    expect(control().written).toHaveLength(0);
    send({ t: "touch", a: "down", id: 1, x: 0.5, y: 0.5 });
    send({ t: "touch", a: "down", id: 2, x: 0.1, y: 0.1 });
    send({ t: "touch", a: "cancel", id: 2, x: 0.1, y: 0.1 });
    send({ t: "touch", a: "move", id: 1, x: 0.5, y: 0.75 });
    control().written.splice(0, control().written.length - 1);
    connection.dispose();
    expect(control().written.at(-1)).toEqual(encodeTouch("up", 1, 0.5, 0.75, size));
    expect(control().ended).toBe(true);
    await until(() => video.destroyed);
  });

  test("Putar mengunci arah layar dan pengaturan semula dikembalikan saat ditutup", async () => {
    const { system, connection, send } = await connect();
    system.rotation = "free";
    const kunci = () =>
      system.commands.filter((c) => c.includes("user-rotation")).map((c) => c.slice(c.indexOf("user-rotation") + 1).join(" "));
    send({ t: "rotate" });
    await until(() => kunci().includes("lock 1"));
    send({ t: "rotate" });
    await until(() => kunci().includes("lock 0"));
    connection.dispose();
    await until(() => kunci().at(-1) === "free");
    expect(kunci()).toEqual(["", "lock 1", "lock 0", "free"]);
  });

  test("perangkat tanpa perintah rotasi memakai putaran scrcpy", async () => {
    const { control, send } = await connect();
    send({ t: "rotate" });
    await until(() => control().written.some((pesan) => pesan[0] === 11));
  });

  test("klien lambat: buang sampai keyframe, minta keyframe sekali", async () => {
    const { peer, video, control } = await connect();
    const push = (kind: "key" | "delta" | "config") => video.emit("data", mediaPacket(kind, 1, [0]));
    peer.buffered = 2 * 1024 * 1024;
    push("delta");
    push("delta");
    expect(peer.kinds).toEqual([]);
    expect(control().written).toEqual([encodeResetVideo()]);
    peer.buffered = 0;
    push("delta");
    push("config");
    push("key");
    push("delta");
    expect(peer.kinds).toEqual([1, 2, 0]);
    expect(control().written).toEqual([encodeResetVideo()]);
  });

  test("keyframe yang ikut terbuang diminta lagi saat soket lega", async () => {
    const { peer, video, control, connection } = await connect();
    peer.buffered = 2 * 1024 * 1024;
    video.emit("data", mediaPacket("delta", 1, [0]));
    video.emit("data", mediaPacket("key", 2, [0]));
    peer.buffered = 0;
    connection.drain();
    connection.drain();
    expect(control().written).toEqual([encodeResetVideo(), encodeResetVideo()]);
  });

  test("otomatis turun satu tingkat tanpa menutup soket", async () => {
    const { system, peer, video } = await connect();
    for (let i = 0; i <= 120; i++) video.emit("data", mediaPacket("delta", i * 60_000, [0]));
    await until(() => system.videos.length === 2 && system.controls.length === 2);
    await Bun.sleep(5);
    system.hello(800, 1600);
    expect(peer.json.slice(1)).toEqual([
      { t: "quality", quality: "lancar", reason: expect.any(String) },
      { t: "size", width: 800, height: 1600 },
    ]);
    expect(peer.closed).toBe(false);
    expect(system.spawned.at(-1)!.command.join(" ")).toContain("max_size=800");
    // Aliran lama diabaikan, dan tak ada tingkat di bawah lancar.
    const before = peer.sent.length;
    video.emit("data", mediaPacket("delta", 1, [0]));
    expect(peer.sent).toHaveLength(before);
  });

  test("kualitas pilihan pengguna tak pernah diturunkan", async () => {
    const { system, video } = await connect({ quality: "tajam" });
    for (let i = 0; i <= 200; i++) video.emit("data", mediaPacket("delta", i * 60_000, [0]));
    await Bun.sleep(5);
    expect(system.videos).toHaveLength(1);
  });

  test("aliran putus mengirim end; manajer ditutup juga", async () => {
    const first = await connect();
    first.video.emit("close");
    expect(first.peer.json.at(-1)?.t).toBe("end");
    expect(first.peer.closed).toBe(true);
    const second = await connect();
    await second.manager.close();
    expect(second.peer.json.at(-1)).toEqual({ t: "end", reason: "Fitur Android dimatikan." });
    expect(second.video.destroyed).toBe(true);
    expect(second.system.commands.some((command) => command.includes("rm"))).toBe(true);
  });

  test("perangkat tak ada dan sesi kelima ditolak", async () => {
    const lost = new Peer();
    await new AndroidConnection(lost, fakeManager(), { kind: "android", serial: "x", quality: "lancar" }).open();
    expect(lost.json[0]).toMatchObject({ t: "error", code: "tidak-ditemukan" });
    const manager = fakeManager();
    for (let i = 0; i < 4; i++) manager.acquireSlot(() => {});
    const fifth = new Peer();
    await new AndroidConnection(fifth, manager, { kind: "android", serial: "emulator-5580", quality: "lancar" }).open();
    expect(fifth.json[0]).toMatchObject({ t: "error", code: "batas" });
    expect(fifth.closed).toBe(true);
  });
});

describe("pembagi websocket", () => {
  test("data Android ke Android, data terminal tetap ke terminal", () => {
    const calls: string[] = [];
    const terminal = {
      idleTimeout: 960,
      sendPings: true,
      open: () => calls.push("open"),
      message: () => calls.push("message"),
      close: () => calls.push("close"),
      drain: () => calls.push("drain"),
    } as unknown as ReturnType<typeof terminalWebsocket>;
    const mux = muxWebsocket(
      terminal,
      androidWebsocket(() => undefined),
      browserInputWebsocket(() => undefined),
    );
    expect(mux).toMatchObject({ idleTimeout: 960, sendPings: true, perMessageDeflate: false });
    const terminalSocket = { data: { id: "t1" } } as never;
    mux.open(terminalSocket);
    mux.message(terminalSocket, "x");
    mux.drain(terminalSocket);
    mux.close(terminalSocket);
    expect(calls).toEqual(["open", "message", "drain", "close"]);
    const sent: string[] = [];
    const android = {
      data: { kind: "android", serial: "s", quality: "lancar" },
      send: (value: string) => sent.push(value),
      close: () => sent.push("tutup"),
    } as never;
    mux.open(android);
    mux.message(android, "x");
    mux.close(android);
    expect(calls).toHaveLength(4);
    expect(sent).toHaveLength(2);
  });
});
