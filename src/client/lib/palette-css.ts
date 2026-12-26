/**
 * Penurunan token CSS dari 8 warna palet (murni, tanpa DOM).
 *
 * Semua token warna yang ada di `:root` styles.css diturunkan di sini.
 * Warna teks digeser lightness-nya menuju hitam/putih sampai kontras WCAG
 * terpenuhi; hierarki t1 > t2 > t3 terhadap --bg dijaga.
 */

import { PALETTES, paletteById, type PaletteId, type PaletteSwatch } from "./palettes";

export type PaletteVariant = "light" | "dark";

export type PaletteTokens = Record<string, string>;

type RGB = [number, number, number];

const BLACK: RGB = [0, 0, 0];
const WHITE: RGB = [255, 255, 255];

function parseHex(value: string): RGB {
  const raw = value.trim().replace(/^#/, "");
  const full =
    raw.length === 3
      ? raw
          .split("")
          .map((char) => char + char)
          .join("")
      : raw;
  return [
    Number.parseInt(full.slice(0, 2), 16),
    Number.parseInt(full.slice(2, 4), 16),
    Number.parseInt(full.slice(4, 6), 16),
  ];
}

function toHex(color: RGB): string {
  const part = (n: number): string =>
    Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, "0");
  return `#${part(color[0])}${part(color[1])}${part(color[2])}`;
}

function mix(a: RGB, b: RGB, t: number): RGB {
  return [
    a[0] + (b[0] - a[0]) * t,
    a[1] + (b[1] - a[1]) * t,
    a[2] + (b[2] - a[2]) * t,
  ];
}

function alpha(color: RGB, opacity: number): string {
  const r = Math.round(color[0]);
  const g = Math.round(color[1]);
  const b = Math.round(color[2]);
  const a = Number(opacity.toFixed(3));
  return `rgba(${r}, ${g}, ${b}, ${a})`;
}

function lin(channel: number): number {
  const s = channel / 255;
  return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

function luminance(color: RGB): number {
  return 0.2126 * lin(color[0]) + 0.7152 * lin(color[1]) + 0.0722 * lin(color[2]);
}

/** Rasio kontras WCAG antara dua warna. */
export function contrastRatio(a: string, b: string): number {
  const la = luminance(parseHex(a));
  const lb = luminance(parseHex(b));
  const [hi, lo] = la > lb ? [la, lb] : [lb, la];
  return (hi + 0.05) / (lo + 0.05);
}

function minContrast(color: RGB, backgrounds: RGB[]): number {
  const lc = luminance(color);
  let best = Infinity;
  for (const bg of backgrounds) {
    const lb = luminance(bg);
    const [hi, lo] = lc > lb ? [lc, lb] : [lb, lc];
    const ratio = (hi + 0.05) / (lo + 0.05);
    if (ratio < best) best = ratio;
  }
  return best;
}

function poleFor(backgrounds: RGB[]): RGB {
  const avg =
    backgrounds.reduce((sum, color) => sum + luminance(color), 0) / Math.max(1, backgrounds.length);
  return avg < 0.5 ? WHITE : BLACK;
}

/** Bulatkan ke kanal bulat; dipakai untuk memastikan kontras hasil hex akhir. */
function roundRgb(color: RGB): RGB {
  return [
    Math.max(0, Math.min(255, Math.round(color[0]))),
    Math.max(0, Math.min(255, Math.round(color[1]))),
    Math.max(0, Math.min(255, Math.round(color[2]))),
  ];
}

/** Geser warna menuju kutub (hitam/putih) sampai kontras minimum tercapai. */
function fitContrast(color: RGB, backgrounds: RGB[], minimum: number, pole: RGB): RGB {
  // Sedikit di atas ambang: pembulatan hex ke kanal bulat bisa menurunkan rasio.
  const target = minimum + 0.02;
  const start = roundRgb(color);
  if (minContrast(start, backgrounds) >= target) return start;
  for (let step = 1; step <= 256; step += 1) {
    const candidate = roundRgb(mix(start, pole, step / 256));
    if (minContrast(candidate, backgrounds) >= target) return candidate;
  }
  return pole;
}

function ratioTo(color: RGB, background: RGB): number {
  const lc = luminance(color);
  const lb = luminance(background);
  const [hi, lo] = lc > lb ? [lc, lb] : [lb, lc];
  return (hi + 0.05) / (lo + 0.05);
}

function deriveVariant(swatch: PaletteSwatch, variant: PaletteVariant): PaletteTokens {
  const light = variant === "light";
  const canvas = parseHex(swatch.canvas);
  const paper = parseHex(swatch.paper);
  const ink = parseHex(swatch.ink);
  const error = parseHex(swatch.error);
  const success = parseHex(swatch.success);
  const info = parseHex(swatch.info);
  const warning = parseHex(swatch.warning);
  const meta = parseHex(swatch.meta);

  const bgHex = toHex(canvas);
  const surfaceHex = toHex(paper);
  // Sisi kiri/kanan: campuran canvas, paper, dan sedikit ink agar beda dari bg.
  let side = mix(mix(canvas, paper, 0.5), ink, light ? 0.05 : 0.04);
  if (toHex(side) === bgHex) side = mix(canvas, ink, 0.06);
  const sideHex = toHex(side);

  const bgs = [canvas, side, paper];
  const pole = poleFor(bgs);

  // Teks utama: kontras tinggi (>= 7) agar ada ruang untuk hierarki t1 > t2 > t3.
  const t1Rgb = fitContrast(ink, bgs, 7, pole);
  const t2Rgb = fitContrast(mix(t1Rgb, canvas, 0.35), bgs, 5.2, pole);
  let t3Rgb = fitContrast(mix(t1Rgb, canvas, 0.55), bgs, 4.6, pole);
  // Jaga hierarki t2 > t3 terhadap --bg walau pembulatan membuat kontras dekat.
  const ratioT2 = ratioTo(t2Rgb, canvas);
  if (ratioTo(t3Rgb, canvas) >= ratioT2) {
    let candidate = t3Rgb;
    for (let step = 1; step <= 256; step += 1) {
      const next = roundRgb(mix(t3Rgb, canvas, step / 256));
      if (minContrast(next, bgs) < 4.5) break;
      if (ratioTo(next, canvas) >= ratioT2) break;
      candidate = next;
    }
    t3Rgb = candidate;
  }

  const okRgb = fitContrast(success, bgs, 4.5, pole);
  const warnRgb = fitContrast(warning, bgs, 4.5, pole);
  const badRgb = fitContrast(error, bgs, 4.5, pole);
  const linkRgb = fitContrast(info, bgs, 4.5, pole);

  // Penampil kode: latar dan warna sintaks yang lolos kontras.
  const vsBg = light ? mix(paper, WHITE, 0.5) : mix(canvas, BLACK, 0.15);
  const poleVs = poleFor([vsBg]);
  const syntax = (base: RGB, minimum = 4.5): RGB => fitContrast(base, [vsBg], minimum, poleVs);

  const vsFg = syntax(ink);
  const vsComment = syntax(mix(ink, vsBg, 0.5));
  const vsGutter = syntax(mix(ink, vsBg, 0.55), 3.2);
  const vsKeyword = syntax(meta);
  const vsControl = syntax(mix(meta, error, 0.5));
  const vsString = syntax(success);
  const vsNumber = syntax(warning);
  const vsType = syntax(info);
  const vsFunction = syntax(warning);
  const vsVariable = syntax(info);
  const vsProperty = syntax(mix(info, meta, 0.5));
  const vsTag = syntax(error);
  const vsAttr = syntax(mix(error, warning, 0.5));
  const vsOperator = syntax(ink);
  const vsHeading = syntax(meta);
  const vsInserted = syntax(success);
  const vsDeleted = syntax(error);

  const tokens: PaletteTokens = {
    "--bg": bgHex,
    "--side": sideHex,
    "--surface": surfaceHex,
    "--hover": alpha(ink, light ? 0.05 : 0.06),
    "--hover-2": alpha(ink, light ? 0.09 : 0.1),
    "--line": alpha(ink, light ? 0.1 : 0.09),
    "--line-2": alpha(ink, light ? 0.17 : 0.16),
    "--t1": toHex(t1Rgb),
    "--t2": toHex(t2Rgb),
    "--t3": toHex(t3Rgb),
    "--ink": toHex(ink),
    "--on-ink": bgHex,
    "--ok": toHex(okRgb),
    "--warn": toHex(warnRgb),
    "--bad": toHex(badRgb),
    "--link": toHex(linkRgb),
    "--code": toHex(light ? mix(canvas, ink, 0.035) : mix(canvas, BLACK, 0.25)),
    "--add": alpha(okRgb, light ? 0.12 : 0.14),
    "--del": alpha(badRgb, light ? 0.11 : 0.13),
    "--shadow": light
      ? `0 1px 2px ${alpha(ink, 0.05)}, 0 10px 28px -14px ${alpha(ink, 0.18)}`
      : "0 1px 2px rgba(0, 0, 0, 0.3), 0 12px 30px -14px rgba(0, 0, 0, 0.6)",
    "--scrim": light ? alpha(ink, 0.4) : "rgba(0, 0, 0, 0.5)",
    "--wash-a": alpha(meta, light ? 0.12 : 0.1),
    "--wash-b": alpha(info, light ? 0.14 : 0.12),
    "--vs-bg": toHex(vsBg),
    "--vs-fg": toHex(vsFg),
    "--vs-gutter": toHex(vsGutter),
    "--vs-line-hit": alpha(ink, light ? 0.06 : 0.07),
    "--vs-selection": alpha(info, light ? 0.35 : 0.4),
    "--vs-comment": toHex(vsComment),
    "--vs-string": toHex(vsString),
    "--vs-number": toHex(vsNumber),
    "--vs-keyword": toHex(vsKeyword),
    "--vs-control": toHex(vsControl),
    "--vs-type": toHex(vsType),
    "--vs-function": toHex(vsFunction),
    "--vs-variable": toHex(vsVariable),
    "--vs-property": toHex(vsProperty),
    "--vs-tag": toHex(vsTag),
    "--vs-attr": toHex(vsAttr),
    "--vs-operator": toHex(vsOperator),
    "--vs-heading": toHex(vsHeading),
    "--vs-inserted": toHex(vsInserted),
    "--vs-deleted": toHex(vsDeleted),
    "color-scheme": light ? "light" : "dark",
  };
  return tokens;
}

/** Turunkan semua token warna untuk satu keluarga dan satu varian. */
export function derivePalette(id: PaletteId, variant: PaletteVariant): PaletteTokens {
  const family = paletteById(id);
  return deriveVariant(variant === "light" ? family.light : family.dark, variant);
}

function rule(selector: string, tokens: PaletteTokens): string {
  const lines = Object.entries(tokens).map(([name, value]) => `  ${name}: ${value};`);
  return `${selector} {\n${lines.join("\n")}\n}`;
}

/**
 * CSS palet terpilih: tiga aturan (terang, gelap sistem, gelap atribut).
 * `jejak` memakai styles.css apa adanya sehingga mengembalikan undefined.
 */
export function paletteCss(id: PaletteId): string | undefined {
  if (id === "jejak") return undefined;
  const light = derivePalette(id, "light");
  const dark = derivePalette(id, "dark");
  const base = `:root[data-palette="${id}"]`;
  return [
    rule(base, light),
    `@media (prefers-color-scheme: dark) {\n${rule(`${base}:not([data-theme="light"])`, dark)}\n}`,
    rule(`${base}[data-theme="dark"]`, dark),
  ].join("\n\n");
}

/** Daftar semua id palet non-bawaan (untuk pengujian). */
export const EXTRA_PALETTE_IDS: readonly PaletteId[] = PALETTES.filter(
  (item) => item.id !== "jejak",
).map((item) => item.id);
