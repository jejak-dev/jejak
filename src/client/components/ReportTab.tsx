import { Fragment } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import {
  ApiError,
  type ApiClient,
  type ChangedFile,
  type Evidence,
  type ReportAction,
  type SessionReportView,
  type TestRun,
} from "../lib/api";
import { copyText } from "../lib/clipboard";
import {
  actionAgentPrompt,
  actionAsIssueMarkdown,
  actionCounts,
  canAskAgent,
  evidenceTarget,
  fileTotals,
  formatTokens,
  formatUsd,
  inlineCodeParts,
  levelLabel,
  levelTone,
  sortActions,
  testSummaryText,
  verdictLabel,
  verdictTone,
} from "../lib/report";
import { Markdown } from "./Markdown";
import { ReportExportDialog } from "./ReportExportDialog";

export interface ReportTabProps {
  api: ApiClient;
  sessionId: string;
  open: boolean;
  eventCount: number;
  status: string;
  refreshToken: number;
  onReport?: (report: SessionReportView) => void;
  onJumpToSeq?: (seq: number) => void;
  onOpenFile?: (path: string, repo?: string) => void;
}

const MAX_COMMANDS = 30;
const COPY_RESET_MS = 1500;
const ASK_RESET_MS = 2000;

function loadErrorMessage(caught: unknown): string {
  if (caught instanceof ApiError) {
    if (caught.status === 404) return "Sesi tidak ditemukan.";
    return caught.message;
  }
  return "Laporan tidak dapat dimuat.";
}

function toggleErrorMessage(caught: unknown): string {
  return caught instanceof ApiError ? caught.message : "Status tindakan gagal disimpan.";
}

function askErrorMessage(caught: unknown): string {
  return caught instanceof ApiError ? caught.message : "gagal mengirim ke agent";
}

export interface ReportEvidenceViewProps {
  evidence: readonly Evidence[];
  onJumpToSeq?: (seq: number) => void;
  onOpenFile?: (path: string, repo?: string) => void;
}

/** Daftar bukti satu butir tindakan; bukti bertarget dirender sebagai tombol tautan. */
export function ReportEvidenceView({
  evidence,
  onJumpToSeq,
  onOpenFile,
}: ReportEvidenceViewProps) {
  if (evidence.length === 0) return null;
  return (
    <p class="jk-report-evidence">
      {evidence.map((item, index) => {
        const target = evidenceTarget(item);
        const node =
          target?.kind === "seq" && onJumpToSeq !== undefined ? (
            <button
              type="button"
              class="jk-link-btn jk-report-evidence-link"
              onClick={() => onJumpToSeq(target.seq)}
            >
              {item.label}
            </button>
          ) : target?.kind === "file" && onOpenFile !== undefined ? (
            <button
              type="button"
              class="jk-link-btn jk-report-evidence-link"
              onClick={() => onOpenFile(target.path, target.repo)}
            >
              {item.label}
            </button>
          ) : (
            <span>{item.label}</span>
          );
        return (
          <Fragment key={index}>
            {index > 0 && " · "}
            {node}
          </Fragment>
        );
      })}
    </p>
  );
}

export interface ReportActionItemViewProps {
  action: ReportAction;
  busy: boolean;
  asking: boolean;
  statusText?: string;
  onToggle: () => void;
  onAskAgent: () => void;
  onCopy: () => void;
  onJumpToSeq?: (seq: number) => void;
  onOpenFile?: (path: string, repo?: string) => void;
}

/** Satu butir tindakan pada tab Laporan (tampilan murni agar dapat diuji tanpa DOM). */
export function ReportActionItemView({
  action,
  busy,
  asking,
  statusText,
  onToggle,
  onAskAgent,
  onCopy,
  onJumpToSeq,
  onOpenFile,
}: ReportActionItemViewProps) {
  return (
    <li class={action.done ? "jk-report-action jk-report-action-done" : "jk-report-action"}>
      <label class="jk-report-check">
        <input
          type="checkbox"
          checked={action.done}
          disabled={busy}
          onChange={onToggle}
        />
        <span class="jk-report-action-text">
          {inlineCodeParts(action.text).map((part, index) =>
            part.code ? <code key={index}>{part.text}</code> : part.text,
          )}
        </span>
      </label>
      <div class="jk-report-action-meta">
        <span class={`jk-report-level jk-report-level-${levelTone(action.level)}`}>
          {levelLabel(action.level)}
        </span>
        {canAskAgent(action) && (
          <button
            type="button"
            class="jk-link-btn jk-report-ask-btn"
            disabled={asking}
            onClick={onAskAgent}
          >
            {asking ? "Mengirim…" : "Minta agent kerjakan"}
          </button>
        )}
        <button
          type="button"
          class="jk-link-btn jk-report-copy-btn"
          onClick={onCopy}
        >
          Salin sebagai issue
        </button>
        <span class="jk-report-copy-status" role="status">
          {statusText ?? ""}
        </span>
      </div>
      <ReportEvidenceView
        evidence={action.evidence}
        onJumpToSeq={onJumpToSeq}
        onOpenFile={onOpenFile}
      />
    </li>
  );
}

export interface ReportPathViewProps {
  label: string;
  path: string;
  repo?: string;
  title: string;
  onOpenFile?: (path: string, repo?: string) => void;
}

/** Path berkas monospasi; menjadi tombol pembuka diff bila `onOpenFile` tersedia. */
export function ReportPathView({ label, path, repo, title, onOpenFile }: ReportPathViewProps) {
  if (onOpenFile === undefined) {
    return (
      <span class="jk-mono jk-report-path" title={title}>
        {label}
      </span>
    );
  }
  return (
    <button
      type="button"
      class="jk-link-btn jk-mono jk-report-path jk-report-path-link"
      title={title}
      onClick={() => onOpenFile(path, repo)}
    >
      {label}
    </button>
  );
}

function testRunCounts(run: TestRun): string | undefined {
  const parts: string[] = [];
  if (run.passed !== undefined) parts.push(`${run.passed} lulus`);
  if (run.failed !== undefined) parts.push(`${run.failed} gagal`);
  if (run.skipped !== undefined) parts.push(`${run.skipped} dilewati`);
  return parts.length > 0 ? parts.join(", ") : undefined;
}

function applyActionDone(
  report: SessionReportView,
  overrides: ReadonlyMap<string, boolean>,
): SessionReportView {
  if (overrides.size === 0) return report;
  return {
    ...report,
    actions: report.actions.map((item) => {
      const target = overrides.get(item.id);
      return target === undefined ? item : { ...item, done: target };
    }),
  };
}

export function ReportTab({
  api,
  sessionId,
  open,
  eventCount,
  status,
  refreshToken,
  onReport,
  onJumpToSeq,
  onOpenFile,
}: ReportTabProps) {
  const [report, setReport] = useState<SessionReportView | undefined>(undefined);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | undefined>(undefined);
  const [actionError, setActionError] = useState<string | undefined>(undefined);
  const [pendingIds, setPendingIds] = useState<Record<string, boolean>>({});
  const [askingIds, setAskingIds] = useState<Record<string, boolean>>({});
  const [copyStatus, setCopyStatus] = useState<Record<string, string>>({});
  const [exportOpen, setExportOpen] = useState(false);

  const requestRef = useRef(0);
  const sessionRef = useRef(sessionId);
  const onReportRef = useRef(onReport);
  onReportRef.current = onReport;
  const markerRef = useRef<{ status: string; eventCount: number } | undefined>(undefined);
  const tokenRef = useRef(0);
  const pendingTargetsRef = useRef<Map<string, boolean>>(new Map());
  const copyTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  const clearStatusTimers = (): void => {
    for (const timer of copyTimersRef.current.values()) {
      clearTimeout(timer);
    }
    copyTimersRef.current.clear();
  };

  useEffect(() => clearStatusTimers, []);

  const load = async (fresh = false): Promise<void> => {
    requestRef.current += 1;
    const ticket = requestRef.current;
    const targetSession = sessionId;
    setLoading(true);
    setError(undefined);
    try {
      const payload = await api.getReport(targetSession, fresh ? { fresh: true } : undefined);
      if (ticket !== requestRef.current || sessionRef.current !== targetSession) return;
      const next = applyActionDone(payload, pendingTargetsRef.current);
      setReport(next);
      onReportRef.current?.(next);
    } catch (caught) {
      if (ticket !== requestRef.current || sessionRef.current !== targetSession) return;
      setError(loadErrorMessage(caught));
    } finally {
      if (ticket === requestRef.current) setLoading(false);
    }
  };

  // Muat saat tab dibuka, saat refreshToken berubah, dan saat sesi berubah (debounce 600 ms).
  useEffect(() => {
    if (sessionRef.current !== sessionId) {
      sessionRef.current = sessionId;
      markerRef.current = undefined;
      pendingTargetsRef.current.clear();
      clearStatusTimers();
      setReport(undefined);
      setError(undefined);
      setActionError(undefined);
      setPendingIds({});
      setAskingIds({});
      setCopyStatus({});
      setExportOpen(false);
    }
    if (!open) return;
    const forced = refreshToken !== tokenRef.current;
    if (!forced && markerRef.current !== undefined) {
      if (markerRef.current.status === status && markerRef.current.eventCount === eventCount) {
        return;
      }
    }
    const run = (): void => {
      tokenRef.current = refreshToken;
      markerRef.current = { status, eventCount };
      void load(forced);
    };
    if (forced || markerRef.current === undefined) {
      run();
      return;
    }
    const timer = setTimeout(run, 600);
    return () => clearTimeout(timer);
    // load stabil secara perilaku; deps sengaja dibatasi pemicu perubahan.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, sessionId, status, eventCount, refreshToken]);

  const toggleAction = async (action: ReportAction): Promise<void> => {
    if (pendingIds[action.id]) return;
    const targetSession = sessionId;
    const nextDone = !action.done;
    pendingTargetsRef.current.set(action.id, nextDone);
    setActionError(undefined);
    setPendingIds((current) => ({ ...current, [action.id]: true }));
    setReport((current) => {
      if (current === undefined) return current;
      return {
        ...current,
        actions: current.actions.map((item) =>
          item.id === action.id ? { ...item, done: nextDone } : item,
        ),
      };
    });

    try {
      const updated = await api.setReportAction(targetSession, action.id, nextDone);
      pendingTargetsRef.current.delete(action.id);
      if (sessionRef.current !== targetSession) return;
      const next = applyActionDone(updated, pendingTargetsRef.current);
      setReport(next);
      onReportRef.current?.(next);
    } catch (caught) {
      pendingTargetsRef.current.delete(action.id);
      if (sessionRef.current !== targetSession) return;
      setReport((current) => {
        if (current === undefined) return current;
        return {
          ...current,
          actions: current.actions.map((item) =>
            item.id === action.id ? { ...item, done: !nextDone } : item,
          ),
        };
      });
      setActionError(toggleErrorMessage(caught));
    } finally {
      if (sessionRef.current === targetSession) {
        setPendingIds((current) => {
          const next = { ...current };
          delete next[action.id];
          return next;
        });
      }
    }
  };

  const showActionStatus = (actionId: string, message: string, durationMs: number): void => {
    setCopyStatus((current) => ({ ...current, [actionId]: message }));
    const previous = copyTimersRef.current.get(actionId);
    if (previous !== undefined) clearTimeout(previous);
    copyTimersRef.current.set(
      actionId,
      setTimeout(() => {
        copyTimersRef.current.delete(actionId);
        setCopyStatus((current) => {
          if (!(actionId in current)) return current;
          const next = { ...current };
          delete next[actionId];
          return next;
        });
      }, durationMs),
    );
  };

  const copyIssue = async (action: ReportAction): Promise<void> => {
    const targetSession = sessionId;
    const ok = await copyText(actionAsIssueMarkdown(action));
    if (sessionRef.current !== targetSession) return;
    showActionStatus(action.id, ok ? "Disalin" : "Gagal menyalin", COPY_RESET_MS);
  };

  const askAgent = async (action: ReportAction): Promise<void> => {
    if (askingIds[action.id]) return;
    const targetSession = sessionId;
    setActionError(undefined);
    setAskingIds((current) => ({ ...current, [action.id]: true }));
    try {
      const result = await api.sendMessage(targetSession, actionAgentPrompt(action));
      if (sessionRef.current !== targetSession) return;
      showActionStatus(action.id, result.queued ? "Masuk antrean" : "Terkirim", ASK_RESET_MS);
    } catch (caught) {
      if (sessionRef.current !== targetSession) return;
      setActionError(askErrorMessage(caught));
    } finally {
      if (sessionRef.current === targetSession) {
        setAskingIds((current) => {
          const next = { ...current };
          delete next[action.id];
          return next;
        });
      }
    }
  };

  const fileLookup = useMemo(() => {
    const map = new Map<string, ChangedFile>();
    if (report === undefined) return map;
    for (const repo of report.files) {
      for (const file of repo.files) {
        map.set(`${repo.repo}\0${file.path}`, file);
      }
    }
    return map;
  }, [report]);

  if (loading && report === undefined) {
    return (
      <div class="jk-panel-body jk-report-tab">
        <p class="jk-panel-note">Memuat laporan…</p>
      </div>
    );
  }

  if (report === undefined) {
    return (
      <div class="jk-panel-body jk-report-tab">
        {error !== undefined && (
          <div class="jk-panel-error">
            <p class="jk-error-line" role="alert">
              {error}
            </p>
            <button type="button" class="jk-link-btn" onClick={() => void load(true)}>
              Coba lagi
            </button>
          </div>
        )}
      </div>
    );
  }

  const tone = verdictTone(report.verdict.state);
  const counts = actionCounts(report.actions);
  const orderedActions = sortActions(report.actions);
  const focusItems = report.focus.slice(0, 3);
  const totals = fileTotals(report.files);
  const nonEmptyRepos = report.files.filter((repo) => repo.files.length > 0);
  const shownCommands = report.commands.slice(0, MAX_COMMANDS);
  const remainingCommands = report.commands.length - shownCommands.length;
  const hasSummary =
    report.summary.source !== "kosong" && report.summary.text.trim() !== "";
  const cost = report.cost;
  const budgetPct =
    cost !== undefined &&
    cost.usd !== undefined &&
    cost.dailyBudgetUsd !== undefined &&
    cost.dailyBudgetUsd > 0
      ? ((cost.usd / cost.dailyBudgetUsd) * 100).toFixed(1).replace(".", ",")
      : undefined;

  return (
    <div class="jk-panel-body jk-report-tab">
      {error !== undefined && (
        <div class="jk-panel-error">
          <p class="jk-error-line" role="alert">
            {error}
          </p>
          <button type="button" class="jk-link-btn" onClick={() => void load(true)}>
            Coba lagi
          </button>
        </div>
      )}

      <header class="jk-report-head">
        <div class="jk-report-head-row">
          <h2 class={`jk-report-verdict jk-report-tone-${tone}`}>
            <span class="jk-report-dot" aria-hidden="true" />
            {verdictLabel(report.verdict.state, report.verdict.blockers)}
          </h2>
          <div class="jk-report-head-actions">
            <button
              type="button"
              class="jk-link-btn jk-report-refresh"
              onClick={() => setExportOpen(true)}
            >
              Ekspor…
            </button>
            <button
              type="button"
              class="jk-link-btn jk-report-refresh"
              disabled={loading}
              onClick={() => void load(true)}
            >
              {loading ? "Memuat…" : "Muat ulang"}
            </button>
          </div>
        </div>
        {status === "berjalan" && (
          <p class="jk-panel-note jk-report-note">
            Sesi masih berjalan; laporan bisa berubah.
          </p>
        )}
        {report.truncated && (
          <p class="jk-panel-note jk-report-note">
            Riwayat awal sesi sudah dipangkas.
          </p>
        )}
      </header>

      <section class="jk-report-sec">
        <div class="jk-report-sec-head">
          <h3 class="jk-report-title">Perlu tindakan Anda</h3>
          {report.actions.length > 0 && (
            <span class="jk-report-stat">
              {counts.open} tersisa
              {counts.blockersOpen > 0 ? ` · ${counts.blockersOpen} penghalang` : ""}
            </span>
          )}
        </div>
        <p class="jk-panel-note jk-report-sub">
          Disusun dari tes, izin, sandbox, dan diff; bukan hanya dari catatan agent.
        </p>

        {actionError !== undefined && (
          <p class="jk-error-line" role="alert">
            {actionError}
          </p>
        )}

        {orderedActions.length === 0 ? (
          <p class="jk-panel-note">Tidak ada tindakan.</p>
        ) : (
          <ul class="jk-report-actions">
            {orderedActions.map((action) => (
              <ReportActionItemView
                key={action.id}
                action={action}
                busy={pendingIds[action.id] === true}
                asking={askingIds[action.id] === true}
                statusText={copyStatus[action.id]}
                onToggle={() => void toggleAction(action)}
                onAskAgent={() => void askAgent(action)}
                onCopy={() => void copyIssue(action)}
                onJumpToSeq={onJumpToSeq}
                onOpenFile={onOpenFile}
              />
            ))}
          </ul>
        )}
      </section>

      <section class="jk-report-sec">
        <div class="jk-report-sec-head">
          <h3 class="jk-report-title">Fokus review</h3>
        </div>
        {focusItems.length === 0 ? (
          <p class="jk-panel-note">Tidak ada berkas yang perlu diutamakan.</p>
        ) : (
          <ul class="jk-report-list">
            {focusItems.map((item) => {
              const matched = fileLookup.get(`${item.repo}\0${item.path}`);
              const reasons = item.reasons.join("; ");
              return (
                <li class="jk-report-focus-item" key={`${item.repo}/${item.path}`}>
                  <div class="jk-report-row">
                    <ReportPathView
                      label={`${item.repo}/${item.path}`}
                      path={item.path}
                      repo={item.repo}
                      title={`${item.repo}/${item.path}`}
                      onOpenFile={onOpenFile}
                    />
                    {matched !== undefined && (
                      <span class="jk-report-diff">
                        {matched.binary ? (
                          "(biner)"
                        ) : (
                          <>
                            <span class="jk-ok">+{matched.additions}</span>{" "}
                            <span class="jk-bad">-{matched.deletions}</span>
                          </>
                        )}
                      </span>
                    )}
                  </div>
                  {reasons !== "" && <p class="jk-report-reason">{reasons}</p>}
                </li>
              );
            })}
          </ul>
        )}
        <p class="jk-panel-note jk-report-note">
          Urutan baca yang disarankan, bukan penilaian kebenaran.
        </p>
      </section>

      <section class="jk-report-sec">
        <div class="jk-report-sec-head">
          <h3 class="jk-report-title">Ringkasan</h3>
        </div>
        {hasSummary ? (
          <div class="jk-report-summary">
            <Markdown text={report.summary.text} />
          </div>
        ) : (
          <p class="jk-panel-note">Agent tidak menulis ringkasan.</p>
        )}
      </section>

      <section class="jk-report-sec">
        <div class="jk-report-sec-head">
          <h3 class="jk-report-title">Tes</h3>
        </div>
        <p class="jk-report-line">{testSummaryText(report.tests)}</p>
        {report.tests.length > 0 && (
          <ul class="jk-report-list">
            {report.tests.map((run) => {
              const runCounts = testRunCounts(run);
              return (
                <li class="jk-report-run" key={`${run.seq}-${run.command}`}>
                  <div class="jk-report-row">
                    <code class="jk-report-cmd">{run.command}</code>
                    <span class={run.ok ? "jk-report-status jk-ok" : "jk-report-status jk-bad"}>
                      {run.ok ? "Lulus" : "Gagal"}
                    </span>
                  </div>
                  {runCounts !== undefined && (
                    <span class="jk-report-run-meta">{runCounts}</span>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section class="jk-report-sec">
        <details class="jk-report-details">
          <summary class="jk-report-details-head">
            <h3 class="jk-report-title">Berkas</h3>
            <span class="jk-report-stat">
              {totals.files} berkas
              {totals.files > 0 ? ` · +${totals.additions} / -${totals.deletions}` : ""}
            </span>
          </summary>
          {nonEmptyRepos.length === 0 ? (
            <p class="jk-panel-note">Tidak ada berkas berubah.</p>
          ) : (
            <div class="jk-report-details-body">
              {nonEmptyRepos.map((repo) => (
                <div class="jk-report-repo" key={repo.repo}>
                  <div class="jk-report-repo-head jk-mono">{repo.repo}</div>
                  <ul class="jk-report-list">
                    {repo.files.map((file) => (
                      <li class="jk-report-row" key={`${repo.repo}/${file.path}`}>
                        <span class="jk-panel-status">{file.status}</span>
                        <ReportPathView
                          label={file.path}
                          path={file.path}
                          repo={repo.repo}
                          title={file.path}
                          onOpenFile={onOpenFile}
                        />
                        <span class="jk-report-diff">
                          {file.binary ? (
                            "(biner)"
                          ) : (
                            <>
                              <span class="jk-ok">+{file.additions}</span>{" "}
                              <span class="jk-bad">-{file.deletions}</span>
                            </>
                          )}
                        </span>
                      </li>
                    ))}
                  </ul>
                  {repo.truncated === true && (
                    <p class="jk-panel-note">Sebagian daftar berkas dipotong.</p>
                  )}
                </div>
              ))}
            </div>
          )}
        </details>
      </section>

      <section class="jk-report-sec">
        <details class="jk-report-details">
          <summary class="jk-report-details-head">
            <h3 class="jk-report-title">Perintah</h3>
            <span class="jk-report-stat">{report.commands.length}</span>
          </summary>
          {shownCommands.length === 0 ? (
            <p class="jk-panel-note">Tidak ada perintah.</p>
          ) : (
            <div class="jk-report-details-body">
              <ul class="jk-report-list">
                {shownCommands.map((cmd) => (
                  <li class="jk-report-row" key={`${cmd.seq}-${cmd.command}`}>
                    <code class="jk-report-cmd">{cmd.command}</code>
                    <span class={cmd.ok ? "jk-report-status jk-ok" : "jk-report-status jk-bad"}>
                      {cmd.ok ? "Lulus" : "Gagal"}
                    </span>
                  </li>
                ))}
              </ul>
              {remainingCommands > 0 && (
                <p class="jk-panel-note">… dan {remainingCommands} lagi</p>
              )}
            </div>
          )}
        </details>
      </section>

      <section class="jk-report-sec">
        <details class="jk-report-details">
          <summary class="jk-report-details-head">
            <h3 class="jk-report-title">Izin dan sandbox</h3>
            <span class="jk-report-stat">
              {report.permissions.asked} diminta · {report.permissions.denied.length} ditolak
              {report.sandbox.length > 0 ? ` · ${report.sandbox.length} sandbox` : ""}
            </span>
          </summary>
          <div class="jk-report-details-body">
            <p class="jk-report-line">
              {report.permissions.asked} diminta · {report.permissions.allowed} disetujui ·{" "}
              {report.permissions.denied.length} ditolak
            </p>
            {report.permissions.denied.length > 0 && (
              <ul class="jk-report-list">
                {report.permissions.denied.map((item) => (
                  <li class="jk-report-perm-item" key={`${item.seq}-${item.name}`}>
                    <code class="jk-report-cmd">{item.name}</code>
                    {item.detail.trim() !== "" && (
                      <span class="jk-report-perm-detail">{item.detail}</span>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {report.sandbox.length === 0 ? (
              <p class="jk-panel-note">Sandbox: tidak ada pelanggaran.</p>
            ) : (
              <>
                <p class="jk-report-line">
                  Sandbox: {report.sandbox.length} pelanggaran
                </p>
                <ul class="jk-report-list">
                  {report.sandbox.map((item) => (
                    <li class="jk-report-perm-item" key={`${item.seq}-${item.line}`}>
                      <code class="jk-report-cmd">{item.line}</code>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>
        </details>
      </section>

      <section class="jk-report-sec">
        <div class="jk-report-sec-head">
          <h3 class="jk-report-title">Biaya</h3>
        </div>
        {cost === undefined ? (
          <p class="jk-panel-note">Tidak ada data biaya.</p>
        ) : (
          <table class="jk-report-facts">
            <tbody>
              {cost.usd !== undefined && (
                <tr>
                  <th scope="row">Biaya sesi</th>
                  <td class="jk-report-num">{formatUsd(cost.usd)}</td>
                </tr>
              )}
              {budgetPct !== undefined && cost.dailyBudgetUsd !== undefined && (
                <tr>
                  <th scope="row">Anggaran harian</th>
                  <td class="jk-report-num">
                    {budgetPct}% dari {formatUsd(cost.dailyBudgetUsd)}
                  </td>
                </tr>
              )}
              <tr>
                <th scope="row">Token</th>
                <td class="jk-report-num">
                  {formatTokens(cost.tokensIn)} masuk · {formatTokens(cost.tokensOut)} keluar ·{" "}
                  {formatTokens(cost.tokensCache)} cache
                </td>
              </tr>
            </tbody>
          </table>
        )}
      </section>
      <ReportExportDialog
        api={api}
        sessionId={sessionId}
        open={exportOpen}
        onClose={() => setExportOpen(false)}
      />
    </div>
  );
}
