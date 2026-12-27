/** Tingkat kualitas video dan kebijakan turun otomatis (fungsi murni). */

export const QUALITY_PRESETS = {
  lancar: { maxSize: 800, bitRate: 3_000_000 },
  seimbang: { maxSize: 1024, bitRate: 4_000_000 },
  tajam: { maxSize: 1600, bitRate: 10_000_000 },
} as const;

export type QualityLevel = keyof typeof QUALITY_PRESETS;
export type QualityChoice = QualityLevel | "otomatis";
export type DeviceKind = "emulator" | "fisik";

export function parseQualityChoice(raw: string | null): QualityChoice | undefined {
  if (raw === null || raw === "" || raw === "otomatis") return "otomatis";
  return Object.hasOwn(QUALITY_PRESETS, raw) ? (raw as QualityLevel) : undefined;
}

export function initialQuality(choice: QualityChoice, kind: DeviceKind): QualityLevel {
  if (choice !== "otomatis") return choice;
  return kind === "emulator" ? "seimbang" : "tajam";
}

export function lowerQuality(level: QualityLevel): QualityLevel | undefined {
  if (level === "tajam") return "seimbang";
  return level === "seimbang" ? "lancar" : undefined;
}

export const WINDOW_FRAMES = 120;
/**
 * Jeda sepanjang ini berarti layar diam, bukan penyandi lambat: scrcpy
 * mengulang bingkai terakhir tiap ±100 ms (terukur 90-116 ms).
 */
const IDLE_GAP_US = 90_000;
/**
 * Sebanyak ini jeda diam berturut-turut mengosongkan jendela, supaya bingkai
 * lambat yang tercecer di antara jeda tidak menumpuk jadi vonis "kewalahan".
 */
const IDLE_RUN = 3;
const SLOW_GAP_US = 50_000;
/** p95 (peringkat terdekat) melewati batas bila sebanyak ini jeda lambat. */
const SLOW_LIMIT = WINDOW_FRAMES - Math.ceil(WINDOW_FRAMES * 0.95) + 1;
export const MAX_STEP_DOWNS = 2;

/** Jendela geser atas jeda pts bingkai bergerak; O(1) per bingkai. */
export class SlowFrameDetector {
  private readonly ring = new Uint8Array(WINDOW_FRAMES);
  private count = 0;
  private next = 0;
  private slow = 0;
  private last: number | undefined;
  private idle = 0;

  /** Catat pts satu bingkai; `true` bila p95 jeda > 50 ms. */
  add(ptsUs: number): boolean {
    const last = this.last;
    this.last = ptsUs;
    if (last === undefined) return false;
    const gap = ptsUs - last;
    if (gap >= IDLE_GAP_US) {
      if (++this.idle === IDLE_RUN) this.count = this.next = this.slow = 0;
      return false;
    }
    if (gap <= 0) return false;
    this.idle = 0;
    const slow = gap > SLOW_GAP_US ? 1 : 0;
    if (this.count === WINDOW_FRAMES) this.slow -= this.ring[this.next]!;
    else this.count++;
    this.ring[this.next] = slow;
    this.slow += slow;
    this.next = (this.next + 1) % WINDOW_FRAMES;
    return this.count === WINDOW_FRAMES && this.slow >= SLOW_LIMIT;
  }

  reset(): void {
    this.count = this.next = this.slow = this.idle = 0;
    this.last = undefined;
  }
}
