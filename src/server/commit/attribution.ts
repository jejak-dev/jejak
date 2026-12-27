/**
 * Pendeteksi atribusi Claude/Anthropic pada pesan commit dan deskripsi PR/MR.
 * Hanya atribusi AI yang dikenali; co-author manusia (termasuk yang bernama
 * Claude) tidak boleh ikut tertangkap.
 */

import type { CommitStyleSettings } from "../../shared/commit-style";

// Argumen shell: potongan berkutip boleh menempel pada potongan polos.
const WORD = String.raw`(?:"(?:\\.|[^"\\])*"|'[^']*'|[^\s"';|&])+`;
const GIT_COMMIT = new RegExp(
  String.raw`\bgit(?:\.exe)?(?:\s+(?:-[Cc]\s+${WORD}|--?[A-Za-z][\w-]*(?:=${WORD})?))*\s+commit(?![\w-])`,
);
const PR_COMMAND = /\bgh\s+pr\s+(?:create|edit)\b|\bglab\s+mr\s+(?:create|update)\b/;

// Trailer dikenali di awal baris, atau tepat setelah flag pesan.
const START = String.raw`(?:^|(?:\s-[A-Za-z]*[mbd]|--message|--body|--description|--trailer)(?:\s+|=)?\$?["'])[ \t]*`;
const CO_AUTHOR = new RegExp(
  `${START}(?:--trailer[= ]+["']?)?co-authored-by[ \\t]*[:=][ \\t]*([^<\\n"']*?)[ \\t]*(?:<([^>\\n]*)>|(?=["'\\n]|$))`,
  "gim",
);
const GENERATED = new RegExp(
  `${START}(?:🤖[ \\t]*)?generated with[ \\t]+\\[?(?:claude\\b|anthropic\\b)`,
  "im",
);

const MODEL_NAME =
  /^claude(?:[ -](?:code|opus|sonnet|haiku|fable|mythos|instant|\d+(?:\.\d+)*))+(?:\s*\([^)]*\))?$/i;

function isAiAuthor(name: string, email: string): boolean {
  if (/^(?:no-?reply|claude)@anthropic\.com$/i.test(email.trim())) return true;
  const trimmed = name.trim();
  if (MODEL_NAME.test(trimmed)) return true;
  return email.trim() === "" && /^(?:claude|anthropic)$/i.test(trimmed);
}

/** Apakah teks memuat baris atribusi Claude/Anthropic. */
export function hasAiAttribution(text: string): boolean {
  // `\n` literal (mis. `$'...\n...'`) diperlakukan sebagai baris baru.
  const normalized = text.replace(/\\r/g, "").replace(/\\n/g, "\n");
  if (GENERATED.test(normalized)) return true;
  for (const match of normalized.matchAll(CO_AUTHOR)) {
    if (isAiAuthor(match[1] ?? "", match[2] ?? "")) return true;
  }
  return false;
}

/**
 * Atribusi AI ditolak kecuali pengguna memilih bawaan Claude, atau teks
 * atribusinya sendiri memang menyebut Claude/Anthropic.
 */
export function forbidsAiAttribution(settings: CommitStyleSettings): boolean {
  if (settings.attribution === "claude") return false;
  return settings.attribution === "tanpa" || !hasAiAttribution(settings.customAttribution ?? "");
}

/** Perintah Bash yang membuat commit/PR/MR sambil membawa atribusi AI. */
export function commandCarriesAiAttribution(command: string): boolean {
  if (!GIT_COMMIT.test(command) && !PR_COMMAND.test(command)) return false;
  return hasAiAttribution(command);
}

export const ATTRIBUTION_DENY_REASON =
  "Pengaturan Jejak melarang atribusi AI. Ulangi perintah yang sama tanpa baris Co-Authored-By yang menyebut Claude/Anthropic dan tanpa baris \"Generated with Claude Code\". Co-author manusia tetap boleh.";

/** Buang baris atribusi AI dari pesan (dipakai pada draf). */
export function stripAiAttribution(message: string): string {
  return message
    .split("\n")
    .filter((line) => !hasAiAttribution(line))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
