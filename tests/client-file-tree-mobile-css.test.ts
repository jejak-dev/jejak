import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const css = readFileSync(join(import.meta.dir, "..", "src", "client", "styles.css"), "utf8").replace(
  /\/\*[\s\S]*?\*\//g,
  "",
);

/** Selektor semua aturan yang menyembunyikan pohon berkas. */
const penyembunyi = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
  .filter((m) => /display:\s*none/.test(m[2]!))
  .flatMap((m) => m[1]!.split(",").map((s) => s.trim()))
  .filter((s) => s.endsWith(".jk-file-tree"));

describe("pohon berkas di layar HP", () => {
  test("disembunyikan hanya saat berbagi tempat dengan penampil", () => {
    expect(penyembunyi).toContain(".jk-app[data-mobile] .jk-file-split .jk-file-tree");
  });

  test("tidak ada aturan yang ikut menyembunyikan mode pohon penuh", () => {
    expect(penyembunyi).not.toContain(".jk-app[data-mobile] .jk-file-tree");
    expect(penyembunyi).not.toContain(".jk-panel-tree-full .jk-file-tree");
  });
});
