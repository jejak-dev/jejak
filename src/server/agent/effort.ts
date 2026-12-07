/**
 * Tingkat upaya (reasoning effort) model; modul murni, dipakai server dan klien.
 *
 * Nilainya mengikuti opsi `effort` SDK Agent. Tanpa pilihan, opsi itu tidak
 * dikirim sama sekali sehingga model memakai bawaannya sendiri.
 */
export const EFFORT_LEVELS = ["low", "medium", "high", "xhigh", "max"] as const;

export type EffortLevel = (typeof EFFORT_LEVELS)[number];

export const EFFORT_LABELS: Record<EffortLevel, string> = {
  low: "Rendah",
  medium: "Sedang",
  high: "Tinggi",
  xhigh: "Ekstra",
  max: "Maks",
};

export const EFFORT_INVALID_MESSAGE = `Field effort hanya ${EFFORT_LEVELS.join(", ")}.`;

export function isEffortLevel(value: unknown): value is EffortLevel {
  return (EFFORT_LEVELS as readonly unknown[]).includes(value);
}
