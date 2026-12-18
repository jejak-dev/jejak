import { useCallback, useState } from "preact/hooks";
import {
  DEFAULT_TONE_LABEL,
  audioDataUrl,
  playNotifySound,
  readNotifyTone,
  toneFileError,
  writeNotifyTone,
  type NotifyTone,
} from "../lib/notify-tone";

export interface NotifyToneSettingsViewProps {
  tone: NotifyTone | undefined;
  error: string | undefined;
  onFile: (file: File) => void;
  onPreview: () => void;
  onReset: () => void;
}

/** Tampilan kartu Nada notifikasi tanpa hook; dipakai uji render tanpa DOM. */
export function NotifyToneSettingsView({ tone, error, onFile, onPreview, onReset }: NotifyToneSettingsViewProps) {
  return (
    <section class="jk-feature-settings" aria-labelledby="jk-tone-title">
      <h2 class="jk-feature-title" id="jk-tone-title">
        Nada notifikasi
      </h2>
      <p class="jk-help">
        Bunyi saat notifikasi desktop muncul (nyalakan Bunyi di menu lonceng). Berkas audio maksimal
        1 MB dan diputar paling lama 5 detik. Disimpan di perangkat ini saja.
      </p>
      <p class="jk-note">Nada: {tone === undefined ? DEFAULT_TONE_LABEL : tone.name}</p>
      <div class="jk-narator-actions">
        <label class="jk-button jk-button-primary">
          Unggah nada…
          <input
            type="file"
            accept="audio/*"
            class="jk-visually-hidden"
            aria-label="Unggah nada notifikasi"
            onChange={(event) => {
              const input = event.currentTarget as HTMLInputElement;
              const file = input.files?.[0];
              input.value = "";
              if (file !== undefined) onFile(file);
            }}
          />
        </label>
        <button type="button" class="jk-button jk-button-secondary" onClick={onPreview}>
          Coba dengar
        </button>
        {tone !== undefined && (
          <button type="button" class="jk-button jk-button-secondary" onClick={onReset}>
            Pakai {DEFAULT_TONE_LABEL.toLowerCase()}
          </button>
        )}
      </div>
      {error !== undefined && (
        <p class="jk-error-line" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}

function readDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error(`Gagal membaca ${file.name}.`));
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.readAsDataURL(file);
  });
}

/** Kartu Nada notifikasi di Pengaturan > Fitur. */
export function NotifyToneSettings() {
  const [tone, setTone] = useState<NotifyTone | undefined>(() => readNotifyTone());
  const [error, setError] = useState<string | undefined>(undefined);

  const onFile = useCallback(async (file: File): Promise<void> => {
    setError(undefined);
    const invalid = toneFileError(file);
    if (invalid !== undefined) {
      setError(invalid);
      return;
    }
    let dataUrl: string | undefined;
    try {
      dataUrl = audioDataUrl(await readDataUrl(file), file.name);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Gagal membaca berkas.");
      return;
    }
    if (dataUrl === undefined) {
      setError("Jenis audio tidak dikenali.");
      return;
    }
    const next = { name: file.name, dataUrl };
    if (!writeNotifyTone(next)) {
      setError("Penyimpanan perangkat penuh atau tidak tersedia. Coba berkas yang lebih kecil.");
      return;
    }
    setTone(next);
    void playNotifySound(next);
  }, []);

  const onReset = useCallback((): void => {
    writeNotifyTone(undefined);
    setTone(undefined);
    setError(undefined);
  }, []);

  return (
    <NotifyToneSettingsView
      tone={tone}
      error={error}
      onFile={(file) => void onFile(file)}
      onPreview={() => void playNotifySound(tone)}
      onReset={onReset}
    />
  );
}
