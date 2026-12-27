import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../src/server";
import type { AgentRunner } from "../src/server/agent";
import { SessionManager } from "../src/server/sessions/session-manager";
import { removeTemp } from "./helpers/temp";

const KEY = "sk-rahasia-123";

let dir: string;
let providersFile: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "jejak-btw-route-"));
  providersFile = join(dir, "providers.json");
  await writeFile(
    providersFile,
    JSON.stringify({
      profiles: [
        {
          id: "lokal",
          name: "Lokal",
          baseUrl: "https://lokal.test",
          apiKey: KEY,
          models: [{ id: "mock-model" }],
          defaultModel: "mock-model",
        },
      ],
      activeProfileId: "lokal",
    }),
    "utf8",
  );
});

afterEach(async () => {
  await removeTemp(dir);
});

type App = ReturnType<typeof createApp>;

/** Runner yang menjawab berbeda untuk giliran biasa dan pertanyaan sampingan. */
function btwRunner(): AgentRunner {
  return {
    async *run(input) {
      if (input.fork === true) {
        yield { type: "text", text: "Jawaban sampingan." };
        yield { type: "result", ok: true };
        return;
      }
      yield { type: "session", sessionId: "mock-session" };
      yield { type: "text", text: "Balasan utama." };
      yield { type: "result", ok: true };
    },
  };
}

function makeApp(options: { runner?: AgentRunner; sessions?: SessionManager } = {}): App {
  const runner = options.runner ?? btwRunner();
  return createApp({
    providersPath: providersFile,
    env: { MOCK: "true" },
    runner,
    ...(options.sessions === undefined ? {} : { sessions: options.sessions }),
  });
}

function req(
  server: App,
  method: string,
  path: string,
  init: { body?: unknown; headers?: Record<string, string> } = {},
): Promise<Response> {
  const headers: Record<string, string> = { host: "127.0.0.1:3000", ...init.headers };
  const body = init.body === undefined ? undefined : JSON.stringify(init.body);
  if (body !== undefined) {
    headers["content-type"] = headers["content-type"] ?? "application/json";
  }
  return server.handle(new Request(`http://127.0.0.1:3000${path}`, { method, headers, body }));
}

async function createSession(server: App): Promise<string> {
  const res = await req(server, "POST", "/api/sessions", {
    body: { prompt: "Halo dunia", cwd: dir },
  });
  expect(res.status).toBe(201);
  const data = (await res.json()) as { session: { id: string } };
  return data.session.id;
}

describe("POST /api/sessions/:id/btw", () => {
  test("pertanyaan menghasilkan 200 dengan jawaban", async () => {
    const manager = new SessionManager({
      runner: btwRunner(),
      resolveProvider: async () => ({ profileId: "lokal", apiKey: KEY }),
    });
    const server = makeApp({ sessions: manager });
    const id = await createSession(server);
    await manager.done(id);

    const res = await req(server, "POST", `/api/sessions/${id}/btw`, {
      body: { question: "apa agenda sesi ini?" },
    });

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ answer: "Jawaban sampingan." });
  });

  test("tanpa question atau question kosong ditolak 400", async () => {
    const manager = new SessionManager({
      runner: btwRunner(),
      resolveProvider: async () => ({ profileId: "lokal", apiKey: KEY }),
    });
    const server = makeApp({ sessions: manager });
    const id = await createSession(server);
    await manager.done(id);

    for (const body of [{}, { question: "" }, { question: 42 }]) {
      const res = await req(server, "POST", `/api/sessions/${id}/btw`, { body });
      expect(res.status).toBe(400);
      const data = (await res.json()) as { error: string };
      expect(typeof data.error).toBe("string");
    }
  });

  test("sesi tak ada menghasilkan 404", async () => {
    const server = makeApp();

    const res = await req(server, "POST", "/api/sessions/s_tidakada/btw", {
      body: { question: "halo" },
    });

    expect(res.status).toBe(404);
    expect(await res.json()).toHaveProperty("error");
  });

  test("body non-JSON ditolak guard dan body JSON rusak ditolak 400", async () => {
    const server = makeApp();
    const id = await createSession(server);

    const noContentType = await server.handle(
      new Request(`http://127.0.0.1:3000/api/sessions/${id}/btw`, {
        method: "POST",
        headers: { host: "127.0.0.1:3000" },
        body: JSON.stringify({ question: "halo" }),
      }),
    );
    expect(noContentType.status).toBe(415);

    const broken = await server.handle(
      new Request(`http://127.0.0.1:3000/api/sessions/${id}/btw`, {
        method: "POST",
        headers: { host: "127.0.0.1:3000", "content-type": "application/json" },
        body: "{bukan json",
      }),
    );
    expect(broken.status).toBe(400);
  });

  test("pertanyaan tidak menambah event ke timeline sesi", async () => {
    const manager = new SessionManager({
      runner: btwRunner(),
      resolveProvider: async () => ({ profileId: "lokal", apiKey: KEY }),
    });
    const server = makeApp({ sessions: manager });
    const id = await createSession(server);
    await manager.done(id);

    const sebelum = manager.get(id)?.eventCount ?? 0;
    await req(server, "POST", `/api/sessions/${id}/btw`, { body: { question: "halo" } });

    expect(manager.get(id)?.eventCount).toBe(sebelum);
    expect(manager.get(id)?.status).toBe("selesai");
  });
});

/** Runner sampingan yang mengirim potongan teks sebelum blok utuh. */
function streamingRunner(): AgentRunner {
  return {
    async *run(input) {
      if (input.fork === true) {
        yield { type: "text_delta", text: "Jawa" };
        yield { type: "text_delta", text: "ban", parentToolUseId: "toolu_sub" };
        yield { type: "text_delta", text: "ban." };
        yield { type: "text", text: "Jawaban." };
        yield { type: "result", ok: true };
        return;
      }
      yield { type: "session", sessionId: "mock-session" };
      yield { type: "text", text: "Balasan utama." };
      yield { type: "result", ok: true };
    },
  };
}

function parseLines(text: string): Array<Record<string, unknown>> {
  return text
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}

describe("POST /api/sessions/:id/btw/stream", () => {
  test("potongan jawaban mengalir lalu jawaban akhir", async () => {
    const manager = new SessionManager({
      runner: streamingRunner(),
      resolveProvider: async () => ({ profileId: "lokal", apiKey: KEY }),
    });
    const server = makeApp({ sessions: manager });
    const id = await createSession(server);
    await manager.done(id);

    const res = await req(server, "POST", `/api/sessions/${id}/btw/stream`, {
      body: { question: "apa agenda?" },
    });

    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("application/x-ndjson");
    expect(parseLines(await res.text())).toEqual([
      { type: "delta", text: "Jawa" },
      { type: "delta", text: "ban." },
      { type: "done", answer: "Jawaban." },
    ]);
    expect(manager.get(id)?.status).toBe("selesai");
  });

  test("question salah 400 dan sesi tak ada 404 sebelum aliran dibuka", async () => {
    const manager = new SessionManager({
      runner: streamingRunner(),
      resolveProvider: async () => ({ profileId: "lokal", apiKey: KEY }),
    });
    const server = makeApp({ sessions: manager });
    const id = await createSession(server);
    await manager.done(id);

    const bad = await req(server, "POST", `/api/sessions/${id}/btw/stream`, { body: {} });
    expect(bad.status).toBe(400);
    const missing = await req(server, "POST", "/api/sessions/s_tidakada/btw/stream", {
      body: { question: "halo" },
    });
    expect(missing.status).toBe(404);
  });

  test("galat dari model dikirim sebagai baris error", async () => {
    const manager = new SessionManager({
      runner: {
        async *run(input) {
          if (input.fork === true) {
            yield { type: "result", ok: false, error: "kuota habis" };
            return;
          }
          yield { type: "session", sessionId: "mock-session" };
          yield { type: "result", ok: true };
        },
      },
      resolveProvider: async () => ({ profileId: "lokal", apiKey: KEY }),
    });
    const server = makeApp({ sessions: manager });
    const id = await createSession(server);
    await manager.done(id);

    const res = await req(server, "POST", `/api/sessions/${id}/btw/stream`, {
      body: { question: "halo" },
    });
    expect(res.status).toBe(200);
    expect(parseLines(await res.text())).toEqual([{ type: "error", message: "kuota habis" }]);
  });
});

describe("POST /api/sessions/:id/btw: history dan incomplete", () => {
  async function setup() {
    const prompts: string[] = [];
    const runner: AgentRunner = {
      async *run(input) {
        if (input.fork === true) {
          prompts.push(input.prompt);
          yield { type: "text", text: "Saya cek." };
          yield { type: "tool_call", id: "t1", name: "Bash", input: {} };
          yield { type: "result", ok: true };
          return;
        }
        yield { type: "session", sessionId: "mock-session" };
        yield { type: "result", ok: true };
      },
    };
    const manager = new SessionManager({
      runner,
      resolveProvider: async () => ({ profileId: "lokal", apiKey: KEY }),
    });
    const server = makeApp({ sessions: manager });
    const id = await createSession(server);
    await manager.done(id);
    return { server, id, prompts };
  }

  test("history dan incomplete diteruskan di kedua route", async () => {
    const { server, id, prompts } = await setup();
    const body = { question: "gimana?", history: [{ question: "q", answer: "a" }] };

    const res = await req(server, "POST", `/api/sessions/${id}/btw`, { body });
    expect(await res.json()).toEqual({ answer: "Saya cek.", incomplete: true });

    const stream = await req(server, "POST", `/api/sessions/${id}/btw/stream`, { body });
    const lines = (await stream.text()).split("\n").filter((line) => line !== "");
    expect(JSON.parse(lines.at(-1)!)).toEqual({
      type: "done",
      answer: "Saya cek.",
      incomplete: true,
    });
    expect(prompts).toHaveLength(2);
    for (const prompt of prompts) expect(prompt).toContain("Tanya: q\nJawab: a");
  });

  test("history yang tidak valid ditolak 400", async () => {
    const { server, id, prompts } = await setup();
    const pair = { question: "q", answer: "a" };
    const invalid: unknown[] = [
      "teks",
      [null],
      [{ question: "q" }],
      [{ question: 1, answer: "a" }],
      Array.from({ length: 7 }, () => pair),
      [{ question: "q", answer: "x".repeat(12_000) }],
    ];
    for (const history of invalid) {
      for (const path of ["btw", "btw/stream"]) {
        const res = await req(server, "POST", `/api/sessions/${id}/${path}`, {
          body: { question: "gimana?", history },
        });
        expect(res.status).toBe(400);
      }
    }
    expect(prompts).toEqual([]);
  });
});
