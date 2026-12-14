/** Logika murni pemilih mesin agent eksternal (ACP), model, upaya, dan penyimpanan lokal. */
import { EFFORT_LABELS } from "../../server/agent/effort";
import type { DropdownOption, DropdownSection, DropdownSubmenu } from "../components/Dropdown";
import { EFFORT_DESCRIPTION, effortChoice, effortLabel, type EffortChoice } from "./effort";

export const ENGINE_PREFIX = "mesin:";
export const STORAGE_ENGINE_MODEL = "jejak.engineModel";

export const ENGINE_EFFORT_LEVELS = ["low", "medium", "high", "xhigh"] as const;

export const ENGINE_EFFORT_OPTIONS: DropdownOption[] = [
  { value: "", label: "Bawaan" },
  ...ENGINE_EFFORT_LEVELS.map((level) => ({
    value: level,
    label: EFFORT_LABELS[level],
    ...(level === "medium" ? { badge: "Direkomendasikan" } : {}),
  })),
];

export type ProviderValue = { engine: string } | { profileId: string };

/** Bentuk nilai dropdown provider untuk mesin agent eksternal. */
export function engineProviderValue(id: string): string {
  return `${ENGINE_PREFIX}${id}`;
}

/** Urai nilai dropdown provider menjadi mesin eksternal atau profil biasa. */
export function parseProviderValue(value: string): ProviderValue {
  if (value.startsWith(ENGINE_PREFIX) && value.length > ENGINE_PREFIX.length) {
    return { engine: value.slice(ENGINE_PREFIX.length) };
  }
  return { profileId: value };
}

/** Nama tampilan mesin agent eksternal. */
export function engineLabel(id: string): string {
  if (id === "antigravity") return "Antigravity";
  return id;
}

/** Label model agent eksternal dari daftar server; string kosong berarti bawaan agent. */
export function agyModelLabel(
  models: readonly { value: string; name: string }[],
  value: string | undefined,
): string {
  if (value === undefined || value === "") return "Model bawaan agent";
  const found = models.find((entry) => entry.value === value);
  return found !== undefined && found.name !== "" ? found.name : value;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem?(key: string, value: string): void;
}

function defaultStorage(): StorageLike | undefined {
  try {
    if (typeof window !== "undefined" && window.localStorage !== undefined) {
      return window.localStorage;
    }
    if (typeof globalThis.localStorage !== "undefined") {
      return globalThis.localStorage;
    }
  } catch {
    return undefined;
  }
  return undefined;
}

function readEngineModelMap(storage?: StorageLike): Record<string, string> {
  const store = storage ?? defaultStorage();
  if (store === undefined) return {};
  try {
    const raw = store.getItem(STORAGE_ENGINE_MODEL);
    if (raw === null || raw === "") return {};
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return {};
    const out: Record<string, string> = {};
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof value === "string") out[key] = value;
    }
    return out;
  } catch {
    return {};
  }
}

/** Baca pilihan model terakhir untuk satu mesin; aman bila penyimpanan rusak. */
export function readEngineModel(engine: string, storage?: StorageLike): string {
  return readEngineModelMap(storage)[engine] ?? "";
}

/** Simpan pilihan model terakhir untuk satu mesin dalam peta JSON. */
export function writeEngineModel(engine: string, model: string, storage?: StorageLike): void {
  const store = storage ?? defaultStorage();
  if (store === undefined || typeof store.setItem !== "function") return;
  const map = readEngineModelMap(store);
  map[engine] = model;
  try {
    store.setItem(STORAGE_ENGINE_MODEL, JSON.stringify(map));
  } catch {
    // Penyimpanan opsional; kegagalan diabaikan.
  }
}

/** `max` ditampilkan sebagai Ekstra (xhigh) untuk mesin; opsi mesin hanya low/medium/high/xhigh. */
export function effortUntukMesin(effort: EffortChoice): EffortChoice {
  return effort === "max" ? "xhigh" : effort;
}

/** Bagian menu upaya khusus mesin agent eksternal. */
export function engineEffortSection(
  choice: EffortChoice,
  onSelect: (next: EffortChoice) => void,
): DropdownSection {
  return {
    description: EFFORT_DESCRIPTION,
    options: ENGINE_EFFORT_OPTIONS,
    value: effortUntukMesin(choice),
    onSelect: (value: string) => onSelect(effortUntukMesin(effortChoice(value))),
  };
}

/** Submenu "Upaya" khusus mesin agent eksternal pada menu model. */
export function engineEffortSubmenu(
  choice: EffortChoice,
  onSelect: (next: EffortChoice) => void,
): DropdownSubmenu {
  const normalized = effortUntukMesin(choice);
  return {
    ...engineEffortSection(normalized, onSelect),
    label: "Upaya",
    valueLabel: effortLabel(normalized),
  };
}

/** Peringatan tambahan saat memilih lewati izin untuk agent eksternal. */
export const ENGINE_BYPASS_WARNING =
  "Agent eksternal: sandbox Bash Jejak tidak berlaku, jadi perintah dan penulisan berkas berjalan langsung di komputermu tanpa batas folder. Penjaga rahasia tetap menahan akses ke berkas rahasia.";

/** Teks lencana sesi agent eksternal di header sesi. */
export function harnessBadgeLabel(harness: string, model?: string): string {
  const label = engineLabel(harness);
  const trimmed = model?.trim() ?? "";
  return trimmed === "" ? label : `${label} · ${trimmed}`;
}

/**
 * Teks model untuk lencana: nama tampilan model yang dilaporkan agent bila
 * cocok dengan pilihan sesi (atau pilihan kosong = bawaan), selain itu id pilihan.
 */
export function harnessBadgeModel(info: {
  model?: string;
  harnessActiveModel?: string;
  harnessActiveModelLabel?: string;
}): string | undefined {
  const chosen = info.model?.trim() ?? "";
  const active = info.harnessActiveModel;
  if (active !== undefined && (chosen === "" || chosen === active)) {
    return info.harnessActiveModelLabel ?? active;
  }
  return chosen === "" ? undefined : chosen;
}
