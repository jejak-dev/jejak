import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../src/server";
import type { AgentRunner, RunInput } from "../src/server/agent";
import {
  FileNaratorSettingsStore,
  naratorSettingsPath,
  parseNaratorSettings,
} from "../src/server/narator/settings-store";
import { removeTemp } from "./helpers/temp";

const KEY = "sk-rahasia-narator-set";

let dir: string;
let homeDir: string;
let providersFile: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "jejak-narator-set-"));
  homeDir = join(dir, "home");
  providersFile = join(dir, "providers.json");
  await writeFile(
    providersFile,
    JSON.stringify({
      profiles: [
        {
          id: "utama",
          name: "Utama",
          baseUrl: "https://utama.test",
          apiKey: KEY,
          models: [{ id: "sonnet-utama" }, { id: "haiku-cepat" }],
          defaultModel: "sonnet-utama",
        },
        {
          id: "hemat",
          name: "Hemat",
          baseUrl: "https://hemat.test",
          apiKey: KEY,
          models: [{ id: "mini-1" }],
          defaultModel: "mini-1",
        },
      ],
      activeProfileId: "utama",
    }),
    "utf8",
  );
});

afterEach(async () => {
  await removeTemp(dir);
});

type App = ReturnType<typeof createApp>;

function req(
  app: App,
  method: string,
  path: string,
  body?: unknown,
): Promise<Response> {
  const headers: Record<string, string> = { host: "127.0.0.1:3000" };
  const serialized = body === undefined ? undefined : JSON.stringify(body);
  if (serialized !== undefined) headers["content-type"] = "application/json";
  return app.handle(
    new Request(`http://127.0.0.1:3000${path}`, { method, headers, body: serialized }),
  );
}

describe("FileNaratorSettingsStore", () => {
  test("menyimpan secara atomik ke narator.json dan toleran terhadap berkas rusak", async () => {
    const file = naratorSettingsPath({ JEJAK_HOME: homeDir });
    const store1 = new FileNaratorSettingsStore(file);
    expect(store1.get()).toEqual({});

    const saved = store1.set({ profileId: "hemat", model: "mini-1" });
    expect(saved).toEqual({ profileId: "hemat", model: "mini-1" });

    const onDisk = JSON.parse(await readFile(file, "utf8")) as Record<string, unknown>;
    expect(onDisk).toEqual({ profileId: "hemat", model: "mini-1" });

    const store2 = new FileNaratorSettingsStore(file);
    expect(store2.get()).toEqual({ profileId: "hemat", model: "mini-1" });

    // Berkas rusak kembali ke bawaan kosong tanpa melempar.
    await writeFile(file, "{rusak", "utf8");
    const store3 = new FileNaratorSettingsStore(file);
    expect(store3.get()).toEqual({});
  });

  test("validasi menolak field asing, tipe salah, dan karakter kontrol", () => {
    expect(parseNaratorSettings({})).toEqual({});
    expect(parseNaratorSettings({ profileId: "  ", model: null })).toEqual({});
    expect(() => parseNaratorSettings("bukan-objek")).toThrow();
    expect(() => parseNaratorSettings({ asing: "x" })).toThrow();
    expect(() => parseNaratorSettings({ model: 42 })).toThrow();
    expect(() => parseNaratorSettings({ model: "haiku\nmalicious" })).toThrow();
    expect(() => parseNaratorSettings({ model: "a".repeat(121) })).toThrow();
  });
});

describe("GET/PUT /api/narator/settings & integrasi pemilihan model narator", () => {
  test("mengatur model narator membuat /api/narator/stream memakai model tersebut, lalu kembali ke bawaan saat dikosongkan", async () => {
    const seen: RunInput[] = [];
    const runner: AgentRunner = {
      async *run(input) {
        seen.push(input);
        yield { type: "text", text: "Oke." };
        yield { type: "result", ok: true };
      },
    };
    const app = createApp({
      providersPath: providersFile,
      env: { MOCK: "true", JEJAK_HOME: homeDir },
      runner,
    });

    // Bawaan: kosong -> memakai profil aktif "utama" & defaultModel "sonnet-utama".
    const get0 = await req(app, "GET", "/api/narator/settings");
    expect(get0.status).toBe(200);
    expect(await get0.json()).toEqual({});

    await (await req(app, "POST", "/api/narator/stream", { pertanyaan: "Cek 1" })).text();
    expect(seen[0]?.provider.profileId).toBe("utama");
    expect(seen[0]?.provider.model).toBe("sonnet-utama");

    // Ubah ke profil "hemat" dan model "mini-1".
    const put1 = await req(app, "PUT", "/api/narator/settings", {
      profileId: "hemat",
      model: "mini-1",
    });
    expect(put1.status).toBe(200);
    expect(await put1.json()).toEqual({ profileId: "hemat", model: "mini-1" });

    await (await req(app, "POST", "/api/narator/stream", { pertanyaan: "Cek 2" })).text();
    expect(seen[1]?.provider.profileId).toBe("hemat");
    expect(seen[1]?.provider.model).toBe("mini-1");

    // Kosongkan -> kembali memakai bawaan sesi baru.
    const put2 = await req(app, "PUT", "/api/narator/settings", {
      profileId: null,
      model: null,
    });
    expect(put2.status).toBe(200);
    expect(await put2.json()).toEqual({});

    await (await req(app, "POST", "/api/narator/stream", { pertanyaan: "Cek 3" })).text();
    expect(seen[2]?.provider.profileId).toBe("utama");
    expect(seen[2]?.provider.model).toBe("sonnet-utama");
  });

  test("menolak profil atau model yang tidak ada di registry dengan 400", async () => {
    const app = createApp({
      providersPath: providersFile,
      env: { MOCK: "true", JEJAK_HOME: homeDir },
    });

    const badProfile = await req(app, "PUT", "/api/narator/settings", {
      profileId: "tidak-ada",
    });
    expect(badProfile.status).toBe(400);

    const badModel = await req(app, "PUT", "/api/narator/settings", {
      profileId: "utama",
      model: "model-gaib",
    });
    expect(badModel.status).toBe(400);
  });

  test("bila profil tersimpan dihapus di kemudian hari, narator jatuh kembali ke bawaan", async () => {
    const seen: RunInput[] = [];
    const runner: AgentRunner = {
      async *run(input) {
        seen.push(input);
        yield { type: "text", text: "Aman." };
        yield { type: "result", ok: true };
      },
    };
    const store = new FileNaratorSettingsStore(":memory:");
    store.set({ profileId: "profil-lama-hilang", model: "model-lama" });

    const app = createApp({
      providersPath: providersFile,
      env: { MOCK: "true", JEJAK_HOME: homeDir },
      runner,
      naratorSettings: store,
    });

    const res = await req(app, "POST", "/api/narator/stream", { pertanyaan: "Halo" });
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).toContain('"type":"done"');
    expect(seen[0]?.provider.profileId).toBe("utama");
    expect(seen[0]?.provider.model).toBe("sonnet-utama");
  });

  test("rute pengaturan narator ikut terlindungi autentikasi global", async () => {
    const app = createApp({
      providersPath: providersFile,
      env: { MOCK: "true", JEJAK_HOME: homeDir },
      auth: { password: "sandi-super-rahasia", port: 3000 },
    });
    expect((await req(app, "GET", "/api/narator/settings")).status).toBe(401);
    expect((await req(app, "PUT", "/api/narator/settings", {})).status).toBe(401);
  });
});
