import type { VoiceModeState } from "../lib/use-voice-mode";
import { VOICE_PHASE_LABELS } from "../lib/voice-mode";
import { Icon } from "./Icon";

export interface VoiceModePanelProps {
  /** Status mode suara dari `useVoiceMode`. */
  voice?: VoiceModeState;
}

/**
 * Panel kecil melayang di atas komposer selama mode suara aktif.
 *
 * Menampilkan indikator keadaan ("Mendengarkan…", "Berpikir…", "Berbicara…"),
 * transkrip ucapan terakhir, jawaban narator sebagai teks, dan tombol Selesai.
 * Tanpa hook agar mudah diuji lewat pohon VNode maupun DOM.
 */
export function VoiceModePanel({ voice }: VoiceModePanelProps) {
  if (voice === undefined || !voice.active) return null;

  const phaseLabel = VOICE_PHASE_LABELS[voice.phase];
  const hasTranscript = voice.transcript.trim() !== "";
  const hasAnswer = voice.answer.trim() !== "";

  return (
    <div
      class={`jk-voice-panel is-${voice.phase}`}
      role="region"
      aria-label="Mode suara narator"
    >
      <div class="jk-voice-panel-head">
        <div class="jk-voice-status" role="status" aria-live="polite">
          <span class="jk-voice-phase-dot" aria-hidden="true" />
          <Icon name="waveform" size={14} />
          <span class="jk-voice-phase-label">{phaseLabel}</span>
        </div>
        <div class="jk-voice-panel-actions">
          {voice.phase === "berbicara" && (
            <button
              type="button"
              class="jk-button jk-button-secondary jk-voice-cut"
              onClick={() => voice.interruptSpeaking()}
            >
              Potong
            </button>
          )}
          <button
            type="button"
            class="jk-button jk-button-secondary jk-voice-done"
            onClick={() => voice.stop()}
          >
            Selesai
          </button>
        </div>
      </div>

      <div class="jk-voice-panel-body">
        {hasTranscript && (
          <div class="jk-voice-row jk-voice-row-user">
            <span class="jk-voice-who">Kamu</span>
            <p class="jk-voice-transcript">{voice.transcript}</p>
          </div>
        )}
        {hasAnswer && (
          <div class="jk-voice-row jk-voice-row-narator" aria-live="polite">
            <span class="jk-voice-who">Narator</span>
            <p class="jk-voice-answer">{voice.answer}</p>
            {voice.answeredBy !== undefined && (
              <span class="jk-voice-via">via {voice.answeredBy}</span>
            )}
          </div>
        )}
        {!hasTranscript && !hasAnswer && (
          <p class="jk-voice-hint">
            Katakan pertanyaanmu, misalnya &ldquo;Progresnya gimana?&rdquo; atau &ldquo;Ada yang nunggu izin?&rdquo;
          </p>
        )}
      </div>
    </div>
  );
}
