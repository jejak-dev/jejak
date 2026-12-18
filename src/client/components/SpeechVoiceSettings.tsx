import { useCallback, useEffect, useState } from "preact/hooks";
import { desktopBridge, type DesktopBridge } from "../lib/desktop";
import { DEFAULT_SPEECH_LANG, NATIVE_SPEECH_COMMANDS } from "../lib/speech-out";
import {
  VOICE_SAMPLE_TEXT,
  hasHighQualityVoice,
  listNativeVoices,
  readSpeechVoice,
  voiceOptions,
  writeSpeechVoice,
  type NativeVoice,
} from "../lib/speech-voice";
import { Select } from "./Select";

export interface SpeechVoiceSettingsViewProps {
  /** Suara terpasang; `undefined` saat memuat. */
  voices: readonly NativeVoice[] | undefined;
  /** Identifier terpilih; kosong = otomatis. */
  selected: string;
  /** Galat terakhir (mis. Coba dengar gagal). */
  error: string | undefined;
  onSelect: (id: string) => void;
  onPreview: () => void;
  onReload: () => void;
}

/** Tampilan kartu Suara narator tanpa hook; dipakai uji render tanpa DOM. */
export function SpeechVoiceSettingsView(props: SpeechVoiceSettingsViewProps) {
  const { voices, selected, error } = props;
  return (
    <section class="jk-feature-settings" aria-labelledby="jk-voice-title">
      <h2 class="jk-feature-title" id="jk-voice-title">
        Suara narator
      </h2>
      <p class="jk-help">
        Suara macOS untuk narator mode suara dan tombol Bacakan. Pilihan ini disimpan di Mac ini saja.
      </p>

      {voices === undefined ? (
        <p class="jk-note">Memuat daftar suara…</p>
      ) : (
        <div class="jk-narator-form">
          <div class="jk-narator-fields">
            <div class="jk-narator-field">
              <label class="jk-label" for="jk-voice-select">
                Suara
              </label>
              <Select
                id="jk-voice-select"
                value={selected}
                options={voiceOptions(voices, selected)}
                onChange={props.onSelect}
              />
            </div>
          </div>
          <div class="jk-narator-actions">
            <button type="button" class="jk-button jk-button-primary" onClick={props.onPreview}>
              Coba dengar
            </button>
            <button type="button" class="jk-button jk-button-secondary" onClick={props.onReload}>
              Muat ulang daftar
            </button>
          </div>
          {!hasHighQualityVoice(voices) && (
            <p class="jk-help">
              Belum ada suara Premium atau Ditingkatkan untuk bahasa Indonesia. Unduh lewat
              Pengaturan Sistem &gt; Aksesibilitas &gt; Konten Lisan &gt; Suara sistem &gt; Kelola
              Suara, pilih Indonesia, lalu tekan Muat ulang daftar. Suara Siri tidak bisa dipakai
              aplikasi lain.
            </p>
          )}
        </div>
      )}

      {error !== undefined && (
        <p class="jk-error-line" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}

/**
 * Kartu Suara narator di Pengaturan > Fitur. Hanya tampil di cangkang macOS
 * yang mengenal `bacakan_suara`; di peramban atau build lama tidak dirender.
 */
export function SpeechVoiceSettings({ bridge: injected }: { bridge?: DesktopBridge }) {
  // Sekali per kartu: `desktopBridge()` membuat objek baru tiap panggilan.
  const [bridge] = useState<DesktopBridge | undefined>(() => injected ?? desktopBridge());
  const [supported, setSupported] = useState<boolean | undefined>(undefined);
  const [voices, setVoices] = useState<NativeVoice[] | undefined>(undefined);
  const [selected, setSelected] = useState<string>(() => readSpeechVoice() ?? "");
  const [error, setError] = useState<string | undefined>(undefined);

  const load = useCallback(async (): Promise<void> => {
    setVoices(undefined);
    const list = await listNativeVoices(bridge, DEFAULT_SPEECH_LANG);
    setSupported(list !== undefined);
    setVoices(list ?? []);
  }, [bridge]);

  useEffect(() => {
    void load();
  }, [load]);

  const onSelect = useCallback((id: string): void => {
    writeSpeechVoice(id);
    setSelected(id);
    setError(undefined);
  }, []);

  const onPreview = useCallback((): void => {
    if (bridge === undefined) return;
    setError(undefined);
    bridge
      .invoke(NATIVE_SPEECH_COMMANDS.speak, {
        teks: VOICE_SAMPLE_TEXT,
        lang: DEFAULT_SPEECH_LANG,
        ...(selected === "" ? {} : { suara: selected }),
      })
      .catch((caught: unknown) => {
        setError(caught instanceof Error && caught.message !== "" ? caught.message : "Gagal memutar contoh suara.");
      });
  }, [bridge, selected]);

  if (supported === false || bridge === undefined) return null;

  return (
    <SpeechVoiceSettingsView
      voices={voices}
      selected={selected}
      error={error}
      onSelect={onSelect}
      onPreview={onPreview}
      onReload={() => void load()}
    />
  );
}
