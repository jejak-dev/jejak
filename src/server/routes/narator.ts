import { Elysia } from "elysia";
import {
  NaratorError,
  parseNaratorRequest,
  type NaratorRequest,
  type NaratorService,
} from "../narator/service";

const KEEP_ALIVE_MS = 15_000;
const encoder = new TextEncoder();

export interface NaratorRoutesOptions {
  service: Pick<NaratorService, "ask">;
  /** Selang keep-alive baris kosong (ms); default 15.000. */
  keepAliveMs?: number;
}

function jsonResponse(status: number, payload: unknown): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

function parseBody(body: unknown): NaratorRequest {
  if (typeof body !== "string" || body.trim() === "") {
    throw new NaratorError("Body permintaan harus berupa JSON.", "tidak-valid");
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    throw new NaratorError("Body permintaan harus berupa JSON yang valid.", "tidak-valid");
  }
  return parseNaratorRequest(parsed);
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
              send({ type: "done", answer: result.answer });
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

  return plugin as unknown as Elysia;
}
