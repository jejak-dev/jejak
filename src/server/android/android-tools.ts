/** Pencari adb, scrcpy, emulator, dan berkas scrcpy-server di laptop. */

import { existsSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { posix, win32 } from "node:path";

export interface AndroidTools {
  adb?: string;
  scrcpy?: string;
  /** Versi persis dari `scrcpy --version`; server di perangkat harus sama. */
  version?: string;
  server?: string;
  emulator?: string;
  /** Penjelasan bila layar perangkat belum bisa ditampilkan. */
  problem?: string;
}

export interface FindToolsDeps {
  env?: Record<string, string | undefined>;
  platform?: NodeJS.Platform;
  home?: string;
  exists?: (path: string) => boolean;
  realpath?: (path: string) => string;
  /** Keluaran `scrcpy --version`; `undefined` bila gagal dijalankan. */
  version: (scrcpy: string) => Promise<string | undefined>;
}

export const SUPPORTED_MAJOR = 5;

export function parseScrcpyVersion(output: string): string | undefined {
  return /^scrcpy v?(\d+(?:\.\d+){0,2})/m.exec(output)?.[1];
}

function installHint(platform: NodeJS.Platform): string {
  if (platform === "darwin") return "Pasang dengan `brew install scrcpy`.";
  if (platform === "win32") return "Pasang dengan `winget install Genymobile.scrcpy`.";
  return "Pasang scrcpy 5 lewat manajer paket atau rilis resmi Genymobile/scrcpy.";
}

export async function findAndroidTools(deps: FindToolsDeps): Promise<AndroidTools> {
  const env = deps.env ?? process.env;
  const platform = deps.platform ?? process.platform;
  const home = deps.home ?? homedir();
  const exists = deps.exists ?? existsSync;
  const realpath = deps.realpath ?? ((path: string) => realpathSync(path));
  const path = platform === "win32" ? win32 : posix;
  const exe = platform === "win32" ? ".exe" : "";

  const sdks = [
    env.ANDROID_HOME,
    env.ANDROID_SDK_ROOT,
    path.join(home, "Library", "Android", "sdk"),
    path.join(home, "Android", "Sdk"),
    env.LOCALAPPDATA === undefined ? undefined : path.join(env.LOCALAPPDATA, "Android", "Sdk"),
  ].filter((dir): dir is string => dir !== undefined && dir !== "");
  const bins = [
    ...(env.PATH ?? env.Path ?? "").split(path.delimiter).filter((dir) => path.isAbsolute(dir)),
    ...(platform === "win32" ? [] : ["/opt/homebrew/bin", "/usr/local/bin"]),
  ];
  const find = (name: string, dirs: string[]): string | undefined =>
    dirs.map((dir) => path.join(dir, `${name}${exe}`)).find(exists);

  const adb = find("adb", [...bins, ...sdks.map((sdk) => path.join(sdk, "platform-tools"))]);
  // Folder SDK didahulukan: `emulator` di PATH bisa berupa alat lama di `tools/`.
  const emulator = find("emulator", [...sdks.map((sdk) => path.join(sdk, "emulator")), ...bins]);
  const scrcpy = find("scrcpy", bins);

  const tools: AndroidTools = {};
  if (adb !== undefined) tools.adb = adb;
  if (emulator !== undefined) tools.emulator = emulator;
  if (scrcpy === undefined) {
    tools.problem = `scrcpy${adb === undefined ? " dan adb" : ""} tidak ditemukan. ${installHint(platform)}`;
    return tools;
  }
  tools.scrcpy = scrcpy;

  let real = scrcpy;
  try {
    real = realpath(scrcpy);
  } catch {
    // Pakai jalur apa adanya.
  }
  const server = [
    env.SCRCPY_SERVER_PATH,
    path.join(path.dirname(real), "..", "share", "scrcpy", "scrcpy-server"),
    path.join(path.dirname(real), "scrcpy-server"),
    path.join(path.dirname(scrcpy), "..", "share", "scrcpy", "scrcpy-server"),
    ...(platform === "win32"
      ? []
      : ["/opt/homebrew/share/scrcpy/scrcpy-server", "/usr/local/share/scrcpy/scrcpy-server", "/usr/share/scrcpy/scrcpy-server"]),
  ].find((file): file is string => file !== undefined && file !== "" && exists(file));
  if (server !== undefined) tools.server = server;

  const output = await deps.version(scrcpy);
  const version = output === undefined ? undefined : parseScrcpyVersion(output);
  if (version !== undefined) tools.version = version;

  if (adb === undefined) {
    tools.problem = `adb tidak ditemukan. ${installHint(platform)}`;
  } else if (version === undefined) {
    tools.problem = `Versi scrcpy tidak terbaca. ${installHint(platform)}`;
  } else if (Number(version.split(".")[0]) !== SUPPORTED_MAJOR) {
    const update = platform === "darwin" ? "Jalankan `brew upgrade scrcpy`." : "Perbarui scrcpy ke versi 5.";
    tools.problem = `scrcpy ${version} belum didukung; Jejak butuh versi ${SUPPORTED_MAJOR}.x. ${update}`;
  } else if (server === undefined) {
    tools.problem = "Berkas scrcpy-server tidak ditemukan. Atur SCRCPY_SERVER_PATH atau pasang ulang scrcpy.";
  }
  return tools;
}
