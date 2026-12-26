import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  DEFAULT_PALETTE,
  PALETTES,
  PALETTE_STORAGE_KEY,
  loadPalette,
  parsePalette,
  savePalette,
} from "../src/client/lib/palettes";
import {
  EXTRA_PALETTE_IDS,
  contrastRatio,
  derivePalette,
  paletteCss,
} from "../src/client/lib/palette-css";
import { applyPalette, syncThemeColor } from "../src/client/lib/appearance";

const css = readFileSync(join(import.meta.dir, "..", "src", "client", "styles.css"), "utf8");

function rootTokens(): string[] {
  const mulai = css.indexOf(":root {");
  const buka = css.indexOf("{", mulai);
  const tutup = css.indexOf("}", buka);
  const isi = css.slice(buka + 1, tutup);
  const nonWarna = new Set(["--serif", "--sans", "--mono", "--fs-ui", "--fs-body", "--fs-small", "--fs-micro"]);
  return [...isi.matchAll(/^\s*(--[a-z0-9-]+)\s*:/gm)]
    .map((match) => match[1]!)
    .filter((nama) => !nonWarna.has(nama));
}

function fakeRoot() {
  const attrs = new Map<string, string>();
  return {
    attrs,
    setAttribute: (name: string, value: string) => void attrs.set(name, value),
    removeAttribute: (name: string) => void attrs.delete(name),
    getAttribute: (name: string) => attrs.get(name) ?? null,
  };
}

function fakeDoc() {
  const children: {
    id: string;
    textContent: string;
    parentNode: { removeChild(node: unknown): void } | null;
  }[] = [];
  const head = {
    children,
    appendChild: (node: (typeof children)[number]) => {
      node.parentNode = head;
      children.push(node);
      return node;
    },
    removeChild: (node: unknown) => {
      const index = children.indexOf(node as (typeof children)[number]);
      if (index >= 0) children.splice(index, 1);
    },
  };
  const doc = {
    head,
    getElementById: (id: string) => children.find((child) => child.id === id) ?? null,
    createElement: (tag: string) => ({ tag, id: "", textContent: "", parentNode: null as null | typeof head }),
    querySelectorAll: () => [],
  };
  return { doc, children };
}

describe("data palet", () => {
  test("dua belas keluarga selain jejak, masing-masing terang dan gelap", () => {
    expect(PALETTES.map((item) => item.id)).toEqual([
      "jejak",
      "catppuccin",
      "tokyonight",
      "nord",
      "gruvbox",
      "dracula",
      "solarized",
      "rose-pine",
      "github",
      "everforest",
      "kanagawa",
      "ayu",
      "onedarkpro",
    ]);
    expect(EXTRA_PALETTE_IDS).toHaveLength(12);
    for (const family of PALETTES) {
      expect(family.light.canvas).toMatch(/^#[0-9a-fA-F]{6}$/);
      expect(family.dark.canvas).toMatch(/^#[0-9a-fA-F]{6}$/);
    }
  });

  test("parse/load/save palet; nilai tak dikenal dan storage rusak aman", () => {
    expect(parsePalette("nord")).toBe("nord");
    expect(parsePalette("ungu")).toBe("jejak");
    expect(parsePalette(null)).toBe("jejak");
    expect(parsePalette(undefined)).toBe("jejak");
    expect(DEFAULT_PALETTE).toBe("jejak");

    const store = new Map<string, string>();
    const ok = {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, value),
    };
    savePalette(ok, "gruvbox");
    expect(store.get(PALETTE_STORAGE_KEY)).toBe("gruvbox");
    expect(loadPalette(ok)).toBe("gruvbox");

    const broken = {
      getItem: () => {
        throw new Error("diblokir");
      },
      setItem: () => {
        throw new Error("diblokir");
      },
    };
    expect(loadPalette(broken)).toBe("jejak");
    expect(() => savePalette(broken, "nord")).not.toThrow();
    expect(loadPalette(undefined)).toBe("jejak");
  });
});

describe("penurunan token palet", () => {
  test("token lengkap: semua token warna :root styles.css ada di hasil turunan", () => {
    const tokens = derivePalette("catppuccin", "light");
    for (const nama of rootTokens()) {
      expect(nama in tokens).toBe(true);
    }
    expect(tokens["color-scheme"]).toBe("light");
    expect(derivePalette("catppuccin", "dark")["color-scheme"]).toBe("dark");
  });

  for (const id of EXTRA_PALETTE_IDS.filter((item) => item !== "jejak")) {
    for (const variant of ["light", "dark"] as const) {
      test(`${id} ${variant}: kontras teks, hierarki, dan penampil kode lolos`, () => {
        const tokens = derivePalette(id, variant);
        const latar = ["--bg", "--side", "--surface"].map((nama) => tokens[nama]!);
        for (const nama of ["--t1", "--t2", "--t3", "--warn", "--ok", "--bad", "--link"]) {
          for (const bg of latar) {
            expect(contrastRatio(tokens[nama]!, bg)).toBeGreaterThanOrEqual(4.5);
          }
        }
        const bg = tokens["--bg"]!;
        const c1 = contrastRatio(tokens["--t1"]!, bg);
        const c2 = contrastRatio(tokens["--t2"]!, bg);
        const c3 = contrastRatio(tokens["--t3"]!, bg);
        expect(c1).toBeGreaterThan(c2);
        expect(c2).toBeGreaterThan(c3);

        const vsBg = tokens["--vs-bg"]!;
        expect(contrastRatio(tokens["--vs-fg"]!, vsBg)).toBeGreaterThanOrEqual(4.5);
        const longgar = new Set(["--vs-bg", "--vs-line-hit", "--vs-selection", "--vs-comment", "--vs-gutter"]);
        for (const nama of Object.keys(tokens).filter((key) => key.startsWith("--vs-"))) {
          if (longgar.has(nama)) continue;
          expect(contrastRatio(tokens[nama]!, vsBg)).toBeGreaterThanOrEqual(4.5);
        }
        expect(contrastRatio(tokens["--vs-comment"]!, vsBg)).toBeGreaterThanOrEqual(3);
        expect(contrastRatio(tokens["--vs-gutter"]!, vsBg)).toBeGreaterThanOrEqual(3);
      });
    }
  }
});

describe("CSS palet dan penerapan", () => {
  test("CSS memuat tiga selector dan jejak tidak menghasilkan CSS", () => {
    expect(paletteCss("jejak")).toBeUndefined();
    const hasil = paletteCss("nord")!;
    expect(hasil).toContain(':root[data-palette="nord"] {');
    expect(hasil).toContain("@media (prefers-color-scheme: dark) {");
    expect(hasil).toContain(':root[data-palette="nord"]:not([data-theme="light"]) {');
    expect(hasil).toContain(':root[data-palette="nord"][data-theme="dark"] {');
    expect(hasil).toContain("color-scheme: light;");
    expect(hasil).toContain("color-scheme: dark;");
  });

  test("applyPalette memasang atribut + satu style; jejak membersihkan keduanya", () => {
    const root = fakeRoot();
    const { doc, children } = fakeDoc();
    applyPalette("nord", root, doc as unknown as Document);
    expect(root.attrs.get("data-palette")).toBe("nord");
    expect(children).toHaveLength(1);
    expect(children[0]!.id).toBe("jk-palette");
    expect(children[0]!.textContent).toContain(':root[data-palette="nord"]');

    applyPalette("catppuccin", root, doc as unknown as Document);
    expect(children).toHaveLength(1);
    expect(children[0]!.textContent).toContain(':root[data-palette="catppuccin"]');

    applyPalette("jejak", root, doc as unknown as Document);
    expect(root.attrs.has("data-palette")).toBe(false);
    expect(children).toHaveLength(0);
  });

  test("theme-color mengikuti --bg efektif lalu pulih untuk jejak", () => {
    const root = fakeRoot();
    const metas = [
      { content: "#faf9f6", getAttribute(name: string) { return name === "content" ? this.content : null; }, setAttribute(name: string, value: string) { if (name === "content") this.content = value; } },
      { content: "#1d1c1a", getAttribute(name: string) { return name === "content" ? this.content : null; }, setAttribute(name: string, value: string) { if (name === "content") this.content = value; } },
    ];
    const doc = { querySelectorAll: () => metas } as unknown as Document;

    root.setAttribute("data-palette", "nord");
    syncThemeColor(doc, root, { matches: false });
    expect(metas[0]!.content).toBe(derivePalette("nord", "light")["--bg"]!);
    syncThemeColor(doc, root, { matches: true });
    expect(metas[0]!.content).toBe(derivePalette("nord", "dark")["--bg"]!);

    root.setAttribute("data-palette", "jejak");
    syncThemeColor(doc, root, { matches: false });
    expect(metas[0]!.content).toBe("#faf9f6");
    expect(metas[1]!.content).toBe("#1d1c1a");
  });
});
