import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  explainCliTooOld,
  extractMinimumCli,
  isOlderCli,
  readSdkMinimumCli,
} from "../src/server/sdk/cli-requirement";
import { removeTemp } from "./helpers/temp";

const TOO_OLD_MESSAGE =
  "This Claude Code (version 2.1.294) is too old to read MCP servers over stdin, " +
  "so the MCP server delivery strategy currently selected is not supported. " +
  "Update the Claude Code you start through pathToClaudeCodeExecutable or " +
  "spawnClaudeCodeProcess to 2.1.326 or newer, stop setting those options ..., " +
  "or set mcpServersDelivery: 'argv', ...";

let dir: string | undefined;

afterEach(async () => {
  if (dir !== undefined) {
    await removeTemp(dir);
    dir = undefined;
  }
});

describe("isOlderCli", () => {
  test("membandingkan numerik per bagian", () => {
    expect(isOlderCli("2.1.294", "2.1.326")).toBe(true);
    expect(isOlderCli("2.1.326", "2.1.326")).toBe(false);
    expect(isOlderCli("2.2.0", "2.1.326")).toBe(false);
    expect(isOlderCli("2.1.9", "2.1.10")).toBe(true);
    expect(isOlderCli("3.0.0", "2.9.9")).toBe(false);
  });

  test("mengambil pola semver pertama dari keluaran --version", () => {
    expect(isOlderCli("2.1.294 (Claude Code)", "2.1.326")).toBe(true);
  });

  test("teks tak terbaca dianggap tidak lebih lama", () => {
    expect(isOlderCli("tanpa versi", "2.1.326")).toBe(false);
    expect(isOlderCli("2.1.294", "tak terbaca")).toBe(false);
  });
});

describe("extractMinimumCli", () => {
  test("mengambil angkanya tanpa hardcode", () => {
    expect(extractMinimumCli("needs Claude Code 2.1.326 or newer")).toBe("2.1.326");
  });

  test("memilih yang tertinggi bila ada beberapa", () => {
    const source =
      "needs Claude Code 2.1.300 or newer ... needs Claude Code 2.1.326 or newer";
    expect(extractMinimumCli(source)).toBe("2.1.326");
  });

  test("null bila tak ada pola", () => {
    expect(extractMinimumCli("tidak ada syarat di sini")).toBeNull();
  });
});

describe("explainCliTooOld", () => {
  test("null untuk galat lain", () => {
    expect(explainCliTooOld("koneksi gagal")).toBeNull();
  });

  test("menjelaskan dalam Bahasa Indonesia dengan versi dari pesan", () => {
    const text = explainCliTooOld(TOO_OLD_MESSAGE);
    expect(text).not.toBeNull();
    expect(text).toContain("Claude Code 2.1.294 terlalu lama untuk SDK terpasang");
    expect(text).toContain("butuh 2.1.326 atau lebih baru");
    expect(text).toContain("`claude update`");
    expect(text).toContain("pasang CLI bawaan SDK");
    expect(text).toContain("kembalikan SDK ke versi sebelumnya");
    expect(text).not.toContain("mcpServersDelivery");
    expect(text).not.toContain("argv");
  });

  test("memakai lokasi yang benar-benar dipakai sesi", () => {
    const text = explainCliTooOld(TOO_OLD_MESSAGE, {
      path: "/opt/claude",
      version: "2.1.290",
    });
    expect(text).toContain("Claude Code 2.1.290 di /opt/claude");
  });

  test("tanpa versi yang diketahui tetap menyebut syarat minimum", () => {
    const text = explainCliTooOld("This Claude Code is too old to read MCP servers over stdin, ... to 2.1.326 or newer");
    expect(text).toContain("Claude Code terlalu lama untuk SDK terpasang");
    expect(text).toContain("butuh 2.1.326 atau lebih baru");
  });
});

describe("readSdkMinimumCli", () => {
  test("membaca sdk.mjs versi aktif", async () => {
    dir = await mkdtemp(join(tmpdir(), "jejak-sdk-min-"));
    const root = join(dir, "sdk");
    const versionDir = join(root, "0.3.335", "package");
    await mkdir(versionDir, { recursive: true });
    await writeFile(
      join(versionDir, "sdk.mjs"),
      "const x = 'needs Claude Code 2.1.326 or newer';\n",
      "utf8",
    );
    await writeFile(
      join(root, "active.json"),
      JSON.stringify({
        version: "0.3.335",
        installedAt: "2026-12-03T00:00:00.000Z",
        integrity: "sha512-abc",
      }),
      "utf8",
    );
    expect(await readSdkMinimumCli(root)).toBe("2.1.326");
  });

  test("null bila SDK belum terpasang", async () => {
    dir = await mkdtemp(join(tmpdir(), "jejak-sdk-min-"));
    expect(await readSdkMinimumCli(join(dir, "sdk"))).toBeNull();
  });

  test("tak pernah melempar untuk sdk.mjs rusak atau tanpa syarat", async () => {
    dir = await mkdtemp(join(tmpdir(), "jejak-sdk-min-"));
    const root = join(dir, "sdk");
    const versionDir = join(root, "0.3.335", "package");
    await mkdir(versionDir, { recursive: true });
    await writeFile(join(versionDir, "sdk.mjs"), "tanpa syarat versi", "utf8");
    await writeFile(
      join(root, "active.json"),
      JSON.stringify({
        version: "0.3.335",
        installedAt: "2026-12-03T00:00:00.000Z",
        integrity: "sha512-abc",
      }),
      "utf8",
    );
    expect(await readSdkMinimumCli(root)).toBeNull();
  });
});

test("penjelasan tak mengulang nama dari keluaran --version", () => {
  const text = explainCliTooOld(
    "This Claude Code is too old to read MCP servers over stdin. Update it to 2.1.326 or newer.",
    { path: "/x/claude", version: "2.1.294 (Claude Code)" },
  );
  expect(text).toStartWith("Claude Code 2.1.294 di /x/claude terlalu lama");
});
