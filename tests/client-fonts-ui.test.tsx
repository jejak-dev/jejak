import { afterEach, describe, expect, test } from "bun:test";
import { AppearanceSettingsView } from "../src/client/components/AppearanceSettings";
import type { FontPrefs } from "../src/client/lib/fonts";
import { findAll, find, installDom, mount } from "./helpers/dom";

const cleanups: (() => void)[] = [];

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

const BASE: FontPrefs = {
  ui: { id: "inter" },
  reading: { id: "default" },
  code: { id: "default" },
};

function view(fonts: FontPrefs) {
  return (
    <AppearanceSettingsView
      theme="system"
      palette="jejak"
      surface="classic"
      dark={false}
      fonts={fonts}
      onThemeChange={() => {}}
      onPaletteChange={() => {}}
      onSurfaceChange={() => {}}
      onFontChange={() => {}}
    />
  );
}

describe("Pengaturan > Tampilan: Font", () => {
  test("tiga dropdown font dan tanpa input kustom secara bawaan", () => {
    cleanups.push(installDom());
    const root = mount(view(BASE));
    const dropdowns = findAll(
      root,
      (node) => node.getAttribute("class")?.split(" ").includes("jk-select") === true,
    );
    expect(dropdowns).toHaveLength(3);
    const inputs = findAll(root, (node) => node.localName === "input");
    expect(inputs).toHaveLength(0);
    const titles = findAll(root, (node) => node.localName === "h3").map(
      (node) => node.textContent,
    );
    expect(titles).toContain("Font");
  });

  test("input kustom hanya tampil pada slot yang memilih Kustom", () => {
    cleanups.push(installDom());
    const root = mount(
      view({
        ui: { id: "default" },
        reading: { id: "custom", name: "Georgia" },
        code: { id: "default" },
      }),
    );
    const inputs = findAll(root, (node) => node.localName === "input");
    expect(inputs).toHaveLength(1);
    expect(inputs[0]?.getAttribute("aria-label")).toBe(
      "Nama font yang terpasang di perangkat",
    );
    expect(find(root, (node) => node.textContent === "Bawaan")).toBeDefined();
  });
});
