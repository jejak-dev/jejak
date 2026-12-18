import type { RegistryView } from "./registry-view";
import type { SelectOption } from "./select";

/** Pengaturan model narator tersimpan di server. */
export interface NaratorSettings {
  profileId?: string;
  model?: string;
}

/** Draf pengaturan di formulir Pengaturan (string kosong = bawaan). */
export interface NaratorSettingsDraft {
  profileId: string;
  model: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Baca pengaturan narator dari respons server; bentuk asing ditolak. */
export function parseNaratorSettings(raw: unknown): NaratorSettings | undefined {
  if (!isRecord(raw)) return undefined;
  const result: NaratorSettings = {};
  if (raw.profileId !== undefined && raw.profileId !== null) {
    if (typeof raw.profileId !== "string") return undefined;
    const trimmed = raw.profileId.trim();
    if (trimmed !== "") result.profileId = trimmed;
  }
  if (raw.model !== undefined && raw.model !== null) {
    if (typeof raw.model !== "string") return undefined;
    const trimmed = raw.model.trim();
    if (trimmed !== "") result.model = trimmed;
  }
  return result;
}

export function naratorDraftFrom(settings: NaratorSettings): NaratorSettingsDraft {
  return {
    profileId: settings.profileId ?? "",
    model: settings.model ?? "",
  };
}

export function naratorPayloadFrom(draft: NaratorSettingsDraft): NaratorSettings {
  const result: NaratorSettings = {};
  const profileId = draft.profileId.trim();
  const model = draft.model.trim();
  if (profileId !== "") result.profileId = profileId;
  if (model !== "") result.model = model;
  return result;
}

export function isNaratorSettingsDirty(
  draft: NaratorSettingsDraft,
  saved: NaratorSettings | undefined,
): boolean {
  if (saved === undefined) return false;
  return (
    draft.profileId.trim() !== (saved.profileId ?? "") ||
    draft.model.trim() !== (saved.model ?? "")
  );
}

/** Profil efektif yang sedang dijadikan acuan daftar model (terpilih atau profil aktif). */
export function targetNaratorProfile(
  registry: RegistryView | undefined,
  profileId: string,
): RegistryView["profiles"][number] | undefined {
  if (registry === undefined || registry.profiles.length === 0) return undefined;
  const chosenId = profileId.trim();
  if (chosenId !== "") {
    return registry.profiles.find((profile) => profile.id === chosenId);
  }
  const activeId = registry.activeProfileId;
  if (activeId !== undefined) {
    const active = registry.profiles.find((profile) => profile.id === activeId);
    if (active !== undefined) return active;
  }
  return registry.profiles[0];
}

/** Label pilihan bawaan: narator ikut model sesi yang sedang dibuka. */
export const NARATOR_DEFAULT_LABEL = "Bawaan (ikut model sesi yang sedang dibuka)";

/** Opsi profil untuk pemilih profil narator. */
export function naratorProfileOptions(
  registry: RegistryView | undefined,
  currentProfileId: string,
): SelectOption[] {
  const profiles = registry?.profiles ?? [];
  const options: SelectOption[] = [{ value: "", label: NARATOR_DEFAULT_LABEL }];
  for (const profile of profiles) {
    options.push({ value: profile.id, label: profile.name || profile.id });
  }
  const trimmed = currentProfileId.trim();
  if (trimmed !== "" && !profiles.some((profile) => profile.id === trimmed)) {
    options.push({ value: trimmed, label: `${trimmed} (tidak ditemukan)` });
  }
  return options;
}

/** Opsi model untuk profil narator terpilih; kosong bila profil tidak mendaftar model. */
export function naratorModelOptions(
  registry: RegistryView | undefined,
  profileId: string,
  currentModel: string,
): SelectOption[] | undefined {
  const profile = targetNaratorProfile(registry, profileId);
  if (profile === undefined || profile.models.length === 0) return undefined;
  const options: SelectOption[] = [
    {
      value: "",
      label:
        profileId.trim() === ""
          ? NARATOR_DEFAULT_LABEL
          : `Bawaan profil ${profile.name || profile.id}`,
    },
  ];
  for (const model of profile.models) {
    options.push({
      value: model.id,
      label: model.label !== undefined && model.label !== "" ? model.label : model.id,
      ...(model.label !== undefined && model.label !== model.id ? { hint: model.id } : {}),
    });
  }
  const trimmed = currentModel.trim();
  if (trimmed !== "" && !profile.models.some((model) => model.id === trimmed)) {
    options.push({ value: trimmed, label: `${trimmed} (tidak di daftar)` });
  }
  return options;
}
