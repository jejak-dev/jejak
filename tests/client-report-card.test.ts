import { describe, expect, test } from "bun:test";
import type { ComponentChild, VNode } from "preact";
import type { SessionReportView } from "../src/client/lib/api";
import {
  lastTurnChangedFiles,
  reportCardData,
  type ReportCardData,
} from "../src/client/lib/report";
import type { TimelineItem } from "../src/client/lib/timeline";
import { ReportCardView } from "../src/client/components/ReportCard";

function toolItem(
  name: string,
  status: "berjalan" | "selesai" | "gagal" = "selesai",
): TimelineItem {
  return {
    kind: "tool",
    id: `t-${name}`,
    name,
    input: { file_path: "a.ts" },
    summary: "a.ts",
    status,
    depth: 0,
  };
}

function sampleReport(overrides: Partial<SessionReportView> = {}): SessionReportView {
  return {
    sessionId: "s_1",
    basedOnSeq: 12,
    truncated: false,
    verdict: { state: "belum-siap", blockers: 1 },
    actions: [
      {
        id: "0123456789abcdef",
        rule: "migrasi-baru",
        level: "penghalang",
        text: "Uji migrasi di staging",
        evidence: [{ label: "berkas migrasi baru" }],
        done: false,
      },
      {
        id: "fedcba9876543210",
        rule: "todo-baru",
        level: "saran",
        text: "Rapikan catatan",
        evidence: [],
        done: true,
      },
      {
        id: "1111222233334444",
        rule: "belum-dikomit",
        level: "perlu-dicek",
        text: "Tinjau perubahan",
        evidence: [],
        done: false,
      },
    ],
    focus: [],
    summary: { text: "Ringkasan.", source: "agent" },
    tests: [{ seq: 5, command: "bun test", framework: "bun", ok: true, passed: 8, failed: 0, skipped: 1 }],
    commands: [{ seq: 5, command: "bun test", ok: true }],
    permissions: { asked: 0, allowed: 0, denied: [] },
    sandbox: [],
    files: [
      {
        repo: "api",
        files: [
          { path: "a.ts", status: "M", additions: 5, deletions: 1, binary: false, diffId: "d1", hunks: [] },
          { path: "b.ts", status: "A", additions: 10, deletions: 0, binary: false, diffId: "d2", hunks: [] },
        ],
      },
      {
        repo: "web",
        files: [
          { path: "c.tsx", status: "M", additions: 3, deletions: 2, binary: false, diffId: "d3", hunks: [] },
        ],
      },
    ],
    cost: { usd: 0.42, tokensIn: 1000, tokensOut: 500, tokensCache: 0 },
    status: "selesai",
    generatedAt: "2026-12-14T00:00:00.000Z",
    ...overrides,
  };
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

describe("lastTurnChangedFiles", () => {
  test("mengembalikan false bila tanpa tool pengubah berkas", () => {
    const items: TimelineItem[] = [
      { kind: "user", text: "Baca README" },
      toolItem("Read"),
      { kind: "text", text: "Sudah dibaca.", depth: 0 },
      { kind: "result", ok: true },
    ];
    expect(lastTurnChangedFiles(items)).toBe(false);
  });

  test("mengembalikan false bila tool pengubah berkas gagal", () => {
    const items: TimelineItem[] = [
      { kind: "user", text: "Ubah berkas" },
      toolItem("Edit", "gagal"),
      { kind: "result", ok: true },
    ];
    expect(lastTurnChangedFiles(items)).toBe(false);
  });

  test("mengembalikan false bila edit hanya di giliran sebelumnya", () => {
    const items: TimelineItem[] = [
      { kind: "user", text: "Ubah berkas" },
      toolItem("Write", "selesai"),
      { kind: "result", ok: true },
      { kind: "user", text: "Jelaskan perubahan" },
      toolItem("Read", "selesai"),
      { kind: "result", ok: true },
    ];
    expect(lastTurnChangedFiles(items)).toBe(false);
  });

  test("mengembalikan true bila Write/Edit berhasil di giliran terakhir (dengan atau tanpa user)", () => {
    const withUser: TimelineItem[] = [
      { kind: "user", text: "Tulis contoh" },
      toolItem("Write", "selesai"),
      { kind: "text", text: "Selesai.", depth: 0 },
      { kind: "result", ok: true },
    ];
    expect(lastTurnChangedFiles(withUser)).toBe(true);

    const withoutUser: TimelineItem[] = [
      toolItem("MultiEdit", "selesai"),
      { kind: "result", ok: true },
    ];
    expect(lastTurnChangedFiles(withoutUser)).toBe(true);
  });

  test("mengembalikan false bila item terakhir bukan result atau daftar kosong", () => {
    expect(lastTurnChangedFiles([])).toBe(false);
    const items: TimelineItem[] = [
      { kind: "user", text: "Tulis contoh" },
      toolItem("Write", "selesai"),
      { kind: "text", text: "Sedang menulis…", depth: 0 },
    ];
    expect(lastTurnChangedFiles(items)).toBe(false);
  });
});

describe("reportCardData", () => {
  test("meringkas kesimpulan, tindakan terbuka, berkas lintas repo, tes, dan biaya", () => {
    expect(reportCardData(sampleReport())).toEqual({
      verdictState: "belum-siap",
      blockers: 1,
      openActions: 2,
      files: 3,
      testsText: "8 lulus, 0 gagal, 1 dilewati",
      costText: "$0,42",
    });
  });

  test("menghilangkan costText bila biaya tidak ada", () => {
    const report = sampleReport();
    delete report.cost;
    const data = reportCardData(report);
    expect(data.costText).toBeUndefined();
    expect("costText" in data).toBe(false);
  });
});

describe("ReportCardView", () => {
  test("merender label siap, nada kesimpulan, angka ringkas, dan tombol Buka laporan", () => {
    let opened = 0;
    const data: ReportCardData = {
      verdictState: "siap",
      blockers: 0,
      openActions: 0,
      files: 2,
      testsText: "4 lulus, 0 gagal, 0 dilewati",
      costText: "$0,15",
    };

    const root = ReportCardView({
      data,
      onOpen: () => {
        opened += 1;
      },
    }) as VNode;

    expect(props(root)["class"]).toBe("jk-report-card");
    expect(textOf(root)).toContain("Laporan sesi siap");

    const verdict = find(root, (v) =>
      String(props(v)["class"] ?? "").includes("jk-report-verdict"),
    )[0];
    expect(String(props(verdict)["class"])).toContain("jk-report-tone-ok");
    expect(textOf(verdict)).toContain("Siap merge menurut bukti yang ada");

    const meta = find(root, (v) => props(v)["class"] === "jk-report-card-meta")[0];
    expect(textOf(meta)).toBe(
      "0 tindakan terbuka · 2 berkas · 4 lulus, 0 gagal, 0 dilewati · $0,15",
    );

    const button = find(root, (v) => v.type === "button")[0];
    expect(textOf(button)).toBe("Buka laporan");
    (props(button)["onClick"] as () => void)();
    expect(opened).toBe(1);
  });

  test("tidak menyisipkan pemisah biaya bila costText kosong", () => {
    const root = ReportCardView({
      data: {
        verdictState: "tanpa-bukti",
        blockers: 0,
        openActions: 1,
        files: 1,
        testsText: "Tidak ada tes yang dijalankan.",
      },
      onOpen: () => {},
    }) as VNode;

    const meta = find(root, (v) => props(v)["class"] === "jk-report-card-meta")[0];
    expect(textOf(meta)).toBe("1 tindakan terbuka · 1 berkas · Tidak ada tes yang dijalankan.");
  });
});
