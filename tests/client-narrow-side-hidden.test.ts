import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";

const css = readFileSync(new URL("../src/client/styles.css", import.meta.url), "utf8");

/** Isi blok `@media (max-width: 760px)` yang memuat laci sidebar. */
function blokSempit(): string {
  const mulai = css.indexOf("@media (max-width: 760px) {\n  .jk-app");
  expect(mulai).toBeGreaterThan(-1);
  return css.slice(mulai, mulai + 400);
}

describe("sidebar tersembunyi di layar sempit", () => {
  test("satu kolom juga berlaku untuk .jk-app-side-hidden", () => {
    // Tanpa ini aturan dua kolom "0 1fr" menang spesifisitas dan kolom utama
    // (beserta panel kanan) jadi selebar 0 sehingga tak bisa diklik.
    expect(blokSempit()).toContain(".jk-app.jk-app-side-hidden");
    expect(blokSempit()).toContain("grid-template-columns: minmax(0, 1fr)");
  });
});
