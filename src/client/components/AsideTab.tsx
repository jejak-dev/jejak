import { useEffect, useRef, useState } from "preact/hooks";
import type { ApiClient } from "../lib/api";
import {
  askAside,
  asideBusy,
  asideThread,
  clearAside,
  subscribeAside,
  type AsideEntry,
} from "../lib/aside-thread";
import { cleanMarkdownForSpeech } from "../lib/speech-out";
import { useSpeechOut } from "../lib/use-speech-out";
import { Markdown } from "./Markdown";
import { SpeakButton } from "./SpeakButton";

export interface AsideTabProps {
  api: Pick<ApiClient, "streamSideQuestion">;
  sessionId: string;
  /** False untuk sesi agent eksternal: chat samping tidak tersedia. */
  enabled: boolean;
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
  const listRef = useRef<HTMLDivElement | null>(null);
  const busy = thread.some((entry) => entry.status === "menjawab");
  const last = thread.at(-1);

  // Ikuti jawaban terbaru selama mengalir.
  useEffect(() => {
    const list = listRef.current;
    if (list !== null) list.scrollTop = list.scrollHeight;
  }, [thread.length, last?.answer, last?.status]);

  if (!enabled) {
    return (
      <div class="jk-panel-body">
        <p class="jk-panel-note">Chat samping tidak tersedia untuk sesi agent eksternal.</p>
      </div>
    );
  }

  const submit = (): void => {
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
          thread.map((entry) => (
            <div class="jk-aside-entry" key={entry.id}>
              <p class="jk-aside-question">{entry.question}</p>
              {entry.answer !== "" && (
                <div class="jk-aside-answer">
                  <Markdown
                    text={entry.answer}
                    actions={
                      entry.status !== "menjawab" &&
                      speech.supported &&
                      cleanMarkdownForSpeech(entry.answer) !== "" ? (
                        <SpeakButton
                          speaking={speech.activeKey === `${sessionId}:aside:${entry.id}`}
                          onToggle={() => speech.toggle(`${sessionId}:aside:${entry.id}`, entry.answer)}
                        />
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
          ))
        )}
      </div>
      <form
        class="jk-aside-form"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <textarea
          class="jk-input jk-aside-input"
          autocorrect="off"
          autocapitalize="off"
          spellcheck={false}
          rows={2}
          placeholder="Tanya di samping…"
          aria-label="Pertanyaan chat samping"
          value={draft}
          onInput={(event) => setDraft((event.currentTarget as HTMLTextAreaElement).value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
              event.preventDefault();
              submit();
            }
          }}
        />
        <div class="jk-aside-actions">
          {thread.length > 0 && !busy && (
            <button type="button" class="jk-link-btn" onClick={() => clearAside(sessionId)}>
              Bersihkan
            </button>
          )}
          <button
            type="submit"
            class="jk-button jk-button-primary"
            disabled={busy || draft.trim() === ""}
          >
            {busy ? "Menjawab…" : "Tanya"}
          </button>
        </div>
      </form>
    </div>
  );
}
