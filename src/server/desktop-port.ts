import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { jejakHome } from "./provider-store";

/** Batas port tersimpan: hindari port istimewa dan nilai 0 (acak). */
export const DESKTOP_PORT_MIN = 1024;
export const DESKTOP_PORT_MAX = 65535;
export const DESKTOP_PORT_FILENAME = "desktop-port";

export function desktopPortPath(
  env: Record<string, string | undefined> = process.env,
): string {
  return join(jejakHome(env), DESKTOP_PORT_FILENAME);
}

/** Baca angka port dari isi berkas; isi rusak atau di luar rentang diabaikan. */
export function parseDesktopPort(raw: string | null | undefined): number | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return undefined;
  const value = Number(trimmed);
  if (
    !Number.isInteger(value) ||
    value < DESKTOP_PORT_MIN ||
    value > DESKTOP_PORT_MAX
  ) {
    return undefined;
  }
  return value;
}

/** Baca port desktop tersimpan; berkas hilang/rusak/tak terbaca berarti tak ada. */
export async function loadDesktopPort(
  env: Record<string, string | undefined> = process.env,
): Promise<number | undefined> {
  try {
    return parseDesktopPort(await readFile(desktopPortPath(env), "utf8"));
  } catch {
    return undefined;
  }
}

/** Simpan port nyata yang dipakai; kegagalan tulis tidak boleh menggagalkan server. */
export async function saveDesktopPort(
  port: number,
  env: Record<string, string | undefined> = process.env,
): Promise<void> {
  if (
    !Number.isInteger(port) ||
    port < DESKTOP_PORT_MIN ||
    port > DESKTOP_PORT_MAX
  ) {
    return;
  }
  const home = jejakHome(env);
  try {
    await mkdir(home, { recursive: true });
    await writeFile(join(home, DESKTOP_PORT_FILENAME), `${port}\n`, "utf8");
  } catch {
    // Penyimpanan gagal (mis. disk penuh atau folder read-only): biarkan server jalan.
  }
}

/** Kenali galat alamat port sudah dipakai (Bun.serve melempar EADDRINUSE). */
export function isAddressInUseError(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const record = error as { code?: unknown; message?: unknown; cause?: unknown };
  if (record.code === "EADDRINUSE") return true;
  if (
    typeof record.message === "string" &&
    /EADDRINUSE|address already in use/i.test(record.message)
  ) {
    return true;
  }
  if (record.cause !== undefined && record.cause !== error) {
    return isAddressInUseError(record.cause);
  }
  return false;
}

/** True bila port bisa didengarkan sekarang (soket uji langsung ditutup). */
function portFree(host: string, port: number): boolean {
  try {
    const probe = Bun.listen({ hostname: host, port, socket: { data() {} } });
    probe.stop(true);
    return true;
  } catch {
    return false;
  }
}

/**
 * Tunggu sebentar sampai port tersimpan bebas. Saat aplikasi dibuka ulang
 * setelah pembaruan, proses lama bisa masih memegang port sesaat; tanpa jeda
 * ini port berganti dan pengaturan di localStorage ikut hilang.
 */
export async function waitForDesktopPort(
  host: string,
  port: number,
  timeoutMs = 3_000,
): Promise<boolean> {
  const until = Date.now() + timeoutMs;
  while (!portFree(host, port)) {
    if (Date.now() >= until) return false;
    await Bun.sleep(100);
  }
  return true;
}
