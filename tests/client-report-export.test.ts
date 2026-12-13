import { describe, expect, test } from "bun:test";
import type { ComponentChild, VNode } from "preact";
import {
  ReportExportDialogView,
  type ReportExportDialogViewProps,
} from "../src/client/components/ReportExportDialog";
import {
  MR_SECTION_IDS,
  REPORT_SECTION_IDS,
  REPORT_SECTION_LABELS,
  orderedSections,
  type ReportSectionId,
} from "../src/client/lib/report";
import { MR_SECTIONS, REPORT_SECTIONS } from "../src/server/report/markdown";

const NOOP = (): void => {};

function render(overrides: Partial<ReportExportDialogViewProps> = {}): VNode | null {
  return ReportExportDialogView({
    open: true,
    onClose: NOOP,
    sessionId: "s_1",
    sections: [...MR_SECTION_IDS],
    onSelectAll: NOOP,
    onSelectMr: NOOP,
    onToggleSection: NOOP,
    markdown: "# Laporan sesi: Demo\n",
    loading: false,
    copied: false,
    onCopy: NOOP,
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
  const vnode = node as VNode;
  return textOf(vnode.props.children as ComponentChild);
}

const props = (vnode: VNode | undefined): Record<string, unknown> =>
  (vnode?.props ?? {}) as Record<string, unknown>;

describe("daftar bagian laporan klien sinkron dengan server", () => {
  test("REPORT_SECTION_IDS dan MR_SECTION_IDS sama persis urutannya dengan server", () => {
    expect([...REPORT_SECTION_IDS]).toEqual([...REPORT_SECTIONS]);
    expect([...MR_SECTION_IDS]).toEqual([...MR_SECTIONS]);
  });

  test("orderedSections mengurutkan sesuai REPORT_SECTION_IDS dan membuang duplikat", () => {
    expect(orderedSections(["cost", "actions", "tests", "actions", "focus"])).toEqual([
      "actions",
      "focus",
      "tests",
      "cost",
    ]);
    expect(orderedSections([])).toEqual([]);
  });
});

describe("ReportExportDialogView", () => {
  test("tidak merender apa pun saat tertutup", () => {
    expect(render({ open: false })).toBeNull();
  });

  test("menandai prasetel aktif sesuai pilihan saat ini", () => {
    const mrRoot = render({ sections: [...MR_SECTION_IDS] });
    const mrButtons = find(mrRoot, (v) => v.type === "button" && props(v)["aria-pressed"] !== undefined);
    const semuaBtn = mrButtons.find((v) => textOf(v) === "Semua bagian");
    const mrBtn = mrButtons.find((v) => textOf(v) === "Ringkas untuk MR");
    expect(props(semuaBtn)["aria-pressed"]).toBe("false");
    expect(props(mrBtn)["aria-pressed"]).toBe("true");

    const allRoot = render({ sections: [...REPORT_SECTION_IDS] });
    const allButtons = find(allRoot, (v) => v.type === "button" && props(v)["aria-pressed"] !== undefined);
    expect(props(allButtons.find((v) => textOf(v) === "Semua bagian"))["aria-pressed"]).toBe("true");
    expect(props(allButtons.find((v) => textOf(v) === "Ringkas untuk MR"))["aria-pressed"]).toBe("false");

    const customRoot = render({ sections: ["actions", "cost"] });
    const customButtons = find(
      customRoot,
      (v) => v.type === "button" && props(v)["aria-pressed"] !== undefined,
    );
    expect(props(customButtons.find((v) => textOf(v) === "Semua bagian"))["aria-pressed"]).toBe("false");
    expect(props(customButtons.find((v) => textOf(v) === "Ringkas untuk MR"))["aria-pressed"]).toBe("false");
  });

  test("checkbox tercentang sesuai pilihan dan menampilkan label 8 bagian", () => {
    const chosen: ReportSectionId[] = ["actions", "tests", "cost"];
    const root = render({ sections: chosen });
    const labels = find(root, (v) => v.type === "label");
    expect(labels).toHaveLength(REPORT_SECTION_IDS.length);

    const checkedLabels: string[] = [];
    for (const label of labels) {
      const input = find(label, (v) => v.type === "input")[0];
      const text = textOf(label);
      if (props(input)["checked"] === true) {
        checkedLabels.push(text);
      }
    }
    expect(checkedLabels).toEqual(chosen.map((id) => REPORT_SECTION_LABELS[id]));
  });

  test("pratinjau menampilkan teks Markdown, keadaan memuat, dan galat", () => {
    const ready = render({ markdown: "# Judul\n\nIsi laporan" });
    const pre = find(ready, (v) => v.type === "pre" && props(v)["class"] === "jk-report-md")[0];
    expect(textOf(pre)).toBe("# Judul\n\nIsi laporan");

    const loadingRoot = render({ loading: true, markdown: "# Lama" });
    expect(find(loadingRoot, (v) => v.type === "pre")).toHaveLength(0);
    expect(textOf(loadingRoot)).toContain("Memuat…");

    const errorRoot = render({ error: "Sesi tidak ditemukan." });
    const alert = find(errorRoot, (v) => props(v)["role"] === "alert")[0];
    expect(props(alert)["class"]).toBe("jk-error-line");
    expect(textOf(alert)).toBe("Sesi tidak ditemukan.");
  });

  test("tautan unduh memiliki href dengan sections dan download=1", () => {
    const root = render({ sessionId: "s/1", sections: ["tests", "actions"] });
    const link = find(root, (v) => v.type === "a")[0];
    expect(props(link)["download"]).toBe(true);
    expect(props(link)["href"]).toBe(
      "/api/sessions/s%2F1/report.md?sections=actions%2Ctests&download=1",
    );
    expect(textOf(link)).toBe("Unduh .md");
  });

  test("keadaan pilihan kosong menampilkan catatan dan menonaktifkan Salin serta Unduh", () => {
    const root = render({ sections: [], markdown: "# Lama" });
    expect(textOf(root)).toContain("Pilih minimal satu bagian.");
    expect(find(root, (v) => v.type === "pre")).toHaveLength(0);
    expect(find(root, (v) => v.type === "a")).toHaveLength(0);

    const buttons = find(root, (v) => v.type === "button");
    const copyBtn = buttons.find((v) => textOf(v) === "Salin");
    const downloadBtn = buttons.find((v) => textOf(v) === "Unduh .md");
    expect(props(copyBtn)["disabled"]).toBe(true);
    expect(props(downloadBtn)["disabled"]).toBe(true);
  });
});
