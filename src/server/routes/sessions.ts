import { EFFORT_INVALID_MESSAGE, isEffortLevel, type EffortLevel } from "../agent/effort";
import { Elysia } from "elysia";
import { realpath } from "node:fs/promises";
import { getAcpAgent } from "../acp/agent-defs";
import type { ProviderSelection } from "../provider";
import type { AuditStore } from "../audit/audit-store";
import { recordAudit } from "../audit/record";
import { sessionRepoView, type SessionRepoSource } from "../files/repo-root";
import type { RepoSelectionStore } from "../files/repo-selection";
import {
  HARNESS_MODEL_RE,
  SessionError,
  type AsideExchange,
  type CreateSessionInput,
  type SessionInfo,
  type SessionManager,
  type WorkspaceResolver,
} from "../sessions/session-manager";

export interface SessionRoutesOptions {
  manager: SessionManager;
  /** Dipakai untuk menghitung `workspaceRepos` saat satu sesi dibaca. */
  workspaces?: WorkspaceResolver;
  /** Penyimpanan pilihan repo per folder untuk menyaring `workspaceRepos` otomatis. */
  repoSelection?: RepoSelectionStore;
  /** Penyimpanan log audit; tanpa opsi ini tidak ada pencatatan. */
  audit?: AuditStore;
}

const KEEP_ALIVE_MS = 15_000;
const encoder = new TextEncoder();

function jsonResponse(status: number, payload: unknown): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

function errorResponse(error: unknown): Response {
  if (error instanceof SessionError) {
    const status = error.code === "tidak-ditemukan" ? 404 : error.code === "penuh" ? 429 : error.code === "konflik" ? 409 : 400;
    return jsonResponse(status, { error: error.message });
  }
  const message = error instanceof Error ? error.message : "Permintaan tidak valid.";
  return jsonResponse(400, { error: message });
}

function invalid(message: string): SessionError {
  return new SessionError(message, "tidak-valid");
}

export function parseJsonBody(body: unknown): unknown {
  if (typeof body !== "string" || body.trim() === "") {
    throw invalid("Body permintaan harus berupa JSON.");
  }
  try {
    return JSON.parse(body);
  } catch {
    throw invalid("Body permintaan harus berupa JSON yang valid.");
  }
}

/** `""` berarti bawaan model; `undefined` berarti field tak dikirim. */
export function parseEffort(value: unknown): EffortLevel | "" | undefined {
  if (value === undefined) return undefined;
  if (value === "" || isEffortLevel(value)) return value;
  throw invalid(EFFORT_INVALID_MESSAGE);
}

export interface ParsedCreateEngine {
  id: string;
  model?: string;
}

export type ParsedCreateBody = CreateSessionInput & {
  engine?: ParsedCreateEngine;
};

export function parseCreateBody(body: unknown): ParsedCreateBody {
  const parsed = parseJsonBody(body);
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw invalid("Body permintaan harus berupa objek.");
  }

  const record = parsed as Record<string, unknown>;
  const selection: ProviderSelection = {};
  for (const key of ["profileId", "model", "lightModel"] as const) {
    const value = record[key];
    if (value === undefined) continue;
    if (typeof value !== "string") {
      throw invalid(`Field ${key} harus berupa string.`);
    }
    const trimmed = value.trim();
    if (trimmed !== "") selection[key] = trimmed;
  }

  let engine: ParsedCreateEngine | undefined;
  if (record.engine !== undefined) {
    if (typeof record.engine !== "string") {
      throw invalid("Field engine harus berupa string.");
    }
    const trimmed = record.engine.trim();
    const def = getAcpAgent(trimmed);
    if (def === undefined) {
      throw invalid(`Mesin "${trimmed}" tidak dikenal.`);
    }
    if (Object.keys(selection).length > 0) {
      throw invalid("Sesi dengan mesin agent eksternal tidak memakai profil/model provider.");
    }
    engine = { id: def.id };
  }

  if (record.engineModel !== undefined) {
    if (typeof record.engineModel !== "string") {
      throw invalid("Field engineModel harus berupa string.");
    }
    if (engine === undefined) {
      throw invalid("Field engineModel hanya bisa dipakai bersama engine.");
    }
    const trimmed = record.engineModel.trim();
    if (!HARNESS_MODEL_RE.test(trimmed)) {
      throw invalid("Field engineModel harus 1-100 karakter (huruf, angka, ., _, :, -).");
    }
    engine.model = trimmed;
  }

  const input: ParsedCreateBody = {
    prompt: record.prompt as string,
    cwd: record.cwd as string,
    ...(engine === undefined ? { selection } : { engine }),
  };
  if (typeof record.title === "string") {
    input.title = record.title;
  }
  const effort = parseEffort(record.effort);
  if (effort !== undefined && effort !== "") input.effort = effort;
  if (record.permissionMode !== undefined) {
    if (typeof record.permissionMode !== "string") {
      throw invalid("Field permissionMode harus berupa string.");
    }
    input.permissionMode = record.permissionMode;
  }
  if (record.workspaceId !== undefined) {
    // Tipe tetap divalidasi di manager agar galatnya seragam.
    input.workspaceId = record.workspaceId as string;
  }
  if (record.confirmBypass !== undefined) {
    if (typeof record.confirmBypass !== "boolean") {
      throw invalid("Field confirmBypass harus berupa boolean.");
    }
    input.confirmBypass = record.confirmBypass;
  }
  if (record.worktree !== undefined) {
    if (typeof record.worktree !== "boolean") {
      throw invalid("Field worktree harus berupa boolean.");
    }
    input.worktree = record.worktree;
  }
  if (record.sandbox !== undefined) {
    if (record.sandbox !== "standar" && record.sandbox !== "mati") {
      throw invalid('Field sandbox hanya "standar" atau "mati".');
    }
    input.sandbox = record.sandbox;
  }
  return input;
}

function parseMessagesBody(body: unknown): string {
  const parsed = parseJsonBody(body);
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw invalid("Body permintaan harus berupa objek.");
  }
  const record = parsed as Record<string, unknown>;
  if (typeof record.text !== "string") {
    throw invalid("Field text harus berupa string.");
  }
  return record.text;
}

function parseSearchBody(body: unknown): string {
  const parsed = parseJsonBody(body);
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw invalid("Body permintaan harus berupa objek.");
  }
  const record = parsed as Record<string, unknown>;
  if (typeof record.query !== "string") {
    throw invalid("Field query harus berupa string.");
  }
  return record.query;
}

const MAX_ASIDE_HISTORY = 6;
const MAX_ASIDE_HISTORY_CHARS = 12_000;

function parseAsideHistory(value: unknown): AsideExchange[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) throw invalid("Field history harus berupa array.");
  if (value.length > MAX_ASIDE_HISTORY) {
    throw invalid(`Field history maksimal ${MAX_ASIDE_HISTORY} entri.`);
  }
  let total = 0;
  const history = value.map((item: unknown) => {
    const entry = (typeof item === "object" && item !== null ? item : {}) as Record<string, unknown>;
    if (typeof entry.question !== "string" || typeof entry.answer !== "string") {
      throw invalid("Tiap entri history harus berisi question dan answer berupa string.");
    }
    total += entry.question.length + entry.answer.length;
    return { question: entry.question, answer: entry.answer };
  });
  if (total > MAX_ASIDE_HISTORY_CHARS) {
    throw invalid(`Field history maksimal ${MAX_ASIDE_HISTORY_CHARS} karakter.`);
  }
  return history;
}

function parseBtwBody(body: unknown): { question: string; history?: AsideExchange[] } {
  const parsed = parseJsonBody(body);
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw invalid("Body permintaan harus berupa objek.");
  }
  const record = parsed as Record<string, unknown>;
  if (typeof record.question !== "string") {
    throw invalid("Field question harus berupa string.");
  }
  const history = parseAsideHistory(record.history);
  return { question: record.question, ...(history === undefined ? {} : { history }) };
}

function parseUpdateBody(body: unknown): {
  title?: string;
  archived?: boolean;
  permissionMode?: string;
  confirmBypass?: boolean;
  profileId?: string;
  model?: string;
  effort?: EffortLevel | "";
  sandbox?: "standar" | "mati";
} {
  const parsed = parseJsonBody(body);
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw invalid("Body permintaan harus berupa objek.");
  }
  const record = parsed as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (
      key !== "title" &&
      key !== "archived" &&
      key !== "permissionMode" &&
      key !== "confirmBypass" &&
      key !== "profileId" &&
      key !== "model" &&
      key !== "effort" &&
      key !== "sandbox"
    ) {
      throw invalid(`Field ${key} tidak dikenal.`);
    }
  }
  const update: {
    title?: string;
    archived?: boolean;
    permissionMode?: string;
    confirmBypass?: boolean;
    profileId?: string;
    model?: string;
    effort?: EffortLevel | "";
    sandbox?: "standar" | "mati";
  } = {};
  for (const key of ["profileId", "model"] as const) {
    const value = record[key];
    if (value === undefined) continue;
    if (typeof value !== "string" || value.trim() === "") {
      throw invalid(`Field ${key} harus berupa string tidak kosong.`);
    }
    update[key] = value.trim();
  }
  if (record.title !== undefined) {
    if (typeof record.title !== "string") {
      throw invalid("Field title harus berupa string.");
    }
    update.title = record.title;
  }
  if (record.archived !== undefined) {
    if (typeof record.archived !== "boolean") {
      throw invalid("Field archived harus berupa boolean.");
    }
    update.archived = record.archived;
  }
  if (record.permissionMode !== undefined) {
    if (typeof record.permissionMode !== "string") {
      throw invalid("Field permissionMode harus berupa string.");
    }
    update.permissionMode = record.permissionMode;
  }
  if (record.confirmBypass !== undefined) {
    if (typeof record.confirmBypass !== "boolean") {
      throw invalid("Field confirmBypass harus berupa boolean.");
    }
    update.confirmBypass = record.confirmBypass;
  }
  if (record.sandbox !== undefined) {
    if (record.sandbox !== "standar" && record.sandbox !== "mati") {
      throw invalid('Field sandbox hanya "standar" atau "mati".');
    }
    update.sandbox = record.sandbox;
  }
  const effort = parseEffort(record.effort);
  if (effort !== undefined) update.effort = effort;
  if (
    update.effort === undefined &&
    update.title === undefined &&
    update.archived === undefined &&
    update.permissionMode === undefined &&
    update.profileId === undefined &&
    update.model === undefined &&
    update.sandbox === undefined
  ) {
    throw invalid(
      "Minimal satu field (title, archived, permissionMode, profileId, model, effort, atau sandbox) harus diisi.",
    );
  }
  return update;
}

function parseSequence(raw: string | null): number {
  if (raw === null) return 0;
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return 0;
  const parsed = Number(trimmed);
  return Number.isSafeInteger(parsed) ? parsed : 0;
}

function frame(seq: number, event: unknown): Uint8Array {
  return encoder.encode(`id: ${seq}\nevent: agent\ndata: ${JSON.stringify(event)}\n\n`);
}

/** `workspaceRepos` dihitung saat dibaca; tanpa workspace/deteksi berarti tanpa field. */
async function withWorkspaceRepos(
  session: SessionInfo,
  resolver: WorkspaceResolver | undefined,
  repoSelection: RepoSelectionStore | undefined,
): Promise<SessionInfo & { reposSource?: SessionRepoSource }> {
  const view = await sessionRepoView(session, resolver, { selection: repoSelection });
  if (view === undefined) return session;

  let cwdReal: string | undefined;
  try {
    cwdReal = await realpath(session.cwd);
  } catch {
    cwdReal = undefined;
  }

  const visibleRepos = view.repos.filter((repo) => view.shown.has(repo.name));
  const repos = await Promise.all(
    visibleRepos.map(async (repo) => {
      let repoReal: string | undefined;
      if (!repo.missing) {
        try {
          repoReal = await realpath(repo.path);
        } catch {
          repoReal = undefined;
        }
      }
      return {
        name: repo.name,
        primary: cwdReal !== undefined && repoReal === cwdReal,
        missing: repo.missing,
      };
    }),
  );
  return { ...session, workspaceRepos: repos, reposSource: view.source };
}

function endFrame(status: string): Uint8Array {
  return encoder.encode(`event: end\ndata: ${JSON.stringify({ status })}\n\n`);
}

function parseAnswers(value: unknown): Record<string, string> | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw invalid("Field answers harus berupa objek.");
  }
  const entries = Object.entries(value as Record<string, unknown>);
  if (entries.length > 20) throw invalid("Terlalu banyak jawaban.");
  const out: Record<string, string> = {};
  for (const [question, answer] of entries) {
    if (typeof answer !== "string" || question.length > 1000 || answer.length > 2000) {
      throw invalid("Jawaban harus berupa teks yang tidak terlalu panjang.");
    }
    out[question] = answer;
  }
  return out;
}

export function sessionRoutes(options: SessionRoutesOptions): Elysia {
  const manager = options.manager;
  const audit = options.audit;

  const plugin = new Elysia({ name: "jejak-session-routes" })
    .post(
      "/api/sessions",
      async ({ body }) => {
        try {
          const { engine, ...input } = parseCreateBody(body);
          const session = await manager.create(
            input,
            engine === undefined
              ? undefined
              : {
                  harness: engine.id,
                  ...(engine.model === undefined ? {} : { harnessModel: engine.model }),
                },
          );
          if (session.worktree !== undefined) {
            recordAudit(audit, {
              kind: "git",
              sessionId: session.id,
              summary: "Worktree dibuat",
              meta: { aksi: "worktree-buat" },
            });
          }
          return jsonResponse(201, { session });
        } catch (error) {
          return errorResponse(error);
        }
      },
      { parse: "text" },
    )
    // POST agar kueri tidak masuk URL; sengaja tanpa audit.
    .post(
      "/api/sessions/search",
      async ({ body, request }) => {
        try {
          const query = parseSearchBody(body);
          return jsonResponse(200, await manager.searchTranscripts(query, { signal: request.signal }));
        } catch (error) {
          return errorResponse(error);
        }
      },
      { parse: "text" },
    )
    .get("/api/sessions", () => {
      return { sessions: manager.list() };
    })
    .get("/api/sessions/:id", async ({ params }) => {
      const session = manager.get(params.id);
      if (session === undefined) {
        return jsonResponse(404, { error: `Sesi "${params.id}" tidak ditemukan.` });
      }
      return {
        session: await withWorkspaceRepos(session, options.workspaces, options.repoSelection),
      };
    })
    .patch(
      "/api/sessions/:id",
      async ({ params, body }) => {
        try {
          const update = parseUpdateBody(body);
          const current = manager.get(params.id);
          if (current === undefined) {
            return jsonResponse(404, { error: `Sesi "${params.id}" tidak ditemukan.` });
          }
          // Dicek sebelum rename agar permintaan gabungan yang ditolak tidak
          // sempat mengubah judul.
          if (update.archived !== undefined && current.status === "berjalan") {
            throw new SessionError("Hentikan sesi dulu.", "konflik");
          }
          let session = current;
          if (update.title !== undefined) {
            session = manager.rename(params.id, update.title);
            recordAudit(audit, {
              kind: "pengaturan",
              sessionId: params.id,
              summary: "Sesi diganti nama",
              meta: { aksi: "ganti-nama" },
            });
          }
          if (update.archived !== undefined) {
            session = manager.setArchived(params.id, update.archived);
            recordAudit(audit, {
              kind: "pengaturan",
              sessionId: params.id,
              summary: "Sesi diarsipkan",
              meta: { aksi: update.archived ? "arsip" : "buka-arsip" },
            });
          }
          if (update.permissionMode !== undefined) {
            session = manager.setPermissionMode(
              params.id,
              update.permissionMode,
              update.confirmBypass,
            );
            recordAudit(audit, {
              kind: "pengaturan",
              sessionId: params.id,
              summary: "Mode izin sesi diganti",
              meta: { aksi: "ganti-mode", mode: update.permissionMode },
            });
          }
          if (update.profileId !== undefined || update.model !== undefined) {
            session = await manager.setProvider(params.id, {
              ...(update.profileId === undefined ? {} : { profileId: update.profileId }),
              ...(update.model === undefined ? {} : { model: update.model }),
            });
            recordAudit(audit, {
              kind: "pengaturan",
              sessionId: params.id,
              summary: "Provider/model sesi diganti",
              meta: { aksi: "ganti-provider", profil: session.profileId, model: session.model ?? "" },
            });
          }
          if (update.effort !== undefined) {
            session = manager.setEffort(params.id, update.effort);
            recordAudit(audit, {
              kind: "pengaturan",
              sessionId: params.id,
              summary: "Upaya model sesi diganti",
              meta: { aksi: "ganti-upaya", upaya: update.effort === "" ? "bawaan" : update.effort },
            });
          }
          if (update.sandbox !== undefined) {
            session = manager.setSandbox(params.id, update.sandbox);
            recordAudit(audit, {
              kind: "pengaturan",
              sessionId: params.id,
              summary: update.sandbox === "mati" ? "Sandbox sesi dimatikan" : "Sandbox sesi dinyalakan",
              meta: { aksi: update.sandbox === "mati" ? "sandbox-mati" : "sandbox-standar" },
            });
          }
          return { session };
        } catch (error) {
          return errorResponse(error);
        }
      },
      { parse: "text" },
    )
    .delete(
      "/api/sessions/:id",
      ({ params }) => {
        try {
          manager.delete(params.id);
          recordAudit(audit, {
            kind: "pengaturan",
            sessionId: params.id,
            summary: "Sesi dihapus",
            meta: { aksi: "hapus" },
          });
          return { ok: true };
        } catch (error) {
          return errorResponse(error);
        }
      },
      { parse: "text" },
    )
    .post(
      "/api/sessions/:id/messages",
      async ({ params, body }) => {
        try {
          const text = parseMessagesBody(body);
          const result = await manager.send(params.id, text);
          return jsonResponse(200, { ok: true, queued: result.queued });
        } catch (error) {
          return errorResponse(error);
        }
      },
      { parse: "text" },
    )
    .post(
      "/api/sessions/:id/rewind",
      async ({ params, body }) => {
        try {
          const parsed = parseJsonBody(body);
          if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
            throw invalid("Body permintaan harus berupa objek.");
          }
          const eventSeq = (parsed as Record<string, unknown>).eventSeq;
          if (typeof eventSeq !== "number" || !Number.isSafeInteger(eventSeq)) {
            throw invalid("Field eventSeq harus berupa bilangan bulat.");
          }
          const result = await manager.rewindConversation(params.id, eventSeq);
          return jsonResponse(200, { text: result.text });
        } catch (error) {
          return errorResponse(error);
        }
      },
      { parse: "text" },
    )
    .post(
      "/api/sessions/:id/btw",
      async ({ params, body }) => {
        try {
          const { question, history } = parseBtwBody(body);
          const result = await manager.askAside(params.id, question, { history });
          return jsonResponse(200, result);
        } catch (error) {
          return errorResponse(error);
        }
      },
      { parse: "text" },
    )
    .post(
      "/api/sessions/:id/btw/stream",
      ({ params, body, request }) => {
        // Galat yang bisa diketahui sebelum model dipanggil tetap jadi status HTTP.
        let parsed: ReturnType<typeof parseBtwBody>;
        try {
          parsed = parseBtwBody(body);
          if (manager.get(params.id) === undefined) {
            throw new SessionError(`Sesi "${params.id}" tidak ditemukan.`, "tidak-ditemukan");
          }
        } catch (error) {
          return errorResponse(error);
        }

        // NDJSON: {"type":"delta","text"} berulang, lalu satu "done" atau "error".
        // Baris kosong berkala menjaga sambungan tetap hidup selama model masih
        // membaca percakapan; tanpa itu server memutus sambungan yang diam.
        const abort = new AbortController();
        let keepAlive: ReturnType<typeof setInterval> | undefined;
        const stopKeepAlive = (): void => {
          if (keepAlive !== undefined) {
            clearInterval(keepAlive);
            keepAlive = undefined;
          }
        };
        const stop = (): void => {
          abort.abort();
          stopKeepAlive();
        };
        request.signal.addEventListener("abort", stop, { once: true });
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            const write = (line: string): void => {
              if (abort.signal.aborted) return;
              try {
                controller.enqueue(encoder.encode(`${line}\n`));
              } catch {
                stop();
              }
            };
            const send = (payload: unknown): void => write(JSON.stringify(payload));
            keepAlive = setInterval(() => write(""), KEEP_ALIVE_MS);
            void (async () => {
              try {
                const result = await manager.askAside(params.id, parsed.question, {
                  history: parsed.history,
                  signal: abort.signal,
                  onDelta: (text) => send({ type: "delta", text }),
                });
                send({ type: "done", ...result });
              } catch (error) {
                send({
                  type: "error",
                  message: error instanceof Error ? error.message : "gagal menjawab pertanyaan",
                });
              } finally {
                stopKeepAlive();
                request.signal.removeEventListener("abort", stop);
                try {
                  controller.close();
                } catch {
                  // Aliran sudah dibatalkan klien.
                }
              }
            })();
          },
          cancel() {
            stop();
          },
        });
        return new Response(stream, {
          headers: {
            "content-type": "application/x-ndjson; charset=utf-8",
            "cache-control": "no-cache",
          },
        });
      },
      { parse: "text" },
    )
    .delete(
      "/api/sessions/:id/queue/:queueId",
      ({ params }) => {
        try {
          manager.removeQueued(params.id, params.queueId);
          return jsonResponse(200, { ok: true });
        } catch (error) {
          return errorResponse(error);
        }
      },
    )
    .post("/api/sessions/:id/queue/:queueId/send-now", ({ params }) => {
      try {
        manager.sendQueuedNow(params.id, params.queueId);
        return jsonResponse(200, { ok: true });
      } catch (error) {
        return errorResponse(error);
      }
    })
    .post("/api/sessions/:id/queue/:queueId/steer", ({ params }) => {
      try {
        manager.steerQueued(params.id, params.queueId);
        return jsonResponse(200, { ok: true });
      } catch (error) {
        return errorResponse(error);
      }
    })
    .post("/api/sessions/:id/tasks/:taskId/stop", async ({ params }) => {
      try {
        await manager.stopBackgroundTask(params.id, params.taskId);
        return jsonResponse(200, { ok: true });
      } catch (error) {
        return errorResponse(error);
      }
    })
    .post("/api/sessions/:id/interrupt", ({ params }) => {
      if (manager.get(params.id) === undefined) {
        return jsonResponse(404, { error: `Sesi "${params.id}" tidak ditemukan.` });
      }
      return { ok: true, interrupted: manager.interrupt(params.id) };
    })
    .get("/api/sessions/:id/agent-skills", ({ params }) => {
      if (manager.get(params.id) === undefined) {
        return jsonResponse(404, { error: `Sesi "${params.id}" tidak ditemukan.` });
      }
      const skills = manager.agentSkills(params.id);
      if (skills === undefined) {
        return jsonResponse(400, { error: "Sesi ini bukan sesi agent eksternal." });
      }
      return { skills };
    })
    .get("/api/sessions/:id/events", ({ params, query, request }) => {
      const { id } = params;
      if (manager.get(id) === undefined) {
        return jsonResponse(404, { error: `Sesi "${id}" tidak ditemukan.` });
      }

      const headerAfter = request.headers.get("last-event-id");
      const after =
        headerAfter !== null
          ? parseSequence(headerAfter)
          : parseSequence(typeof query.after === "string" ? query.after : null);

      const abort = new AbortController();
      let keepAlive: ReturnType<typeof setInterval> | undefined;
      const stopKeepAlive = (): void => {
        if (keepAlive !== undefined) {
          clearInterval(keepAlive);
          keepAlive = undefined;
        }
      };
      const stop = (): void => {
        abort.abort();
        stopKeepAlive();
      };
      request.signal.addEventListener("abort", stop, { once: true });

      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          keepAlive = setInterval(() => {
            try {
              controller.enqueue(encoder.encode(": ping\n\n"));
            } catch {
              stop();
            }
          }, KEEP_ALIVE_MS);

          void (async () => {
            try {
              for await (const item of manager.events(id, { after, signal: abort.signal })) {
                if (abort.signal.aborted) break;
                controller.enqueue(frame(item.seq, item.event));
              }
              if (!abort.signal.aborted) {
                controller.enqueue(endFrame(manager.get(id)?.status ?? "selesai"));
              }
            } catch {
              // Stream ditutup; tidak ada yang perlu diteruskan ke klien.
            } finally {
              stopKeepAlive();
              request.signal.removeEventListener("abort", stop);
              try {
                controller.close();
              } catch {
                // Stream sudah dibatalkan klien.
              }
            }
          })();
        },
        cancel() {
          stop();
        },
      });

      return new Response(stream, {
        headers: {
          "content-type": "text/event-stream; charset=utf-8",
          "cache-control": "no-cache",
          connection: "keep-alive",
        },
      });
    })
    .post(
      "/api/sessions/:id/permissions/:requestId",
      async ({ params, body }) => {
        try {
          const parsed = parseJsonBody(body);
          if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
            throw invalid("Body permintaan harus berupa objek.");
          }

          const record = parsed as Record<string, unknown>;
          const decision = record.decision as string;

          if (decision !== "allow" && decision !== "deny") {
            throw invalid("Field decision harus berupa 'allow' atau 'deny'.");
          }

          const message = typeof record.message === "string" ? record.message : undefined;

          const answers = parseAnswers(record.answers);

          await manager.resolvePermission(
            params.id,
            params.requestId,
            decision as "allow" | "deny",
            message,
            answers,
          );

          return jsonResponse(200, { ok: true });
        } catch (error) {
          if (error instanceof SessionError && error.code === "tidak-ditemukan") {
            return jsonResponse(404, { error: error.message });
          }
          return errorResponse(error);
        }
      },
      { parse: "text" },
    )
    .post(
      "/api/sessions/:id/continue",
      async ({ params }) => {
        try {
          const result = await manager.continue(params.id);
          recordAudit(audit, {
            kind: "pengaturan",
            sessionId: params.id,
            summary: "Sesi dilanjutkan",
            meta: { aksi: "lanjutkan-sesi" },
          });
          return jsonResponse(200, { ok: true, queued: result.queued });
        } catch (error) {
          return errorResponse(error);
        }
      },
      { parse: "text" },
    );

  return plugin as unknown as Elysia;
}
