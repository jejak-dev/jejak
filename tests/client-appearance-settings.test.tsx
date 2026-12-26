import { afterEach, describe, expect, test } from "bun:test";
import { AppearanceSettings, AppearanceSettingsView } from "../src/client/components/AppearanceSettings";
import {
  fakeDocument,
  findAll,
  findByAttr,
  fire,
  flushEffects,
  installDom,
  mount,
} from "./helpers/dom";

const cleanups: (() => void)[] = [];

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  fakeDocument.documentElement.removeAttribute("data-palette");
  fakeDocument.documentElement.removeAttribute("data-theme");
});

describe("AppearanceSettings", () => {
  test("render mode dan 13 palet dengan role radiogroup + aria-checked", () => {
    cleanups.push(installDom());
    const root = mount(
      <AppearanceSettingsView
        theme="system"
        palette="nord"
        dark={false}
        onThemeChange={() => {}}
        onPaletteChange={() => {}}
      />,
    );
    const groups = findAll(root, (node) => node.getAttribute("role") === "radiogroup");
    expect(groups.length).toBe(2);
    const pilihan = findAll(root, (node) => node.getAttribute("role") === "radio" && node.getAttribute("data-palette-option") !== null);
    expect(pilihan).toHaveLength(13);
    const nord = findByAttr(root, "data-palette-option", "nord")!;
    expect(nord.getAttribute("aria-checked")).toBe("true");
    const jejak = findByAttr(root, "data-palette-option", "jejak")!;
    expect(jejak.getAttribute("aria-checked")).toBe("false");
    const mode = findByAttr(root, "data-theme-option", "system")!;
    expect(mode.getAttribute("aria-checked")).toBe("true");
  });

  test("klik palet dan mode mengganti pilihan dan memasang atribut DOM", async () => {
    cleanups.push(installDom());
    const root = mount(<AppearanceSettings />);
    await flushEffects();

    const nord = findByAttr(root, "data-palette-option", "nord")!;
    fire(nord, "click");
    await flushEffects();
    expect(fakeDocument.documentElement.getAttribute("data-palette")).toBe("nord");
    expect(findByAttr(root, "data-palette-option", "nord")!.getAttribute("aria-checked")).toBe("true");

    const gelap = findByAttr(root, "data-theme-option", "dark")!;
    fire(gelap, "click");
    await flushEffects();
    expect(fakeDocument.documentElement.getAttribute("data-theme")).toBe("dark");

    const sistem = findByAttr(root, "data-theme-option", "system")!;
    fire(sistem, "keydown", { key: "ArrowRight" });
    await flushEffects();
    expect(fakeDocument.documentElement.getAttribute("data-theme")).toBe("light");

    const terang = findByAttr(root, "data-palette-option", "jejak")!;
    fire(terang, "click");
    await flushEffects();
    expect(fakeDocument.documentElement.getAttribute("data-palette")).toBeNull();
  });
});
