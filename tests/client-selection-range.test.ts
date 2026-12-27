import { describe, expect, test } from "bun:test";
import { formatSelectionRange } from "../src/client/lib/selection-format";

/** DOM tiruan seperlunya untuk jalur Range (leluhur, klon dangkal, atribut). */
class Node_ {
  parentNode: Node_ | null = null;
  childNodes: Node_[] = [];
  attrs = new Map<string, string>();

  constructor(
    readonly nodeType: number,
    readonly nodeName: string,
    private readonly data = "",
  ) {}

  get tagName(): string {
    return this.nodeName;
  }
  get children(): Node_[] {
    return this.childNodes.filter((child) => child.nodeType === 1);
  }
  get parentElement(): Node_ | null {
    return this.parentNode;
  }
  get textContent(): string {
    return this.nodeType === 3 ? this.data : this.childNodes.map((c) => c.textContent).join("");
  }
  appendChild(child: Node_): Node_ {
    if (child.nodeType === 11) {
      for (const item of [...child.childNodes]) this.appendChild(item);
      return child;
    }
    child.parentNode = this;
    this.childNodes.push(child);
    return child;
  }
  getAttribute(name: string): string | null {
    return this.attrs.get(name) ?? null;
  }
  setAttribute(name: string, value: string): void {
    this.attrs.set(name, value);
  }
  removeAttribute(name: string): void {
    this.attrs.delete(name);
  }
  cloneNode(deep: boolean): Node_ {
    const copy = new Node_(this.nodeType, this.nodeName, this.data);
    copy.attrs = new Map(this.attrs);
    if (deep) for (const child of this.childNodes) copy.appendChild(child.cloneNode(true));
    return copy;
  }
  contains(other: Node_ | null): boolean {
    for (let node = other; node !== null; node = node.parentNode) if (node === this) return true;
    return false;
  }
  querySelector(): null {
    return null;
  }
}

const el = (tag: string, ...children: Node_[]): Node_ => {
  const node = new Node_(1, tag);
  for (const child of children) node.appendChild(child);
  return node;
};
const text = (value: string): Node_ => new Node_(3, "#text", value);

function range(start: Node_, common: Node_, picked: Node_[]): Range {
  return {
    startContainer: start,
    startOffset: 0,
    commonAncestorContainer: common,
    cloneContents: () => {
      const fragment = new Node_(11, "#document-fragment");
      for (const node of picked) fragment.appendChild(node.cloneNode(true));
      return fragment;
    },
  } as unknown as Range;
}

function withDocument<T>(run: () => T): T {
  const globals = globalThis as Record<string, unknown>;
  const before = globals.document;
  globals.document = { createElement: (tag: string) => el(tag.toUpperCase()) };
  try {
    return run();
  } finally {
    globals.document = before;
  }
}

describe("salin dari Range", () => {
  const word = text("belum di-commit");
  const second = el("LI", text("kedua "), el("STRONG", word));
  const third = el("LI", text("ketiga"));
  const list = el("OL", el("LI", text("pertama")), second, third);
  const container = el("DIV", list);
  const boundary = container as unknown as Element;

  test("blok mulai dari butir ke-2 tetap bernomor 2, atribut asli dipulihkan", () => {
    const result = withDocument(() =>
      formatSelectionRange(range(second, list, [second, third]), boundary, "whatsapp"),
    );
    expect(result).toBe("2. kedua *belum di-commit*\n3. ketiga");
    expect(list.getAttribute("start")).toBeNull();
  });

  test("kata di dalam satu butir tidak mendapat nomor daftar", () => {
    const result = withDocument(() =>
      formatSelectionRange(range(word, word, [text("belum")]), boundary, "whatsapp"),
    );
    expect(result).toBe("*belum*");
  });
});
