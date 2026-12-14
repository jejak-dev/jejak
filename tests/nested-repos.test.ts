import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  NESTED_CACHE_TTL_MS,
  NESTED_MAX_DIRS,
  NESTED_MAX_MS,
  NESTED_REPOS_MAX,
  NESTED_SCAN_DEPTH,
  clearNestedRepoCache,
  detectNestedRepos,
} from "../src/server/files/nested-repos";

let root: string;
let outside: string;

beforeEach(async () => {
  clearNestedRepoCache();
  root = await mkdtemp(join(tmpdir(), "jejak-nested-repos-"));
  outside = await mkdtemp(join(tmpdir(), "jejak-nested-outside-"));
});

afterEach(async () => {
  clearNestedRepoCache();
  await rm(root, { recursive: true, force: true });
  await rm(outside, { recursive: true, force: true });
});

async function makeFakeRepo(dir: string, gitKind: "dir" | "file" = "dir"): Promise<string> {
  await mkdir(dir, { recursive: true });
  if (gitKind === "dir") {
    await mkdir(join(dir, ".git"), { recursive: true });
  } else {
    await writeFile(join(dir, ".git"), "gitdir: ../.git/worktrees/x\n", "utf8");
  }
  return realpath(dir);
}

describe("detectNestedRepos", () => {
  test("konstanta bawaan sesuai spesifikasi", () => {
    expect(NESTED_SCAN_DEPTH).toBe(Number.POSITIVE_INFINITY);
    expect(NESTED_REPOS_MAX).toBe(50);
    expect(NESTED_MAX_DIRS).toBe(5000);
    expect(NESTED_MAX_MS).toBe(300);
  });

  test("mendeteksi repo anak langsung (folder .git dan berkas .git) terurut menurut nama", async () => {
    const web = await makeFakeRepo(join(root, "web"));
    const api = await makeFakeRepo(join(root, "api"), "file");
    await mkdir(join(root, "catatan"), { recursive: true });
    await writeFile(join(root, "README.md"), "halo");

    const found = await detectNestedRepos(root);
    expect(found).toEqual({
      repos: [
        { name: "api", path: api },
        { name: "web", path: web },
      ],
      truncated: false,
      cwdIsRepo: false,
    });
  });

  test("tanpa batas kedalaman bawaan menemukan repo di kedalaman 4; opsi depth tetap membatasi", async () => {
    const api = await makeFakeRepo(join(root, "api"));
    const core = await makeFakeRepo(join(root, "libs", "core"));
    const deep = await makeFakeRepo(join(root, "a", "b", "c", "dalam"));

    const found = await detectNestedRepos(root);
    expect(found).toEqual({
      repos: [
        { name: "a/b/c/dalam", path: deep },
        { name: "api", path: api },
        { name: "libs/core", path: core },
      ],
      truncated: false,
      cwdIsRepo: false,
    });

    const depth1 = await detectNestedRepos(root, { depth: 1 });
    expect(depth1).toEqual({
      repos: [{ name: "api", path: api }],
      truncated: false,
      cwdIsRepo: false,
    });

    const depth2 = await detectNestedRepos(root, { depth: 2 });
    expect(depth2).toEqual({
      repos: [
        { name: "api", path: api },
        { name: "libs/core", path: core },
      ],
      truncated: false,
      cwdIsRepo: false,
    });
  });

  test("tidak menelusuri isi direktori yang sudah merupakan repo git", async () => {
    const induk = await makeFakeRepo(join(root, "induk"));
    await makeFakeRepo(join(root, "induk", "submodul"));

    const found = await detectNestedRepos(root);
    expect(found).toEqual({
      repos: [{ name: "induk", path: induk }],
      truncated: false,
      cwdIsRepo: false,
    });
  });

  test("cwd yang sendiri repo git atau di dalam repo git tetap menemukan repo anak (folder & berkas .git)", async () => {
    await makeFakeRepo(root);
    const lppm = await makeFakeRepo(join(root, "lppm"), "file");
    const siakad = await makeFakeRepo(join(root, "siakad"), "dir");
    const patch = await makeFakeRepo(join(root, "slims", "patch"), "file");

    const scanRoot = await detectNestedRepos(root);
    expect(scanRoot).toEqual({
      repos: [
        { name: "lppm", path: lppm },
        { name: "siakad", path: siakad },
        { name: "slims/patch", path: patch },
      ],
      truncated: false,
      cwdIsRepo: true,
    });

    const sub = join(root, "slims");
    const scanSub = await detectNestedRepos(sub);
    expect(scanSub).toEqual({
      repos: [{ name: "patch", path: patch }],
      truncated: false,
      cwdIsRepo: true,
    });
  });

  test("repo git tunggal tanpa repo anak mengembalikan repos kosong dan cwdIsRepo true", async () => {
    await makeFakeRepo(root);
    await mkdir(join(root, "src"), { recursive: true });

    expect(await detectNestedRepos(root)).toEqual({
      repos: [],
      truncated: false,
      cwdIsRepo: true,
    });
  });

  test("cwd tidak ada mengembalikan hasil kosong", async () => {
    expect(await detectNestedRepos(join(root, "tidak-ada"))).toEqual({
      repos: [],
      truncated: false,
      cwdIsRepo: false,
    });
  });

  test("mengabaikan direktori tersembunyi, folder dependensi/build (termasuk venv, __pycache__, Pods), dan symlink", async () => {
    const sah = await makeFakeRepo(join(root, "sah"));
    for (const ignored of [
      ".tersembunyi",
      "node_modules",
      "vendor",
      "target",
      "dist",
      "build",
      "venv",
      "__pycache__",
      "Pods",
    ]) {
      await makeFakeRepo(join(root, ignored));
      await makeFakeRepo(join(root, ignored, "dalam"));
    }
    const luar = await makeFakeRepo(join(outside, "repo-luar"));
    await symlink(luar, join(root, "tautan-repo"));
    await symlink(outside, join(root, "tautan-grup"));

    const found = await detectNestedRepos(root);
    expect(found).toEqual({
      repos: [{ name: "sah", path: sah }],
      truncated: false,
      cwdIsRepo: false,
    });
  });

  test("mematuhi batas max repo dan menandai truncated bila masih ada sisa", async () => {
    for (const name of ["d", "b", "a", "c", "e"]) {
      await makeFakeRepo(join(root, name));
    }

    const found = await detectNestedRepos(root, { max: 3 });
    expect(found.repos.map((repo) => repo.name)).toEqual(["a", "b", "c"]);
    expect(found.truncated).toBe(true);

    const exact = await detectNestedRepos(root, { max: 5 });
    expect(exact.repos.map((repo) => repo.name)).toEqual(["a", "b", "c", "d", "e"]);
    expect(exact.truncated).toBe(false);
  });

  test("batas jumlah direktori yang dibaca menandai truncated", async () => {
    await mkdir(join(root, "g1"), { recursive: true });
    await mkdir(join(root, "g2"), { recursive: true });
    await makeFakeRepo(join(root, "g3", "repo-akhir"));

    // root + g1 = 2 direktori dibaca, antrean masih berisi g2 dan g3.
    const scan = await detectNestedRepos(root, { maxDirs: 2 });
    expect(scan.truncated).toBe(true);
    expect(scan.repos).toEqual([]);
  });

  test("batas waktu 300 ms lewat options.now menandai truncated", async () => {
    await makeFakeRepo(join(root, "a"));
    await makeFakeRepo(join(root, "b"));
    await makeFakeRepo(join(root, "c"));

    // Panggilan ke-1 (startTime) = 1000, ke-2 (cek while) = 1000, ke-3 (entri a) = 1100,
    // ke-4 (entri b) = 1300 -> melewati batas 300 ms.
    const ticks = [1000, 1000, 1100, 1300, 1400];
    let index = 0;
    const now = () => ticks[Math.min(index++, ticks.length - 1)]!;

    const scan = await detectNestedRepos(root, { now });
    expect(scan.truncated).toBe(true);
    expect(scan.repos.map((repo) => repo.name)).toEqual(["a"]);
  });

  test("cache per realpath cwd menyimpan seluruh NestedScan selama NESTED_CACHE_TTL_MS", async () => {
    let clock = 10_000;
    const now = () => clock;

    await makeFakeRepo(root);
    const api = await makeFakeRepo(join(root, "api"));
    expect(await detectNestedRepos(root, { now })).toEqual({
      repos: [{ name: "api", path: api }],
      truncated: false,
      cwdIsRepo: true,
    });

    // Tambah repo baru saat cache masih berlaku (< NESTED_CACHE_TTL_MS).
    const web = await makeFakeRepo(join(root, "web"));
    clock += NESTED_CACHE_TTL_MS - 1;
    expect(await detectNestedRepos(root, { now })).toEqual({
      repos: [{ name: "api", path: api }],
      truncated: false,
      cwdIsRepo: true,
    });

    // Setelah tepat NESTED_CACHE_TTL_MS, cache kedaluwarsa dan pemindaian ulang berjalan.
    clock += 1;
    expect(await detectNestedRepos(root, { now })).toEqual({
      repos: [
        { name: "api", path: api },
        { name: "web", path: web },
      ],
      truncated: false,
      cwdIsRepo: true,
    });
  });

  test("cache membuang entri tertua saat melebihi 50 entri", async () => {
    let clock = 1_000;
    const now = () => clock;

    const first = join(root, "dir-00");
    const firstRepo = await makeFakeRepo(join(first, "r0"));
    expect(await detectNestedRepos(first, { now })).toEqual({
      repos: [{ name: "r0", path: firstRepo }],
      truncated: false,
      cwdIsRepo: false,
    });

    // Isi 50 direktori lain agar entri pertama terbuang dari cache.
    for (let i = 1; i <= 50; i += 1) {
      const dir = join(root, `dir-${String(i).padStart(2, "0")}`);
      await mkdir(dir, { recursive: true });
      await detectNestedRepos(dir, { now });
    }

    // Tambah repo kedua di first; karena entri first sudah terbuang, hasil baru langsung terbaca.
    const secondRepo = await makeFakeRepo(join(first, "r1"));
    expect(await detectNestedRepos(first, { now })).toEqual({
      repos: [
        { name: "r0", path: firstRepo },
        { name: "r1", path: secondRepo },
      ],
      truncated: false,
      cwdIsRepo: false,
    });
  });
});
