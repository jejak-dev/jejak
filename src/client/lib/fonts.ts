/**
 * Pilihan font antarmuka: tiga slot (antarmuka, teks jawaban/judul, kode)
 * yang menimpa token --sans, --serif, dan --mono di `<html>`.
 */

export type FontSlotId = "ui" | "reading" | "code";

export type FontId = string;

export interface FontChoice {
  id: FontId;
  /** Nama font kustom; tetap tersimpan saat pindah pilihan. */
  name?: string;
}

export type FontPrefs = Record<FontSlotId, FontChoice>;

export interface FontOption {
  id: FontId;
  label: string;
  /** Nama keluarga font bundel (berawalan "Jejak "). */
  family?: string;
}

export interface FontSlot {
  id: FontSlotId;
  label: string;
  token: "--sans" | "--serif" | "--mono";
  stack: string;
  options: readonly FontOption[];
}

export const FONTS_STORAGE_KEY = "jejak.fonts";

/** Awalan nama keluarga font bundel agar tak bentrok dengan font sistem. */
export const BUNDLED_FONT_PREFIX = "Jejak ";

export const DEFAULT_FONTS: FontPrefs = {
  ui: { id: "default" },
  reading: { id: "default" },
  code: { id: "default" },
};

export const FONT_SLOTS: readonly FontSlot[] = [
  {
    id: "ui",
    label: "Antarmuka",
    token: "--sans",
    stack: 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
    options: [
      { id: "default", label: "Bawaan" },
      { id: "inter", label: "Inter", family: "Jejak Inter" },
      { id: "plex-sans", label: "IBM Plex Sans", family: "Jejak IBM Plex Sans" },
      { id: "atkinson", label: "Atkinson Hyperlegible", family: "Jejak Atkinson Hyperlegible" },
      { id: "custom", label: "Kustom" },
    ],
  },
  {
    id: "reading",
    label: "Teks jawaban dan judul",
    token: "--serif",
    stack: 'ui-serif, "Iowan Old Style", "Palatino Linotype", Georgia, serif',
    options: [
      { id: "default", label: "Bawaan" },
      { id: "ui", label: "Ikut antarmuka" },
      { id: "source-serif", label: "Source Serif", family: "Jejak Source Serif" },
      { id: "lora", label: "Lora", family: "Jejak Lora" },
      { id: "literata", label: "Literata", family: "Jejak Literata" },
      { id: "custom", label: "Kustom" },
    ],
  },
  {
    id: "code",
    label: "Kode dan terminal",
    token: "--mono",
    stack: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
    options: [
      { id: "default", label: "Bawaan" },
      { id: "jetbrains", label: "JetBrains Mono", family: "Jejak JetBrains Mono" },
      { id: "fira", label: "Fira Code", family: "Jejak Fira Code" },
      { id: "plex-mono", label: "IBM Plex Mono", family: "Jejak IBM Plex Mono" },
      { id: "custom", label: "Kustom" },
    ],
  },
];

export function slotOf(id: FontSlotId): FontSlot {
  const slot = FONT_SLOTS.find((item) => item.id === id);
  if (slot === undefined) throw new Error(`slot font tidak dikenal: ${id}`);
  return slot;
}

function optionOf(slot: FontSlot, id: FontId): FontOption | undefined {
  return slot.options.find((item) => item.id === id);
}

/**
 * Bersihkan nama font kustom: hanya huruf/angka unicode, spasi, `-`, `_`,
 * dan `.`; maksimal 64 karakter. Kutip, titik koma, dan kurung dibuang.
 */
export function sanitizeFontName(value: string): string {
  const cleaned = value
    .replace(/[^\p{L}\p{N} ._-]/gu, "")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned.slice(0, 64).trim();
}

function normalizeChoice(raw: unknown): FontChoice {
  if (typeof raw !== "object" || raw === null) return { id: "default" };
  const record = raw as { id?: unknown; name?: unknown };
  if (typeof record.id !== "string") return { id: "default" };
  const choice: FontChoice = { id: record.id };
  if (typeof record.name === "string") choice.name = record.name;
  return choice;
}

function normalizePrefs(raw: unknown): FontPrefs {
  if (typeof raw !== "object" || raw === null) return { ...DEFAULT_FONTS };
  const record = raw as Record<string, unknown>;
  const prefs = {} as FontPrefs;
  for (const slot of FONT_SLOTS) {
    const choice = normalizeChoice(record[slot.id]);
    prefs[slot.id] = optionOf(slot, choice.id) === undefined ? { id: "default" } : choice;
  }
  return prefs;
}

/** Urai data tersimpan; tahan data rusak dan id tak dikenal. */
export function parseFonts(value: unknown): FontPrefs {
  if (typeof value !== "string") return normalizePrefs(value);
  try {
    return normalizePrefs(JSON.parse(value) as unknown);
  } catch {
    return { ...DEFAULT_FONTS };
  }
}

export function loadFonts(storage: Pick<Storage, "getItem"> | undefined): FontPrefs {
  try {
    return parseFonts(storage?.getItem(FONTS_STORAGE_KEY) ?? null);
  } catch {
    return { ...DEFAULT_FONTS };
  }
}

export function saveFonts(
  storage: Pick<Storage, "setItem"> | undefined,
  prefs: FontPrefs,
): void {
  try {
    storage?.setItem(FONTS_STORAGE_KEY, JSON.stringify(normalizePrefs(prefs)));
  } catch {
    // penyimpanan diblokir: pilihan berlaku untuk sesi ini saja
  }
}

/** Nilai token CSS untuk satu pilihan, atau `undefined` bila pakai bawaan. */
export function fontValue(slotId: FontSlotId, choice: FontChoice): string | undefined {
  const slot = slotOf(slotId);
  if (choice.id === "default") return undefined;
  if (slotId === "reading" && choice.id === "ui") return "var(--sans)";
  const option = optionOf(slot, choice.id);
  if (option === undefined) return undefined;
  if (option.id === "custom") {
    const name = sanitizeFontName(choice.name ?? "");
    if (name === "") return undefined;
    return `${JSON.stringify(name)}, ${slot.stack}`;
  }
  if (option.family === undefined) return undefined;
  return `${JSON.stringify(option.family)}, ${slot.stack}`;
}

export interface FontStyleRoot {
  style?: {
    setProperty?(name: string, value: string): void;
    removeProperty?(name: string): void;
  };
}

export function applyFonts(
  prefs: FontPrefs,
  root: FontStyleRoot | undefined = typeof document === "undefined"
    ? undefined
    : document.documentElement,
): void {
  if (root?.style === undefined) return;
  for (const slot of FONT_SLOTS) {
    const value = fontValue(slot.id, prefs[slot.id]);
    if (value === undefined) root.style.removeProperty?.(slot.token);
    else root.style.setProperty?.(slot.token, value);
  }
}

export function fontsLabel(slotId: FontSlotId, choice: FontChoice): string {
  const slot = slotOf(slotId);
  return optionOf(slot, choice.id)?.label ?? "Bawaan";
}
