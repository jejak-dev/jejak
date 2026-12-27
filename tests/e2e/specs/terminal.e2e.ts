import { expect, test, type Locator, type Page } from "@playwright/test";
import { buatSesi, bukaBeranda } from "../helpers";

/** Badan tab terminal tertentu di panel kanan. */
const terminal = (page: Page, key: string): Locator => page.locator(`#jk-panel-panel-${key}`);

/** Klik permukaan terminal lalu ketik satu perintah. */
async function jalankan(page: Page, key: string, perintah: string): Promise<void> {
  const badan = terminal(page, key);
  await expect(badan.getByRole("status")).toHaveText("Aktif");
  await badan.locator(".jk-terminal-host").click();
  await page.keyboard.type(perintah);
  await page.keyboard.press("Enter");
}

test.beforeEach(async ({ request }) => {
  const nyala = await request.put("/api/features", { data: { terminal: true } });
  expect(nyala.ok()).toBe(true);
});

// Fitur dikembalikan mati supaya spec lain tidak terpengaruh.
test.afterEach(async ({ request }) => {
  await request.put("/api/features", { data: { terminal: false } });
});

test("dua terminal menyimpan keluarannya saat pindah tab dan muat ulang", async ({ page }) => {
  await bukaBeranda(page);
  await buatSesi(page, "Uji e2e dua terminal");
  await page.getByRole("button", { name: "Perubahan dan berkas" }).click();
  await page
    .getByRole("toolbar", { name: "Alat panel" })
    .getByRole("button", { name: "Terminal", exact: true })
    .click();

  // Keluarannya berbeda dari teks ketikan, jadi gema perintah tak ikut lolos.
  await jalankan(page, "terminal", "echo satu-$((40+1))");
  await expect(terminal(page, "terminal").locator(".xterm-rows")).toContainText("satu-41");

  await page.getByRole("button", { name: "Tambah tab" }).click();
  await page.getByRole("menuitem", { name: "Terminal baru" }).click();
  await jalankan(page, "terminal-2", "echo dua-$((40+2))");
  await expect(terminal(page, "terminal-2").locator(".xterm-rows")).toContainText("dua-42");

  await page.getByRole("tab", { name: "Terminal", exact: true }).click();
  await expect(terminal(page, "terminal")).toBeVisible();
  await expect(terminal(page, "terminal-2")).toBeHidden();
  await expect(terminal(page, "terminal").locator(".xterm-rows")).toContainText("satu-41");

  await page.reload();
  // Panel dan tata letak tersimpan; buka lagi bila panel tertutup setelah muat ulang.
  const tabDua = page.getByRole("tab", { name: "Terminal 2", exact: true });
  await expect(tabDua).toBeVisible();

  const satu = terminal(page, "terminal").locator(".xterm-rows");
  await expect(satu).toContainText("satu-41");
  await expect(satu).not.toContainText("dua-42");
  await tabDua.click();
  const dua = terminal(page, "terminal-2").locator(".xterm-rows");
  await expect(dua).toContainText("dua-42");
  await expect(dua).not.toContainText("satu-41");

  // Menutup tab mematikan shell-nya.
  await page.getByRole("button", { name: "Tutup tab Terminal 2" }).click();
  await page.getByRole("button", { name: "Tutup tab Terminal", exact: true }).click();
});
