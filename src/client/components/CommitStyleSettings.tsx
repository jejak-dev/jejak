import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import type { ApiClient } from "../lib/api";
import { featureErrorMessage } from "../lib/features";
import {
  COMMIT_STYLE_DEFINITIONS,
  COMMIT_STYLES,
  commitExample,
  DEFAULT_TEMPLATE,
  defaultCommitStyle,
  MAX_ATTRIBUTION_CHARS,
  MAX_TEMPLATE_CHARS,
  parseCommitStyle,
  TEMPLATE_PLACEHOLDERS,
  type CommitAttribution,
  type CommitLanguage,
  type CommitStyle,
  type CommitStyleSettings as Settings,
} from "../../shared/commit-style";

const LANGUAGE_LABELS: readonly [CommitLanguage, string][] = [
  ["ikuti-repo", "Ikuti repo"],
  ["id", "Indonesia"],
  ["en", "Inggris"],
];

const ATTRIBUTION_LABELS: readonly [CommitAttribution, string][] = [
  ["tanpa", "Tanpa nama AI"],
  ["claude", "Claude (bawaan)"],
  ["kustom", "Teks sendiri"],
];

/** Terapkan pilihan; gaya kustom tanpa templat memakai templat bawaan. */
export function withCommitChoice(current: Settings, patch: Partial<Settings>): Settings {
  const next = { ...current, ...patch };
  if (next.style === "kustom" && (next.template?.trim() ?? "") === "") {
    next.template = DEFAULT_TEMPLATE;
  }
  return next;
}

/** Bentuk yang boleh disimpan; `undefined` bila isian belum lengkap atau tak sah. */
export function commitStylePayload(form: Settings): Settings | undefined {
  try {
    return parseCommitStyle(form);
  } catch {
    return undefined;
  }
}

export interface CommitStyleSettingsViewProps {
  form: Settings | undefined;
  loading: boolean;
  saving: boolean;
  savedOk: boolean;
  error: string | undefined;
  /** Pilihan radio: disimpan langsung. */
  onChoose: (patch: Partial<Settings>) => void;
  /** Ketikan templat atau teks atribusi. */
  onEdit: (patch: Partial<Settings>) => void;
  /** Simpan isian teks (blur atau tombol Simpan). */
  onSave: () => void;
}

/** Kartu "Pesan commit" tanpa hook; dipakai uji render tanpa DOM. */
export function CommitStyleSettingsView(props: CommitStyleSettingsViewProps) {
  const form = props.form;
  return (
    <section class="jk-feature-settings" aria-labelledby="jk-commit-style-title">
      <h2 class="jk-feature-title" id="jk-commit-style-title">
        Pesan commit
      </h2>
      <p class="jk-help">
        Gaya yang dipakai agent saat membuat commit dan tombol "Buat pesan" di tab Git. Berlaku
        mulai giliran berikutnya.
      </p>

      {props.loading && <p class="jk-note">Memuat pengaturan pesan commit…</p>}
      {props.error !== undefined && (
        <p class="jk-error-line" role="alert">
          {props.error}
        </p>
      )}

      {form !== undefined && (
        <div class="jk-commit-style">
          <fieldset class="jk-commit-style-group">
            <legend class="jk-label">Gaya</legend>
            {COMMIT_STYLES.map((style: CommitStyle) => (
              <label class="jk-commit-style-option" key={style}>
                <input
                  type="radio"
                  name="jk-commit-style"
                  value={style}
                  checked={form.style === style}
                  onChange={() => props.onChoose({ style })}
                />
                <span class="jk-commit-style-text">
                  <span class="jk-feature-name">{COMMIT_STYLE_DEFINITIONS[style].label}</span>
                  <span class="jk-note">{COMMIT_STYLE_DEFINITIONS[style].description}</span>
                  <pre class="jk-commit-style-example">{commitExample(style, form)}</pre>
                </span>
              </label>
            ))}
          </fieldset>

          {form.style === "kustom" && (
            <div class="jk-commit-style-field">
              <label class="jk-label" for="jk-commit-template">
                Templat
              </label>
              <textarea
                id="jk-commit-template"
                class="jk-textarea"
                rows={5}
                maxLength={MAX_TEMPLATE_CHARS}
                value={form.template ?? ""}
                onInput={(event) =>
                  props.onEdit({ template: (event.currentTarget as HTMLTextAreaElement).value })
                }
                onBlur={props.onSave}
              />
              <p class="jk-note">
                Penanda: {TEMPLATE_PLACEHOLDERS.join(" ")}. Contoh di atas ikut berubah saat kamu
                mengetik.
              </p>
              <button type="button" class="jk-button jk-button-primary" onClick={props.onSave}>
                Simpan
              </button>
            </div>
          )}

          <fieldset class="jk-commit-style-group jk-radio-group">
            <legend class="jk-label">Bahasa</legend>
            {LANGUAGE_LABELS.map(([language, label]) => (
              <label class="jk-radio" key={language}>
                <input
                  type="radio"
                  name="jk-commit-language"
                  value={language}
                  checked={form.language === language}
                  onChange={() => props.onChoose({ language })}
                />
                {label}
              </label>
            ))}
          </fieldset>

          <fieldset class="jk-commit-style-group jk-radio-group">
            <legend class="jk-label">Atribusi</legend>
            {ATTRIBUTION_LABELS.map(([attribution, label]) => (
              <label class="jk-radio" key={attribution}>
                <input
                  type="radio"
                  name="jk-commit-attribution"
                  value={attribution}
                  checked={form.attribution === attribution}
                  onChange={() => props.onChoose({ attribution })}
                />
                {label}
              </label>
            ))}
          </fieldset>

          {form.attribution === "kustom" && (
            <div class="jk-commit-style-field">
              <label class="jk-label" for="jk-commit-attribution-text">
                Teks atribusi
              </label>
              <input
                id="jk-commit-attribution-text"
                type="text"
                class="jk-input"
                maxLength={MAX_ATTRIBUTION_CHARS}
                value={form.customAttribution ?? ""}
                placeholder="Assisted-by: tim-platform"
                onInput={(event) =>
                  props.onEdit({
                    customAttribution: (event.currentTarget as HTMLInputElement).value,
                  })
                }
                onBlur={props.onSave}
              />
              <button type="button" class="jk-button jk-button-primary" onClick={props.onSave}>
                Simpan
              </button>
            </div>
          )}

          {props.saving && <p class="jk-note">Menyimpan…</p>}
          {props.savedOk && !props.saving && (
            <p class="jk-note" role="status">
              Tersimpan.
            </p>
          )}
        </div>
      )}
    </section>
  );
}

/** Kartu pengaturan gaya pesan commit di Pengaturan > Fitur. */
export function CommitStyleSettings({ api }: { api: ApiClient }) {
  const [form, setForm] = useState<Settings | undefined>(undefined);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [savedOk, setSavedOk] = useState(false);
  const [error, setError] = useState<string | undefined>(undefined);
  const formRef = useRef<Settings>(defaultCommitStyle());
  const sentRef = useRef("");
  const queueRef = useRef<Promise<void>>(Promise.resolve());
  const pendingRef = useRef(0);

  const show = (next: Settings): void => {
    formRef.current = next;
    setForm(next);
  };

  useEffect(() => {
    void (async () => {
      try {
        const stored = await api.getCommitStyle();
        sentRef.current = JSON.stringify(commitStylePayload(stored));
        show(stored);
        setError(undefined);
      } catch (caught) {
        setError(featureErrorMessage(caught));
      } finally {
        setLoading(false);
      }
    })();
  }, [api]);

  // Penyimpanan diantrekan agar urutan di server sama dengan urutan pilihan.
  const save = useCallback((): void => {
    const payload = commitStylePayload(formRef.current);
    if (payload === undefined) return;
    const key = JSON.stringify(payload);
    if (key === sentRef.current) return;
    sentRef.current = key;
    pendingRef.current += 1;
    setSaving(true);
    setSavedOk(false);
    queueRef.current = queueRef.current.then(async () => {
      try {
        await api.putCommitStyle(payload);
        setSavedOk(true);
        setError(undefined);
      } catch (caught) {
        sentRef.current = "";
        setError(featureErrorMessage(caught));
      } finally {
        pendingRef.current -= 1;
        if (pendingRef.current === 0) setSaving(false);
      }
    });
  }, [api]);

  const onEdit = (patch: Partial<Settings>): void => {
    setSavedOk(false);
    show({ ...formRef.current, ...patch });
  };

  const onChoose = (patch: Partial<Settings>): void => {
    setSavedOk(false);
    show(withCommitChoice(formRef.current, patch));
    save();
  };

  return (
    <CommitStyleSettingsView
      form={form}
      loading={loading}
      saving={saving}
      savedOk={savedOk}
      error={error}
      onChoose={onChoose}
      onEdit={onEdit}
      onSave={save}
    />
  );
}
