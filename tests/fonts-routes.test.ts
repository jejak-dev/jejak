import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../src/server";
import { FONT_FILES } from "../src/server/fonts";
import { removeTemp } from "./helpers/temp";

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "jejak-fonts-routes-"));
});

afterEach(async () => {
  await removeTemp(dir);
});

function makeApp() {
  return createApp({
    providersPath: join(dir, "providers.json"),
    env: { MOCK: "true", JEJAK_HOME: join(dir, "home") },
    client: { dev: false },
  });
}

function get(app: ReturnType<typeof createApp>, path: string): Promise<Response> {
  return app.handle(
    new Request(`http://127.0.0.1:3000${path}`, { headers: { host: "127.0.0.1:3000" } }),
  );
}

describe("rute font bundel", () => {
  test("tiap berkas di peta disajikan 200 font/woff2 dengan header aman", async () => {
    const app = makeApp();
    for (const name of Object.keys(FONT_FILES)) {
      const res = await get(app, `/fonts/${name}`);
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toBe("font/woff2");
      expect(res.headers.get("x-content-type-options")).toBe("nosniff");
      expect(res.headers.get("cache-control")).toBe("public, max-age=604800");
      const bytes = new Uint8Array(await res.arrayBuffer());
      expect(new TextDecoder().decode(bytes.slice(0, 4))).toBe("wOF2");
    }
  });

  test("nama lain dan traversal 404", async () => {
    const app = makeApp();
    for (const path of [
      "/fonts/tidak-ada.woff2",
      "/fonts/..%2F..%2Fpackage.json",
      "/fonts/%2e%2e%2fapp.js",
      "/fonts/inter-latin-wght-normal.woff2.bak",
    ]) {
      const res = await get(app, path);
      expect(res.status).toBe(404);
    }
  });

  test("semua url /fonts di styles.css ada di peta dan sebaliknya", () => {
    const css = readFileSync(join(import.meta.dir, "..", "src", "client", "styles.css"), "utf8");
    const urls = [...css.matchAll(/url\("\/fonts\/([^"]+)"\)/g)].map((match) => match[1]!);
    expect(new Set(urls)).toEqual(new Set(Object.keys(FONT_FILES)));
  });
});
