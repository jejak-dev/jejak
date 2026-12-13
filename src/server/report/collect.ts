import { extractSandboxViolations } from "../sandbox/build-options";
import { redactSecrets } from "../security/redact";
import { detectTestCommand, parseTestCounts } from "./test-detect";
import type { CommandRun, ReportEvent, TestRun } from "./types";

const FILE_EDIT_TOOLS = new Set(["Edit", "Write", "MultiEdit", "NotebookEdit"]);
const MAX_COMMAND_CHARS = 300;
const MAX_PERMISSION_DETAIL_CHARS = 120;
const MAX_SUMMARY_CHARS = 600;

export interface CollectedDenied {
  seq: number;
  name: string;
  detail: string;
  message?: string;
}

export interface FileEdit {
  seq: number;
  path: string;
}

export interface CollectedEvents {
  commands: CommandRun[];
  tests: TestRun[];
  permissions: {
    asked: number;
    allowed: number;
    denied: CollectedDenied[];
  };
  sandbox: { seq: number; line: string }[];
  fileEdits: FileEdit[];
  lastEditSeq?: number;
  summary: { text: string; source: "agent" | "kosong" };
  basedOnSeq: number;
}

/** Rapikan spasi, samarkan rahasia, lalu potong; dipakai untuk teks yang tampil di laporan. */
function clip(text: string, max: number): string {
  const flat = redactSecrets(text).text.replace(/\s+/g, " ").trim();
  return flat.length <= max ? flat : `${flat.slice(0, Math.max(0, max - 1)).trimEnd()}…`;
}

function clipKeepingLines(text: string, max: number): string {
  const tidy = redactSecrets(text).text.replace(/\r\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  if (tidy.length <= max) return tidy;
  return `${tidy.slice(0, Math.max(0, max - 1)).trimEnd()}…`;
}

function stringProp(input: unknown, keys: readonly string[]): string | undefined {
  if (typeof input !== "object" || input === null) return undefined;
  const record = input as Record<string, unknown>;
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" && value.trim() !== "") return value;
  }
  return undefined;
}

function summarizePermissionInput(name: string, input: unknown): string {
  if (typeof input === "string") return clip(input, MAX_PERMISSION_DETAIL_CHARS);
  if (name === "Bash") {
    const cmd = stringProp(input, ["command"]);
    if (cmd !== undefined) return clip(cmd, MAX_PERMISSION_DETAIL_CHARS);
  }
  const path = stringProp(input, ["file_path", "notebook_path", "path", "command", "url"]);
  return path !== undefined ? clip(path, MAX_PERMISSION_DETAIL_CHARS) : "";
}

/**
 * Mengumpulkan bukti terstruktur dari rangkaian event sesi (perintah, tes,
 * izin, pelanggaran sandbox, suntingan berkas, dan ringkasan jawaban).
 */
export function collectFromEvents(events: readonly ReportEvent[]): CollectedEvents {
  const pendingBash = new Map<string, { seq: number; command: string }>();
  const permRequests = new Map<string, { seq: number; name: string; input: unknown }>();

  const commands: CommandRun[] = [];
  const tests: TestRun[] = [];
  const denied: CollectedDenied[] = [];
  const sandbox: { seq: number; line: string }[] = [];
  const fileEdits: FileEdit[] = [];

  let asked = 0;
  let allowed = 0;
  let lastEditSeq: number | undefined;
  let lastOkResultSummary: string | undefined;
  let lastAgentText = "";
  let basedOnSeq = 0;

  for (const item of events) {
    if (item.seq > basedOnSeq) basedOnSeq = item.seq;
    const { event } = item;

    if (event.type === "tool_call") {
      if (event.name === "Bash") {
        const command = stringProp(event.input, ["command"]);
        if (command !== undefined) {
          pendingBash.set(event.id, { seq: item.seq, command });
        }
      } else if (FILE_EDIT_TOOLS.has(event.name)) {
        lastEditSeq = item.seq;
        const path = stringProp(event.input, ["file_path", "notebook_path", "path"]);
        if (path !== undefined) {
          fileEdits.push({ seq: item.seq, path });
        }
      }
      continue;
    }

    if (event.type === "tool_result") {
      for (const line of extractSandboxViolations(event.output)) {
        sandbox.push({ seq: item.seq, line: redactSecrets(line).text });
      }
      const bashCall = pendingBash.get(event.id);
      if (bashCall !== undefined) {
        pendingBash.delete(event.id);
        const clipped = clip(bashCall.command, MAX_COMMAND_CHARS);
        commands.push({
          seq: bashCall.seq,
          command: clipped,
          ok: !event.isError,
        });
        const framework = detectTestCommand(bashCall.command);
        if (framework !== undefined) {
          const counts = parseTestCounts(framework, event.output);
          const hasFailures = counts.failed !== undefined && counts.failed > 0;
          const run: TestRun = {
            seq: bashCall.seq,
            command: clipped,
            framework,
            ok: !event.isError && !hasFailures,
          };
          if (counts.passed !== undefined) run.passed = counts.passed;
          if (counts.failed !== undefined) run.failed = counts.failed;
          if (counts.skipped !== undefined) run.skipped = counts.skipped;
          tests.push(run);
        }
      }
      continue;
    }

    if (event.type === "permission_request") {
      asked += 1;
      permRequests.set(event.id, { seq: item.seq, name: event.name, input: event.input });
      continue;
    }

    if (event.type === "permission_resolved") {
      if (event.decision === "allow") {
        allowed += 1;
      } else {
        const req = permRequests.get(event.id);
        const name = req?.name ?? "tool";
        const detail = summarizePermissionInput(name, req?.input);
        const entry: CollectedDenied = { seq: item.seq, name, detail };
        if (event.message !== undefined) entry.message = event.message;
        denied.push(entry);
      }
      continue;
    }

    if (event.type === "result") {
      if (event.ok) {
        lastOkResultSummary = event.summary?.trim() ?? "";
      }
      continue;
    }

    if (event.type === "text" && event.parentToolUseId === undefined) {
      if (event.text.trim() !== "") {
        lastAgentText = event.text;
      }
    }
  }

  const rawSummary =
    lastOkResultSummary !== undefined && lastOkResultSummary !== ""
      ? lastOkResultSummary
      : lastAgentText.trim();

  const summary: { text: string; source: "agent" | "kosong" } =
    rawSummary === ""
      ? { text: "", source: "kosong" }
      : { text: clipKeepingLines(rawSummary, MAX_SUMMARY_CHARS), source: "agent" };

  return {
    commands,
    tests,
    permissions: { asked, allowed, denied },
    sandbox,
    fileEdits,
    ...(lastEditSeq !== undefined ? { lastEditSeq } : {}),
    summary,
    basedOnSeq,
  };
}
