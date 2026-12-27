import { describe, expect, test } from "bun:test";
import {
  encodeKey,
  encodePaste,
  encodeResetVideo,
  encodeRotate,
  encodeScroll,
  encodeText,
  encodeTouch,
  parseClientMessage,
  VideoParser,
} from "../src/server/android/scrcpy-protocol";
import { bytes, mediaPacket, preamble, sessionPacket } from "./helpers/android-fake";

const STREAM = bytes(
  preamble("Uji"),
  sessionPacket(472, 1024),
  mediaPacket("config", 0, [1, 2, 3]),
  mediaPacket("key", 2 ** 33 + 7, [4, 5]),
  mediaPacket("delta", 2 ** 33 + 16_007, [6]),
  sessionPacket(1024, 472),
  mediaPacket("delta", 2 ** 33 + 32_007, []),
);

function parse(chunks: Uint8Array[]) {
  const events: unknown[] = [];
  const parser = new VideoParser({
    onMeta: (name, codec) => events.push(["meta", name, codec]),
    onSession: (width, height) => events.push(["sesi", width, height]),
    onFrame: (type, pts, frame) => events.push(["bingkai", type, pts, Array.from(frame)]),
  });
  for (const chunk of chunks) parser.push(chunk);
  return events;
}

const hex = (value: Uint8Array) => Buffer.from(value).toString("hex");

describe("pengurai aliran scrcpy", () => {
  const whole = parse([STREAM]);

  test("membaca meta, sesi, rotasi, config, keyframe, dan delta", () => {
    expect(whole).toEqual([
      ["meta", "Uji", "h264"],
      ["sesi", 472, 1024],
      ["bingkai", 1, 0, [1, 0, 0, 0, 0, 0, 0, 0, 0, 1, 2, 3]],
      ["bingkai", 2, 2 ** 33 + 7, [2, 0, 0, 0, 2, 0, 0, 0, 7, 4, 5]],
      ["bingkai", 0, 2 ** 33 + 16_007, [0, 0, 0, 0, 2, 0, 0, 0x3e, 0x87, 6]],
      ["sesi", 1024, 472],
      ["bingkai", 0, 2 ** 33 + 32_007, [0, 0, 0, 0, 2, 0, 0, 0x7d, 0x07]],
    ]);
  });

  test("hasilnya sama di mana pun paket terpotong", () => {
    for (let cut = 1; cut < STREAM.length; cut++) {
      expect(parse([STREAM.slice(0, cut), STREAM.slice(cut)])).toEqual(whole);
    }
    expect(parse(Array.from(STREAM, (byte) => new Uint8Array([byte])))).toEqual(whole);
  });

  test("codec lain dan paket raksasa ditolak", () => {
    expect(() => parse([preamble("x", "h265")])).toThrow(/Codec/);
    expect(() => parse([bytes(preamble(), [0, 0, 0, 0, 0, 0, 0, 0, 0xff, 0xff, 0xff, 0xff])])).toThrow(/besar/);
  });
});

describe("penyandi kendali", () => {
  const size = { width: 1000, height: 2000 };

  test("sentuh: 32 byte, koordinat piksel, tekanan 0 saat lepas", () => {
    expect(hex(encodeTouch("down", 3, 0.5, 0.25, size))).toBe(
      "0200" + "0000000000000003" + "000001f4" + "000001f4" + "03e8" + "07d0" + "ffff" + "0000000000000000",
    );
    expect(hex(encodeTouch("up", 3, 1, 1, size))).toBe(
      "0201" + "0000000000000003" + "000003e7" + "000007cf" + "03e8" + "07d0" + "0000" + "0000000000000000",
    );
  });

  test("gulir, tombol, teks, tempel, putar, dan keyframe", () => {
    expect(hex(encodeScroll(0, 0, 1, -1, size))).toBe(
      "03" + "00000000" + "00000000" + "03e8" + "07d0" + "7fff" + "8001" + "00000000",
    );
    expect(hex(encodeKey("back"))).toBe(
      "0000000000040000000000000000" + "0001000000040000000000000000",
    );
    expect(hex(encodeText("é"))).toBe("01" + "00000002" + "c3a9");
    expect(hex(encodePaste("ab"))).toBe("09" + "0000000000000000" + "01" + "00000002" + "6162");
    expect(hex(encodeRotate())).toBe("0b");
    expect(hex(encodeResetVideo())).toBe("11");
  });
});

describe("pesan dari klien", () => {
  const parseOne = (value: unknown) => parseClientMessage(JSON.stringify(value));

  test("pesan sah diterima, koordinat dijepit", () => {
    expect(parseOne({ t: "touch", a: "down", id: 1, x: -0.2, y: 1.4 })).toEqual({
      t: "touch", a: "down", id: 1, x: 0, y: 1,
    });
    expect(parseOne({ t: "key", k: "volume-up" })).toEqual({ t: "key", k: "volume-up" });
    expect(parseOne({ t: "paste", text: "a".repeat(10_000) })).toBeDefined();
    expect(parseOne({ t: "rotate" })).toEqual({ t: "rotate" });
  });

  test("pesan tak sah diabaikan", () => {
    for (const bad of [
      null, 3, [], { t: "lain" },
      { t: "touch", a: "constructor", id: 1, x: 0, y: 0 },
      { t: "touch", a: "down", id: -1, x: 0, y: 0 },
      { t: "touch", a: "down", id: 1.5, x: 0, y: 0 },
      { t: "touch", a: "down", id: 1, x: "0", y: 0 },
      { t: "scroll", x: 0, y: 0, dx: null, dy: 0 },
      { t: "key", k: "toString" },
      { t: "text", text: "a".repeat(301) },
      { t: "paste", text: "a".repeat(10_001) },
      { t: "text", text: "" },
    ]) {
      expect(parseOne(bad)).toBeUndefined();
    }
    expect(parseClientMessage("bukan json")).toBeUndefined();
  });
});
