import { afterEach, describe, expect, test } from "bun:test";
import { h } from "preact";
import {
  Dropdown,
  type DropdownSection,
  filterDropdownOptions,
  SEARCH_MIN_OPTIONS,
} from "../src/client/components/Dropdown";
import {
  activeElement,
  find,
  findAll,
  fire,
  flushEffects,
  installDom,
  mount,
  type FakeNode,
} from "./helpers/dom";

const MODELS = [
  "deepseek-v4-1-flash",
  "deepseek-v4-1-pro",
  "minimax-m3",
  "minimax-m3-1-flash",
  "nemotron-3-super-120b-a12b",
  "qwen3-8-flash",
  "qwen3-8-max",
  "veo-3.1-lite",
  "whisper-large-v3-turbo",
].map((id) => ({ value: id, label: id }));

describe("filterDropdownOptions", () => {
  test("kueri kosong mengembalikan semua pilihan", () => {
    expect(filterDropdownOptions(MODELS, "  ")).toEqual(MODELS);
  });

  test("tiap kata harus cocok, tanpa beda huruf besar", () => {
    expect(filterDropdownOptions(MODELS, "FLASH qwen").map((o) => o.value)).toEqual(["qwen3-8-flash"]);
    expect(filterDropdownOptions(MODELS, "flash").map((o) => o.value)).toEqual([
      "deepseek-v4-1-flash",
      "minimax-m3-1-flash",
      "qwen3-8-flash",
    ]);
  });

  test("nilai ikut dicari walau labelnya berbeda", () => {
    const options = [{ value: "claude-x", label: "Model bawaan" }];
    expect(filterDropdownOptions(options, "claude")).toEqual(options);
  });
});

describe("Dropdown dengan kolom cari", () => {
  let bersihkan: (() => void) | undefined;
  afterEach(() => {
    bersihkan?.();
    bersihkan = undefined;
  });

  const itemLabels = (root: FakeNode): string[] =>
    findAll(root, (node) => node.getAttribute("role") === "menuitemradio").map((node) =>
      textOf(node),
    );

  function textOf(node: FakeNode): string {
    if (node.nodeType === 3) return node.data;
    return node.childNodes.map(textOf).join("");
  }

  function buka(sections: DropdownSection[]): FakeNode {
    bersihkan = installDom();
    const root = mount(h(Dropdown, { label: "Model", ariaLabel: "Model", sections }));
    fire(find(root, (node) => node.getAttribute("aria-label") === "Model" && node.localName === "button")!, "click");
    return root;
  }

  const searchInput = (root: FakeNode): FakeNode | undefined =>
    find(root, (node) => node.getAttribute("aria-label") === "Cari model");

  test("daftar model panjang memunculkan kolom cari yang menyaring", async () => {
    const dipilih: string[] = [];
    expect(MODELS.length).toBeGreaterThan(SEARCH_MIN_OPTIONS);
    const root = buka([
      { title: "Model", options: MODELS, searchable: true, onSelect: (v) => dipilih.push(v) },
      { title: "Provider", options: [{ value: "kenari", label: "Kenari" }], onSelect: () => {} },
    ]);
    await flushEffects();
    const input = searchInput(root);
    expect(input).toBeDefined();
    // Menu baru dibuka: kolom cari langsung terfokus.
    expect(activeElement()).toBe(input!);

    (input as unknown as { value: string }).value = "qwen";
    fire(input!, "input");
    await flushEffects();
    // Bagian yang tak bisa dicari (Provider) tetap tampil utuh.
    expect(itemLabels(root)).toEqual(["qwen3-8-flash", "qwen3-8-max", "Kenari"]);

    fire(input!, "keydown", { key: "Enter" });
    await flushEffects();
    expect(dipilih).toEqual(["qwen3-8-flash"]);
  });

  test("kueri tanpa hasil memberi tahu", async () => {
    const root = buka([{ options: MODELS, searchable: true, onSelect: () => {} }]);
    await flushEffects();
    const input = searchInput(root)!;
    (input as unknown as { value: string }).value = "tidakada";
    fire(input, "input");
    await flushEffects();
    expect(itemLabels(root)).toEqual([]);
    expect(textOf(root)).toContain("Tidak ada yang cocok.");
  });

  test("daftar pendek tidak diberi kolom cari", async () => {
    const root = buka([{ options: MODELS.slice(0, 3), searchable: true, onSelect: () => {} }]);
    await flushEffects();
    expect(searchInput(root)).toBeUndefined();
    expect(itemLabels(root)).toHaveLength(3);
  });
});
