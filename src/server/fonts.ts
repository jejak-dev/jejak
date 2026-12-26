/**
 * Peta berkas font bundel: nama URL `/fonts/<nama>` -> path berkas woff2.
 *
 * Diimpor statis dengan `with { type: "file" }` agar ikut tertanam saat binary
 * dikompilasi (`bun build --compile`).
 */

import interNormal from "@fontsource-variable/inter/files/inter-latin-wght-normal.woff2" with { type: "file" };
import interItalic from "@fontsource-variable/inter/files/inter-latin-wght-italic.woff2" with { type: "file" };
import plexSansNormal from "@fontsource-variable/ibm-plex-sans/files/ibm-plex-sans-latin-wght-normal.woff2" with { type: "file" };
import plexSansItalic from "@fontsource-variable/ibm-plex-sans/files/ibm-plex-sans-latin-wght-italic.woff2" with { type: "file" };
import atkinsonNormal from "@fontsource-variable/atkinson-hyperlegible-next/files/atkinson-hyperlegible-next-latin-wght-normal.woff2" with { type: "file" };
import atkinsonItalic from "@fontsource-variable/atkinson-hyperlegible-next/files/atkinson-hyperlegible-next-latin-wght-italic.woff2" with { type: "file" };
import sourceSerifNormal from "@fontsource-variable/source-serif-4/files/source-serif-4-latin-wght-normal.woff2" with { type: "file" };
import sourceSerifItalic from "@fontsource-variable/source-serif-4/files/source-serif-4-latin-wght-italic.woff2" with { type: "file" };
import loraNormal from "@fontsource-variable/lora/files/lora-latin-wght-normal.woff2" with { type: "file" };
import loraItalic from "@fontsource-variable/lora/files/lora-latin-wght-italic.woff2" with { type: "file" };
import literataNormal from "@fontsource-variable/literata/files/literata-latin-wght-normal.woff2" with { type: "file" };
import literataItalic from "@fontsource-variable/literata/files/literata-latin-wght-italic.woff2" with { type: "file" };
import jetbrainsNormal from "@fontsource-variable/jetbrains-mono/files/jetbrains-mono-latin-wght-normal.woff2" with { type: "file" };
import firaNormal from "@fontsource-variable/fira-code/files/fira-code-latin-wght-normal.woff2" with { type: "file" };
import plexMono400 from "@fontsource/ibm-plex-mono/files/ibm-plex-mono-latin-400-normal.woff2" with { type: "file" };
import plexMono700 from "@fontsource/ibm-plex-mono/files/ibm-plex-mono-latin-700-normal.woff2" with { type: "file" };

export const FONT_FILES: Readonly<Record<string, string>> = {
  "inter-latin-wght-normal.woff2": interNormal,
  "inter-latin-wght-italic.woff2": interItalic,
  "ibm-plex-sans-latin-wght-normal.woff2": plexSansNormal,
  "ibm-plex-sans-latin-wght-italic.woff2": plexSansItalic,
  "atkinson-hyperlegible-next-latin-wght-normal.woff2": atkinsonNormal,
  "atkinson-hyperlegible-next-latin-wght-italic.woff2": atkinsonItalic,
  "source-serif-4-latin-wght-normal.woff2": sourceSerifNormal,
  "source-serif-4-latin-wght-italic.woff2": sourceSerifItalic,
  "lora-latin-wght-normal.woff2": loraNormal,
  "lora-latin-wght-italic.woff2": loraItalic,
  "literata-latin-wght-normal.woff2": literataNormal,
  "literata-latin-wght-italic.woff2": literataItalic,
  "jetbrains-mono-latin-wght-normal.woff2": jetbrainsNormal,
  "fira-code-latin-wght-normal.woff2": firaNormal,
  "ibm-plex-mono-latin-400-normal.woff2": plexMono400,
  "ibm-plex-mono-latin-700-normal.woff2": plexMono700,
};

export function fontFilePath(name: string): string | undefined {
  return Object.prototype.hasOwnProperty.call(FONT_FILES, name) ? FONT_FILES[name] : undefined;
}
