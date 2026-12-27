import { expect, test } from "@playwright/test";
import { bukaBeranda, buatSesi } from "../helpers";

test("mencari isi percakapan membuka sesi dan melompat ke pesannya", async ({ page }) => {
  await bukaBeranda(page);
  await buatSesi(page, "Cari chat pertama");

  // Kata penanda hanya ada di pesan lanjutan, bukan di judul; pesan sesudahnya
  // mendorongnya keluar layar.
  const balas = page.getByRole("combobox", { name: "Pesan lanjutan" });
  const kirim = async (text: string): Promise<void> => {
    await balas.fill(text);
    await page.getByRole("button", { name: "Kirim pesan" }).click();
    await expect(page.locator(".jk-user").filter({ hasText: text })).toBeVisible();
    await expect(page.locator(".jk-dots")).toHaveCount(0);
  };
  await kirim("Ingat kata kuskusmanis untuk nanti");
  for (let i = 1; i <= 5; i += 1) await kirim(`Pesan pengisi nomor ${i}`);

  await bukaBeranda(page);
  await buatSesi(page, "Cari chat kedua");

  await page.getByLabel("Cari sesi", { exact: true }).fill("KUSKUSMANIS");
  const bagian = page.getByRole("region", { name: "Di percakapan" });
  await expect(bagian).toContainText("Di percakapan (1)");
  await bagian.locator(".jk-found-hit").first().click();

  await expect(page.getByRole("heading", { level: 2, name: "Cari chat pertama" })).toBeVisible();
  const pesan = page.locator(".jk-user").filter({ hasText: "kuskusmanis" });
  await expect(pesan).toBeInViewport();
  // Pesan terakhir di luar layar: gulir tidak ditarik kembali ke bawah.
  await expect(page.locator(".jk-user").filter({ hasText: "Pesan pengisi nomor 5" })).not.toBeInViewport();
  expect(await page.evaluate(() => CSS.highlights.has("jk-cari"))).toBe(true);

  // Jawaban agent, hasil yang sama dua kali, dan prompt awal.
  const gulir = page.locator(".jk-timeline-scroll");
  await gulir.evaluate((el) => (el.scrollTop = el.scrollHeight));
  await bagian.locator(".jk-found-hit").first().click();
  await expect(pesan).toBeInViewport();
  await page.getByLabel("Cari sesi", { exact: true }).fill("Ringkasannya");
  // Spec lain di server yang sama juga punya balasan ini; cukup sesi milik spec ini.
  await expect(
    bagian.locator(".jk-found-session").filter({ hasText: "Cari chat pertama" }).locator(".jk-found-hit").first(),
  ).toContainText("Ringkasannya");
  await gulir.evaluate((el) => (el.scrollTop = el.scrollHeight));
  // Jawaban terlama (giliran pertama) terlipat di blok teratas.
  await bagian.locator(".jk-found-session").filter({ hasText: "Cari chat pertama" })
    .getByRole("button", { name: /lainnya/ }).click();
  await bagian.locator(".jk-found-session").filter({ hasText: "Cari chat pertama" })
    .locator(".jk-found-hit").last().click();
  await expect(page.locator(".jk-text").filter({ hasText: "Ringkasannya" }).first()).toBeInViewport();

  // Teks di dalam blok "Bekerja" yang terlipat: bloknya terbuka.
  const terlipat = page.locator(".jk-text").filter({ hasText: "Saya akan membaca" }).first();
  await expect(terlipat).toBeHidden();
  await page.getByLabel("Cari sesi", { exact: true }).fill('"akan membaca berkas"');
  const cuplikan = bagian.locator(".jk-found-session").filter({ hasText: "Cari chat pertama" })
    .locator(".jk-found-hit").first();
  // Hasil kueri lama tetap tampil sampai yang baru datang.
  await expect(cuplikan).toContainText("akan membaca berkas");
  await cuplikan.click();
  await expect(page.locator(".jk-text").filter({ hasText: "Saya akan membaca" }).last()).toBeInViewport();
});
