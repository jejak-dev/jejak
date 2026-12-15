import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { galatKunciWindows, removeTemp, removeTempSync } from "./helpers/temp";

describe("galatKunciWindows", () => {
  test("kode kunci berkas diabaikan hanya di Windows", () => {
    for (const code of ["EBUSY", "EPERM", "ENOTEMPTY"]) {
      expect(galatKunciWindows({ code }, true)).toBe(true);
      expect(galatKunciWindows({ code }, false)).toBe(false);
    }
  });

  test("galat lain tetap dianggap galat", () => {
    expect(galatKunciWindows({ code: "ENOENT" }, true)).toBe(false);
    expect(galatKunciWindows(new Error("x"), true)).toBe(false);
    expect(galatKunciWindows(null, true)).toBe(false);
  });
});

describe("removeTemp", () => {
  test("menghapus folder beserta isinya, async dan sync", async () => {
    for (const hapus of [removeTemp, removeTempSync]) {
      const dir = await mkdtemp(join(tmpdir(), "jejak-temp-"));
      await writeFile(join(dir, "a.txt"), "isi");
      await hapus(dir);
      expect(existsSync(dir)).toBe(false);
    }
  });

  test("folder yang tidak ada tidak melempar", async () => {
    const hilang = join(tmpdir(), "jejak-temp-tidak-ada-sama-sekali");
    await removeTemp(hilang);
    removeTempSync(hilang);
  });
});
