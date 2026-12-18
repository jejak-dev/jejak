import { describe, expect, test } from "bun:test";
import { fileMention, folderMention, mergeMention, lineRangeLabel, normalizeLineRange } from "../src/client/lib/file-mention";

describe("fileMention", () => {
  test("jalur relatif jadi @jalur", () => {
    expect(fileMention("docs/a.md")).toBe("@docs/a.md");
  });
  test("garis miring depan dibuang", () => {
    expect(fileMention("/docs/a.md")).toBe("@docs/a.md");
  });
  test("repo non-utama jadi awalan", () => {
    expect(fileMention("src/a.ts", "api")).toBe("@api/src/a.ts");
  });
  test("spasi dikutip", () => {
    expect(fileMention("catatan saya.md")).toBe('@"catatan saya.md"');
  });
});

describe("folderMention", () => {
  test("relatif diberi satu garis miring penutup", () => {
    expect(folderMention("sub/folder")).toBe("@sub/folder/");
    expect(folderMention("sub/folder/")).toBe("@sub/folder/");
    expect(folderMention("sub/folder//")).toBe("@sub/folder/");
  });
  test("jalur absolut mempertahankan garis miring depan", () => {
    expect(folderMention("/Users/boy/Proyek")).toBe("@/Users/boy/Proyek/");
  });
  test("spasi dikutip", () => {
    expect(folderMention("catatan saya")).toBe('@"catatan saya/"');
  });
  test("garis miring ganda di tengah dibiarkan", () => {
    expect(folderMention("a//b")).toBe("@a//b/");
  });
});

describe("mergeMention", () => {
  test("kolom kosong", () => {
    expect(mergeMention("", "@a.md")).toBe("@a.md ");
    expect(mergeMention("  \n", "@a.md")).toBe("@a.md ");
  });
  test("tidak menggandakan", () => {
    expect(mergeMention("lihat @a.md dulu", "@a.md")).toBe("lihat @a.md dulu");
    expect(mergeMention("@a.md ", "@a.md")).toBe("@a.md ");
    expect(mergeMention("@a.md\nlihat", "@a.md")).toBe("@a.md\nlihat");
  });
  test("awalan mirip bukan duplikat", () => {
    expect(mergeMention("@a.md.bak ", "@a.md")).toBe("@a.md.bak @a.md ");
  });
  test("mention beruntun dalam satu baris", () => {
    expect(mergeMention("@a.md ", "@b.md")).toBe("@a.md @b.md ");
  });
  test("teks biasa: mention di baris baru", () => {
    expect(mergeMention("ringkas ini", "@a.md")).toBe("ringkas ini\n@a.md ");
  });
});

describe("sematkan baris", () => {
  test("mention dengan rentang baris memakai akhiran #L", () => {
    expect(fileMention("src/a.ts", undefined, { start: 4, end: 19 })).toBe("@src/a.ts#L4-19");
    expect(fileMention("src/a.ts", undefined, { start: 7, end: 7 })).toBe("@src/a.ts#L7");
    expect(fileMention("a.ts", "api", { start: 1, end: 2 })).toBe("@api/a.ts#L1-2");
    expect(fileMention("dok saya.md", undefined, { start: 3, end: 5 })).toBe('@"dok saya.md#L3-5"');
    expect(fileMention("src/a.ts")).toBe("@src/a.ts");
  });

  test("rentang dinormalkan dan nilai rusak ditolak", () => {
    expect(normalizeLineRange(19, 4)).toEqual({ start: 4, end: 19 });
    expect(normalizeLineRange(3, 3)).toEqual({ start: 3, end: 3 });
    expect(normalizeLineRange(0, 3)).toBeUndefined();
    expect(normalizeLineRange(Number.NaN, 3)).toBeUndefined();
  });

  test("label rentang", () => {
    expect(lineRangeLabel({ start: 4, end: 19 })).toBe("baris 4–19");
    expect(lineRangeLabel({ start: 4, end: 4 })).toBe("baris 4");
  });
});
