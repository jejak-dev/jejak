/**
 * Pilihan permukaan antarmuka: `classic` (latar solid, bawaan) atau `glass`
 * (bidang tembus pandang beraura + permukaan melayang buram).
 */

export type SurfacePref = "classic" | "glass";

export const SURFACE_STORAGE_KEY = "jejak.surface";

export const DEFAULT_SURFACE: SurfacePref = "classic";

export const SURFACES: readonly SurfacePref[] = ["classic", "glass"];

export function parseSurface(value: unknown): SurfacePref {
  return value === "glass" ? "glass" : DEFAULT_SURFACE;
}

export function surfaceLabel(pref: SurfacePref): string {
  return pref === "glass" ? "Glass" : "Classic";
}

/** Atribut `data-surface` hanya dipasang untuk `glass`. */
export function surfaceAttribute(pref: SurfacePref): string | undefined {
  return pref === "glass" ? "glass" : undefined;
}

export function applySurface(
  pref: SurfacePref,
  root: Pick<Element, "setAttribute" | "removeAttribute"> | undefined =
    typeof document === "undefined" ? undefined : document.documentElement,
): void {
  if (root === undefined) return;
  const attribute = surfaceAttribute(pref);
  if (attribute === undefined) root.removeAttribute("data-surface");
  else root.setAttribute("data-surface", attribute);
}

export function loadSurface(storage: Pick<Storage, "getItem"> | undefined): SurfacePref {
  try {
    return parseSurface(storage?.getItem(SURFACE_STORAGE_KEY));
  } catch {
    return DEFAULT_SURFACE;
  }
}

export function saveSurface(
  storage: Pick<Storage, "setItem"> | undefined,
  pref: SurfacePref,
): void {
  try {
    storage?.setItem(SURFACE_STORAGE_KEY, parseSurface(pref));
  } catch {
    // penyimpanan diblokir: pilihan berlaku untuk sesi ini saja
  }
}

/** Apakah peramban mengenal backdrop-filter (tanpa awalan atau berawalan). */
export function supportsBackdropFilter(): boolean {
  if (typeof CSS === "undefined" || typeof CSS.supports !== "function") return false;
  return (
    CSS.supports("backdrop-filter: blur(1px)") ||
    CSS.supports("-webkit-backdrop-filter: blur(1px)")
  );
}

export function reducedTransparencyMedia(): MediaQueryList | undefined {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return undefined;
  return window.matchMedia("(prefers-reduced-transparency: reduce)");
}

/** True bila glass tidak bisa tampil buram di perangkat/peramban ini. */
export function glassRenderedSolid(): boolean {
  return !supportsBackdropFilter() || reducedTransparencyMedia()?.matches === true;
}
