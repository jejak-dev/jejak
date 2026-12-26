/**
 * Penerapan mode + palet ke DOM, sinkronisasi `<meta name="theme-color">`,
 * dan notifikasi perubahan ke komponen (Sidebar <-> Pengaturan > Tampilan).
 */

import { applyTheme, isDarkTheme, loadTheme, parseTheme, saveTheme, type ThemePref } from "./theme";
import { DEFAULT_PALETTE, loadPalette, parsePalette, savePalette, type PaletteId } from "./palettes";
import { derivePalette, paletteCss } from "./palette-css";
import { applySurface, loadSurface, parseSurface, saveSurface, type SurfacePref } from "./surface";
import { applyFonts, loadFonts, saveFonts, type FontPrefs } from "./fonts";

export interface AppearanceState {
  theme: ThemePref;
  palette: PaletteId;
  surface: SurfacePref;
}

type Listener = (state: AppearanceState) => void;

const listeners = new Set<Listener>();

const originalThemeColors = new WeakMap<Element, string>();

export function safeStorage(): Storage | undefined {
  try {
    return typeof window === "undefined" ? undefined : window.localStorage;
  } catch {
    return undefined;
  }
}

export function systemDarkMedia(): MediaQueryList | undefined {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return undefined;
  return window.matchMedia("(prefers-color-scheme: dark)");
}

function documentRoot(): HTMLElement | undefined {
  return typeof document === "undefined" ? undefined : document.documentElement;
}

export function currentAppearance(root: Pick<Element, "getAttribute"> | undefined = documentRoot()): AppearanceState {
  return {
    theme: parseTheme(root?.getAttribute("data-theme") ?? null),
    palette: parsePalette(root?.getAttribute("data-palette")),
    surface: parseSurface(root?.getAttribute("data-surface")),
  };
}

export function subscribeAppearance(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function notifyAppearance(): void {
  const state = currentAppearance();
  for (const listener of [...listeners]) listener(state);
}

/**
 * Pasang palet pada `<html>` dan sisipkan satu `<style id="jk-palette">` di
 * akhir `<head>` (setelah stylesheet utama). Untuk `jejak`, atribut dan style
 * dilepas sehingga tampilan kembali ke styles.css murni.
 */
export function applyPalette(
  id: PaletteId,
  root: Pick<Element, "setAttribute" | "removeAttribute"> | undefined = documentRoot(),
  doc: Document | undefined = typeof document === "undefined" ? undefined : document,
): void {
  if (root === undefined) return;
  const css = paletteCss(id);
  if (css === undefined) {
    root.removeAttribute("data-palette");
    if (doc !== undefined && typeof doc.getElementById === "function") {
      const existing = doc.getElementById("jk-palette");
      existing?.parentNode?.removeChild(existing);
    }
    return;
  }
  root.setAttribute("data-palette", id);
  if (doc === undefined || typeof doc.createElement !== "function" || doc.head === undefined || doc.head === null) {
    return;
  }
  let style = typeof doc.getElementById === "function" ? doc.getElementById("jk-palette") : null;
  if (style === null || style === undefined) {
    style = doc.createElement("style");
    style.id = "jk-palette";
    doc.head.appendChild(style);
  }
  style.textContent = css;
}

/**
 * Perbarui `<meta name="theme-color">` mengikuti `--bg` efektif
 * (mode terang/gelap + palet). Untuk `jejak`, isi asli dikembalikan.
 */
export function syncThemeColor(
  doc: Document | undefined = typeof document === "undefined" ? undefined : document,
  root: Pick<Element, "getAttribute"> | undefined = documentRoot(),
  media: Pick<MediaQueryList, "matches"> | undefined = systemDarkMedia(),
): void {
  if (doc === undefined || root === undefined || typeof doc.querySelectorAll !== "function") return;
  const metas = Array.from(doc.querySelectorAll('meta[name="theme-color"]'));
  if (metas.length === 0) return;
  const palette = parsePalette(root.getAttribute("data-palette"));
  const dark = isDarkTheme(root, media);
  const bg = palette === DEFAULT_PALETTE ? undefined : derivePalette(palette, dark ? "dark" : "light")["--bg"];
  for (const meta of metas) {
    if (!originalThemeColors.has(meta)) {
      originalThemeColors.set(meta, meta.getAttribute("content") ?? "");
    }
    if (bg === undefined) {
      meta.setAttribute("content", originalThemeColors.get(meta) ?? "");
    } else {
      meta.setAttribute("content", bg);
    }
  }
}

/** Terapkan mode (Sistem/Terang/Gelap) lalu simpan dan sinkronkan. */
export function setThemePref(
  pref: ThemePref,
  root: Pick<Element, "setAttribute" | "removeAttribute" | "getAttribute"> | undefined = documentRoot(),
  storage: Pick<Storage, "setItem"> | undefined = safeStorage(),
  doc: Document | undefined = typeof document === "undefined" ? undefined : document,
): void {
  if (root !== undefined) applyTheme(root, pref);
  saveTheme(storage, pref);
  syncThemeColor(doc, root);
  notifyAppearance();
}

/** Terapkan palet lalu simpan dan sinkronkan. */
export function setPalettePref(
  id: PaletteId,
  root: Pick<Element, "setAttribute" | "removeAttribute" | "getAttribute"> | undefined = documentRoot(),
  storage: Pick<Storage, "setItem"> | undefined = safeStorage(),
  doc: Document | undefined = typeof document === "undefined" ? undefined : document,
): void {
  applyPalette(id, root, doc);
  savePalette(storage, id);
  syncThemeColor(doc, root);
  notifyAppearance();
}

/** Terapkan permukaan lalu simpan dan sinkronkan. */
export function setSurfacePref(
  pref: SurfacePref,
  root: Pick<Element, "setAttribute" | "removeAttribute" | "getAttribute"> | undefined = documentRoot(),
  storage: Pick<Storage, "setItem"> | undefined = safeStorage(),
): void {
  applySurface(pref, root);
  saveSurface(storage, pref);
  notifyAppearance();
}

/** Terapkan pilihan font lalu simpan dan sinkronkan. */
export function setFontPref(
  prefs: FontPrefs,
  root: Pick<HTMLElement, "style"> | undefined = documentRoot(),
  storage: Pick<Storage, "setItem"> | undefined = safeStorage(),
): void {
  applyFonts(prefs, root);
  saveFonts(storage, prefs);
  notifyAppearance();
}

/** Pasang mode dan palet tersimpan sebelum render (tanpa kedip). */
export function initAppearance(
  storage: Pick<Storage, "getItem"> | undefined = safeStorage(),
  root: HTMLElement | undefined = documentRoot(),
  doc: Document | undefined = typeof document === "undefined" ? undefined : document,
): void {
  const pref = loadTheme(storage);
  const palette = loadPalette(storage);
  const surface = loadSurface(storage);
  const fonts = loadFonts(storage);
  if (root !== undefined) applyTheme(root, pref);
  applyPalette(palette, root, doc);
  applySurface(surface, root);
  applyFonts(fonts, root);
  syncThemeColor(doc, root);
  const media = systemDarkMedia();
  if (media !== undefined && typeof media.addEventListener === "function") {
    media.addEventListener("change", () => {
      syncThemeColor(doc, root);
    });
  }
}
