import { afterEach, describe, expect, test } from "bun:test";
import { ApiError } from "../src/client/lib/api";
import {
  ASIDE_THREAD_MAX,
  askAside,
  asideBusy,
  asideThread,
  clearAside,
  subscribeAside,
} from "../src/client/lib/aside-thread";

afterEach(() => {
  clearAside("s_1");
  clearAside("s_2");
});

describe("askAside", () => {
  test("jawaban mengalir lalu selesai dengan jawaban akhir", async () => {
    const snapshots: string[] = [];
    const stop = subscribeAside(() => {
      const last = asideThread("s_1").at(-1);
      if (last !== undefined) snapshots.push(`${last.status}:${last.answer}`);
    });
    let release: () => void = () => {};
    const pending = askAside(
      {
        streamSideQuestion: async (_id, _q, onDelta) => {
          onDelta("Ha");
          await new Promise<void>((resolve) => {
            release = resolve;
          });
          onDelta("lo");
          return { answer: "Halo." };
        },
      },
      "s_1",
      "apa?",
    );
    expect(asideBusy("s_1")).toBe(true);
    release();
    await pending;
    stop();

    expect(snapshots).toEqual(["menjawab:", "menjawab:Ha", "menjawab:Halo", "selesai:Halo."]);
    expect(asideBusy("s_1")).toBe(false);
    expect(asideThread("s_2")).toEqual([]);
  });

  test("galat menandai entri gagal dengan pesan", async () => {
    await askAside(
      {
        streamSideQuestion: async () => {
          throw new ApiError("kuota habis", 200);
        },
      },
      "s_1",
      "apa?",
    );
    expect(asideThread("s_1")[0]).toMatchObject({ status: "gagal", error: "kuota habis" });
  });

  test("riwayat dibatasi entri terbaru", async () => {
    const api = { streamSideQuestion: async () => ({ answer: "ok" }) };
    for (let index = 0; index < ASIDE_THREAD_MAX + 2; index += 1) {
      await askAside(api, "s_1", `q${index}`);
    }
    const thread = asideThread("s_1");
    expect(thread).toHaveLength(ASIDE_THREAD_MAX);
    expect(thread[0]?.question).toBe("q2");
  });
});
