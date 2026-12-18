import type { DesktopBridge } from "./desktop";

/**
 * Data tab Kinerja: pemakaian memori dan CPU proses Jejak.
 *
 * Sumber utama adalah perintah jembatan `desktop_stats` di cangkang Swift
 * macOS (memori footprint untuk cangkang, server, dan tampilan web). Bila
 * jembatan tidak ada atau menolak perintahnya (Tauri Windows, peramban, PWA),
 * dipakai `GET /api/system/stats` yang hanya berisi proses server (RSS).
 */

export type PerfRole = "shell" | "server" | "web";
export type PerfMemorySource = "footprint" | "rss";
export type PerfSourceKind = "desktop" | "server";

export interface PerfProcess {
  role: PerfRole;
  pid: number;
  memoryMb: number;
  /** Persen satu inti (bisa lebih dari 100); `null` bila belum bisa dihitung. */
  cpuPercent: number | null;
  memorySource: PerfMemorySource;
}

export interface PerfSnapshot {
  /** Waktu sampel, epoch milidetik. */
  at: number;
  source: PerfSourceKind;
  processes: PerfProcess[];
}

/** Satu sampel tiap 5 detik, maksimal 720 sampel (1 jam). */
export const PERF_INTERVAL_MS = 5000;
export const PERF_HISTORY_MAX = 720;
/** Memori Tampilan (web) di atas batas ini memunculkan saran muat ulang. */
export const PERF_WEB_WARN_MB = 600;

export const PERF_ROLES: readonly PerfRole[] = ["shell", "server", "web"];

export const PERF_ROLE_LABELS: Record<PerfRole, string> = {
  shell: "Cangkang",
  server: "Server",
  web: "Tampilan",
};

/** Perintah jembatan; hanya ada di cangkang Swift macOS. */
export const DESKTOP_STATS_COMMAND = "desktop_stats";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isRole(value: unknown): value is PerfRole {
  return typeof value === "string" && (PERF_ROLES as readonly string[]).includes(value);
}

function finiteNonNegative(value: unknown): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return undefined;
  return value;
}

/**
 * Urai balasan `desktop_stats` atau `/api/system/stats`. Entri dengan role
 * tak dikenal, pid tak sah, atau memori negatif/NaN dibuang; CPU yang tak sah
 * menjadi `null`. Role ganda: yang pertama dipakai. `undefined` bila
 * bentuknya bukan `{ processes: [...] }`.
 */
export function parsePerfStats(
  raw: unknown,
  fallbackSource: PerfMemorySource,
): PerfProcess[] | undefined {
  if (!isRecord(raw) || !Array.isArray(raw.processes)) return undefined;
  const byRole = new Map<PerfRole, PerfProcess>();
  for (const item of raw.processes) {
    if (!isRecord(item) || !isRole(item.role) || byRole.has(item.role)) continue;
    const pid = item.pid;
    if (typeof pid !== "number" || !Number.isInteger(pid) || pid <= 0) continue;
    const memoryMb = finiteNonNegative(item.memoryMb);
    if (memoryMb === undefined) continue;
    const cpuPercent = finiteNonNegative(item.cpuPercent) ?? null;
    const memorySource =
      item.memorySource === "footprint" || item.memorySource === "rss"
        ? item.memorySource
        : fallbackSource;
    byRole.set(item.role, { role: item.role, pid, memoryMb, cpuPercent, memorySource });
  }
  return PERF_ROLES.flatMap((role) => {
    const entry = byRole.get(role);
    return entry === undefined ? [] : [entry];
  });
}

/** Jumlah memori dan CPU; CPU `null` bila tak satu pun proses punya angka. */
export function perfTotal(processes: readonly PerfProcess[]): {
  memoryMb: number;
  cpuPercent: number | null;
} {
  let memoryMb = 0;
  let cpuPercent: number | null = null;
  for (const entry of processes) {
    memoryMb += entry.memoryMb;
    if (entry.cpuPercent !== null) cpuPercent = (cpuPercent ?? 0) + entry.cpuPercent;
  }
  return {
    memoryMb: Math.round(memoryMb * 10) / 10,
    cpuPercent: cpuPercent === null ? null : Math.round(cpuPercent * 10) / 10,
  };
}

/** Teks kecil sumber data. */
export function perfSourceLabel(processes: readonly PerfProcess[]): string {
  const sources = new Set(processes.map((entry) => entry.memorySource));
  if (sources.has("footprint")) return "footprint macOS";
  if (sources.has("rss")) return "RSS server";
  return "";
}

/** True bila memori Tampilan melewati batas saran muat ulang. */
export function webMemoryHigh(processes: readonly PerfProcess[]): boolean {
  const web = processes.find((entry) => entry.role === "web");
  return web !== undefined && web.memoryMb > PERF_WEB_WARN_MB;
}

function decimal1(value: number): string {
  return value.toFixed(1).replace(".", ",");
}

/** Memori dengan koma desimal, mis. `245,1 MB`. */
export function formatMb(value: number): string {
  return `${decimal1(value)} MB`;
}

/** CPU dengan koma desimal; `–` bila belum ada angka. */
export function formatCpu(value: number | null): string {
  return value === null ? "–" : `${decimal1(value)}%`;
}

// --- Riwayat ring -----------------------------------------------------------

/** Riwayat berkapasitas tetap; sampel tertua dibuang lebih dulu. */
export class PerfHistory {
  private readonly items: (PerfSnapshot | undefined)[];
  private start = 0;
  private count = 0;
  private readonly listeners = new Set<() => void>();

  constructor(readonly capacity: number = PERF_HISTORY_MAX) {
    this.items = new Array<PerfSnapshot | undefined>(Math.max(1, capacity));
  }

  push(snapshot: PerfSnapshot): void {
    const size = this.items.length;
    if (this.count < size) {
      this.items[(this.start + this.count) % size] = snapshot;
      this.count += 1;
    } else {
      this.items[this.start] = snapshot;
      this.start = (this.start + 1) % size;
    }
    for (const listener of this.listeners) listener();
  }

  /** Sampel dari yang tertua ke yang terbaru. */
  samples(): PerfSnapshot[] {
    const out: PerfSnapshot[] = [];
    for (let i = 0; i < this.count; i += 1) {
      const item = this.items[(this.start + i) % this.items.length];
      if (item !== undefined) out.push(item);
    }
    return out;
  }

  latest(): PerfSnapshot | undefined {
    if (this.count === 0) return undefined;
    return this.items[(this.start + this.count - 1) % this.items.length];
  }

  get length(): number {
    return this.count;
  }

  clear(): void {
    this.items.fill(undefined);
    this.start = 0;
    this.count = 0;
    for (const listener of this.listeners) listener();
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}

/** Riwayat bersama selama halaman hidup; tetap ada saat tab ditutup lalu dibuka. */
export const perfHistory = new PerfHistory();

// --- Pemilihan sumber ---------------------------------------------------------

export interface PerfSourceDeps {
  /** Jembatan desktop bila ada (`desktopBridge()`). */
  bridge?: DesktopBridge;
  /** Ambil `GET /api/system/stats` (mentah). */
  fetchServer: () => Promise<unknown>;
  now?: () => number;
}

export interface PerfSource {
  sample(): Promise<PerfSnapshot>;
  /** Sumber yang sudah dipilih; `undefined` sebelum sampel pertama. */
  kind(): PerfSourceKind | undefined;
}

/**
 * Bila jembatan ada, `desktop_stats` dicoba sekali. Bila ditolak, gagal, atau
 * balasannya tak dikenal, endpoint server dipakai untuk seterusnya.
 */
export function createPerfSource(deps: PerfSourceDeps): PerfSource {
  const now = deps.now ?? Date.now;
  let chosen: PerfSourceKind | undefined = deps.bridge === undefined ? "server" : undefined;

  async function fromServer(): Promise<PerfSnapshot> {
    const processes = parsePerfStats(await deps.fetchServer(), "rss");
    if (processes === undefined) throw new Error("Balasan statistik server tidak dikenal.");
    return { at: now(), source: "server", processes };
  }

  async function fromDesktop(bridge: DesktopBridge): Promise<PerfSnapshot> {
    const processes = parsePerfStats(await bridge.invoke<unknown>(DESKTOP_STATS_COMMAND), "footprint");
    if (processes === undefined) throw new Error("Balasan desktop_stats tidak dikenal.");
    return { at: now(), source: "desktop", processes };
  }

  return {
    async sample(): Promise<PerfSnapshot> {
      const bridge = deps.bridge;
      if (chosen === "server" || bridge === undefined) return fromServer();
      if (chosen === "desktop") return fromDesktop(bridge);
      try {
        const snapshot = await fromDesktop(bridge);
        chosen = "desktop";
        return snapshot;
      } catch {
        chosen = "server";
        return fromServer();
      }
    },
    kind: () => chosen,
  };
}

// --- Polling -----------------------------------------------------------------

export interface PerfTimers {
  set(fn: () => void, ms: number): unknown;
  clear(handle: unknown): void;
}

/** Bagian `document` yang dipakai; disuntik di tes. */
export interface PerfVisibility {
  readonly visibilityState?: string;
  addEventListener(type: "visibilitychange", fn: () => void): void;
  removeEventListener(type: "visibilitychange", fn: () => void): void;
}

export interface PerfPollingOptions {
  sample: () => Promise<PerfSnapshot>;
  onSample: (snapshot: PerfSnapshot) => void;
  onError?: (error: unknown) => void;
  intervalMs?: number;
  visibility?: PerfVisibility;
  timers?: PerfTimers;
}

const defaultTimers: PerfTimers = {
  set: (fn, ms) => setTimeout(fn, ms),
  clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

/**
 * Ambil sampel segera lalu tiap `intervalMs`, hanya selama halaman terlihat.
 * Saat halaman tersembunyi jadwal berhenti; saat terlihat lagi sampel diambil
 * segera. Mengembalikan fungsi penghenti.
 */
export function startPerfPolling(options: PerfPollingOptions): () => void {
  const interval = options.intervalMs ?? PERF_INTERVAL_MS;
  const timers = options.timers ?? defaultTimers;
  const visibility = options.visibility;
  let handle: unknown;
  let stopped = false;
  let running = false;

  const visible = (): boolean =>
    visibility === undefined || visibility.visibilityState !== "hidden";

  const cancel = (): void => {
    if (handle !== undefined) timers.clear(handle);
    handle = undefined;
  };

  const schedule = (): void => {
    cancel();
    if (stopped || !visible()) return;
    handle = timers.set(() => {
      handle = undefined;
      void tick();
    }, interval);
  };

  const tick = async (): Promise<void> => {
    if (stopped || running || !visible()) return;
    running = true;
    try {
      const snapshot = await options.sample();
      if (!stopped) options.onSample(snapshot);
    } catch (error) {
      if (!stopped) options.onError?.(error);
    } finally {
      running = false;
      schedule();
    }
  };

  const onVisibility = (): void => {
    if (visible()) {
      if (handle === undefined && !running) void tick();
    } else {
      cancel();
    }
  };

  visibility?.addEventListener("visibilitychange", onVisibility);
  void tick();
  return () => {
    stopped = true;
    cancel();
    visibility?.removeEventListener("visibilitychange", onVisibility);
  };
}

// --- Grafik --------------------------------------------------------------------

export interface PerfChartSeries {
  role: PerfRole;
  /** Atribut `points` untuk `<polyline>`. */
  points: string;
}

export interface PerfChart {
  width: number;
  height: number;
  /** Memori terbesar selama riwayat (MB); 0 bila kosong. */
  maxMb: number;
  series: PerfChartSeries[];
}

/**
 * Garis memori per proses. Sumbu X mengikuti urutan sampel (kiri tertua),
 * sumbu Y dari 0 sampai memori terbesar. Proses yang hilang di sebuah sampel
 * memutus garis tanpa titik palsu (titik itu dilewati).
 */
export function buildPerfChart(
  samples: readonly PerfSnapshot[],
  width: number,
  height: number,
  headroom = 1,
): PerfChart {
  let maxMb = 0;
  for (const snapshot of samples) {
    for (const entry of snapshot.processes) maxMb = Math.max(maxMb, entry.memoryMb);
  }
  // Ruang atas (mis. 1.1) supaya garis di puncak tidak menempel tepi grafik.
  const top = (maxMb > 0 ? maxMb : 1) * Math.max(1, headroom);
  const steps = Math.max(1, samples.length - 1);
  const series: PerfChartSeries[] = [];
  for (const role of PERF_ROLES) {
    const points: string[] = [];
    samples.forEach((snapshot, index) => {
      const entry = snapshot.processes.find((item) => item.role === role);
      if (entry === undefined) return;
      const x = samples.length === 1 ? width : (index / steps) * width;
      const y = height - (entry.memoryMb / top) * height;
      points.push(`${round2(x)},${round2(y)}`);
    });
    if (points.length > 0) series.push({ role, points: points.join(" ") });
  }
  return { width, height, maxMb, series };
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}
