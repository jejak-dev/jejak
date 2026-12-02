import { describe, expect, test } from "bun:test";
import { launcherItems } from "../src/client/lib/panel-launcher";
import { PANEL_RAIL_GROUPS } from "../src/client/lib/panel-rail";

describe("launcherItems", () => {
  test("urutan mengikuti kelompok rel ikon", () => {
    const tools = launcherItems(PANEL_RAIL_GROUPS, undefined, true);
    const urutan = PANEL_RAIL_GROUPS.flatMap((group) => group.tabs.map((tab) => tab.id));
    expect(tools.map((tool) => tool.id)).toEqual(urutan);
    expect(tools[0]).toEqual({
      id: "changes",
      label: "Perubahan",
      icon: "diff",
      keys: "⇧⌘D",
    });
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
