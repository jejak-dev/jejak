import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Elysia } from "elysia";
import { createApp } from "../src/server";
import type { AgentRunner, RunInput } from "../src/server/agent";
import { createSdkRunner } from "../src/server/agent/sdk-runner";
import { CONTEXT_DATA_END, CONTEXT_DATA_START } from "../src/server/narator/context";
import { NARATOR_SYSTEM_PROMPT } from "../src/server/narator/prompt";
import {
  NARATOR_MAX_HISTORY_TURNS,
  NARATOR_MAX_QUESTION_CHARS,
  NARATOR_MAX_TURN_CHARS,
  NaratorService,
  parseNaratorRequest,
} from "../src/server/narator/service";
import { naratorRoutes } from "../src/server/routes/narator";
import { SessionManager } from "../src/server/sessions/session-manager";
import { removeTemp } from "./helpers/temp";

const KEY = "sk-rahasia-narator-123";

let dir: string;
let homeDir: string;
let providersFile: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "jejak-narator-route-"));
  homeDir = join(dir, "home");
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
          models: [{ id: "mock-model" }, { id: "haiku-cepat" }],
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

function req(
  server: App | Elysia,
  method: string,
  path: string,
  init: { body?: unknown; rawBody?: string; headers?: Record<string, string>; signal?: AbortSignal } = {},
): Promise<Response> {
  const headers: Record<string, string> = { host: "127.0.0.1:3000", ...init.headers };
  const body =
    init.rawBody !== undefined
      ? init.rawBody
      : init.body === undefined
        ? undefined
        : JSON.stringify(init.body);
  if (body !== undefined) {
    headers["content-type"] = headers["content-type"] ?? "application/json";
  }
  return server.handle(
    new Request(`http://127.0.0.1:3000${path}`, {
      method,
      headers,
      body,
      ...(init.signal === undefined ? {} : { signal: init.signal }),
    }),
  );
}

function parseLines(text: string): Array<Record<string, unknown>> {
  return text
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}

describe("parseNaratorRequest", () => {
  test("menerima pertanyaan valid dan membatasi riwayat ke 10 giliran terakhir", () => {
    const riwayat = Array.from({ length: 14 }, (_, idx) => ({
      peran: idx % 2 === 0 ? "pengguna" : "narator",
      teks: `Giliran ke-${idx + 1}`,
    }));
    const parsed = parseNaratorRequest({ pertanyaan: "  Progresnya gimana?  ", riwayat });
    expect(parsed.pertanyaan).toBe("Progresnya gimana?");
    expect(parsed.riwayat).toHaveLength(NARATOR_MAX_HISTORY_TURNS);
    expect(parsed.riwayat[0]?.teks).toBe("Giliran ke-5");
    expect(parsed.riwayat[9]?.teks).toBe("Giliran ke-14");
  });

  test("menolak pertanyaan kosong, terlalu panjang, field asing, atau riwayat tidak valid", () => {
    expect(() => parseNaratorRequest(null)).toThrow();
    expect(() => parseNaratorRequest({})).toThrow();
    expect(() => parseNaratorRequest({ pertanyaan: "   " })).toThrow();
    expect(() => parseNaratorRequest({ pertanyaan: 123 })).toThrow();
    expect(() =>
      parseNaratorRequest({ pertanyaan: "a".repeat(NARATOR_MAX_QUESTION_CHARS + 1) }),
    ).toThrow();
    expect(() => parseNaratorRequest({ pertanyaan: "halo", asing: 1 })).toThrow();
    expect(() => parseNaratorRequest({ pertanyaan: "halo", riwayat: "bukan-array" })).toThrow();
    expect(() =>
      parseNaratorRequest({
        pertanyaan: "halo",
        riwayat: [{ peran: "sistem", teks: "palsu" }],
      }),
    ).toThrow();
    expect(() =>
      parseNaratorRequest({
        pertanyaan: "halo",
        riwayat: [{ peran: "pengguna", teks: "  " }],
      }),
    ).toThrow();
    expect(() =>
      parseNaratorRequest({
        pertanyaan: "halo",
        riwayat: [{ peran: "pengguna", teks: "x".repeat(NARATOR_MAX_TURN_CHARS + 1) }],
      }),
    ).toThrow();
    expect(() =>
      parseNaratorRequest({
        pertanyaan: "halo",
        riwayat: [{ peran: "pengguna", teks: "ok", ekstra: true }],
      }),
    ).toThrow();
  });
});

describe("POST /api/narator/stream", () => {
  test("mengalirkan delta lalu done dan meneruskan opsi runner serta konteks sesi nyata", async () => {
    const captured: RunInput[] = [];
    const runner: AgentRunner = {
      async *run(input) {
        captured.push(input);
        if (input.systemPrompt !== undefined) {
          yield { type: "text_delta", text: "Sesi " };
          yield { type: "text_delta", text: "diabaikan", parentToolUseId: "sub_1" };
          yield { type: "text_delta", text: "beres." };
          yield { type: "text", text: "Sesi beres." };
          yield { type: "result", ok: true };
          return;
        }
        yield { type: "session", sessionId: "mock-session" };
        yield { type: "text", text: "Refactor endpoint pembayaran sudah selesai." };
        yield { type: "result", ok: true };
      },
    };

    const manager = new SessionManager({
      runner,
      resolveProvider: async () => ({ profileId: "lokal", model: "mock-model", apiKey: KEY }),
    });
    const app = createApp({
      providersPath: providersFile,
      env: { MOCK: "true", JEJAK_HOME: homeDir },
      runner,
      sessions: manager,
    });

    const created = await req(app, "POST", "/api/sessions", {
      body: { prompt: "Refactor pembayaran", title: "Sesi pembayaran", cwd: dir },
    });
    expect(created.status).toBe(201);
    const { session } = (await created.json()) as { session: { id: string } };
    await manager.done(session.id);

    const res = await req(app, "POST", "/api/narator/stream", {
      body: {
        pertanyaan: "Progresnya gimana?",
        riwayat: [
          { peran: "pengguna", teks: "Halo" },
          { peran: "narator", teks: "Halo, ada yang mau dicek?" },
        ],
      },
    });

    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("application/x-ndjson");
    expect(parseLines(await res.text())).toEqual([
      { type: "delta", text: "Sesi " },
      { type: "delta", text: "beres." },
      { type: "done", answer: "Sesi beres.", profil: "lokal", model: "mock-model" },
    ]);

    const naratorCall = captured.find((item) => item.systemPrompt !== undefined);
    expect(naratorCall).toBeDefined();
    expect(naratorCall!.noTools).toBe(true);
    expect(naratorCall!.permissionMode).toBe("plan");
    expect(naratorCall!.resumeSessionId).toBeUndefined();
    expect(naratorCall!.fork).toBeUndefined();
    expect(naratorCall!.cwd).toBe(homeDir);
    expect(naratorCall!.systemPrompt).toBe(NARATOR_SYSTEM_PROMPT);
    expect(naratorCall!.provider.profileId).toBe("lokal");
    expect(naratorCall!.provider.model).toBe("mock-model");
    expect(naratorCall!.prompt).toContain(CONTEXT_DATA_START);
    expect(naratorCall!.prompt).toContain(CONTEXT_DATA_END);
    expect(naratorCall!.prompt).toContain("Sesi pembayaran");
    expect(naratorCall!.prompt).toContain("Refactor endpoint pembayaran sudah selesai.");
    expect(naratorCall!.prompt).toContain("Pengguna: Halo");
    expect(naratorCall!.prompt).toContain("Pertanyaan pengguna sekarang: Progresnya gimana?");
  });

  test("validasi body menolak input buruk dengan 400 dan non-JSON dengan 415 sebelum stream", async () => {
    const app = createApp({
      providersPath: providersFile,
      env: { MOCK: "true", JEJAK_HOME: homeDir },
    });

    for (const body of [{}, { pertanyaan: "" }, { pertanyaan: "ok", riwayat: [1] }]) {
      const res = await req(app, "POST", "/api/narator/stream", { body });
      expect(res.status).toBe(400);
      expect(await res.json()).toHaveProperty("error");
    }

    const broken = await req(app, "POST", "/api/narator/stream", { rawBody: "{rusak" });
    expect(broken.status).toBe(400);

    const noCt = await app.handle(
      new Request("http://127.0.0.1:3000/api/narator/stream", {
        method: "POST",
        headers: { host: "127.0.0.1:3000" },
        body: JSON.stringify({ pertanyaan: "halo" }),
      }),
    );
    expect(noCt.status).toBe(415);
  });

  test("galat runner dikirim sebagai baris NDJSON error", async () => {
    const runner: AgentRunner = {
      async *run() {
        yield { type: "result", ok: false, error: "kuota provider habis" };
      },
    };
    const app = createApp({
      providersPath: providersFile,
      env: { MOCK: "true", JEJAK_HOME: homeDir },
      runner,
    });

    const res = await req(app, "POST", "/api/narator/stream", {
      body: { pertanyaan: "Ada kabar?" },
    });
    expect(res.status).toBe(200);
    expect(parseLines(await res.text())).toEqual([
      { type: "error", message: "kuota provider habis" },
    ]);
  });

  test("keep-alive mengirim baris kosong dan timeout menghentikan runner", async () => {
    let sawAbort = false;
    const slowRunner: AgentRunner = {
      async *run(input) {
        await new Promise<void>((resolve) => {
          input.signal?.addEventListener(
            "abort",
            () => {
              sawAbort = true;
              resolve();
            },
            { once: true },
          );
        });
      },
    };
    const manager = new SessionManager({
      runner: slowRunner,
      resolveProvider: async () => ({ profileId: "lokal", apiKey: KEY }),
    });
    const service = new NaratorService({
      runner: slowRunner,
      manager,
      resolveProvider: async () => ({ profileId: "lokal", apiKey: KEY }),
      cwd: homeDir,
      timeoutMs: 80,
    });
    const plugin = new Elysia().use(naratorRoutes({ service, keepAliveMs: 25 }));

    const res = await req(plugin, "POST", "/api/narator/stream", {
      body: { pertanyaan: "Lama nih" },
    });
    const raw = await res.text();
    expect(sawAbort).toBe(true);
    // Keep-alive mengirim minimal satu baris kosong sebelum error timeout.
    expect(raw.split("\n").some((line) => line === "")).toBe(true);
    const events = parseLines(raw);
    expect(events).toHaveLength(1);
    expect(events[0]?.type).toBe("error");
    expect(String(events[0]?.message)).toContain("habis");
  });

  test("abort dari klien membatalkan runner narator", async () => {
    let aborted = false;
    let startedResolve: (() => void) | undefined;
    const started = new Promise<void>((resolve) => {
      startedResolve = resolve;
    });

    const hangingRunner: AgentRunner = {
      async *run(input) {
        startedResolve?.();
        await new Promise<void>((resolve) => {
          if (input.signal?.aborted) {
            aborted = true;
            resolve();
            return;
          }
          input.signal?.addEventListener(
            "abort",
            () => {
              aborted = true;
              resolve();
            },
            { once: true },
          );
        });
      },
    };

    const manager = new SessionManager({
      runner: hangingRunner,
      resolveProvider: async () => ({ profileId: "lokal", apiKey: KEY }),
    });
    const service = new NaratorService({
      runner: hangingRunner,
      manager,
      resolveProvider: async () => ({ profileId: "lokal", apiKey: KEY }),
      cwd: homeDir,
      timeoutMs: 5_000,
    });
    const plugin = new Elysia().use(naratorRoutes({ service, keepAliveMs: 5_000 }));

    const clientAbort = new AbortController();
    const res = await req(plugin, "POST", "/api/narator/stream", {
      body: { pertanyaan: "Tes batal" },
      signal: clientAbort.signal,
    });
    await started;
    clientAbort.abort();
    await res.body?.cancel();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(aborted).toBe(true);
  });

  test("dilindungi autentikasi global bila server memakai sandi", async () => {
    const app = createApp({
      providersPath: providersFile,
      env: { MOCK: "true", JEJAK_HOME: homeDir },
      auth: { password: "sandi-rahasia-panjang", port: 3000 },
    });

    const unauth = await req(app, "POST", "/api/narator/stream", {
      body: { pertanyaan: "Halo?" },
    });
    expect(unauth.status).toBe(401);
  });

  test("mode MOCK default mengalirkan jawaban yang menyebut sesi tiruan di konteks", async () => {
    const app = createApp({
      providersPath: providersFile,
      env: { MOCK: "true", JEJAK_HOME: homeDir },
    });

    const created = await req(app, "POST", "/api/sessions", {
      body: { prompt: "Cek README", title: "Audit modul gudang", cwd: dir },
    });
    expect(created.status).toBe(201);

    const res = await req(app, "POST", "/api/narator/stream", {
      body: { pertanyaan: "Progresnya gimana?" },
    });
    expect(res.status).toBe(200);
    const events = parseLines(await res.text());
    expect(events.some((e) => e.type === "delta")).toBe(true);
    const done = events[events.length - 1];
    expect(done?.type).toBe("done");
    expect(String(done?.answer)).toContain("Audit modul gudang");
  });

  test("sdk-runner meneruskan systemPrompt kustom dan tools kosong tanpa settingSources proyek", async () => {
    let receivedOptions: Record<string, unknown> | undefined;
    const runner = createSdkRunner({
      load: async () => ({
        query({ options }) {
          receivedOptions = options;
          return (async function* () {
            yield {
              type: "assistant",
              message: { content: [{ type: "text", text: "Semua sesi aman." }] },
            };
            yield { type: "result", subtype: "success", is_error: false };
          })();
        },
      }),
    });

    const events = [];
    for await (const event of runner.run({
      prompt: "Progresnya gimana?",
      systemPrompt: NARATOR_SYSTEM_PROMPT,
      cwd: homeDir,
      provider: { profileId: "lokal", model: "haiku-cepat", apiKey: KEY },
      permissionMode: "plan",
      noTools: true,
    })) {
      events.push(event);
    }

    expect(receivedOptions?.systemPrompt).toBe(NARATOR_SYSTEM_PROMPT);
    expect(receivedOptions?.tools).toEqual([]);
    expect(receivedOptions?.settingSources).toEqual([]);
    expect(receivedOptions?.permissionMode).toBe("plan");
    expect(receivedOptions?.promptSuggestions).toBeUndefined();
    expect(events.some((e) => e.type === "text" && e.text === "Semua sesi aman.")).toBe(true);
  });
});

describe("cek sambungan server model narator", () => {
  function serviceWith(options: { baseUrl?: string; reachable: boolean; runner?: AgentRunner }) {
    const probes: Array<{ host: string; port: number }> = [];
    const calls: RunInput[] = [];
    const runner: AgentRunner = options.runner ?? {
      async *run(input) {
        calls.push(input);
        yield { type: "text", text: "Semua aman." };
        yield { type: "result", ok: true };
      },
    };
    const provider = {
      profileId: "poly-ai",
      model: "qwen-lokal",
      apiKey: KEY,
      ...(options.baseUrl === undefined ? {} : { baseUrl: options.baseUrl }),
    };
    const manager = new SessionManager({ runner, resolveProvider: async () => provider });
    const service = new NaratorService({
      runner,
      manager,
      resolveProvider: async () => provider,
      cwd: homeDir,
      probe: async (host, port) => {
        probes.push({ host, port });
        return options.reachable;
      },
    });
    return { service, probes, calls };
  }

  test("server model mati: galat jelas tanpa memanggil runner", async () => {
    const { service, probes, calls } = serviceWith({
      baseUrl: "http://127.0.0.1:8095",
      reachable: false,
    });
    const plugin = new Elysia().use(naratorRoutes({ service }));
    const res = await req(plugin, "POST", "/api/narator/stream", { body: { pertanyaan: "Halo" } });
    const events = parseLines(await res.text());
    expect(probes).toEqual([{ host: "127.0.0.1", port: 8095 }]);
    expect(calls).toHaveLength(0);
    expect(events).toHaveLength(1);
    expect(events[0]?.type).toBe("error");
    expect(String(events[0]?.message)).toContain("poly-ai");
    expect(String(events[0]?.message)).toContain("127.0.0.1:8095");
    expect(String(events[0]?.message)).not.toContain(KEY);
  });

  test("server model hidup: runner dipanggil dan done membawa profil serta model", async () => {
    const { service, probes, calls } = serviceWith({
      baseUrl: "https://kenari.test",
      reachable: true,
    });
    const plugin = new Elysia().use(naratorRoutes({ service }));
    const res = await req(plugin, "POST", "/api/narator/stream", { body: { pertanyaan: "Halo" } });
    const events = parseLines(await res.text());
    expect(probes).toEqual([{ host: "kenari.test", port: 443 }]);
    expect(calls).toHaveLength(1);
    expect(events).toEqual([
      { type: "done", answer: "Semua aman.", profil: "poly-ai", model: "qwen-lokal" },
    ]);
  });

  test("tanpa base URL (API bawaan) tidak dicek", async () => {
    const { service, probes, calls } = serviceWith({ reachable: false });
    const result = await service.ask({ pertanyaan: "Halo", riwayat: [] });
    expect(probes).toHaveLength(0);
    expect(calls).toHaveLength(1);
    expect(result.answer).toBe("Semua aman.");
  });
});

describe("pilihan provider narator", () => {
  type Selection = { profileId?: string; model?: string };

  function setup(options: { saved?: Selection; session?: { profileId: string; model?: string } }) {
    const asked: Selection[] = [];
    const runner: AgentRunner = {
      async *run() {
        yield { type: "text", text: "Oke." };
        yield { type: "result", ok: true };
      },
    };
    const manager = {
      list: () => [],
      reportSource: () => {
        throw new Error("tak dipakai");
      },
      reportDone: () => [],
      get: (id: string) =>
        id === "s_buka" && options.session !== undefined
          ? ({ id, ...options.session } as unknown as ReturnType<SessionManager["get"]>)
          : undefined,
    } as unknown as Pick<SessionManager, "list" | "reportSource" | "reportDone" | "get">;
    const service = new NaratorService({
      runner,
      manager,
      resolveProvider: async (selection) => {
        const pilihan = { ...(selection ?? {}) };
        asked.push(pilihan);
        if (pilihan.profileId === "agy") throw new Error("bukan provider");
        return {
          profileId: pilihan.profileId ?? "poly-ai",
          ...(pilihan.model === undefined ? {} : { model: pilihan.model }),
        };
      },
      ...(options.saved === undefined ? {} : { selection: () => options.saved! }),
      cwd: homeDir,
      probe: async () => true,
    });
    return { service, asked };
  }

  test("tanpa pengaturan narator: ikut model sesi yang sedang dibuka", async () => {
    const { service, asked } = setup({ session: { profileId: "kenari-id", model: "deepseek-v4-1-flash" } });
    const result = await service.ask({ pertanyaan: "Halo", riwayat: [], sesiId: "s_buka" });
    expect(asked).toEqual([{ profileId: "kenari-id", model: "deepseek-v4-1-flash" }]);
    expect(result.profileId).toBe("kenari-id");
    expect(result.model).toBe("deepseek-v4-1-flash");
  });

  test("pengaturan narator yang diisi menang atas model sesi", async () => {
    const { service, asked } = setup({
      saved: { profileId: "minimax", model: "MiniMax-M2.7-highspeed" },
      session: { profileId: "kenari-id", model: "deepseek-v4-1-flash" },
    });
    const result = await service.ask({ pertanyaan: "Halo", riwayat: [], sesiId: "s_buka" });
    expect(asked).toEqual([{ profileId: "minimax", model: "MiniMax-M2.7-highspeed" }]);
    expect(result.profileId).toBe("minimax");
  });

  test("konteks narator memfokuskan sesi yang sedang dibuka", async () => {
    const { service } = setup({ session: { profileId: "kenari-id" } });
    const fokus: (string | undefined)[] = [];
    const asli = service.buildContext.bind(service);
    service.buildContext = (id?: string) => {
      fokus.push(id);
      return asli(id);
    };
    await service.ask({ pertanyaan: "Halo", riwayat: [], sesiId: "s_buka" });
    await service.ask({ pertanyaan: "Halo", riwayat: [] });
    expect(fokus).toEqual(["s_buka", undefined]);
  });

  test("tanpa sesi terbuka, sesi tak dikenal, atau profil sesi bukan provider: bawaan sesi baru", async () => {
    const tanpaSesi = setup({});
    expect((await tanpaSesi.service.ask({ pertanyaan: "Halo", riwayat: [] })).profileId).toBe("poly-ai");

    const takDikenal = setup({ session: { profileId: "kenari-id" } });
    await takDikenal.service.ask({ pertanyaan: "Halo", riwayat: [], sesiId: "s_lain" });
    expect(takDikenal.asked).toEqual([{}]);

    const agent = setup({ session: { profileId: "agy" } });
    const hasil = await agent.service.ask({ pertanyaan: "Halo", riwayat: [], sesiId: "s_buka" });
    expect(agent.asked).toEqual([{ profileId: "agy" }, {}]);
    expect(hasil.profileId).toBe("poly-ai");
  });
});

describe("parseNaratorRequest sesiId", () => {
  test("menerima id sesi yang sah dan menolak yang tidak", () => {
    expect(parseNaratorRequest({ pertanyaan: "Halo", sesiId: "s_d5341c08" }).sesiId).toBe("s_d5341c08");
    expect(parseNaratorRequest({ pertanyaan: "Halo", sesiId: null }).sesiId).toBeUndefined();
    expect(() => parseNaratorRequest({ pertanyaan: "Halo", sesiId: "../x" })).toThrow("sesiId");
    expect(() => parseNaratorRequest({ pertanyaan: "Halo", sesiId: 5 })).toThrow("sesiId");
  });
});
