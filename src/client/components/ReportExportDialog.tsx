import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { ApiError, reportMarkdownUrl, type ApiClient } from "../lib/api";
import { copyText } from "../lib/clipboard";
import {
  MR_SECTION_IDS,
  REPORT_SECTION_IDS,
  REPORT_SECTION_LABELS,
  orderedSections,
  type ReportSectionId,
} from "../lib/report";
import { DetailDialog } from "./DetailDialog";

export interface ReportExportDialogProps {
  api: ApiClient;
  sessionId: string;
  open: boolean;
  onClose: () => void;
}

export interface ReportExportDialogViewProps {
  open: boolean;
  onClose: () => void;
  sessionId: string;
  sections: readonly ReportSectionId[];
  onSelectAll: () => void;
  onSelectMr: () => void;
  onToggleSection: (id: ReportSectionId) => void;
  markdown?: string;
  loading: boolean;
  error?: string;
  copied: boolean;
  copyError?: string;
  onCopy: () => void;
}

const DEBOUNCE_MS = 250;
const COPY_RESET_MS = 1500;

function isMrPreset(ordered: readonly ReportSectionId[]): boolean {
  return (
    ordered.length === MR_SECTION_IDS.length &&
    MR_SECTION_IDS.every((id, index) => ordered[index] === id)
  );
}

/** Tampilan dialog ekspor Markdown tanpa hook agar dapat diuji tanpa DOM. */
export function ReportExportDialogView({
  open,
  onClose,
  sessionId,
  sections,
  onSelectAll,
  onSelectMr,
  onToggleSection,
  markdown,
  loading,
  error,
  copied,
  copyError,
  onCopy,
}: ReportExportDialogViewProps) {
  if (!open) return null;

  const ordered = orderedSections(sections);
  const selectedSet = new Set<ReportSectionId>(ordered);
  const isEmpty = ordered.length === 0;
  const allActive = ordered.length === REPORT_SECTION_IDS.length;
  const mrActive = isMrPreset(ordered);
  const downloadHref = isEmpty
    ? undefined
    : reportMarkdownUrl(sessionId, ordered, { download: true });
  const copyDisabled = isEmpty || loading || markdown === undefined || error !== undefined;

  return (
    <DetailDialog
      open={open}
      title="Ekspor laporan"
      idPrefix="jk-report-export"
      onClose={onClose}
    >
      <div class="jk-report-export">
        <div class="jk-report-export-presets">
          <button
            type="button"
            class="jk-link-btn"
            aria-pressed={allActive ? "true" : "false"}
            onClick={onSelectAll}
          >
            Semua bagian
          </button>
          <button
            type="button"
            class="jk-link-btn"
            aria-pressed={mrActive ? "true" : "false"}
            onClick={onSelectMr}
          >
            Ringkas untuk MR
          </button>
        </div>

        <fieldset class="jk-report-export-sections">
          <legend class="jk-visually-hidden">Bagian laporan</legend>
          {REPORT_SECTION_IDS.map((id) => (
            <label class="jk-report-export-item" key={id}>
              <input
                type="checkbox"
                checked={selectedSet.has(id)}
                onChange={() => onToggleSection(id)}
              />
              <span>{REPORT_SECTION_LABELS[id]}</span>
            </label>
          ))}
        </fieldset>

        <div class="jk-report-export-preview">
          {isEmpty ? (
            <p class="jk-panel-note">Pilih minimal satu bagian.</p>
          ) : error !== undefined ? (
            <p class="jk-error-line" role="alert">
              {error}
            </p>
          ) : loading ? (
            <p class="jk-panel-note">Memuat…</p>
          ) : (
            <pre class="jk-report-md">{markdown ?? ""}</pre>
          )}
        </div>

        {copyError !== undefined && (
          <p class="jk-error-line" role="alert">
            {copyError}
          </p>
        )}

        <div class="jk-report-export-foot">
          <button
            type="button"
            class="jk-button jk-button-primary"
            disabled={copyDisabled}
            onClick={onCopy}
          >
            {copied ? "Tersalin" : "Salin"}
          </button>
          {downloadHref === undefined ? (
            <button type="button" class="jk-button" disabled>
              Unduh .md
            </button>
          ) : (
            <a class="jk-button" download href={downloadHref}>
              Unduh .md
            </a>
          )}
        </div>
      </div>
    </DetailDialog>
  );
}

/** Dialog ekspor laporan Markdown dengan prasetel, pemilih bagian, dan pratinjau langsung. */
export function ReportExportDialog({
  api,
  sessionId,
  open,
  onClose,
}: ReportExportDialogProps) {
  const [sections, setSections] = useState<ReportSectionId[]>(() => [...MR_SECTION_IDS]);
  const [markdown, setMarkdown] = useState<string | undefined>(undefined);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | undefined>(undefined);
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState<string | undefined>(undefined);

  const requestRef = useRef(0);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const ordered = useMemo(() => orderedSections(sections), [sections]);
  const sectionsKey = ordered.join(",");

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== undefined) {
        clearTimeout(copyTimerRef.current);
        copyTimerRef.current = undefined;
      }
    };
  }, []);

  // Reset ke prasetel MR saat dialog ditutup atau sesi berganti.
  useEffect(() => {
    if (!open) {
      requestRef.current += 1;
      setSections([...MR_SECTION_IDS]);
      setMarkdown(undefined);
      setLoading(false);
      setError(undefined);
      setCopied(false);
      setCopyError(undefined);
      if (copyTimerRef.current !== undefined) {
        clearTimeout(copyTimerRef.current);
        copyTimerRef.current = undefined;
      }
    }
  }, [open, sessionId]);

  // Muat ulang pratinjau dengan debounce 250 ms setiap pilihan berubah.
  useEffect(() => {
    if (!open) return;
    if (sectionsKey === "") {
      requestRef.current += 1;
      setLoading(false);
      setError(undefined);
      setMarkdown(undefined);
      return;
    }

    const targetSections = sectionsKey.split(",") as ReportSectionId[];
    const targetSession = sessionId;
    requestRef.current += 1;
    const ticket = requestRef.current;
    setLoading(true);
    setError(undefined);

    const timer = setTimeout(() => {
      void (async () => {
        try {
          const text = await api.getReportMarkdown(targetSession, targetSections);
          if (ticket !== requestRef.current) return;
          setMarkdown(text);
        } catch (caught) {
          if (ticket !== requestRef.current) return;
          setError(
            caught instanceof ApiError ? caught.message : "Pratinjau laporan tidak dapat dimuat.",
          );
          setMarkdown(undefined);
        } finally {
          if (ticket === requestRef.current) setLoading(false);
        }
      })();
    }, DEBOUNCE_MS);

    return () => clearTimeout(timer);
  }, [api, open, sessionId, sectionsKey]);

  const onSelectAll = (): void => {
    setSections([...REPORT_SECTION_IDS]);
    setCopyError(undefined);
  };

  const onSelectMr = (): void => {
    setSections([...MR_SECTION_IDS]);
    setCopyError(undefined);
  };

  const onToggleSection = (id: ReportSectionId): void => {
    setSections((current) => {
      const next = new Set<ReportSectionId>(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return orderedSections(next);
    });
    setCopyError(undefined);
  };

  const onCopy = async (): Promise<void> => {
    if (markdown === undefined || ordered.length === 0) return;
    setCopyError(undefined);
    const ok = await copyText(markdown);
    if (!ok) {
      setCopied(false);
      setCopyError("Gagal menyalin laporan.");
      return;
    }
    setCopied(true);
    if (copyTimerRef.current !== undefined) clearTimeout(copyTimerRef.current);
    copyTimerRef.current = setTimeout(() => {
      copyTimerRef.current = undefined;
      setCopied(false);
    }, COPY_RESET_MS);
  };

  return (
    <ReportExportDialogView
      open={open}
      onClose={onClose}
      sessionId={sessionId}
      sections={ordered}
      onSelectAll={onSelectAll}
      onSelectMr={onSelectMr}
      onToggleSection={onToggleSection}
      markdown={markdown}
      loading={loading}
      error={error}
      copied={copied}
      copyError={copyError}
      onCopy={() => void onCopy()}
    />
  );
}
