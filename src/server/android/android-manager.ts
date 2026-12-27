/** Perangkat, AVD, emulator milik Jejak, tangkapan layar, dan slot sesi. */

import {
  parseAvdList,
  parseDevices,
  realSystem,
  text,
  type AdbDevice,
  type AndroidSystem,
  type ChildHandle,
  type DeviceState,
} from "./adb";
import { findAndroidTools, type AndroidTools } from "./android-tools";
import type { DeviceKind, QualityLevel } from "./quality";
import { jarPathFor, startScrcpySession, type ScrcpySession, type SessionHandlers } from "./scrcpy-session";

export const MAX_SESSIONS = 4;
const EMULATOR_PORT_MIN = 5582;
const EMULATOR_PORT_MAX = 5680;
const AVD_CACHE_MS = 5000;

export type AndroidErrorCode =
  | "tidak-valid"
  | "tidak-ditemukan"
  | "belum-diizinkan"
  | "konflik"
  | "batas"
  | "gagal";

export class AndroidError extends Error {
  constructor(
    message: string,
    readonly code: AndroidErrorCode,
  ) {
    super(message);
    this.name = "AndroidError";
  }
}

export interface AndroidDevice {
  serial: string;
  name: string;
  kind: DeviceKind;
  state: DeviceState;
  avd?: string;
  /** Hanya perangkat fisik yang mengaku tablet. */
  tablet?: true;
  owned: boolean;
}

/** Nama dagang bila pabrikan mengisinya; `model` sering hanya kode ("2405CRPFDG"). */
const LABEL_COMMAND =
  "getprop ro.product.marketname; getprop ro.config.marketing_name; echo; getprop ro.build.characteristics";

export interface AndroidOverview {
  tools: { adb: boolean; scrcpy: string | null; emulator: boolean; problem?: string };
  devices: AndroidDevice[];
  avds: Array<{ name: string; serial?: string }>;
}

export interface AndroidManagerOptions {
  env?: Record<string, string | undefined>;
  system?: AndroidSystem;
  tools?: () => Promise<AndroidTools>;
  /** Jeda dan batas sambung sesi; diperpendek di tes. */
  retryMs?: number;
  connectTimeoutMs?: number;
}

interface OwnedEmulator {
  avd: string;
  child: ChildHandle;
}

export class AndroidManager {
  private readonly system: AndroidSystem;
  private readonly findTools: () => Promise<AndroidTools>;
  private readonly owned = new Map<string, OwnedEmulator>();
  private readonly avdNames = new Map<string, string>();
  private readonly labels = new Map<string, { name?: string; tablet: boolean }>();
  private readonly booted = new Set<string>();
  /** Rotasi yang diubah tombol Putar, per serial. */
  private readonly rotations = new Map<string, { before: string; turned: boolean }>();
  /** Jar yang sudah dikirim, per serial. */
  private readonly pushed = new Map<string, Promise<void>>();
  private readonly slots = new Set<(reason: string) => void>();
  private avdCache: { at: number; names: string[] } | undefined;
  private versionCache: { path: string; output: string } | undefined;
  private adbPath: string | undefined;
  private starting: Promise<unknown> = Promise.resolve();
  private closed = false;

  constructor(private readonly options: AndroidManagerOptions = {}) {
    this.system = options.system ?? realSystem;
    this.findTools =
      options.tools ??
      (() =>
        findAndroidTools({
          ...(options.env === undefined ? {} : { env: options.env }),
          version: async (scrcpy) => {
            if (this.versionCache?.path === scrcpy) return this.versionCache.output;
            const result = await this.system.exec([scrcpy, "--version"]);
            if (result.code !== 0) return undefined;
            this.versionCache = { path: scrcpy, output: text(result) };
            return this.versionCache.output;
          },
        }));
  }

  private async tools(): Promise<AndroidTools> {
    const tools = await this.findTools();
    this.adbPath = tools.adb;
    return tools;
  }

  private async adbDevices(adb: string): Promise<AdbDevice[]> {
    const result = await this.system.exec([adb, "devices", "-l"]);
    return result.code === 0 ? parseDevices(text(result)) : [];
  }

  private async avdList(emulator: string): Promise<string[]> {
    if (this.avdCache !== undefined && Date.now() - this.avdCache.at < AVD_CACHE_MS) return this.avdCache.names;
    const result = await this.system.exec([emulator, "-list-avds"]);
    const names = result.code === 0 ? parseAvdList(text(result)) : [];
    this.avdCache = { at: Date.now(), names };
    return names;
  }

  private async avdOf(adb: string, serial: string): Promise<string | undefined> {
    const known = this.owned.get(serial)?.avd ?? this.avdNames.get(serial);
    if (known !== undefined) return known;
    const result = await this.system.exec([adb, "-s", serial, "emu", "avd", "name"], 3000);
    const name = result.code === 0 ? parseAvdList(text(result))[0] : undefined;
    if (name !== undefined && name !== "OK") this.avdNames.set(serial, name);
    return this.avdNames.get(serial);
  }

  private async labelOf(adb: string, serial: string): Promise<{ name?: string; tablet: boolean }> {
    const known = this.labels.get(serial);
    if (known !== undefined) return known;
    const result = await this.system.exec([adb, "-s", serial, "shell", LABEL_COMMAND], 3000);
    if (result.code !== 0) return { tablet: false };
    const lines = text(result).trimEnd().split("\n").map((line) => line.trim());
    const traits = (lines.pop() ?? "").split(",");
    const name = lines.find((line) => line !== "")?.slice(0, 80);
    const label = { ...(name === undefined ? {} : { name }), tablet: traits.includes("tablet") };
    this.labels.set(serial, label);
    return label;
  }

  /** Emulator milik Jejak baru "siap" sesudah Android selesai boot. */
  private async stillBooting(adb: string, serial: string): Promise<boolean> {
    if (!this.owned.has(serial) || this.booted.has(serial)) return false;
    const result = await this.system.exec([adb, "-s", serial, "shell", "getprop", "sys.boot_completed"], 3000);
    if (result.code !== 0 || text(result).trim() !== "1") return true;
    this.booted.add(serial);
    return false;
  }

  private async describe(adb: string, device: AdbDevice): Promise<AndroidDevice> {
    const ready = device.state === "siap";
    const avd = device.kind === "emulator" && ready ? await this.avdOf(adb, device.serial) : undefined;
    const known = avd ?? this.owned.get(device.serial)?.avd;
    const label = device.kind === "fisik" && ready ? await this.labelOf(adb, device.serial) : undefined;
    return {
      serial: device.serial,
      name: known?.replaceAll("_", " ") ?? label?.name ?? device.model ?? device.serial,
      kind: device.kind,
      state: ready && (await this.stillBooting(adb, device.serial)) ? "offline" : device.state,
      ...(known === undefined ? {} : { avd: known }),
      ...(label?.tablet === true ? { tablet: true as const } : {}),
      owned: this.owned.has(device.serial),
    };
  }

  async overview(): Promise<AndroidOverview> {
    const tools = await this.tools();
    const { adb, emulator } = tools;
    const [listed, avds] = await Promise.all([
      adb === undefined ? [] : this.adbDevices(adb),
      emulator === undefined ? [] : this.avdList(emulator),
    ]);
    // Emulator yang hilang dari daftar tak boleh mewariskan namanya.
    for (const serial of this.avdNames.keys()) {
      if (!listed.some((device) => device.serial === serial)) this.avdNames.delete(serial);
    }
    for (const serial of this.labels.keys()) {
      if (!listed.some((device) => device.serial === serial)) this.labels.delete(serial);
    }
    const devices = adb === undefined ? [] : await Promise.all(listed.map((device) => this.describe(adb, device)));
    return {
      tools: {
        adb: adb !== undefined,
        scrcpy: tools.version ?? null,
        emulator: emulator !== undefined,
        ...(tools.problem === undefined ? {} : { problem: tools.problem }),
      },
      devices,
      avds: avds.map((name) => {
        const serial =
          devices.find((device) => device.avd === name)?.serial ??
          [...this.owned].find(([, entry]) => entry.avd === name)?.[0];
        return { name, ...(serial === undefined ? {} : { serial }) };
      }),
    };
  }

  /** Perangkat harus tercantum di `adb devices` dan siap. */
  async requireDevice(serial: string): Promise<AndroidDevice> {
    const { adb } = await this.tools();
    if (adb === undefined) throw new AndroidError("adb tidak ditemukan.", "gagal");
    const device = (await this.adbDevices(adb)).find((entry) => entry.serial === serial);
    if (device === undefined) throw new AndroidError("Perangkat tidak ditemukan.", "tidak-ditemukan");
    if (device.state === "belum-diizinkan") {
      throw new AndroidError("Buka kunci HP lalu izinkan USB debugging.", "belum-diizinkan");
    }
    if (device.state !== "siap") throw new AndroidError("Perangkat sedang offline.", "konflik");
    return this.describe(adb, device);
  }

  /** Start diurutkan supaya dua permintaan tak memakai port yang sama. */
  startAvd(name: string): Promise<string> {
    const run = this.starting.then(() => this.launch(name));
    this.starting = run.catch(() => undefined);
    return run;
  }

  private async launch(name: string): Promise<string> {
    const { emulator } = await this.tools();
    if (emulator === undefined) throw new AndroidError("Emulator Android tidak ditemukan.", "gagal");
    this.avdCache = undefined;
    if (!(await this.avdList(emulator)).includes(name)) {
      throw new AndroidError("AVD tidak ditemukan.", "tidak-ditemukan");
    }
    const overview = await this.overview();
    if (overview.avds.some((avd) => avd.name === name && avd.serial !== undefined)) {
      throw new AndroidError("AVD itu sudah berjalan.", "konflik");
    }
    let port = EMULATOR_PORT_MIN;
    for (; port <= EMULATOR_PORT_MAX; port += 2) {
      const serial = `emulator-${port}`;
      if (this.owned.has(serial) || overview.devices.some((device) => device.serial === serial)) continue;
      if ((await this.system.isPortFree(port)) && (await this.system.isPortFree(port + 1))) break;
    }
    if (port > EMULATOR_PORT_MAX) throw new AndroidError("Tidak ada port emulator yang kosong.", "batas");
    if (this.closed) throw new AndroidError("Fitur Android dimatikan.", "konflik");

    const serial = `emulator-${port}`;
    const child = this.system.spawn([
      emulator, "-avd", name, "-port", String(port),
      "-no-window", "-no-audio", "-no-boot-anim", "-gpu", "host",
    ]);
    const entry: OwnedEmulator = { avd: name, child };
    this.avdNames.delete(serial);
    this.booted.delete(serial);
    this.pushed.delete(serial);
    this.owned.set(serial, entry);
    void child.exited.then(() => {
      if (this.owned.get(serial) !== entry) return;
      this.owned.delete(serial);
      this.booted.delete(serial);
      this.pushed.delete(serial);
    });
    return serial;
  }

  /** Hanya emulator milik Jejak yang boleh dimatikan. */
  async stopAvd(serial: string): Promise<void> {
    const entry = this.owned.get(serial);
    if (entry === undefined) {
      throw new AndroidError("Emulator itu tidak dinyalakan oleh Jejak.", "konflik");
    }
    const adb = this.adbPath ?? (await this.tools()).adb;
    const result = adb === undefined ? undefined : await this.system.exec([adb, "-s", serial, "emu", "kill"]);
    // Saat masih boot konsol belum menjawab: matikan prosesnya langsung.
    if (result === undefined || result.code !== 0 || !this.booted.has(serial)) entry.child.kill();
    this.owned.delete(serial);
    this.booted.delete(serial);
    this.avdNames.delete(serial);
    this.pushed.delete(serial);
  }

  async screenshot(serial: string): Promise<Uint8Array> {
    await this.requireDevice(serial);
    const result = await this.system.exec([this.adbPath!, "-s", serial, "exec-out", "screencap", "-p"], 20_000);
    // Perangkat multi-layar bisa mencetak peringatan sebelum PNG.
    const start = Buffer.from(result.stdout).indexOf("\x89PNG", 0, "latin1");
    if (result.code !== 0 || start < 0) throw new AndroidError("Tangkapan layar gagal.", "gagal");
    return result.stdout.subarray(start);
  }

  /**
   * Putar layar dengan mengunci arahnya; perintah putar scrcpy langsung
   * dibatalkan Android bila rotasi otomatis menyala. `false` bila perangkat
   * tak mengenal perintahnya.
   */
  async rotate(serial: string): Promise<boolean> {
    const run = [this.adbPath!, "-s", serial, "shell", "cmd", "window", "user-rotation"];
    let state = this.rotations.get(serial);
    if (state === undefined) {
      const result = await this.system.exec(run, 3000);
      const before = text(result).trim();
      if (result.code !== 0 || !/^(free|lock [0-3])$/.test(before)) return false;
      state = { before, turned: before === "lock 1" || before === "lock 3" };
      this.rotations.set(serial, state);
    }
    state.turned = !state.turned;
    return (await this.system.exec([...run, "lock", state.turned ? "1" : "0"], 3000)).code === 0;
  }

  /** Kembalikan pengaturan rotasi seperti sebelum tombol Putar dipakai. */
  async restoreRotation(serial: string): Promise<void> {
    const command = this.restoreCommand(serial);
    this.rotations.delete(serial);
    if (command !== undefined) await this.system.exec(command, 3000);
  }

  private restoreCommand(serial: string): string[] | undefined {
    const before = this.rotations.get(serial)?.before;
    if (before === undefined || this.adbPath === undefined) return undefined;
    return [this.adbPath, "-s", serial, "shell", "cmd", "window", "user-rotation", ...before.split(" ")];
  }

  /** Pesan satu slot sesi; `shutdown` dipanggil saat manajer ditutup. */
  acquireSlot(shutdown: (reason: string) => void): () => void {
    if (this.closed) throw new AndroidError("Fitur Android dimatikan.", "konflik");
    if (this.slots.size >= MAX_SESSIONS) {
      throw new AndroidError(`Sudah ada ${MAX_SESSIONS} sesi Android yang berjalan.`, "batas");
    }
    this.slots.add(shutdown);
    return () => {
      this.slots.delete(shutdown);
    };
  }

  private push(adb: string, serial: string, server: string, jarPath: string): Promise<void> {
    let pending = this.pushed.get(serial);
    if (pending === undefined) {
      pending = this.system.exec([adb, "-s", serial, "push", server, jarPath], 30_000).then((result) => {
        if (result.code !== 0) throw new AndroidError("Gagal mengirim server ke perangkat.", "gagal");
      });
      this.pushed.set(serial, pending);
      pending.catch(() => this.pushed.delete(serial));
    }
    return pending;
  }

  async openSession(serial: string, quality: QualityLevel, handlers: SessionHandlers): Promise<ScrcpySession> {
    const tools = await this.tools();
    const { adb, server, version } = tools;
    if (tools.problem !== undefined || adb === undefined || server === undefined || version === undefined) {
      throw new AndroidError(tools.problem ?? "scrcpy belum siap.", "gagal");
    }
    const jarPath = jarPathFor(version);
    await this.push(adb, serial, server, jarPath);
    try {
      return await startScrcpySession({
        system: this.system,
        adb,
        serial,
        version,
        quality,
        jarPath,
        handlers,
        ...(this.options.retryMs === undefined ? {} : { retryMs: this.options.retryMs }),
        ...(this.options.connectTimeoutMs === undefined ? {} : { connectTimeoutMs: this.options.connectTimeoutMs }),
      });
    } catch (error) {
      // Jar bisa sudah hilang (perangkat dihapus datanya): kirim lagi nanti.
      this.pushed.delete(serial);
      throw new AndroidError(error instanceof Error ? error.message : "Sesi gagal dimulai.", "gagal");
    }
  }

  private cleanupCommands(): string[][] {
    const adb = this.adbPath;
    if (adb === undefined) return [];
    const version = this.versionCache === undefined ? undefined : /scrcpy v?([\d.]+)/.exec(this.versionCache.output)?.[1];
    const jars = version === undefined ? "/data/local/tmp/jejak-scrcpy-*.jar" : jarPathFor(version);
    return [
      ...[...this.rotations.keys()]
        .map((serial) => this.restoreCommand(serial))
        .filter((command) => command !== undefined),
      // Emulator milik sendiri akan dimatikan; tak perlu dibersihkan dulu.
      ...[...this.pushed.keys()]
        .filter((serial) => !this.owned.has(serial))
        .map((serial) => [adb, "-s", serial, "shell", "rm", "-f", jars]),
      ...[...this.owned.keys()].map((serial) => [adb, "-s", serial, "emu", "kill"]),
    ];
  }

  private endSessions(): void {
    this.closed = true;
    for (const shutdown of [...this.slots]) shutdown("Fitur Android dimatikan.");
    this.slots.clear();
  }

  /** Tutup semua sesi, bersihkan jar, dan matikan emulator milik Jejak. */
  async close(): Promise<void> {
    this.endSessions();
    const owned = [...this.owned.values()];
    const commands = this.cleanupCommands();
    this.pushed.clear();
    await Promise.all(commands.map((command) => this.system.exec(command, 5000)));
    await Promise.all(
      owned.map(async ({ child }) => {
        const exited = await Promise.race([child.exited.then(() => true), Bun.sleep(5000).then(() => false)]);
        if (!exited) child.kill();
      }),
    );
    this.owned.clear();
  }

  /** Jalur keluar proses: serba sinkron. */
  shutdownSync(): void {
    this.endSessions();
    for (const command of this.cleanupCommands()) this.system.execSync(command);
    this.pushed.clear();
    this.owned.clear();
  }
}
