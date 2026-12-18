import { Icon } from "./Icon";

export interface SpeakButtonProps {
  /** Sedang membacakan pesan ini. */
  speaking: boolean;
  /** Mulai membacakan atau hentikan bacaan. */
  onToggle: () => void;
}

/**
 * Tombol Bacakan/Berhenti di kaki jawaban agent, diletakkan di dekat tombol
 * salin. Sengaja tanpa hook supaya mudah diuji lewat penelusuran VNode.
 */
export function SpeakButton({ speaking, onToggle }: SpeakButtonProps) {
  const label = speaking ? "Berhenti" : "Bacakan";
  return (
    <button
      type="button"
      class={`jk-copy jk-speak${speaking ? " jk-speak-active" : ""}`}
      aria-pressed={speaking}
      aria-label={label}
      title={label}
      onClick={onToggle}
    >
      <Icon name={speaking ? "stop" : "volume"} />
      <span class="jk-speak-label">{label}</span>
    </button>
  );
}
