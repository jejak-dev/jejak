import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../src/server";
import type { AgentRunner } from "../src/server/agent";
import { clearNestedRepoCache } from "../src/server/files/nested-repos";
import { WorkspaceService } from "../src/server/workspaces/workspace-service";

let root: string;
let home: string;
let providersFile: string;
let undoDir: string;

beforeEach(async () => {
  clearNestedRepoCache();
  root = await mkdtemp(join(tmpdir(), "jejak-repos-route-"));
  home = join(root, "home");
  providersFile = join(root, "providers.json");
  undoDir = await mkdtemp(join(tmpdir(), "jejak-repos-undo-"));
  await writeFile(
    providersFile,
    JSON.stringify({
      profiles: [
        {
          id: "lokal",
          name: "Lokal",
          baseUrl: "https://lokal.test",
          apiKey: "sk-rahasia",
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
  clearNestedRepoCache();
  await rm(root, { recursive: true, force: true });
  await rm(undoDir, { recursive: true, force: true });
});

async function git(cwd: string, args: string[]): Promise<string> {
  const proc = Bun.spawn({
    cmd: ["git", ...args],
    cwd,
    env: { ...process.env, GIT_CONFIG_NOSYSTEM: "1", GIT_TERMINAL_PROMPT: "0", LC_ALL: "C" },
    stdout: "pipe",
    stderr: "pipe",
  });
  const out = await new Response(proc.stdout).text();
  const code = await proc.exited;
  if (code !== 0) throw new Error(`git ${args.join(" ")} gagal`);
  return out;
}

async function initRepoWithFile(cwd: string, filename: string, content: string): Promise<void> {
  await mkdir(cwd, { recursive: true });
  await git(cwd, ["init", "-q", "."]);
  await writeFile(join(cwd, filename), content, "utf8");
  await git(cwd, ["add", "-A"]);
  await git(cwd, ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "awal"]);
}

function completedRunner(): AgentRunner {
  return {
    async *run() {
      yield { type: "session", sessionId: "sdk-1", model: "mock-model" };
      yield { type: "result", ok: true };
    },
  };
}

type App = ReturnType<typeof createApp>;

function req(
  app: App,
  method: string,
  path: string,
  body?: unknown,
  extraHeaders?: Record<string, string>,
): Promise<Response> {
  const headers: Record<string, string> = { host: "127.0.0.1:3000", ...extraHeaders };
  const init: RequestInit = { method, headers };
  if (body !== undefined) {
    headers["content-type"] = "application/json";
    init.body = JSON.stringify(body);
  }
  return app.handle(new Request(`http://127.0.0.1:3000${path}`, init));
}

describe("GET /api/sessions/:id/repos dan PUT /api/sessions/:id/repos/selection", () => {
  test("sesi polyrepo dengan dua repo git nyata mengembalikan source otomatis dan angka perubahan benar", async () => {
    const poly = join(root, "poly");
    const repoApi = join(poly, "api");
    const repoWeb = join(poly, "web");
    await initRepoWithFile(repoApi, "server.ts", "baris 1\nbaris 2\n");
    await initRepoWithFile(repoWeb, "app.tsx", "awal\n");

    // Ubah satu berkas di repoWeb: 1 baris dihapus, 2 baris ditambahkan.
    await writeFile(join(repoWeb, "app.tsx"), "baru 1\nbaru 2\n", "utf8");

    const app = createApp({
      providersPath: providersFile,
      env: { MOCK: "true", JEJAK_HOME: home },
      runner: completedRunner(),
      undoDir,
    });
    const created = await req(app, "POST", "/api/sessions", { prompt: "Halo", cwd: poly });
    expect(created.status).toBe(201);
    const id = ((await created.json()) as { session: { id: string } }).session.id;

    const res = await req(app, "GET", `/api/sessions/${id}/repos`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      source: "otomatis",
      truncated: false,
      filtered: false,
      repos: [
        {
          name: "api",
          primary: false,
          missing: false,
          shown: true,
          isNew: false,
          files: 0,
          additions: 0,
          deletions: 0,
        },
        {
          name: "web",
          primary: false,
          missing: false,
          shown: true,
          isNew: false,
          files: 1,
          additions: 2,
          deletions: 1,
        },
      ],
    });
  });

  test("kasus nyata: repo induk + dua repo anak, pilihan repo, repo baru isNew, tolak asing, dan reset null", async () => {
    const siakadRoot = join(root, "siakad-terintegrasi");
    const repoSiakad = join(siakadRoot, "siakad");
    const repoPmb = join(siakadRoot, "pmb");
    await initRepoWithFile(siakadRoot, ".gitignore", "siakad/\npmb/\nlppm/\n");
    await initRepoWithFile(repoSiakad, "index.php", "lama\n");
    await initRepoWithFile(repoPmb, "app.php", "awal\n");
    await writeFile(join(repoPmb, "app.php"), "awal\ntambah\n", "utf8");

    const app = createApp({
      providersPath: providersFile,
      env: { MOCK: "true", JEJAK_HOME: home },
      runner: completedRunner(),
      undoDir,
    });
    const created = await req(app, "POST", "/api/sessions", { prompt: "Halo", cwd: siakadRoot });
    expect(created.status).toBe(201);
    const id = ((await created.json()) as { session: { id: string } }).session.id;

    // GET awal: induk primary + dua anak, semua shown, filtered false.
    const initial = await req(app, "GET", `/api/sessions/${id}/repos`);
    expect(initial.status).toBe(200);
    expect(await initial.json()).toEqual({
      source: "otomatis",
      truncated: false,
      filtered: false,
      repos: [
        {
          name: "siakad-terintegrasi",
          primary: true,
          missing: false,
          shown: true,
          isNew: false,
          files: 0,
          additions: 0,
          deletions: 0,
        },
        {
          name: "pmb",
          primary: false,
          missing: false,
          shown: true,
          isNew: false,
          files: 1,
          additions: 1,
          deletions: 0,
        },
        {
          name: "siakad",
          primary: false,
          missing: false,
          shown: true,
          isNew: false,
          files: 0,
          additions: 0,
          deletions: 0,
        },
      ],
    });

    // PUT pilihan (termasuk duplikat yang di-dedupe): hanya pmb tampil; induk & siakad tersembunyi tanpa angka.
    const selected = await req(app, "PUT", `/api/sessions/${id}/repos/selection`, {
      shown: ["pmb", "pmb"],
    });
    expect(selected.status).toBe(200);
    const expectedFiltered = {
      source: "otomatis",
      truncated: false,
      filtered: true,
      repos: [
        {
          name: "siakad-terintegrasi",
          primary: true,
          missing: false,
          shown: false,
          isNew: false,
        },
        {
          name: "pmb",
          primary: false,
          missing: false,
          shown: true,
          isNew: false,
          files: 1,
          additions: 1,
          deletions: 0,
        },
        {
          name: "siakad",
          primary: false,
          missing: false,
          shown: false,
          isNew: false,
        },
      ],
    };
    expect(await selected.json()).toEqual(expectedFiltered);

    // GET sesudahnya mencerminkan pilihan yang sama.
    const afterPut = await req(app, "GET", `/api/sessions/${id}/repos`);
    expect(afterPut.status).toBe(200);
    expect(await afterPut.json()).toEqual(expectedFiltered);

    // GET /api/sessions/:id hanya memuat repo yang ditampilkan.
    const detail = await req(app, "GET", `/api/sessions/${id}`);
    expect(detail.status).toBe(200);
    const detailBody = (await detail.json()) as {
      session: { workspaceRepos?: Array<{ name: string; primary: boolean; missing: boolean }> };
    };
    expect(detailBody.session.workspaceRepos).toEqual([
      { name: "pmb", primary: false, missing: false },
    ]);

    // Tambah repo baru setelah disimpan: setelah cache dibersihkan, repo baru bertanda isNew: true.
    await initRepoWithFile(join(siakadRoot, "lppm"), "lppm.php", "baru\n");
    clearNestedRepoCache();
    const withNew = await req(app, "GET", `/api/sessions/${id}/repos`);
    expect(withNew.status).toBe(200);
    const withNewBody = (await withNew.json()) as {
      filtered: boolean;
      repos: Array<{
        name: string;
        primary: boolean;
        missing: boolean;
        shown: boolean;
        isNew: boolean;
        files?: number;
      }>;
    };
    expect(withNewBody.filtered).toBe(true);
    const lppmItem = withNewBody.repos.find((r) => r.name === "lppm");
    expect(lppmItem).toEqual({
      name: "lppm",
      primary: false,
      missing: false,
      shown: false,
      isNew: true,
    });

    // PUT nama asing -> 400 "Repo tidak dikenal."
    const unknown = await req(app, "PUT", `/api/sessions/${id}/repos/selection`, {
      shown: ["tidak-ada"],
    });
    expect(unknown.status).toBe(400);
    expect(await unknown.json()).toEqual({ error: "Repo tidak dikenal." });

    // PUT array kosong -> 400
    const empty = await req(app, "PUT", `/api/sessions/${id}/repos/selection`, { shown: [] });
    expect(empty.status).toBe(400);

    // PUT null -> hapus pilihan, semua tampil dan filtered false, isNew false.
    const reset = await req(app, "PUT", `/api/sessions/${id}/repos/selection`, { shown: null });
    expect(reset.status).toBe(200);
    const resetBody = (await reset.json()) as {
      filtered: boolean;
      repos: Array<{ name: string; shown: boolean; isNew: boolean; files?: number }>;
    };
    expect(resetBody.filtered).toBe(false);
    expect(resetBody.repos.every((r) => r.shown && !r.isNew && typeof r.files === "number")).toBe(
      true,
    );
  });

  test("sesi tanpa repo (folder kosong maupun repo git tunggal) mengembalikan source null dan PUT selection 400", async () => {
    const kosong = join(root, "kosong");
    const tunggal = join(root, "tunggal");
    await mkdir(kosong, { recursive: true });
    await initRepoWithFile(tunggal, "index.ts", "ok\n");

    const app = createApp({
      providersPath: providersFile,
      env: { MOCK: "true", JEJAK_HOME: home },
      runner: completedRunner(),
      undoDir,
    });

    for (const cwd of [kosong, tunggal]) {
      const created = await req(app, "POST", "/api/sessions", { prompt: "Halo", cwd });
      expect(created.status).toBe(201);
      const id = ((await created.json()) as { session: { id: string } }).session.id;

      const res = await req(app, "GET", `/api/sessions/${id}/repos`);
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({
        source: null,
        truncated: false,
        filtered: false,
        repos: [],
      });

      const put = await req(app, "PUT", `/api/sessions/${id}/repos/selection`, { shown: null });
      expect(put.status).toBe(400);
      expect(await put.json()).toEqual({
        error: "Pilihan repo hanya untuk repo yang terdeteksi otomatis.",
      });
    }
  });

  test("sesi workspace menghitung primary, missing, tanpa angka untuk bukan repo git, dan menolak PUT selection", async () => {
    const repoA = join(root, "ws-api");
    const repoPlain = join(root, "ws-plain");
    const repoGone = join(root, "ws-gone");
    await initRepoWithFile(repoA, "a.ts", "satu\n");
    await writeFile(join(repoA, "a.ts"), "satu\ndua\n", "utf8");
    await mkdir(repoPlain, { recursive: true });
    await mkdir(repoGone, { recursive: true });

    const workspaces = new WorkspaceService({ dir: join(home, "workspaces") });
    const ws = await workspaces.create({
      name: "Kantor",
      repos: [
        { name: "api", path: repoA },
        { name: "plain", path: repoPlain },
        { name: "gone", path: repoGone },
      ],
    });
    await rm(repoGone, { recursive: true, force: true });

    const app = createApp({
      providersPath: providersFile,
      env: { MOCK: "true", JEJAK_HOME: home },
      runner: completedRunner(),
      workspaces,
      undoDir,
    });

    const created = await req(app, "POST", "/api/sessions", {
      prompt: "Halo",
      workspaceId: ws.id,
      cwd: repoA,
    });
    expect(created.status).toBe(201);
    const id = ((await created.json()) as { session: { id: string } }).session.id;

    const res = await req(app, "GET", `/api/sessions/${id}/repos`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      source: "workspace",
      truncated: false,
      filtered: false,
      repos: [
        {
          name: "api",
          primary: true,
          missing: false,
          shown: true,
          isNew: false,
          files: 1,
          additions: 1,
          deletions: 0,
        },
        { name: "plain", primary: false, missing: false, shown: true, isNew: false },
        { name: "gone", primary: false, missing: true, shown: true, isNew: false },
      ],
    });

    const put = await req(app, "PUT", `/api/sessions/${id}/repos/selection`, { shown: ["api"] });
    expect(put.status).toBe(400);
    expect(await put.json()).toEqual({
      error: "Pilihan repo hanya untuk repo yang terdeteksi otomatis.",
    });
  });

  test("404 untuk sesi tak dikenal serta guard Host, Origin, dan 415", async () => {
    const app = createApp({
      providersPath: providersFile,
      env: { MOCK: "true", JEJAK_HOME: home },
      runner: completedRunner(),
      undoDir,
    });

    const missing = await req(app, "GET", "/api/sessions/tidak-ada/repos");
    expect(missing.status).toBe(404);

    const missingPut = await req(app, "PUT", "/api/sessions/tidak-ada/repos/selection", {
      shown: null,
    });
    expect(missingPut.status).toBe(404);

    const badHost = await req(app, "GET", "/api/sessions/tidak-ada/repos", undefined, {
      host: "evil.example",
    });
    expect(badHost.status).toBe(403);

    const badOrigin = await req(
      app,
      "PUT",
      "/api/sessions/tidak-ada/repos/selection",
      { shown: null },
      { origin: "http://evil.example" },
    );
    expect(badOrigin.status).toBe(403);

    const wrongCt = await app.handle(
      new Request("http://127.0.0.1:3000/api/sessions/tidak-ada/repos/selection", {
        method: "PUT",
        headers: { host: "127.0.0.1:3000", "content-type": "text/plain" },
        body: "{}",
      }),
    );
    expect(wrongCt.status).toBe(415);
  });
});
