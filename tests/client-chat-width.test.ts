import { describe, expect, test } from "bun:test";
import {
  CHAT_WIDTH_CSS_VAR,
  CHAT_WIDTH_DEFAULT,
  CHAT_WIDTH_MAX,
  CHAT_WIDTH_MIN,
  CHAT_WIDTH_STORAGE_KEY,
  applyChatWidth,
  chatWidth,
  fittedChatWidth,
} from "../src/client/lib/chat-width";

describe("lebar kolom chat", () => {
  test("bawaan 740 dan nilai rusak kembali ke bawaan", () => {
    expect(chatWidth.load(undefined)).toBe(CHAT_WIDTH_DEFAULT);
    expect(chatWidth.load({ getItem: () => "abc" })).toBe(CHAT_WIDTH_DEFAULT);
    expect(chatWidth.load({ getItem: (k) => (k === CHAT_WIDTH_STORAGE_KEY ? "1000" : null) })).toBe(1000);
  });

  test("dibatasi min dan max", () => {
    expect(chatWidth.clamp(100)).toBe(CHAT_WIDTH_MIN);
    expect(chatWidth.clamp(99999)).toBe(CHAT_WIDTH_MAX);
  });

  test("tombol panah: arah lebar mengikuti sisi pegangan", () => {
    expect(chatWidth.forKey(740, "ArrowRight", "ArrowRight")).toBe(780);
    expect(chatWidth.forKey(740, "ArrowLeft", "ArrowLeft")).toBe(780);
    expect(chatWidth.forKey(740, "ArrowRight", "ArrowLeft")).toBe(700);
    expect(chatWidth.forKey(900, "Home", "ArrowLeft")).toBe(CHAT_WIDTH_DEFAULT);
  });

  test("lebar tampak tak melebihi ruang tersedia", () => {
    expect(fittedChatWidth(1600, 900)).toBe(900);
    expect(fittedChatWidth(800, 1200)).toBe(800);
    expect(fittedChatWidth(1600, undefined)).toBe(1600);
    expect(fittedChatWidth(1600, 300)).toBe(CHAT_WIDTH_MIN);
  });

  test("dipasang sebagai variabel CSS", () => {
    const set: Record<string, string> = {};
    applyChatWidth({ style: { setProperty: (n, v) => void (set[n] = v) } }, 1000);
    expect(set[CHAT_WIDTH_CSS_VAR]).toBe("1000px");
  });
});
