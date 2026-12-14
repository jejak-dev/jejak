import { describe, expect, test } from "bun:test";
import type { ComponentChild, VNode } from "preact";
import type { ActionRule, ReportAction } from "../src/client/lib/api";
import {
  AGENT_EXCLUDED_RULES,
  actionAgentPrompt,
  canAskAgent,
  evidenceTarget,
  nearestSeqTarget,
} from "../src/client/lib/report";
import {
  ReportActionItemView,
  ReportEvidenceView,
  ReportPathView,
} from "../src/client/components/ReportTab";

function makeAction(overrides: Partial<ReportAction> = {}): ReportAction {
  return {
    id: "act-1",
    rule: "tes-gagal-terakhir",
    level: "penghalang",
    text: "Perbaiki tes yang gagal di `auth.test.ts`",
    evidence: [],
    done: false,
    ...overrides,
  };
}

function find(node: ComponentChild, predicate: (vnode: VNode) => boolean): VNode[] {
  if (node === null || node === undefined || typeof node === "boolean") return [];
  if (typeof node === "string" || typeof node === "number") return [];
  if (Array.isArray(node)) return node.flatMap((child) => find(child, predicate));
  const vnode = node as VNode;
  if (typeof vnode.type === "function") {
    return find((vnode.type as (props: Record<string, unknown>) => ComponentChild)(vnode.props as Record<string, unknown>), predicate);
  }
  const self = predicate(vnode) ? [vnode] : [];
  return self.concat(find(vnode.props.children as ComponentChild, predicate));
}

function textOf(node: ComponentChild): string {
  if (node === null || node === undefined || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join("");
  const vnode = node as VNode;
  if (typeof vnode.type === "function") {
    return textOf((vnode.type as (props: Record<string, unknown>) => ComponentChild)(vnode.props as Record<string, unknown>));
  }
  return textOf(vnode.props.children as ComponentChild);
}

const props = (vnode: VNode | undefined): Record<string, unknown> =>
  (vnode?.props ?? {}) as Record<string, unknown>;

describe("canAskAgent", () => {
  test("menolak butir yang sudah selesai", () => {
    expect(canAskAgent(makeAction({ done: true }))).toBe(false);
  });

  test("menolak semua aturan yang dikecualikan", () => {
    const excluded: ActionRule[] = [
      "anggaran",
      "riwayat-terpotong",
      "izin-ditolak",
      "sandbox-ditolak",
    ];
    expect(AGENT_EXCLUDED_RULES.size).toBe(excluded.length);
    for (const rule of excluded) {
      expect(AGENT_EXCLUDED_RULES.has(rule)).toBe(true);
      expect(canAskAgent(makeAction({ rule, done: false }))).toBe(false);
    }
  });

  test("mengizinkan butir terbuka untuk aturan biasa", () => {
    const allowed: ActionRule[] = [
      "migrasi-baru",
      "tes-gagal-terakhir",
      "tes-gagal-lalu-lulus",
      "tanpa-bukti-tes",
      "tes-dilewati",
      "rahasia",
      "todo-baru",
      "logika-tanpa-tes",
      "belum-dikomit",
      "catatan-agent",
    ];
    for (const rule of allowed) {
      expect(canAskAgent(makeAction({ rule, done: false }))).toBe(true);
    }
  });
});

describe("actionAgentPrompt", () => {
  test("menghasilkan prompt persis dengan daftar bukti (dengan dan tanpa path/repo)", () => {
    const prompt = actionAgentPrompt(
      makeAction({
        level: "penghalang",
        text: "Perbaiki tes gagal",
        evidence: [
          { label: "bun test gagal", seq: 14 },
          { label: "perubahan handler", repo: "api", path: "src/auth.ts" },
        ],
      }),
    );

    expect(prompt).toBe(
      [
        "Tolong kerjakan butir dari laporan sesi ini:",
        "",
        "[Penghalang] Perbaiki tes gagal",
        "",
        "Bukti:",
        "- bun test gagal",
        "- perubahan handler (api/src/auth.ts)",
        "",
        "Setelah selesai, jelaskan singkat apa yang diubah dan jalankan tes yang relevan.",
      ].join("\n"),
    );
  });

  test("menghilangkan blok Bukti beserta baris kosong sesudahnya bila evidence kosong", () => {
    const prompt = actionAgentPrompt(
      makeAction({
        level: "saran",
        text: "Rapikan komentar TODO",
        evidence: [],
      }),
    );

    expect(prompt).toBe(
      [
        "Tolong kerjakan butir dari laporan sesi ini:",
        "",
        "[Saran] Rapikan komentar TODO",
        "",
        "Setelah selesai, jelaskan singkat apa yang diubah dan jalankan tes yang relevan.",
      ].join("\n"),
    );
  });

  test("memformat bukti berpath tanpa repo sebagai (<path>)", () => {
    const prompt = actionAgentPrompt(
      makeAction({
        level: "perlu-dicek",
        text: "Tambah tes untuk parser",
        evidence: [{ label: "berkas baru", path: "src/parser.ts" }],
      }),
    );

    expect(prompt).toBe(
      [
        "Tolong kerjakan butir dari laporan sesi ini:",
        "",
        "[Perlu dicek] Tambah tes untuk parser",
        "",
        "Bukti:",
        "- berkas baru (src/parser.ts)",
        "",
        "Setelah selesai, jelaskan singkat apa yang diubah dan jalankan tes yang relevan.",
      ].join("\n"),
    );
  });
});

describe("nearestSeqTarget", () => {
  test("mengembalikan seq terbesar yang <= target untuk input tak berurut", () => {
    expect(nearestSeqTarget([20, 4, 15, 9, 12], 14)).toBe(12);
    expect(nearestSeqTarget([20, 4, 15, 9, 12], 15)).toBe(15);
    expect(nearestSeqTarget([20, 4, 15, 9, 12], 100)).toBe(20);
  });

  test("mengembalikan undefined bila tidak ada seq <= target atau daftar kosong", () => {
    expect(nearestSeqTarget([10, 20, 30], 5)).toBeUndefined();
    expect(nearestSeqTarget([], 10)).toBeUndefined();
  });
});

describe("evidenceTarget", () => {
  test("mendahulukan seq bila seq dan path sama-sama ada", () => {
    expect(evidenceTarget({ label: "tes", seq: 8, path: "a.ts", repo: "api" })).toEqual({
      kind: "seq",
      seq: 8,
    });
  });

  test("mengembalikan target file dengan atau tanpa repo", () => {
    expect(evidenceTarget({ label: "diff", path: "src/a.ts", repo: "web" })).toEqual({
      kind: "file",
      path: "src/a.ts",
      repo: "web",
    });
    const withoutRepo = evidenceTarget({ label: "diff", path: "src/a.ts" });
    expect(withoutRepo).toEqual({ kind: "file", path: "src/a.ts" });
    expect(withoutRepo !== undefined && "repo" in withoutRepo).toBe(false);
  });

  test("mengembalikan undefined bila tidak ada seq maupun path", () => {
    expect(evidenceTarget({ label: "catatan" })).toBeUndefined();
  });
});

describe("ReportActionItemView, ReportEvidenceView, dan ReportPathView", () => {
  const NOOP = (): void => {};

  test("menampilkan tombol Minta agent kerjakan sebelum Salin sebagai issue dan status pengiriman", () => {
    let asked = 0;
    const root = ReportActionItemView({
      action: makeAction(),
      busy: false,
      asking: false,
      statusText: "Terkirim",
      onToggle: NOOP,
      onAskAgent: () => {
        asked += 1;
      },
      onCopy: NOOP,
    }) as VNode;

    const meta = find(root, (v) => props(v)["class"] === "jk-report-action-meta")[0];
    const buttons = find(meta, (v) => v.type === "button");
    expect(buttons.map(textOf)).toEqual(["Minta agent kerjakan", "Salin sebagai issue"]);
    expect(String(props(buttons[0])["class"])).toContain("jk-link-btn");
    expect(props(buttons[0])["disabled"]).toBe(false);
    (props(buttons[0])["onClick"] as () => void)();
    expect(asked).toBe(1);

    const status = find(meta, (v) => props(v)["role"] === "status")[0];
    expect(textOf(status)).toBe("Terkirim");
  });

  test("tombol Minta agent kerjakan disabled dengan label Mengirim… saat mengirim", () => {
    const root = ReportActionItemView({
      action: makeAction(),
      busy: false,
      asking: true,
      statusText: "Masuk antrean",
      onToggle: NOOP,
      onAskAgent: NOOP,
      onCopy: NOOP,
    }) as VNode;

    const meta = find(root, (v) => props(v)["class"] === "jk-report-action-meta")[0];
    const buttons = find(meta, (v) => v.type === "button");
    expect(textOf(buttons[0])).toBe("Mengirim…");
    expect(props(buttons[0])["disabled"]).toBe(true);
  });

  test("menyembunyikan tombol Minta agent kerjakan untuk butir selesai atau aturan dikecualikan", () => {
    for (const action of [
      makeAction({ done: true }),
      makeAction({ rule: "anggaran" }),
      makeAction({ rule: "izin-ditolak" }),
    ]) {
      const root = ReportActionItemView({
        action,
        busy: false,
        asking: false,
        onToggle: NOOP,
        onAskAgent: NOOP,
        onCopy: NOOP,
      }) as VNode;
      const meta = find(root, (v) => props(v)["class"] === "jk-report-action-meta")[0];
      const buttons = find(meta, (v) => v.type === "button");
      expect(buttons.map(textOf)).toEqual(["Salin sebagai issue"]);
    }
  });

  test("ReportEvidenceView merender tautan seq, tautan berkas, dan teks biasa dipisah ' · '", () => {
    const jumped: number[] = [];
    const opened: Array<{ path: string; repo?: string }> = [];

    const root = ReportEvidenceView({
      evidence: [
        { label: "bun test", seq: 11 },
        { label: "src/a.ts", path: "src/a.ts", repo: "api" },
        { label: "catatan biasa" },
      ],
      onJumpToSeq: (seq) => jumped.push(seq),
      onOpenFile: (path, repo) => opened.push(repo === undefined ? { path } : { path, repo }),
    }) as VNode;

    expect(props(root)["class"]).toBe("jk-report-evidence");
    expect(textOf(root)).toBe("bun test · src/a.ts · catatan biasa");

    const buttons = find(root, (v) => v.type === "button");
    expect(buttons).toHaveLength(2);
    expect(props(buttons[0])["class"]).toBe("jk-link-btn jk-report-evidence-link");
    expect(props(buttons[1])["class"]).toBe("jk-link-btn jk-report-evidence-link");
    (props(buttons[0])["onClick"] as () => void)();
    (props(buttons[1])["onClick"] as () => void)();
    expect(jumped).toEqual([11]);
    expect(opened).toEqual([{ path: "src/a.ts", repo: "api" }]);

    const spans = find(root, (v) => v.type === "span");
    expect(spans.map(textOf)).toEqual(["catatan biasa"]);
  });

  test("ReportPathView menjadi tombol bila onOpenFile ada dan span bila tidak ada", () => {
    const opened: Array<{ path: string; repo?: string }> = [];
    const btn = ReportPathView({
      label: "api/src/index.ts",
      path: "src/index.ts",
      repo: "api",
      title: "api/src/index.ts",
      onOpenFile: (path, repo) => opened.push(repo === undefined ? { path } : { path, repo }),
    }) as VNode;

    expect(btn.type).toBe("button");
    expect(String(props(btn)["class"])).toContain("jk-link-btn");
    expect(String(props(btn)["class"])).toContain("jk-report-path-link");
    expect(String(props(btn)["class"])).toContain("jk-mono");
    (props(btn)["onClick"] as () => void)();
    expect(opened).toEqual([{ path: "src/index.ts", repo: "api" }]);

    const span = ReportPathView({
      label: "src/index.ts",
      path: "src/index.ts",
      title: "src/index.ts",
    }) as VNode;
    expect(span.type).toBe("span");
    expect(props(span)["class"]).toBe("jk-mono jk-report-path");
  });
});
