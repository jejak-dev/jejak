/**
 * Gaya pesan commit: satu sumber untuk server (aturan yang dikirim ke agent)
 * dan klien (penjelasan serta contoh di Pengaturan). Tanpa I/O.
 */

export const COMMIT_STYLES = [
  "ikuti-repo",
  "conventional",
  "gitmoji",
  "ringkas",
  "rinci",
  "tiket",
  "kustom",
] as const;
export type CommitStyle = (typeof COMMIT_STYLES)[number];

export const COMMIT_LANGUAGES = ["ikuti-repo", "id", "en"] as const;
export type CommitLanguage = (typeof COMMIT_LANGUAGES)[number];

export const COMMIT_ATTRIBUTIONS = ["tanpa", "claude", "kustom"] as const;
export type CommitAttribution = (typeof COMMIT_ATTRIBUTIONS)[number];

export const MAX_ATTRIBUTION_CHARS = 200;
export const MAX_TEMPLATE_CHARS = 2000;
export const MAX_TITLE_CHARS = 72;

export interface CommitStyleSettings {
  style: CommitStyle;
  language: CommitLanguage;
  attribution: CommitAttribution;
  customAttribution?: string;
  template?: string;
}

export function defaultCommitStyle(): CommitStyleSettings {
  return { style: "ikuti-repo", language: "ikuti-repo", attribution: "tanpa" };
}

const KEYS = ["style", "language", "attribution", "customAttribution", "template"];
// Baris baru dan tab sah; karakter kontrol lain tidak.
const BAD_CONTROL_RE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/;

export class CommitStyleError extends Error {
  readonly code = "tidak-valid" as const;

  constructor(message: string) {
    super(message);
    this.name = "CommitStyleError";
  }
}

function pick<T extends string>(value: unknown, allowed: readonly T[], field: string): T {
  if (typeof value !== "string" || !(allowed as readonly string[]).includes(value)) {
    throw new CommitStyleError(`Field "${field}" harus salah satu dari: ${allowed.join(", ")}.`);
  }
  return value as T;
}

function optionalText(value: unknown, field: string, max: number): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string") {
    throw new CommitStyleError(`Field "${field}" harus berupa teks.`);
  }
  const text = value.replace(/\r\n?/g, "\n").trim();
  if (text === "") return undefined;
  if (text.length > max) {
    throw new CommitStyleError(`Field "${field}" maksimal ${max} karakter.`);
  }
  if (BAD_CONTROL_RE.test(text)) {
    throw new CommitStyleError(`Field "${field}" memuat karakter kontrol yang tidak valid.`);
  }
  return text;
}

/** Validasi ketat; dipakai rute, berkas simpanan, dan klien. */
export function parseCommitStyle(raw: unknown): CommitStyleSettings {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    throw new CommitStyleError("Pengaturan pesan commit harus berupa objek JSON.");
  }
  const record = raw as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (!KEYS.includes(key)) throw new CommitStyleError(`Field "${key}" tidak dikenal.`);
  }
  const result: CommitStyleSettings = {
    style: pick(record.style, COMMIT_STYLES, "style"),
    language: pick(record.language, COMMIT_LANGUAGES, "language"),
    attribution: pick(record.attribution, COMMIT_ATTRIBUTIONS, "attribution"),
  };
  const custom = optionalText(record.customAttribution, "customAttribution", MAX_ATTRIBUTION_CHARS);
  const template = optionalText(record.template, "template", MAX_TEMPLATE_CHARS);
  if (custom !== undefined) result.customAttribution = custom;
  if (template !== undefined) result.template = template;
  if (result.style === "kustom" && result.template === undefined) {
    throw new CommitStyleError("Gaya kustom membutuhkan templat.");
  }
  if (result.attribution === "kustom" && result.customAttribution === undefined) {
    throw new CommitStyleError("Atribusi teks sendiri tidak boleh kosong.");
  }
  return result;
}

export interface CommitStyleDefinition {
  label: string;
  description: string;
  /** Aturan yang dikirim ke agent. */
  rules: string;
  /** Contoh lengkap untuk kasus yang sama. */
  example: { id: string; en: string };
}

export const COMMIT_TYPES: readonly { type: string; emoji: string; meaning: string }[] = [
  { type: "feat", emoji: "✨", meaning: "fitur baru" },
  { type: "fix", emoji: "🐛", meaning: "perbaikan bug" },
  { type: "docs", emoji: "📝", meaning: "dokumentasi" },
  { type: "refactor", emoji: "♻️", meaning: "ubah struktur tanpa ubah perilaku" },
  { type: "perf", emoji: "⚡️", meaning: "kinerja" },
  { type: "test", emoji: "✅", meaning: "tes" },
  { type: "build", emoji: "📦", meaning: "build atau dependensi" },
  { type: "ci", emoji: "👷", meaning: "konfigurasi CI" },
  { type: "chore", emoji: "🔧", meaning: "perawatan lain" },
  { type: "revert", emoji: "⏪️", meaning: "membatalkan commit" },
];

const CONVENTIONAL_RULES =
  `Format Conventional Commits: \`tipe(lingkup): judul\`. Tipe: ${COMMIT_TYPES.map(
    (item) => `${item.type} (${item.meaning})`,
  ).join(", ")}. Lingkup opsional. Perubahan yang merusak ditandai \`!\` setelah tipe/lingkup atau baris \`BREAKING CHANGE:\`. ` +
  `Judul maksimal ${MAX_TITLE_CHARS} karakter. Isi opsional 1-2 kalimat alasan, dipisah satu baris kosong.`;

export const COMMIT_STYLE_DEFINITIONS: Record<CommitStyle, CommitStyleDefinition> = {
  "ikuti-repo": {
    label: "Ikuti repo",
    description: "Meniru gaya dan bahasa commit yang sudah ada di repo.",
    rules:
      "Baca `git log -15 --format=%B` lalu ikuti gaya dan bahasanya. Bila repo kosong atau gayanya tak konsisten, pakai Conventional Commits (`tipe(lingkup): judul`, judul maksimal 72 karakter).",
    example: {
      id: "Riwayat repo:\n  Tambah filter status di daftar draft\n  Perbaiki nomor halaman laporan\nPesan baru:\n  Wajibkan lampiran saat simpan draft",
      en: "Repo history:\n  Add status filter to the draft list\n  Fix report page numbers\nNew message:\n  Require attachment when saving a draft",
    },
  },
  conventional: {
    label: "Conventional Commits",
    description: "Judul bertipe dan berlingkup, dengan alasan singkat bila perlu.",
    rules: CONVENTIONAL_RULES,
    example: {
      id: "feat(lampiran): wajibkan lampiran saat simpan draft\n\nDraft tanpa lampiran selalu ditolak saat pemeriksaan, jadi dicegah sejak disimpan.",
      en: "feat(attachment): require attachment when saving a draft\n\nDrafts without one were always rejected at review, so block them on save.",
    },
  },
  gitmoji: {
    label: "Gitmoji",
    description: "Conventional Commits dengan emoji sesuai tipe di depan judul.",
    rules: `${CONVENTIONAL_RULES} Awali judul dengan emoji sesuai tipe: ${COMMIT_TYPES.map(
      (item) => `${item.emoji} ${item.type}`,
    ).join(", ")}.`,
    example: {
      id: "✨ feat(lampiran): wajibkan lampiran saat simpan draft",
      en: "✨ feat(attachment): require attachment when saving a draft",
    },
  },
  ringkas: {
    label: "Ringkas",
    description: "Satu baris kalimat perintah, tanpa isi.",
    rules: `Satu baris saja, kalimat perintah, maksimal ${MAX_TITLE_CHARS} karakter, tanpa awalan tipe dan tanpa isi.`,
    example: {
      id: "Wajibkan lampiran saat simpan draft",
      en: "Require attachment when saving a draft",
    },
  },
  rinci: {
    label: "Rinci",
    description: "Judul disertai alasan, daftar perubahan, dan cara ujinya.",
    rules: `Judul kalimat perintah maksimal ${MAX_TITLE_CHARS} karakter, lalu bagian \`Mengapa:\`, \`Perubahan:\` (butir "- "), dan \`Uji:\`. \`Uji:\` hanya memuat yang benar-benar dijalankan; hilangkan bila tidak ada yang dijalankan.`,
    example: {
      id: "Wajibkan lampiran saat simpan draft\n\nMengapa:\nDraft tanpa lampiran selalu ditolak saat pemeriksaan.\n\nPerubahan:\n- Tolak penyimpanan draft tanpa lampiran\n- Tampilkan pesan galat di formulir\n\nUji:\n- bun test lampiran",
      en: "Require attachment when saving a draft\n\nWhy:\nDrafts without one were always rejected at review.\n\nChanges:\n- Refuse to save a draft without an attachment\n- Show an error message in the form\n\nTests:\n- bun test attachment",
    },
  },
  tiket: {
    label: "Nomor tiket",
    description: "Judul diawali nomor tiket dari nama branch atau permintaanmu.",
    rules: `Format \`[NOMOR] Judul\` kalimat perintah, maksimal ${MAX_TITLE_CHARS} karakter. Nomor tiket diambil dari nama branch atau permintaan pengguna; bila tidak ada, jangan mengarang: tulis tanpa awalan.`,
    example: {
      id: "[ERP-123] Wajibkan lampiran saat simpan draft",
      en: "[ERP-123] Require attachment when saving a draft",
    },
  },
  kustom: {
    label: "Templat sendiri",
    description: "Mengikuti templat yang kamu tulis.",
    rules:
      "Ikuti templat berikut persis; ganti penanda {tipe} {lingkup} {judul} {isi} {tiket} dengan nilai yang sesuai perubahan. Penanda tanpa nilai dihapus beserta tanda bacanya; jangan mengarang nomor tiket.",
    example: {
      id: "feat(lampiran): Wajibkan lampiran saat simpan draft",
      en: "feat(attachment): Require attachment when saving a draft",
    },
  },
};

export const TEMPLATE_PLACEHOLDERS = ["{tipe}", "{lingkup}", "{judul}", "{isi}", "{tiket}"] as const;

export const DEFAULT_TEMPLATE = "{tipe}({lingkup}): {judul}\n\n{isi}";

const TEMPLATE_VALUES: Record<"id" | "en", Record<string, string>> = {
  id: {
    "{tipe}": "feat",
    "{lingkup}": "lampiran",
    "{judul}": "Wajibkan lampiran saat simpan draft",
    "{isi}": "Draft tanpa lampiran selalu ditolak saat pemeriksaan.",
    "{tiket}": "ERP-123",
  },
  en: {
    "{tipe}": "feat",
    "{lingkup}": "attachment",
    "{judul}": "Require attachment when saving a draft",
    "{isi}": "Drafts without one were always rejected at review.",
    "{tiket}": "ERP-123",
  },
};

export function renderTemplate(template: string, language: CommitLanguage): string {
  const values = TEMPLATE_VALUES[language === "en" ? "en" : "id"];
  return template.replace(/\{(?:tipe|lingkup|judul|isi|tiket)\}/g, (mark) => values[mark] ?? mark);
}

export const CLAUDE_ATTRIBUTION_EXAMPLE =
  "🤖 Generated with [Claude Code](https://claude.com/claude-code)\n\nCo-Authored-By: Claude <noreply@anthropic.com>";

function messageExample(
  style: CommitStyle,
  language: CommitLanguage,
  template: string | undefined,
): string {
  if (style === "kustom") return renderTemplate(template?.trim() || DEFAULT_TEMPLATE, language);
  return COMMIT_STYLE_DEFINITIONS[style].example[language === "en" ? "en" : "id"];
}

/** Contoh yang tampil di Pengaturan: mengikuti bahasa dan atribusi terpilih. */
export function commitExample(style: CommitStyle, settings: CommitStyleSettings): string {
  const message = messageExample(style, settings.language, settings.template);
  const footer =
    settings.attribution === "claude"
      ? CLAUDE_ATTRIBUTION_EXAMPLE
      : settings.attribution === "kustom"
        ? (settings.customAttribution?.trim() ?? "")
        : "";
  return footer === "" ? message : `${message}\n\n${footer}`;
}

/** Judul contoh gaya terpilih; dipakai sebagai placeholder kotak pesan commit. */
export function commitPlaceholder(settings: CommitStyleSettings): string {
  if (settings.style === "ikuti-repo") {
    return messageExample("ringkas", settings.language, undefined);
  }
  return messageExample(settings.style, settings.language, settings.template).split("\n")[0] ?? "";
}

const LANGUAGE_RULES: Record<CommitLanguage, string> = {
  "ikuti-repo": "ikuti bahasa riwayat commit; bila tak jelas, bahasa percakapan pengguna.",
  id: "Indonesia.",
  en: "Inggris.",
};

/** Aturan gaya, contoh, dan bahasa dalam bentuk yang dikirim ke model. */
export function commitStyleRules(settings: CommitStyleSettings): string {
  const definition = COMMIT_STYLE_DEFINITIONS[settings.style];
  const template =
    settings.style === "kustom" ? `\n<templat>\n${settings.template ?? DEFAULT_TEMPLATE}\n</templat>` : "";
  const example = messageExample(settings.style, settings.language, settings.template);
  return `${definition.rules}${template}\nContoh:\n${example}\nBahasa: ${LANGUAGE_RULES[settings.language]}`;
}

/** Catatan system prompt untuk agent yang punya alat. */
export function commitStyleNote(settings: CommitStyleSettings): string {
  const attribution =
    settings.attribution === "tanpa"
      ? "\nAtribusi: jangan menambahkan Co-Authored-By yang menyebut Claude/Anthropic atau baris \"Generated with Claude Code\" pada commit, PR, maupun MR."
      : settings.attribution === "kustom"
        ? `\nAtribusi: akhiri pesan commit dan deskripsi PR/MR dengan teks ini, bukan atribusi lain:\n${settings.customAttribution ?? ""}`
        : "";
  return `Saat membuat commit: ${commitStyleRules(settings)}${attribution}\nCLAUDE.md/AGENTS.md proyek dan permintaan pengguna di chat menang atas gaya ini, kecuali soal atribusi.`;
}
