/** Pilihan "Upaya" model untuk menu komposer; logika murni. */
import {
  EFFORT_LABELS,
  EFFORT_LEVELS,
  isEffortLevel,
  type EffortLevel,
} from "../../server/agent/effort";
import type { DropdownOption } from "../components/Dropdown";

export type { EffortLevel };

/** `""` berarti bawaan model (opsi tidak dikirim). */
export type EffortChoice = EffortLevel | "";

export const EFFORT_DESCRIPTION =
  "Upaya yang lebih tinggi berarti respons yang lebih menyeluruh, tetapi butuh waktu lebih lama dan lebih cepat menghabiskan batas Anda.";

export const EFFORT_OPTIONS: DropdownOption[] = [
  { value: "", label: "Bawaan" },
  ...EFFORT_LEVELS.map((level) => ({
    value: level,
    label: EFFORT_LABELS[level],
    ...(level === "medium" ? { badge: "Direkomendasikan" } : {}),
  })),
];

/** Nilai tersimpan atau dari server; yang tak dikenal dianggap bawaan. */
export function effortChoice(value: unknown): EffortChoice {
  return isEffortLevel(value) ? value : "";
}

export function effortLabel(choice: EffortChoice): string {
  return choice === "" ? "Bawaan" : EFFORT_LABELS[choice];
}

/** Bagian menu berisi pilihan upaya; dipakai sebagai submenu atau menu sendiri. */
export function effortSection(choice: EffortChoice, onSelect: (next: EffortChoice) => void) {
  return {
    description: EFFORT_DESCRIPTION,
    options: EFFORT_OPTIONS,
    value: choice,
    onSelect: (value: string) => onSelect(effortChoice(value)),
  };
}

/** Submenu "Upaya" pada menu model. */
export function effortSubmenu(choice: EffortChoice, onSelect: (next: EffortChoice) => void) {
  return { ...effortSection(choice, onSelect), label: "Upaya", valueLabel: effortLabel(choice) };
}

/** Teks pudar chip model: nama provider dan upaya aktif; bawaan tak ditulis. */
export function modelChipDetail(provider: string | undefined, choice: EffortChoice): string | undefined {
  const parts = [provider, choice === "" ? undefined : effortLabel(choice)].filter(
    (part): part is string => part !== undefined && part !== "",
  );
  return parts.length === 0 ? undefined : parts.join(" · ");
}
