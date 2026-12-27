import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import type { SessionInfo } from "../../server/sessions/session-manager";
import { ApiError, type ApiClient, type UsageResponse } from "../lib/api";
import {
  barHeights,
  formatCost,
  formatSpeed,
  formatTokensShort,
  groupUsageSessions,
  rangeLabel,
  shareOf,
} from "../lib/usage";

export interface UsagePageProps {
  api: ApiClient;
  sessions: SessionInfo[];
}

const RANGES = [7, 30, 90] as const;
type UsageRange = (typeof RANGES)[number];

const NOTE =
  "Biaya dihitung dari tarif model yang dikenal. Model tanpa tarif (mis. DeepSeek, MiniMax) tidak masuk hitungan biaya, jadi angka \"SDK $\" di sesi bisa berbeda; angka itu hanya perkiraan SDK.";

const SPEED_NOTE =
  "Kecepatan dihitung hanya saat model sedang menulis. Jawaban yang dikirim sekaligus dan agent eksternal (ACP) tidak ikut dihitung.";

const CHART_MAX_PX = 120;

function errorMessage(caught: unknown): string {
  if (caught instanceof ApiError) return caught.message;
  if (caught instanceof Error && caught.message !== "") return caught.message;
  return "ringkasan pemakaian tidak dapat dimuat";
}

function isDisabled(caught: unknown): boolean {
  return caught instanceof ApiError && caught.status === 503;
}

function shortText(value: string, max = 28): string {
  return value.length > max ? `${value.slice(0, max)}…` : value;
}

function dayLabel(day: string): string {
  const parts = day.split("-");
  if (parts.length !== 3) return day;
  return `${parts[2]}/${parts[1]}`;
}

/** Keadaan saat pencatatan pemakaian dimatikan. */
export function UsageDisabled() {
  return <p class="jk-note">Pencatatan pemakaian dimatikan.</p>;
}

/** Keadaan galat: pesan singkat dan tombol coba lagi. */
export function UsageError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div class="jk-panel-error">
      <p class="jk-note" role="alert">
        {message}
      </p>
      <button type="button" class="jk-link-btn" onClick={onRetry}>
        Coba lagi
      </button>
    </div>
  );
}

/** Perbandingan kecepatan per profil dan model; tampil juga tanpa data biaya. */
function SpeedPanel({ rows }: { rows: UsageResponse["speed"] }) {
  const fastest = rows.reduce((max, row) => Math.max(max, row.tokensPerSecond), 0);
  return (
    <section class="jk-usage-panel jk-usage-speed-panel">
      <h3 class="jk-usage-panel-title">Kecepatan model</h3>
      {rows.length === 0 ? (
        <p class="jk-note">Belum ada data kecepatan. Terisi mulai jawaban berikutnya.</p>
      ) : (
        <table class="jk-usage-table jk-usage-speed">
          <thead>
            <tr>
              <th scope="col">Provider</th>
              <th scope="col">Model</th>
              <th scope="col">Kecepatan</th>
              <th scope="col">Tunggu awal</th>
              <th scope="col">Giliran</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={JSON.stringify([row.profileId, row.model])}>
                <td>
                  <span class="jk-usage-name">{row.profileId}</span>
                </td>
                <td>
                  <span class="jk-usage-name">{row.model || "(bawaan)"}</span>
                  <span
                    class="jk-usage-bar"
                    style={{
                      width: `${Math.round(shareOf(row.tokensPerSecond, fastest) * 100)}%`,
                    }}
                  />
                </td>
                <td class="jk-usage-num">{formatSpeed(row.tokensPerSecond)}</td>
                <td class="jk-usage-num">
                  {row.ttftMs === null ? "-" : `${(row.ttftMs / 1000).toFixed(1)} dtk`}
                </td>
                <td class="jk-usage-num">{row.turns}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <p class="jk-usage-foot">{SPEED_NOTE}</p>
    </section>
  );
}

export interface UsageBodyProps {
  data: UsageResponse;
  sessions: SessionInfo[];
}

/** Isi halaman: kartu ringkas, diagram, dan tabel. Tanpa hook. */
export function UsageBody({ data, sessions }: UsageBodyProps) {
  const summary = data.summary;
  const days = summary.byDay;
  const heights = barHeights(
    days.map((day) => day.costUsd),
    CHART_MAX_PX,
  );
  const totalCost = summary.totalCostUsd;
  const firstDay = days[0];
  const lastDay = days[days.length - 1];
  const empty = summary.turns === 0;

  // Tim ditampilkan sebagai satu baris induk; anak digabung menurut induknya.
  const parentOf = new Map<string, string>();
  const childCount = new Map<string, number>();
  for (const session of sessions) {
    const parentId = session.team?.parentId;
    if (parentId === undefined) continue;
    parentOf.set(session.id, parentId);
    childCount.set(parentId, (childCount.get(parentId) ?? 0) + 1);
  }
  const groups = groupUsageSessions(summary.bySession, {
    parentOf: (id) => parentOf.get(id),
    childCount: (id) => childCount.get(id) ?? 0,
  });

  const sessionLabel = (id: string): string => {
    const fromApi = data.sessions[id];
    if (typeof fromApi === "string" && fromApi !== "") return shortText(fromApi);
    const known = sessions.find((session) => session.id === id);
    return known === undefined ? shortText(id, 18) : shortText(known.title);
  };

  const sessionCell = (id: string) => {
    const exists = sessions.some((session) => session.id === id);
    const label = sessionLabel(id);
    return exists ? (
      <a class="jk-usage-session-link" href={`#/s/${encodeURIComponent(id)}`}>
        {label}
      </a>
    ) : (
      <span>{label}</span>
    );
  };

  return (
    <>
      <div class="jk-usage-cards">
        <div class="jk-usage-card">
          <span class="jk-usage-card-label">Total biaya</span>
          <span class="jk-usage-card-value">{formatCost(totalCost)}</span>
        </div>
        <div class="jk-usage-card">
          <span class="jk-usage-card-label">Token masuk</span>
          <span class="jk-usage-card-value">
            {formatTokensShort(summary.totalInputTokens)}
          </span>
        </div>
        <div class="jk-usage-card">
          <span class="jk-usage-card-label">Token keluar</span>
          <span class="jk-usage-card-value">
            {formatTokensShort(summary.totalOutputTokens)}
          </span>
        </div>
        <div class="jk-usage-card">
          <span class="jk-usage-card-label">Giliran</span>
          <span class="jk-usage-card-value">{summary.turns}</span>
        </div>
      </div>

      {empty ? (
        <p class="jk-note">
          Belum ada biaya yang tercatat dalam rentang ini. Sesi dengan model tanpa tarif tidak masuk hitungan biaya.
        </p>
      ) : (
        <>
          <div class="jk-usage-chart-wrap">
            <div
              class="jk-usage-chart"
              role="img"
              aria-label={`Biaya per hari, ${rangeLabel(data.days)}`}
            >
              {days.map((day, index) => (
                <div
                  key={day.day}
                  class="jk-usage-chart-col"
                  title={`${day.day} · ${formatCost(day.costUsd)} · ${day.turns} giliran`}
                >
                  <div
                    class="jk-usage-chart-bar"
                    style={{ height: `${heights[index] ?? 0}px` }}
                  />
                </div>
              ))}
            </div>
            <div class="jk-usage-chart-axis">
              <span>{firstDay === undefined ? "" : dayLabel(firstDay.day)}</span>
              <span>{lastDay === undefined ? "" : dayLabel(lastDay.day)}</span>
            </div>
          </div>

          <div class="jk-usage-grid">
            <section class="jk-usage-panel">
              <h3 class="jk-usage-panel-title">Per model</h3>
              {summary.byModel.length === 0 ? (
                <p class="jk-note">Belum ada data model.</p>
              ) : (
                <table class="jk-usage-table">
                  <thead>
                    <tr>
                      <th scope="col">Model</th>
                      <th scope="col">Biaya</th>
                      <th scope="col">Token</th>
                    </tr>
                  </thead>
                  <tbody>
                    {summary.byModel.map((row) => (
                      <tr key={row.model}>
                        <td>
                          <span class="jk-usage-name">{row.model}</span>
                          <span
                            class="jk-usage-bar"
                            style={{
                              width: `${Math.round(shareOf(row.costUsd, totalCost) * 100)}%`,
                            }}
                          />
                        </td>
                        <td class="jk-usage-num">{formatCost(row.costUsd)}</td>
                        <td class="jk-usage-num">
                          {formatTokensShort(row.inputTokens + row.outputTokens)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </section>

            <section class="jk-usage-panel">
              <h3 class="jk-usage-panel-title">Per profil</h3>
              {summary.byProfile.length === 0 ? (
                <p class="jk-note">Belum ada data profil.</p>
              ) : (
                <table class="jk-usage-table">
                  <thead>
                    <tr>
                      <th scope="col">Profil</th>
                      <th scope="col">Biaya</th>
                      <th scope="col">Token</th>
                    </tr>
                  </thead>
                  <tbody>
                    {summary.byProfile.map((row) => (
                      <tr key={row.profileId}>
                        <td>
                          <span class="jk-usage-name">{row.profileId}</span>
                          <span
                            class="jk-usage-bar"
                            style={{
                              width: `${Math.round(shareOf(row.costUsd, totalCost) * 100)}%`,
                            }}
                          />
                        </td>
                        <td class="jk-usage-num">{formatCost(row.costUsd)}</td>
                        <td class="jk-usage-num">
                          {formatTokensShort(row.inputTokens + row.outputTokens)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </section>
          </div>

          <section class="jk-usage-panel">
            <h3 class="jk-usage-panel-title">Sesi teratas</h3>
            {groups.length === 0 ? (
              <p class="jk-note">Belum ada data sesi.</p>
            ) : (
              <table class="jk-usage-table">
                <thead>
                  <tr>
                    <th scope="col">Sesi</th>
                    <th scope="col">Biaya</th>
                    <th scope="col">Token</th>
                    <th scope="col">Giliran</th>
                  </tr>
                </thead>
                <tbody>
                  {groups.map((group) =>
                    !group.team ? (
                      <tr key={group.id}>
                        <td>{sessionCell(group.sessionId)}</td>
                        <td class="jk-usage-num">{formatCost(group.costUsd)}</td>
                        <td class="jk-usage-num">
                          {formatTokensShort(group.inputTokens + group.outputTokens)}
                        </td>
                        <td class="jk-usage-num">{group.turns}</td>
                      </tr>
                    ) : (
                      <tr key={group.id}>
                        <td>
                          <details class="jk-usage-team">
                            <summary>
                              {sessionCell(group.id)}{" "}
                              <span class="jk-note">tim {group.childCount} anak</span>
                            </summary>
                            <ul class="jk-usage-team-members">
                              {group.members.map((member) => (
                                <li key={member.sessionId}>
                                  <span class="jk-usage-team-role">
                                    {member.sessionId === group.id ? "induk" : "anak"}
                                  </span>{" "}
                                  {sessionCell(member.sessionId)} ·{" "}
                                  {formatCost(member.costUsd)} ·{" "}
                                  {formatTokensShort(
                                    member.inputTokens + member.outputTokens,
                                  )}{" "}
                                  token · {member.turns} giliran
                                </li>
                              ))}
                            </ul>
                          </details>
                        </td>
                        <td class="jk-usage-num">{formatCost(group.costUsd)}</td>
                        <td class="jk-usage-num">
                          {formatTokensShort(group.inputTokens + group.outputTokens)}
                        </td>
                        <td class="jk-usage-num">{group.turns}</td>
                      </tr>
                    ),
                  )}
                </tbody>
              </table>
            )}
          </section>
        </>
      )}

      <SpeedPanel rows={data.speed} />

      <p class="jk-usage-foot">{NOTE}</p>
    </>
  );
}

export function UsagePage({ api, sessions }: UsagePageProps) {
  const [range, setRange] = useState<UsageRange>(30);
  const [data, setData] = useState<UsageResponse | undefined>(undefined);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | undefined>(undefined);
  const [disabled, setDisabled] = useState(false);

  const requestRef = useRef(0);

  const load = useCallback(async (): Promise<void> => {
    requestRef.current += 1;
    const ticket = requestRef.current;
    setLoading(true);
    setError(undefined);
    try {
      const result = await api.getUsage(range);
      if (ticket !== requestRef.current) return;
      setData(result);
      setDisabled(false);
    } catch (caught) {
      if (ticket !== requestRef.current) return;
      if (isDisabled(caught)) {
        setDisabled(true);
        setError(undefined);
      } else {
        setError(errorMessage(caught));
      }
    } finally {
      if (ticket === requestRef.current) setLoading(false);
    }
  }, [api, range]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <section class="jk-usage" aria-labelledby="jk-usage-title">
      <header class="jk-settings-head">
        <h2 id="jk-usage-title" tabIndex={-1} class="jk-settings-title">
          Pemakaian
        </h2>
        <p class="jk-privacy-note">
          Ringkasan biaya dan token dari buku catatan pemakaian lokal.
        </p>
      </header>

      {disabled ? (
        <UsageDisabled />
      ) : (
        <>
          <div class="jk-usage-top">
            <div class="jk-usage-range" role="group" aria-label="Rentang waktu">
              {RANGES.map((option) => (
                <button
                  key={option}
                  type="button"
                  class={`jk-usage-range-btn${range === option ? " jk-usage-range-btn-active" : ""}`}
                  aria-pressed={range === option}
                  onClick={() => setRange(option)}
                >
                  {option} hari
                </button>
              ))}
            </div>
            <p class="jk-usage-range-label">{rangeLabel(range)}</p>
          </div>

          {error !== undefined && (
            <UsageError message={error} onRetry={() => void load()} />
          )}

          {loading && (
            <p class="jk-note" role="status" aria-live="polite">
              Memuat…
            </p>
          )}

          {!loading && error === undefined && data !== undefined && (
            <UsageBody data={data} sessions={sessions} />
          )}
        </>
      )}
    </section>
  );
}
