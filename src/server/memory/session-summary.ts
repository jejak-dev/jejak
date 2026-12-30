import { isAbsolute, relative, sep } from "node:path";
import type { AgentEvent } from "../agent/events";
import { MEMORY_BODY_MAX, MEMORY_TITLE_MAX } from "./memory-files";
import { toSlash } from "../platform";

export const SESSION_SUMMARY_PREFIX = "Ringkasan sesi: ";
/** Label jawaban akhir; isinya sebaris atau mulai di baris berikutnya. */
export const SESSION_ANSWER_LABEL = "Jawaban akhir:";
/** Catatan penutup bila giliran terakhir gagal. */
export const SESSION_FAILED_NOTE = "Catatan: giliran terakhir berakhir gagal.";

const FILE_TOOLS = new Set(["Edit", "Write", "MultiEdit", "NotebookEdit"]);
const MAX_FILES = 8;

export interface SessionSummary {
  title: string;
  body: string;
}

function clip(text: string, max: number): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length <= max ? flat : `${flat.slice(0, Math.max(0, max - 1)).trimEnd()}…`;
}

/** Potong tanpa meratakan baris, supaya markdown jawaban tetap utuh. */
function clipKeepingLines(text: string, max: number): string {
  const tidy = text.replace(/\r\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  if (tidy.length <= max) return tidy;
  return `${tidy.slice(0, Math.max(0, max - 1)).trimEnd()}…`;
}

/** Buang blok lampiran yang ditempel UI di akhir pesan pengguna. */
function withoutAttachments(text: string): string {
  const index = text.indexOf("\n\nLampiran:\n");
  return index === -1 ? text : text.slice(0, index);
}

function filePathOf(input: unknown): string | undefined {
  if (typeof input !== "object" || input === null) return undefined;
  const record = input as Record<string, unknown>;
  for (const key of ["file_path", "notebook_path", "path"]) {
    const value = record[key];
    if (typeof value === "string" && value !== "") return value;
  }
  return undefined;
}

/**
 * Tampilkan jalur berkas relatif terhadap `cwd` bila berada di dalamnya.
 *
 * Jalur di luar `cwd` (atau tanpa `cwd`) tetap absolut, supaya catatan tak
 * menyesatkan. Jalur relatif juga dibiarkan apa adanya.
 */
function tampilkanJalur(path: string, cwd: string | undefined): string {
  if (cwd === undefined || cwd === "") return path;
  try {
    if (!isAbsolute(path)) return path;
    const rel = relative(cwd, path);
    if (rel === "" || rel.startsWith("..") || isAbsolute(rel)) return path;
    return sep === "\\" ? toSlash(rel) : rel;
  } catch {
    return path;
  }
}

/**
 * Ringkasan deterministik satu sesi (tanpa panggilan model): permintaan awal,
 * berkas yang diubah, jumlah perintah, dan jawaban akhir agent. Sesi yang tak
 * melakukan apa-apa selain menjawab satu pesan tidak diringkas.
 *
 * `cwd` dipakai supaya jalur berkas ditulis relatif terhadap folder kerja
 * (jalur di luar folder itu tetap absolut).
 */
export function buildSessionSummary(
  title: string,
  events: readonly AgentEvent[],
  cwd?: string,
): SessionSummary | undefined {
  const prompts = events.filter((event) => event.type === "user_message");
  let commands = 0;
  let toolCalls = 0;
  const files: string[] = [];
  let finalText = "";
  let lastResult: Extract<AgentEvent, { type: "result" }> | undefined;
  for (const event of events) {
    if (event.type === "tool_call" && event.parentToolUseId === undefined) {
      toolCalls += 1;
      if (event.name === "Bash") commands += 1;
      if (FILE_TOOLS.has(event.name)) {
        const path = filePathOf(event.input);
        if (path !== undefined && !files.includes(path)) files.push(path);
      }
    } else if (event.type === "text" && event.parentToolUseId === undefined) {
      finalText = event.text;
    } else if (event.type === "result") {
      lastResult = event;
    }
  }
  if (toolCalls === 0 && prompts.length < 2) return undefined;

  const lines: string[] = [];
  const first = prompts[0];
  if (first !== undefined) lines.push(`Permintaan: ${clip(withoutAttachments(first.text), 300)}`);
  if (prompts.length > 1) lines.push(`Giliran: ${prompts.length + 1}`);
  if (files.length > 0) {
    const shown = files
      .slice(0, MAX_FILES)
      .map((path) => tampilkanJalur(path, cwd))
      .join(", ");
    const more = files.length > MAX_FILES ? ` (+${files.length - MAX_FILES} lainnya)` : "";
    lines.push(`Berkas diubah: ${shown}${more}`);
  }
  if (commands > 0) lines.push(`Perintah dijalankan: ${commands}`);
  const answer = lastResult?.summary?.trim() || finalText.trim();
  const note =
    lastResult !== undefined && !lastResult.ok ? SESSION_FAILED_NOTE : "";
  if (answer !== "") {
    // Jawaban memakai sisa anggaran badan memory, bukan batas tetap pendek.
    const used = lines.join("\n").length + (lines.length > 0 ? 1 : 0);
    const reserve = note === "" ? 0 : note.length + 1;
    const budget = Math.max(200, MEMORY_BODY_MAX - used - reserve - SESSION_ANSWER_LABEL.length - 1);
    const text = clipKeepingLines(answer, budget);
    lines.push(text.includes("\n") ? `${SESSION_ANSWER_LABEL}\n${text}` : `${SESSION_ANSWER_LABEL} ${text}`);
  }
  if (note !== "") lines.push(note);

  return {
    title: clip(`${SESSION_SUMMARY_PREFIX}${title}`, MEMORY_TITLE_MAX),
    body: lines.join("\n").slice(0, MEMORY_BODY_MAX),
  };
}
