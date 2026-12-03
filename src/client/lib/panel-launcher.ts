import type { IconName } from "../components/Icon";
import type { PanelTab } from "./panel-prefs";
import type { PanelRailGroup } from "./panel-rail";
import { panelTabShortcut } from "./shortcuts";

/** Satu baris peluncur panel: alat, lencana jumlah, dan teks pintasan. */
export interface LauncherTool {
  id: PanelTab;
  label: string;
  icon: IconName;
  count?: number;
  keys?: string;
}

/** Sumber baris peluncur; cukup memuat daftar tab per kelompok rel. */
export type LauncherGroup = Pick<PanelRailGroup, "tabs">;

/** Alat yang selalu tampil paling atas, berurutan, bila ada di kelompok. */
export const LAUNCHER_FIRST: readonly PanelTab[] = [
  "changes",
  "browser",
  "files",
  "terminal",
  "tasks",
];

/**
 * Susun daftar alat untuk peluncur: alat inti (`LAUNCHER_FIRST`) lebih dulu,
 * sisanya mengikuti kelompok rel ikon. Lencana hanya muncul bila jumlahnya
 * lebih dari nol, dan teks pintasan hanya untuk alat yang punya pintasan.
 * Alat yang tidak ada di `groups` tidak dimunculkan. `mac` memaksa platform
 * demi tes.
 */
export function launcherItems(
  groups: readonly LauncherGroup[],
  countFor?: (id: PanelTab) => number | undefined,
  mac?: boolean,
): LauncherTool[] {
  const byId = new Map<PanelTab, LauncherTool>();
  const order: PanelTab[] = [];
  for (const group of groups) {
    for (const tab of group.tabs) {
      if (byId.has(tab.id)) continue;
      const tool: LauncherTool = { id: tab.id, label: tab.label, icon: tab.icon };
      const count = countFor?.(tab.id);
      if (count !== undefined && count > 0) tool.count = count;
      const keys = panelTabShortcut(tab.id, mac);
      if (keys !== undefined) tool.keys = keys;
      byId.set(tab.id, tool);
      order.push(tab.id);
    }
  }
  const first = LAUNCHER_FIRST.filter((id) => byId.has(id));
  const firstSet = new Set<PanelTab>(first);
  const rest = order.filter((id) => !firstSet.has(id));
  return [...first, ...rest].map((id) => byId.get(id) as LauncherTool);
}
