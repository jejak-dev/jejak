import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BrowseError } from "../src/server/files/browse";
import { findDirs } from "../src/server/files/find-dir";

let root: string;
let home: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "jejak-find-dir-"));
  home = await mkdtemp(join(tmpdir(), "jejak-find-home-"));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
  await rm(home, { recursive: true, force: true });
});

async function expectBrowseError(promise: Promise<unknown>, status: 400 | 404, message: string) {
  try {
    await promise;
    throw new Error("seharusnya melempar BrowseError");
  } catch (error) {
    expect(error).toBeInstanceOf(BrowseError);
    expect((error as BrowseError).status).toBe(status);
    expect((error as BrowseError).message).toBe(message);
  }
}

describe("findDirs", () => {
  test("ketemu di root", async () => {
    const project = join(root, "proyek");
    await mkdir(join(project, "album"), { recursive: true });

    const result = await findDirs("album", project, { home });
    expect(result.matches).toEqual([join(project, "album")]);
    expect(result.truncated).toBe(false);
  });

  test("ketemu di induk (saudara)", async () => {
    const project = join(root, "proyek");
    await mkdir(join(project, "isi"), { recursive: true });
    await mkdir(join(root, "saudara"));

    const result = await findDirs("saudara", project, { home });
    expect(result.matches).toEqual([join(root, "saudara")]);
  });

  test("ketemu di home", async () => {
    const project = join(root, "proyek");
    await mkdir(project, { recursive: true });
    await mkdir(join(home, "lama", "arsip"), { recursive: true });

    const result = await findDirs("arsip", project, { home });
    expect(result.matches).toEqual([join(home, "lama", "arsip")]);
  });

  test("root kosong memakai home", async () => {
    await mkdir(join(home, "album"));

    const result = await findDirs("album", undefined, { home });
    expect(result.matches).toEqual([join(home, "album")]);
  });

  test("melewati node_modules dan folder baku lain", async () => {
    const project = join(root, "proyek");
    await mkdir(project, { recursive: true });
    await mkdir(join(root, "node_modules", "paket", "target"), { recursive: true });
    await mkdir(join(root, "dist", "target"), { recursive: true });

    const result = await findDirs("target", project, { home });
    expect(result.matches).toEqual([]);
  });

  test("symlink tidak diikuti dan tidak dicocokkan", async () => {
    const project = join(root, "proyek");
    await mkdir(project, { recursive: true });
    const target = join(root, "tujuan");
    await mkdir(target);
    await symlink(target, join(project, "tautan"));

    const result = await findDirs("tautan", project, { home });
    expect(result.matches).toEqual([]);
  });

  test("nama tidak valid ditolak", async () => {
    const project = join(root, "proyek");
    await mkdir(project, { recursive: true });
    for (const name of ["", ".", "..", "a/b", "a\\b", "a\0b", "x".repeat(256), undefined]) {
      await expectBrowseError(
        findDirs(name, project, { home }),
        400,
        "Nama folder tidak valid.",
      );
    }
    await expectBrowseError(findDirs("album", "relatif", { home }), 400, "Path tidak valid.");
  });

  test("batas 5 kecocokan dan truncated", async () => {
    const project = join(root, "proyek");
    for (let index = 1; index <= 7; index += 1) {
      await mkdir(join(project, `f${index}`, "target"), { recursive: true });
    }

    const result = await findDirs("target", project, { home });
    expect(result.matches).toHaveLength(5);
    expect(result.matches.every((match) => match.endsWith(join("target")))).toBe(true);
    expect(result.truncated).toBe(true);
  });

  test("urutan kedalaman lalu abjad", async () => {
    const project = join(root, "proyek");
    await mkdir(join(project, "target"), { recursive: true });
    await mkdir(join(project, "z", "target"), { recursive: true });
    await mkdir(join(project, "b", "target"), { recursive: true });

    const result = await findDirs("target", project, { home });
    expect(result.matches).toEqual([
      join(project, "target"),
      join(project, "b", "target"),
      join(project, "z", "target"),
    ]);
  });
});
