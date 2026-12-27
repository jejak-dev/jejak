import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { h, render } from "preact";
import { Panel } from "../src/client/components/Panel";
import type { ApiClient } from "../src/client/lib/api";
import { asElement, FakeNode, findAll, fire, installDom } from "./helpers/dom";

let bersihkan: (() => void) | undefined;

beforeAll(() => {
  bersihkan = installDom();
});

afterAll(() => {
  bersihkan?.();
});

async function tunggu(kondisi: () => boolean): Promise<void> {
  const batas = Date.now() + 2000;
  while (!kondisi()) {
    if (Date.now() > batas) throw new Error("kondisi tidak tercapai");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

/** API tiruan: hanya terminal yang menjawab; sisanya menunggu selamanya. */
function apiPanel() {
  const closed: string[] = [];
  const dikenal: Record<string, unknown> = {
    listTerminals: async () => [
      { id: "milik", sessionId: "s1", slot: 1 },
      { id: "slot-lain", sessionId: "s1", slot: 2 },
      { id: "sesi-lain", sessionId: "s2", slot: 1 },
      { id: "perintah" },
    ],
    closeTerminal: async (id: string) => {
      closed.push(id);
    },
  };
  const api = new Proxy(dikenal, {
    get: (target, name: string) => target[name] ?? (() => new Promise(() => {})),
  }) as unknown as ApiClient;
  return { api, closed };
}

function pasang() {
  const { api, closed } = apiPanel();
  const root = asElement(new FakeNode("div"));
  let tertutup = 0;
  const props = {
    api,
    sessionId: "s1",
    eventCount: 0,
    status: "selesai",
    open: true,
    onOpenChange: () => (tertutup += 1),
    tabRequest: { tab: "terminal", nonce: 1 },
  };
  render(h(Panel, props as never), root as unknown as HTMLElement);
  const tombol = (label: string): FakeNode | undefined =>
    findAll(
      root as unknown as FakeNode,
      (node) => node.localName === "button" && node.getAttribute("aria-label") === label,
    )[0];
  return {
    closed,
    tombol,
    panelDitutup: () => tertutup,
    lepas: () => render(null, root as unknown as HTMLElement),
  };
}

describe("Panel: shell tab Terminal", () => {
  test("menutup tab Terminal mematikan shell slot 1 sesi itu saja", async () => {
    const view = pasang();
    await tunggu(() => view.tombol("Tutup tab Terminal") !== undefined);
    fire(view.tombol("Tutup tab Terminal")!, "click");
    await tunggu(() => view.closed.length === 1);
    expect(view.closed).toEqual(["milik"]);
    view.lepas();
  });

  test("menutup panel tidak mematikan shell", async () => {
    const view = pasang();
    await tunggu(() => view.tombol("Tutup tab Terminal") !== undefined);
    fire(view.tombol("Tutup panel")!, "click");
    view.lepas();
    expect(view.panelDitutup()).toBe(1);
    expect(view.closed).toEqual([]);
  });
});
