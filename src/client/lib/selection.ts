/** Teks yang diblok di percakapan: bentuk draf dan letak bilahnya; logika murni. */

/** Batas kutipan supaya pesan tetap muat. */
export const QUOTE_MAX_CHARS = 4000;

const ASIDE_LEAD = "/btw Tentang kutipan ini:";

/** Jadikan blok kutipan markdown; teks kosong menghasilkan string kosong. */
export function quoteMarkdown(text: string): string {
  let clean = text.replace(/\r\n?/g, "\n").trim();
  if (clean === "") return "";
  if (clean.length > QUOTE_MAX_CHARS) clean = `${clean.slice(0, QUOTE_MAX_CHARS)}…`;
  return clean
    .replace(/\n{3,}/g, "\n\n")
    .split("\n")
    .map((line) => (line.trim() === "" ? ">" : `> ${line}`))
    .join("\n");
}

/** Kutipan ditambahkan setelah teks yang sudah diketik; kursor di baris kosong. */
export function withQuote(current: string, quote: string): string {
  const before = current.trimEnd();
  return before === "" ? `${quote}\n\n` : `${before}\n\n${quote}\n\n`;
}

/**
 * Draf pertanyaan sampingan: `/btw`, kutipan, lalu teks yang sudah diketik
 * sebagai pertanyaannya.
 */
export function asideDraft(current: string, quote: string): string {
  const typed = current.replace(/^\s*\/btw\b/i, "").trim();
  return `${ASIDE_LEAD}\n${quote}\n\n${typed}`;
}

/**
 * Letak bilah (koordinat jendela): di tengah atas blok; di bawahnya bila tak
 * muat, atau pada layar sentuh (menu bawaan ponsel memakai sisi atas).
 */
export function toolbarPlacement(
  selection: { top: number; bottom: number; left: number; width: number },
  bar: { width: number; height: number },
  viewport: { width: number; height: number },
  touch: boolean,
): { top: number; left: number } {
  const gap = 8;
  const above = selection.top - bar.height - gap;
  const below = selection.bottom + gap;
  const preferred = touch || above < gap ? below : above;
  const top = Math.max(gap, Math.min(preferred, viewport.height - bar.height - gap));
  const centered = selection.left + selection.width / 2 - bar.width / 2;
  const left = Math.max(gap, Math.min(centered, viewport.width - bar.width - gap));
  return { top, left };
}
