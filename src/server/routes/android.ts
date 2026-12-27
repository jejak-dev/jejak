import { Elysia } from "elysia";
import { AndroidError, type AndroidManager } from "../android/android-manager";
import { parseQualityChoice } from "../android/quality";
import type { AuditStore } from "../audit/audit-store";
import { recordAudit } from "../audit/record";

export interface AndroidRoutesOptions {
  /** Dibaca per permintaan; `undefined` berarti fitur mati (503). */
  manager?: () => AndroidManager | undefined;
  audit?: AuditStore;
}

/** Penanda bahwa respons HTTP harus dinaikkan menjadi WebSocket Android. */
export const ANDROID_UPGRADE_HEADER = "x-jejak-android-upgrade";

const DISABLED = "Android dimatikan. Nyalakan di Pengaturan atau jalankan Jejak dengan JEJAK_ANDROID=1.";

function json(status: number, payload: unknown): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

const STATUS = {
  "tidak-valid": 400,
  "tidak-ditemukan": 404,
  "belum-diizinkan": 409,
  konflik: 409,
  batas: 429,
  gagal: 502,
} as const;

/** Ambil satu field string wajib dari body JSON. */
function field(body: unknown, name: string): string {
  let parsed: unknown;
  try {
    parsed = JSON.parse(typeof body === "string" ? body : "");
  } catch {
    throw new AndroidError("Body permintaan harus berupa JSON yang valid.", "tidak-valid");
  }
  const record = (typeof parsed === "object" && parsed !== null ? parsed : {}) as Record<string, unknown>;
  const value = record[name];
  if (typeof value !== "string" || value === "" || value.length > 200 || Object.keys(record).length !== 1) {
    throw new AndroidError(`Body harus berisi "${name}" saja.`, "tidak-valid");
  }
  return value;
}

export function androidRoutes(options: AndroidRoutesOptions = {}): Elysia {
  const plugin = new Elysia({ name: "jejak-android-routes" });

  const run = async (action: (manager: AndroidManager) => Promise<unknown>): Promise<unknown> => {
    const manager = options.manager?.();
    if (manager === undefined) return json(503, { error: DISABLED });
    try {
      return await action(manager);
    } catch (error) {
      if (error instanceof AndroidError) return json(STATUS[error.code], { error: error.message });
      return json(502, { error: "Perintah Android gagal." });
    }
  };
  const note = (label: string, action: string, meta: Record<string, string>): void =>
    recordAudit(options.audit, {
      kind: "pengaturan",
      summary: `Android ${label}`,
      meta: { aksi: `android-${action}`, ...meta },
    });

  return plugin
    .get("/api/android", () => run((manager) => manager.overview()))
    .post(
      "/api/android/avds/start",
      ({ body }) =>
        run(async (manager) => {
          const name = field(body, "name");
          const serial = await manager.startAvd(name);
          note(`menyalakan AVD ${name}`, "avd-nyala", { avd: name, serial });
          return json(202, { ok: true });
        }),
      { parse: "text" },
    )
    .post(
      "/api/android/avds/stop",
      ({ body }) =>
        run(async (manager) => {
          const serial = field(body, "serial");
          await manager.stopAvd(serial);
          note(`mematikan emulator ${serial}`, "avd-mati", { serial });
          return { ok: true };
        }),
      { parse: "text" },
    )
    .post(
      "/api/android/screenshot",
      ({ body }) =>
        run(async (manager) => {
          const png = await manager.screenshot(field(body, "serial"));
          return new Response(png as Uint8Array<ArrayBuffer>, {
            headers: { "content-type": "image/png", "cache-control": "no-store" },
          });
        }),
      { parse: "text" },
    )
    .get("/api/android/ws", ({ request }) =>
      run(async (manager) => {
        const origin = request.headers.get("origin");
        if (origin !== null) {
          let originHost: string | undefined;
          try {
            originHost = new URL(origin).host;
          } catch {
            originHost = undefined;
          }
          if (originHost === undefined || originHost !== request.headers.get("host")) {
            return json(403, { error: "Origin tidak diizinkan." });
          }
        }
        const query = new URL(request.url).searchParams;
        const serial = query.get("serial") ?? "";
        const quality = parseQualityChoice(query.get("quality"));
        if (serial === "" || quality === undefined) {
          return json(400, { error: "Parameter serial atau quality tidak valid." });
        }
        if ((request.headers.get("upgrade") ?? "").toLowerCase() !== "websocket") {
          return json(426, { error: "Butuh upgrade WebSocket." });
        }
        await manager.requireDevice(serial);
        return new Response(null, {
          status: 204,
          headers: { [ANDROID_UPGRADE_HEADER]: JSON.stringify([encodeURIComponent(serial), quality]) },
        });
      }),
    ) as unknown as Elysia;
}

/** Naikkan respons bertanda menjadi WebSocket; selain itu teruskan apa adanya. */
export function maybeUpgradeAndroid(
  request: Request,
  response: Response | undefined,
  server: { upgrade?(request: Request, options?: unknown): boolean } | undefined,
): Response | undefined {
  const marker = response?.headers.get(ANDROID_UPGRADE_HEADER);
  if (marker === undefined || marker === null) return response;
  const [serial, quality] = JSON.parse(marker) as [string, string];
  const data = { kind: "android", serial: decodeURIComponent(serial), quality };
  if (server?.upgrade?.(request, { data }) === true) return undefined;
  return json(500, { error: "Upgrade WebSocket gagal." });
}
