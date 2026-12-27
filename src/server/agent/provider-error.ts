export type ProviderErrorKind = "koneksi" | "auth" | "batas" | "server";

const PATTERNS: ReadonlyArray<{ kind: ProviderErrorKind; pattern: RegExp }> = [
  { kind: "koneksi", pattern: /econnrefused|econnreset|enotfound|etimedout|timeout|timed out|fetch failed|socket|network|tidak dapat terhubung/ },
  // Kata angka dibatasi batas kata agar tidak cocok di tengah angka lain.
  { kind: "auth", pattern: /(?<!\d)(?:401|403)(?!\d)|unauthorized|forbidden|invalid api key|authentication/ },
  { kind: "batas", pattern: /(?<!\d)(?:429)(?!\d)|rate limit|too many requests|quota/ },
  { kind: "server", pattern: /(?<!\d)(?:500|502|503|504|529)(?!\d)|overloaded|bad gateway|service unavailable/ },
];

const REASONS: Record<ProviderErrorKind, string> = {
  koneksi: "koneksi gagal",
  auth: "autentikasi ditolak",
  batas: "batas laju",
  server: "galat server",
};

/** Kategori galat provider dari pesan; `undefined` untuk galat non-provider. */
export function classifyProviderError(message: string): ProviderErrorKind | undefined {
  const text = message.toLowerCase();
  for (const { kind, pattern } of PATTERNS) {
    if (pattern.test(text)) return kind;
  }
  return undefined;
}

export function describeFallbackReason(kind: ProviderErrorKind): string {
  return REASONS[kind];
}

/** Panjang maksimum pesan asli provider yang dipakai sebagai sebab. */
const MAX_RAW_CAUSE = 200;

function describeStatus(status: number): string | undefined {
  if (status === 402) return "Saldo atau kuota provider tidak cukup";
  if (status === 401 || status === 403) return "Provider menolak key atau akses";
  if (status === 404) return "Model atau alamat tidak ditemukan di provider";
  if (status === 408) return "Provider terlalu lama menjawab";
  if (status === 413) return "Permintaan terlalu besar untuk provider";
  if (status === 429) return "Batas laju provider tercapai";
  if (status >= 500 && status <= 599) return "Provider sedang bermasalah";
  if (status >= 400 && status <= 499) return "Provider menolak permintaan";
  return undefined;
}

/**
 * Sebab singkat untuk giliran yang gagal di sisi provider. SDK menandainya
 * `success` + `is_error` dengan teks "API Error: ..."; teks lengkapnya sudah
 * tampil di percakapan, jadi di sini cukup inti dan kode statusnya.
 */
export function describeApiFailure(text: string | undefined, status?: unknown): string {
  const raw = (text ?? "").trim();
  const isApiError = /^API Error\b/i.test(raw);
  const inText = /^API Error:?\s*\(?(\d{3})\b/i.exec(raw)?.[1];
  const code =
    typeof status === "number" && Number.isInteger(status)
      ? status
      : inText === undefined
        ? undefined
        : Number(inText);
  const known = code === undefined ? undefined : describeStatus(code);
  if (known !== undefined) return `${known} (${code})`;
  if (isApiError && classifyProviderError(raw) === "koneksi") {
    return "Tidak dapat terhubung ke provider";
  }
  const cause = raw.replace(/^API Error:?\s*/i, "").replace(/\s+/g, " ").trim();
  if (cause === "") return "Provider gagal tanpa menyebut sebab";
  return cause.length > MAX_RAW_CAUSE ? `${cause.slice(0, MAX_RAW_CAUSE)}…` : cause;
}
