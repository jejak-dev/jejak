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

/**
 * Susun daftar alat untuk peluncur: urutan mengikuti kelompok rel ikon,
 * lencana hanya muncul bila jumlahnya lebih dari nol, dan teks pintasan hanya
 * untuk alat yang punya pintasan. `mac` memaksa platform demi tes.
 */
export function launcherItems(
  groups: readonly LauncherGroup[],
  countFor?: (id: PanelTab) => number | undefined,
  mac?: boolean,
): LauncherTool[] {
  const tools: LauncherTool[] = [];
  for (const group of groups) {
    for (const tab of group.tabs) {
      const tool: LauncherTool = { id: tab.id, label: tab.label, icon: tab.icon };
      const count = countFor?.(tab.id);
      if (count !== undefined && count > 0) tool.count = count;
      const keys = panelTabShortcut(tab.id, mac);
      if (keys !== undefined) tool.keys = keys;
      tools.push(tool);
    }
  }
  return tools;
}
