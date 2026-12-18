import { Elysia } from "elysia";

/**
 * Statistik proses server untuk tab Kinerja: cadangan bila cangkang desktop
 * tidak punya perintah `desktop_stats` (Tauri Windows, peramban, PWA).
 * Bentuknya sama dengan balasan jembatan, hanya berisi entri `server`.
 */
export interface ServerProcessStat {
  role: "server";
  pid: number;
  memoryMb: number;
  /** Persen satu inti (bisa lebih dari 100); `null` pada sampel pertama. */
  cpuPercent: number | null;
  memorySource: "rss";
}

export interface SystemStatsResponse {
  processes: ServerProcessStat[];
}

/** Sumber angka proses; disuntik di tes. */
export interface ProcessProbe {
  pid: number;
  /** Resident set size dalam byte. */
  rss(): number;
  /** Waktu CPU kumulatif dalam mikrodetik. */
  cpuUsage(): { user: number; system: number };
  /** Jam monoton dalam milidetik. */
  now(): number;
}

const defaultProbe: ProcessProbe = {
  pid: process.pid,
  rss: () => process.memoryUsage().rss,
  cpuUsage: () => process.cpuUsage(),
  now: () => performance.now(),
};

const BYTES_PER_MB = 1024 * 1024;

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

/**
 * Pembuat sampel: menyimpan sampel CPU sebelumnya, lalu menghitung persen
 * dari selisih `cpuUsage()` dibagi selisih waktu dinding. Sampel yang tidak
 * maju atau mundur menghasilkan `null`.
 */
export function createServerStatsSampler(
  probe: ProcessProbe = defaultProbe,
): () => SystemStatsResponse {
  let previous: { cpuMicros: number; wallMs: number } | undefined;
  return () => {
    const usage = probe.cpuUsage();
    const current = { cpuMicros: usage.user + usage.system, wallMs: probe.now() };
    let cpuPercent: number | null = null;
    if (previous !== undefined) {
      const cpu = current.cpuMicros - previous.cpuMicros;
      const wallMicros = (current.wallMs - previous.wallMs) * 1000;
      if (wallMicros > 0 && cpu >= 0) {
        const value = (cpu / wallMicros) * 100;
        if (Number.isFinite(value)) cpuPercent = round1(value);
      }
    }
    previous = current;
    const rss = probe.rss();
    return {
      processes: [
        {
          role: "server",
          pid: probe.pid,
          memoryMb: round1(Math.max(0, rss) / BYTES_PER_MB),
          cpuPercent,
          memorySource: "rss",
        },
      ],
    };
  };
}

export interface SystemRoutesOptions {
  probe?: ProcessProbe;
}

/** `GET /api/system/stats`; autentikasi mengikuti penjaga global seperti rute lain. */
export function systemRoutes(options: SystemRoutesOptions = {}): Elysia {
  const sample = createServerStatsSampler(options.probe);
  const plugin = new Elysia({ name: "jejak-system-routes" }).get("/api/system/stats", () =>
    sample(),
  );
  return plugin as unknown as Elysia;
}
