import { expect, test } from "bun:test";
import { createWindowDetector } from "../src/server/window-detect";
import type { ResolvedProvider } from "../src/server/provider";

const BASE: ResolvedProvider = { profileId: "p", baseUrl: "http://127.0.0.1:8080", model: "qwen" };

function modelsFetch(rows: unknown[], counter: { n: number }): typeof fetch {
  return (async () => {
    counter.n += 1;
    return new Response(JSON.stringify({ data: rows }), { status: 200 });
  }) as unknown as typeof fetch;
}

test("mengisi jendela dari /v1/models dan memakai cache", async () => {
  const counter = { n: 0 };
  const detect = createWindowDetector({
    fetch: modelsFetch([{ id: "qwen", max_model_len: 262144 }], counter),
  });
  expect((await detect(BASE)).contextWindow).toBe(262144);
  expect((await detect(BASE)).contextWindow).toBe(262144);
  expect(counter.n).toBe(1);
});

test("tidak menimpa jendela yang sudah diisi pengguna dan tak memanggil jaringan", async () => {
  const counter = { n: 0 };
  const detect = createWindowDetector({
    fetch: modelsFetch([{ id: "qwen", max_model_len: 262144 }], counter),
  });
  const result = await detect({ ...BASE, contextWindow: 100_000 });
  expect(result.contextWindow).toBe(100_000);
  expect(counter.n).toBe(0);
});

test("tanpa baseUrl (Claude asli) tak memanggil jaringan", async () => {
  const counter = { n: 0 };
  const detect = createWindowDetector({ fetch: modelsFetch([], counter) });
  const { baseUrl: _omit, ...tanpaUrl } = BASE;
  const result = await detect(tanpaUrl);
  expect(result.contextWindow).toBeUndefined();
  expect(counter.n).toBe(0);
});

test("gagal jaringan atau model tak dikenal: tanpa jendela, hasil gagal di-cache sebentar", async () => {
  let t = 0;
  let calls = 0;
  const failing = (async () => {
    calls += 1;
    throw new Error("down");
  }) as unknown as typeof fetch;
  const detect = createWindowDetector({ fetch: failing, now: () => t });
  expect((await detect(BASE)).contextWindow).toBeUndefined();
  expect((await detect(BASE)).contextWindow).toBeUndefined();
  expect(calls).toBe(1);
  t += 61_000;
  await detect(BASE);
  expect(calls).toBe(2);
});

test("model tak ada jendelanya di daftar: dibiarkan kosong", async () => {
  const counter = { n: 0 };
  const detect = createWindowDetector({ fetch: modelsFetch([{ id: "qwen" }], counter) });
  expect((await detect(BASE)).contextWindow).toBeUndefined();
});
