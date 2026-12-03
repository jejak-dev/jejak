import { expect, test } from "bun:test";
import type { AgentEvent, RunInput } from "../src/server/agent/events";
import { createSdkRunner, type SdkModule, type SdkQuery } from "../src/server/agent/sdk-runner";
import type { ClaudeLocation, ClaudeSource } from "../src/server/sdk/claude-locator";
import type { ResolvedProvider } from "../src/server/provider";

const PROVIDER: ResolvedProvider = {
  profileId: "proxy",
  baseUrl: "https://proxy.test/v1",
  apiKey: "sk-uji",
  model: "model-uji",
};

const RESULT_OK = {
  type: "result",
  subtype: "success",
  is_error: false,
  result: "selesai",
  num_turns: 1,
  usage: { input_tokens: 1, output_tokens: 1 },
};

interface Opsi {
  source: ClaudeSource;
  compiled?: boolean;
  lokasi?: ClaudeLocation | null;
  calls?: { count: number };
  jam?: { nilai: number };
}

function baseInput(): RunInput {
  return { prompt: "halo", cwd: "/tmp/kerja", provider: PROVIDER };
}

/** Jalankan satu giliran dan kembalikan opsi yang dikirim ke SDK. */
async function jalankan(opsi: Opsi): Promise<Record<string, unknown> | undefined> {
  let diterima: Record<string, unknown> | undefined;
  const module: SdkModule = {
    query(args) {
      diterima = args.options;
      const query: SdkQuery = {
        async *[Symbol.asyncIterator]() {
          yield RESULT_OK;
        },
      };
      return query;
    },
  };
  const lokasi =
    opsi.lokasi === undefined
      ? { path: "/bin/claude", version: "2.1.0", source: opsi.source }
      : opsi.lokasi;
  const calls = opsi.calls ?? { count: 0 };
  const jam = opsi.jam ?? { nilai: 1_000 };
  const locate = async (): Promise<ClaudeLocation | null> => {
    calls.count += 1;
    return lokasi;
  };
  const events: AgentEvent[] = [];
  for await (const event of createSdkRunner({
    load: async () => module,
    baseEnv: {},
    locateClaude: locate,
    isCompiled: () => opsi.compiled === true,
    now: () => jam.nilai,
  }).run(baseInput())) {
    events.push(event);
  }
  return diterima;
}

test("sumber env meneruskan pathToClaudeCodeExecutable", async () => {
  const options = await jalankan({ source: "env" });
  expect(options?.pathToClaudeCodeExecutable).toBe("/bin/claude");
});

test("sumber pengaturan meneruskan pathToClaudeCodeExecutable", async () => {
  const options = await jalankan({ source: "setting" });
  expect(options?.pathToClaudeCodeExecutable).toBe("/bin/claude");
});

test("sumber PATH tidak menimpa perilaku SDK di mode dev", async () => {
  const options = await jalankan({ source: "path", compiled: false });
  expect(options?.pathToClaudeCodeExecutable).toBeUndefined();
});

test("sumber lokasi umum tidak menimpa perilaku SDK di mode dev", async () => {
  const options = await jalankan({ source: "common", compiled: false });
  expect(options?.pathToClaudeCodeExecutable).toBeUndefined();
});

test("binary terkompilasi meneruskan jalur dari sumber apa pun", async () => {
  const path = await jalankan({ source: "path", compiled: true });
  expect(path?.pathToClaudeCodeExecutable).toBe("/bin/claude");
  const common = await jalankan({ source: "common", compiled: true });
  expect(common?.pathToClaudeCodeExecutable).toBe("/bin/claude");
});

test("lokasi null tidak menyetel apa pun", async () => {
  const options = await jalankan({ source: "env", lokasi: null });
  expect(options?.pathToClaudeCodeExecutable).toBeUndefined();
});

test("pencarian gagal tidak menggagalkan giliran", async () => {
  const options = await jalankan({ source: "env", lokasi: null });
  expect(options?.cwd).toBe("/tmp/kerja");
});

test("hasil lookup di-cache selama 30 detik", async () => {
  const calls = { count: 0 };
  const jam = { nilai: 1_000 };
  const module: SdkModule = {
    query() {
      const query: SdkQuery = {
        async *[Symbol.asyncIterator]() {
          yield RESULT_OK;
        },
      };
      return query;
    },
  };
  const locate = async (): Promise<ClaudeLocation | null> => {
    calls.count += 1;
    return { path: "/bin/claude", version: "2.1.0", source: "env" };
  };
  const runner = createSdkRunner({
    load: async () => module,
    baseEnv: {},
    locateClaude: locate,
    isCompiled: () => false,
    now: () => jam.nilai,
  });
  for (let giliran = 0; giliran < 2; giliran += 1) {
    for await (const _event of runner.run(baseInput())) {
      //Isi giliran dijalankan sampai habis.
    }
  }
  expect(calls.count).toBe(1);

  // Setelah 30 detik cache dibuang dan pencarian diulang.
  jam.nilai += 31_000;
  for await (const _event of runner.run(baseInput())) {
    //Isi giliran dijalankan sampai habis.
  }
  expect(calls.count).toBe(2);
});

test("sumber managed meneruskan pathToClaudeCodeExecutable", async () => {
  const options = await jalankan({ source: "managed" });
  expect(options?.pathToClaudeCodeExecutable).toBe("/bin/claude");
});

const TOO_OLD =
  "This Claude Code (version 2.1.294) is too old to read MCP servers over stdin, " +
  "so the MCP server delivery strategy currently selected is not supported. " +
  "Update the Claude Code you start through pathToClaudeCodeExecutable to " +
  "2.1.326 or newer, or set mcpServersDelivery: 'argv'.";

/** Kumpulkan event satu giliran dengan modul SDK pengganti. */
async function eventsOf(module: SdkModule): Promise<AgentEvent[]> {
  const events: AgentEvent[] = [];
  for await (const event of createSdkRunner({
    load: async () => module,
    baseEnv: {},
    locateClaude: async () => ({ path: "/bin/claude", version: "2.1.294", source: "setting" }),
    isCompiled: () => false,
    now: () => 1_000,
  }).run(baseInput())) {
    events.push(event);
  }
  return events;
}

test("galat CLI terlalu lama yang dilempar diterjemahkan ke Bahasa Indonesia", async () => {
  const module: SdkModule = {
    query() {
      throw new Error(TOO_OLD);
    },
  };
  const events = await eventsOf(module);
  const error = events.find((event) => event.type === "error");
  expect(error !== undefined && "message" in error ? error.message : "").toContain(
    "terlalu lama untuk SDK terpasang",
  );
  const result = events.find((event) => event.type === "result");
  expect(result !== undefined && result.type === "result" ? result.error : "").toContain(
    "butuh 2.1.326 atau lebih baru",
  );
});

test("galat CLI terlalu lama yang datang sebagai pesan hasil ikut diterjemahkan", async () => {
  const module: SdkModule = {
    query() {
      const query: SdkQuery = {
        async *[Symbol.asyncIterator]() {
          yield {
            type: "result",
            subtype: "error_during_execution",
            is_error: true,
            errors: [TOO_OLD],
            num_turns: 1,
          };
        },
      };
      return query;
    },
  };
  const events = await eventsOf(module);
  const result = events.find((event) => event.type === "result");
  expect(result !== undefined && result.type === "result" ? result.error : "").toContain(
    "Claude Code 2.1.294 di /bin/claude terlalu lama",
  );
});
