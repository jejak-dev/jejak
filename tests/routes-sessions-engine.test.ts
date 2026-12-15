import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { Elysia } from "elysia";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentRunner, RunInput } from "../src/server/agent";
import type { ProviderSelection, ResolvedProvider } from "../src/server/provider";
import { sessionRoutes } from "../src/server/routes/sessions";
import { SessionManager, type SessionInfo } from "../src/server/sessions/session-manager";
import { removeTemp } from "./helpers/temp";

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "jejak-routes-engine-"));
});

afterEach(async () => {
  await removeTemp(dir);
});

function setup() {
  const rekamanHarness: RunInput[] = [];
  const rekamanProvider: ProviderSelection[] = [];

  const runnerUtama: AgentRunner = {
    async *run() {
      yield { type: "session", sessionId: "sdk-utama" };
      yield { type: "text", text: "utama" };
      yield { type: "result", ok: true };
    },
  };

  const runnerTiruan: AgentRunner = {
    async *run(input) {
      rekamanHarness.push(input);
      yield { type: "session", sessionId: "acp-1" };
      yield { type: "text", text: "halo dari agy" };
      yield { type: "result", ok: true };
    },
  };

  const manager = new SessionManager({
    runner: runnerUtama,
    harnessRunners: { antigravity: runnerTiruan },
    allowBypass: true,
    resolveProvider: async (selection: ProviderSelection): Promise<ResolvedProvider> => {
      rekamanProvider.push(selection);
      return {
        profileId: selection.profileId ?? "lokal",
        apiKey: "kunci-uji",
        model: selection.model ?? "model-uji",
      };
    },
  });

  const app = new Elysia().use(sessionRoutes({ manager }));

  const req = (method: string, path: string, body?: unknown): Promise<Response> => {
    const headers: Record<string, string> = { host: "127.0.0.1:3000" };
    const init: RequestInit = { method, headers };
    if (body !== undefined) {
      headers["content-type"] = "application/json";
      init.body = JSON.stringify(body);
    }
    return app.handle(new Request(`http://127.0.0.1:3000${path}`, init));
  };

  return { app, manager, req, rekamanHarness, rekamanProvider };
}

describe("rute sesi dengan mesin agent eksternal (engine)", () => {
  test("POST dengan engine, engineModel, dan effort membuat sesi harness dan meneruskannya ke runner", async () => {
    const { manager, req, rekamanHarness, rekamanProvider } = setup();

    const res = await req("POST", "/api/sessions", {
      cwd: dir,
      prompt: "kerjakan",
      engine: "antigravity",
      engineModel: "gemini-4-carbon",
      effort: "high",
    });

    expect(res.status).toBe(201);
    const { session } = (await res.json()) as { session: SessionInfo };
    expect(session.harness).toBe("antigravity");
    expect(session.profileId).toBe("antigravity");
    expect(session.model).toBe("gemini-4-carbon");
    expect(session.effort).toBe("high");

    await manager.done(session.id);

    expect(rekamanProvider).toEqual([]);
    expect(rekamanHarness).toHaveLength(1);
    expect(rekamanHarness[0]?.provider.profileId).toBe("antigravity");
    expect(rekamanHarness[0]?.provider.model).toBe("gemini-4-carbon");
    expect(rekamanHarness[0]?.effort).toBe("high");

    const detail = await req("GET", `/api/sessions/${session.id}`);
    expect(detail.status).toBe(200);
    const detailData = (await detail.json()) as { session: SessionInfo };
    expect(detailData.session.harness).toBe("antigravity");
  });

  test("engine tak dikenal ditolak 400", async () => {
    const { req } = setup();
    for (const engine of ["tidak-ada", "__proto__", "constructor", ""]) {
      const res = await req("POST", "/api/sessions", {
        cwd: dir,
        prompt: "halo",
        engine,
      });
      expect(res.status).toBe(400);
      const data = (await res.json()) as { error: string };
      expect(data.error).toBe(`Mesin "${engine}" tidak dikenal.`);
    }
  });

  test("engine bersama profileId, model, atau lightModel ditolak 400", async () => {
    const { req } = setup();
    for (const extra of [
      { profileId: "lokal" },
      { model: "claude-sonnet" },
      { lightModel: "claude-haiku" },
    ]) {
      const res = await req("POST", "/api/sessions", {
        cwd: dir,
        prompt: "halo",
        engine: "antigravity",
        ...extra,
      });
      expect(res.status).toBe(400);
      const data = (await res.json()) as { error: string };
      expect(data.error).toBe(
        "Sesi dengan mesin agent eksternal tidak memakai profil/model provider.",
      );
    }
  });

  test("engineModel tanpa engine atau dengan pola tidak valid ditolak 400", async () => {
    const { req } = setup();

    const tanpaEngine = await req("POST", "/api/sessions", {
      cwd: dir,
      prompt: "halo",
      engineModel: "gemini-4-carbon",
    });
    expect(tanpaEngine.status).toBe(400);

    for (const bad of ["", "   ", "gemini 4", "model/slash", "a".repeat(101)]) {
      const res = await req("POST", "/api/sessions", {
        cwd: dir,
        prompt: "halo",
        engine: "antigravity",
        engineModel: bad,
      });
      expect(res.status).toBe(400);
    }
  });

  test("GET agent-skills: sesi harness 200, sesi biasa 400, sesi tak dikenal 404", async () => {
    const { req } = setup();
    const harness = await req("POST", "/api/sessions", { cwd: dir, prompt: "halo", engine: "antigravity" });
    const idHarness = ((await harness.json()) as { session: { id: string } }).session.id;
    const biasa = await req("POST", "/api/sessions", { cwd: dir, prompt: "halo" });
    const idBiasa = ((await biasa.json()) as { session: { id: string } }).session.id;

    const ok = await req("GET", `/api/sessions/${idHarness}/agent-skills`);
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ skills: [] });

    const bukan = await req("GET", `/api/sessions/${idBiasa}/agent-skills`);
    expect(bukan.status).toBe(400);

    const hilang = await req("GET", "/api/sessions/s_tidakada/agent-skills");
    expect(hilang.status).toBe(404);
  });

  test("engine dengan permissionMode bypassPermissions dan konfirmasi diterima", async () => {
    const { req } = setup();
    const res = await req("POST", "/api/sessions", {
      cwd: dir,
      prompt: "halo",
      engine: "antigravity",
      permissionMode: "bypassPermissions",
      confirmBypass: true,
    });
    expect(res.status).toBe(201);
    const data = (await res.json()) as { session: { permissionMode: string; harness: string } };
    expect(data.session.permissionMode).toBe("bypassPermissions");
    expect(data.session.harness).toBe("antigravity");
  });

  test("PATCH model sesi harness mengganti provider.model giliran berikutnya tanpa resolveProvider", async () => {
    const { manager, req, rekamanHarness, rekamanProvider } = setup();

    const created = await req("POST", "/api/sessions", {
      cwd: dir,
      prompt: "awal",
      engine: "antigravity",
      engineModel: "gemini-4-carbon",
    });
    expect(created.status).toBe(201);
    const { session } = (await created.json()) as { session: SessionInfo };
    await manager.done(session.id);

    const patched = await req("PATCH", `/api/sessions/${session.id}`, {
      model: "gemini-4-neon",
    });
    expect(patched.status).toBe(200);
    const patchedData = (await patched.json()) as { session: SessionInfo };
    expect(patchedData.session.model).toBe("gemini-4-neon");
    expect(patchedData.session.harness).toBe("antigravity");

    const msg = await req("POST", `/api/sessions/${session.id}/messages`, { text: "lanjut" });
    expect(msg.status).toBe(200);
    await manager.done(session.id);

    expect(rekamanHarness).toHaveLength(2);
    expect(rekamanHarness[0]?.provider.model).toBe("gemini-4-carbon");
    expect(rekamanHarness[1]?.provider.model).toBe("gemini-4-neon");
    expect(rekamanProvider).toEqual([]);

    // String kosong via setProvider menghapus model.
    const cleared = await manager.setProvider(session.id, { model: "" });
    expect(cleared.model).toBeUndefined();
    const invalidModel = await req("PATCH", `/api/sessions/${session.id}`, {
      model: "model tidak sah",
    });
    expect(invalidModel.status).toBe(400);
  });

  test("PATCH effort sesi harness diterima dan diteruskan pada giliran berikutnya", async () => {
    const { manager, req, rekamanHarness } = setup();

    const created = await req("POST", "/api/sessions", {
      cwd: dir,
      prompt: "awal",
      engine: "antigravity",
    });
    expect(created.status).toBe(201);
    const { session } = (await created.json()) as { session: SessionInfo };
    await manager.done(session.id);
    expect(rekamanHarness[0]?.effort).toBeUndefined();

    const patched = await req("PATCH", `/api/sessions/${session.id}`, { effort: "xhigh" });
    expect(patched.status).toBe(200);
    const patchedData = (await patched.json()) as { session: SessionInfo };
    expect(patchedData.session.effort).toBe("xhigh");

    const msg = await req("POST", `/api/sessions/${session.id}/messages`, { text: "kedua" });
    expect(msg.status).toBe(200);
    await manager.done(session.id);

    expect(rekamanHarness[1]?.effort).toBe("xhigh");

    const reset = await req("PATCH", `/api/sessions/${session.id}`, { effort: "" });
    expect(reset.status).toBe(200);
    expect(((await reset.json()) as { session: SessionInfo }).session.effort).toBeUndefined();
  });

  test("PATCH profileId lain pada sesi harness ditolak 400; profileId sama diterima", async () => {
    const { manager, req } = setup();

    const created = await req("POST", "/api/sessions", {
      cwd: dir,
      prompt: "awal",
      engine: "antigravity",
    });
    const { session } = (await created.json()) as { session: SessionInfo };
    await manager.done(session.id);

    const ditolak = await req("PATCH", `/api/sessions/${session.id}`, {
      profileId: "lokal",
    });
    expect(ditolak.status).toBe(400);
    const err = (await ditolak.json()) as { error: string };
    expect(err.error).toBe("Mesin sesi tidak bisa diganti.");

    const sama = await req("PATCH", `/api/sessions/${session.id}`, {
      profileId: "antigravity",
      model: "claude-sonnet-5-5",
    });
    expect(sama.status).toBe(200);
    expect(((await sama.json()) as { session: SessionInfo }).session.model).toBe(
      "claude-sonnet-5-5",
    );
  });

  test("fitur khusus SDK (rewind dan btw) tetap ditolak untuk sesi harness", async () => {
    const { manager, req } = setup();

    const created = await req("POST", "/api/sessions", {
      cwd: dir,
      prompt: "awal",
      engine: "antigravity",
    });
    const { session } = (await created.json()) as { session: SessionInfo };
    await manager.done(session.id);

    const rewind = await req("POST", `/api/sessions/${session.id}/rewind`, { eventSeq: 1 });
    expect(rewind.status).toBe(400);

    const btw = await req("POST", `/api/sessions/${session.id}/btw`, { question: "tanya" });
    expect(btw.status).toBe(400);
  });
});
