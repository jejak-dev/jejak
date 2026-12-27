import { expect, test } from "bun:test";
import type { AgentEvent } from "../src/server/agent/events";
import { createSdkRunner, type SdkModule } from "../src/server/agent/sdk-runner";

const stream = (event: unknown) => ({ type: "stream_event", parent_tool_use_id: null, event });
const RESULT = {
  type: "result",
  subtype: "success",
  is_error: false,
  result: "selesai",
  num_turns: 1,
  usage: { input_tokens: 10, output_tokens: 40 },
};

/** Satu panggilan model; `jedaMs` disisipkan sebelum tiap delta (waktu nyata). */
function call(jedaMs: number): unknown[] {
  const delta = stream({
    type: "content_block_delta",
    delta: { type: "text_delta", text: "a".repeat(20) },
  });
  return [
    stream({ type: "message_start" }),
    stream({ type: "content_block_start", content_block: { type: "text" } }),
    ...[delta, delta, delta].flatMap((message) => [jedaMs, message]),
    stream({ type: "message_delta", usage: { output_tokens: 40 } }),
    stream({ type: "message_stop" }),
  ];
}

/** Angka di antara pesan berarti jeda (ms). */
async function run(steps: unknown[], steer = false): Promise<AgentEvent[]> {
  const module: SdkModule = {
    query({ prompt }) {
      return {
        async *[Symbol.asyncIterator]() {
          // Mode steer: SDK membaca pesan pertama, jadi tak ada lagi yang tertunda.
          if (typeof prompt !== "string") {
            await (prompt as AsyncIterable<unknown>)[Symbol.asyncIterator]().next();
          }
          for (const step of steps) {
            if (typeof step === "number") await Bun.sleep(step);
            else yield step;
          }
        },
      };
    },
  };
  const runner = createSdkRunner({ load: async () => module, baseEnv: {} });
  const events: AgentEvent[] = [];
  for await (const event of runner.run({
    prompt: "halo",
    cwd: "/tmp/kerja",
    provider: { profileId: "proxy", model: "model-profil" },
    ...(steer ? { registerSteer: () => {} } : {}),
  })) {
    events.push(event);
  }
  return events;
}

function resultOf(events: AgentEvent[]) {
  const results = events.filter((event) => event.type === "result");
  expect(results).toHaveLength(1);
  return results[0] as Extract<AgentEvent, { type: "result" }>;
}

test("speed ikut di event result", async () => {
  const { speed } = resultOf(await run([...call(120), RESULT]));
  expect(speed?.outputTokens).toBe(40);
  expect(speed?.calls).toBe(1);
  expect(speed!.genMs).toBeGreaterThanOrEqual(300);
});

test("tanpa panggilan terukur tak ada speed", async () => {
  expect("speed" in resultOf(await run([...call(0), RESULT]))).toBe(false);
});

test("hasil perantara steer tetap terakumulasi", async () => {
  const events = await run(
    [...call(120), { ...RESULT, queued_turn_count: 1 }, ...call(120), RESULT],
    true,
  );
  const { speed } = resultOf(events);
  expect(speed?.calls).toBe(2);
  expect(speed?.outputTokens).toBe(80);
});
