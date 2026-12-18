import { Elysia } from "elysia";
import type { AuditStore } from "../audit/audit-store";
import { recordAudit } from "../audit/record";
import { resolveProvider, type ProviderRegistry } from "../provider";
import {
  NaratorError,
  parseNaratorRequest,
  type NaratorRequest,
  type NaratorService,
} from "../narator/service";
import {
  parseNaratorSettings,
  type NaratorSettings,
  type NaratorSettingsStore,
} from "../narator/settings-store";

const KEEP_ALIVE_MS = 15_000;
const encoder = new TextEncoder();

export interface NaratorRoutesOptions {
  service: Pick<NaratorService, "ask">;
  /** Penyimpanan pengaturan model narator; bila diisi, rute GET/PUT aktif. */
  settings?: NaratorSettingsStore;
  /** Pemuat registry provider untuk memvalidasi pilihan profil/model narator. */
  loadRegistry?: () => Promise<ProviderRegistry>;
  /** Penyimpanan log audit; tanpa opsi ini tidak ada pencatatan. */
  audit?: AuditStore;
  /** Selang keep-alive baris kosong (ms); default 15.000. */
  keepAliveMs?: number;
}

function jsonResponse(status: number, payload: unknown): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

function parseJsonBody(body: unknown): unknown {
  if (typeof body !== "string" || body.trim() === "") {
    throw new NaratorError("Body permintaan harus berupa JSON.", "tidak-valid");
  }
  try {
    return JSON.parse(body);
  } catch {
    throw new NaratorError("Body permintaan harus berupa JSON yang valid.", "tidak-valid");
  }
}

function parseBody(body: unknown): NaratorRequest {
  return parseNaratorRequest(parseJsonBody(body));
}

/**
 * Rute narator (`/api/narator/stream`). Terpasang di bawah `/api/` sehingga
 * otomatis dilindungi guard Host/Origin dan autentikasi global.
 */
export function naratorRoutes(options: NaratorRoutesOptions): Elysia {
  const keepAliveMs = options.keepAliveMs ?? KEEP_ALIVE_MS;

  const plugin = new Elysia({ name: "jejak-narator-routes" }).post(
    "/api/narator/stream",
    ({ body, request }) => {
      let parsed: NaratorRequest;
      try {
        parsed = parseBody(body);
      } catch (error) {
        const message =
          error instanceof Error && error.message !== "" ? error.message : "Permintaan tidak valid.";
        return jsonResponse(400, { error: message });
      }

      // NDJSON: {"type":"delta","text"} berulang, lalu satu "done" atau "error".
      // Baris kosong berkala menjaga sambungan tetap hidup selama model berpikir.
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
          keepAlive = setInterval(() => write(""), keepAliveMs);

          void (async () => {
            try {
              const result = await options.service.ask(parsed, {
                signal: abort.signal,
                onDelta: (text) => send({ type: "delta", text }),
              });
              send({
                type: "done",
                answer: result.answer,
                profil: result.profileId,
                ...(result.model === undefined ? {} : { model: result.model }),
              });
            } catch (error) {
              send({
                type: "error",
                message:
                  error instanceof Error && error.message !== ""
                    ? error.message
                    : "gagal menjawab pertanyaan",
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
  );

  if (options.settings !== undefined) {
    const store = options.settings;
    plugin
      .get("/api/narator/settings", () => store.get())
      .put(
        "/api/narator/settings",
        async ({ body }) => {
          let next: NaratorSettings;
          try {
            next = parseNaratorSettings(parseJsonBody(body));
          } catch (error) {
            const message =
              error instanceof Error && error.message !== ""
                ? error.message
                : "Permintaan tidak valid.";
            return jsonResponse(400, { error: message });
          }

          if (
            options.loadRegistry !== undefined &&
            (next.profileId !== undefined || next.model !== undefined)
          ) {
            try {
              const registry = await options.loadRegistry();
              resolveProvider(registry, {
                ...(next.profileId === undefined ? {} : { profileId: next.profileId }),
                ...(next.model === undefined ? {} : { model: next.model }),
              });
            } catch (error) {
              const message =
                error instanceof Error && error.message !== ""
                  ? error.message
                  : "Profil atau model narator tidak valid.";
              return jsonResponse(400, { error: message });
            }
          }

          const saved = store.set(next);
          recordAudit(options.audit, {
            kind: "pengaturan",
            summary:
              saved.model !== undefined
                ? `Model narator diatur ke ${saved.model}`
                : saved.profileId !== undefined
                  ? `Profil narator diatur ke ${saved.profileId}`
                  : "Model narator dikembalikan ke bawaan",
            meta: { aksi: "narator-model" },
          });
          return saved;
        },
        { parse: "text" },
      );
  }

  return plugin as unknown as Elysia;
}
