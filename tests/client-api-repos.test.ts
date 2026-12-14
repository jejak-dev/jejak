import { describe, expect, test } from "bun:test";
import { ApiError, createApiClient, type SessionRepoSummary } from "../src/client/lib/api";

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

describe("client API ringkasan repo sesi", () => {
  test("getSessionRepos memakai GET /api/sessions/:id/repos dengan id ter-encode", async () => {
    const repos: SessionRepoSummary[] = [
      {
        name: "api",
        primary: false,
        missing: false,
        shown: true,
        isNew: false,
        files: 0,
        additions: 0,
        deletions: 0,
      },
      {
        name: "web",
        primary: false,
        missing: false,
        shown: true,
        isNew: true,
        files: 2,
        additions: 10,
        deletions: 3,
      },
    ];
    const { fetch, calls } = fakeFetch(() =>
      jsonResponse({ source: "otomatis", truncated: true, filtered: true, repos }),
    );
    const api = createApiClient({ fetch, baseUrl: "http://localhost:9" });

    expect(await api.getSessionRepos("s/1 2")).toEqual({
      source: "otomatis",
      truncated: true,
      filtered: true,
      repos,
    });
    expect(calls[0]?.url).toBe("http://localhost:9/api/sessions/s%2F1%202/repos");
    expect(calls[0]?.init.method).toBe("GET");
  });

  test("getSessionRepos menerima source workspace dan null", async () => {
    const wsRepos: SessionRepoSummary[] = [
      {
        name: "api",
        primary: true,
        missing: false,
        shown: true,
        isNew: false,
        files: 1,
        additions: 4,
        deletions: 0,
      },
    ];
    const wsFetch = fakeFetch(() =>
      jsonResponse({ source: "workspace", truncated: false, filtered: false, repos: wsRepos }),
    );
    expect(await createApiClient({ fetch: wsFetch.fetch }).getSessionRepos("s1")).toEqual({
      source: "workspace",
      truncated: false,
      filtered: false,
      repos: wsRepos,
    });

    const emptyFetch = fakeFetch(() =>
      jsonResponse({ source: null, truncated: false, filtered: false, repos: [] }),
    );
    expect(await createApiClient({ fetch: emptyFetch.fetch }).getSessionRepos("s2")).toEqual({
      source: null,
      truncated: false,
      filtered: false,
      repos: [],
    });
  });

  test("setRepoSelection mengirim PUT /api/sessions/:id/repos/selection untuk array dan null", async () => {
    const repos: SessionRepoSummary[] = [
      { name: "induk", primary: true, missing: false, shown: false, isNew: false },
      { name: "pmb", primary: false, missing: false, shown: true, isNew: false, files: 1 },
    ];
    const putArray = fakeFetch(() =>
      jsonResponse({ source: "otomatis", truncated: false, filtered: true, repos }),
    );
    const api = createApiClient({ fetch: putArray.fetch, baseUrl: "http://localhost:9" });

    expect(await api.setRepoSelection("s/1", ["pmb"])).toEqual({
      source: "otomatis",
      truncated: false,
      filtered: true,
      repos,
    });
    expect(putArray.calls[0]?.url).toBe("http://localhost:9/api/sessions/s%2F1/repos/selection");
    expect(putArray.calls[0]?.init.method).toBe("PUT");
    expect(JSON.parse(String(putArray.calls[0]?.init.body))).toEqual({ shown: ["pmb"] });

    const putNull = fakeFetch(() =>
      jsonResponse({ source: "otomatis", truncated: false, filtered: false, repos }),
    );
    const apiNull = createApiClient({ fetch: putNull.fetch });
    await apiNull.setRepoSelection("s1", null);
    expect(JSON.parse(String(putNull.calls[0]?.init.body))).toEqual({ shown: null });
  });

  test("getSessionRepos dan setRepoSelection menolak payload tidak valid serta meneruskan galat server", async () => {
    for (const payload of [
      { source: "asing", repos: [] },
      { source: null, repos: "bukan-array" },
      { source: "otomatis", repos: [], truncated: "ya" },
      { source: "otomatis", repos: [], filtered: 1 },
      { repos: [] },
    ]) {
      const { fetch } = fakeFetch(() => jsonResponse(payload));
      const api = createApiClient({ fetch });
      await expect(api.getSessionRepos("s1")).rejects.toBeInstanceOf(ApiError);
    }

    const { fetch } = fakeFetch(() => jsonResponse({ error: 'Sesi "x" tidak ditemukan.' }, 404));
    const api = createApiClient({ fetch });
    let caught: unknown;
    try {
      await api.getSessionRepos("x");
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(ApiError);
    expect((caught as ApiError).status).toBe(404);
    expect((caught as ApiError).message).toBe('Sesi "x" tidak ditemukan.');

    const errPut = fakeFetch(() => jsonResponse({ error: "Repo tidak dikenal." }, 400));
    await expect(
      createApiClient({ fetch: errPut.fetch }).setRepoSelection("s1", ["asing"]),
    ).rejects.toMatchObject({ status: 400, message: "Repo tidak dikenal." });
  });
});
