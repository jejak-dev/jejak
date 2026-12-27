import { Elysia } from "elysia";
import type { AuditStore } from "../audit/audit-store";
import { recordAudit } from "../audit/record";
import type { CommitStyleStore } from "../commit/style-store";
import { parseCommitStyle, type CommitStyleSettings } from "../../shared/commit-style";

export interface CommitStyleRoutesOptions {
  store: CommitStyleStore;
  audit?: AuditStore;
}

function jsonResponse(status: number, payload: unknown): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

/** `/api/commit-style`; di bawah `/api/` sehingga dilindungi guard global. */
export function commitStyleRoutes(options: CommitStyleRoutesOptions): Elysia {
  const plugin = new Elysia({ name: "jejak-commit-style-routes" })
    .get("/api/commit-style", () => options.store.get())
    .put(
      "/api/commit-style",
      ({ body }) => {
        let next: CommitStyleSettings;
        try {
          if (typeof body !== "string") throw new Error("Body permintaan harus berupa JSON.");
          let raw: unknown;
          try {
            raw = JSON.parse(body);
          } catch {
            throw new Error("Body permintaan harus berupa JSON yang valid.");
          }
          next = parseCommitStyle(raw);
        } catch (error) {
          return jsonResponse(400, {
            error: error instanceof Error ? error.message : "Permintaan tidak valid.",
          });
        }
        const saved = options.store.set(next);
        // Isi templat dan teks atribusi tidak dicatat.
        recordAudit(options.audit, {
          kind: "pengaturan",
          summary: `Gaya pesan commit diatur ke ${saved.style}`,
          meta: {
            aksi: "gaya-commit",
            gaya: saved.style,
            bahasa: saved.language,
            atribusi: saved.attribution,
          },
        });
        return saved;
      },
      { parse: "text" },
    );
  return plugin as unknown as Elysia;
}
