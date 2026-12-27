import { describe, expect, test } from "bun:test";
import { parseAvdList, parseDevices } from "../src/server/android/adb";
import { findAndroidTools, parseScrcpyVersion } from "../src/server/android/android-tools";
import {
  initialQuality,
  lowerQuality,
  parseQualityChoice,
  SlowFrameDetector,
} from "../src/server/android/quality";

describe("penyaring perangkat", () => {
  test("status, jenis, model, dan serial Wi-Fi; baris lain dilewati", () => {
    const output = [
      "* daemon started successfully",
      "List of devices attached",
      "emulator-5580          device product:sdk model:sdk_gphone64 transport_id:1",
      "R58M123\tunauthorized usb:1-1",
      "192.168.1.5:5555 offline",
      "adb-ABC (2)._adb-tls-connect._tcp device model:Pixel_8",
      "",
    ].join("\n");
    expect(parseDevices(output)).toEqual([
      { serial: "emulator-5580", kind: "emulator", state: "siap", model: "sdk gphone64" },
      { serial: "R58M123", kind: "fisik", state: "belum-diizinkan" },
      { serial: "192.168.1.5:5555", kind: "fisik", state: "offline" },
      { serial: "adb-ABC (2)._adb-tls-connect._tcp", kind: "fisik", state: "siap", model: "Pixel 8" },
    ]);
  });

  test("daftar AVD membuang baris bukan nama", () => {
    expect(parseAvdList("INFO    | Storing crashdata\nPixel_9\n\n-bahaya\ndbx-play\n")).toEqual([
      "Pixel_9",
      "dbx-play",
    ]);
  });
});

describe("pencari alat", () => {
  const find = (files: string[], version: string | undefined, env: Record<string, string> = { PATH: "/usr/bin" }) =>
    findAndroidTools({
      env,
      platform: "darwin",
      home: "/home/u",
      exists: (path) => files.includes(path),
      realpath: (path) => (path === "/opt/homebrew/bin/scrcpy" ? "/opt/homebrew/Cellar/scrcpy/5.1/bin/scrcpy" : path),
      version: async () => version,
    });
  const full = [
    "/home/u/Library/Android/sdk/platform-tools/adb",
    "/home/u/Library/Android/sdk/emulator/emulator",
    "/opt/homebrew/bin/scrcpy",
    "/opt/homebrew/Cellar/scrcpy/5.1/share/scrcpy/scrcpy-server",
  ];

  test("menemukan alat walau PATH minim dan mengikuti symlink", async () => {
    expect(await find(full, "scrcpy 5.1 <https://x>\n")).toEqual({
      adb: full[0]!,
      emulator: full[1]!,
      scrcpy: full[2]!,
      version: "5.1",
      server: "/opt/homebrew/Cellar/scrcpy/5.1/bin/../share/scrcpy/scrcpy-server".replace("/bin/..", ""),
    });
  });

  test("ANDROID_HOME dan SCRCPY_SERVER_PATH dipakai", async () => {
    const tools = await find(["/sdk/platform-tools/adb", "/usr/local/bin/scrcpy", "/s/server"], "scrcpy 5.0", {
      ANDROID_HOME: "/sdk",
      SCRCPY_SERVER_PATH: "/s/server",
    });
    expect(tools).toMatchObject({ adb: "/sdk/platform-tools/adb", server: "/s/server" });
    expect(tools.problem).toBeUndefined();
  });

  test("tanpa scrcpy, versi lama, atau tanpa server ada penjelasan", async () => {
    expect((await find([], undefined)).problem).toContain("brew install scrcpy");
    const old = await find(full, "scrcpy 3.3.1");
    expect(old.version).toBe("3.3.1");
    expect(old.problem).toContain("brew upgrade scrcpy");
    expect((await find(full.slice(0, 3), "scrcpy 5.1")).problem).toContain("scrcpy-server");
    expect((await find(full.slice(2), "scrcpy 5.1")).problem).toContain("adb tidak ditemukan");
    expect(parseScrcpyVersion("bukan")).toBeUndefined();
  });
});

describe("kebijakan kualitas", () => {
  test("pilihan, bawaan per jenis, dan urutan turun", () => {
    expect(parseQualityChoice(null)).toBe("otomatis");
    expect(parseQualityChoice("toString")).toBeUndefined();
    expect(initialQuality("otomatis", "emulator")).toBe("seimbang");
    expect(initialQuality("otomatis", "fisik")).toBe("tajam");
    expect(initialQuality("lancar", "fisik")).toBe("lancar");
    expect(lowerQuality("tajam")).toBe("seimbang");
    expect(lowerQuality("lancar")).toBeUndefined();
  });

  const feed = (detector: SlowFrameDetector, gaps: number[]) => {
    let pts = 0;
    detector.add(pts);
    return gaps.map((gap) => detector.add((pts += gap)));
  };
  const fill = (count: number, gap: number) => Array<number>(count).fill(gap);

  test("butuh 120 bingkai bergerak dan p95 di atas 50 ms", () => {
    expect(feed(new SlowFrameDetector(), fill(119, 60_000)).includes(true)).toBe(false);
    expect(feed(new SlowFrameDetector(), fill(120, 60_000)).at(-1)).toBe(true);
    // 6 dari 120 lambat: p95 masih cepat; 7 sudah lewat.
    expect(feed(new SlowFrameDetector(), [...fill(6, 60_000), ...fill(114, 16_000)]).at(-1)).toBe(false);
    expect(feed(new SlowFrameDetector(), [...fill(7, 60_000), ...fill(113, 16_000)]).at(-1)).toBe(true);
  });

  test("ulangan bingkai sekitar 100 ms saat layar diam tidak dihitung", () => {
    for (const gap of [90_000, 100_000, 116_000]) {
      expect(feed(new SlowFrameDetector(), fill(300, gap)).includes(true)).toBe(false);
    }
  });

  test("layar diam mengosongkan jendela; satu jeda panjang tidak", () => {
    const busy = [...fill(100, 16_000), ...fill(6, 60_000)];
    const rest = [...fill(1, 60_000), ...fill(20, 16_000)];
    expect(feed(new SlowFrameDetector(), [...busy, 100_000, ...rest]).at(-1)).toBe(true);
    expect(feed(new SlowFrameDetector(), [...busy, ...fill(3, 100_000), ...rest]).includes(true)).toBe(false);
  });

  test("jeda layar diam diabaikan, jendela bergeser, dan bisa diatur ulang", () => {
    const detector = new SlowFrameDetector();
    expect(feed(detector, fill(300, 500_000)).includes(true)).toBe(false);
    detector.reset();
    feed(detector, [...fill(6, 60_000), ...fill(114, 16_000)]);
    let pts = 10_000_000;
    detector.add(pts);
    for (let i = 0; i < 120; i++) expect(detector.add((pts += 16_000))).toBe(false);
  });
});
