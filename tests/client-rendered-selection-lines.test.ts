import { describe, expect, test } from "bun:test";
import { renderedSelectionLines, squashText } from "../src/client/lib/rendered-selection-lines";

const SOURCE = [
  "# Judul",
  "",
  "## Provenance & licensing (do not weaken)",
  "",
  "- Every run emits a `.provenance.json` sidecar recording the",
  "  licence of every model it used.",
  "- `validate_run_policy` gates generation on declared intent —",
  "  keep it ahead of model work.",
  "- **BRIA RMBG-2.0 stays unloaded.** Lihat [skrip](scripts/patch.py).",
  "",
  "## Lain",
  "",
  "keep it ahead of model work.",
].join("\n");

describe("seleksi pratinjau Markdown ke baris sumber", () => {
  test("judul sampai butir terakhir, markup diabaikan", () => {
    const before = "Judul\n";
    const selected =
      "Provenance & licensing (do not weaken)\nEvery run emits a .provenance.json sidecar recording the licence of every model it used.\n" +
      "validate_run_policy gates generation on declared intent — keep it ahead of model work.\nBRIA RMBG-2.0 stays unloaded. Lihat skrip.";
    expect(renderedSelectionLines(SOURCE, before, selected)).toEqual({ start: 3, end: 9 });
  });

  test("seleksi di tengah paragraf yang terbungkus beberapa baris", () => {
    expect(renderedSelectionLines(SOURCE, "Judul Provenance Every run emits a", "sidecar recording the licence")).toEqual({
      start: 5,
      end: 6,
    });
  });

  test("teks berulang memakai kemunculan yang sesuai urutan render", () => {
    const head = "Judul Provenance & licensing (do not weaken) Every run emits a .provenance.json sidecar recording the licence of every model it used. validate_run_policy gates generation on declared intent —";
    expect(renderedSelectionLines(SOURCE, head, "keep it ahead of model work.")).toEqual({ start: 8, end: 8 });
    const later = `${head} keep it ahead of model work. BRIA RMBG-2.0 stays unloaded. Lihat skrip. Lain`;
    expect(renderedSelectionLines(SOURCE, later, "keep it ahead of model work.")).toEqual({ start: 13, end: 13 });
  });

  test("seleksi tanpa huruf/angka atau tak ditemukan", () => {
    expect(renderedSelectionLines(SOURCE, "", " — ")).toBeUndefined();
    expect(renderedSelectionLines(SOURCE, "", "teks yang tidak ada")).toBeUndefined();
  });

  test("ringkas teks: huruf kecil, hanya huruf dan angka", () => {
    expect(squashText("Halo, **Dunia** 2!")).toBe("halodunia2");
  });
});
