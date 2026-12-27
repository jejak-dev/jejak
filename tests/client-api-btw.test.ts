import { describe, expect, test } from "bun:test";
import { ApiError, createApiClient } from "../src/client/lib/api";

interface Call {
  url: string;
  init: RequestInit;
}

function fakeFetch(response: () => Response | Promise<Response>) {
  const calls: Call[] = [];
  const impl = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url =
      typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    calls.push({ url, init: init ?? {} });
    return response();
  };
  return { fetch: impl as typeof fetch, calls };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("askSideQuestion", () => {
  test("memakai POST ke /btw dan mengembalikan jawaban", async () => {
    const { fetch, calls } = fakeFetch(() => jsonResponse({ answer: "Jawaban ringkas." }));
    const api = createApiClient({ fetch });

    expect(await api.askSideQuestion("s_1", "apa agenda?")).toEqual({
      answer: "Jawaban ringkas.",
    });

    const call = calls[0];
    expect(call?.url).toBe("/api/sessions/s_1/btw");
    expect(call?.init.method).toBe("POST");
    expect(call?.init.body).toBe(JSON.stringify({ question: "apa agenda?" }));
    expect((call?.init.headers as Record<string, string>)["content-type"]).toBe(
      "application/json",
    );
  });

  test("id sesi di-encode pada path", async () => {
    const { fetch, calls } = fakeFetch(() => jsonResponse({ answer: "ok" }));
    const api = createApiClient({ fetch });

    await api.askSideQuestion("s/1 2", "halo");

    expect(calls[0]?.url).toBe("/api/sessions/s%2F1%202/btw");
  });

  test("galat server menjadi ApiError", async () => {
    const { fetch } = fakeFetch(() => jsonResponse({ error: "Sesi ini belum punya riwayat." }, 400));
    const api = createApiClient({ fetch });

    await expect(api.askSideQuestion("s_1", "halo")).rejects.toBeInstanceOf(ApiError);
    await expect(api.askSideQuestion("s_1", "halo")).rejects.toThrow(
      "Sesi ini belum punya riwayat.",
    );
  });

  test("jawaban kosong tetap menjadi string", async () => {
    const { fetch } = fakeFetch(() => jsonResponse({}));
    const api = createApiClient({ fetch });

    expect(await api.askSideQuestion("s_1", "halo")).toEqual({ answer: "" });
  });
});

describe("streamSideQuestion", () => {
  function ndjson(chunks: string[], status = 200): Response {
    const encoder = new TextEncoder();
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
        controller.close();
      },
    });
    return new Response(body, { status, headers: { "content-type": "application/x-ndjson" } });
  }

  test("potongan dikirim ke onDelta, termasuk baris yang terbelah antar chunk", async () => {
    const { fetch, calls } = fakeFetch(() =>
      ndjson(['{"type":"delta","text":"Ha"}\n{"type":"del', 'ta","text":"lo"}\n', '{"type":"done","answer":"Halo"}\n']),
    );
    const api = createApiClient({ fetch });
    const deltas: string[] = [];

    const result = await api.streamSideQuestion("s_1", "apa?", (text) => deltas.push(text));

    expect(result).toEqual({ answer: "Halo" });
    expect(deltas).toEqual(["Ha", "lo"]);
    expect(calls[0]?.url).toBe("/api/sessions/s_1/btw/stream");
    expect(calls[0]?.init.body).toBe(JSON.stringify({ question: "apa?" }));
  });

  test("baris error menjadi ApiError dengan pesan server", async () => {
    const { fetch } = fakeFetch(() => ndjson(['{"type":"error","message":"kuota habis"}\n']));
    const api = createApiClient({ fetch });

    await expect(api.streamSideQuestion("s_1", "apa?", () => {})).rejects.toMatchObject({
      message: "kuota habis",
    });
  });

  test("status 404 memakai pesan error JSON", async () => {
    const { fetch } = fakeFetch(() => jsonResponse({ error: "Sesi tidak ditemukan." }, 404));
    const api = createApiClient({ fetch });

    const caught = await api.streamSideQuestion("s_x", "apa?", () => {}).catch((error) => error);
    expect(caught).toBeInstanceOf(ApiError);
    expect(caught).toMatchObject({ message: "Sesi tidak ditemukan.", status: 404 });
  });

  test("aliran berakhir tanpa done ditolak", async () => {
    const { fetch } = fakeFetch(() => ndjson(['{"type":"delta","text":"Ha"}\n']));
    const api = createApiClient({ fetch });

    await expect(api.streamSideQuestion("s_1", "apa?", () => {})).rejects.toMatchObject({
      message: "jawaban sampingan tidak lengkap",
    });
  });
});

describe("history dan incomplete", () => {
  const history = [{ question: "q", answer: "a" }];

  test("askSideQuestion mengirim history dan meneruskan incomplete", async () => {
    const { fetch, calls } = fakeFetch(() => jsonResponse({ answer: "x", incomplete: true }));
    const api = createApiClient({ fetch });

    expect(await api.askSideQuestion("s_1", "apa?", history)).toEqual({
      answer: "x",
      incomplete: true,
    });
    expect(calls[0]?.init.body).toBe(JSON.stringify({ question: "apa?", history }));
  });

  test("streamSideQuestion mengirim history dan meneruskan incomplete", async () => {
    const { fetch, calls } = fakeFetch(
      () => new Response('{"type":"done","answer":"x","incomplete":true}\n'),
    );
    const api = createApiClient({ fetch });

    expect(await api.streamSideQuestion("s_1", "apa?", () => {}, undefined, history)).toEqual({
      answer: "x",
      incomplete: true,
    });
    expect(calls[0]?.init.body).toBe(JSON.stringify({ question: "apa?", history }));
  });
});
