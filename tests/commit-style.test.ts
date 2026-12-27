import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, readFile, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { commitStylePath, FileCommitStyleStore } from "../src/server/commit/style-store";
import {
  COMMIT_STYLES,
  COMMIT_STYLE_DEFINITIONS,
  COMMIT_TYPES,
  commitExample,
  commitPlaceholder,
  commitStyleNote,
  DEFAULT_TEMPLATE,
  defaultCommitStyle,
  MAX_TITLE_CHARS,
  parseCommitStyle,
  renderTemplate,
  type CommitStyleSettings,
} from "../src/shared/commit-style";
import { removeTemp } from "./helpers/temp";

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "jejak-gaya-"));
});

afterEach(async () => {
  await removeTemp(dir);
});

function gaya(patch: Partial<CommitStyleSettings> = {}): CommitStyleSettings {
  return { ...defaultCommitStyle(), ...patch };
}

describe("validasi", () => {
  test("bawaan tanpa nama AI", () => {
    expect(defaultCommitStyle()).toEqual({
      style: "ikuti-repo",
      language: "ikuti-repo",
      attribution: "tanpa",
    });
  });

  test("menolak field asing, nilai asing, batas panjang, dan isian kosong", () => {
    const buruk: unknown[] = [
      null,
      { ...gaya(), lain: 1 },
      { ...gaya(), style: "bebas" },
      { ...gaya(), language: "jp" },
      { ...gaya(), attribution: "semua" },
      { ...gaya({ attribution: "kustom" }) },
      { ...gaya({ attribution: "kustom", customAttribution: "x".repeat(201) }) },
      { ...gaya({ style: "kustom" }) },
      { ...gaya({ style: "kustom", template: "   " }) },
      { ...gaya({ style: "kustom", template: "x".repeat(2001) }) },
      { ...gaya({ template: "a\u0000b" }) },
    ];
    for (const item of buruk) expect(() => parseCommitStyle(item)).toThrow();
    expect(parseCommitStyle(gaya({ style: "kustom", template: "{judul}\r\n\r\n{isi}" })).template).toBe(
      "{judul}\n\n{isi}",
    );
  });
});

describe("penyimpanan", () => {
  test("menyimpan 0600 dan terbaca ulang", async () => {
    const path = commitStylePath({ JEJAK_HOME: dir });
    expect(path).toBe(join(dir, "commit-style.json"));
    const simpanan = gaya({ style: "gitmoji", language: "en" });
    new FileCommitStyleStore(path).set(simpanan);
    expect(new FileCommitStyleStore(path).get()).toEqual(simpanan);
    expect(JSON.parse(await readFile(path, "utf8"))).toEqual(simpanan);
    if (process.platform !== "win32") expect((await stat(path)).mode & 0o777).toBe(0o600);
  });

  test("berkas rusak berarti bawaan", async () => {
    const path = join(dir, "commit-style.json");
    for (const isi of ["{rusak", '{"style":"aneh"}']) {
      await writeFile(path, isi);
      expect(new FileCommitStyleStore(path).get()).toEqual(defaultCommitStyle());
    }
  });
});

describe("definisi dan contoh", () => {
  const judul = (teks: string): string => teks.split("\n")[0] ?? "";
  const tipe = COMMIT_TYPES.map((item) => item.type).join("|");
  const conventional = new RegExp(`^(?:${tipe})(\\([^)]+\\))?!?: .+`);

  for (const language of ["id", "en"] as const) {
    test(`contoh ${language} lolos aturan gayanya`, () => {
      const contoh = Object.fromEntries(
        COMMIT_STYLES.map((style) => [style, commitExample(style, gaya({ language }))]),
      ) as Record<string, string>;
      for (const style of COMMIT_STYLES) {
        if (style === "ikuti-repo") continue;
        expect(judul(contoh[style]!).length).toBeLessThanOrEqual(MAX_TITLE_CHARS);
      }
      expect(judul(contoh.conventional!)).toMatch(conventional);
      expect(judul(contoh.gitmoji!)).toStartWith("✨ feat(");
      expect(contoh.ringkas!).not.toContain("\n");
      for (const bagian of language === "id" ? ["Mengapa:", "Perubahan:", "Uji:"] : ["Why:", "Changes:", "Tests:"]) {
        expect(contoh.rinci!).toContain(`\n\n${bagian}\n`);
      }
      expect(contoh.tiket!).toStartWith("[ERP-123] ");
      expect(judul(contoh.kustom!)).toMatch(conventional);
      expect(contoh["ikuti-repo"]).toContain(language === "id" ? "Riwayat repo:" : "Repo history:");
    });
  }

  test("tiap gaya punya label, penjelasan, dan aturan", () => {
    for (const style of COMMIT_STYLES) {
      const definisi = COMMIT_STYLE_DEFINITIONS[style];
      expect(definisi.label).not.toBe("");
      expect(definisi.description).not.toBe("");
      expect(definisi.rules).not.toBe("");
    }
    for (const item of COMMIT_TYPES) {
      expect(COMMIT_STYLE_DEFINITIONS.conventional.rules).toContain(item.type);
    }
    expect(COMMIT_STYLE_DEFINITIONS.conventional.rules).toContain("BREAKING CHANGE:");
  });

  test("contoh mengikuti atribusi dan templat", () => {
    expect(commitExample("ringkas", gaya())).not.toContain("Claude");
    expect(commitExample("ringkas", gaya({ attribution: "claude" }))).toContain(
      "Co-Authored-By: Claude",
    );
    expect(
      commitExample("ringkas", gaya({ attribution: "kustom", customAttribution: "Dibantu: Tim" })),
    ).toEndWith("\n\nDibantu: Tim");
    expect(renderTemplate("{tiket} {tipe}/{lingkup}: {judul} | {isi} {lain}", "en")).toBe(
      "ERP-123 feat/attachment: Require attachment when saving a draft | Drafts without one were always rejected at review. {lain}",
    );
    expect(commitExample("kustom", gaya({ template: "[{tiket}] {judul}" }))).toBe(
      "[ERP-123] Wajibkan lampiran saat simpan draft",
    );
  });

  test("placeholder memakai judul contoh gaya terpilih", () => {
    expect(commitPlaceholder(gaya({ style: "conventional" }))).toBe(
      "feat(lampiran): wajibkan lampiran saat simpan draft",
    );
    expect(commitPlaceholder(gaya({ language: "en" }))).toBe("Require attachment when saving a draft");
    expect(commitPlaceholder(gaya({ style: "kustom", template: DEFAULT_TEMPLATE }))).toBe(
      "feat(lampiran): Wajibkan lampiran saat simpan draft",
    );
  });

  test("catatan agent memuat aturan, bahasa, atribusi, dan prioritas", () => {
    const catatan = commitStyleNote(gaya({ style: "tiket", language: "id" }));
    expect(catatan).toStartWith("Saat membuat commit: ");
    expect(catatan).toContain("[ERP-123]");
    expect(catatan).toContain("Bahasa: Indonesia.");
    expect(catatan).toContain("jangan menambahkan Co-Authored-By");
    expect(catatan).toContain("kecuali soal atribusi");
    expect(commitStyleNote(gaya({ attribution: "claude" }))).not.toContain("Atribusi:");
    expect(
      commitStyleNote(gaya({ attribution: "kustom", customAttribution: "Dibantu: Tim" })),
    ).toContain("Dibantu: Tim");
    expect(commitStyleNote(gaya({ style: "kustom", template: "X {judul}" }))).toContain(
      "<templat>\nX {judul}\n</templat>",
    );
  });
});
