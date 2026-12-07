import { describe, expect, test } from "bun:test";
import { parseBtw } from "../src/client/lib/btw";
import {
  QUOTE_MAX_CHARS,
  asideDraft,
  quoteMarkdown,
  toolbarPlacement,
  withQuote,
} from "../src/client/lib/selection";

describe("kutipan dari teks terblok", () => {
  test("tiap baris diberi tanda kutip; yang kosong tak membawa spasi", () => {
    expect(quoteMarkdown("  satu\r\n\r\n\r\ndua  ")).toBe("> satu\n>\n> dua");
    expect(quoteMarkdown("   \n ")).toBe("");
  });

  test("kutipan panjang dipotong", () => {
    expect(quoteMarkdown("a".repeat(QUOTE_MAX_CHARS + 5)).length).toBe(QUOTE_MAX_CHARS + 3);
  });

  test("teks yang sudah diketik tidak hilang", () => {
    expect(withQuote("", "> a")).toBe("> a\n\n");
    expect(withQuote("halo\n", "> a")).toBe("halo\n\n> a\n\n");
  });

  test("draf sampingan dikenali sebagai /btw setelah pertanyaan diketik", () => {
    const draft = asideDraft("", "> a");
    expect(parseBtw(`${draft}kenapa?`)).toBe("Tentang kutipan ini:\n> a\n\nkenapa?");
    expect(asideDraft("/btw kenapa?", "> a")).toBe("/btw Tentang kutipan ini:\n> a\n\nkenapa?");
  });
});

describe("letak bilah", () => {
  const bar = { width: 300, height: 40 };
  const viewport = { width: 1000, height: 700 };

  test("di atas blok bila muat; di bawah bila dekat tepi atas atau layar sentuh", () => {
    const rect = { top: 200, bottom: 220, left: 400, width: 100 };
    expect(toolbarPlacement(rect, bar, viewport, false)).toEqual({ top: 152, left: 300 });
    expect(toolbarPlacement(rect, bar, viewport, true).top).toBe(228);
    expect(toolbarPlacement({ ...rect, top: 20, bottom: 40 }, bar, viewport, false).top).toBe(48);
  });

  test("tak keluar dari tepi jendela", () => {
    const rect = { top: 200, bottom: 220, left: 980, width: 10 };
    expect(toolbarPlacement(rect, bar, viewport, false).left).toBe(692);
    expect(toolbarPlacement({ ...rect, left: 0 }, bar, viewport, false).left).toBe(8);
  });
});
