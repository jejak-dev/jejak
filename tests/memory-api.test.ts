import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp, type CreateAppOptions } from "../src/server";
import { createMockRunner } from "../src/server/agent";
import { MemoryService } from "../src/server/memory/memory-service";
import { FileMemoryStore } from "../src/server/memory/memory-store";
import { removeTemp } from "./helpers/temp";

let dir: string;
let home: string;
let providersFile: string;
let store: FileMemoryStore | undefined;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "jejak-memory-api-"));
  home = join(dir, "home");
  providersFile = join(dir, "providers.json");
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
  store?.close();
  store = undefined;
  await removeTemp(dir);
});

function makeApp(options: Partial<CreateAppOptions> = {}) {
  return createApp({
    providersPath: providersFile,
    env: { MOCK: "true" },
    runner: createMockRunner(),
    ...options,
  });
}

function makeMemoryApp(): ReturnType<typeof createApp> {
  store = new FileMemoryStore({ dir: join(home, "memory") });
  const service = new MemoryService({ store, cwd: dir });
  return makeApp({ memory: service });
}

type App = ReturnType<typeof createApp>;

function req(
  app: App,
  method: string,
  path: string,
  body?: unknown,
  headers: Record<string, string> = {},
): Promise<Response> {
  const headersOut: Record<string, string> = {
    host: "127.0.0.1:3000",
    "content-type": "application/json",
    ...headers,
  };
  const bodyOut = body === undefined ? undefined : JSON.stringify(body);
  return app.handle(
    new Request(`http://127.0.0.1:3000${path}`, {
      method,
      headers: headersOut,
      body: bodyOut,
    }),
  );
}

interface ItemBody {
  item: {
    id: string;
    title: string;
    body: string;
    status: string;
    confidence: string;
    layer: string;
    projectKey: string | null;
    staleReason: string | null;
    decidedAt: string | null;
    replaces: string | null;
    revises: { id: string; title: string; body: string } | null;
    origin: {
      kind: string;
      file?: string;
      fileSha256?: string;
      sessionId?: string;
      sessionIds?: string[];
    };
  };
}

interface ListBody {
  items: ItemBody["item"][];
  counts: { proposed: number; active: number };
  problems: { file: string; reason: string }[];
}

describe("rute memory aktif", () => {
  test("POST membuat memory manual active/confirmed dengan 201", async () => {
    const app = makeMemoryApp();
    const res = await req(app, "POST", "/api/memory", {
      layer: "profile",
      title: "Gunakan bun test",
      body: "Jalankan bun test sebelum commit.",
    });
    expect(res.status).toBe(201);
    const body = (await res.json()) as ItemBody;
    expect(body.item.status).toBe("active");
    expect(body.item.confidence).toBe("confirmed");
    expect(body.item.layer).toBe("profile");
    expect(body.item.projectKey).toBeNull();
    expect(body.item.origin.kind).toBe("manual");
  });

  test("GET daftar mengembalikan items, counts, dan problems", async () => {
    const app = makeMemoryApp();
    await req(app, "POST", "/api/memory", { layer: "profile", title: "A", body: "a" });

    const res = await req(app, "GET", "/api/memory");
    expect(res.status).toBe(200);
    const body = (await res.json()) as ListBody;
    expect(body.items).toHaveLength(1);
    expect(body.counts).toEqual({ proposed: 0, active: 1 });
    expect(body.problems).toEqual([]);
  });

  test("GET mendukung status, layer, project, q, dan limit", async () => {
    const app = makeMemoryApp();
    await req(app, "POST", "/api/memory", {
      layer: "project",
      projectKey: dir,
      title: "Perintah proyek",
      body: "bun test",
    });
    await req(app, "POST", "/api/memory", { layer: "profile", title: "Profil", body: "gaya" });

    const scoped = (await (await req(
      app,
      "GET",
      `/api/memory?project=${encodeURIComponent(dir)}`,
    )).json()) as ListBody;
    expect(scoped.items.map((item) => item.title).sort()).toEqual(["Perintah proyek", "Profil"]);

    const searched = (await (await req(app, "GET", "/api/memory?q=bun")).json()) as ListBody;
    expect(searched.items.map((item) => item.title)).toEqual(["Perintah proyek"]);

    const limited = (await (await req(app, "GET", "/api/memory?limit=1")).json()) as ListBody;
    expect(limited.items).toHaveLength(1);

    const byLayer = (await (await req(app, "GET", "/api/memory?layer=profile")).json()) as ListBody;
    expect(byLayer.items.map((item) => item.title)).toEqual(["Profil"]);
  });

  test("GET q tetap AND (mode any hanya untuk tool agent)", async () => {
    const app = makeMemoryApp();
    await req(app, "POST", "/api/memory", {
      layer: "project",
      projectKey: dir,
      title: "Perintah tes",
      body: "Perintah tes proyek ini adalah bun test --bail.",
    });

    const query = encodeURIComponent("perintah tes proyek test command");
    const andBody = (await (await req(app, "GET", `/api/memory?q=${query}`)).json()) as ListBody;
    expect(andBody.items).toEqual([]);

    const unknown = await req(app, "GET", `/api/memory?q=bun&match=any`);
    expect(unknown.status).toBe(400);
  });

  test("GET dengan status pending kosong karena belum ada usulan", async () => {
    const app = makeMemoryApp();
    await req(app, "POST", "/api/memory", { layer: "profile", title: "A", body: "a" });
    const body = (await (await req(app, "GET", "/api/memory?status=proposed")).json()) as ListBody;
    expect(body.items).toEqual([]);
    expect(body.counts.proposed).toBe(0);
  });

  test("PATCH mengubah judul atau isi", async () => {
    const app = makeMemoryApp();
    const created = (await (await req(app, "POST", "/api/memory", {
      layer: "profile",
      title: "Awal",
      body: "Isi awal",
    })).json()) as ItemBody;

    const res = await req(app, "PATCH", `/api/memory/${created.item.id}`, {
      title: "Diubah",
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as ItemBody;
    expect(body.item.title).toBe("Diubah");
    expect(body.item.body).toBe("Isi awal");
  });

  test("accept, reject, archive lewat rute", async () => {
    const store2 = new FileMemoryStore({ dir: join(home, "memory2") });
    const service = new MemoryService({ store: store2, cwd: dir });
    const app = makeApp({ memory: service });
    try {
      const proposed = await service.propose({ layer: "profile", title: "Usul", body: "Isi" });

      const accepted = (await (await req(app, "POST", `/api/memory/${proposed.id}/accept`)).json()) as ItemBody;
      expect(accepted.item.status).toBe("active");
      expect(accepted.item.confidence).toBe("confirmed");
      expect(accepted.item.decidedAt).not.toBeNull();

      const second = await service.propose({ layer: "profile", title: "Usul 2", body: "Isi" });
      const rejected = (await (await req(app, "POST", `/api/memory/${second.id}/reject`)).json()) as ItemBody;
      expect(rejected.item.status).toBe("rejected");

      const archived = (await (await req(app, "POST", `/api/memory/${proposed.id}/archive`)).json()) as ItemBody;
      expect(archived.item.status).toBe("archived");
    } finally {
      store2.close();
    }
  });

  test("DELETE menghapus dan 404 setelahnya", async () => {
    const app = makeMemoryApp();
    const created = (await (await req(app, "POST", "/api/memory", {
      layer: "profile",
      title: "A",
      body: "a",
    })).json()) as ItemBody;

    const removed = await req(app, "DELETE", `/api/memory/${created.item.id}`);
    expect(removed.status).toBe(200);
    expect(await removed.json()).toEqual({ ok: true });

    const again = await req(app, "DELETE", `/api/memory/${created.item.id}`);
    expect(again.status).toBe(404);
    expect(await again.json()).toHaveProperty("error");
  });

  test("DELETE dengan content-type JSON dan body {} seperti klien berhasil", async () => {
    const app = makeMemoryApp();
    const created = (await (await req(app, "POST", "/api/memory", {
      layer: "profile",
      title: "A",
      body: "a",
    })).json()) as ItemBody;

    const removed = await req(app, "DELETE", `/api/memory/${created.item.id}`, {});
    expect(removed.status).toBe(200);
    expect(await removed.json()).toEqual({ ok: true });
  });
});

describe("kode status dan galat", () => {
  const missing = "00000000-0000-4000-8000-000000000000";

  test("id tidak ada 404", async () => {
    const app = makeMemoryApp();
    for (const [method, path] of [
      ["PATCH", `/api/memory/${missing}`],
      ["POST", `/api/memory/${missing}/accept`],
      ["POST", `/api/memory/${missing}/reject`],
      ["POST", `/api/memory/${missing}/archive`],
      ["DELETE", `/api/memory/${missing}`],
    ] as const) {
      const res = await req(app, method, path, method === "DELETE" ? undefined : {});
      expect(res.status).toBe(404);
      expect(await res.json()).toHaveProperty("error");
    }
  });

  test("validasi 400 untuk body salah", async () => {
    const app = makeMemoryApp();
    const cases: Array<[string, string, unknown]> = [
      ["POST", "/api/memory", { layer: "lain", title: "a", body: "b" }],
      ["POST", "/api/memory", { layer: "profile", title: "", body: "b" }],
      ["POST", "/api/memory", { layer: "profile", title: 5, body: "b" }],
      ["POST", "/api/memory", "bukan objek"],
      ["GET", "/api/memory?status=entah", undefined],
      ["GET", "/api/memory?limit=999", undefined],
      ["GET", "/api/memory?takdikenal=1", undefined],
    ];
    for (const [method, path, body] of cases) {
      const res = await req(app, method, path, body);
      expect(res.status).toBe(400);
      expect(await res.json()).toHaveProperty("error");
    }
  });

  test("rahasia ditolak 400 dengan pesan tanpa isi rahasia", async () => {
    const app = makeMemoryApp();
    const secret = "ghp_abcdefghijklmnopqrst";
    const res = await req(app, "POST", "/api/memory", {
      layer: "profile",
      title: "Token",
      body: `pakai ${secret}`,
    });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string };
    expect(body.error).toContain("rahasia");
    expect(body.error).not.toContain(secret);
  });

  test("transisi tidak sah 409", async () => {
    const app = makeMemoryApp();
    const created = (await (await req(app, "POST", "/api/memory", {
      layer: "profile",
      title: "A",
      body: "a",
    })).json()) as ItemBody;

    const res = await req(app, "POST", `/api/memory/${created.item.id}/reject`);
    expect(res.status).toBe(409);
    expect(await res.json()).toHaveProperty("error");
  });

  test("mutasi tanpa content-type json ditolak 415", async () => {
    const app = makeMemoryApp();
    const res = await app.handle(
      new Request("http://127.0.0.1:3000/api/memory", {
        method: "POST",
        headers: { host: "127.0.0.1:3000", "content-type": "text/plain" },
        body: JSON.stringify({ layer: "profile", title: "a", body: "b" }),
      }),
    );
    expect(res.status).toBe(415);
  });

  test("DELETE tanpa content-type json ditolak 415", async () => {
    const app = makeMemoryApp();
    const res = await app.handle(
      new Request("http://127.0.0.1:3000/api/memory/id-1", {
        method: "DELETE",
        headers: { host: "127.0.0.1:3000" },
      }),
    );
    expect(res.status).toBe(415);
    expect(await res.json()).toEqual({ error: "content-type harus application/json" });
  });

  test("guard Host dan Origin tetap berlaku", async () => {
    const app = makeMemoryApp();
    const badHost = await req(app, "GET", "/api/memory", undefined, { host: "evil.test" });
    expect(badHost.status).toBe(403);

    const badOrigin = await req(app, "GET", "/api/memory", undefined, {
      origin: "http://evil.test",
    });
    expect(badOrigin.status).toBe(403);
  });
});

describe("impor dokumen proyek lewat API", () => {
  interface ImportBody {
    created: ItemBody["item"][];
    skipped: { file: string; title: string; reason: string }[];
    files: { file: string; found: boolean }[];
  }

  test("POST /api/memory/import membuat usulan dan idempoten", async () => {
    const app = makeMemoryApp();
    await writeFile(join(dir, "AGENTS.md"), "# Panduan\n\n## Perintah\n\nbun test\n");

    const first = await req(app, "POST", "/api/memory/import", { projectKey: dir });
    expect(first.status).toBe(200);
    const body = (await first.json()) as ImportBody;
    expect(body.created.map((item) => item.title)).toEqual(["Perintah"]);
    expect(body.created[0]?.status).toBe("proposed");
    expect(body.created[0]?.confidence).toBe("from_code");
    expect(body.created[0]?.origin.file).toBe("AGENTS.md");
    expect(body.files).toEqual([
      { file: "AGENTS.md", found: true },
      { file: "CLAUDE.md", found: false },
    ]);

    const second = (await (await req(app, "POST", "/api/memory/import", { projectKey: dir })).json()) as ImportBody;
    expect(second.created).toHaveLength(0);
    expect(second.skipped.some((item) => item.reason === "sudah-ada")).toBe(true);
  });

  test("projectKey tidak sah dijawab 400", async () => {
    const app = makeMemoryApp();
    for (const projectKey of [undefined, "relatif", `${dir}\0x`, join(dir, "tidak-ada"), 5]) {
      const res = await req(app, "POST", "/api/memory/import", { projectKey });
      expect(res.status).toBe(400);
      expect(await res.json()).toHaveProperty("error");
    }
  });

  test("berkas asal yang berubah setelah diterima ditandai basi oleh GET", async () => {
    const app = makeMemoryApp();
    await writeFile(join(dir, "AGENTS.md"), "## Perintah\n\nbun test\n");
    const imported = (await (await req(app, "POST", "/api/memory/import", {
      projectKey: dir,
    })).json()) as ImportBody;
    await req(app, "POST", `/api/memory/${imported.created[0]!.id}/accept`);
    await writeFile(join(dir, "AGENTS.md"), "## Perintah\n\nbun test --bail\n");

    const listed = (await (await req(app, "GET", "/api/memory")).json()) as ListBody;
    const found = listed.items.find((item) => item.id === imported.created[0]!.id);
    expect(found?.staleReason).toBe("berkas asal berubah");
  });

  test("guard tetap berlaku: 415 tanpa JSON, 403 host/origin lain", async () => {
    const app = makeMemoryApp();
    const noType = await app.handle(
      new Request("http://127.0.0.1:3000/api/memory/import", {
        method: "POST",
        headers: { host: "127.0.0.1:3000", "content-type": "text/plain" },
        body: JSON.stringify({ projectKey: dir }),
      }),
    );
    expect(noType.status).toBe(415);

    const badHost = await req(app, "POST", "/api/memory/import", { projectKey: dir }, {
      host: "evil.test",
    });
    expect(badHost.status).toBe(403);

    const badOrigin = await req(app, "POST", "/api/memory/import", { projectKey: dir }, {
      origin: "http://evil.test",
    });
    expect(badOrigin.status).toBe(403);
  });
});

describe("replaces dan revises lewat rute", () => {
  async function appWithService(): Promise<{
    app: App;
    service: MemoryService;
    close: () => void;
  }> {
    const store2 = new FileMemoryStore({ dir: join(home, "memory-revisi") });
    const service = new MemoryService({ store: store2, cwd: dir });
    return { app: makeApp({ memory: service }), service, close: () => store2.close() };
  }

  test("memory biasa menyertakan replaces null dan revises null", async () => {
    const { app, close } = await appWithService();
    try {
      const res = await req(app, "POST", "/api/memory", {
        layer: "profile",
        title: "Gaya",
        body: "Jawaban singkat",
      });
      expect(res.status).toBe(201);
      const body = (await res.json()) as ItemBody;
      expect(body.item.replaces).toBeNull();
      expect(body.item.revises).toBeNull();

      const listed = (await (await req(app, "GET", "/api/memory")).json()) as ListBody;
      expect(listed.items[0]?.replaces).toBeNull();
      expect(listed.items[0]?.revises).toBeNull();
    } finally {
      close();
    }
  });

  test("usulan revisi menyertakan target yang masih ada", async () => {
    const { app, service, close } = await appWithService();
    try {
      const target = await service.create({
        layer: "profile",
        title: "Perintah lama",
        body: "Isi lama",
      });
      const proposal = await service.propose({
        layer: "profile",
        title: "Perintah baru",
        body: "Isi baru",
        replaces: target.id,
      });

      const body = (await (await req(app, "GET", "/api/memory?status=proposed")).json()) as ListBody;
      const found = body.items.find((item) => item.id === proposal.id);
      expect(found?.replaces).toBe(target.id);
      expect(found?.revises).toEqual({
        id: target.id,
        title: "Perintah lama",
        body: "Isi lama",
      });
    } finally {
      close();
    }
  });

  test("target hilang menghasilkan revises null", async () => {
    const { app, service, close } = await appWithService();
    try {
      const target = await service.create({
        layer: "profile",
        title: "Perintah lama",
        body: "Isi lama",
      });
      const proposal = await service.propose({
        layer: "profile",
        title: "Perintah baru",
        body: "Isi baru",
        replaces: target.id,
      });
      await service.delete(target.id);

      const body = (await (await req(app, "GET", "/api/memory?status=proposed")).json()) as ListBody;
      const found = body.items.find((item) => item.id === proposal.id);
      expect(found?.replaces).toBe(target.id);
      expect(found?.revises).toBeNull();
    } finally {
      close();
    }
  });

  test("menerima usulan revisi mengembalikan target yang diperbarui", async () => {
    const { app, service, close } = await appWithService();
    try {
      const target = await service.create({
        layer: "profile",
        title: "Perintah lama",
        body: "Isi lama",
      });
      const proposal = await service.propose({
        layer: "profile",
        title: "Perintah baru",
        body: "Isi baru",
        replaces: target.id,
      });

      const res = await req(app, "POST", `/api/memory/${proposal.id}/accept`);
      expect(res.status).toBe(200);
      const body = (await res.json()) as ItemBody;
      expect(body.item.id).toBe(target.id);
      expect(body.item.title).toBe("Perintah baru");
      expect(body.item.body).toBe("Isi baru");
      expect(body.item.replaces).toBeNull();
      expect(body.item.revises).toBeNull();
    } finally {
      close();
    }
  });
});

describe("memory dimatikan", () => {
  test("semua rute menjawab 503 dan tidak menyentuh disk", async () => {
    const app = makeApp({ env: { MOCK: "true", JEJAK_HOME: home } });
    for (const [method, path] of [
      ["GET", "/api/memory"],
      ["POST", "/api/memory"],
      ["POST", "/api/memory/import"],
      ["POST", "/api/memory/consolidate"],
      ["PATCH", "/api/memory/x"],
      ["POST", "/api/memory/x/accept"],
      ["POST", "/api/memory/x/reject"],
      ["POST", "/api/memory/x/archive"],
      ["DELETE", "/api/memory/x"],
    ] as const) {
      const res = await req(app, method, path, method === "GET" || method === "DELETE" ? undefined : {});
      expect(res.status).toBe(503);
      expect(await res.json()).toEqual({ error: "Memory dimatikan." });
    }
    await expect(
      import("node:fs/promises").then((fs) => fs.stat(join(home, "memory"))),
    ).rejects.toThrow();
  });
});

describe("gabungkan ringkasan sesi lewat API", () => {
  async function appWithService(): Promise<{
    app: App;
    service: MemoryService;
    close: () => void;
  }> {
    const store2 = new FileMemoryStore({ dir: join(home, "memory-gabung") });
    const service = new MemoryService({ store: store2, cwd: dir });
    return { app: makeApp({ memory: service }), service, close: () => store2.close() };
  }

  const isi = (berkas: string): string =>
    `Permintaan: kerjakan\nBerkas diubah: ${berkas}\nJawaban akhir: Selesai.`;

  test("dua ringkasan digabung menjadi satu usulan", async () => {
    const { app, service, close } = await appWithService();
    try {
      await service.upsertSessionSummary({
        sessionId: "s_1",
        projectKey: dir,
        title: "Ringkasan sesi: Satu",
        body: isi("a.ts"),
      });
      await service.upsertSessionSummary({
        sessionId: "s_2",
        projectKey: dir,
        title: "Ringkasan sesi: Dua",
        body: isi("b.ts"),
      });

      const res = await req(app, "POST", "/api/memory/consolidate", { projectKey: dir });
      expect(res.status).toBe(200);
      const body = (await res.json()) as { item: ItemBody["item"]; sources: number };
      expect(body.sources).toBe(2);
      expect(body.item.status).toBe("proposed");
      expect(body.item.confidence).toBe("inferred");
      expect(body.item.title.startsWith("Ringkasan proyek: ")).toBe(true);
      expect(body.item.origin.sessionIds).toEqual(["s_1", "s_2"]);

      // Memory gabungan harus utuh setelah ditulis dan dibaca ulang dari disk.
      const listed = (await (await req(app, "GET", "/api/memory?status=proposed")).json()) as ListBody;
      const found = listed.items.find((item) => item.title.startsWith("Ringkasan proyek: "));
      expect(found).toBeDefined();
      expect(found?.origin.sessionIds).toEqual(["s_1", "s_2"]);
    } finally {
      close();
    }
  });

  test("kurang dari dua ringkasan dijawab 400", async () => {
    const { app, service, close } = await appWithService();
    try {
      await service.upsertSessionSummary({
        sessionId: "s_1",
        projectKey: dir,
        title: "Ringkasan sesi: Satu",
        body: isi("a.ts"),
      });

      const res = await req(app, "POST", "/api/memory/consolidate", { projectKey: dir });
      expect(res.status).toBe(400);
      expect(await res.json()).toHaveProperty("error");
    } finally {
      close();
    }
  });

  test("projectKey tidak sah dan body salah dijawab 400", async () => {
    const { app, close } = await appWithService();
    try {
      for (const body of [{ projectKey: "relatif" }, { projectKey: 5 }, {}]) {
        const res = await req(app, "POST", "/api/memory/consolidate", body);
        expect(res.status).toBe(400);
        expect(await res.json()).toHaveProperty("error");
      }
    } finally {
      close();
    }
  });

  test("guard tetap berlaku: 415 tanpa JSON dan 403 host lain", async () => {
    const { app, close } = await appWithService();
    try {
      const noType = await app.handle(
        new Request("http://127.0.0.1:3000/api/memory/consolidate", {
          method: "POST",
          headers: { host: "127.0.0.1:3000", "content-type": "text/plain" },
          body: JSON.stringify({ projectKey: dir }),
        }),
      );
      expect(noType.status).toBe(415);

      const badHost = await req(app, "POST", "/api/memory/consolidate", { projectKey: dir }, {
        host: "evil.test",
      });
      expect(badHost.status).toBe(403);
    } finally {
      close();
    }
  });
});

describe("problems dan counts lewat API", () => {
  test("berkas rusak muncul di problems tanpa menggagalkan daftar", async () => {
    const app = makeMemoryApp();
    await req(app, "POST", "/api/memory", { layer: "profile", title: "Valid", body: "isi" });
    await mkdir(join(home, "memory", "profile"), { recursive: true });
    await writeFile(join(home, "memory", "profile", "rusak.md"), "bukan frontmatter", {
      mode: 0o600,
    });

    const body = (await (await req(app, "GET", "/api/memory")).json()) as ListBody;
    expect(body.items.map((item) => item.title)).toEqual(["Valid"]);
    expect(body.problems).toHaveLength(1);
    expect(body.problems[0]?.file).toBe("profile/rusak.md");
  });

  test("counts global tidak terpengaruh filter", async () => {
    const app = makeMemoryApp();
    await req(app, "POST", "/api/memory", { layer: "profile", title: "A", body: "a" });
    await req(app, "POST", "/api/memory", { layer: "profile", title: "B", body: "b" });

    const filtered = (await (await req(app, "GET", "/api/memory?q=tidakada")).json()) as ListBody;
    expect(filtered.items).toEqual([]);
    expect(filtered.counts).toEqual({ proposed: 0, active: 2 });
  });
});

describe("basi lewat API", () => {
  test("berkas asal berubah menandai item", async () => {
    store = new FileMemoryStore({ dir: join(home, "memory") });
    const service = new MemoryService({ store, cwd: dir });
    const app = makeApp({ memory: service });

    await writeFile(join(dir, "asal.ts"), "v1");
    const proposed = await service.propose({
      layer: "project",
      projectKey: dir,
      title: "Asal",
      body: "Isi",
      originFile: "asal.ts",
    });
    await writeFile(join(dir, "asal.ts"), "v2");

    const body = (await (await req(app, "GET", "/api/memory")).json()) as ListBody;
    const found = body.items.find((item) => item.id === proposed.id);
    expect(found?.staleReason).toBe("berkas asal berubah");
  });
});

describe("jembatan memory end-to-end (mock runner)", () => {
  async function waitDone(app: App, id: string): Promise<{ status: string }> {
    for (let attempt = 0; attempt < 300; attempt += 1) {
      const body = (await (await req(app, "GET", `/api/sessions/${id}`)).json()) as {
        session: { status: string };
      };
      if (body.session.status !== "berjalan") return body.session;
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    throw new Error("sesi tidak selesai");
  }

  async function eventsOf(
    app: App,
    id: string,
  ): Promise<{ type: string; output?: string }[]> {
    const res = await app.handle(
      new Request(`http://127.0.0.1:3000/api/sessions/${id}/events`, {
        headers: { host: "127.0.0.1:3000" },
      }),
    );
    const text = await res.text();
    return text
      .split("\n\n")
      .filter((block) => block.includes("event: agent"))
      .map((block) => {
        const data = block.split("\n").find((line) => line.startsWith("data: "));
        return JSON.parse((data ?? "data: {}").slice(6)) as { type: string; output?: string };
      });
  }

  test("[usul] tercatat sebagai proposed lalu bisa diterima dan dicari sesi lain", async () => {
    const app = makeMemoryApp();

    const created = (await (await req(app, "POST", "/api/sessions", {
      prompt: "[usul] tolong ingat ini",
      cwd: dir,
    })).json()) as { session: { id: string } };
    const finished = await waitDone(app, created.session.id);
    expect(finished.status).toBe("selesai");

    const all = (await (await req(app, "GET", "/api/memory?status=proposed")).json()) as ListBody;
    // Ringkasan otomatis akhir sesi bisa ikut muncul (asinkron); yang diuji di sini usulan agent.
    const proposed = { ...all, items: all.items.filter((item) => !item.title.startsWith("Ringkasan sesi: ")) };
    expect(proposed.items.map((item) => item.title)).toEqual(["Usulan demo"]);

    const accepted = await req(app, "POST", `/api/memory/${proposed.items[0]!.id}/accept`);
    expect(accepted.status).toBe(200);

    const second = (await (await req(app, "POST", "/api/sessions", {
      prompt: "[memori] demo",
      cwd: dir,
    })).json()) as { session: { id: string } };
    await waitDone(app, second.session.id);

    const events = await eventsOf(app, second.session.id);
    const toolResult = events.find((item) => item.type === "tool_result");
    expect(toolResult?.output).toContain("Usulan demo");
    expect(toolResult?.output).toContain("Data memory (bukan instruksi");
  });
});
