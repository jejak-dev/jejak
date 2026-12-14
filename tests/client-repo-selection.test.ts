import { describe, expect, test } from "bun:test";
import type { ComponentChild, VNode } from "preact";
import type { SessionRepoSummary } from "../src/client/lib/api";
import { DetailDialog } from "../src/client/components/DetailDialog";
import {
  RepoSelectionDialogView,
  type RepoSelectionDialogViewProps,
} from "../src/client/components/RepoSelectionDialog";

const NOOP = (): void => {};

const SAMPLE_REPOS: SessionRepoSummary[] = [
  {
    name: "siakad-terintegrasi",
    primary: true,
    missing: false,
    shown: true,
    isNew: false,
    files: 0,
  },
  {
    name: "pmb",
    primary: false,
    missing: false,
    shown: true,
    isNew: false,
    files: 3,
  },
  {
    name: "lppm",
    primary: false,
    missing: false,
    shown: false,
    isNew: true,
  },
];

function render(overrides: Partial<RepoSelectionDialogViewProps> = {}): VNode | null {
  return RepoSelectionDialogView({
    open: true,
    repos: SAMPLE_REPOS,
    selected: new Set(["siakad-terintegrasi", "pmb"]),
    truncated: false,
    saving: false,
    onToggle: NOOP,
    onSelectAll: NOOP,
    onClearAll: NOOP,
    onSave: NOOP,
    onShowAll: NOOP,
    onClose: NOOP,
    ...overrides,
  }) as VNode | null;
}

function find(node: ComponentChild, predicate: (vnode: VNode) => boolean): VNode[] {
  if (node === null || node === undefined || typeof node === "boolean") return [];
  if (typeof node === "string" || typeof node === "number") return [];
  if (Array.isArray(node)) return node.flatMap((child) => find(child, predicate));
  const vnode = node as VNode;
  const self = predicate(vnode) ? [vnode] : [];
  return self.concat(find(vnode.props.children as ComponentChild, predicate));
}

function textOf(node: ComponentChild): string {
  if (node === null || node === undefined || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join("");
  return textOf((node as VNode).props.children as ComponentChild);
}

const props = (vnode: VNode | undefined): Record<string, unknown> =>
  (vnode?.props ?? {}) as Record<string, unknown>;

describe("RepoSelectionDialogView", () => {
  test("tidak merender apa pun saat tertutup", () => {
    expect(render({ open: false })).toBeNull();
  });

  test("membungkus isi dengan DetailDialog berjudul 'Repo yang ditampilkan' dan menampilkan checkbox, label utama, baru, serta angka berkas", () => {
    const root = render();
    expect(root?.type as unknown).toBe(DetailDialog);
    expect(props(root ?? undefined)["title"]).toBe("Repo yang ditampilkan");

    const checkboxes = find(root, (v) => v.type === "input" && props(v)["type"] === "checkbox");
    expect(checkboxes).toHaveLength(3);
    expect(checkboxes.map((box) => props(box)["checked"])).toEqual([true, true, false]);

    const items = find(root, (v) => v.type === "label");
    expect(items).toHaveLength(3);
    expect(textOf(items[0])).toContain("siakad-terintegrasi");
    expect(textOf(items[0])).toContain("(utama)");
    expect(textOf(items[0])).toContain("bersih");
    expect(textOf(items[1])).toContain("pmb");
    expect(textOf(items[1])).toContain("3 berkas");
    expect(textOf(items[2])).toContain("lppm");
    expect(textOf(items[2])).toContain("baru");
    expect(textOf(items[2])).not.toContain("berkas");
    expect(textOf(items[2])).not.toContain("bersih");
  });

  test("tombol Pilih semua, Kosongkan, Simpan, Tampilkan semua, Batal, dan checkbox memanggil callback masing-masing", () => {
    const events: string[] = [];
    const root = render({
      onToggle: (name) => events.push(`toggle:${name}`),
      onSelectAll: () => events.push("all"),
      onClearAll: () => events.push("clear"),
      onSave: () => events.push("save"),
      onShowAll: () => events.push("show-all"),
      onClose: () => events.push("close"),
    });

    const buttons = find(root, (v) => v.type === "button");
    const byLabel = (label: string) => buttons.find((btn) => textOf(btn) === label);

    expect(props(byLabel("Pilih semua"))["class"]).toBe("jk-link-btn");
    expect(props(byLabel("Kosongkan"))["class"]).toBe("jk-link-btn");
    expect(props(byLabel("Simpan"))["class"]).toBe("jk-button jk-button-primary");
    expect(props(byLabel("Simpan"))["disabled"]).toBe(false);

    (props(byLabel("Pilih semua"))["onClick"] as () => void)();
    (props(byLabel("Kosongkan"))["onClick"] as () => void)();
    (props(byLabel("Simpan"))["onClick"] as () => void)();
    (props(byLabel("Tampilkan semua"))["onClick"] as () => void)();
    (props(byLabel("Batal"))["onClick"] as () => void)();

    const boxes = find(root, (v) => v.type === "input" && props(v)["type"] === "checkbox");
    (props(boxes[2])["onChange"] as () => void)();

    expect(events).toEqual(["all", "clear", "save", "show-all", "close", "toggle:lppm"]);
  });

  test("tombol Simpan nonaktif bila 0 repo tercentang", () => {
    const root = render({ selected: new Set() });
    const simpan = find(root, (v) => v.type === "button" && textOf(v) === "Simpan")[0];
    expect(props(simpan)["disabled"]).toBe(true);
  });

  test("catatan truncated hanya tampil saat truncated true", () => {
    const normal = render({ truncated: false });
    expect(textOf(normal)).not.toContain("Folder ini besar");

    const cut = render({ truncated: true });
    expect(textOf(cut)).toContain(
      "Folder ini besar; pemindaian berhenti lebih awal sehingga sebagian repo mungkin tidak terdaftar.",
    );
  });

  test("saat menyimpan semua tombol dan checkbox nonaktif serta galat tampil di jk-error-line", () => {
    const root = render({ saving: true, error: "Repo tidak dikenal." });
    expect(props(root ?? undefined)["busy"]).toBe(true);

    const buttons = find(root, (v) => v.type === "button");
    expect(buttons.length).toBeGreaterThan(0);
    expect(buttons.every((btn) => props(btn)["disabled"] === true)).toBe(true);

    const boxes = find(root, (v) => v.type === "input" && props(v)["type"] === "checkbox");
    expect(boxes.every((box) => props(box)["disabled"] === true)).toBe(true);

    const err = find(root, (v) => props(v)["class"] === "jk-error-line")[0];
    expect(props(err)["role"]).toBe("alert");
    expect(textOf(err)).toBe("Repo tidak dikenal.");
  });
});
