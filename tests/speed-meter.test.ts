import { describe, expect, test } from "bun:test";
import { createSpeedMeter } from "../src/server/agent/speed-meter";

type Step = [at: number, message: unknown];

function stream(event: unknown, extra: Record<string, unknown> = {}): unknown {
  return { type: "stream_event", parent_tool_use_id: null, event, ...extra };
}

const start = (ttft?: number, extra: Record<string, unknown> = {}) =>
  stream({ type: "message_start" }, { ...(ttft === undefined ? {} : { ttft_ms: ttft }), ...extra });
const block = (type: string) => stream({ type: "content_block_start", content_block: { type } });
const delta = (value: Record<string, string>) =>
  stream({ type: "content_block_delta", delta: value });
const text = (value = "kata ") => delta({ type: "text_delta", text: value });
const usage = (tokens: number) =>
  stream({ type: "message_delta", usage: { output_tokens: tokens } });
const stop = stream({ type: "message_stop" });

/** Satu panggilan teks: blok di `at`, `count` delta, ditutup di `end`. */
function textCall(at: number, end: number, tokens: number, count = 10, ttft?: number): Step[] {
  const deltas: Step[] = Array.from({ length: count }, (_, i) => [
    at + 25 + i * ((end - at - 26) / count),
    text("kata ".repeat(Math.ceil(tokens / count))),
  ]);
  return [[at, start(ttft)], [at, block("text")], ...deltas, [end, usage(tokens)], [end, stop]];
}

function measure(steps: Step[]) {
  const meter = createSpeedMeter();
  for (const [at, message] of steps) meter.observe(message, at);
  return meter.result();
}

/** Urutan dari pengukuran SDK nyata ke Ollama. */
const MEASURED: Step[] = [
  [39840, start(39352)],
  [39841, block("tool_use")],
  [39841, delta({ type: "input_json_delta", partial_json: '{"file_path":"a.ts"}' })],
  [39853, stream({ type: "content_block_stop" })],
  [39854, usage(58)],
  [39854, stop],
  [40301, start(393)],
  [40301, block("text")],
  ...Array.from({ length: 160 }, (_, i): Step => [40302 + i * 51, text()]),
  [48461, usage(162)],
  [48461, stop],
];

describe("createSpeedMeter", () => {
  test("urutan hasil ukur: hanya panggilan kedua yang dihitung, tunggu awal dari keduanya", () => {
    const speed = measure(MEASURED);
    expect(speed).toEqual({ outputTokens: 161, genMs: 8160, calls: 1, ttftMs: 19873 });
    expect((speed!.outputTokens * 1000) / speed!.genMs).toBeCloseTo(19.7, 1);
  });

  test("ttft ditambah jeda sampai blok pertama; tanpa ttft_ms field tak ada", () => {
    const steps = textCall(1000, 3000, 40, 10, 200);
    steps[0] = [900, start(200)];
    expect(measure(steps)?.ttftMs).toBe(300);
    expect(measure(textCall(1000, 3000, 40))).toEqual({ outputTokens: 40, genMs: 2000, calls: 1 });
  });

  test("awal jawaban yang ditahan provider lalu dikirim sekaligus tidak ikut dihitung", () => {
    // Bentuk aliran DeepSeek lewat agregator: 200 huruf tiba di momen pertama.
    const steps: Step[] = [
      [3415, start(3415)],
      [3415, block("thinking")],
      [3415, delta({ type: "thinking_delta", thinking: "a".repeat(150) })],
      [3420, delta({ type: "thinking_delta", thinking: "a".repeat(50) })],
      ...Array.from({ length: 10 }, (_, i): Step => [3500 + i * 60, text("a".repeat(40))]),
      [4115, usage(150)],
      [4115, stop],
    ];
    expect(measure(steps)).toEqual({ outputTokens: 100, genMs: 700, calls: 1, ttftMs: 3415 });
  });

  test("kiriman sekaligus tidak dihitung", () => {
    const steps: Step[] = [
      [0, start(10)],
      [0, block("text")],
      ...Array.from({ length: 20 }, (): Step => [900, text()]),
      [1000, usage(50)],
      [1000, stop],
    ];
    expect(measure(steps)).toBeUndefined();
  });

  test("terlalu singkat atau terlalu sedikit token tidak dihitung", () => {
    expect(measure(textCall(0, 299, 40))).toBeUndefined();
    expect(measure(textCall(0, 2000, 15))).toBeUndefined();
  });

  test("penalaran tersembunyi dilewati", () => {
    const steps: Step[] = [
      [0, start()],
      [0, block("text")],
      [100, text("ya")],
      [200, text("ya")],
      [300, text("ya")],
      [1000, usage(500)],
      [1000, stop],
    ];
    expect(measure(steps)).toBeUndefined();
  });

  test("blok thinking ikut dihitung, termasuk yang disembunyikan isinya", () => {
    for (const kind of ["thinking", "redacted_thinking"]) {
      const steps: Step[] = [
        [0, start()],
        [0, block(kind)],
        [100, delta({ type: "thinking_delta", thinking: "a" })],
        [200, delta({ type: "signature_delta", signature: "s" })],
        [500, block("text")],
        [600, text("ya")],
        [1000, usage(500)],
        [1000, stop],
      ];
      expect(measure(steps)).toEqual({ outputTokens: 500, genMs: 1000, calls: 1 });
    }
  });

  test("subagent diabaikan", () => {
    const sub = textCall(0, 2000, 40).map(([at, message]): Step => [
      at,
      { ...(message as object), parent_tool_use_id: "tu-1" },
    ]);
    expect(measure(sub)).toBeUndefined();
    expect(measure([...textCall(0, 2000, 40), ...sub])?.calls).toBe(1);
  });

  test("panggilan terputus dibuang saat panggilan baru mulai", () => {
    const partial = textCall(0, 2000, 40).slice(0, -1);
    expect(measure(partial)).toBeUndefined();
    expect(measure([...partial, ...textCall(3000, 4000, 30)])).toEqual({
      outputTokens: 30,
      genMs: 1000,
      calls: 1,
    });
  });

  test("dua panggilan dijumlah, ttft dirata-rata, usage terakhir menang", () => {
    const second = textCall(5000, 6000, 30, 10, 301);
    second.splice(-2, 0, [5999, usage(5)]);
    expect(measure([...textCall(0, 2000, 40, 10, 100), ...second])).toEqual({
      outputTokens: 70,
      genMs: 3000,
      calls: 2,
      ttftMs: 201,
    });
  });

  test("masukan sampah tidak melempar", () => {
    const meter = createSpeedMeter();
    const junk = [
      null,
      undefined,
      1,
      "x",
      [],
      {},
      { type: "stream_event" },
      { type: "stream_event", event: null },
      stream({ type: "message_delta", usage: null }),
      start(),
      stream({ type: "content_block_start" }),
      stream({ type: "content_block_delta", delta: 5 }),
      stream({ type: "message_delta", usage: { output_tokens: "9" } }),
      stop,
    ];
    for (const message of junk) expect(() => meter.observe(message, 1)).not.toThrow();
    expect(meter.result()).toBeUndefined();
  });
});
