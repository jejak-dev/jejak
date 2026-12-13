import { describe, expect, test } from "bun:test";
import {
  ApiError,
  createApiClient,
  reportMarkdownUrl,
  type SessionReportView,
} from "../src/client/lib/api";

interface Call {
  url: string;
  init: RequestInit;
}

function fakeFetch(response: () => Response | Promise<Response>) {
  const calls: Call[] = [];
  const impl = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url =
      typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    calls.push({ url, init: init ?? {} });
    return response();
  };
  return { fetch: impl as typeof fetch, calls };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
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
    ],
    focus: [
      {
        repo: "api",
        path: "src/transfer.ts",
        reasons: ["logika inti"],
      },
    ],
    summary: { text: "Ringkasan perubahan.", source: "agent" },
    tests: [{ seq: 5, command: "bun test", framework: "bun", ok: true, passed: 10 }],
    commands: [{ seq: 5, command: "bun test", ok: true }],
    permissions: { asked: 1, allowed: 1, denied: [] },
    sandbox: [],
    files: [{ repo: "api", files: [] }],
    cost: { usd: 0.42, tokensIn: 12000, tokensOut: 3000, tokensCache: 5000 },
    status: "selesai",
    generatedAt: "2026-12-13T15:00:00.000Z",
    ...overrides,
  };
}

describe("client API laporan sesi", () => {
  test("getReport memakai GET /api/sessions/:id/report dan mengembalikan laporan", async () => {
    const report = sampleReport();
    const { fetch, calls } = fakeFetch(() => jsonResponse(report));
    const api = createApiClient({ fetch });

    expect(await api.getReport("s_1")).toEqual(report);

    expect(calls[0]?.url).toBe("/api/sessions/s_1/report");
    expect(calls[0]?.init.method).toBe("GET");
  });

  test("getReport dengan fresh: true menambahkan ?fresh=1", async () => {
    const report = sampleReport();
    const { fetch, calls } = fakeFetch(() => jsonResponse(report));
    const api = createApiClient({ fetch });

    await api.getReport("s_1", { fresh: true });

    expect(calls[0]?.url).toBe("/api/sessions/s_1/report?fresh=1");
    expect(calls[0]?.init.method).toBe("GET");
  });

  test("getReport meng-encode id sesi pada path", async () => {
    const report = sampleReport();
    const { fetch, calls } = fakeFetch(() => jsonResponse(report));
    const api = createApiClient({ fetch });

    await api.getReport("s/1 2");

    expect(calls[0]?.url).toBe("/api/sessions/s%2F1%202/report");
  });

  test("setReportAction memakai PATCH dengan body JSON done dan encode id + actionId", async () => {
    const updated = sampleReport({
      verdict: { state: "siap", blockers: 0 },
      actions: [
        {
          id: "0123456789abcdef",
          rule: "migrasi-baru",
          level: "penghalang",
          text: "Uji migrasi di staging",
          evidence: [{ label: "berkas migrasi baru" }],
          done: true,
        },
      ],
    });
    const { fetch, calls } = fakeFetch(() => jsonResponse(updated));
    const api = createApiClient({ fetch });

    expect(await api.setReportAction("s/1", "act/id 1", true)).toEqual(updated);

    const call = calls[0];
    expect(call?.url).toBe("/api/sessions/s%2F1/report/actions/act%2Fid%201");
    expect(call?.init.method).toBe("PATCH");
    expect(call?.init.body).toBe(JSON.stringify({ done: true }));
    expect((call?.init.headers as Record<string, string>)["content-type"]).toBe(
      "application/json",
    );
  });

  test("galat HTTP dari server menjadi ApiError dengan status", async () => {
    const { fetch } = fakeFetch(() => jsonResponse({ error: "Sesi tidak ditemukan." }, 404));
    const api = createApiClient({ fetch });

    try {
      await api.getReport("missing");
      expect.unreachable();
    } catch (caught) {
      expect(caught).toBeInstanceOf(ApiError);
      expect((caught as ApiError).status).toBe(404);
      expect((caught as ApiError).message).toBe("Sesi tidak ditemukan.");
    }
  });

  test("respons tidak berbentuk ditolak dengan ApiError", async () => {
    const badPayloads: unknown[] = [
      null,
      [],
      "teks",
      {},
      { ...sampleReport(), verdict: { state: "asing", blockers: 0 } },
      { ...sampleReport(), actions: "bukan-array" },
      {
        ...sampleReport(),
        actions: [{ id: "1", rule: "r", level: "asing", text: "x", evidence: [], done: false }],
      },
      { ...sampleReport(), summary: { text: "ok", source: "lain" } },
    ];

    for (const payload of badPayloads) {
      const { fetch } = fakeFetch(() => jsonResponse(payload));
      const api = createApiClient({ fetch });
      await expect(api.getReport("s_1")).rejects.toBeInstanceOf(ApiError);
      await expect(api.setReportAction("s_1", "0123456789abcdef", true)).rejects.toBeInstanceOf(
        ApiError,
      );
    }
  });

  test("reportMarkdownUrl menyusun URL bagian, download, dan menolak daftar kosong", () => {
    const api = createApiClient({ fetch: fakeFetch(() => new Response("")).fetch });

    expect(reportMarkdownUrl("s_1", ["actions", "focus"])).toBe(
      "/api/sessions/s_1/report.md?sections=actions%2Cfocus",
    );
    expect(api.reportMarkdownUrl("s/1 2", ["actions", "tests"], { download: true })).toBe(
      "/api/sessions/s%2F1%202/report.md?sections=actions%2Ctests&download=1",
    );
    expect(() => reportMarkdownUrl("s_1", [])).toThrow();
    expect(() => api.reportMarkdownUrl("s_1", [])).toThrow();
  });

  test("getReportMarkdown mengembalikan teks Markdown dan memetakan galat JSON ke ApiError", async () => {
    const markdown = "# Laporan sesi: Demo\n";
    const { fetch, calls } = fakeFetch(
      () =>
        new Response(markdown, {
          status: 200,
          headers: { "content-type": "text/markdown; charset=utf-8" },
        }),
    );
    const api = createApiClient({ fetch });

    expect(await api.getReportMarkdown("s_1", ["actions", "summary"])).toBe(markdown);
    expect(calls[0]?.url).toBe("/api/sessions/s_1/report.md?sections=actions%2Csummary");
    expect(calls[0]?.init.method).toBe("GET");

    const bad = createApiClient({
      fetch: fakeFetch(() => jsonResponse({ error: 'Bagian "asing" tidak dikenal.' }, 400)).fetch,
    });
    try {
      await bad.getReportMarkdown("s_1", ["asing"]);
      expect.unreachable();
    } catch (caught) {
      expect(caught).toBeInstanceOf(ApiError);
      expect((caught as ApiError).status).toBe(400);
      expect((caught as ApiError).message).toBe('Bagian "asing" tidak dikenal.');
    }

    let unauthorized = 0;
    const unauth = createApiClient({
      fetch: fakeFetch(() => jsonResponse({ error: "Belum masuk." }, 401)).fetch,
      onUnauthorized: () => {
        unauthorized += 1;
      },
    });
    await expect(unauth.getReportMarkdown("s_1", ["actions"])).rejects.toBeInstanceOf(ApiError);
    expect(unauthorized).toBe(1);
  });
});
