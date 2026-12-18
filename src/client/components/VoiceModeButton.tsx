import type { VoiceModeState } from "../lib/use-voice-mode";
import { Icon } from "./Icon";

export interface VoiceModeButtonProps {
  /** Status mode suara dari `useVoiceMode`; bila tidak tersedia tombol tidak tampil. */
  voice?: VoiceModeState;
  /** Nonaktifkan saat komposer sedang mengirim (tetap bisa diklik bila mode suara sudah aktif). */
  disabled?: boolean;
  /** Dipanggil sebelum mode suara dimulai (mis. untuk menghentikan dikte biasa). */
  onBeforeStart?: () => void;
}

/**
 * Tombol gelombang untuk membuka mode suara narator ("Bicara dengan Jejak").
 *
 * Tanpa hook: mudah diuji lewat pohon VNode tanpa DOM (pola `DictationButton`).
 */
export function VoiceModeButton({ voice, disabled, onBeforeStart }: VoiceModeButtonProps) {
  if (voice === undefined || !voice.available) return null;

  const tooltip = !voice.active
    ? "Bicara dengan Jejak"
    : voice.phase === "berbicara"
      ? "Potong dan dengarkan lagi"
      : "Hentikan mode suara";

  const onClick = (): void => {
    if (!voice.active) onBeforeStart?.();
    voice.tapButton();
  };

  return (
    <div class="jk-voice-wrap">
      {!voice.active && voice.notice !== undefined && (
        <div class="jk-voice-notice-pop" role="status">
          <p class="jk-note jk-voice-notice">{voice.notice}</p>
          <button
            type="button"
            class="jk-icon-btn jk-voice-notice-close"
            aria-label="Tutup pesan mode suara"
            title="Tutup"
            onClick={() => voice.dismissNotice()}
          >
            <Icon name="close" size={12} />
          </button>
        </div>
      )}
      <button
        type="button"
        class={`jk-voice-btn${voice.active ? ` is-active is-${voice.phase}` : ""}`}
        aria-pressed={voice.active}
        aria-label={tooltip}
        title={tooltip}
        disabled={disabled === true && !voice.active}
        onClick={onClick}
      >
        <Icon name="waveform" />
        {voice.active && <span class="jk-voice-dot" aria-hidden="true" />}
      </button>
    </div>
  );
}
