import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PALETTES } from "../src/client/lib/palettes";
import { contrastRatio, derivePalette } from "../src/client/lib/palette-css";
import {
  applySurface,
  DEFAULT_SURFACE,
  loadSurface,
  parseSurface,
  saveSurface,
  SURFACE_STORAGE_KEY,
} from "../src/client/lib/surface";
import { initAppearance, setSurfacePref } from "../src/client/lib/appearance";

const css = readFileSync(join(import.meta.dir, "..", "src", "client", "styles.css"), "utf8");

function fakeRoot() {
  const attrs = new Map<string, string>();
  return {
    attrs,
    setAttribute: (name: string, value: string) => void attrs.set(name, value),
    removeAttribute: (name: string) => void attrs.delete(name),
    getAttribute: (name: string) => attrs.get(name) ?? null,
  };
}

function braceBlock(source: string, selector: string): string {
  const start = source.indexOf(selector);
  if (start < 0) throw new Error(`selector tidak ditemukan: ${selector}`);
  const open = source.indexOf("{", start);
  let depth = 0;
  for (let i = open; i < source.length; i += 1) {
    if (source[i] === "{") depth += 1;
    else if (source[i] === "}") {
      depth -= 1;
      if (depth === 0) return source.slice(open + 1, i);
    }
  }
  throw new Error(`blok tidak tertutup: ${selector}`);
}

function glassSupportsBlock(): string {
  const marker = "@supports (backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px))";
  return braceBlock(css, marker);
}

function cssTokens(block: string): Record<string, string> {
  const tokens: Record<string, string> = {};
  for (const match of block.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/g)) {
    tokens[match[1]!] = match[2]!.trim();
  }
  return tokens;
}

type RGB = [number, number, number];

function parseHex(value: string): RGB {
  const raw = value.trim().replace(/^#/, "");
  return [
    Number.parseInt(raw.slice(0, 2), 16),
    Number.parseInt(raw.slice(2, 4), 16),
    Number.parseInt(raw.slice(4, 6), 16),
  ];
}

function over(top: RGB, alpha: number, bottom: RGB): RGB {
  return [
    top[0] * alpha + bottom[0] * (1 - alpha),
    top[1] * alpha + bottom[1] * (1 - alpha),
    top[2] * alpha + bottom[2] * (1 - alpha),
  ];
}

function toHex(color: RGB): string {
  const part = (value: number): string =>
    Math.max(0, Math.min(255, Math.round(value))).toString(16).padStart(2, "0");
  return `#${part(color[0])}${part(color[1])}${part(color[2])}`;
}

function solidJejak(variant: "light" | "dark"): Record<string, string> {
  const block =
    variant === "light"
      ? braceBlock(css, "\n:root {")
      : braceBlock(css, ':root[data-theme="dark"] {');
  return cssTokens(block);
}

function staticOpacities(): Record<string, number> {
  const block = glassSupportsBlock();
  const result: Record<string, number> = {};
  for (const match of block.matchAll(
    /color-mix\(in srgb, var\(--(bg|side|surface)\) (\d+)%, transparent\)/g,
  )) {
    const token = match[1]!;
    const percent = Number.parseInt(match[2]!, 10);
    result[token] = Math.min(result[token] ?? 100, percent);
  }
  return result;
}

/** Geometri radial-gradient latar .jk-app pada blok glass (urutan lapisan CSS). */
function gradients() {
  const app = braceBlock(glassSupportsBlock(), ':root[data-surface="glass"] .jk-app {');
  const pattern =
    /radial-gradient\((\d+)% (\d+)% at (\d+)% (\d+)%, var\((--glass-aura-[a-z])\), transparent (\d+)%\)/g;
  return [...app.matchAll(pattern)].map((m) => ({
    rx: Number(m[1]) / 100,
    ry: Number(m[2]) / 100,
    x: Number(m[3]) / 100,
    y: Number(m[4]) / 100,
    token: m[5]!,
    stop: Number(m[6]) / 100,
  }));
}

describe("preferensi permukaan", () => {
  test("parse/load/save surface; nilai tak dikenal dan storage rusak aman", () => {
    expect(parseSurface("glass")).toBe("glass");
    expect(parseSurface("classic")).toBe("classic");
    expect(parseSurface("kaca")).toBe("classic");
    expect(parseSurface(null)).toBe("classic");
    expect(parseSurface(undefined)).toBe("classic");
    expect(DEFAULT_SURFACE).toBe("classic");

    const store = new Map<string, string>();
    const ok = {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, value),
    };
    saveSurface(ok, "glass");
    expect(store.get(SURFACE_STORAGE_KEY)).toBe("glass");
    expect(loadSurface(ok)).toBe("glass");

    const broken = {
      getItem: () => {
        throw new Error("diblokir");
      },
      setItem: () => {
        throw new Error("diblokir");
      },
    };
    expect(loadSurface(broken)).toBe("classic");
    expect(() => saveSurface(broken, "glass")).not.toThrow();
    expect(loadSurface(undefined)).toBe("classic");
  });

  test("applySurface memasang dan melepas atribut data-surface", () => {
    const root = fakeRoot();
    applySurface("glass", root);
    expect(root.attrs.get("data-surface")).toBe("glass");
    applySurface("classic", root);
    expect(root.attrs.has("data-surface")).toBe(false);
  });

  test("initAppearance memuat surface tersimpan sebelum render", () => {
    const store = new Map<string, string>([[SURFACE_STORAGE_KEY, "glass"]]);
    const storage = {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, value),
    };
    const root = fakeRoot();
    const doc = { querySelectorAll: () => [] } as unknown as Document;
    initAppearance(storage, root as unknown as HTMLElement, doc);
    expect(root.attrs.get("data-surface")).toBe("glass");
  });

  test("setSurfacePref menerapkan, menyimpan, dan memberi tahu pelanggan", () => {
    const root = fakeRoot();
    const store = new Map<string, string>();
    const storage = {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, value),
    };
    setSurfacePref("glass", root, storage);
    expect(root.attrs.get("data-surface")).toBe("glass");
    expect(store.get(SURFACE_STORAGE_KEY)).toBe("glass");
    setSurfacePref("classic", root, storage);
    expect(root.attrs.has("data-surface")).toBe(false);
  });
});

describe("CSS permukaan Glass", () => {
  test("aturan glass ada di dalam @supports, ada override reduced-transparency", () => {
    const block = glassSupportsBlock();
    expect(block).toContain(':root[data-surface="glass"]');
    expect(block).toContain("backdrop-filter");
    expect(block).toContain("-webkit-backdrop-filter");
    expect(block).not.toContain("@media not");
    expect(css).toContain("@media (prefers-reduced-transparency: reduce)");
    expect(css).toContain("backdrop-filter: none");
  });

  test("tidak ada warna harfiah (#hex/rgb/rgba) di blok glass", () => {
    const block = glassSupportsBlock();
    expect(block).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(block).not.toMatch(/\brgba?\(/);
    const reduced = braceBlock(css.slice(css.indexOf("@media (prefers-reduced-transparency: reduce)")), "reduce)");
    expect(reduced).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(reduced).not.toMatch(/\brgba?\(/);
  });

  test("blur tidak dipasang langsung pada kotak komposer yang memuat menu fixed", () => {
    const block = glassSupportsBlock();
    expect(block).toContain(".jk-comp-card::before");
    expect(block).not.toMatch(/\.jk-comp-card\s*\{[^}]*backdrop-filter/);
  });

  test("kontras teks pada bidang statis tembus pandang tetap >= 4.5 untuk semua palet", () => {
    const opacities = staticOpacities();
    expect(gradients()).toHaveLength(4);
    const block = glassSupportsBlock();
    const root = cssTokens(braceBlock(block, ':root[data-surface="glass"] {'));
    /** `color-mix(in srgb, var(--x) N%, var(--y)|transparent)` -> [x, N, y]. */
    const parts = (name: string): [string, number, string] => {
      const match = root[name]!.match(/var\((--[a-z0-9-]+)\) (\d+)%, (?:var\((--[a-z0-9-]+)\)|transparent)/)!;
      return [match[1]!, Number(match[2]) / 100, match[3] ?? ""];
    };

    for (const family of PALETTES) {
      for (const variant of ["light", "dark"] as const) {
        const tokens = family.id === "jejak" ? solidJejak(variant) : derivePalette(family.id, variant);
        const bg = parseHex(tokens["--bg"]!);
        const mixed = (name: string): string => {
          const [from, amount, to] = parts(name);
          return toHex(over(parseHex(tokens[from]!), amount, parseHex(tokens[to]!)));
        };
        const inks = {
          "--t1": tokens["--t1"]!,
          "--t2": mixed("--glass-t2"),
          "--t3": mixed("--glass-t3"),
          "--ok": mixed("--glass-ok"),
          "--warn": mixed("--glass-warn"),
          "--bad": mixed("--glass-bad"),
          "--link": mixed("--glass-link"),
        };
        // Komposit semua gradien sesuai geometrinya, lalu uji tiap bidang.
        const layers = gradients().map((g) => {
          const [from, amount] = parts(g.token);
          return { ...g, color: parseHex(tokens[from]!), amount };
        });
        const [cardFrom, cardAmount] = parts("--glass-card");
        for (let i = 0; i <= 16; i += 1) {
          for (let j = 0; j <= 16; j += 1) {
            let under = bg;
            for (const layer of [...layers].reverse()) {
              const d = Math.hypot((i / 16 - layer.x) / layer.rx, (j / 16 - layer.y) / layer.ry);
              under = over(layer.color, layer.amount * Math.max(0, 1 - d / layer.stop), under);
            }
            const main = over(bg, opacities.bg! / 100, under);
            const planes = {
              main,
              side: over(parseHex(tokens["--side"]!), opacities.side! / 100, under),
              card: over(parseHex(tokens[cardFrom]!), cardAmount, main),
            };
            for (const [plane, value] of Object.entries(planes)) {
              for (const [ink, color] of Object.entries(inks)) {
                const ratio = contrastRatio(color, toHex(value));
                if (ratio < 4.5) {
                  throw new Error(`${family.id} ${variant} ${ink} di atas ${plane} = ${ratio.toFixed(2)}`);
                }
              }
            }
          }
        }
      }
    }
  });
});
