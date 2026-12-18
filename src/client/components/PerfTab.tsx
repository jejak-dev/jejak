import { useEffect, useMemo, useState } from "preact/hooks";
import type { ApiClient } from "../lib/api";
import { desktopBridge, type DesktopBridge } from "../lib/desktop";
import {
  PERF_ROLE_LABELS,
  PERF_WEB_WARN_MB,
  buildPerfChart,
  createPerfSource,
  formatCpu,
  formatMb,
  perfHistory,
  perfSourceLabel,
  perfTotal,
  startPerfPolling,
  webMemoryHigh,
  type PerfHistory,
  type PerfSnapshot,
  type PerfTimers,
  type PerfVisibility,
} from "../lib/perf-stats";

export interface PerfTabProps {
  api: Pick<ApiClient, "getSystemStats">;
  /** Panel terbuka; polling hanya berjalan selama true. */
  active: boolean;
  /** Jembatan desktop; bawaan `desktopBridge()`. `null` memaksa tanpa jembatan. */
  bridge?: DesktopBridge | null;
  /** Riwayat; bawaan riwayat bersama halaman. */
  history?: PerfHistory;
  /** Sumber `visibilityState`; bawaan `document`. */
  visibility?: PerfVisibility;
  timers?: PerfTimers;
  /** Aksi tombol "Muat ulang tampilan"; bawaan `location.reload()`. */
  onReload?: () => void;
}

const CHART_WIDTH = 300;
const CHART_HEIGHT = 80;
/** Ruang 10% di atas puncak supaya garis tertinggi tidak menempel tepi grafik. */
const CHART_HEADROOM = 1.1;

function defaultVisibility(): PerfVisibility | undefined {
  return typeof document === "undefined" ? undefined : (document as unknown as PerfVisibility);
}

function errorText(error: unknown): string {
  if (error instanceof Error && error.message !== "") return error.message;
  const text = String(error);
  return text === "" ? "kesalahan tak dikenal" : text;
}

/** Rentang riwayat yang tampil di grafik, mis. "12 menit terakhir". */
function spanText(samples: readonly PerfSnapshot[]): string {
  const first = samples[0];
  const last = samples.at(-1);
  if (first === undefined || last === undefined || samples.length < 2) return "";
  const minutes = Math.round((last.at - first.at) / 60_000);
  return minutes < 1 ? "kurang dari 1 menit terakhir" : `${minutes} menit terakhir`;
}

function useHistory(history: PerfHistory): PerfSnapshot[] {
  const [samples, setSamples] = useState(() => history.samples());
  useEffect(() => {
    setSamples(history.samples());
    return history.subscribe(() => setSamples(history.samples()));
  }, [history]);
  return samples;
}

/**
 * Tab Kinerja: memori dan CPU proses Jejak (cangkang, server, tampilan web),
 * dengan grafik memori selama riwayat. Polling berjalan hanya selama tab ini
 * terbuka dan halaman terlihat.
 */
export function PerfTab({
  api,
  active,
  bridge,
  history = perfHistory,
  visibility,
  timers,
  onReload,
}: PerfTabProps) {
  const samples = useHistory(history);
  const [error, setError] = useState<string | undefined>(undefined);
  const source = useMemo(
    () =>
      createPerfSource({
        ...(bridge === null ? {} : { bridge: bridge ?? desktopBridge() }),
        fetchServer: () => api.getSystemStats(),
      }),
    [api, bridge],
  );

  useEffect(() => {
    if (!active) return undefined;
    const vis = visibility ?? defaultVisibility();
    return startPerfPolling({
      sample: () => source.sample(),
      onSample: (snapshot) => {
        history.push(snapshot);
        setError(undefined);
      },
      onError: (caught) => setError(errorText(caught)),
      ...(vis === undefined ? {} : { visibility: vis }),
      ...(timers === undefined ? {} : { timers }),
    });
  }, [active, source, history, visibility, timers]);

  const latest = samples.at(-1);
  const chart = useMemo(
    () => buildPerfChart(samples, CHART_WIDTH, CHART_HEIGHT, CHART_HEADROOM),
    [samples],
  );

  if (latest === undefined) {
    return (
      <div class="jk-panel-body jk-perf">
        {error === undefined ? (
          <p class="jk-panel-note">Mengambil data kinerja…</p>
        ) : (
          <p class="jk-error-line" role="alert">
            Gagal mengambil data kinerja: {error}
          </p>
        )}
      </div>
    );
  }

  const processes = latest.processes;
  const total = perfTotal(processes);
  const web = processes.find((entry) => entry.role === "web");
  const reload = onReload ?? ((): void => globalThis.location.reload());
  const span = spanText(samples);
  const label = perfSourceLabel(processes);

  return (
    <div class="jk-panel-body jk-perf">
      {error !== undefined && (
        <p class="jk-error-line" role="alert">
          Gagal memperbarui: {error}
        </p>
      )}

      {web !== undefined && webMemoryHigh(processes) && (
        <div class="jk-perf-warn" role="status">
          <p>
            Tampilan memakai {formatMb(web.memoryMb)}, di atas {PERF_WEB_WARN_MB} MB. Memuat ulang
            tampilan biasanya mengembalikan memori; server dan sesi tetap berjalan.
          </p>
          <button type="button" class="jk-button" onClick={reload}>
            Muat ulang tampilan
          </button>
        </div>
      )}

      <section class="jk-ctx-block">
        <h3 class="jk-ctx-title">Saat ini</h3>
        {processes.length === 0 ? (
          <p class="jk-panel-note">Belum ada data proses.</p>
        ) : (
          <table class="jk-ctx-table jk-perf-table">
            <thead>
              <tr>
                <th scope="col">Proses</th>
                <th scope="col" class="jk-ctx-num">
                  Memori
                </th>
                <th scope="col" class="jk-ctx-num">
                  CPU
                </th>
              </tr>
            </thead>
            <tbody>
              {processes.map((entry) => (
                <tr key={entry.role} data-role={entry.role}>
                  <th scope="row">
                    <span class={`jk-perf-key jk-perf-${entry.role}`} aria-hidden="true" />
                    {PERF_ROLE_LABELS[entry.role]}
                  </th>
                  <td class="jk-ctx-num">{formatMb(entry.memoryMb)}</td>
                  <td
                    class="jk-ctx-num"
                    title={entry.cpuPercent === null ? "Perlu dua sampel" : undefined}
                  >
                    {formatCpu(entry.cpuPercent)}
                  </td>
                </tr>
              ))}
              <tr class="jk-perf-total">
                <th scope="row">Total</th>
                <td class="jk-ctx-num">{formatMb(total.memoryMb)}</td>
                <td class="jk-ctx-num">{formatCpu(total.cpuPercent)}</td>
              </tr>
            </tbody>
          </table>
        )}
      </section>

      {chart.series.length > 0 && samples.length < 2 && (
        <section class="jk-ctx-block">
          <h3 class="jk-ctx-title">Memori</h3>
          <p class="jk-panel-note jk-perf-chart-empty">Grafik muncul setelah sampel kedua.</p>
        </section>
      )}

      {chart.series.length > 0 && samples.length >= 2 && (
        <section class="jk-ctx-block">
          <h3 class="jk-ctx-title">Memori</h3>
          <svg
            class="jk-perf-chart"
            viewBox={`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`}
            preserveAspectRatio="none"
            role="img"
            aria-label={`Grafik memori per proses, puncak ${formatMb(chart.maxMb)}`}
          >
            <line class="jk-perf-axis" x1="0" y1={CHART_HEIGHT} x2={CHART_WIDTH} y2={CHART_HEIGHT} />
            {chart.series.map((series) => (
              <polyline
                key={series.role}
                class={`jk-perf-line jk-perf-${series.role}`}
                points={series.points}
                vector-effect="non-scaling-stroke"
              />
            ))}
          </svg>
          <p class="jk-perf-scale">
            <span>puncak {formatMb(chart.maxMb)}</span>
            {span !== "" && <span>{span}</span>}
          </p>
        </section>
      )}

      {label !== "" && (
        <p class="jk-panel-note jk-perf-source">
          Sumber: {label}
          {latest.source === "server" &&
            ". Hanya proses server; memori cangkang dan tampilan tidak tersedia di sini."}
        </p>
      )}
    </div>
  );
}
