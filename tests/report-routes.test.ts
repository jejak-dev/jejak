import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { Elysia } from "elysia";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../src/server";
import { createMockRunner } from "../src/server/agent";
import type { ChangedFile } from "../src/server/files/changes";
import type { ResolvedProvider } from "../src/server/provider";
import { reportRoutes, type ReportResponse } from "../src/server/routes/report";
import { SessionError, SessionManager } from "../src/server/sessions/session-manager";
import { SqliteSessionStore } from "../src/server/sessions/session-store";
import { removeTemp } from "./helpers/temp";

const KEY = "sk-rahasia-123";
const PROVIDER: ResolvedProvider = { profileId: "lokal", apiKey: KEY, model: "mock-model" };

let dir: string;
let providersFile: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "jejak-report-route-"));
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

function makeApp(options: { auth?: boolean } = {}): App {
  return createApp({
    providersPath: providersFile,
    env: { MOCK: "true" },
    runner: createMockRunner(),
    ...(options.auth === true ? { auth: { password: "sandi-uji-123", port: 3000 } } : {}),
  });
}

function req(
  app: { handle: (request: Request) => Response | Promise<Response> },
  method: string,
  path: string,
  init: { body?: unknown; rawBody?: string; headers?: Record<string, string> } = {},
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
  return Promise.resolve(
    app.handle(new Request(`http://127.0.0.1:3000${path}`, { method, headers, body })),
  );
}

async function createSession(app: App, cwd: string, cookie?: string): Promise<string> {
  const res = await req(app, "POST", "/api/sessions", {
    body: { prompt: "Halo", cwd },
    ...(cookie === undefined ? {} : { headers: { cookie } }),
  });
  expect(res.status).toBe(201);
  const payload = (await res.json()) as { session: { id: string } };
  return payload.session.id;
}

async function waitSessionIdle(app: App, id: string, cookie?: string): Promise<void> {
  for (let i = 0; i < 200; i += 1) {
    const res = await req(app, "GET", `/api/sessions/${id}`, {
      ...(cookie === undefined ? {} : { headers: { cookie } }),
    });
    const payload = (await res.json()) as { session: { status: string } };
    if (payload.session.status !== "berjalan") return;
    await new Promise<void>((resolve) => setTimeout(resolve, 2));
  }
  throw new Error("sesi tidak berhenti");
}

async function initGitRepoWithTsFile(name: string, fileName = "fitur.ts"): Promise<string> {
  const repoDir = join(dir, name);
  await mkdir(repoDir, { recursive: true });
  const init = Bun.spawnSync(["git", "init", "-q"], { cwd: repoDir });
  expect(init.exitCode).toBe(0);
  await writeFile(join(repoDir, fileName), "export const nilai = 42;\n", "utf8");
  return repoDir;
}

async function login(app: App, password = "sandi-uji-123"): Promise<string> {
  const res = await req(app, "POST", "/api/auth/login", { body: { password } });
  expect(res.status).toBe(200);
  const raw = res.headers.get("set-cookie") ?? "";
  return raw.split(";")[0] ?? "";
}

function sampleChangedFile(path = "src/modul.ts"): ChangedFile {
  return {
    path,
    status: "A",
    diffId: "b".repeat(64),
    additions: 5,
    deletions: 0,
    binary: false,
    hunks: [],
  };
}

describe("rute Laporan sesi", () => {
  test("GET sesi tidak dikenal menjawab 404", async () => {
    const app = makeApp();
    const res = await req(app, "GET", "/api/sessions/tidak-ada/report");
    expect(res.status).toBe(404);
    const payload = (await res.json()) as { error: string };
    expect(payload.error).toBe('Sesi "tidak-ada" tidak ditemukan.');
  });

  test("GET sesi baru pada repo git menyusun laporan beserta files, verdict, status, dan generatedAt", async () => {
    const repoDir = await initGitRepoWithTsFile("repo-uji", "baru.ts");
    const app = makeApp();
    const id = await createSession(app, repoDir);
    await waitSessionIdle(app, id);

    const res = await req(app, "GET", `/api/sessions/${id}/report`);
    expect(res.status).toBe(200);
    const report = (await res.json()) as ReportResponse;

    expect(report.sessionId).toBe(id);
    expect(["siap", "belum-siap", "tanpa-bukti"]).toContain(report.verdict.state);
    expect(report.status).toBe("selesai");
    expect(Number.isNaN(Date.parse(report.generatedAt))).toBe(false);
    expect(report.files).toHaveLength(1);
    expect(report.files[0]?.repo).toBe("repo-uji");
    expect(report.files[0]?.files.map((file) => file.path)).toContain("baru.ts");
    expect(report.actions.length).toBeGreaterThan(0);
  });

  test("PATCH body atau id tindakan salah menjawab 400", async () => {
    const repoDir = await initGitRepoWithTsFile("repo-validasi");
    const app = makeApp();
    const id = await createSession(app, repoDir);
    await waitSessionIdle(app, id);

    const validActionId = "0123456789abcdef";

    // Bukan JSON
    const bukanJson = await req(app, "PATCH", `/api/sessions/${id}/report/actions/${validActionId}`, {
      rawBody: "{rusak",
    });
    expect(bukanJson.status).toBe(400);

    // Body kosong
    const kosong = await req(app, "PATCH", `/api/sessions/${id}/report/actions/${validActionId}`, {
      rawBody: "",
    });
    expect(kosong.status).toBe(400);

    // Field tambahan tak dikenal
    const ekstra = await req(app, "PATCH", `/api/sessions/${id}/report/actions/${validActionId}`, {
      body: { done: true, ekstra: 1 },
    });
    expect(ekstra.status).toBe(400);

    // done bukan boolean
    for (const badBody of [{ done: "true" }, { done: 1 }, {}]) {
      const res = await req(app, "PATCH", `/api/sessions/${id}/report/actions/${validActionId}`, {
        body: badBody,
      });
      expect(res.status).toBe(400);
    }

    // Format actionId salah
    for (const badId of ["pendek", "ZZZZZZZZZZZZZZZZ", "0123456789abcdef0"]) {
      const res = await req(app, "PATCH", `/api/sessions/${id}/report/actions/${badId}`, {
        body: { done: true },
      });
      expect(res.status).toBe(400);
    }
  });

  test("PATCH id format benar yang tidak ada di laporan menjawab 404", async () => {
    const repoDir = await initGitRepoWithTsFile("repo-404");
    const app = makeApp();
    const id = await createSession(app, repoDir);
    await waitSessionIdle(app, id);

    const res = await req(app, "PATCH", `/api/sessions/${id}/report/actions/0000000000000000`, {
      body: { done: true },
    });
    expect(res.status).toBe(404);
    const payload = (await res.json()) as { error: string };
    expect(payload.error).toBe("Tindakan tidak ditemukan di laporan ini.");
  });

  test("PATCH mencentang dan membatalkan tindakan serta tercermin pada GET berikutnya", async () => {
    const repoDir = await initGitRepoWithTsFile("repo-centang", "modul.ts");
    const app = makeApp();
    const id = await createSession(app, repoDir);
    await waitSessionIdle(app, id);

    const initialRes = await req(app, "GET", `/api/sessions/${id}/report`);
    expect(initialRes.status).toBe(200);
    const initial = (await initialRes.json()) as ReportResponse;
    const target = initial.actions[0];
    expect(target).toBeDefined();
    expect(target?.done).toBe(false);

    // Centang tindakan pertama.
    const checkedRes = await req(
      app,
      "PATCH",
      `/api/sessions/${id}/report/actions/${target!.id}`,
      { body: { done: true } },
    );
    expect(checkedRes.status).toBe(200);
    const checked = (await checkedRes.json()) as ReportResponse;
    expect(checked.actions.find((item) => item.id === target!.id)?.done).toBe(true);

    // GET berikutnya tetap mencerminkan centang.
    const afterGetRes = await req(app, "GET", `/api/sessions/${id}/report`);
    expect(afterGetRes.status).toBe(200);
    const afterGet = (await afterGetRes.json()) as ReportResponse;
    expect(afterGet.actions.find((item) => item.id === target!.id)?.done).toBe(true);

    // Info sesi untuk klien tidak menyertakan field internal `report`.
    const sessionRes = await req(app, "GET", `/api/sessions/${id}`);
    const sessionPayload = (await sessionRes.json()) as { session: Record<string, unknown> };
    expect(sessionPayload.session.report).toBeUndefined();

    // Batalkan centang.
    const uncheckedRes = await req(
      app,
      "PATCH",
      `/api/sessions/${id}/report/actions/${target!.id}`,
      { body: { done: false } },
    );
    expect(uncheckedRes.status).toBe(200);
    const unchecked = (await uncheckedRes.json()) as ReportResponse;
    expect(unchecked.actions.find((item) => item.id === target!.id)?.done).toBe(false);
  });

  test("centang bertahan setelah SessionManager dibuat ulang dari store yang sama", async () => {
    const store = new SqliteSessionStore(join(dir, "sesi.db"));
    const mgr1 = new SessionManager({
      runner: createMockRunner(),
      resolveProvider: async () => PROVIDER,
      store,
    });
    const info = await mgr1.create({ prompt: "Halo", cwd: dir });
    await mgr1.done(info.id);

    const idA = "1111111111111111";
    const idB = "2222222222222222";
    expect(mgr1.setReportDone(info.id, idA, true)).toEqual([idA]);
    // Idempoten: centang ulang tidak menduplikasi.
    expect(mgr1.setReportDone(info.id, idA, true)).toEqual([idA]);
    expect(mgr1.setReportDone(info.id, idB, true)).toEqual([idA, idB]);
    expect(mgr1.get(info.id)?.report).toBeUndefined();

    // Format id salah ditolak SessionError tidak-valid.
    expect(() => mgr1.setReportDone(info.id, "bukan-hex", true)).toThrow(SessionError);

    // Simulasi restart: muat ulang dari SQLite yang sama.
    const mgr2 = new SessionManager({
      runner: createMockRunner(),
      resolveProvider: async () => PROVIDER,
      store,
    });
    expect(mgr2.reportDone(info.id)).toEqual([idA, idB]);
    expect(mgr2.get(info.id)?.report).toBeUndefined();

    // Batal centang lalu pastikan ikut tersimpan.
    expect(mgr2.setReportDone(info.id, idA, false)).toEqual([idB]);
    const mgr3 = new SessionManager({
      runner: createMockRunner(),
      resolveProvider: async () => PROVIDER,
      store,
    });
    expect(mgr3.reportDone(info.id)).toEqual([idB]);

    // Batas maks 500 butir: butir tertua dibuang.
    for (let i = 0; i < 505; i += 1) {
      mgr3.setReportDone(info.id, i.toString(16).padStart(16, "0"), true);
    }
    const capped = mgr3.reportDone(info.id);
    expect(capped).toHaveLength(500);
    expect(capped[0]).toBe((5).toString(16).padStart(16, "0"));
    expect(capped[499]).toBe((504).toString(16).padStart(16, "0"));
  });

  test("cache in-memory memakai ulang hasil git sampai ?fresh=1 atau kedaluwarsa", async () => {
    const manager = new SessionManager({
      runner: createMockRunner(),
      resolveProvider: async () => PROVIDER,
    });
    const info = await manager.create({ prompt: "Halo", cwd: dir });
    await manager.done(info.id);

    let gitCalls = 0;
    let currentTime = new Date("2026-04-10T10:00:00.000Z").getTime();

    const app = new Elysia().use(
      reportRoutes({
        manager,
        cacheMs: 10_000,
        now: () => new Date(currentTime),
        getChanges: async () => {
          gitCalls += 1;
          return { files: [sampleChangedFile("src/a.ts")] };
        },
      }),
    );

    // Dua GET beruntun dalam jendela cache -> git hanya dipanggil sekali.
    const first = await req(app, "GET", `/api/sessions/${info.id}/report`);
    expect(first.status).toBe(200);
    expect(gitCalls).toBe(1);

    currentTime += 2_000;
    const second = await req(app, "GET", `/api/sessions/${info.id}/report`);
    expect(second.status).toBe(200);
    expect(gitCalls).toBe(1);

    // PATCH memakai cache yang sama (tidak memanggil git lagi) dan tetap memperbarui done.
    const firstReport = (await first.json()) as ReportResponse;
    const actionId = firstReport.actions[0]!.id;
    const patched = await req(app, "PATCH", `/api/sessions/${info.id}/report/actions/${actionId}`, {
      body: { done: true },
    });
    expect(patched.status).toBe(200);
    expect(gitCalls).toBe(1);
    const patchedReport = (await patched.json()) as ReportResponse;
    expect(patchedReport.actions.find((a) => a.id === actionId)?.done).toBe(true);

    // Query ?fresh=1 melewati cache dan memanggil git lagi.
    const freshRes = await req(app, "GET", `/api/sessions/${info.id}/report?fresh=1`);
    expect(freshRes.status).toBe(200);
    expect(gitCalls).toBe(2);

    // Lewat cacheMs memanggil git lagi.
    currentTime += 10_001;
    const expiredRes = await req(app, "GET", `/api/sessions/${info.id}/report`);
    expect(expiredRes.status).toBe(200);
    expect(gitCalls).toBe(3);
  });

  test("galat tak terduga menjawab 500 tanpa membocorkan detail galat", async () => {
    const manager = new SessionManager({
      runner: createMockRunner(),
      resolveProvider: async () => PROVIDER,
    });
    const info = await manager.create({ prompt: "Halo", cwd: dir });
    await manager.done(info.id);

    const app = new Elysia().use(
      reportRoutes({
        manager,
        audit: {
          list: () => {
            throw new Error("rahasia-internal-sqlite");
          },
        },
        getChanges: async () => ({ files: [] }),
      }),
    );

    const res = await req(app, "GET", `/api/sessions/${info.id}/report`);
    expect(res.status).toBe(500);
    const payload = (await res.json()) as { error: string };
    expect(payload.error).toBe("Laporan sesi gagal disusun.");
  });

  test("autentikasi aktif tanpa cookie menjawab 401", async () => {
    const app = makeApp({ auth: true });
    const cookie = await login(app);
    const id = await createSession(app, dir, cookie);
    await waitSessionIdle(app, id, cookie);

    const res = await req(app, "GET", `/api/sessions/${id}/report`);
    expect(res.status).toBe(401);
  });

  test("GET /report.md menjawab 200 Markdown dan tidak bentrok dengan GET /report JSON", async () => {
    const repoDir = await initGitRepoWithTsFile("repo-md", "ekspor.ts");
    const app = makeApp();
    const id = await createSession(app, repoDir);
    await waitSessionIdle(app, id);

    const mdRes = await req(app, "GET", `/api/sessions/${id}/report.md`);
    expect(mdRes.status).toBe(200);
    expect(mdRes.headers.get("content-type")).toBe("text/markdown; charset=utf-8");
    expect(mdRes.headers.get("content-disposition")).toBeNull();
    const mdBody = await mdRes.text();
    expect(mdBody.startsWith("# Laporan sesi:")).toBe(true);
    expect(mdBody).toContain("## Berkas berubah");

    // GET /report JSON tetap bekerja (tidak tertelan rute .md).
    const jsonRes = await req(app, "GET", `/api/sessions/${id}/report`);
    expect(jsonRes.status).toBe(200);
    expect(jsonRes.headers.get("content-type")).toBe("application/json; charset=utf-8");
    const jsonBody = (await jsonRes.json()) as ReportResponse;
    expect(jsonBody.sessionId).toBe(id);
  });

  test("GET /report.md?preset=mr hanya memuat bagian MR dan tidak memuat Berkas berubah", async () => {
    const repoDir = await initGitRepoWithTsFile("repo-mr", "fitur.ts");
    const app = makeApp();
    const id = await createSession(app, repoDir);
    await waitSessionIdle(app, id);

    const res = await req(app, "GET", `/api/sessions/${id}/report.md?preset=mr`);
    expect(res.status).toBe(200);
    const md = await res.text();
    expect(md).toContain("## Perlu tindakan Anda");
    expect(md).toContain("## Fokus review");
    expect(md).toContain("## Ringkasan");
    expect(md).toContain("## Hasil tes");
    expect(md).not.toContain("## Berkas berubah");
    expect(md).not.toContain("## Perintah yang dijalankan");
  });

  test("GET /report.md menangani galat 400, 404, dan header download=1", async () => {
    const repoDir = await initGitRepoWithTsFile("repo-dl", "unduh.ts");
    const app = makeApp();
    const id = await createSession(app, repoDir);
    await waitSessionIdle(app, id);

    const badSection = await req(app, "GET", `/api/sessions/${id}/report.md?sections=salah`);
    expect(badSection.status).toBe(400);
    expect(badSection.headers.get("content-type")).toBe("application/json; charset=utf-8");
    const badPayload = (await badSection.json()) as { error: string };
    expect(badPayload.error).toBe('Bagian "salah" tidak dikenal.');

    const bothParams = await req(
      app,
      "GET",
      `/api/sessions/${id}/report.md?sections=actions&preset=mr`,
    );
    expect(bothParams.status).toBe(400);

    const missing = await req(app, "GET", "/api/sessions/tidak-ada/report.md");
    expect(missing.status).toBe(404);
    const missingPayload = (await missing.json()) as { error: string };
    expect(missingPayload.error).toBe('Sesi "tidak-ada" tidak ditemukan.');

    const dlRes = await req(app, "GET", `/api/sessions/${id}/report.md?download=1`);
    expect(dlRes.status).toBe(200);
    const safePrefix = id.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 8);
    expect(dlRes.headers.get("content-disposition")).toBe(
      `attachment; filename="laporan-${safePrefix}.md"`,
    );
  });

  test("GET /report.md berbagi cache dengan GET /report dan menghormati ?fresh=1", async () => {
    const manager = new SessionManager({
      runner: createMockRunner(),
      resolveProvider: async () => PROVIDER,
    });
    const info = await manager.create({ prompt: "Halo", cwd: dir });
    await manager.done(info.id);

    let gitCalls = 0;
    const fixedNow = new Date("2026-12-13T15:00:00.000Z");

    const app = new Elysia().use(
      reportRoutes({
        manager,
        cacheMs: 10_000,
        now: () => fixedNow,
        getChanges: async () => {
          gitCalls += 1;
          return { files: [sampleChangedFile("src/cache.ts")] };
        },
      }),
    );

    const jsonRes = await req(app, "GET", `/api/sessions/${info.id}/report`);
    expect(jsonRes.status).toBe(200);
    expect(gitCalls).toBe(1);

    const mdCached = await req(app, "GET", `/api/sessions/${info.id}/report.md`);
    expect(mdCached.status).toBe(200);
    expect(gitCalls).toBe(1);
    const mdText = await mdCached.text();
    expect(mdText).toContain("- **Dibuat:** 2026-12-13T15:00:00.000Z");

    const mdFresh = await req(app, "GET", `/api/sessions/${info.id}/report.md?fresh=1`);
    expect(mdFresh.status).toBe(200);
    expect(gitCalls).toBe(2);
  });
});
