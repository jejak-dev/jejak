import { describe, expect, test } from "bun:test";
import { Fragment, type ComponentChild, type VNode } from "preact";
import { SelectionToolbarView } from "../src/client/components/SelectionToolbar";
import type { SelectionFormat } from "../src/client/lib/selection-format";

function textOf(node: ComponentChild): string {
  if (node === null || node === undefined || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join("");
  const vnode = node as VNode;
  if (vnode.type === Fragment) return textOf(vnode.props.children as ComponentChild);
  if (typeof vnode.type === "function") return "";
  return textOf(vnode.props.children as ComponentChild);
}

function findNodes(node: ComponentChild, predicate: (vnode: VNode) => boolean): VNode[] {
  if (node === null || node === undefined || typeof node === "boolean") return [];
  if (typeof node === "string" || typeof node === "number") return [];
  if (Array.isArray(node)) return node.flatMap((child) => findNodes(child, predicate));
  const vnode = node as VNode;
  if (vnode.type === Fragment) return findNodes(vnode.props.children as ComponentChild, predicate);
  if (typeof vnode.type === "function") return [];
  const self = predicate(vnode) ? [vnode] : [];
  return self.concat(findNodes(vnode.props.children as ComponentChild, predicate));
}

function byTag(node: ComponentChild, tag: string): VNode[] {
  return findNodes(node, (vnode) => vnode.type === tag);
}

function propsOf(vnode: VNode): Record<string, unknown> {
  return (vnode.props ?? {}) as Record<string, unknown>;
}

describe("bilah teks terpilih: tombol salin", () => {
  const base = { aside: true, dictation: false, onPick: () => {} };

  test("memuat tombol Salin MD dan Salin WA setelah Kutip", () => {
    const tree = SelectionToolbarView({ ...base, onCopy: () => {} });
    const buttons = byTag(tree, "button");
    const labels = buttons.map((button) => textOf(button.props.children as ComponentChild));
    expect(labels).toEqual(["Tanyakan di chat sampingan", "Kutip", "Salin MD", "Salin WA"]);

    const titles = buttons.map((button) => propsOf(button)["title"]);
    expect(titles).toContain("Salin sebagai Markdown");
    expect(titles).toContain("Salin dengan format WhatsApp");
  });

  test("label salin memakai aria-live dan menampilkan umpan balik", () => {
    const tree = SelectionToolbarView({
      ...base,
      copyFeedback: { format: "markdown", message: "Disalin" },
    });
    const live = findNodes(tree, (vnode) => propsOf(vnode)["aria-live"] === "polite");
    expect(live.map((vnode) => textOf(vnode.props.children as ComponentChild))).toEqual([
      "Disalin",
      "Salin WA",
    ]);

    const failed = SelectionToolbarView({
      ...base,
      copyFeedback: { format: "whatsapp", message: "Gagal menyalin" },
    });
    const failedLive = findNodes(failed, (vnode) => propsOf(vnode)["aria-live"] === "polite");
    expect(failedLive.map((vnode) => textOf(vnode.props.children as ComponentChild))).toEqual([
      "Salin MD",
      "Gagal menyalin",
    ]);
  });

  test("klik memanggil onCopy dengan format yang sesuai", () => {
    const calls: SelectionFormat[] = [];
    const tree = SelectionToolbarView({
      ...base,
      onCopy: (format) => {
        calls.push(format);
      },
    });
    const buttons = byTag(tree, "button");
    const md = buttons.find((button) => propsOf(button)["title"] === "Salin sebagai Markdown");
    const wa = buttons.find((button) => propsOf(button)["title"] === "Salin dengan format WhatsApp");
    expect(md).toBeDefined();
    expect(wa).toBeDefined();
    (propsOf(md!)["onClick"] as () => void)();
    (propsOf(wa!)["onClick"] as () => void)();
    expect(calls).toEqual(["markdown", "whatsapp"]);
  });
});
