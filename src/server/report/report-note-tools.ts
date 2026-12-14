import type { McpToolDefinition, McpToolOutcome } from "../memory/mcp-http";
import { redactSecrets } from "../security/redact";

export const REPORT_NOTE_MAX = 5;
export const REPORT_NOTE_MAX_CHARS = 300;

export type ReportNoteLevel = "perlu-dicek" | "saran";

export type ReportNoteAddResult =
  | { ok: true; count: number }
  | { ok: false; error: string };

/** Konteks tool `report_note`: sesi pemanggil. */
export interface ReportNoteToolContext {
  sessionId: string;
}

/** Adaptor penyimpanan catatan laporan sesi; ditautkan di `index.ts`. */
export interface ReportNotePort {
  add(
    sessionId: string,
    note: { text: string; level: ReportNoteLevel },
  ): ReportNoteAddResult;
}

const REPORT_NOT_READY = "Laporan sesi belum siap di server ini.";

/**
 * Pemegang adaptor catatan laporan. Jembatan MCP dibuat sebelum manajer sesi,
 * jadi port ditautkan belakangan; panggilan sebelum tautan menjawab galat.
 */
export class ReportNotePortHolder implements ReportNotePort {
  private port: ReportNotePort | undefined;

  attach(port: ReportNotePort): void {
    this.port = port;
  }

  add(
    sessionId: string,
    note: { text: string; level: ReportNoteLevel },
  ): ReportNoteAddResult {
    const port = this.port;
    if (port === undefined) {
      return { ok: false, error: REPORT_NOT_READY };
    }
    return port.add(sessionId, note);
  }
}

const ALLOWED_FIELDS = ["text", "level"] as const;

const REPORT_NOTE_DEFINITION: McpToolDefinition = {
  name: "report_note",
  description:
    "Tambahkan satu butir ke bagian 'Perlu tindakan Anda' di Laporan sesi: hal yang pengguna perlu cek atau putuskan sebelum merge dan tidak terlihat dari tes, izin, atau diff (mis. asumsi bisnis, konfigurasi produksi yang perlu disesuaikan). Satu kalimat perintah. Maks 5 per sesi. Jangan memasukkan rahasia. Bukan untuk ringkasan pekerjaan.",
  inputSchema: {
    type: "object",
    properties: {
      text: { type: "string", minLength: 1, maxLength: REPORT_NOTE_MAX_CHARS },
      level: { type: "string", enum: ["perlu-dicek", "saran"], default: "perlu-dicek" },
    },
    required: ["text"],
    additionalProperties: false,
  },
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function fail(text: string): McpToolOutcome {
  return { text, isError: true };
}

function unknownKey(args: Record<string, unknown>, allowed: readonly string[]): string | null {
  for (const key of Object.keys(args)) {
    if (!allowed.includes(key)) return key;
  }
  return null;
}

/** Tool MCP `report_note` untuk menambah catatan agent pada Laporan sesi. */
export class ReportNoteTools {
  readonly definitions: McpToolDefinition[] = [REPORT_NOTE_DEFINITION];

  constructor(private readonly port: ReportNotePort) {}

  call(ctx: ReportNoteToolContext, name: string, args: unknown): McpToolOutcome {
    if (name !== "report_note") {
      return fail(`Tool "${String(name)}" tidak dikenal.`);
    }
    if (!isRecord(args)) {
      return fail("Argumen report_note harus berupa objek.");
    }
    const extra = unknownKey(args, ALLOWED_FIELDS);
    if (extra !== null) {
      return fail(`Argumen "${extra}" tidak dikenal.`);
    }

    if (typeof args.text !== "string") {
      return fail("Field text harus berupa teks.");
    }
    const text = args.text.trim().replace(/\s+/g, " ");
    if (text.length < 1 || text.length > REPORT_NOTE_MAX_CHARS) {
      return fail(`Field text harus 1-${REPORT_NOTE_MAX_CHARS} karakter.`);
    }

    let level: ReportNoteLevel = "perlu-dicek";
    if (args.level !== undefined) {
      if (args.level !== "perlu-dicek" && args.level !== "saran") {
        return fail("Field level harus 'perlu-dicek' atau 'saran'.");
      }
      level = args.level;
    }

    if (redactSecrets(text).hits.length > 0) {
      return fail("Catatan memuat rahasia; tulis ulang tanpa nilai rahasia.");
    }

    const result = this.port.add(ctx.sessionId, { text, level });
    if (!result.ok) {
      return fail(result.error);
    }
    return {
      text: `Catatan laporan tercatat (${result.count}/${REPORT_NOTE_MAX}).`,
      isError: false,
    };
  }
}
