import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import type { ApiClient, SessionReportView } from "../lib/api";
import {
  lastTurnChangedFiles,
  reportCardData,
  verdictLabel,
  verdictTone,
  type ReportCardData,
} from "../lib/report";
import type { TimelineItem } from "../lib/timeline";

export interface ReportCardViewProps {
  data: ReportCardData;
  onOpen: () => void;
}

const CARD_DEBOUNCE_MS = 600;

/** Kartu ringkas laporan sesi di timeline setelah giliran terakhir yang mengubah berkas. */
export function ReportCardView({ data, onOpen }: ReportCardViewProps) {
  const tone = verdictTone(data.verdictState);
  const metrics: string[] = [
    `${data.openActions} tindakan terbuka`,
    `${data.files} berkas`,
    data.testsText,
  ];
  if (data.costText !== undefined) {
    metrics.push(data.costText);
  }

  return (
    <section class="jk-report-card" aria-label="Laporan sesi siap">
      <div class="jk-report-card-main">
        <p class="jk-report-card-kicker">Laporan sesi siap</p>
        <p class={`jk-report-verdict jk-report-tone-${tone}`}>
          <span class="jk-report-dot" aria-hidden="true" />
          {verdictLabel(data.verdictState, data.blockers)}
        </p>
        <p class="jk-report-card-meta">{metrics.join(" · ")}</p>
      </div>
      <div class="jk-report-card-actions">
        <button type="button" class="jk-link-btn" onClick={onOpen}>
          Buka laporan
        </button>
      </div>
    </section>
  );
}

/**
 * Muat ringkasan laporan untuk kartu timeline bila sesi tidak sedang berjalan
 * dan giliran terakhir mengubah berkas. Galat diabaikan diam-diam.
 */
export function useReportCard(
  api: ApiClient,
  sessionId: string | undefined,
  items: readonly TimelineItem[],
  running: boolean,
): {
  data?: ReportCardData;
  setReport: (report: SessionReportView) => void;
} {
  const [data, setData] = useState<ReportCardData | undefined>(undefined);
  const active = sessionId !== undefined && running !== true && lastTurnChangedFiles(items);
  const itemCount = items.length;

  const requestRef = useRef(0);
  const sessionRef = useRef<string | undefined>(sessionId);
  const activeRef = useRef(active);
  activeRef.current = active;

  useEffect(() => {
    if (sessionRef.current !== sessionId) {
      sessionRef.current = sessionId;
      requestRef.current += 1;
      setData(undefined);
    }
    if (!active || sessionId === undefined) {
      requestRef.current += 1;
      setData(undefined);
      return;
    }

    const targetSession = sessionId;
    requestRef.current += 1;
    const ticket = requestRef.current;

    const timer = setTimeout(() => {
      void (async () => {
        try {
          const report = await api.getReport(targetSession);
          if (ticket !== requestRef.current || sessionRef.current !== targetSession) return;
          setData(reportCardData(report));
        } catch {
          if (ticket !== requestRef.current || sessionRef.current !== targetSession) return;
          setData(undefined);
        }
      })();
    }, CARD_DEBOUNCE_MS);

    return () => clearTimeout(timer);
  }, [api, sessionId, itemCount, active]);

  const setReport = useCallback((report: SessionReportView): void => {
    if (!activeRef.current || sessionRef.current !== report.sessionId) return;
    setData(reportCardData(report));
  }, []);

  return { data: active ? data : undefined, setReport };
}
