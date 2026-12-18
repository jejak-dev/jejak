import { useCallback, useEffect, useState } from "preact/hooks";
import type { ApiClient } from "../lib/api";
import { featureErrorMessage } from "../lib/features";
import {
  isNaratorSettingsDirty,
  naratorDraftFrom,
  naratorModelOptions,
  naratorPayloadFrom,
  naratorProfileOptions,
  targetNaratorProfile,
  type NaratorSettings,
  type NaratorSettingsDraft,
} from "../lib/narator-settings";
import type { RegistryView } from "../lib/registry-view";
import { Select } from "./Select";

export interface NaratorSettingsViewProps {
  /** Pengaturan terakhir dari server. */
  saved: NaratorSettings | undefined;
  /** Draf pilihan profil dan model di formulir. */
  draft: NaratorSettingsDraft;
  /** Registry provider untuk pilihan profil dan model. */
  registry: RegistryView | undefined;
  /** Sedang memuat dari server. */
  loading: boolean;
  /** Sedang menyimpan ke server. */
  saving: boolean;
  /** Baru saja berhasil disimpan. */
  savedOk: boolean;
  /** Galat terakhir (ditampilkan sebaris). */
  error: string | undefined;
  /** Profil diganti. */
  onProfileChange: (profileId: string) => void;
  /** Model diganti. */
  onModelChange: (model: string) => void;
  /** Simpan pilihan ke server. */
  onSave: () => void;
  /** Kembalikan ke bawaan (profil dan model kosong). */
  onReset: () => void;
}

/** Tampilan kartu Model narator tanpa hook; dipakai uji render tanpa DOM. */
export function NaratorSettingsView(props: NaratorSettingsViewProps) {
  const { saved, draft, registry, loading, saving, savedOk, error } = props;
  const profiles = registry?.profiles ?? [];
  const showProfile = profiles.length > 1 || draft.profileId.trim() !== "";
  const profileOptions = naratorProfileOptions(registry, draft.profileId);
  const modelOptions = naratorModelOptions(registry, draft.profileId, draft.model);
  const dirty = isNaratorSettingsDirty(draft, saved);
  const hasCustom = draft.profileId.trim() !== "" || draft.model.trim() !== "";
  // Saat profil Bawaan, model ikut sesi yang dibuka; daftar model profil aktif
  // justru menyesatkan, jadi kolom model hanya tampil bila profil dipilih.
  const showModel = !showProfile || hasCustom;

  const onSubmit = (event: Event): void => {
    event.preventDefault();
    if (!dirty || saving) return;
    props.onSave();
  };

  return (
    <section class="jk-feature-settings" aria-labelledby="jk-narator-title">
      <h2 class="jk-feature-title" id="jk-narator-title">
        Model narator
      </h2>
      <p class="jk-help">
        Narator menjawab pertanyaan suara tentang progres sesi tanpa memakai tool. Biarkan
        Bawaan supaya narator memakai model sesi yang sedang kamu buka (di layar awal: profil
        aktif). Pilih profil dan model sendiri bila ingin narator selalu memakai model yang
        cepat.
      </p>

      {loading && <p class="jk-note">Memuat pengaturan narator…</p>}

      {error !== undefined && (
        <p class="jk-error-line" role="alert">
          {error}
        </p>
      )}

      {!loading && saved !== undefined && (
        <form class="jk-narator-form" onSubmit={onSubmit}>
          <div class="jk-narator-fields">
            {showProfile && (
              <div class="jk-narator-field">
                <label class="jk-label" for="jk-narator-profile">
                  Profil provider
                </label>
                <Select
                  id="jk-narator-profile"
                  value={draft.profileId}
                  options={profileOptions}
                  disabled={saving}
                  onChange={props.onProfileChange}
                />
              </div>
            )}

            {showModel && (
              <div class="jk-narator-field">
                <label class="jk-label" for="jk-narator-model">
                  Model narator
                </label>
                {modelOptions !== undefined ? (
                  <Select
                    id="jk-narator-model"
                    value={draft.model}
                    options={modelOptions}
                    disabled={saving}
                    onChange={props.onModelChange}
                  />
                ) : (
                  <input
                    id="jk-narator-model"
                    type="text"
                    class="jk-input"
                    value={draft.model}
                    placeholder="Kosongkan untuk model bawaan"
                    disabled={saving}
                    onInput={(event) =>
                      props.onModelChange((event.currentTarget as HTMLInputElement).value)
                    }
                  />
                )}
              </div>
            )}
          </div>

          <div class="jk-narator-actions">
            <button
              type="submit"
              class="jk-button jk-button-primary"
              disabled={!dirty || saving}
            >
              {saving ? "Menyimpan…" : "Simpan"}
            </button>
            {hasCustom && (
              <button
                type="button"
                class="jk-button jk-button-secondary"
                disabled={saving}
                onClick={props.onReset}
              >
                Pakai bawaan
              </button>
            )}
            {savedOk && !dirty && (
              <span class="jk-note" role="status">
                Tersimpan.
              </span>
            )}
          </div>
        </form>
      )}
    </section>
  );
}

/** Kartu pengaturan Model narator di Pengaturan > Fitur. */
export function NaratorSettings({
  api,
  registry,
}: {
  api: ApiClient;
  registry: RegistryView | undefined;
}) {
  const [saved, setSaved] = useState<NaratorSettings | undefined>(undefined);
  const [draft, setDraft] = useState<NaratorSettingsDraft>({ profileId: "", model: "" });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [savedOk, setSavedOk] = useState(false);
  const [error, setError] = useState<string | undefined>(undefined);

  const load = useCallback(async (): Promise<void> => {
    setLoading(true);
    try {
      const next = await api.getNaratorSettings();
      setSaved(next);
      setDraft(naratorDraftFrom(next));
      setError(undefined);
    } catch (caught) {
      setError(featureErrorMessage(caught));
    } finally {
      setLoading(false);
    }
  }, [api]);

  useEffect(() => {
    void load();
  }, [load]);

  const persist = useCallback(
    async (nextDraft: NaratorSettingsDraft): Promise<void> => {
      setSaving(true);
      setError(undefined);
      setSavedOk(false);
      try {
        const stored = await api.putNaratorSettings(naratorPayloadFrom(nextDraft));
        setSaved(stored);
        setDraft(naratorDraftFrom(stored));
        setSavedOk(true);
      } catch (caught) {
        setError(featureErrorMessage(caught));
      } finally {
        setSaving(false);
      }
    },
    [api],
  );

  const onProfileChange = useCallback(
    (profileId: string): void => {
      setSavedOk(false);
      setError(undefined);
      setDraft((current) => {
        const nextProfile = targetNaratorProfile(registry, profileId);
        const keepModel =
          current.model !== "" &&
          nextProfile !== undefined &&
          (nextProfile.models.length === 0 ||
            nextProfile.models.some((model) => model.id === current.model));
        return { profileId, model: keepModel ? current.model : "" };
      });
    },
    [registry],
  );

  const onModelChange = useCallback((model: string): void => {
    setSavedOk(false);
    setError(undefined);
    setDraft((current) => ({ ...current, model }));
  }, []);

  const onSave = useCallback((): void => {
    void persist(draft);
  }, [draft, persist]);

  const onReset = useCallback((): void => {
    void persist({ profileId: "", model: "" });
  }, [persist]);

  return (
    <NaratorSettingsView
      saved={saved}
      draft={draft}
      registry={registry}
      loading={loading}
      saving={saving}
      savedOk={savedOk}
      error={error}
      onProfileChange={onProfileChange}
      onModelChange={onModelChange}
      onSave={onSave}
      onReset={onReset}
    />
  );
}
