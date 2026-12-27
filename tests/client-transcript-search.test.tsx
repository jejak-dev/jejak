import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { h, render } from "preact";
import { Sidebar, type SidebarProps } from "../src/client/components/Sidebar";
import { createApiClient } from "../src/client/lib/api";
import {
  findJumpTarget,
  historyLoaded,
  usePendingJump,
  type SearchHitTarget,
} from "../src/client/lib/pending-jump";
import { reduceTimeline } from "../src/client/lib/timeline";
import { createTranscriptSearch, type TranscriptSearchState } from "../src/client/lib/transcript-search";
import type { SessionInfo } from "../src/server/sessions/session-manager";
import type { TranscriptSearchResponse } from "../src/server/sessions/transcript-search";
import { findAll, findByAttr, fire, flushEffects, installDom, mount, type FakeNode } from "./helpers/dom";

let bersihkan: (() => void) | undefined;

beforeAll(() => {
  bersihkan = installDom();
});

afterAll(() => {
  bersihkan?.();
});

const jeda = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
const lepas = (root: FakeNode): void => render(null, root as unknown as HTMLElement);

function hasil(jumlah: number, total = jumlah): TranscriptSearchResponse {
  return {
    truncated: false,
    results: [
      {
        sessionId: "a",
        lastSeq: 9,
        total,
        hits: Array.from({ length: jumlah }, (_, i) => ({
          seq: 9 - i,
          role: i === 0 ? ("agent" as const) : ("user" as const),
          snippet: `isi kunci ${i}`,
          ranges: [[4, 9]] as [number, number][],
        })),
      },
    ],
  };
}

describe("pengendali pencarian", () => {
  test("menunda, membatalkan yang lama, membuang jawaban basi, dan menahan hasil lama", async () => {
    const calls: { query: string; signal: AbortSignal; resolve: (v: TranscriptSearchResponse) => void }[] = [];
    const states: TranscriptSearchState[] = [];
    const control = createTranscriptSearch(
      (query, signal) => new Promise((resolve) => calls.push({ query, signal, resolve })),
      (state) => states.push(state),
      5,
    );
    control.setQuery("ku");
    control.setQuery("kun");
    expect(calls).toHaveLength(0);
    await jeda(20);
    expect(calls.map((c) => c.query)).toEqual(["kun"]);

    control.setQuery("kunci");
    expect(calls[0]!.signal.aborted).toBe(true);
    await jeda(20);
    calls[1]!.resolve(hasil(1));
    calls[0]!.resolve(hasil(2));
    await jeda(5);
    expect(states.at(-1)).toMatchObject({ status: "selesai", terms: ["kunci"] });
    expect(states.at(-1)!.data!.results[0]!.hits).toHaveLength(1);

    control.setQuery("kuncir");
    expect(states.at(-1)).toMatchObject({ status: "mencari" });
    expect(states.at(-1)!.data).toBeDefined();
    control.setQuery("k");
    expect(states.at(-1)).toMatchObject({ status: "idle" });
    expect(states.at(-1)!.data).toBeUndefined();
    control.dispose();
  });

  test("api memeriksa bentuk respons", async () => {
    const jawab = (payload: unknown) =>
      createApiClient({
        fetch: (async () => new Response(JSON.stringify(payload))) as unknown as typeof fetch,
      }).searchSessions("kunci");
    expect(await jawab(hasil(1))).toEqual(hasil(1));
    await expect(jawab({ results: [{ sessionId: "a" }], truncated: false })).rejects.toThrow("tidak valid");
  });
});

function sesi(id: string, lain: Partial<SessionInfo> = {}): SessionInfo {
  return {
    id,
    title: `Sesi ${id}`,
    prompt: "Halo",
    cwd: "/tmp/alfa",
    profileId: "lokal",
    permissionMode: "default",
    status: "selesai",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    eventCount: 0,
    pendingPermissions: 0,
    queued: 0,
    ...lain,
  };
}

function sidebar(props: Partial<SidebarProps>): FakeNode {
  return mount(
    h(Sidebar, {
      sessions: [sesi("a", { archivedAt: "2026-01-02T00:00:00.000Z" })],
      onSelect: () => {},
      onNew: () => {},
      onClose: () => {},
      onRename: async () => {},
      onArchive: async () => {},
      onDelete: async () => {},
      notifyPrefs: { enabled: false, sound: false },
      onNotifyPrefsChange: () => {},
      ...props,
    }),
  );
}

async function ketik(root: FakeNode, value: string): Promise<void> {
  const input = findByAttr(root, "aria-label", "Cari sesi")!;
  (input as unknown as { value: string }).value = value;
  fire(input, "input");
  await flushEffects();
  await jeda(260);
}

const kelas = (root: FakeNode, nama: string): FakeNode[] =>
  findAll(root, (node) => (node.getAttribute("class") ?? "").split(" ").includes(nama));

describe("sidebar: bagian Di percakapan", () => {
  test("menampilkan cuplikan, membuka sisanya, dan mengirim lompatan", async () => {
    const dibuka: SearchHitTarget[] = [];
    const root = sidebar({ searchSessions: async () => hasil(5, 25), onOpenHit: (hit) => dibuka.push(hit) });
    await ketik(root, "kunci");

    expect(root.textContent).toContain("Di percakapan (1)");
    expect(root.textContent).toContain("alfa · Arsip");
    expect(root.textContent).not.toContain("Tidak ada sesi yang cocok.");
    expect(kelas(root, "jk-found-hit")).toHaveLength(3);
    expect(kelas(root, "jk-found-hit")[0]!.textContent).toBe("Agent: isi kunci 0");
    expect(kelas(root, "jk-search-match")[0]!.textContent).toBe("kunci");

    const lagi = findAll(root, (n) => n.textContent === "2 lainnya" && n.localName === "button")[0]!;
    fire(lagi, "click");
    await flushEffects();
    expect(kelas(root, "jk-found-hit")).toHaveLength(5);
    expect(root.textContent).toContain("Hanya 5 terbaru yang ditampilkan.");

    fire(kelas(root, "jk-attention-row")[0]!, "click");
    fire(kelas(root, "jk-found-hit")[1]!, "click");
    expect(dibuka).toEqual([
      { sessionId: "a", seq: 9, lastSeq: 9, terms: ["kunci"] },
      { sessionId: "a", seq: 8, lastSeq: 9, terms: ["kunci"] },
    ]);
    lepas(root);
  });

  test("kosong dan galat", async () => {
    const kosong = sidebar({ searchSessions: async () => ({ results: [], truncated: false }) });
    await ketik(kosong, "zzz");
    expect(kosong.textContent).toContain("Tidak ada sesi yang cocok.");
    lepas(kosong);

    const galat = sidebar({
      searchSessions: async () => {
        throw new Error("putus");
      },
    });
    await ketik(galat, "zzz");
    expect(galat.textContent).toContain("Gagal mencari di percakapan: putus");
    expect(galat.textContent).not.toContain("Tidak ada sesi yang cocok.");
    lepas(galat);
  });
});

describe("lompatan", () => {
  test("teks final menyimpan seq, delta tidak", () => {
    const mengalir = reduceTimeline([], { type: "text_delta", text: "ha" }, { seq: 3 });
    expect("seq" in mengalir[0]!).toBe(false);
    expect(reduceTimeline(mengalir, { type: "text", text: "halo" }, { seq: 4 })[0]).toMatchObject({ seq: 4 });
  });

  test("riwayat dianggap termuat hanya untuk sesinya dan sampai lastSeq", () => {
    const hit = { sessionId: "a", seq: 2, lastSeq: 5, terms: [] };
    expect(historyLoaded(hit, { sessionId: "b", events: [{ seq: 9 }] })).toBe(false);
    expect(historyLoaded(hit, { sessionId: "a", events: [{ seq: 4 }] })).toBe(false);
    expect(historyLoaded(hit, { sessionId: "a", events: [{ seq: 5 }] })).toBe(true);
  });

  test("menunggu riwayat, batal saat pindah sesi, dan bisa diulang", async () => {
    const hit = { sessionId: "a", seq: 2, lastSeq: 5, terms: ["x1"] };
    const terkirim: SearchHitTarget[] = [];
    let buka: (hit: SearchHitTarget) => void = () => {};
    function Uji(props: { selected: string; sessionId: string; seq: number }) {
      buka = usePendingJump(
        props.selected,
        { sessionId: props.sessionId, events: [{ seq: props.seq }] },
        (value) => terkirim.push(value),
      );
      return null;
    }
    const root = mount(h(Uji, { selected: "b", sessionId: "b", seq: 9 }));
    const pasang = async (selected: string, sessionId: string, seq: number): Promise<void> => {
      render(h(Uji, { selected, sessionId, seq }), root as unknown as HTMLElement);
      await flushEffects();
    };
    await flushEffects();

    buka(hit);
    await flushEffects();
    await pasang("a", "a", 1);
    expect(terkirim).toHaveLength(0);
    await pasang("a", "a", 5);
    expect(terkirim).toEqual([hit]);

    buka(hit);
    await flushEffects();
    expect(terkirim).toHaveLength(2);

    await pasang("b", "b", 9);
    buka(hit);
    await flushEffects();
    await pasang("a", "a", 1);
    await pasang("c", "c", 1);
    await pasang("a", "a", 9);
    expect(terkirim).toHaveLength(2);
    lepas(root);
  });

  test("tab Laporan mengabaikan teks jawaban; pencarian memilihnya dan jatuh ke pesan pertama", () => {
    const el = (seq: number, kelasnya: string) =>
      ({ dataset: { seq: String(seq) }, classList: { contains: (n: string) => n === kelasnya } });
    const langkah = el(3, "jk-step");
    const jawaban = el(5, "jk-text");
    const pertama = { dataset: {} };
    const root = {
      querySelectorAll: () => [langkah, jawaban],
      querySelector: () => pertama,
    } as unknown as HTMLElement;
    expect(findJumpTarget(root, 6, false) as unknown).toBe(langkah);
    expect(findJumpTarget(root, 5, true) as unknown).toBe(jawaban);
    expect(findJumpTarget(root, 0, true) as unknown).toBe(pertama);
    expect(findJumpTarget(root, 0, false)).toBeUndefined();
  });
});
