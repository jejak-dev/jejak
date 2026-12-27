import { describe, expect, test } from "bun:test";
import type { AgentEvent } from "../src/server/agent/events";
import {
  buildSnippet,
  parseSearchQuery,
  searchTranscripts,
  type TranscriptSource,
} from "../src/server/sessions/transcript-search";
import { foldText } from "../src/shared/search-fold";

function source(
  sessionId: string,
  events: AgentEvent[],
  lain: Partial<TranscriptSource> = {},
): TranscriptSource {
  return {
    sessionId,
    prompt: "prompt awal",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    read: () => events.map((event, index) => ({ seq: index + 1, event })),
    ...lain,
  };
}

const teks = (text: string): AgentEvent => ({ type: "text", text });
const user = (text: string): AgentEvent => ({ type: "user_message", text });
const marked = (hit: { snippet: string; ranges: [number, number][] }): string[] =>
  hit.ranges.map(([start, end]) => hit.snippet.slice(start, end));

describe("parseSearchQuery", () => {
  test("kata dan frasa", () => {
    expect(parseSearchQuery('satu "dua tiga"  empat')).toEqual(["satu", "dua tiga", "empat"]);
  });

  test("kurang dari 2 karakter tak menghasilkan istilah", () => {
    expect(parseSearchQuery("  a ")).toEqual([]);
    expect(parseSearchQuery('""')).toEqual([]);
    expect(parseSearchQuery("a b")).toEqual(["a", "b"]);
  });

  test("kutip tak berpasangan diperlakukan biasa", () => {
    expect(parseSearchQuery('"abc def')).toEqual(['"abc', "def"]);
    expect(parseSearchQuery('layar 5"')).toEqual(["layar", '5"']);
  });

  test("dibatasi 200 karakter dan 8 istilah", () => {
    expect(parseSearchQuery("a1 b2 c3 d4 e5 f6 g7 h8 i9 j0")).toHaveLength(8);
    expect(parseSearchQuery("x".repeat(500))).toEqual(["x".repeat(200)]);
  });
});

describe("cuplikan", () => {
  test("beda huruf dan aksen diabaikan; rentang menunjuk teks asli", () => {
    const hit = buildSnippet("🎉 Café CRÈME e\u0301nak", ["cafe", "creme", "enak"].map(foldText));
    expect(marked(hit)).toEqual(["Café", "CRÈME", "e\u0301nak"]);
  });

  test("baris baru diratakan dan sisi terpotong diberi elipsis", () => {
    const hit = buildSnippet(`${"é😀 ".repeat(60)}baris\n\n  target ${"z ".repeat(200)}`, ["target"]);
    expect(hit.snippet).toContain("baris target");
    expect(hit.snippet).not.toContain("\n");
    expect(hit.snippet.startsWith("…")).toBe(true);
    expect(hit.snippet.endsWith("…")).toBe(true);
    expect(hit.snippet.length).toBeLessThanOrEqual(164);
    expect(marked(hit)).toEqual(["target"]);
  });

  test("surrogate pair tidak terpotong di kedua tepi", () => {
    for (let pad = 0; pad < 4; pad += 1) {
      const hit = buildSnippet(`${"a".repeat(pad)}${"😀".repeat(100)}kunci${"😀".repeat(100)}`, ["kunci"]);
      expect(hit.snippet.isWellFormed()).toBe(true);
      expect(marked(hit)).toEqual(["kunci"]);
    }
  });

  test("rentang tidak tumpang tindih", () => {
    const hit = buildSnippet("abcabc", ["abca", "bcab"]);
    expect(hit.ranges).toEqual([[0, 5]]);
  });
});

describe("searchTranscripts", () => {
  test("semua istilah harus ada dalam satu pesan", async () => {
    const sources = [source("a", [user("merah saja"), teks("biru saja")]), source("b", [teks("merah dan biru")])];
    const out = await searchTranscripts(sources, "merah biru");
    expect(out.results.map((r) => r.sessionId)).toEqual(["b"]);
  });

  test("karakter regex dicari harfiah", async () => {
    const out = await searchTranscripts([source("a", [teks("pola .*[( di sini")]), source("b", [teks("lain")])], ".*[(");
    expect(out.results.map((r) => r.sessionId)).toEqual(["a"]);
  });

  test("thinking, tool, izin, notice, subagent, dan goal otomatis tidak ikut", async () => {
    const events: AgentEvent[] = [
      { type: "thinking", text: "rahasia" },
      { type: "tool_call", id: "t", name: "Bash", input: { command: "rahasia" } },
      { type: "tool_result", id: "t", output: "rahasia", isError: false },
      { type: "permission_request", id: "p", name: "Bash", input: { command: "rahasia" } },
      { type: "notice", text: "rahasia" },
      { type: "text", text: "rahasia", parentToolUseId: "x" },
      { type: "user_message", text: "rahasia", auto: "goal" },
      { type: "text_delta", text: "rahasia" },
    ];
    expect((await searchTranscripts([source("a", events)], "rahasia")).results).toEqual([]);
  });

  test("prompt awal ber-seq 0, hit terbaru dulu, lastSeq melewati event transien", async () => {
    const out = await searchTranscripts(
      [source("a", [user("kata dua"), teks("kata tiga"), { type: "text_delta", text: "x" }], { prompt: "kata satu" })],
      "kata",
    );
    const result = out.results[0]!;
    expect(result.lastSeq).toBe(2);
    expect(result.hits.map((h) => [h.seq, h.role])).toEqual([[2, "agent"], [1, "user"], [0, "user"]]);
    expect(result.hits[2]!.at).toBe(Date.parse("2026-01-01T00:00:00.000Z"));
    const kosong = await searchTranscripts([source("b", [], { prompt: "kata" })], "kata");
    expect(kosong.results[0]!.lastSeq).toBe(0);
  });

  test("maksimal 20 cuplikan per sesi, total tetap jumlah sebenarnya", async () => {
    const out = await searchTranscripts(
      [source("a", Array.from({ length: 25 }, (_, i) => teks(`cocok ${i}`)))],
      "cocok",
    );
    expect(out.results[0]!.total).toBe(25);
    expect(out.results[0]!.hits).toHaveLength(20);
    expect(out.results[0]!.hits[0]!.seq).toBe(25);
  });

  test("maksimal 30 sesi terbaru; truncated hanya bila ada yang tak dimuat", async () => {
    const buat = (n: number): TranscriptSource[] =>
      Array.from({ length: n }, (_, i) =>
        source(`s${i}`, [teks("cocok")], { updatedAt: new Date(2026, 0, 1, 0, i).toISOString() }),
      );
    const pas = await searchTranscripts(buat(30), "cocok");
    expect(pas.truncated).toBe(false);
    const lebih = await searchTranscripts(buat(31), "cocok");
    expect(lebih.truncated).toBe(true);
    expect(lebih.results).toHaveLength(30);
    expect(lebih.results[0]!.sessionId).toBe("s30");
    expect(lebih.results.at(-1)!.sessionId).toBe("s1");
  });

  test("berhenti bila dibatalkan dan sesi yang hilang dilewati", async () => {
    const dibatalkan = new AbortController();
    dibatalkan.abort();
    const out = await searchTranscripts([source("a", [teks("cocok")])], "cocok", { signal: dibatalkan.signal });
    expect(out.results).toEqual([]);

    // Batalkan selagi fungsi memberi giliran event loop.
    const nanti = new AbortController();
    let dibaca = 0;
    const lambat = Array.from({ length: 5 }, (_, i) =>
      source(`s${i}`, [], {
        read: () => {
          dibaca += 1;
          const habis = performance.now() + 10;
          while (performance.now() < habis);
          return [];
        },
      }),
    );
    setTimeout(() => nanti.abort(), 0);
    await searchTranscripts(lambat, "cocok", { signal: nanti.signal });
    expect(dibaca).toBeLessThan(5);

    const hilang = await searchTranscripts([source("a", [], { read: () => undefined })], "prompt");
    expect(hilang.results).toEqual([]);
  });
});

test("kata yang cocok ada di awal cuplikan dan penanda Markdown dibuang", () => {
  const panjang = "pengisi kalimat ".repeat(20);
  const { snippet, ranges } = buildSnippet(`${panjang}**Zamrud** \`ada\` ${panjang}`, ["zamrud"]);
  expect(ranges[0]![0]).toBeLessThan(40);
  expect(snippet.slice(...ranges[0]!)).toBe("Zamrud");
  expect(snippet).toContain("Zamrud ada");
  const harfiah = buildSnippet("pakai **tebal** di sini", ["**tebal"]);
  expect(harfiah.snippet.slice(...harfiah.ranges[0]!)).toBe("**tebal");
});
