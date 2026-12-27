import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { BALASAN_MOCK, bukaBeranda } from "../helpers";

let folder: string;

test.beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), "jejak-e2e-sunting-"));
  await writeFile(join(folder, "catatan.txt"), "isi awal\n", "utf8");
});

test.afterEach(async () => {
  await rm(folder, { recursive: true, force: true });
});

test("suntingan bertahan saat tab dipindah dan halaman dimuat ulang", async ({ page }) => {
  await bukaBeranda(page);
  await page.getByLabel("Folder kerja", { exact: true }).fill(folder);
  await page.getByLabel("Tugas", { exact: true }).fill("Uji e2e suntingan");
  await page.getByRole("button", { name: "Mulai sesi" }).click();
  await expect(page.getByText(BALASAN_MOCK)).toBeVisible();

  await page.getByRole("button", { name: "Perubahan dan berkas" }).click();
  const rel = page.getByRole("toolbar", { name: "Alat panel" });
  await rel.getByRole("button", { name: "Berkas", exact: true }).click();
  await page.getByRole("treeitem", { name: "catatan.txt" }).click();
  await page.getByRole("button", { name: "Sunting", exact: true }).click();
  const editor = page.getByLabel("Sunting catatan.txt");
  await editor.fill("isi draf\n");
  const tab = page.getByRole("tab", { name: /^Berkas/ });
  await expect(tab).toContainText("belum disimpan");

  // Perlu tab lain di jendela ini supaya Berkas bisa dipindah ke bawah.
  await page.getByRole("button", { name: "Tambah tab" }).click();
  await page.getByRole("menuitem", { name: "Git", exact: true }).click();
  await tab.click();
  await page.getByRole("button", { name: "Opsi jendela" }).click();
  await page.getByRole("menuitem", { name: "Pindahkan ke jendela bawah" }).click();
  await expect(page.getByRole("tablist", { name: "Tab jendela" })).toHaveCount(2);
  await expect(editor).toHaveValue("isi draf\n");

  await page.reload();
  await expect(editor).toHaveValue("isi draf\n");

  const tutup = page.getByRole("button", { name: "Tutup tab Berkas" });
  await tutup.click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toContainText("Buang perubahan yang belum disimpan?");
  await expect(dialog).toContainText("catatan.txt");
  await dialog.getByRole("button", { name: "Batal" }).click();
  await expect(dialog).toBeHidden();
  await expect(editor).toHaveValue("isi draf\n");

  await page.getByRole("button", { name: "Simpan", exact: true }).click();
  await expect(tab).not.toContainText("belum disimpan");
  expect(await readFile(join(folder, "catatan.txt"), "utf8")).toBe("isi draf\n");

  await tutup.click();
  await expect(tab).toHaveCount(0);
  await expect(dialog).toBeHidden();
});
