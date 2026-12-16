import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { h } from "preact";
import { AsideTab } from "../src/client/components/AsideTab";
import { clearAside } from "../src/client/lib/aside-thread";
import { find, fire, flushEffects, installDom, mount, type FakeNode } from "./helpers/dom";

let bersihkan: () => void;
beforeAll(() => {
  bersihkan = installDom();
});
afterAll(() => bersihkan());
afterEach(() => clearAside("s_tab"));

const kelas = (nama: string) => (node: FakeNode) => node.className.split(" ").includes(nama);
const tag = (nama: string) => (node: FakeNode) => node.localName === nama;

describe("AsideTab", () => {
  test("Enter mengirim pertanyaan; jawaban mengalir lalu tampil utuh", async () => {
    let release: () => void = () => {};
    const api = {
      streamSideQuestion: async (_id: string, _q: string, onDelta: (text: string) => void) => {
        onDelta("Sedang ");
        await new Promise<void>((resolve) => {
          release = resolve;
        });
        return { answer: "Sedang membaca controller." };
      },
    };
    const root = mount(h(AsideTab, { api, sessionId: "s_tab", enabled: true }));
    await flushEffects();
    const input = find(root, tag("textarea"))!;
    (input as unknown as { value: string }).value = "ini masih proses apa?";
    fire(input, "input");
    await flushEffects();
    fire(input, "keydown", { key: "Enter" });
    await flushEffects();

    expect(find(root, kelas("jk-aside-question"))?.textContent).toBe("ini masih proses apa?");
    expect(find(root, kelas("jk-aside-answer"))?.textContent).toContain("Sedang");

    release();
    await new Promise((resolve) => setTimeout(resolve, 0));
    await flushEffects();
    expect(find(root, kelas("jk-aside-answer"))?.textContent).toContain(
      "Sedang membaca controller.",
    );
  });

  test("sesi agent eksternal menampilkan catatan, tanpa kolom tanya", async () => {
    const api = { streamSideQuestion: async () => ({ answer: "" }) };
    const root = mount(h(AsideTab, { api, sessionId: "s_tab", enabled: false }));
    await flushEffects();
    expect(find(root, tag("textarea"))).toBeUndefined();
    expect(root.textContent).toContain("tidak tersedia");
  });
});
