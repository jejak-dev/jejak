export interface TestCounts {
  passed?: number;
  failed?: number;
  skipped?: number;
}

const ANSI_RE = /\x1B\[[0-9;?]*[ -/]*[@-~]/g;

/** Normalisasi perintah dengan membuang spasi berlebih untuk perbandingan. */
export function normalizeCommand(cmd: string): string {
  return cmd.trim().replace(/\s+/g, " ");
}

/** Pisahkan rangkaian perintah shell (`&&`, `||`, `;`, `|`, baris baru) dengan menjaga kutipan. */
function splitShellSegments(command: string): string[] {
  const segments: string[] = [];
  let current = "";
  let quote: "'" | '"' | null = null;
  let escape = false;

  for (let i = 0; i < command.length; i += 1) {
    const ch = command[i]!;
    if (escape) {
      current += ch;
      escape = false;
      continue;
    }
    if (quote !== null) {
      if (ch === "\\" && quote === '"') {
        current += ch;
        escape = true;
      } else {
        if (ch === quote) quote = null;
        current += ch;
      }
      continue;
    }
    if (ch === "\\") {
      current += ch;
      escape = true;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      current += ch;
      continue;
    }
    if (ch === ";" || ch === "\n" || ch === "|") {
      if (ch === "|" && command[i + 1] === "|") i += 1;
      if (current.trim() !== "") segments.push(current.trim());
      current = "";
      continue;
    }
    if (ch === "&" && command[i + 1] === "&") {
      i += 1;
      if (current.trim() !== "") segments.push(current.trim());
      current = "";
      continue;
    }
    current += ch;
  }
  if (current.trim() !== "") segments.push(current.trim());
  return segments;
}

/** Buang awalan variabel lingkungan dan pembungkus seperti `timeout 60`, `env`, `time`. */
function stripCommandPrefixes(segment: string): string {
  let rest = segment.trim();
  while (rest !== "") {
    // Awalan variabel lingkungan: FOO=1, FOO="bar baz", FOO='bar'
    const envAssign = /^[A-Za-z_][A-Za-z0-9_]*=(?:"(?:[^"\\]|\\.)*"|'[^']*'|\S*)\s+/.exec(rest);
    if (envAssign !== null) {
      rest = rest.slice(envAssign[0].length).trimStart();
      continue;
    }
    // Pembungkus `env` beserta opsi pendek
    const envCmd = /^env(?:\s+(?:-[a-zA-Z]+(?:\s+\S+)?))*\s+/.exec(rest);
    if (envCmd !== null) {
      rest = rest.slice(envCmd[0].length).trimStart();
      continue;
    }
    // Pembungkus `timeout [opsi] <durasi>`
    const timeoutCmd =
      /^timeout(?:\s+(?:--[a-zA-Z0-9-]+(?:=\S+)?|-[a-zA-Z](?:\s+\S+)?))*\s+\d+(?:\.\d+)?[smhd]?\s+/.exec(
        rest,
      );
    if (timeoutCmd !== null) {
      rest = rest.slice(timeoutCmd[0].length).trimStart();
      continue;
    }
    // Pembungkus umum lainnya
    const wrapper = /^(?:time|nohup|command|exec)\s+/.exec(rest);
    if (wrapper !== null) {
      rest = rest.slice(wrapper[0].length).trimStart();
      continue;
    }
    const niceCmd = /^nice(?:\s+-n\s+-?\d+|\s+--adjustment=-?\d+)?\s+/.exec(rest);
    if (niceCmd !== null) {
      rest = rest.slice(niceCmd[0].length).trimStart();
      continue;
    }
    break;
  }
  return rest;
}

function detectSegmentFramework(rawSegment: string): string | undefined {
  const seg = stripCommandPrefixes(rawSegment);
  if (seg === "") return undefined;

  if (/^bun(?:\s+-\S+)*\s+test(?:\s|$)/.test(seg)) return "bun";
  if (/^php\s+artisan\s+test(?:\s|$)/.test(seg)) return "artisan";
  if (/^(?:php\s+)?(?:\.?\/)?(?:vendor\/bin\/)?pest(?:\s|$)/.test(seg)) return "pest";
  if (/^(?:php\s+)?(?:\.?\/)?(?:vendor\/bin\/)?phpunit(?:\s|$)/.test(seg)) return "phpunit";
  if (
    /^(?:(?:npx|bunx|pnpx)\s+(?:-[a-zA-Z0-9-]+\s+)*|(?:pnpm|yarn)\s+(?:exec\s+)?|(?:\.?\/)?node_modules\/\.bin\/)?vitest(?:\s|$)/.test(
      seg,
    )
  ) {
    return "vitest";
  }
  if (
    /^(?:(?:npx|bunx|pnpx)\s+(?:-[a-zA-Z0-9-]+\s+)*|(?:pnpm|yarn)\s+(?:exec\s+)?|(?:\.?\/)?node_modules\/\.bin\/)?jest(?:\s|$)/.test(
      seg,
    )
  ) {
    return "jest";
  }
  if (/^(?:npm|pnpm|yarn)\s+(?:run\s+)?test(?::[a-zA-Z0-9_-]+)?(?:\s|$)/.test(seg)) return "npm";
  if (/^go\s+test(?:\s|$)/.test(seg)) return "go";
  if (/^(?:\S*\/)?pytest(?:\s|$)/.test(seg)) return "pytest";
  if (/^(?:\S*\/)?python3?(?:\.\d+)?\s+-m\s+pytest(?:\s|$)/.test(seg)) return "pytest";
  if (/^cargo(?:\s+\+\S+)?\s+test(?:\s|$)/.test(seg)) return "cargo";

  const tokens = seg.split(/\s+/);
  const head = tokens[0] ?? "";
  if (/^(?:\.?\/)?mvnw?$/.test(head)) {
    if (tokens.slice(1).some((tok) => tok === "test" || tok === "verify")) return "maven";
  }
  if (/^(?:\.?\/)?gradlew?$/.test(head)) {
    if (tokens.slice(1).some((tok) => /^(?::?[A-Za-z0-9_-]+:)*test$/.test(tok))) return "gradle";
  }

  return undefined;
}

/**
 * Mengenali apakah sebuah perintah Bash menjalankan framework tes yang dikenal.
 * Mengembalikan nama framework atau `undefined`.
 */
export function detectTestCommand(command: string): string | undefined {
  if (typeof command !== "string" || command.trim() === "") return undefined;
  for (const segment of splitShellSegments(command)) {
    const framework = detectSegmentFramework(segment);
    if (framework !== undefined) return framework;
  }
  return undefined;
}

function lastNumber(text: string, re: RegExp): number | undefined {
  let found: number | undefined;
  const globalRe = new RegExp(re.source, re.flags.includes("g") ? re.flags : `${re.flags}g`);
  for (const match of text.matchAll(globalRe)) {
    if (match[1] !== undefined) found = Number(match[1]);
  }
  return found;
}

function parseBunCounts(output: string): TestCounts {
  const counts: TestCounts = {};
  const passed = lastNumber(output, /\b(\d+)\s+pass\b/i);
  const failed = lastNumber(output, /\b(\d+)\s+fail\b/i);
  const skipped = lastNumber(output, /\b(\d+)\s+skip\b/i);
  if (passed !== undefined) counts.passed = passed;
  if (failed !== undefined) counts.failed = failed;
  if (skipped !== undefined) counts.skipped = skipped;
  return counts;
}

function parseGoCounts(output: string): TestCounts {
  let passed = 0;
  let failed = 0;
  let skipped = 0;
  for (const line of output.split(/\r?\n/)) {
    if (/^\s*---\s+PASS:/.test(line)) passed += 1;
    else if (/^\s*---\s+FAIL:/.test(line)) failed += 1;
    else if (/^\s*---\s+SKIP:/.test(line)) skipped += 1;
  }
  if (passed === 0 && failed === 0 && skipped === 0) return {};
  const counts: TestCounts = {};
  if (passed > 0) counts.passed = passed;
  if (failed > 0) counts.failed = failed;
  if (skipped > 0) counts.skipped = skipped;
  return counts;
}

function parsePhpunitCounts(output: string): TestCounts {
  const okMatch = lastNumber(output, /\bOK\s*\((\d+)\s+tests?\b/i);
  if (okMatch !== undefined) return { passed: okMatch };

  let summaryLine: string | undefined;
  for (const match of output.matchAll(/^\s*Tests:\s*\d+\s*,\s*Assertions:\s*\d+.*$/gim)) {
    summaryLine = match[0];
  }
  if (summaryLine === undefined) return {};

  const total = lastNumber(summaryLine, /\bTests:\s*(\d+)\b/i);
  if (total === undefined) return {};
  const failures = lastNumber(summaryLine, /\bFailures:\s*(\d+)\b/i);
  const errors = lastNumber(summaryLine, /\bErrors:\s*(\d+)\b/i);
  const skipped = lastNumber(summaryLine, /\bSkipped:\s*(\d+)\b/i);
  const failedTotal = (failures ?? 0) + (errors ?? 0);
  const counts: TestCounts = {
    passed: Math.max(0, total - failedTotal - (skipped ?? 0)),
  };
  if (failures !== undefined || errors !== undefined) counts.failed = failedTotal;
  if (skipped !== undefined) counts.skipped = skipped;
  return counts;
}

function parseTestsLineCounts(output: string): TestCounts {
  let line: string | undefined;
  for (const match of output.matchAll(/^\s*Tests:?\s+(.+)$/gim)) {
    const body = match[1] ?? "";
    if (/\b\d+\s+(?:passed|failed|skipped)\b/i.test(body)) {
      line = body;
    }
  }
  if (line === undefined) return {};
  const counts: TestCounts = {};
  const passed = lastNumber(line, /\b(\d+)\s+passed\b/i);
  const failed = lastNumber(line, /\b(\d+)\s+failed\b/i);
  const skipped = lastNumber(line, /\b(\d+)\s+skipped\b/i);
  if (passed !== undefined) counts.passed = passed;
  if (failed !== undefined) counts.failed = failed;
  if (skipped !== undefined) counts.skipped = skipped;
  return counts;
}

function parsePytestCounts(output: string): TestCounts {
  let summary: string | undefined;
  for (const match of output.matchAll(/(?:^|=+)\s*([^=\n]+?)\s+in\s+\d+(?:\.\d+)?s\b/gim)) {
    const body = match[1] ?? "";
    if (/\b\d+\s+(?:passed|failed|skipped|errors?)\b/i.test(body)) {
      summary = body;
    }
  }
  if (summary === undefined) return {};
  const counts: TestCounts = {};
  const passed = lastNumber(summary, /\b(\d+)\s+passed\b/i);
  const failed = lastNumber(summary, /\b(\d+)\s+failed\b/i);
  const errors = lastNumber(summary, /\b(\d+)\s+errors?\b/i);
  const skipped = lastNumber(summary, /\b(\d+)\s+skipped\b/i);
  if (passed !== undefined) counts.passed = passed;
  if (failed !== undefined || errors !== undefined) {
    counts.failed = (failed ?? 0) + (errors ?? 0);
  }
  if (skipped !== undefined) counts.skipped = skipped;
  return counts;
}

function parseMavenCounts(output: string): TestCounts {
  const re = /Tests run:\s*(\d+),\s*Failures:\s*(\d+),\s*Errors:\s*(\d+),\s*Skipped:\s*(\d+)(.*)/gi;
  let best: RegExpExecArray | null = null;
  let last: RegExpExecArray | null = null;
  let match: RegExpExecArray | null;
  while ((match = re.exec(output)) !== null) {
    last = match;
    if (!/Time elapsed/i.test(match[5] ?? "")) best = match;
  }
  const chosen = best ?? last;
  if (chosen === null) return {};
  const run = Number(chosen[1]);
  const failed = Number(chosen[2]) + Number(chosen[3]);
  const skipped = Number(chosen[4]);
  return {
    passed: Math.max(0, run - failed - skipped),
    failed,
    skipped,
  };
}

function parseCargoCounts(output: string): TestCounts {
  let last: RegExpExecArray | null = null;
  const re = /test result:\s*(?:ok|FAILED)\.\s*(\d+)\s+passed;\s*(\d+)\s+failed;\s*(\d+)\s+ignored;/gi;
  let match: RegExpExecArray | null;
  while ((match = re.exec(output)) !== null) {
    last = match;
  }
  if (last === null) return {};
  return {
    passed: Number(last[1]),
    failed: Number(last[2]),
    skipped: Number(last[3]),
  };
}

/**
 * Mengurai jumlah tes lulus/gagal/dilewati sebisanya dari ringkasan keluaran.
 * Mengembalikan objek kosong bila format tidak dikenali (tidak menebak angka).
 */
export function parseTestCounts(framework: string, output: string): TestCounts {
  if (typeof output !== "string" || output.trim() === "") return {};
  const clean = output.replace(ANSI_RE, "");

  switch (framework) {
    case "bun":
      return parseBunCounts(clean);
    case "go":
      return parseGoCounts(clean);
    case "phpunit":
      return parsePhpunitCounts(clean);
    case "artisan": {
      const parsed = parseTestsLineCounts(clean);
      return Object.keys(parsed).length > 0 ? parsed : parsePhpunitCounts(clean);
    }
    case "pest":
    case "jest":
    case "vitest":
      return parseTestsLineCounts(clean);
    case "npm": {
      const parsed = parseTestsLineCounts(clean);
      return Object.keys(parsed).length > 0 ? parsed : parseBunCounts(clean);
    }
    case "pytest":
      return parsePytestCounts(clean);
    case "maven":
      return parseMavenCounts(clean);
    case "cargo":
      return parseCargoCounts(clean);
    default:
      return {};
  }
}
