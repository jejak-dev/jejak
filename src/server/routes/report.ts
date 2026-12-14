import { Elysia } from "elysia";
import { buildSessionReport } from "../report/build-report";
import { parseSections, renderReportMarkdown } from "../report/markdown";
import {
  collectReportInputFromSource,
  type ReportSourceData,
  type ReportSourceDeps,
} from "../report/source";
import type { ReportInput, SessionReport } from "../report/types";
import { SessionError, type SessionManager } from "../sessions/session-manager";

export interface ReportRoutesOptions extends Omit<ReportSourceDeps, "manager"> {
  manager: SessionManager;
  /** Umur cache bahan laporan (ms). Default 10_000. */
  cacheMs?: number;
}

export type ReportResponse = SessionReport & {
  status: string;
  generatedAt: string;
};

const DEFAULT_CACHE_MS = 10_000;
const MAX_CACHE_ENTRIES = 200;
const ACTION_ID_RE = /^[0-9a-f]{16}$/;
const INTERNAL_ERROR = "Laporan sesi gagal disusun.";

interface CachedReport {
  /** Bahan laporan tanpa `doneIds`; `doneIds` selalu dibaca segar tiap permintaan. */
  input: ReportInput;
  lastSeq: number;
  at: number;
}

function jsonResponse(status: number, payload: unknown): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

function invalid(message: string): SessionError {
  return new SessionError(message, "tidak-valid");
}

function errorResponse(error: unknown): Response {
  if (error instanceof SessionError) {
    const status =
      error.code === "tidak-ditemukan"
        ? 404
        : error.code === "penuh"
          ? 429
          : error.code === "konflik"
            ? 409
            : 400;
    return jsonResponse(status, { error: error.message });
  }
  return jsonResponse(500, { error: INTERNAL_ERROR });
}

/** Body mutasi wajib JSON objek; field di luar `allowed` ditolak. */
function parseObjectBody(body: unknown, allowed: readonly string[]): Record<string, unknown> {
  if (typeof body !== "string" || body.trim() === "") {
    throw invalid("Body permintaan harus berupa JSON.");
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    throw invalid("Body permintaan harus berupa JSON yang valid.");
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw invalid("Body permintaan harus berupa objek.");
  }
  const record = parsed as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (!allowed.includes(key)) {
      throw invalid(`Field "${key}" tidak dikenal.`);
    }
  }
  return record;
}

/**
 * Rute Laporan sesi. Semua di bawah `/api/` sehingga otomatis dilindungi
 * autentikasi.
 */
export function reportRoutes(options: ReportRoutesOptions): Elysia {
  const manager = options.manager;
  const cacheMs = options.cacheMs ?? DEFAULT_CACHE_MS;
  const now = options.now ?? (() => new Date());
  const sourceDeps: Omit<ReportSourceDeps, "manager"> = {
    ...(options.workspaces === undefined ? {} : { workspaces: options.workspaces }),
    ...(options.repoSelection === undefined ? {} : { repoSelection: options.repoSelection }),
    ...(options.audit === undefined ? {} : { audit: options.audit }),
    ...(options.budget === undefined ? {} : { budget: options.budget }),
    ...(options.ledger === undefined ? {} : { ledger: options.ledger }),
    ...(options.getChanges === undefined ? {} : { getChanges: options.getChanges }),
    now,
  };

  const cache = new Map<string, CachedReport>();

  async function resolveBase(
    id: string,
    fresh: boolean,
  ): Promise<{ input: ReportInput; source: ReportSourceData; nowDate: Date }> {
    const source = manager.reportSource(id);
    const lastEvent = source.events[source.events.length - 1];
    const lastSeq = lastEvent === undefined ? 0 : lastEvent.seq;
    const nowDate = now();
    const nowMs = nowDate.getTime();

    const cached = fresh ? undefined : cache.get(id);
    if (cached !== undefined && cached.lastSeq === lastSeq && nowMs - cached.at < cacheMs) {
      return { input: cached.input, source, nowDate };
    }

    const input = await collectReportInputFromSource(id, source, sourceDeps);
    if (!cache.has(id) && cache.size >= MAX_CACHE_ENTRIES) {
      const oldest = cache.keys().next().value;
      if (oldest !== undefined) cache.delete(oldest);
    }
    cache.set(id, { input, lastSeq, at: nowMs });
    return { input, source, nowDate };
  }

  function formatResponse(
    baseInput: ReportInput,
    doneIds: string[],
    status: string,
    nowDate: Date,
  ): ReportResponse {
    const report = buildSessionReport({ ...baseInput, doneIds });
    return {
      ...report,
      status,
      generatedAt: nowDate.toISOString(),
    };
  }

  const plugin = new Elysia({ name: "jejak-report-routes" })
    .get("/api/sessions/:id/report", async ({ params, query }) => {
      try {
        const fresh = query.fresh === "1";
        const { input, source, nowDate } = await resolveBase(params.id, fresh);
        const doneIds = manager.reportDone(params.id);
        return jsonResponse(200, formatResponse(input, doneIds, source.info.status, nowDate));
      } catch (error) {
        return errorResponse(error);
      }
    })
    .get("/api/sessions/:id/report.md", async ({ params, query }) => {
      try {
        let sections;
        try {
          sections = parseSections(query.sections, query.preset);
        } catch (error) {
          throw invalid(error instanceof Error ? error.message : "Parameter bagian tidak valid.");
        }
        const fresh = query.fresh === "1";
        const { input, source, nowDate } = await resolveBase(params.id, fresh);
        const doneIds = manager.reportDone(params.id);
        const report = buildSessionReport({ ...input, doneIds });
        const markdown = renderReportMarkdown(
          report,
          {
            title: source.info.title,
            status: source.info.status,
            ...(source.info.model === undefined ? {} : { model: source.info.model }),
            generatedAt: nowDate.toISOString(),
          },
          sections,
        );
        const headers: Record<string, string> = {
          "content-type": "text/markdown; charset=utf-8",
        };
        if (query.download === "1") {
          const safeId = params.id.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 8) || "sesi";
          headers["content-disposition"] = `attachment; filename="laporan-${safeId}.md"`;
        }
        return new Response(markdown, { status: 200, headers });
      } catch (error) {
        return errorResponse(error);
      }
    })
    .patch(
      "/api/sessions/:id/report/actions/:actionId",
      async ({ params, body }) => {
        try {
          if (!ACTION_ID_RE.test(params.actionId)) {
            throw invalid("Id tindakan tidak valid.");
          }
          const record = parseObjectBody(body, ["done"]);
          if (typeof record.done !== "boolean") {
            throw invalid('Field "done" harus berupa boolean.');
          }
          const { input, source, nowDate } = await resolveBase(params.id, false);
          const currentDone = manager.reportDone(params.id);
          const currentReport = buildSessionReport({ ...input, doneIds: currentDone });
          const exists = currentReport.actions.some((action) => action.id === params.actionId);
          if (!exists) {
            return jsonResponse(404, { error: "Tindakan tidak ditemukan di laporan ini." });
          }
          const nextDone = manager.setReportDone(params.id, params.actionId, record.done);
          return jsonResponse(200, formatResponse(input, nextDone, source.info.status, nowDate));
        } catch (error) {
          return errorResponse(error);
        }
      },
      { parse: "text" },
    );

  return plugin as unknown as Elysia;
}
