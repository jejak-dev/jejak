export type PanelTab =
  | "changes"
  | "todos"
  | "files"
  | "git"
  | "checkpoints"
  | "design"
  | "rahasia"
  | "wiki"
  | "commands"
  | "terminal"
  | "browser"
  | "android"
  | "plan"
  | "report"
  | "team"
  | "context"
  | "tasks"
  | "aside"
  | "perf";

export interface PanelPrefs {
  open: boolean;
  tab: PanelTab;
}

const STORAGE_KEY = "jejak.panel";
const DEFAULT_PREFS: PanelPrefs = { open: false, tab: "changes" };
/** Semua id tab yang sah; dipakai juga untuk memeriksa kelengkapan rel ikon. */
export const PANEL_TAB_IDS: readonly PanelTab[] = [
  "changes",
  "todos",
  "files",
  "git",
  "checkpoints",
  "design",
  "rahasia",
  "wiki",
  "commands",
  "terminal",
  "browser",
  "android",
  "plan",
  "report",
  "team",
  "context",
  "tasks",
  "aside",
  "perf",
];

function isTab(value: unknown): value is PanelTab {
  return typeof value === "string" && (PANEL_TAB_IDS as readonly string[]).includes(value);
}

/** Baca preferensi panel dari string JSON; bentuk asing jatuh ke bawaan. */
export function parsePanelPrefs(raw: string | null): PanelPrefs {
  if (raw === null || raw === "") return DEFAULT_PREFS;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return DEFAULT_PREFS;
  }
  if (typeof parsed !== "object" || parsed === null) return DEFAULT_PREFS;
  const value = parsed as Record<string, unknown>;
  return {
    open: value.open === true,
    tab: isTab(value.tab) ? value.tab : "changes",
  };
}

export function readPanelPrefs(): PanelPrefs {
  try {
    return parsePanelPrefs(globalThis.localStorage.getItem(STORAGE_KEY));
  } catch {
    return DEFAULT_PREFS;
  }
}

/**
 * Tab yang benar-benar pernah dipilih pengguna, atau `undefined` bila belum
 * pernah ada preferensi. Berbeda dari {@link readPanelPrefs} yang jatuh ke tab
 * bawaan: pemanggil bisa membedakan "belum ada pilihan" dari "memakai tab
 * bawaan", sehingga pembukaan pertama panel menampilkan peluncur.
 */
export function readPanelTabPreference(): PanelTab | undefined {
  try {
    const raw = globalThis.localStorage.getItem(STORAGE_KEY);
    if (raw === null || raw === "") return undefined;
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return undefined;
    const tab = (parsed as Record<string, unknown>).tab;
    return isTab(tab) ? tab : undefined;
  } catch {
    return undefined;
  }
}

export function writePanelPrefs(patch: Partial<PanelPrefs>): void {
  try {
    // Gabung dengan isi tersimpan, bukan dengan bawaan: menulis `open` saja tidak
    // boleh menyisipkan tab bawaan, kalau tidak "belum ada pilihan" hilang.
    let stored: Record<string, unknown> = {};
    try {
      const parsed: unknown = JSON.parse(globalThis.localStorage.getItem(STORAGE_KEY) ?? "null");
      if (typeof parsed === "object" && parsed !== null) stored = parsed as Record<string, unknown>;
    } catch {
      stored = {};
    }
    globalThis.localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...stored, ...patch }));
  } catch {
    // Penyimpanan tidak tersedia (mode privat); panel tetap berfungsi tanpa memori.
  }
}
