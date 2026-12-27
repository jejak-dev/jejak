/**
 * Pengukur kecepatan model menulis (token per detik) dari pesan mentah SDK.
 *
 * Yang diukur hanya waktu model menulis: dari blok pertama sampai
 * `message_delta` pembawa `usage.output_tokens`. Waktu tunggu awal, alat, dan
 * izin tidak ikut. Panggilan yang angkanya tak bisa dipercaya dilewati.
 */

export interface TurnSpeed {
  /** Token yang ditulis selama `genMs`; kiriman awal yang tertahan tak dihitung. */
  outputTokens: number;
  /** Lama menulis panggilan yang terukur (ms). */
  genMs: number;
  /** Jumlah panggilan model yang terukur. */
  calls: number;
  /** Rata-rata tunggu awal (ms) semua panggilan yang selesai; tak ada bila SDK tak melaporkannya. */
  ttftMs?: number;
}

/** Batas agar satu panggilan layak diukur. */
const MIN_GEN_MS = 300;
const MIN_TOKENS = 16;
const MIN_DELTA_ARRIVALS = 3;
/**
 * Sebagian provider menahan awal jawaban lalu mengirimnya sekaligus. Teks yang
 * tiba dalam jeda ini sejak blok pertama ditulis sebelum pengukuran dimulai.
 */
const HEAD_MS = 20;

interface Call {
  startedAt: number;
  ttftMs?: number;
  firstBlockAt?: number;
  tokens?: number;
  tokensAt?: number;
  /** Waktu tiba delta (ms bulat); cukup sampai syarat terpenuhi. */
  arrivals: Set<number>;
  visibleChars: number;
  /** Bagian `visibleChars` yang tiba dalam `HEAD_MS` pertama. */
  headChars: number;
  thinking: boolean;
}

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function count(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;
}

function length(value: unknown): number {
  return typeof value === "string" ? value.length : 0;
}

export function createSpeedMeter(): {
  observe(message: unknown, nowMs: number): void;
  result(): TurnSpeed | undefined;
} {
  let call: Call | undefined;
  let outputTokens = 0;
  let genMs = 0;
  let calls = 0;
  let ttftTotal = 0;
  let ttftCount = 0;

  function close(done: Call): void {
    const { firstBlockAt, tokens, tokensAt } = done;
    if (firstBlockAt === undefined || tokens === undefined || tokensAt === undefined) return;
    // Tunggu awal sah untuk semua panggilan: panggilan alat yang datang
    // sekaligus sering justru yang paling lama ditunggu.
    if (done.ttftMs !== undefined) {
      ttftTotal += done.ttftMs + (firstBlockAt - done.startedAt);
      ttftCount += 1;
    }
    const elapsed = tokensAt - firstBlockAt;
    const head = done.visibleChars === 0 ? 0 : done.headChars / done.visibleChars;
    const written = Math.round(tokens * (1 - head));
    if (elapsed < MIN_GEN_MS || written < MIN_TOKENS) return;
    if (done.arrivals.size < MIN_DELTA_ARRIVALS) return;
    // Teks terlihat lebih pendek dari jumlah token tanpa blok thinking berarti
    // ada penalaran tersembunyi yang waktunya tak terlihat.
    if (!done.thinking && done.visibleChars < tokens) return;
    outputTokens += written;
    genMs += elapsed;
    calls += 1;
  }

  return {
    observe(message, nowMs) {
      const envelope = record(message);
      if (envelope?.type !== "stream_event") return;
      if (envelope.parent_tool_use_id !== null && envelope.parent_tool_use_id !== undefined) return;
      const event = record(envelope.event);
      if (event === undefined) return;

      if (event.type === "message_start") {
        const ttftMs = count(envelope.ttft_ms);
        call = {
          startedAt: nowMs,
          ...(ttftMs === undefined ? {} : { ttftMs }),
          arrivals: new Set(),
          visibleChars: 0,
          headChars: 0,
          thinking: false,
        };
        return;
      }
      if (call === undefined) return;

      if (event.type === "content_block_start") {
        call.firstBlockAt ??= nowMs;
        const kind = record(event.content_block)?.type;
        if (kind === "thinking" || kind === "redacted_thinking") call.thinking = true;
      } else if (event.type === "content_block_delta") {
        if (call.arrivals.size < MIN_DELTA_ARRIVALS) call.arrivals.add(Math.floor(nowMs));
        const delta = record(event.delta);
        const chars = length(delta?.text) + length(delta?.thinking) + length(delta?.partial_json);
        call.visibleChars += chars;
        if (call.firstBlockAt !== undefined && nowMs - call.firstBlockAt <= HEAD_MS) {
          call.headChars += chars;
        }
      } else if (event.type === "message_delta") {
        const tokens = count(record(event.usage)?.output_tokens);
        if (tokens !== undefined) {
          call.tokens = tokens;
          call.tokensAt = nowMs;
        }
      } else if (event.type === "message_stop") {
        close(call);
        call = undefined;
      }
    },
    result() {
      if (calls === 0) return undefined;
      return {
        outputTokens,
        genMs: Math.round(genMs),
        calls,
        ...(ttftCount === 0 ? {} : { ttftMs: Math.round(ttftTotal / ttftCount) }),
      };
    },
  };
}
