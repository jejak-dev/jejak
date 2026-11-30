import { describe, expect, test } from "bun:test";
import { clampMenuPosition, folderContextPath } from "../src/client/lib/context-menu";

describe("clampMenuPosition", () => {
  test("membiarkan posisi yang sudah di dalam viewport", () => {
    expect(clampMenuPosition(100, 80, 200, 150, 1000, 700)).toEqual({ x: 100, y: 80 });
  });

  test("menjepit ke tepi kanan dan bawah dengan margin 8px", () => {
    expect(clampMenuPosition(950, 680, 200, 150, 1000, 700)).toEqual({ x: 792, y: 542 });
  });

  test("menjepit posisi negatif ke margin 8px", () => {
    expect(clampMenuPosition(-20, -5, 200, 150, 1000, 700)).toEqual({ x: 8, y: 8 });
  });

  test("menu lebih besar dari viewport tetap menempel di margin", () => {
    expect(clampMenuPosition(50, 50, 2000, 1500, 1000, 700)).toEqual({ x: 8, y: 8 });
  });
});

describe("folderContextPath", () => {
  test("menambah satu garis miring penutup", () => {
    expect(folderContextPath("src/client")).toBe("src/client/");
  });

  test("tidak menggandakan garis miring", () => {
    expect(folderContextPath("src/client/")).toBe("src/client/");
  });

  test("akar folder menjadi satu garis miring", () => {
    expect(folderContextPath("")).toBe("/");
  });
});
