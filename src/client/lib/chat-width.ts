import { paneWidth } from "./pane-width";

/** Lebar kolom chat (teks percakapan, komposer, pita Goal) yang bisa digeser. */
export const CHAT_WIDTH_STORAGE_KEY = "jejak.chatWidth";
export const CHAT_WIDTH_DEFAULT = 740;
export const CHAT_WIDTH_MIN = 520;
export const CHAT_WIDTH_MAX = 1800;
export const CHAT_WIDTH_STEP = 40;
/** Variabel CSS yang dibaca `.jk-col`, `.jk-reply-inner`, dan `.jk-goal-slot`. */
export const CHAT_WIDTH_CSS_VAR = "--chat-col";

export const chatWidth = paneWidth({
  key: CHAT_WIDTH_STORAGE_KEY,
  def: CHAT_WIDTH_DEFAULT,
  min: CHAT_WIDTH_MIN,
  max: CHAT_WIDTH_MAX,
  step: CHAT_WIDTH_STEP,
});

/**
 * Lebar kolom yang benar-benar dipakai: tak melebihi ruang yang tersedia,
 * supaya pegangan tetap menempel di tepi teks saat jendela sempit.
 */
export function fittedChatWidth(width: number, available: number | undefined): number {
  const clamped = chatWidth.clamp(width);
  if (available === undefined || !Number.isFinite(available) || available <= 0) return clamped;
  return Math.max(CHAT_WIDTH_MIN, Math.min(clamped, Math.round(available)));
}

/** Pasang lebar ke variabel CSS di `:root`. */
export function applyChatWidth(root: { style: { setProperty(name: string, value: string): void } } | undefined, width: number): void {
  root?.style.setProperty(CHAT_WIDTH_CSS_VAR, `${chatWidth.clamp(width)}px`);
}
