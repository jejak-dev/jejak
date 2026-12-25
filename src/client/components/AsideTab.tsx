import { useEffect, useRef, useState } from "preact/hooks";
import type { ApiClient } from "../lib/api";
import {
  askAside,
  asideBusy,
  asideThread,
  clearAside,
  formatAsideTime,
  splitAsideQuote,
  subscribeAside,
  type AsideEntry,
} from "../lib/aside-thread";
import { cleanMarkdownForSpeech } from "../lib/speech-out";
import { useDictation } from "../lib/use-dictation";
import { useSpeechOut } from "../lib/use-speech-out";
import { DictationButton } from "./DictationButton";
import { Icon } from "./Icon";
import { Markdown } from "./Markdown";
import { SpeakButton } from "./SpeakButton";

export interface AsideTabProps {
  api: Pick<ApiClient, "streamSideQuestion">;
  sessionId: string;
  /** False untuk sesi agent eksternal: chat samping tidak tersedia. */
  enabled: boolean;
}

const MAX_TEXTAREA_PX = 6 * 21;

function autosize(element: HTMLTextAreaElement): void {
  element.style.height = "auto";
  if (element.scrollHeight > 0) {
    element.style.height = `${Math.min(element.scrollHeight, MAX_TEXTAREA_PX)}px`;
  }
}

/** Riwayat chat samping sesi; dirender ulang setiap riwayat berubah. */
export function useAsideThread(sessionId: string): readonly AsideEntry[] {
  const [thread, setThread] = useState(() => asideThread(sessionId));
  useEffect(() => {
    setThread(asideThread(sessionId));
    return subscribeAside(() => setThread(asideThread(sessionId)));
  }, [sessionId]);
  return thread;
}

/**
 * Tab Samping: tanya-jawab dari salinan percakapan sesi tanpa mengganggu
 * giliran yang berjalan. Jawaban tampil mengalir.
 */
export function AsideTab({ api, sessionId, enabled }: AsideTabProps) {
  const thread = useAsideThread(sessionId);
  const speech = useSpeechOut();
  const [draft, setDraft] = useState("");
  const [now, setNow] = useState(() => new Date());
  const listRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const busy = thread.some((entry) => entry.status === "menjawab");
  const last = thread.at(-1);

  const dict = useDictation({
    draft,
    setDraft,
    disabled: !enabled || busy,
  });
  const abortDictation = dict.abort;
  const stopDictation = dict.stop;

  // Ikuti jawaban terbaru selama mengalir.
  useEffect(() => {
    const list = listRef.current;
    if (list !== null) list.scrollTop = list.scrollHeight;
  }, [thread.length, last?.answer, last?.status]);

  // Tinggi kolom tanya mengikuti isi (1 hingga ~6 baris).
  useEffect(() => {
    const element = textareaRef.current;
    if (element !== null) autosize(element);
  }, [draft]);

  useEffect(() => {
    const element = textareaRef.current;
    if (element === null) return;
    autosize(element);
    if (typeof ResizeObserver === "undefined") return;
    let lastWidth = element.clientWidth;
    const observer = new ResizeObserver(() => {
      if (element.clientWidth === lastWidth) return;
      lastWidth = element.clientWidth;
      autosize(element);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [enabled]);

  // Ganti sesi: mikrofon dilepas.
  useEffect(() => {
    abortDictation();
  }, [sessionId, abortDictation]);

  // Saat mulai menjawab, hentikan dikte bila masih berjalan.
  useEffect(() => {
    if (busy) stopDictation();
  }, [busy, stopDictation]);

  // Perbarui label waktu relatif secara berkala selama ada riwayat.
  useEffect(() => {
    if (thread.length === 0) return;
    setNow(new Date());
    const timer = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(timer);
  }, [thread.length]);

  if (!enabled) {
    return (
      <div class="jk-panel-body">
        <p class="jk-panel-note">Chat samping tidak tersedia untuk sesi agent eksternal.</p>
      </div>
    );
  }

  const submit = (): void => {
    dict.stop();
    const question = draft.trim();
    if (question === "" || asideBusy(sessionId)) return;
    setDraft("");
    void askAside(api, sessionId, question);
  };

  return (
    <div class="jk-panel-body jk-aside">
      <div class="jk-aside-list" ref={listRef} aria-live="polite">
        {thread.length === 0 ? (
          <p class="jk-panel-note">
            Tanya apa saja tentang sesi ini tanpa mengganggu agent yang sedang bekerja. Jawaban
            tidak masuk ke percakapan utama. Bisa juga lewat <code>/btw</code> di kolom pesan.
          </p>
        ) : (
          thread.map((entry) => {
            const parts = splitAsideQuote(entry.question);
            const quoteFirstLine = parts.quote?.split("\n")[0] ?? "";
            const timeLabel = formatAsideTime(entry.createdAt, now);
            const finished = entry.status === "selesai";
            return (
              <div class="jk-aside-entry" key={entry.id}>
                {parts.quote !== undefined && (
                  <div class="jk-aside-quote" title={parts.quote}>
                    <span class="jk-aside-quote-text">{quoteFirstLine}</span>
                    <span class="jk-aside-quote-label">Cuplikan</span>
                  </div>
                )}
                {parts.question !== "" && (
                  <p class="jk-aside-question">{parts.question}</p>
                )}
                {entry.answer !== "" && (
                  <div
                    class={`jk-aside-answer${finished ? "" : " jk-aside-answer-pending"}`}
                  >
                    <Markdown
                      text={entry.answer}
                      actions={
                        finished ? (
                          <>
                            {speech.supported &&
                              cleanMarkdownForSpeech(entry.answer) !== "" && (
                                <SpeakButton
                                  speaking={
                                    speech.activeKey === `${sessionId}:aside:${entry.id}`
                                  }
                                  onToggle={() =>
                                    speech.toggle(
                                      `${sessionId}:aside:${entry.id}`,
                                      entry.answer,
                                    )
                                  }
                                />
                              )}
                            {timeLabel !== "" && (
                              <span class="jk-aside-time">{timeLabel}</span>
                            )}
                          </>
                        ) : null
                      }
                    />
                  </div>
                )}
                {entry.status === "menjawab" && entry.answer === "" && (
                  <p class="jk-note">Membaca percakapan sesi…</p>
                )}
                {entry.status === "gagal" && (
                  <p class="jk-error-line" role="alert">
                    {entry.error ?? "gagal menjawab pertanyaan sampingan"}
                  </p>
                )}
              </div>
            );
          })
        )}
      </div>
      <form
        class="jk-aside-form"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        {thread.length > 0 && !busy && (
          <div class="jk-aside-clear">
            <button type="button" class="jk-link-btn" onClick={() => clearAside(sessionId)}>
              Bersihkan
            </button>
          </div>
        )}
        <div class="jk-aside-capsule">
          <textarea
            ref={textareaRef}
            class="jk-input jk-aside-input"
            autocorrect="off"
            autocapitalize="off"
            spellcheck={false}
            rows={1}
            placeholder={
              thread.length === 0 ? "Tanya di samping…" : "Ajukan pertanyaan lanjutan…"
            }
            aria-label="Pertanyaan chat samping"
            value={draft}
            onInput={(event) => {
              const element = event.currentTarget as HTMLTextAreaElement;
              setDraft(element.value);
              autosize(element);
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
                event.preventDefault();
                submit();
              }
            }}
          />
          <div class="jk-aside-controls">
            <DictationButton dict={dict} />
            <button
              type="submit"
              class="jk-send"
              disabled={busy || draft.trim() === ""}
              aria-label="Tanya"
              title="Tanya"
            >
              <Icon name="send" />
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
