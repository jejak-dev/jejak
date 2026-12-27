import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../src/server";
import { createMockRunner } from "../src/server/agent";
import { removeTemp } from "./helpers/temp";

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "jejak-search-route-"));
  await writeFile(
    join(dir, "providers.json"),
    JSON.stringify({
      profiles: [{ id: "lokal", name: "Lokal", models: [{ id: "mock-model" }] }],
      activeProfileId: "lokal",
    }),
    "utf8",
  );
});

afterEach(async () => {
  await removeTemp(dir);
});

function setup() {
  const app = createApp({
    providersPath: join(dir, "providers.json"),
    env: { MOCK: "true" },
    runner: createMockRunner(),
  });
  return (method: string, path: string, body?: string, headers: Record<string, string> = {}) =>
    app.handle(
      new Request(`http://127.0.0.1:3000${path}`, {
        method,
        headers: { host: "127.0.0.1:3000", "content-type": "application/json", ...headers },
        ...(body === undefined ? {} : { body }),
      }),
    );
}

describe("POST /api/sessions/search", () => {
  test("200: menemukan isi balasan, termasuk sesi yang diarsipkan; tidak masuk audit", async () => {
    const req = setup();
    const created = (await (
      await req("POST", "/api/sessions", JSON.stringify({ prompt: "halo", cwd: dir }))
    ).json()) as { session: { id: string } };
    const id = created.session.id;
    for (let i = 0; i < 200; i += 1) {
      const view = (await (await req("GET", `/api/sessions/${id}`)).json()) as {
        session: { status: string };
      };
      if (view.session.status !== "berjalan") break;
      await Bun.sleep(5);
    }
    expect((await req("PATCH", `/api/sessions/${id}`, JSON.stringify({ archived: true }))).status).toBe(200);

    const audit = async (): Promise<string> => (await req("GET", "/api/audit")).text();
    const before = await audit();
    const response = await req("POST", "/api/sessions/search", JSON.stringify({ query: "Ringkasannya" }));
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      results: { sessionId: string; hits: { role: string; seq: number }[] }[];
      truncated: boolean;
    };
    expect(body.results.map((r) => r.sessionId)).toEqual([id]);
    expect(body.results[0]!.hits[0]!.role).toBe("agent");
    expect(await audit()).toBe(before);
    expect(before).not.toContain("Ringkasannya");
  });

  test("400 untuk bentuk salah", async () => {
    const req = setup();
    for (const body of ["", "{", "[]", "{}", '{"query":1}']) {
      expect((await req("POST", "/api/sessions/search", body)).status).toBe(400);
    }
  });

  test("ikut guard Host dan Origin", async () => {
    const req = setup();
    const response = await req("POST", "/api/sessions/search", '{"query":"ab"}', {
      origin: "https://jahat.example",
    });
    expect(response.status).toBe(403);
  });
});
