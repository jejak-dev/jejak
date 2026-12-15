import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AuditEntry, AuditQuery } from "../src/server/audit/audit-store";
import { localDayStartIso } from "../src/server/budget/budget";
import type { ChangedFile } from "../src/server/files/changes";
import { clearNestedRepoCache } from "../src/server/files/nested-repos";
import { createRepoSelectionStore } from "../src/server/files/repo-selection";
import type { AgentNote } from "../src/server/report/types";
import { buildSessionReport } from "../src/server/report/build-report";
import { collectReportInput, type ReportSourceDeps } from "../src/server/report/source";
import type {
  SequencedEvent,
  SessionInfo,
  WorkspaceResolver,
} from "../src/server/sessions/session-manager";
import { removeTemp } from "./helpers/temp";

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "jejak-report-source-"));
});

afterEach(async () => {
  clearNestedRepoCache();
  await removeTemp(dir);
});

function sampleInfo(overrides: Partial<SessionInfo> = {}): SessionInfo {
  return {
    id: "sesi-1",
    title: "Uji",
    prompt: "Halo",
    cwd: join(dir, "proyek-alpha"),
    profileId: "lokal",
    permissionMode: "default",
    status: "selesai",
    createdAt: "2026-04-01T00:00:00.000Z",
    updatedAt: "2026-04-01T00:01:00.000Z",
    eventCount: 1,
    pendingPermissions: 0,
    queued: 0,
    ...overrides,
  };
}

function sampleFile(path: string): ChangedFile {
  return {
    path,
    status: "M",
    diffId: "a".repeat(64),
    additions: 3,
    deletions: 1,
    binary: false,
    hunks: [],
  };
}

function fakeManager(opts: {
  info?: Partial<SessionInfo>;
  events?: SequencedEvent[];
  costUsd?: number;
  doneIds?: string[];
  notes?: AgentNote[];
}): ReportSourceDeps["manager"] {
  const info = sampleInfo(opts.info);
  const events = opts.events ?? [{ seq: 1, event: { type: "text", text: "ok" } }];
  const costUsd = opts.costUsd ?? 0;
  const doneIds = opts.doneIds ?? [];
  const notes = opts.notes ?? [];
  return {
    reportSource: () => ({ info, events, costUsd, notes: notes.map((n) => ({ ...n })) }),
    reportDone: () => [...doneIds],
  };
}

describe("collectReportInput", () => {
  test("sesi cwd tunggal menghasilkan satu repo bernama basename cwd dan uncommitted sesuai perubahan", async () => {
    const file = sampleFile("src/app.ts");
    const calledRoots: string[] = [];

    const input = await collectReportInput("sesi-1", {
      manager: fakeManager({
        info: { cwd: "/tmp/ruang/proyek-ku" },
        doneIds: ["0123456789abcdef"],
      }),
      getChanges: async (root) => {
        calledRoots.push(root);
        return { files: [file], truncated: true };
      },
    });

    expect(calledRoots).toEqual(["/tmp/ruang/proyek-ku"]);
    expect(input.sessionId).toBe("sesi-1");
    expect(input.changes).toEqual([{ repo: "proyek-ku", files: [file], truncated: true }]);
    expect(input.uncommitted).toBe(true);
    expect(input.doneIds).toEqual(["0123456789abcdef"]);
    expect(input.truncated).toBe(false);
  });

  test("repo tanpa perubahan tidak masuk changes dan uncommitted false", async () => {
    const input = await collectReportInput("sesi-1", {
      manager: fakeManager({ info: { cwd: "/tmp/proyek-bersih" } }),
      getChanges: async () => ({ files: [] }),
    });

    expect(input.changes).toEqual([]);
    expect(input.uncommitted).toBe(false);
  });

  test("workspace hanya membaca repo yang ada dan melewati repo yang melempar galat", async () => {
    const repoA = join(dir, "repo-a");
    const repoB = join(dir, "repo-b");
    const repoC = join(dir, "repo-hilang");
    await mkdir(repoA, { recursive: true });
    await mkdir(repoB, { recursive: true });
    const realA = await realpath(repoA);
    const realB = await realpath(repoB);

    const fileA = sampleFile("index.ts");
    const visited: string[] = [];

    const workspaces: WorkspaceResolver = {
      get: async (id) =>
        id === "ws-1"
          ? {
              id: "ws-1",
              name: "Utama",
              repos: [
                { name: "api", path: repoA, kind: "git", missing: false },
                { name: "rusak", path: repoB, kind: "git", missing: false },
                { name: "hilang", path: repoC, kind: "git", missing: true },
              ],
            }
          : undefined,
    };

    const input = await collectReportInput("sesi-1", {
      manager: fakeManager({ info: { workspaceId: "ws-1" } }),
      workspaces,
      getChanges: async (root) => {
        visited.push(root);
        if (root === realB) throw new Error("bukan repo git");
        return { files: [fileA] };
      },
    });

    expect(visited).toEqual([realA, realB]);
    expect(input.changes).toEqual([{ repo: "api", files: [fileA] }]);
    expect(input.uncommitted).toBe(true);
  });

  test("sesi polyrepo tanpa workspace mengelompokkan berkas berubah per repo terdeteksi", async () => {
    const poly = join(dir, "poly");
    const repoApi = join(poly, "api");
    const repoWeb = join(poly, "web");
    const repoClean = join(poly, "libs", "core");
    await mkdir(join(repoApi, ".git"), { recursive: true });
    await mkdir(join(repoWeb, ".git"), { recursive: true });
    await mkdir(join(repoClean, ".git"), { recursive: true });
    const realApi = await realpath(repoApi);
    const realWeb = await realpath(repoWeb);
    const realClean = await realpath(repoClean);

    const fileApi = sampleFile("src/handler.ts");
    const fileWeb = sampleFile("src/app.tsx");
    const visited: string[] = [];

    const input = await collectReportInput("sesi-1", {
      manager: fakeManager({ info: { cwd: poly } }),
      getChanges: async (root) => {
        visited.push(root);
        if (root === realApi) return { files: [fileApi] };
        if (root === realWeb) return { files: [fileWeb], truncated: true };
        return { files: [] };
      },
    });

    expect(visited).toEqual([realApi, realClean, realWeb]);
    expect(input.changes).toEqual([
      { repo: "api", files: [fileApi] },
      { repo: "web", files: [fileWeb], truncated: true },
    ]);
    expect(input.uncommitted).toBe(true);
  });

  test("sesi otomatis dengan pilihan repo hanya menghitung perubahan repo yang ditampilkan", async () => {
    const poly = join(dir, "poly-filtered");
    const repoApi = join(poly, "api");
    const repoWeb = join(poly, "web");
    await mkdir(join(repoApi, ".git"), { recursive: true });
    await mkdir(join(repoWeb, ".git"), { recursive: true });
    const realPoly = await realpath(poly);
    const realApi = await realpath(repoApi);
    const realWeb = await realpath(repoWeb);

    const repoSelection = createRepoSelectionStore(join(dir, "repo-pilihan.json"));
    await repoSelection.set(realPoly, ["web"], ["api", "web"]);

    const fileApi = sampleFile("src/api.ts");
    const fileWeb = sampleFile("src/web.tsx");
    const visited: string[] = [];

    const input = await collectReportInput("sesi-1", {
      manager: fakeManager({ info: { cwd: poly } }),
      repoSelection,
      getChanges: async (root) => {
        visited.push(root);
        if (root === realApi) return { files: [fileApi] };
        if (root === realWeb) return { files: [fileWeb] };
        return { files: [] };
      },
    });

    expect(visited).toEqual([realWeb]);
    expect(input.changes).toEqual([{ repo: "web", files: [fileWeb] }]);
    expect(input.uncommitted).toBe(true);
  });

  test("truncated bernilai true bila event pertama memiliki seq > 1", async () => {
    const input = await collectReportInput("sesi-1", {
      manager: fakeManager({
        events: [
          { seq: 5, event: { type: "text", text: "potong" } },
          { seq: 6, event: { type: "result", ok: true } },
        ],
      }),
      getChanges: async () => ({ files: [] }),
    });

    expect(input.truncated).toBe(true);
    expect(input.events).toHaveLength(2);
    expect(input.events[0]?.seq).toBe(5);
  });

  test("audit mengisi jumlah rahasia disamarkan dan diblokir; tanpa audit secrets undefined", async () => {
    const queries: AuditQuery[] = [];
    const makeEntry = (id: number, kind: AuditEntry["kind"]): AuditEntry => ({
      id,
      ts: "2026-04-01T00:00:00.000Z",
      sessionId: "sesi-1",
      kind,
      summary: "uji",
      meta: {},
    });

    const withAudit = await collectReportInput("sesi-1", {
      manager: fakeManager({}),
      getChanges: async () => ({ files: [] }),
      audit: {
        list: (query) => {
          queries.push(query ?? {});
          if (query?.kind === "rahasia-disamarkan") {
            return [makeEntry(1, "rahasia-disamarkan"), makeEntry(2, "rahasia-disamarkan")];
          }
          if (query?.kind === "rahasia-diblokir") {
            return [makeEntry(3, "rahasia-diblokir")];
          }
          return [];
        },
      },
    });

    expect(withAudit.secrets).toEqual({ redacted: 2, blocked: 1 });
    expect(queries).toEqual([
      { session: "sesi-1", kind: "rahasia-disamarkan", limit: 500 },
      { session: "sesi-1", kind: "rahasia-diblokir", limit: 500 },
    ]);

    const withoutAudit = await collectReportInput("sesi-1", {
      manager: fakeManager({}),
      getChanges: async () => ({ files: [] }),
    });

    expect(withoutAudit.secrets).toBeUndefined();
  });

  test("usage, costUsd, budget, dan ledger mengisi field cost dengan benar", async () => {
    const fixedNow = new Date("2026-04-10T14:30:00.000Z");
    const sinceCalls: string[] = [];

    const input = await collectReportInput("sesi-1", {
      manager: fakeManager({
        info: {
          usage: {
            inputTokens: 1200,
            outputTokens: 450,
            cacheReadTokens: 300,
            cacheWriteTokens: 100,
          },
        },
        costUsd: 0.42,
      }),
      getChanges: async () => ({ files: [] }),
      budget: {
        get: () => ({ dailyUsd: 10, warnAt: 0.8 }),
      },
      ledger: {
        sumSince: (iso) => {
          sinceCalls.push(iso);
          return 8.5;
        },
      },
      now: () => fixedNow,
    });

    expect(sinceCalls).toEqual([localDayStartIso(fixedNow)]);
    expect(input.cost).toEqual({
      usd: 0.42,
      tokensIn: 1200,
      tokensOut: 450,
      tokensCache: 400,
      dailyBudgetUsd: 10,
      dailyUsedUsd: 8.5,
    });
  });

  test("tanpa usage dan costUsd 0, token bernilai 0 dan usd tidak diisi", async () => {
    const input = await collectReportInput("sesi-1", {
      manager: fakeManager({ costUsd: 0 }),
      getChanges: async () => ({ files: [] }),
    });

    expect(input.cost).toEqual({
      tokensIn: 0,
      tokensOut: 0,
      tokensCache: 0,
    });
    expect(input.cost?.usd).toBeUndefined();
    expect(input.cost?.dailyBudgetUsd).toBeUndefined();
  });

  test("agentNotes terisi dari manajer palsu dan muncul sebagai butir catatan-agent di buildSessionReport", async () => {
    const notes: AgentNote[] = [
      { text: "Pastikan batas rate limit di gateway produksi sesuai SLA.", level: "perlu-dicek", seq: 7 },
      { text: "Pertimbangkan migrasi tabel arsip pada jendela maintenance.", level: "saran" },
    ];
    const input = await collectReportInput("sesi-1", {
      manager: fakeManager({ notes }),
      getChanges: async () => ({ files: [] }),
    });

    expect(input.agentNotes).toEqual(notes);

    const report = buildSessionReport(input);
    const agentActions = report.actions.filter((action) => action.rule === "catatan-agent");
    expect(agentActions).toHaveLength(2);
    expect(agentActions[0]).toMatchObject({
      rule: "catatan-agent",
      level: "perlu-dicek",
      text: "Pastikan batas rate limit di gateway produksi sesuai SLA.",
      evidence: [{ label: "Catatan agent #7", seq: 7 }],
    });
    expect(agentActions[1]).toMatchObject({
      rule: "catatan-agent",
      level: "saran",
      text: "Pertimbangkan migrasi tabel arsip pada jendela maintenance.",
      evidence: [{ label: "Catatan agent" }],
    });

    const empty = await collectReportInput("sesi-1", {
      manager: fakeManager({ notes: [] }),
      getChanges: async () => ({ files: [] }),
    });
    expect(empty.agentNotes).toBeUndefined();
  });
});
