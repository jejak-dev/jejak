import { expect, test } from "bun:test";
import { createRunner } from "../src/server/agent";
import type { AgentEvent, RunInput } from "../src/server/agent/events";
import {
  buildSdkEnv,
  withMaxRetries,
  createSdkRunner,
  modelIdentityNote,
  ASIDE_APPEND_NOTE,
  ASIDE_DENY_REASON,
  BACKGROUND_APPEND_NOTE,
  PLAN_MODE_APPEND_NOTE,
  SANDBOX_APPEND_NOTE,
  type SdkModule,
  type SdkQuery,
} from "../src/server/agent/sdk-runner";
import type { ResolvedProvider } from "../src/server/provider";

const API_KEY = "sk-rahasia-palsu";

const PROVIDER: ResolvedProvider = {
  profileId: "proxy",
  baseUrl: "https://proxy.test/v1",
  apiKey: API_KEY,
  model: "model-profil",
  lightModel: "model-ringan",
};

function baseInput(overrides: Partial<RunInput> = {}): RunInput {
  return { prompt: "halo", cwd: "/tmp/kerja", provider: PROVIDER, ...overrides };
}

async function collect(iterable: AsyncIterable<AgentEvent>): Promise<AgentEvent[]> {
  const events: AgentEvent[] = [];
  for await (const event of iterable) {
    events.push(event);
  }
  return events;
}

interface FakeQueryOptions {
  messages: unknown[];
  throwAfter?: number;
  error?: Error;
  onOptions?: (options: Record<string, unknown> | undefined) => void;
}

interface FakeHandle {
  module: SdkModule;
  closed: () => boolean;
}

function fakeSdk(options: FakeQueryOptions): FakeHandle {
  let closed = false;
  const module: SdkModule = {
    query(args) {
      options.onOptions?.(args.options);
      const query: SdkQuery = {
        close() {
          closed = true;
        },
        async *[Symbol.asyncIterator]() {
          for (let index = 0; index < options.messages.length; index += 1) {
            if (options.throwAfter === index) {
              throw options.error ?? new Error("kegagalan SDK");
            }
            yield options.messages[index];
          }
          if (options.throwAfter === options.messages.length) {
            throw options.error ?? new Error("kegagalan SDK");
          }
        },
      };
      return query;
    },
  };
  return { module, closed: () => closed };
}

const INIT = { type: "system", subtype: "init", session_id: "s-1", model: "model-profil" };
const TOOL_USE = {
  type: "assistant",
  parent_tool_use_id: null,
  message: {
    content: [{ type: "tool_use", id: "tu-1", name: "Read", input: { file_path: "a.ts" } }],
  },
};
const TOOL_RESULT = {
  type: "user",
  message: {
    content: [{ type: "tool_result", tool_use_id: "tu-1", content: "isi", is_error: false }],
  },
};
const RESULT_OK = {
  type: "result",
  subtype: "success",
  is_error: false,
  result: "selesai",
  total_cost_usd: 0.01,
  num_turns: 1,
  usage: { input_tokens: 10, output_tokens: 5 },
};

test("runner SDK memetakan pesan menjadi event berurutan", async () => {
  const sdk = fakeSdk({ messages: [INIT, TOOL_USE, TOOL_RESULT, RESULT_OK] });

  const events = await collect(
    createSdkRunner({ load: async () => sdk.module, baseEnv: {} }).run(baseInput()),
  );

  expect(events).toEqual([
    { type: "session", sessionId: "s-1", model: "model-profil" },
    { type: "tool_call", id: "tu-1", name: "Read", input: { file_path: "a.ts" } },
    { type: "tool_result", id: "tu-1", output: "isi", isError: false },
    {
      type: "result",
      ok: true,
      summary: "selesai",
      costUsd: 0.01,
      inputTokens: 10,
      outputTokens: 5,
      numTurns: 1,
      contextTokens: 10,
      contextEstimated: true,
    },
  ]);
});

test("options query memuat cwd, model, permissionMode, settingSources, dan env profil", async () => {
  let received: Record<string, unknown> | undefined;
  const sdk = fakeSdk({ messages: [RESULT_OK], onOptions: (options) => (received = options) });

  await collect(
    createSdkRunner({
      load: async () => sdk.module,
      baseEnv: {
        ANTHROPIC_AUTH_TOKEN: "token-langganan",
        CLAUDE_CODE_OAUTH_TOKEN: "oauth-langganan",
        ANTHROPIC_API_KEY: "key-lama",
        PATH: "/usr/bin",
      },
    }).run(baseInput()),
  );

  expect(received?.cwd).toBe("/tmp/kerja");
  expect(received?.model).toBe("model-profil");
  expect(received?.permissionMode).toBe("default");
  expect(received?.settingSources).toEqual(["project"]);

  const env = received?.env as Record<string, string | undefined>;
  expect(env.ANTHROPIC_API_KEY).toBe(API_KEY);
  expect(env.ANTHROPIC_BASE_URL).toBe("https://proxy.test/v1");
  expect(env.ANTHROPIC_MODEL).toBe("model-profil");
  expect(env.PATH).toBe("/usr/bin");
  expect("ANTHROPIC_AUTH_TOKEN" in env).toBe(false);
  expect("CLAUDE_CODE_OAUTH_TOKEN" in env).toBe(false);
});

test("permissionMode dari input diteruskan dan model dihilangkan bila tidak ada", async () => {
  let received: Record<string, unknown> | undefined;
  const sdk = fakeSdk({ messages: [RESULT_OK], onOptions: (options) => (received = options) });

  await collect(
    createSdkRunner({ load: async () => sdk.module, baseEnv: {} }).run(
      baseInput({ provider: { profileId: "tanpa-model" }, permissionMode: "plan" }),
    ),
  );

  expect(received?.permissionMode).toBe("plan");
  expect("model" in (received ?? {})).toBe(false);
});

test("buildSdkEnv membuang env profil lain tanpa memutasi base", () => {
  const base = {
    ANTHROPIC_API_KEY: "lama",
    ANTHROPIC_AUTH_TOKEN: "token",
    ANTHROPIC_BASE_URL: "https://lama.test",
    ANTHROPIC_MODEL: "lama",
    ANTHROPIC_SMALL_FAST_MODEL: "lama-ringan",
    CLAUDE_CODE_OAUTH_TOKEN: "oauth",
    CLAUDE_CODE_USE_BEDROCK: "1",
    CLAUDE_CODE_USE_VERTEX: "1",
    HOME: "/home/u",
  };

  const env = buildSdkEnv(base, PROVIDER);

  expect(env).toEqual({
    HOME: "/home/u",
    ANTHROPIC_API_KEY: API_KEY,
    ANTHROPIC_BASE_URL: "https://proxy.test/v1",
    ANTHROPIC_MODEL: "model-profil",
    ANTHROPIC_SMALL_FAST_MODEL: "model-ringan",
  });
  expect(base.ANTHROPIC_API_KEY).toBe("lama");
  expect(base.CLAUDE_CODE_OAUTH_TOKEN).toBe("oauth");
});

test("modul SDK tidak terpasang menghasilkan error dan satu result gagal", async () => {
  const events = await collect(
    createSdkRunner({
      load: async () => {
        throw new Error("Cannot find module '@anthropic-ai/claude-agent-sdk'");
      },
    }).run(baseInput()),
  );

  expect(events).toHaveLength(2);
  const error = events[0]!;
  expect(error.type).toBe("error");
  if (error.type === "error") {
    expect(error.message).toContain("belum terpasang");
  }
  expect(events[1]).toEqual({
    type: "result",
    ok: false,
    error: expect.stringContaining("belum terpasang") as unknown as string,
  });
});

test("exception di tengah iterasi menyamarkan apiKey", async () => {
  const sdk = fakeSdk({
    messages: [INIT],
    throwAfter: 1,
    error: new Error(`gagal memanggil API dengan key ${API_KEY}`),
  });

  const events = await collect(
    createSdkRunner({ load: async () => sdk.module, baseEnv: {} }).run(baseInput()),
  );

  const serialized = JSON.stringify(events);
  expect(serialized).not.toContain(API_KEY);
  expect(serialized).toContain("***");

  const error = events[1]!;
  expect(error.type).toBe("error");
  if (error.type === "error") {
    expect(error.message).toContain("***");
  }
  const result = events[events.length - 1]!;
  expect(result.type).toBe("result");
  if (result.type === "result") {
    expect(result.ok).toBe(false);
    expect(result.error).not.toContain(API_KEY);
  }
});

test("abort lewat signal menghasilkan tepat satu result dibatalkan dan memanggil close", async () => {
  let received: Record<string, unknown> | undefined;
  const sdk = fakeSdk({
    messages: [INIT],
    onOptions: (options) => (received = options),
  });

  const controller = new AbortController();
  controller.abort();

  const events = await collect(
    createSdkRunner({ load: async () => sdk.module, baseEnv: {} }).run(
      baseInput({ signal: controller.signal }),
    ),
  );

  const abortController = received?.abortController as AbortController;
  expect(abortController.signal.aborted).toBe(true);

  const results = events.filter((event) => event.type === "result");
  expect(results).toHaveLength(1);
  expect(results[0]).toEqual({ type: "result", ok: false, error: "dibatalkan" });
  expect(sdk.closed()).toBe(true);
});

test("close selalu dipanggil meski iterasi melempar", async () => {
  const sdk = fakeSdk({ messages: [], throwAfter: 0, error: new Error("meledak") });

  await collect(createSdkRunner({ load: async () => sdk.module, baseEnv: {} }).run(baseInput()));

  expect(sdk.closed()).toBe(true);
});

test("close yang melempar tidak menggagalkan run", async () => {
  let closed = false;
  const module: SdkModule = {
    query() {
      const query: SdkQuery = {
        close() {
          closed = true;
          throw new Error("close rusak");
        },
        async *[Symbol.asyncIterator]() {
          yield RESULT_OK;
        },
      };
      return query;
    },
  };

  const events = await collect(
    createSdkRunner({ load: async () => module, baseEnv: {} }).run(baseInput()),
  );

  expect(closed).toBe(true);
  expect(events.map((event) => event.type)).toEqual(["result"]);
});

test("hasil yang belum keluar saat stream selesai diberi result gagal", async () => {
  const sdk = fakeSdk({ messages: [INIT] });

  const events = await collect(
    createSdkRunner({ load: async () => sdk.module, baseEnv: {} }).run(baseInput()),
  );

  expect(events[events.length - 1]).toEqual({
    type: "result",
    ok: false,
    error: "sesi berakhir tanpa hasil",
  });
});

test("createRunner memakai mock saat MOCK=true dan SDK saat tidak", async () => {
  const mockRunner = createRunner({ MOCK: "TRUE " });
  const mockEvents = await collect(mockRunner.run(baseInput()));
  expect(mockEvents[0]?.type).toBe("session");
  expect(mockEvents[mockEvents.length - 1]?.type).toBe("result");

  const sdkRunner = createRunner({});
  expect(typeof sdkRunner.run).toBe("function");
  expect(sdkRunner).not.toBe(mockRunner);
});

test("resumeSessionId diteruskan sebagai opsi resume ke query", async () => {
  let received: Record<string, unknown> | undefined;
  const sdk = fakeSdk({ messages: [RESULT_OK], onOptions: (options) => (received = options) });

  await collect(
    createSdkRunner({ load: async () => sdk.module, baseEnv: {} }).run(
      baseInput({ resumeSessionId: "s-lama" }),
    ),
  );

  expect(received?.resume).toBe("s-lama");
});

test("tanpa resumeSessionId tidak ada kunci resume pada opsi query", async () => {
  let received: Record<string, unknown> | undefined;
  const sdk = fakeSdk({ messages: [RESULT_OK], onOptions: (options) => (received = options) });

  await collect(createSdkRunner({ load: async () => sdk.module, baseEnv: {} }).run(baseInput()));

  expect("resume" in (received ?? {})).toBe(false);
});

test("systemPrompt preset claude_code dan append berisi cwd yang diberikan", async () => {
  let received: Record<string, unknown> | undefined;
  const sdk = fakeSdk({ messages: [RESULT_OK], onOptions: (options) => (received = options) });

  await collect(
    createSdkRunner({ load: async () => sdk.module, baseEnv: {} }).run(
      baseInput({ cwd: "/var/workspace/projek" }),
    ),
  );

  const prompt = received?.systemPrompt as Record<string, unknown> | undefined;
  expect(prompt?.type).toBe("preset");
  expect(prompt?.preset).toBe("claude_code");
  expect(typeof prompt?.append).toBe("string");
  expect(prompt?.append as string).toContain("/var/workspace/projek");
});

test("systemPrompt append tidak memuat karakter kontrol/baris baru dari cwd", async () => {
  let received: Record<string, unknown> | undefined;
  const sdk = fakeSdk({ messages: [RESULT_OK], onOptions: (options) => (received = options) });

  // CWD dengan baris baru dan null byte
  const cwdKotor = `/tmp/kerja\nbaris\x00kontrol\r`;
  await collect(
    createSdkRunner({ load: async () => sdk.module, baseEnv: {} }).run(
      baseInput({ cwd: cwdKotor }),
    ),
  );

  const prompt = received?.systemPrompt as Record<string, unknown> | undefined;
  expect(prompt?.type).toBe("preset");
  expect(prompt?.preset).toBe("claude_code");
  expect(typeof prompt?.append).toBe("string");
  const append = prompt?.append as string | undefined;
  expect(append).not.toContain("\n");
  expect(append).not.toContain("\r");
  expect(append).not.toContain("\x00");
  expect(append).toContain("/tmp/kerja baris kontrol");
});

test("catatan sandbox hanya ditambahkan ke append bila input.sandbox ada", async () => {
  let tanpa: Record<string, unknown> | undefined;
  await collect(
    createSdkRunner({
      load: async () =>
        fakeSdk({ messages: [RESULT_OK], onOptions: (options) => (tanpa = options) }).module,
      baseEnv: {},
    }).run(baseInput()),
  );
  const appendTanpa = (tanpa?.systemPrompt as Record<string, unknown> | undefined)?.append as string;
  expect(appendTanpa).not.toContain(SANDBOX_APPEND_NOTE);

  let dengan: Record<string, unknown> | undefined;
  await collect(
    createSdkRunner({
      load: async () =>
        fakeSdk({ messages: [RESULT_OK], onOptions: (options) => (dengan = options) }).module,
      baseEnv: {},
    }).run(baseInput({ sandbox: { enabled: true } })),
  );
  const appendDengan = (dengan?.systemPrompt as Record<string, unknown> | undefined)?.append as string;
  expect(appendDengan).toContain(SANDBOX_APPEND_NOTE);
  expect(appendDengan).toContain("DIBLOKIR sandbox");
  expect(dengan?.sandbox).toEqual({ enabled: true });
});

const IDENTITY_MARKER = "Kamu berjalan di model";

const PROVIDER_MINIMAX: ResolvedProvider = {
  profileId: "kustom1",
  baseUrl: "https://api.minimax.test/v1",
  apiKey: "sk-minimax-rahasia-0123456789",
  model: "MiniMax-M3.1-Flash",
};

async function appendFor(
  provider: ResolvedProvider,
  overrides: Partial<RunInput> = {},
): Promise<string> {
  let received: Record<string, unknown> | undefined;
  await collect(
    createSdkRunner({
      load: async () =>
        fakeSdk({ messages: [RESULT_OK], onOptions: (options) => (received = options) }).module,
      baseEnv: {},
    }).run(baseInput({ provider, ...overrides })),
  );
  return (received?.systemPrompt as Record<string, unknown> | undefined)?.append as string;
}

test("modelIdentityNote menyebut nama model dan melarang mengaku sebagai Claude", () => {
  const note = modelIdentityNote("MiniMax-M3.1-Flash");
  expect(note).toContain("MiniMax-M3.1-Flash");
  expect(note).toContain("provider kustom");
  expect(note).toContain("jangan mengaku sebagai model Claude");
});

test("provider kustom non-Claude mendapat catatan identitas model di append", async () => {
  const append = await appendFor(PROVIDER_MINIMAX);
  expect(append).toContain(IDENTITY_MARKER);
  expect(append).toContain("MiniMax-M3.1-Flash");
});

test("model claude dengan baseUrl tidak mendapat catatan identitas model", async () => {
  const append = await appendFor({
    profileId: "proxy",
    baseUrl: "https://proxy.test/v1",
    apiKey: API_KEY,
    model: "claude-opus-5-5",
  });
  expect(append).not.toContain(IDENTITY_MARKER);
});

test("tanpa baseUrl tidak mendapat catatan identitas model", async () => {
  const append = await appendFor({
    profileId: "anthropic",
    apiKey: API_KEY,
    model: "MiniMax-M3.1-Flash",
  });
  expect(append).not.toContain(IDENTITY_MARKER);
});

test("catatan identitas model tidak membocorkan baseUrl, key, atau nama profil", async () => {
  const append = await appendFor(PROVIDER_MINIMAX);
  expect(append).toContain(IDENTITY_MARKER);
  expect(append).not.toContain(PROVIDER_MINIMAX.baseUrl as string);
  expect(append).not.toContain(PROVIDER_MINIMAX.apiKey as string);
  expect(append).not.toContain(PROVIDER_MINIMAX.profileId);
});

test("catatan identitas model hadir bersama catatan sandbox tanpa merusaknya", async () => {
  const append = await appendFor(PROVIDER_MINIMAX, { sandbox: { enabled: true } });
  expect(append).toContain(IDENTITY_MARKER);
  expect(append).toContain("MiniMax-M3.1-Flash");
  expect(append).toContain(SANDBOX_APPEND_NOTE);
});

test("opsi lain tidak berubah setelah penambahan systemPrompt", async () => {  let received: Record<string, unknown> | undefined;
  const sdk = fakeSdk({ messages: [RESULT_OK], onOptions: (options) => (received = options) });

  await collect(
    createSdkRunner({
      load: async () => sdk.module,
      baseEnv: { ANTHROPIC_API_KEY: "key", PATH: "/usr/bin" },
    }).run(baseInput({ cwd: "/tmp/kerja" })),
  );

  expect(received?.cwd).toBe("/tmp/kerja");
  expect(received?.permissionMode).toBe("default");
  expect(received?.settingSources).toEqual(["project"]);

  const env = received?.env as Record<string, string | undefined>;
  expect(env.ANTHROPIC_API_KEY).toBe(API_KEY);
  expect("ANTHROPIC_AUTH_TOKEN" in env).toBe(false);
});

const MEMORY_TOKEN = "mcp-token-rahasia-0123456789";

function memoryInput(overrides: Partial<RunInput> = {}): RunInput {
  return baseInput({
    memory: {
      url: "http://127.0.0.1:3000/mcp",
      token: MEMORY_TOKEN,
      indexLine: "Jejak menyimpan memory lintas sesi.",
      call: async () => ({ text: "", isError: false }),
    },
    ...overrides,
  });
}

test("memory dengan url menambahkan mcpServers, allowedTools, dan indexLine", async () => {
  let received: Record<string, unknown> | undefined;
  const sdk = fakeSdk({ messages: [RESULT_OK], onOptions: (options) => (received = options) });

  await collect(
    createSdkRunner({ load: async () => sdk.module, baseEnv: {} }).run(memoryInput()),
  );

  expect(received?.mcpServers).toEqual({
    "jejak-memory": {
      type: "http",
      url: "http://127.0.0.1:3000/mcp",
      headers: { Authorization: `Bearer ${MEMORY_TOKEN}` },
      alwaysLoad: true,
    },
  });
  expect(received?.allowedTools).toEqual([
    "mcp__jejak-memory__memory_search",
    "mcp__jejak-memory__memory_propose",
  ]);

  const prompt = received?.systemPrompt as Record<string, unknown> | undefined;
  const append = prompt?.append as string;
  expect(append).toContain("/tmp/kerja");
  expect(append).toContain("Jejak menyimpan memory lintas sesi.");
  expect(append.indexOf("Jejak menyimpan memory")).toBeGreaterThan(append.indexOf("/tmp/kerja"));
});

test("memory tanpa url tetap menambah indexLine tanpa mcpServers", async () => {
  let received: Record<string, unknown> | undefined;
  const sdk = fakeSdk({ messages: [RESULT_OK], onOptions: (options) => (received = options) });

  await collect(
    createSdkRunner({ load: async () => sdk.module, baseEnv: {} }).run(
      memoryInput({
        memory: {
          indexLine: "Indeks memory khusus.",
          call: async () => ({ text: "", isError: false }),
        },
      }),
    ),
  );

  expect("mcpServers" in (received ?? {})).toBe(false);
  expect("allowedTools" in (received ?? {})).toBe(false);
  const append = (received?.systemPrompt as Record<string, unknown> | undefined)?.append as string;
  expect(append).toContain("Indeks memory khusus.");
});

test("tanpa memory tidak ada mcpServers, allowedTools, atau indexLine", async () => {
  let received: Record<string, unknown> | undefined;
  const sdk = fakeSdk({ messages: [RESULT_OK], onOptions: (options) => (received = options) });

  await collect(createSdkRunner({ load: async () => sdk.module, baseEnv: {} }).run(baseInput()));

  expect("mcpServers" in (received ?? {})).toBe(false);
  expect("allowedTools" in (received ?? {})).toBe(false);
  const append = (received?.systemPrompt as Record<string, unknown> | undefined)?.append as string;
  expect(append).not.toContain("memory_search");
});

test("indexLine dibersihkan dari karakter kontrol", async () => {
  let received: Record<string, unknown> | undefined;
  const sdk = fakeSdk({ messages: [RESULT_OK], onOptions: (options) => (received = options) });

  await collect(
    createSdkRunner({ load: async () => sdk.module, baseEnv: {} }).run(
      memoryInput({
        memory: {
          indexLine: "baris\nsatu\x00dua",
          call: async () => ({ text: "", isError: false }),
        },
      }),
    ),
  );

  const append = (received?.systemPrompt as Record<string, unknown> | undefined)?.append as string;
  expect(append).not.toContain("\n");
  expect(append).not.toContain("\x00");
  expect(append).toContain("baris satu dua");
});

test("token memory tidak muncul di event atau pesan galat", async () => {
  const sdk = fakeSdk({
    messages: [INIT],
    throwAfter: 1,
    error: new Error(`gagal menghubungi ${MEMORY_TOKEN}`),
  });

  const events = await collect(
    createSdkRunner({ load: async () => sdk.module, baseEnv: {} }).run(memoryInput()),
  );

  const serialized = JSON.stringify(events);
  expect(serialized).not.toContain(MEMORY_TOKEN);
  const error = events.find((event) => event.type === "error");
  expect(error?.type).toBe("error");
  if (error?.type === "error") {
    expect(error.message).toContain("***");
  }
});

test("workspace menambahkan additionalDirectories dan satu kalimat di systemPrompt", async () => {
  let received: Record<string, unknown> | undefined;
  const sdk = fakeSdk({ messages: [RESULT_OK], onOptions: (options) => (received = options) });

  await collect(
    createSdkRunner({ load: async () => sdk.module, baseEnv: {} }).run(
      baseInput({
        cwd: "/tmp/kantor/api",
        workspace: {
          name: "Kantor",
          repos: [
            { name: "api", path: "/tmp/kantor/api", kind: "backend" },
            { name: "web", path: "/tmp/kantor/web", kind: "frontend" },
          ],
          additionalDirectories: ["/tmp/kantor/web"],
        },
      }),
    ),
  );

  expect(received?.additionalDirectories).toEqual(["/tmp/kantor/web"]);
  const append = (received?.systemPrompt as Record<string, unknown> | undefined)?.append as string;
  expect(append).toContain('workspace "Kantor"');
  expect(append).toContain("api (backend) di /tmp/kantor/api");
  expect(append).toContain("web (frontend) di /tmp/kantor/web");
  expect(append).toContain("Kartu service tidak disertakan di sini.");
});

test("workspace kosong tidak menambah additionalDirectories", async () => {
  let received: Record<string, unknown> | undefined;
  const sdk = fakeSdk({ messages: [RESULT_OK], onOptions: (options) => (received = options) });

  await collect(
    createSdkRunner({ load: async () => sdk.module, baseEnv: {} }).run(
      baseInput({
        workspace: { name: "Solo", repos: [], additionalDirectories: [] },
      }),
    ),
  );

  expect("additionalDirectories" in (received ?? {})).toBe(false);
  const append = (received?.systemPrompt as Record<string, unknown> | undefined)?.append as string;
  expect(append).toContain('workspace "Solo"');
});

test("nama workspace/repo dengan karakter kontrol disanitasi di append", async () => {
  let received: Record<string, unknown> | undefined;
  const sdk = fakeSdk({ messages: [RESULT_OK], onOptions: (options) => (received = options) });

  await collect(
    createSdkRunner({ load: async () => sdk.module, baseEnv: {} }).run(
      baseInput({
        workspace: {
          name: "Kantor\nBaru",
          repos: [{ name: "api\rx", path: "/tmp/api\x00", kind: "back\nend" }],
          additionalDirectories: [],
        },
      }),
    ),
  );

  const append = (received?.systemPrompt as Record<string, unknown> | undefined)?.append as string;
  expect(append).not.toContain("\n");
  expect(append).not.toContain("\r");
  expect(append).not.toContain("\x00");
  expect(append).toContain("Kantor Baru");
  expect(append).toContain("api x");
});

test("tanpa workspace opsi SDK tidak berubah dan append tanpa kalimat workspace", async () => {
  let received: Record<string, unknown> | undefined;
  const sdk = fakeSdk({ messages: [RESULT_OK], onOptions: (options) => (received = options) });

  await collect(
    createSdkRunner({ load: async () => sdk.module, baseEnv: {} }).run(baseInput()),
  );

  expect("additionalDirectories" in (received ?? {})).toBe(false);
  const append = (received?.systemPrompt as Record<string, unknown> | undefined)?.append as string;
  expect(append).not.toContain("workspace");
  expect(append).not.toContain("Kartu service");
});

function workspaceInput(overrides: Partial<RunInput> = {}): RunInput {
  return memoryInput({
    workspace: {
      name: "Kantor",
      repos: [
        { name: "api", path: "/tmp/kantor/api", kind: "backend" },
        { name: "web", path: "/tmp/kantor/web", kind: "frontend" },
      ],
      additionalDirectories: ["/tmp/kantor/web"],
    },
    ...overrides,
  });
}

test("allowedTools berisi tool workspace hanya bila input.workspace ada", async () => {
  let received: Record<string, unknown> | undefined;
  const sdk = fakeSdk({ messages: [RESULT_OK], onOptions: (options) => (received = options) });

  await collect(
    createSdkRunner({ load: async () => sdk.module, baseEnv: {} }).run(workspaceInput()),
  );

  expect(received?.allowedTools).toEqual([
    "mcp__jejak-memory__memory_search",
    "mcp__jejak-memory__memory_propose",
    "mcp__jejak-memory__workspace_overview",
    "mcp__jejak-memory__workspace_service",
  ]);
  expect(received?.mcpServers).toEqual({
    "jejak-memory": {
      type: "http",
      url: "http://127.0.0.1:3000/mcp",
      headers: { Authorization: `Bearer ${MEMORY_TOKEN}` },
      alwaysLoad: true,
    },
  });
});

test("RunMemory.tools dipakai apa adanya dan tool workspace diabaikan tanpa input.workspace", async () => {
  let received: Record<string, unknown> | undefined;
  const sdk = fakeSdk({ messages: [RESULT_OK], onOptions: (options) => (received = options) });

  await collect(
    createSdkRunner({ load: async () => sdk.module, baseEnv: {} }).run(
      memoryInput({
        memory: {
          url: "http://127.0.0.1:3000/mcp",
          token: MEMORY_TOKEN,
          indexLine: "Indeks.",
          tools: ["memory_search", "memory_propose", "workspace_overview"],
          call: async () => ({ text: "", isError: false }),
        },
      }),
    ),
  );

  expect(received?.allowedTools).toEqual([
    "mcp__jejak-memory__memory_search",
    "mcp__jejak-memory__memory_propose",
  ]);

  let withWorkspace: Record<string, unknown> | undefined;
  const sdkWs = fakeSdk({
    messages: [RESULT_OK],
    onOptions: (options) => (withWorkspace = options),
  });
  await collect(
    createSdkRunner({ load: async () => sdkWs.module, baseEnv: {} }).run(
      workspaceInput({
        memory: {
          url: "http://127.0.0.1:3000/mcp",
          token: MEMORY_TOKEN,
          indexLine: "Indeks.",
          tools: ["memory_search", "workspace_overview", "workspace_service"],
          call: async () => ({ text: "", isError: false }),
        },
      }),
    ),
  );

  expect(withWorkspace?.allowedTools).toEqual([
    "mcp__jejak-memory__memory_search",
    "mcp__jejak-memory__workspace_overview",
    "mcp__jejak-memory__workspace_service",
  ]);
});

test("daftar tool kosong tidak memasang mcpServers maupun allowedTools", async () => {
  let received: Record<string, unknown> | undefined;
  const sdk = fakeSdk({ messages: [RESULT_OK], onOptions: (options) => (received = options) });

  await collect(
    createSdkRunner({ load: async () => sdk.module, baseEnv: {} }).run(
      memoryInput({
        memory: {
          url: "http://127.0.0.1:3000/mcp",
          token: MEMORY_TOKEN,
          indexLine: "Indeks.",
          tools: [],
          call: async () => ({ text: "", isError: false }),
        },
      }),
    ),
  );

  expect("mcpServers" in (received ?? {})).toBe(false);
  expect("allowedTools" in (received ?? {})).toBe(false);
});

test("token tidak bocor saat workspace aktif", async () => {
  const sdk = fakeSdk({
    messages: [INIT],
    throwAfter: 1,
    error: new Error(`gagal menghubungi ${MEMORY_TOKEN} di /tmp/kantor/api`),
  });

  const events = await collect(
    createSdkRunner({ load: async () => sdk.module, baseEnv: {} }).run(workspaceInput()),
  );

  expect(JSON.stringify(events)).not.toContain(MEMORY_TOKEN);
  const error = events.find((event) => event.type === "error");
  expect(error?.type).toBe("error");
  if (error?.type === "error") {
    expect(error.message).toContain("***");
  }
});

test("bypassPermissions menyetel allowDangerouslySkipPermissions dan tetap memasang canUseTool", async () => {
  let received: Record<string, unknown> | undefined;
  const sdk = fakeSdk({ messages: [RESULT_OK], onOptions: (options) => (received = options) });

  await collect(
    createSdkRunner({ load: async () => sdk.module, baseEnv: {} }).run(
      baseInput({
        permissionMode: "bypassPermissions",
        requestPermission: async () => ({ behavior: "allow" }),
      }),
    ),
  );

  expect(received?.permissionMode).toBe("bypassPermissions");
  expect(received?.allowDangerouslySkipPermissions).toBe(true);
  expect(typeof received?.canUseTool).toBe("function");
});

test("mode lain tidak menyetel allowDangerouslySkipPermissions", async () => {
  const modes = ["default", "acceptEdits", "plan"] as const;
  for (const mode of modes) {
    let received: Record<string, unknown> | undefined;
    const sdk = fakeSdk({ messages: [RESULT_OK], onOptions: (options) => (received = options) });

    await collect(
      createSdkRunner({ load: async () => sdk.module, baseEnv: {} }).run(
        baseInput({ permissionMode: mode }),
      ),
    );

    expect(received?.permissionMode).toBe(mode);
    expect(received !== undefined && "allowDangerouslySkipPermissions" in received).toBe(false);
  }
});

const STDIO_SECRET = "nilai-env-rahasia-server";
const HTTP_SECRET = "nilai-header-rahasia-server";

type ExternalServer = NonNullable<RunInput["mcpServers"]>[number];

function externalStdio(): ExternalServer {
  return {
    name: "github",
    transport: "stdio",
    command: "npx",
    args: ["-y", "server"],
    env: { GITHUB_TOKEN: STDIO_SECRET },
  };
}

function externalHttp(): ExternalServer {
  return {
    name: "remote",
    transport: "http",
    url: "https://mcp.test/sse",
    headers: { Authorization: `Bearer ${HTTP_SECRET}` },
  };
}

test("server MCP eksternal digabung dengan jejak-memory tanpa menambah allowedTools", async () => {
  let received: Record<string, unknown> | undefined;
  const sdk = fakeSdk({ messages: [RESULT_OK], onOptions: (options) => (received = options) });

  await collect(
    createSdkRunner({ load: async () => sdk.module, baseEnv: {} }).run(
      memoryInput({ mcpServers: [externalStdio(), externalHttp()] }),
    ),
  );

  expect(received?.mcpServers).toEqual({
    "jejak-memory": {
      type: "http",
      url: "http://127.0.0.1:3000/mcp",
      headers: { Authorization: `Bearer ${MEMORY_TOKEN}` },
      alwaysLoad: true,
    },
    "ext-github": {
      type: "stdio",
      command: "npx",
      args: ["-y", "server"],
      env: { GITHUB_TOKEN: STDIO_SECRET },
      alwaysLoad: true,
    },
    "ext-remote": {
      type: "http",
      url: "https://mcp.test/sse",
      headers: { Authorization: `Bearer ${HTTP_SECRET}` },
      alwaysLoad: true,
    },
  });
  expect(received?.allowedTools).toEqual([
    "mcp__jejak-memory__memory_search",
    "mcp__jejak-memory__memory_propose",
  ]);
});

test("tanpa memory, mcpServers hanya berisi server eksternal dan tanpa allowedTools", async () => {
  let received: Record<string, unknown> | undefined;
  const sdk = fakeSdk({ messages: [RESULT_OK], onOptions: (options) => (received = options) });

  await collect(
    createSdkRunner({ load: async () => sdk.module, baseEnv: {} }).run(
      baseInput({ mcpServers: [externalStdio()] }),
    ),
  );

  expect(received?.mcpServers).toEqual({
    "ext-github": {
      type: "stdio",
      command: "npx",
      args: ["-y", "server"],
      env: { GITHUB_TOKEN: STDIO_SECRET },
      alwaysLoad: true,
    },
  });
  expect("allowedTools" in (received ?? {})).toBe(false);
  expect(JSON.stringify(received?.allowedTools ?? null)).not.toContain("github");
});

test("tanpa server eksternal opsi persis seperti sebelumnya", async () => {
  let received: Record<string, unknown> | undefined;
  const sdk = fakeSdk({ messages: [RESULT_OK], onOptions: (options) => (received = options) });

  await collect(
    createSdkRunner({ load: async () => sdk.module, baseEnv: {} }).run(
      memoryInput({ mcpServers: [] }),
    ),
  );

  expect(received?.mcpServers).toEqual({
    "jejak-memory": {
      type: "http",
      url: "http://127.0.0.1:3000/mcp",
      headers: { Authorization: `Bearer ${MEMORY_TOKEN}` },
      alwaysLoad: true,
    },
  });
});

test("pesan galat membersihkan sentinel env/header server eksternal", async () => {
  const sdk = fakeSdk({
    messages: [INIT],
    throwAfter: 1,
    error: new Error(`gagal ${STDIO_SECRET} dan ${HTTP_SECRET}`),
  });

  const events = await collect(
    createSdkRunner({ load: async () => sdk.module, baseEnv: {} }).run(
      baseInput({ mcpServers: [externalStdio(), externalHttp()] }),
    ),
  );

  const serialized = JSON.stringify(events);
  expect(serialized).not.toContain(STDIO_SECRET);
  expect(serialized).not.toContain(HTTP_SECRET);
  const error = events.find((event) => event.type === "error");
  expect(error?.type).toBe("error");
  if (error?.type === "error") {
    expect(error.message).toContain("***");
  }
});

test("semua server MCP (memory dan eksternal) memakai alwaysLoad", async () => {
  let received: Record<string, unknown> | undefined;
  const sdk = fakeSdk({ messages: [RESULT_OK], onOptions: (options) => (received = options) });

  await collect(
    createSdkRunner({ load: async () => sdk.module, baseEnv: {} }).run(
      memoryInput({ mcpServers: [externalStdio(), externalHttp()] }),
    ),
  );

  const servers = received?.mcpServers as Record<string, Record<string, unknown>>;
  expect(Object.keys(servers).sort()).toEqual(["ext-github", "ext-remote", "jejak-memory"]);
  for (const server of Object.values(servers)) {
    expect(server.alwaysLoad).toBe(true);
  }
});

test("withMaxRetries menyetel CLAUDE_CODE_MAX_RETRIES tanpa menimpa nilai pengguna", () => {
  const base = { A: "1" };
  expect(withMaxRetries(base, undefined)).toBe(base);
  expect(withMaxRetries(base, 2)).toEqual({ A: "1", CLAUDE_CODE_MAX_RETRIES: "2" });
  expect(base).toEqual({ A: "1" });
  expect(withMaxRetries({ CLAUDE_CODE_MAX_RETRIES: "7" }, 2)).toEqual({
    CLAUDE_CODE_MAX_RETRIES: "7",
  });
});

test("runner SDK meminta pesan parsial dan meneruskan delta teks, final menggantikan sisanya", async () => {
  const delta = (text: string) => ({
    type: "stream_event",
    event: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } },
  });
  const FINAL = {
    type: "assistant",
    parent_tool_use_id: null,
    message: { content: [{ type: "text", text: "halo dunia" }] },
  };
  let seen: Record<string, unknown> | undefined;
  const sdk = fakeSdk({
    messages: [INIT, delta("halo"), delta(" dunia"), FINAL, RESULT_OK],
    onOptions: (options) => {
      seen = options;
    },
  });

  const events = await collect(
    createSdkRunner({ load: async () => sdk.module, baseEnv: {} }).run(baseInput()),
  );

  expect(seen?.includePartialMessages).toBe(true);
  const types = events.map((event) => event.type);
  // Delta pertama langsung diteruskan; sisanya (<50 ms) digabung lalu digantikan teks final.
  expect(types[1]).toBe("text_delta");
  expect(types).toContain("text");
  expect(events.filter((event) => event.type === "text_delta").length).toBeLessThanOrEqual(2);
});

test("result memuat contextTokens dari panggilan terakhir dan contextWindow dari modelUsage", async () => {
  const withUsage = (input: number) => ({
    type: "assistant",
    parent_tool_use_id: null,
    message: {
      content: [{ type: "text", text: "halo" }],
      usage: { input_tokens: input, cache_read_input_tokens: 1000, output_tokens: 50 },
    },
  });
  const sdk = fakeSdk({
    messages: [
      INIT,
      withUsage(100),
      withUsage(300),
      {
        ...RESULT_OK,
        num_turns: 2,
        // Usage kumulatif giliran: rata-rata per panggilan masuk akal dengan angka per pesan.
        usage: { input_tokens: 1000, cache_read_input_tokens: 1000, output_tokens: 50 },
        modelUsage: { "model-profil": { contextWindow: 200000 } },
      },
    ],
  });

  const events = await collect(
    createSdkRunner({ load: async () => sdk.module, baseEnv: {} }).run(baseInput()),
  );
  const result = events.find((event) => event.type === "result");
  expect(result).toMatchObject({ contextTokens: 1350, contextWindow: 200000 });
  // Satu event context per panggilan model, di tengah giliran (sebelum hasil).
  const contexts = events.filter((event) => event.type === "context");
  expect(contexts).toEqual([
    { type: "context", tokens: 1150 },
    { type: "context", tokens: 1350 },
  ]);
  expect(events.indexOf(contexts[1]!)).toBeLessThan(events.indexOf(result!));
});

test("jendela konteks dari profil menggantikan tebakan SDK, di event context dan result", async () => {
  const sdk = fakeSdk({
    messages: [
      INIT,
      {
        type: "assistant",
        parent_tool_use_id: null,
        message: { content: [{ type: "text", text: "halo" }], usage: { input_tokens: 10, output_tokens: 5 } },
      },
      { ...RESULT_OK, modelUsage: { "model-profil": { contextWindow: 200000 } } },
    ],
  });
  const events = await collect(
    createSdkRunner({ load: async () => sdk.module, baseEnv: {} }).run(
      baseInput({ provider: { ...PROVIDER, contextWindow: 1_000_000 } }),
    ),
  );
  expect(events.find((event) => event.type === "context")).toEqual({
    type: "context",
    tokens: 15,
    window: 1_000_000,
  });
  expect(events.find((event) => event.type === "result")).toMatchObject({ contextWindow: 1_000_000 });
});

test("extraDirectories masuk additionalDirectories bersama folder workspace", async () => {
  let received: Record<string, unknown> | undefined;
  const sdk = fakeSdk({ messages: [RESULT_OK], onOptions: (options) => (received = options) });
  await collect(
    createSdkRunner({ load: async () => sdk.module, baseEnv: {} }).run(
      baseInput({ extraDirectories: ["/data/lampiran"] }),
    ),
  );
  expect((received as Record<string, unknown> | undefined)?.additionalDirectories).toEqual([
    "/data/lampiran",
  ]);

  received = undefined;
  const plain = fakeSdk({ messages: [RESULT_OK], onOptions: (options) => (received = options) });
  await collect(createSdkRunner({ load: async () => plain.module, baseEnv: {} }).run(baseInput()));
  expect((received as Record<string, unknown> | undefined)?.additionalDirectories).toBeUndefined();
});

test("fork menyetel forkSession dan tanpa fork kuncinya tidak ada", async () => {
  let received: Record<string, unknown> | undefined;
  const sdk = fakeSdk({ messages: [RESULT_OK], onOptions: (options) => (received = options) });

  await collect(
    createSdkRunner({ load: async () => sdk.module, baseEnv: {} }).run(
      baseInput({ fork: true, resumeSessionId: "s-lama" }),
    ),
  );

  expect(received?.forkSession).toBe(true);
  expect(received?.resume).toBe("s-lama");

  received = undefined;
  const plain = fakeSdk({ messages: [RESULT_OK], onOptions: (options) => (received = options) });
  await collect(createSdkRunner({ load: async () => plain.module, baseEnv: {} }).run(baseInput()));
  expect("forkSession" in (received ?? {})).toBe(false);
});

test("noTools mematikan semua tool dan tanpa noTools kuncinya tidak ada", async () => {
  let received: Record<string, unknown> | undefined;
  const sdk = fakeSdk({ messages: [RESULT_OK], onOptions: (options) => (received = options) });

  await collect(
    createSdkRunner({ load: async () => sdk.module, baseEnv: {} }).run(
      baseInput({ noTools: true }),
    ),
  );

  expect(received?.tools).toEqual([]);

  received = undefined;
  const plain = fakeSdk({ messages: [RESULT_OK], onOptions: (options) => (received = options) });
  await collect(createSdkRunner({ load: async () => plain.module, baseEnv: {} }).run(baseInput()));
  expect("tools" in (received ?? {})).toBe(false);
});

test("noTools tidak memasang server MCP memory maupun eksternal", async () => {
  let received: Record<string, unknown> | undefined;
  const sdk = fakeSdk({ messages: [RESULT_OK], onOptions: (options) => (received = options) });

  await collect(
    createSdkRunner({ load: async () => sdk.module, baseEnv: {} }).run(
      memoryInput({
        noTools: true,
        mcpServers: [
          {
            name: "luar",
            transport: "stdio",
            command: "server-luar",
            args: [],
            env: {},
          },
        ],
      }),
    ),
  );

  expect("mcpServers" in (received ?? {})).toBe(false);
  expect("allowedTools" in (received ?? {})).toBe(false);
});

test("noTools menambah catatan pertanyaan sampingan ke systemPrompt", async () => {
  let received: Record<string, unknown> | undefined;
  const sdk = fakeSdk({ messages: [RESULT_OK], onOptions: (options) => (received = options) });

  await collect(
    createSdkRunner({ load: async () => sdk.module, baseEnv: {} }).run(
      baseInput({ noTools: true }),
    ),
  );

  const prompt = received?.systemPrompt as Record<string, unknown> | undefined;
  const append = prompt?.append as string;
  expect(append).toContain("pertanyaan sampingan");
  expect(append).toContain("tanpa memakai tool");

  received = undefined;
  const plain = fakeSdk({ messages: [RESULT_OK], onOptions: (options) => (received = options) });
  await collect(createSdkRunner({ load: async () => plain.module, baseEnv: {} }).run(baseInput()));
  const promptPlain = (received as Record<string, unknown> | undefined)?.systemPrompt as
    | Record<string, unknown>
    | undefined;
  expect((promptPlain?.append as string)).not.toContain("pertanyaan sampingan");
});

test("resumeAt mengisi resumeSessionAt dan tanpa resumeAt kuncinya tidak ada", async () => {
  let received: Record<string, unknown> | undefined;
  const sdk = fakeSdk({ messages: [RESULT_OK], onOptions: (options) => (received = options) });

  await collect(
    createSdkRunner({ load: async () => sdk.module, baseEnv: {} }).run(
      baseInput({ resumeAt: "anchor-1", resumeSessionId: "s-lama", fork: true }),
    ),
  );

  expect(received?.resumeSessionAt).toBe("anchor-1");
  expect(received?.resume).toBe("s-lama");
  expect(received?.forkSession).toBe(true);

  received = undefined;
  const plain = fakeSdk({ messages: [RESULT_OK], onOptions: (options) => (received = options) });
  await collect(createSdkRunner({ load: async () => plain.module, baseEnv: {} }).run(baseInput()));

  expect("resumeSessionAt" in (received ?? {})).toBe(false);
});

const ASSISTANT_SATU = {
  type: "assistant",
  parent_tool_use_id: null,
  uuid: "uuid-satu",
  message: { content: [{ type: "text", text: "halo" }] },
};

const ASSISTANT_DUA = {
  type: "assistant",
  parent_tool_use_id: null,
  uuid: "uuid-dua",
  message: { content: [{ type: "text", text: "dunia" }] },
};

test("anchorUuid pada result memakai uuid pesan assistant terakhir", async () => {
  const sdk = fakeSdk({ messages: [INIT, ASSISTANT_SATU, ASSISTANT_DUA, RESULT_OK] });

  const events = await collect(
    createSdkRunner({ load: async () => sdk.module, baseEnv: {} }).run(baseInput()),
  );

  const result = events.find((event) => event.type === "result");
  expect(result).toMatchObject({ anchorUuid: "uuid-dua" });
});

test("tanpa pesan assistant result tidak punya anchorUuid", async () => {
  const sdk = fakeSdk({ messages: [INIT, RESULT_OK] });

  const events = await collect(
    createSdkRunner({ load: async () => sdk.module, baseEnv: {} }).run(baseInput()),
  );

  const result = events.find((event) => event.type === "result");
  expect(result).toEqual({ type: "result", ok: true, summary: "selesai", costUsd: 0.01, inputTokens: 10, outputTokens: 5, numTurns: 1, contextTokens: 10, contextEstimated: true });
});

test("pesan assistant subagent tidak dipakai sebagai jangkar", async () => {
  const subagent = {
    ...ASSISTANT_DUA,
    parent_tool_use_id: "parent-1",
  };
  const sdk = fakeSdk({ messages: [INIT, ASSISTANT_SATU, subagent, RESULT_OK] });

  const events = await collect(
    createSdkRunner({ load: async () => sdk.module, baseEnv: {} }).run(baseInput()),
  );

  const result = events.find((event) => event.type === "result");
  expect(result).toMatchObject({ anchorUuid: "uuid-satu" });
});

test("hanya tool baca browser yang diizinkan otomatis; tool aksi lewat izin", async () => {
  let received: Record<string, unknown> | undefined;
  const sdk = fakeSdk({ messages: [RESULT_OK], onOptions: (options) => (received = options) });

  await collect(
    createSdkRunner({ load: async () => sdk.module, baseEnv: {} }).run(
      memoryInput({
        memory: {
          url: "http://127.0.0.1:3000/mcp",
          token: MEMORY_TOKEN,
          indexLine: "Indeks.",
          tools: [
            "memory_search",
            "memory_propose",
            "browser_tabs",
            "browser_snapshot",
            "browser_screenshot",
            "browser_navigate",
            "browser_new_tab",
            "browser_switch_tab",
            "browser_close_tab",
            "browser_back",
            "browser_click",
            "browser_type",
            "browser_press",
            "browser_scroll",
            "browser_console",
            "browser_network",
            "browser_wait",
            "browser_hover",
            "browser_upload",
          ],
          call: async () => ({ text: "", isError: false }),
        },
      }),
    ),
  );

  expect(received?.allowedTools).toEqual([
    "mcp__jejak-memory__memory_search",
    "mcp__jejak-memory__memory_propose",
    "mcp__jejak-memory__browser_tabs",
    "mcp__jejak-memory__browser_snapshot",
    "mcp__jejak-memory__browser_screenshot",
    "mcp__jejak-memory__browser_console",
    "mcp__jejak-memory__browser_network",
    "mcp__jejak-memory__browser_wait",
  ]);
  const daftar = JSON.stringify(received?.allowedTools ?? []);
  for (const aksi of [
    "browser_navigate",
    "browser_click",
    "browser_type",
    "browser_press",
    "browser_hover",
    "browser_upload",
  ]) {
    expect(daftar).not.toContain(aksi);
  }
});

test("catatan mode plan hanya ditambahkan ke append bila permissionMode plan", async () => {
  const appendPlan = await appendFor(PROVIDER, { permissionMode: "plan" });
  expect(appendPlan).toContain(PLAN_MODE_APPEND_NOTE);
  expect(appendPlan).toContain("ExitPlanMode");

  const appendBiasa = await appendFor(PROVIDER);
  expect(appendBiasa).not.toContain(PLAN_MODE_APPEND_NOTE);

  const appendLain = await appendFor(PROVIDER, { permissionMode: "acceptEdits" });
  expect(appendLain).not.toContain(PLAN_MODE_APPEND_NOTE);
});

const SUGGESTION = {
  type: "prompt_suggestion",
  suggestion: "Jalankan tesnya",
  uuid: "u-1",
  session_id: "s-1",
};

test("opsi promptSuggestions dikirim ke SDK", async () => {
  let received: Record<string, unknown> | undefined;
  const sdk = fakeSdk({ messages: [RESULT_OK], onOptions: (options) => (received = options) });

  await collect(
    createSdkRunner({ load: async () => sdk.module, baseEnv: {} }).run(baseInput()),
  );

  expect(received?.promptSuggestions).toBe(true);
});

test("promptSuggestions tidak dikirim saat env JEJAK_PROMPT_SUGGESTION=0", async () => {
  let received: Record<string, unknown> | undefined;
  const sdk = fakeSdk({ messages: [RESULT_OK], onOptions: (options) => (received = options) });

  await collect(
    createSdkRunner({
      load: async () => sdk.module,
      baseEnv: { JEJAK_PROMPT_SUGGESTION: "0" },
    }).run(baseInput()),
  );

  expect("promptSuggestions" in (received ?? {})).toBe(false);
});

test("stream diteruskan setelah result sehingga saran prompt diterima", async () => {
  const sdk = fakeSdk({ messages: [RESULT_OK, SUGGESTION] });

  const events = await collect(
    createSdkRunner({ load: async () => sdk.module, baseEnv: {} }).run(baseInput()),
  );

  expect(events[events.length - 1]).toEqual({ type: "suggestion", text: "Jalankan tesnya" });
});

test("SDK lama yang tak kenal opsi promptSuggestions tetap jalan", async () => {
  let received: Record<string, unknown> | undefined;
  let panggilan = 0;
  const module: SdkModule = {
    query(args) {
      panggilan += 1;
      received = args.options;
      if (panggilan === 1) {
        throw new Error("Unknown option: promptSuggestions");
      }
      const query: SdkQuery = {
        async *[Symbol.asyncIterator]() {
          yield RESULT_OK;
        },
      };
      return query;
    },
  };

  const events = await collect(
    createSdkRunner({ load: async () => module, baseEnv: {} }).run(baseInput()),
  );

  expect(panggilan).toBe(2);
  expect("promptSuggestions" in (received ?? {})).toBe(false);
  expect(events.some((event) => event.type === "result")).toBe(true);
});

test("result mengoreksi contextTokens per pesan yang melewati jendela", async () => {
  const sdk = fakeSdk({
    messages: [
      INIT,
      {
        type: "assistant",
        parent_tool_use_id: null,
        message: {
          content: [{ type: "text", text: "halo" }],
          usage: { input_tokens: 10, cache_read_input_tokens: 1_490_000, output_tokens: 5 },
        },
      },
      {
        ...RESULT_OK,
        num_turns: 10,
        usage: { input_tokens: 1_000, cache_read_input_tokens: 900_000, output_tokens: 5 },
        modelUsage: { "model-profil": { contextWindow: 1_000_000 } },
      },
    ],
  });

  const events = await collect(
    createSdkRunner({ load: async () => sdk.module, baseEnv: {} }).run(baseInput()),
  );
  const result = events.find((event) => event.type === "result");
  // (1.000 + 900.000) / 10 = 90.100
  expect(result).toMatchObject({ contextTokens: 90_100, contextEstimated: true });
});

test("event context yang melewati jendela tidak dipancarkan", async () => {
  const sdk = fakeSdk({
    messages: [
      INIT,
      {
        type: "assistant",
        parent_tool_use_id: null,
        message: {
          content: [{ type: "text", text: "halo" }],
          usage: { input_tokens: 1_500_000, output_tokens: 5 },
        },
      },
      RESULT_OK,
    ],
  });

  const events = await collect(
    createSdkRunner({ load: async () => sdk.module, baseEnv: {} }).run(
      baseInput({ provider: { ...PROVIDER, contextWindow: 1_000_000 } }),
    ),
  );
  expect(events.filter((event) => event.type === "context")).toEqual([]);
  expect(events.some((event) => event.type === "result")).toBe(true);
});

test("tool tim baca-saja diizinkan otomatis; spawn/message/stop lewat izin", async () => {
  let received: Record<string, unknown> | undefined;
  const sdk = fakeSdk({ messages: [RESULT_OK], onOptions: (options) => (received = options) });

  await collect(
    createSdkRunner({ load: async () => sdk.module, baseEnv: {} }).run(
      memoryInput({
        memory: {
          url: "http://127.0.0.1:3000/mcp",
          token: MEMORY_TOKEN,
          indexLine: "Indeks.",
          tools: [
            "memory_search",
            "team_spawn",
            "team_list",
            "team_status",
            "team_result",
            "team_message",
            "team_stop",
          ],
          call: async () => ({ text: "", isError: false }),
        },
      }),
    ),
  );

  expect(received?.allowedTools).toEqual([
    "mcp__jejak-memory__memory_search",
    "mcp__jejak-memory__team_list",
    "mcp__jejak-memory__team_status",
    "mcp__jejak-memory__team_result",
  ]);
  const daftar = JSON.stringify(received?.allowedTools ?? []);
  for (const aksi of ["team_spawn", "team_message", "team_stop"]) {
    expect(daftar).not.toContain(aksi);
  }
});

test("report_note diizinkan otomatis bila memory.tools memuatnya", async () => {
  let received: Record<string, unknown> | undefined;
  const sdk = fakeSdk({ messages: [RESULT_OK], onOptions: (options) => (received = options) });

  await collect(
    createSdkRunner({ load: async () => sdk.module, baseEnv: {} }).run(
      memoryInput({
        memory: {
          url: "http://127.0.0.1:3000/mcp",
          token: MEMORY_TOKEN,
          indexLine: "Indeks.",
          tools: ["memory_search", "report_note"],
          call: async () => ({ text: "", isError: false }),
        },
      }),
    ),
  );

  expect(received?.allowedTools).toEqual([
    "mcp__jejak-memory__memory_search",
    "mcp__jejak-memory__report_note",
  ]);
});

test("giliran bertool diberi catatan bahwa tugas latar mati saat giliran berakhir; pertanyaan sampingan tidak", async () => {
  let biasa: Record<string, unknown> | undefined;
  await collect(
    createSdkRunner({
      load: async () =>
        fakeSdk({ messages: [RESULT_OK], onOptions: (options) => (biasa = options) }).module,
      baseEnv: {},
    }).run(baseInput()),
  );
  const appendBiasa = (biasa?.systemPrompt as Record<string, unknown> | undefined)?.append as string;
  expect(appendBiasa).toContain(BACKGROUND_APPEND_NOTE);
  expect(appendBiasa).toContain("ikut mati");

  let sampingan: Record<string, unknown> | undefined;
  await collect(
    createSdkRunner({
      load: async () =>
        fakeSdk({ messages: [RESULT_OK], onOptions: (options) => (sampingan = options) }).module,
      baseEnv: {},
    }).run(baseInput({ noTools: true })),
  );
  const appendSampingan = (sampingan?.systemPrompt as Record<string, unknown> | undefined)
    ?.append as string;
  expect(appendSampingan).not.toContain(BACKGROUND_APPEND_NOTE);
});

async function optionsFor(overrides: Partial<RunInput>): Promise<Record<string, unknown>> {
  let received: Record<string, unknown> = {};
  const sdk = fakeSdk({ messages: [RESULT_OK], onOptions: (options) => (received = options ?? {}) });
  await collect(createSdkRunner({ load: async () => sdk.module, baseEnv: {} }).run(baseInput(overrides)));
  return received;
}

type Hook = (input: unknown) => Promise<unknown>;

function preHooks(options: Record<string, unknown>): Hook[] {
  const hooks = options.hooks as { PreToolUse?: { hooks: Hook[] }[] } | undefined;
  return (hooks?.PreToolUse ?? []).flatMap((matcher) => matcher.hooks);
}

const DENIED = {
  hookSpecificOutput: {
    hookEventName: "PreToolUse",
    permissionDecision: "deny",
    permissionDecisionReason: ASIDE_DENY_REASON,
  },
};

test("denyTools: alat tetap terdeklarasi, hook selalu menolak, maksimal 4 giliran", async () => {
  const options = await optionsFor({ denyTools: true });

  expect("tools" in options).toBe(false);
  expect(options.maxTurns).toBe(4);
  expect(options.permissionMode).toBe("dontAsk");
  const hooks = preHooks(options);
  expect(hooks).toHaveLength(1);
  const hostile = new Proxy({}, { get: () => { throw new Error("rusak"); } });
  for (const input of [
    { hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command: "id" } },
    { hook_event_name: "PreToolUse", tool_name: "Read", agent_id: "a1" },
    undefined,
    hostile,
  ]) {
    expect(await hooks[0]!(input)).toEqual(DENIED);
  }
});

test("denyTools digabung dengan hook rahasia yang sudah ada", async () => {
  const options = await optionsFor({ denyTools: true, secretGuard: () => undefined });
  const hooks = preHooks(options);
  expect(hooks).toHaveLength(2);
  expect(await hooks[1]!({ hook_event_name: "PreToolUse", tool_name: "Read" })).toEqual(DENIED);
});

test("denyTools memaksa dontAsk apa pun mode inputnya", async () => {
  for (const permissionMode of [undefined, "default", "plan", "bypassPermissions"] as const) {
    const options = await optionsFor({ denyTools: true, permissionMode });
    expect(options.permissionMode).toBe("dontAsk");
    expect("allowDangerouslySkipPermissions" in options).toBe(false);
  }
});

test("denyTools mengalahkan requestPermission yang mengizinkan dan bypassPermissions", async () => {
  let asked = 0;
  const options = await optionsFor({
    denyTools: true,
    permissionMode: "bypassPermissions",
    requestPermission: async () => {
      asked += 1;
      return { behavior: "allow" };
    },
  });

  expect(options.permissionMode).toBe("dontAsk");
  expect("allowDangerouslySkipPermissions" in options).toBe(false);
  const canUseTool = options.canUseTool as (name: string, input: unknown) => Promise<unknown>;
  expect(await canUseTool("Bash", {})).toEqual({ behavior: "deny", message: ASIDE_DENY_REASON });
  expect(asked).toBe(0);
});

test("denyTools: hook tetap aktif walau pengaturan meminta semua hook dimatikan", async () => {
  const options = await optionsFor({
    denyTools: true,
    claude: { userSettings: false, hooksEnabled: false },
  });
  expect(options.settings).toEqual({ disableAllHooks: false });
});

test("denyTools tanpa MCP, allowedTools, saran, dan catatan plan", async () => {
  const options = await optionsFor({
    ...memoryInput({
      mcpServers: [{ name: "luar", transport: "stdio", command: "x", args: [], env: {} }],
    }),
    denyTools: true,
    permissionMode: "plan",
  });

  expect("mcpServers" in options).toBe(false);
  expect("allowedTools" in options).toBe(false);
  expect("promptSuggestions" in options).toBe(false);
  const append = (options.systemPrompt as { append: string }).append;
  expect(append).toContain(ASIDE_APPEND_NOTE);
  expect(append).toContain("pencarian web");
  expect(append).not.toContain(BACKGROUND_APPEND_NOTE);
  expect(append).not.toContain(PLAN_MODE_APPEND_NOTE);
});

test("hasil error_max_turns ditandai maxTurns", async () => {
  const sdk = fakeSdk({
    messages: [{ type: "result", subtype: "error_max_turns", is_error: true, num_turns: 4 }],
  });
  const events = await collect(
    createSdkRunner({ load: async () => sdk.module, baseEnv: {} }).run(
      baseInput({ denyTools: true }),
    ),
  );
  expect(events.at(-1)).toMatchObject({ type: "result", ok: false, maxTurns: true });
});
