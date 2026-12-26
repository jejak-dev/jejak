import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  applyFonts,
  DEFAULT_FONTS,
  FONT_SLOTS,
  FONTS_STORAGE_KEY,
  fontValue,
  loadFonts,
  parseFonts,
  sanitizeFontName,
  saveFonts,
  type FontPrefs,
} from "../src/client/lib/fonts";
import { initAppearance, setFontPref } from "../src/client/lib/appearance";

const css = readFileSync(join(import.meta.dir, "..", "src", "client", "styles.css"), "utf8");

function fakeStyleRoot() {
  const props = new Map<string, string>();
  const attrs = new Map<string, string>();
  return {
    props,
    attrs,
    setAttribute: (name: string, value: string) => void attrs.set(name, value),
    removeAttribute: (name: string) => void attrs.delete(name),
    getAttribute: (name: string) => attrs.get(name) ?? null,
    style: {
      setProperty: (name: string, value: string) => void props.set(name, value),
      removeProperty: (name: string) => void props.delete(name),
    },
  };
}

function storageOf(store: Map<string, string>) {
  return {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, value),
  };
}

describe("preferensi font", () => {
  test("tiga slot dan stack bawaan sama dengan styles.css", () => {
    expect(FONT_SLOTS.map((slot) => slot.id)).toEqual(["ui", "reading", "code"]);
    expect(FONT_SLOTS.map((slot) => slot.token)).toEqual(["--sans", "--serif", "--mono"]);
    for (const slot of FONT_SLOTS) {
      expect(css).toContain(`${slot.token}: ${slot.stack};`);
    }
  });

  test("parse, load, dan save; data rusak dan id tak dikenal aman", () => {
    expect(parseFonts("bukan json")).toEqual(DEFAULT_FONTS);
    expect(parseFonts(null)).toEqual(DEFAULT_FONTS);
    expect(parseFonts(42)).toEqual(DEFAULT_FONTS);
    expect(parseFonts({ ui: { id: "entah" }, reading: { id: "lora" }, code: null })).toEqual({
      ui: { id: "default" },
      reading: { id: "lora" },
      code: { id: "default" },
    });
    expect(parseFonts({ ui: { id: "custom", name: "Fira Code" } }).ui).toEqual({
      id: "custom",
      name: "Fira Code",
    });

    const store = new Map<string, string>();
    const storage = storageOf(store);
    const prefs: FontPrefs = {
      ui: { id: "inter" },
      reading: { id: "ui" },
      code: { id: "custom", name: "JetBrains Mono" },
    };
    saveFonts(storage, prefs);
    expect(JSON.parse(store.get(FONTS_STORAGE_KEY) ?? "{}")).toEqual(prefs);
    expect(loadFonts(storage)).toEqual(prefs);
    expect(loadFonts(undefined)).toEqual(DEFAULT_FONTS);
  });

  test("storage yang melempar tetap aman", () => {
    const broken = {
      getItem: () => {
        throw new Error("diblokir");
      },
      setItem: () => {
        throw new Error("diblokir");
      },
    };
    expect(loadFonts(broken)).toEqual(DEFAULT_FONTS);
    expect(() => saveFonts(broken, DEFAULT_FONTS)).not.toThrow();
  });

  test("sanitasi nama kustom hanya mengizinkan huruf, angka, spasi, - _ .; maks 64", () => {
    expect(sanitizeFontName('  Fira "Code"; (x)  ')).toBe("Fira Code x");
    expect(sanitizeFontName("Éçà 123-_.")).toBe("Éçà 123-_.");
    expect(sanitizeFontName('";()')).toBe("");
    expect(sanitizeFontName("a".repeat(100))).toHaveLength(64);
  });

  test("fontValue menghasilkan keluarga berkutip + stack, dan ui untuk reading", () => {
    const sans = FONT_SLOTS[0]!.stack;
    const serif = FONT_SLOTS[1]!.stack;
    const mono = FONT_SLOTS[2]!.stack;
    expect(fontValue("ui", { id: "default" })).toBeUndefined();
    expect(fontValue("ui", { id: "inter" })).toBe(`"Jejak Inter", ${sans}`);
    expect(fontValue("reading", { id: "ui" })).toBe("var(--sans)");
    expect(fontValue("reading", { id: "lora" })).toBe(`"Jejak Lora", ${serif}`);
    expect(fontValue("code", { id: "fira" })).toBe(`"Jejak Fira Code", ${mono}`);
    expect(fontValue("code", { id: "custom", name: 'Mono "X";' })).toBe(`"Mono X", ${mono}`);
    expect(fontValue("code", { id: "custom", name: "  ;()  " })).toBeUndefined();
  });

  test("applyFonts memasang dan melepas token", () => {
    const root = fakeStyleRoot();
    applyFonts(
      {
        ui: { id: "inter" },
        reading: { id: "ui" },
        code: { id: "custom", name: "Mono X" },
      },
      root,
    );
    expect(root.props.get("--sans")).toContain('"Jejak Inter",');
    expect(root.props.get("--serif")).toBe("var(--sans)");
    expect(root.props.get("--mono")).toBe(
      `"Mono X", ${FONT_SLOTS[2]!.stack}`,
    );
    applyFonts(DEFAULT_FONTS, root);
    expect(root.props.size).toBe(0);
  });

  test("initAppearance dan setFontPref memasang font tersimpan", () => {
    const store = new Map<string, string>();
    const storage = storageOf(store);
    const root = fakeStyleRoot();
    const doc = { querySelectorAll: () => [] } as unknown as Document;
    initAppearance(storage, root as unknown as HTMLElement, doc);
    expect(root.props.size).toBe(0);

    setFontPref(
      { ui: { id: "plex-sans" }, reading: { id: "default" }, code: { id: "default" } },
      root as unknown as HTMLElement,
      storage,
    );
    expect(root.props.get("--sans")).toContain('"Jejak IBM Plex Sans",');

    const reloaded = fakeStyleRoot();
    initAppearance(storage, reloaded as unknown as HTMLElement, doc);
    expect(reloaded.props.get("--sans")).toContain('"Jejak IBM Plex Sans",');
  });
});
