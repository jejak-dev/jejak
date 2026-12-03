import { describe, expect, test } from "bun:test";
import { launcherItems } from "../src/client/lib/panel-launcher";
import type { PanelTab } from "../src/client/lib/panel-prefs";
import { PANEL_RAIL_GROUPS } from "../src/client/lib/panel-rail";

const inti: PanelTab[] = ["changes", "browser", "files", "terminal", "tasks"];

describe("launcherItems", () => {
  test("lima alat inti di depan, sisanya mengikuti kelompok rel ikon", () => {
    const tools = launcherItems(PANEL_RAIL_GROUPS, undefined, true);
    const rel = PANEL_RAIL_GROUPS.flatMap((group) => group.tabs.map((tab) => tab.id));
    expect(tools.map((tool) => tool.id)).toEqual([
      ...inti,
      ...rel.filter((id) => !inti.includes(id)),
    ]);
    expect(tools).toHaveLength(rel.length);
    expect(tools[0]).toEqual({
      id: "changes",
      label: "Perubahan",
      icon: "diff",
      keys: "⇧⌘D",
    });
  });

  test("alat yang tidak ada di groups tidak dimunculkan", () => {
    const groups = PANEL_RAIL_GROUPS.map((group) => ({
      ...group,
      tabs: group.tabs.filter((tab) => tab.id !== "browser"),
    }));
    const tools = launcherItems(groups, undefined, true);
    expect(tools.map((tool) => tool.id)).not.toContain("browser");
    expect(tools.slice(0, 4).map((tool) => tool.id)).toEqual([
      "changes",
      "files",
      "terminal",
      "tasks",
    ]);
  });

  test("hitungan hanya tampil bila lebih dari nol", () => {
    const tools = launcherItems(
      PANEL_RAIL_GROUPS,
      (id) => (id === "changes" ? 3 : id === "git" ? 0 : undefined),
      true,
    );
    expect(tools.find((tool) => tool.id === "changes")?.count).toBe(3);
    expect(tools.find((tool) => tool.id === "git")?.count).toBeUndefined();
    expect(tools.find((tool) => tool.id === "wiki")?.count).toBeUndefined();
  });

  test("keys mengikuti platform dan hanya untuk alat berpintasan", () => {
    const mac = launcherItems(PANEL_RAIL_GROUPS, undefined, true);
    const other = launcherItems(PANEL_RAIL_GROUPS, undefined, false);
    expect(mac.find((tool) => tool.id === "changes")?.keys).toBe("⇧⌘D");
    expect(mac.find((tool) => tool.id === "terminal")?.keys).toBe("⌘J");
    expect(other.find((tool) => tool.id === "changes")?.keys).toBe("Ctrl+Shift+D");
    expect(other.find((tool) => tool.id === "terminal")?.keys).toBe("Ctrl+J");
    expect(mac.find((tool) => tool.id === "git")?.keys).toBeUndefined();
    expect(other.find((tool) => tool.id === "wiki")?.keys).toBeUndefined();
  });
});
