import { describe, expect, test } from "bun:test";
import { readPanelTabPreference, writePanelPrefs } from "../src/client/lib/panel-prefs";

describe("writePanelPrefs tanpa tab", () => {
  test("menulis open saja tidak menyisipkan tab bawaan", () => {
    const store = new Map<string, string>();
    const original = globalThis.localStorage;
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: {
        getItem: (key: string) => store.get(key) ?? null,
        setItem: (key: string, value: string) => void store.set(key, value),
      },
    });
    try {
      writePanelPrefs({ open: true });
      expect(JSON.parse(store.get("jejak.panel") ?? "{}")).toEqual({ open: true });
      expect(readPanelTabPreference()).toBeUndefined();
      writePanelPrefs({ tab: "files" });
      expect(readPanelTabPreference()).toBe("files");
    } finally {
      Object.defineProperty(globalThis, "localStorage", { configurable: true, value: original });
    }
  });
});
