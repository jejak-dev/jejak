/**
 * Pencarian isi percakapan: pindai linear atas event di memori, tanpa indeks
 * dan tanpa menulis apa pun. Hanya prompt awal, pesan pengguna, dan teks agent
 * utama; thinking, tool, izin, dan notice sengaja dilewati.
 */

import { foldText, foldWithMap } from "../../shared/search-fold";
import type { AgentEvent } from "../agent/events";

const MAX_QUERY_CHARS = 200;
const MAX_TERMS = 8;
const MIN_QUERY_CHARS = 2;
const MAX_HITS_PER_SESSION = 20;
const MAX_SESSIONS = 30;
const SNIPPET_CHARS = 160;
/** Pendek supaya kata yang cocok tetap terlihat di cuplikan dua baris sidebar. */
const SNIPPET_LEAD = 24;
const SLICE_MS = 8;

export interface TranscriptHit {
  /** Nomor urut event; 0 berarti prompt awal sesi. */
  seq: number;
  role: "user" | "agent";
  at?: number;
  snippet: string;
  /** Rentang `[awal, akhir)` relatif terhadap `snippet`. */
  ranges: [number, number][];
}

export interface TranscriptSessionResult {
  sessionId: string;
  /** Seq event non-transien terakhir; 0 bila belum ada. */
  lastSeq: number;
  total: number;
  hits: TranscriptHit[];
}

export interface TranscriptSearchResponse {
  results: TranscriptSessionResult[];
  truncated: boolean;
}

export interface TranscriptSource {
  sessionId: string;
  prompt: string;
  createdAt: string;
  updatedAt: string;
  /** Salinan event saat dibaca; `undefined` bila sesi sudah dihapus. */
  read: () => readonly { seq: number; event: AgentEvent }[] | undefined;
}

/** `"frasa"` menjadi satu istilah; sisanya dipisah spasi. Kutip tak berpasangan harfiah. */
export function parseSearchQuery(raw: string): string[] {
  const query = Array.from(raw).slice(0, MAX_QUERY_CHARS).join("");
  if (query.replace(/\s+/g, "").length < MIN_QUERY_CHARS) return [];
  const terms: string[] = [];
  for (const match of query.matchAll(/"([^"]*)"|((?:[^\s"]|"(?![^"]*"))+)/g)) {
    const term = (match[1] ?? match[2] ?? "").replace(/\s+/g, " ").trim();
    if (term !== "" && foldText(term) !== "" && !terms.includes(term)) terms.push(term);
    if (terms.length === MAX_TERMS) break;
  }
  return terms;
}

function isLowSurrogate(text: string, at: number): boolean {
  const code = text.charCodeAt(at);
  return code >= 0xdc00 && code <= 0xdfff;
}

/** Cuplikan satu baris di sekitar kecocokan pertama beserta rentang sorotan. */
export function buildSnippet(
  text: string,
  foldedTerms: readonly string[],
): { snippet: string; ranges: [number, number][] } {
  // Penanda Markdown hanya mengotori cuplikan, kecuali memang itu yang dicari.
  const plain = foldedTerms.some((term) => /[*`]/.test(term)) ? text : text.replace(/\*\*|`/g, "");
  const flat = plain.replace(/\s+/g, " ").trim();
  const map = foldWithMap(flat);
  let first = Number.POSITIVE_INFINITY;
  for (const term of foldedTerms) {
    const at = map.folded.indexOf(term);
    if (at !== -1) first = Math.min(first, map.starts[at]!);
  }
  if (first === Number.POSITIVE_INFINITY) first = 0;

  let start = Math.max(0, Math.min(first - SNIPPET_LEAD, flat.length - SNIPPET_CHARS));
  if (isLowSurrogate(flat, start)) start -= 1;
  let end = Math.min(flat.length, start + SNIPPET_CHARS);
  if (end < flat.length && isLowSurrogate(flat, end)) end += 1;

  const found: [number, number][] = [];
  for (const term of foldedTerms) {
    for (let at = map.folded.indexOf(term); at !== -1; at = map.folded.indexOf(term, at + term.length)) {
      const from = map.starts[at]!;
      if (from >= end) break;
      const to = map.ends[at + term.length - 1]!;
      if (to > start) found.push([Math.max(from, start), Math.min(to, end)]);
    }
  }
  found.sort((a, b) => a[0] - b[0] || a[1] - b[1]);

  const prefix = start > 0 ? "…" : "";
  const shift = prefix.length - start;
  const ranges: [number, number][] = [];
  for (const [from, to] of found) {
    const last = ranges[ranges.length - 1];
    if (last !== undefined && from + shift <= last[1]) last[1] = Math.max(last[1], to + shift);
    else ranges.push([from + shift, to + shift]);
  }
  const suffix = end < flat.length ? "…" : "";
  return { snippet: `${prefix}${flat.slice(start, end)}${suffix}`, ranges };
}

function searchable(event: AgentEvent): { role: "user" | "agent"; text: string; at?: number } | undefined {
  if (event.type === "user_message") {
    if (event.auto === "goal") return undefined;
    return { role: "user", text: event.text, ...(event.at === undefined ? {} : { at: event.at }) };
  }
  if (event.type === "text" && event.parentToolUseId === undefined) {
    return { role: "agent", text: event.text };
  }
  return undefined;
}

export async function searchTranscripts(
  sources: readonly TranscriptSource[],
  query: string,
  options: { signal?: AbortSignal } = {},
): Promise<TranscriptSearchResponse> {
  const terms = parseSearchQuery(query).map(foldText);
  const response: TranscriptSearchResponse = { results: [], truncated: false };
  if (terms.length === 0) return response;

  const aborted = (): boolean => options.signal?.aborted === true;
  let sliceStart = performance.now();
  const breathe = async (): Promise<void> => {
    if (performance.now() - sliceStart < SLICE_MS) return;
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    sliceStart = performance.now();
  };
  const matches = (text: string): boolean => {
    const folded = foldText(text);
    return terms.every((term) => folded.includes(term));
  };

  for (const source of [...sources].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))) {
    await breathe();
    if (aborted()) return response;
    const events = source.read();
    if (events === undefined) continue;

    const hits: TranscriptHit[] = [];
    let total = 0;
    let lastSeq = 0;
    const add = (seq: number, role: "user" | "agent", text: string, at?: number): void => {
      if (!matches(text)) return;
      total += 1;
      if (hits.length >= MAX_HITS_PER_SESSION) return;
      hits.push({ seq, role, ...(at === undefined ? {} : { at }), ...buildSnippet(text, terms) });
    };

    // Dari belakang supaya yang terbaru lebih dulu.
    for (let index = events.length - 1; index >= 0; index -= 1) {
      const { seq, event } = events[index]!;
      if (lastSeq === 0 && event.type !== "text_delta" && event.type !== "suggestion") lastSeq = seq;
      const entry = searchable(event);
      if (entry === undefined) continue;
      add(seq, entry.role, entry.text, entry.at);
      await breathe();
      if (aborted()) return response;
    }
    const createdAt = Date.parse(source.createdAt);
    add(0, "user", source.prompt, Number.isFinite(createdAt) ? createdAt : undefined);

    if (total === 0) continue;
    if (response.results.length === MAX_SESSIONS) {
      response.truncated = true;
      break;
    }
    response.results.push({ sessionId: source.sessionId, lastSeq, total, hits });
  }
  return response;
}
