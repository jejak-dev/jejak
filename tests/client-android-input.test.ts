import { describe, expect, test } from "bun:test";
import {
  PointerSender,
  contentBox,
  keyAction,
  parseAndroidStatus,
  pasteMessage,
  typedMessages,
  inputMessages,
  INPUT_GUARD,
  toDevicePoint,
  wheelDelta,
  type AndroidClientMessage,
} from "../src/client/lib/android-input";

describe("koordinat", () => {
  test("letterbox object-fit contain diperhitungkan", () => {
    const content = contentBox({ left: 10, top: 20, width: 300, height: 200 }, 100, 200);
    expect(content).toEqual({ left: 110, top: 20, width: 100, height: 200 });
    expect(toDevicePoint(160, 120, content)).toEqual({ x: 0.5, y: 0.5, inside: true });
    expect(toDevicePoint(10, 500, content)).toEqual({ x: 0, y: 1, inside: false });
  });

  test("tanda gulir mengikuti Android", () => {
    expect(wheelDelta(0, 100)).toEqual({ dx: 0, dy: -0.0625 });
    expect(wheelDelta(100, 0).dx).toBe(0.0625);
  });
});

describe("tombol", () => {
  test("keydown hanya untuk tombol khusus; Esc melepas fokus", () => {
    expect(keyAction({ key: "a" })).toBeUndefined();
    expect(keyAction({ key: "Enter" })).toEqual({ t: "key", k: "enter" });
    expect(keyAction({ key: "Home" })).toEqual({ t: "key", k: "home-key" });
    expect(keyAction({ key: "Escape" })).toBe("lepas");
    expect(keyAction({ key: "F5" })).toBeUndefined();
  });

  test("pintasan dan IME tidak dikirim", () => {
    expect(keyAction({ key: "k", metaKey: true })).toBeUndefined();
    expect(keyAction({ key: "Backspace", ctrlKey: true })).toBeUndefined();
    expect(keyAction({ key: "ArrowUp", altKey: true })).toBeUndefined();
    expect(keyAction({ key: "Enter", isComposing: true })).toBeUndefined();
    expect(keyAction({ key: "Backspace", keyCode: 229 })).toBeUndefined();
  });
});

describe("teks dari textarea", () => {
  test("ASCII jadi text, non-ASCII atau baris baru jadi paste", () => {
    expect(typedMessages(`${INPUT_GUARD}halo`, "insertText")).toEqual([{ t: "text", text: "halo" }]);
    expect(typedMessages(`${INPUT_GUARD}é`)).toEqual([{ t: "paste", text: "é" }]);
    expect(typedMessages(`${INPUT_GUARD}a\nb`)).toEqual([{ t: "paste", text: "a\nb" }]);
    expect(typedMessages(`${INPUT_GUARD}\n`, "insertLineBreak")).toEqual([{ t: "key", k: "enter" }]);
    expect(typedMessages(INPUT_GUARD)).toEqual([]);
  });

  test("penjaga terhapus berarti backspace", () => {
    expect(typedMessages("", "deleteContentBackward")).toEqual([{ t: "key", k: "backspace" }]);
  });

  test("panjang dipecah tanpa membelah surogat", () => {
    const plain = inputMessages("a".repeat(700)) as { text: string }[];
    expect(plain.map((m) => m.text.length)).toEqual([300, 300, 100]);
    const emoji = inputMessages(`a${"😀".repeat(6000)}`) as { text: string }[];
    expect(emoji.map((m) => m.text.length)).toEqual([9999, 2002]);
    expect(emoji.map((m) => m.text).join("")).toBe(`a${"😀".repeat(6000)}`);
    expect((pasteMessage("a".repeat(20_000)) as { text: string }).text).toHaveLength(10_000);
    expect(pasteMessage("")).toBeUndefined();
  });
});

function pengirim() {
  const sent: AndroidClientMessage[] = [];
  const jobs: (() => void)[] = [];
  const sender = new PointerSender((m) => sent.push(m), {
    raf: (fn) => jobs.push(fn),
    cancelRaf: () => jobs.splice(0),
  });
  const frame = () => jobs.splice(0).forEach((job) => job());
  const ringkas = () =>
    sent.map((m) => (m.t === "touch" ? `${m.a}${m.id}@${m.x},${m.y}` : m.t));
  return { sender, sent, frame, ringkas };
}

describe("PointerSender", () => {
  test("down dan up seketika, move satu per jari per bingkai", () => {
    const p = pengirim();
    p.sender.down(901, { x: 0, y: 0 });
    p.sender.down(-7, { x: 1, y: 1 });
    p.sender.move(901, { x: 0.1, y: 0.1 });
    p.sender.move(901, { x: 0.2, y: 0.2 });
    p.sender.move(-7, { x: 0.9, y: 0.9 });
    expect(p.sent).toHaveLength(2);
    p.frame();
    expect(p.ringkas()).toEqual(["down0@0,0", "down1@1,1", "move0@0.2,0.2", "move1@0.9,0.9"]);
  });

  test("move tertunda dikirim sebelum up; batal tidak", () => {
    const p = pengirim();
    p.sender.down(1, { x: 0, y: 0 });
    p.sender.move(1, { x: 0.5, y: 0.5 });
    p.sender.up(1, { x: 0.6, y: 0.6 });
    p.sender.down(2, { x: 0, y: 0 });
    p.sender.move(2, { x: 0.5, y: 0.5 });
    p.sender.cancelAll();
    p.frame();
    expect(p.ringkas()).toEqual([
      "down0@0,0",
      "move0@0.5,0.5",
      "up0@0.6,0.6",
      "down0@0,0",
      "cancel0@0.5,0.5",
    ]);
  });

  test("gulir dijumlahkan per bingkai dan diklem", () => {
    const p = pengirim();
    p.sender.scroll({ x: 0.5, y: 0.5 }, 0, -0.75);
    p.sender.scroll({ x: 0.5, y: 0.5 }, 0.25, -0.75);
    p.frame();
    expect(p.sent).toEqual([{ t: "scroll", x: 0.5, y: 0.5, dx: 0.25, dy: -1 }]);
  });
});

describe("status perangkat", () => {
  test("bentuk asing ditolak, entri rusak dibuang", () => {
    expect(parseAndroidStatus({})).toBeUndefined();
    const status = parseAndroidStatus({
      tools: { adb: true, scrcpy: "5.1", emulator: true },
      devices: [{ serial: 1 }, { serial: "s", name: "n", kind: "fisik", state: "siap" }],
      avds: [{ name: "P", serial: "s" }, {}],
    });
    expect(status?.devices).toEqual([
      { serial: "s", name: "n", kind: "fisik", state: "siap", owned: false },
    ]);
    expect(status?.avds).toEqual([{ name: "P", serial: "s" }]);
  });
});
