import type { PanelTab } from "./panel-prefs";

export type TargetKind = "input" | "other";

export interface KeyEventLike {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  isComposing?: boolean;
  targetKind?: TargetKind;
}

export type ShortcutAction =
  | "palette"
  | "help"
  | "search"
  | "new-session"
  | "attention"
  | "toggle-panel"
  | "toggle-sidebar"
  | "prev-session"
  | "next-session"
  | "panel-changes"
  | "panel-files"
  | "panel-browser"
  | "panel-terminal"
  | "escape";

/**
 * Satu-satunya sumber teks pintasan alat panel. Hanya alat di sini yang
 * punya pintasan; nilai `mac` dipakai di macOS, `other` di Windows/Linux.
 */
export const PANEL_TAB_SHORTCUTS: Partial<
  Record<PanelTab, { mac: string; other: string }>
> = {
  changes: { mac: "⇧⌘D", other: "Ctrl+Shift+D" },
  files: { mac: "⇧⌘F", other: "Ctrl+Shift+F" },
  browser: { mac: "⇧⌘B", other: "Ctrl+Shift+B" },
  terminal: { mac: "⌘J", other: "Ctrl+J" },
};

/** Deteksi platform dengan aman untuk tes dan render tanpa DOM. */
export function isMacPlatform(): boolean {
  try {
    const platform = (globalThis.navigator as { platform?: string } | undefined)?.platform ?? "";
    return /Mac|iPhone|iPad|iPod/i.test(platform);
  } catch {
    return false;
  }
}

/** Teks pintasan sebuah alat panel menurut platform; tak berpintasan = undefined. */
export function panelTabShortcut(
  tab: PanelTab,
  mac: boolean = isMacPlatform(),
): string | undefined {
  const entry = PANEL_TAB_SHORTCUTS[tab];
  if (entry === undefined) return undefined;
  return mac ? entry.mac : entry.other;
}

export const SHORTCUT_LIST: readonly { label: string; keys: string }[] = [
  { label: "Palette perintah", keys: "Ctrl K / ⌘K" },
  { label: "Bantuan pintasan", keys: "?" },
  { label: "Cari sesi atau isi chat", keys: "/" },
  { label: "Sesi baru", keys: "n" },
  { label: "Buka yang perlu perhatian", keys: "a" },
  { label: "Tampilkan/sembunyikan panel", keys: "p" },
  { label: "Sembunyikan/tampilkan sidebar", keys: "Ctrl B / ⌘B" },
  { label: "Sesi sebelumnya", keys: "Alt ↑" },
  { label: "Sesi berikutnya", keys: "Alt ↓" },
  { label: "Buka panel: Perubahan", keys: "Ctrl+Shift+D / ⇧⌘D" },
  { label: "Buka panel: Berkas", keys: "Ctrl+Shift+F / ⇧⌘F" },
  { label: "Buka panel: Browser", keys: "Ctrl+Shift+B / ⇧⌘B" },
  { label: "Buka panel: Terminal", keys: "Ctrl+J / ⌘J" },
  { label: "Tutup overlay", keys: "Esc" },
  { label: "Kanvas desain: alat Pilih", keys: "V" },
  { label: "Kanvas desain: alat Geser", keys: "H" },
  { label: "Kanvas desain: alat Pratinjau", keys: "P" },
  { label: "Kanvas desain: zoom 100%", keys: "0" },
  { label: "Kanvas desain: muat semua", keys: "1" },
  { label: "Kanvas desain: perbesar/perkecil", keys: "+ / −" },
  { label: "Kanvas desain: geser sementara", keys: "Space" },
  { label: "Kanvas desain: keluar mode lebar", keys: "Esc" },
];

interface ElementLike {
  tagName?: string;
  isContentEditable?: boolean;
  closest?: (selector: string) => unknown;
}

/** Klasifikasi target agar pintasan tidak mencuri ketikan di kolom teks. */
export function targetKindOf(target: unknown): TargetKind {
  if (target === null || target === undefined || typeof target !== "object") return "other";
  const element = target as ElementLike;
  const tag = (element.tagName ?? "").toUpperCase();
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return "input";
  if (element.isContentEditable === true) return "input";
  if (typeof element.closest === "function" && element.closest("[contenteditable]") !== null) {
    return "input";
  }
  return "other";
}

/**
 * Pintasan alat panel. `⌘`/Ctrl setara; Shift membedakan Perubahan, Berkas,
 * dan Browser, sedangkan Ctrl+J (tanpa Shift) membuka Terminal. Alt selalu
 * menolak agar tidak bertabrakan dengan pintasan lain.
 */
function matchPanelShortcut(event: KeyEventLike): ShortcutAction | undefined {
  if (!event.ctrlKey && !event.metaKey) return undefined;
  if (event.altKey) return undefined;
  const key = event.key.toLowerCase();
  if (event.shiftKey) {
    if (key === "d") return "panel-changes";
    if (key === "f") return "panel-files";
    if (key === "b") return "panel-browser";
    return undefined;
  }
  return key === "j" ? "panel-terminal" : undefined;
}

/** Pintasan yang tetap berlaku saat fokus berada di input. */
function matchInInput(event: KeyEventLike): ShortcutAction | undefined {
  if (event.ctrlKey || event.metaKey) {
    const panel = matchPanelShortcut(event);
    if (panel !== undefined) return panel;
    if (event.altKey || event.shiftKey) return undefined;
    const key = event.key.toLowerCase();
    if (key === "k") return "palette";
    return key === "b" ? "toggle-sidebar" : undefined;
  }
  if (event.altKey && !event.shiftKey) {
    if (event.key === "ArrowUp") return "prev-session";
    if (event.key === "ArrowDown") return "next-session";
  }
  return undefined;
}

export function matchShortcut(event: KeyEventLike): ShortcutAction | undefined {
  if (event.isComposing === true) return undefined;

  const targetKind = event.targetKind ?? "other";
  const base = { ctrlKey: event.ctrlKey, metaKey: event.metaKey, altKey: event.altKey };

  if (targetKind === "input") {
    return matchInInput(event);
  }

  // Ctrl/Cmd+K di luar input; modifier lain di luar itu tidak sah.
  if (base.ctrlKey || base.metaKey) {
    const panel = matchPanelShortcut(event);
    if (panel !== undefined) return panel;
    if (base.altKey || event.shiftKey) return undefined;
    const key = event.key.toLowerCase();
    if (key === "k") return "palette";
    return key === "b" ? "toggle-sidebar" : undefined;
  }

  if (base.altKey) {
    if (event.shiftKey) return undefined;
    if (event.key === "ArrowUp") return "prev-session";
    if (event.key === "ArrowDown") return "next-session";
    return undefined;
  }

  if (event.shiftKey) {
    // Beberapa tata letak mengirim "/" + Shift untuk "?".
    return event.key === "?" || event.key === "/" ? "help" : undefined;
  }

  switch (event.key) {
    case "?":
      return "help";
    case "/":
      return "search";
    case "n":
    case "N":
      return "new-session";
    case "a":
    case "A":
      return "attention";
    case "p":
    case "P":
      return "toggle-panel";
    case "Escape":
      return "escape";
    default:
      return undefined;
  }
}

export type SessionDirection = "prev" | "next";

/**
 * Sesi tetangga pada daftar berurutan; berhenti di ujung (tanpa melingkar).
 * `undefined` bila tidak ada tujuan atau `currentId` tidak ada di daftar.
 */
export function adjacentSession(
  ids: readonly string[],
  currentId: string | undefined,
  dir: SessionDirection,
): string | undefined {
  if (ids.length === 0) return undefined;
  const index = currentId === undefined ? -1 : ids.indexOf(currentId);
  if (index === -1) return undefined;
  const next = index + (dir === "next" ? 1 : -1);
  if (next < 0 || next >= ids.length) return undefined;
  return ids[next];
}
