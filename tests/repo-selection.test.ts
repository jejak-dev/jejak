import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, readFile, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  REPO_SELECTION_MAX_FOLDERS,
  REPO_SELECTION_MAX_NAMES,
  applyRepoSelection,
  createRepoSelectionStore,
} from "../src/server/files/repo-selection";
import { removeTemp } from "./helpers/temp";
import { izin } from "./helpers/platform";

let dir: string;
let filePath: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "jejak-repo-selection-"));
  filePath = join(dir, "repo-pilihan.json");
});

afterEach(async () => {
  await removeTemp(dir);
});

describe("createRepoSelectionStore", () => {
  test("get pada berkas belum ada mengembalikan undefined; set lalu get dan clear bekerja dengan izin 0600", async () => {
    const fixed = new Date("2026-05-01T10:00:00.000Z");
    const store = createRepoSelectionStore(filePath, { now: () => fixed });

    expect(await store.get("/tmp/proyek")).toBeUndefined();

    await store.set("/tmp/proyek", ["siakad", "pmb", "siakad"], ["induk", "siakad", "pmb"]);
    expect(await store.get("/tmp/proyek")).toEqual({
      shown: ["siakad", "pmb"],
      known: ["induk", "siakad", "pmb"],
    });

    const info = await stat(filePath);
    expect(info.mode & 0o777).toBe(izin(0o600));

    const raw = JSON.parse(await readFile(filePath, "utf8")) as {
      version: number;
      folders: Record<string, { shown: string[]; known: string[]; updatedAt: string }>;
    };
    expect(raw).toEqual({
      version: 1,
      folders: {
        "/tmp/proyek": {
          shown: ["siakad", "pmb"],
          known: ["induk", "siakad", "pmb"],
          updatedAt: "2026-05-01T10:00:00.000Z",
        },
      },
    });

    await store.clear("/tmp/proyek");
    expect(await store.get("/tmp/proyek")).toBeUndefined();
  });

  test("berkas rusak atau versi lain dianggap kosong tanpa melempar dan ditimpa saat set", async () => {
    const store = createRepoSelectionStore(filePath);

    await writeFile(filePath, "{bukan json", "utf8");
    expect(await store.get("/tmp/a")).toBeUndefined();

    await writeFile(
      filePath,
      JSON.stringify({ version: 2, folders: { "/tmp/a": { shown: ["x"], known: ["x"], updatedAt: "2026-01-01T00:00:00.000Z" } } }),
      "utf8",
    );
    expect(await store.get("/tmp/a")).toBeUndefined();

    await store.set("/tmp/a", ["x"], ["x", "y"]);
    expect(await store.get("/tmp/a")).toEqual({ shown: ["x"], known: ["x", "y"] });
  });

  test("membatasi maksimal 200 folder (membuang updatedAt tertua) dan maksimal 100 nama per folder", async () => {
    let tick = Date.parse("2026-01-01T00:00:00.000Z");
    const store = createRepoSelectionStore(filePath, {
      now: () => {
        tick += 1000;
        return new Date(tick);
      },
    });

    for (let i = 0; i < REPO_SELECTION_MAX_FOLDERS + 3; i += 1) {
      await store.set(`/folder/${i}`, ["a"], ["a"]);
    }

    const raw = JSON.parse(await readFile(filePath, "utf8")) as {
      folders: Record<string, unknown>;
    };
    expect(Object.keys(raw.folders)).toHaveLength(REPO_SELECTION_MAX_FOLDERS);
    expect(await store.get("/folder/0")).toBeUndefined();
    expect(await store.get("/folder/1")).toBeUndefined();
    expect(await store.get("/folder/2")).toBeUndefined();
    expect(await store.get("/folder/3")).toEqual({ shown: ["a"], known: ["a"] });
    expect(await store.get(`/folder/${REPO_SELECTION_MAX_FOLDERS + 2}`)).toEqual({
      shown: ["a"],
      known: ["a"],
    });

    const many = Array.from({ length: REPO_SELECTION_MAX_NAMES + 25 }, (_, i) => `repo-${i}`);
    await store.set("/folder/banyak", many, many);
    const saved = await store.get("/folder/banyak");
    expect(saved?.shown).toHaveLength(REPO_SELECTION_MAX_NAMES);
    expect(saved?.known).toHaveLength(REPO_SELECTION_MAX_NAMES);
  });

  test("dua set bersamaan diantrekan sehingga tidak saling menimpa", async () => {
    const store = createRepoSelectionStore(filePath);
    await Promise.all([
      store.set("/folder/satu", ["a"], ["a", "b"]),
      store.set("/folder/dua", ["c"], ["c", "d"]),
      store.set("/folder/tiga", ["e"], ["e", "f"]),
    ]);

    expect(await store.get("/folder/satu")).toEqual({ shown: ["a"], known: ["a", "b"] });
    expect(await store.get("/folder/dua")).toEqual({ shown: ["c"], known: ["c", "d"] });
    expect(await store.get("/folder/tiga")).toEqual({ shown: ["e"], known: ["e", "f"] });
  });
});

describe("applyRepoSelection", () => {
  test("tanpa pilihan menampilkan semua tanpa repo baru", () => {
    const result = applyRepoSelection(["induk", "siakad", "pmb"], undefined);
    expect(result.filtered).toBe(false);
    expect([...result.shown]).toEqual(["induk", "siakad", "pmb"]);
    expect([...result.newNames]).toEqual([]);
  });

  test("ada pilihan menyaring ke irisan dan menandai repo yang tidak ada di known sebagai baru", () => {
    const result = applyRepoSelection(["induk", "siakad", "pmb", "lppm"], {
      shown: ["siakad", "hilang"],
      known: ["induk", "siakad", "pmb"],
    });
    expect(result.filtered).toBe(true);
    expect([...result.shown]).toEqual(["siakad"]);
    expect([...result.newNames]).toEqual(["lppm"]);
  });

  test("bila semua repo terpilih sudah hilang, fallback menampilkan semua repo sekarang", () => {
    const result = applyRepoSelection(["siakad", "pmb"], {
      shown: ["lama-1", "lama-2"],
      known: ["lama-1", "lama-2", "siakad"],
    });
    expect(result.filtered).toBe(true);
    expect([...result.shown]).toEqual(["siakad", "pmb"]);
    expect([...result.newNames]).toEqual(["pmb"]);
  });
});
