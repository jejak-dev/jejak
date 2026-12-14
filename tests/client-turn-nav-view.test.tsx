import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { h } from "preact";
import { TurnNav } from "../src/client/components/TurnNav";
import type { TurnEntry } from "../src/client/lib/turn-nav";
import { find, findAll, fire, flushEffects, installDom, mount, type FakeNode } from "./helpers/dom";

let bersihkan: () => void;
beforeAll(() => {
  bersihkan = installDom();
});
afterAll(() => bersihkan());

const kelas = (nama: string) => (node: FakeNode) => node.className.split(" ").includes(nama);

const ENTRI: TurnEntry[] = [
  { turn: 0, prompt: "coba dong testing", reply: "Video 27 sudah dirender.", at: Date.UTC(2026, 11, 7, 7, 25) },
  { turn: 1, prompt: "lanjut", reply: "" },
  { turn: 2, prompt: "terakhir", reply: "selesai" },
];

describe("TurnNav", () => {
  test("satu titik per pesan, titik aktif ditandai", async () => {
    const root = mount(h(TurnNav, { entries: ENTRI, active: 1, onJump: () => {} }));
    await flushEffects();
    const titik = findAll(root, kelas("jk-turnnav-dot"));
    expect(titik).toHaveLength(3);
    expect(titik[1]?.getAttribute("aria-current")).toBe("true");
    expect(titik[0]?.getAttribute("aria-current")).toBeNull();
    expect(titik[2]?.getAttribute("aria-label")).toBe("Pesan 3 dari 3: terakhir");
  });

  test("fokus menampilkan kartu berisi pesan, jawaban, urutan, dan waktu", async () => {
    const root = mount(h(TurnNav, { entries: ENTRI, active: 0, onJump: () => {} }));
    const titik = findAll(root, kelas("jk-turnnav-dot"));
    fire(titik[0]!, "focus");
    await flushEffects();
    const kartu = find(root, kelas("jk-turnnav-card"));
    expect(kartu?.textContent).toContain("coba dong testing");
    expect(kartu?.textContent).toContain("Video 27 sudah dirender.");
    expect(kartu?.textContent).toContain("1 dari 3");
    expect(kartu?.textContent).toContain("Desember 2026");

    fire(titik[0]!, "blur");
    await flushEffects();
    expect(find(root, kelas("jk-turnnav-card"))).toBeUndefined();
  });

  test("klik titik melompat ke pesan itu", async () => {
    const dilompati: number[] = [];
    const root = mount(h(TurnNav, { entries: ENTRI, active: 0, onJump: (turn) => dilompati.push(turn) }));
    fire(findAll(root, kelas("jk-turnnav-dot"))[2]!, "click");
    expect(dilompati).toEqual([2]);
  });

  test("kurang dari dua pesan tidak menampilkan rel", async () => {
    const root = mount(h(TurnNav, { entries: ENTRI.slice(0, 1), active: 0, onJump: () => {} }));
    expect(findAll(root, kelas("jk-turnnav-dot"))).toHaveLength(0);
  });
});
