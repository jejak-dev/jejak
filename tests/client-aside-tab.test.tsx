import { afterEach, describe, expect, test } from "bun:test";
import { h, render } from "preact";
import { AsideTab } from "../src/client/components/AsideTab";
import { ApiError } from "../src/client/lib/api";
import { askAside, clearAside } from "../src/client/lib/aside-thread";
import { CONSENT_KEY, type SpeechRecognitionLike } from "../src/client/lib/dictation";
import { resetSharedSpeechOut } from "../src/client/lib/use-speech-out";
import {
  find,
  findAll,
  findByAttr,
  fire,
  flushEffects,
  installDom,
  mount,
  type FakeNode,
} from "./helpers/dom";

const SESSION_ID = "s_aside_tab";

function hasClass(node: FakeNode, name: string): boolean {
  return node.className.split(/\s+/).includes(name);
}

describe("AsideTab", () => {
  let cleanupDom: (() => void) | undefined;
  let mountedRoot: FakeNode | undefined;

  afterEach(async () => {
    if (mountedRoot !== undefined) {
      render(null, mountedRoot as unknown as HTMLElement);
      await flushEffects();
      mountedRoot = undefined;
    }
    clearAside(SESSION_ID);
    resetSharedSpeechOut();
    const win = globalThis.window as unknown as Record<string, unknown> | undefined;
    if (win !== undefined) {
      delete win["SpeechRecognition"];
      delete win["isSecureContext"];
      delete win["localStorage"];
      delete win["speechSynthesis"];
      delete win["SpeechSynthesisUtterance"];
    }
    cleanupDom?.();
    cleanupDom = undefined;
  });

  test("status menjawab, Hentikan, lalu Dihentikan tanpa galat", async () => {
    cleanupDom = installDom();
    let signal: AbortSignal | undefined;
    const api = {
      streamSideQuestion: (
        _id: string,
        _q: string,
        _delta: (text: string) => void,
        abort?: AbortSignal,
      ) => {
        signal = abort;
        return new Promise<{ answer: string }>(() => {});
      },
    };
    const root = mount(h(AsideTab, { api, sessionId: SESSION_ID, enabled: true }));
    mountedRoot = root;
    await flushEffects();
    void askAside(api, SESSION_ID, "Lama?");
    await flushEffects();

    expect(root.textContent).toContain("Membaca percakapan sesi…");
    expect(find(root, (n) => hasClass(n, "jk-dot-run"))).toBeDefined();
    const elapsed = find(root, (n) => hasClass(n, "jk-aside-elapsed"));
    expect(elapsed?.textContent).toBe("0 dtk");
    expect(elapsed?.getAttribute("aria-hidden")).toBe("true");

    fire(find(root, (n) => n.localName === "button" && n.textContent === "Hentikan")!, "click");
    await flushEffects();

    expect(signal?.aborted).toBe(true);
    expect(root.textContent).toContain("Dihentikan · 0 dtk");
    expect(find(root, (n) => hasClass(n, "jk-dot-run"))).toBeUndefined();
    expect(findByAttr(root, "role", "alert")).toBeUndefined();
  });

  test("jawaban selesai, tanpa jawaban, belum lengkap, dan Kirim ke chat utama", async () => {
    cleanupDom = installDom();
    const sent: string[] = [];
    let refreshed = 0;
    const api = {
      streamSideQuestion: async () => ({ answer: "" }),
      sendMessage: async (_id: string, text: string) => {
        sent.push(text);
        return { queued: true };
      },
    };
    const root = mount(
      h(AsideTab, { api, sessionId: SESSION_ID, enabled: true, onSent: () => (refreshed += 1) }),
    );
    mountedRoot = root;
    await flushEffects();
    const sendButton = (): FakeNode | undefined =>
      find(root, (n) => n.localName === "button" && n.textContent === "Kirim ke chat utama");

    await askAside(api, SESSION_ID, "Kosong?");
    await flushEffects();
    expect(root.textContent).toContain("Selesai tanpa jawaban. Coba tanyakan lagi.");
    expect(sendButton()).toBeUndefined();

    await askAside(
      { streamSideQuestion: async () => ({ answer: "Separuh", incomplete: true as const }) },
      SESSION_ID,
      "Cari di web?",
    );
    await flushEffects();
    expect(root.textContent).toContain("Jawaban mungkin belum lengkap");
    expect(sendButton()).toBeUndefined();

    await askAside(
      { streamSideQuestion: async () => ({ answer: "Pakai A." }) },
      SESSION_ID,
      "Mana?",
    );
    await flushEffects();
    expect(root.textContent).toContain("Selesai · 0 dtk");
    fire(sendButton()!, "click");
    await flushEffects();

    expect(sent).toHaveLength(1);
    expect(refreshed).toBe(1);
    expect(root.textContent).toContain("Masuk antrean chat utama");
    expect(sendButton()).toBeUndefined();
  });

  test("sesi agent eksternal menampilkan catatan tidak tersedia", async () => {
    cleanupDom = installDom();
    const root = mount(
      h(AsideTab, {
        api: { streamSideQuestion: async () => ({ answer: "" }) },
        sessionId: SESSION_ID,
        enabled: false,
      }),
    );
    mountedRoot = root;
    await flushEffects();

    expect(root.textContent).toContain("Chat samping tidak tersedia untuk sesi agent eksternal.");
    expect(find(root, (n) => n.localName === "textarea")).toBeUndefined();
  });

  test("keadaan kosong, placeholder berubah saat ada riwayat, dan tombol Bersihkan bekerja", async () => {
    cleanupDom = installDom();
    const api = { streamSideQuestion: async () => ({ answer: "Jawaban singkat." }) };
    const root = mount(h(AsideTab, { api, sessionId: SESSION_ID, enabled: true }));
    mountedRoot = root;
    await flushEffects();

    const textarea = findByAttr(root, "aria-label", "Pertanyaan chat samping");
    expect(textarea).toBeDefined();
    expect(textarea?.getAttribute("placeholder")).toBe("Tanya di samping…");
    expect(root.textContent).toContain("Tanya apa saja tentang sesi ini");
    expect(find(root, (n) => n.localName === "button" && n.textContent === "Bersihkan")).toBeUndefined();

    const sendBtn = findByAttr(root, "aria-label", "Tanya");
    expect(sendBtn).toBeDefined();
    expect(sendBtn?.getAttribute("disabled")).not.toBeNull();

    await askAside(api, SESSION_ID, "Apa kabar?");
    await flushEffects();

    expect(textarea?.getAttribute("placeholder")).toBe("Ajukan pertanyaan lanjutan…");
    const question = find(root, (n) => hasClass(n, "jk-aside-question"));
    expect(question?.textContent).toBe("Apa kabar?");

    const clearBtn = find(root, (n) => n.localName === "button" && n.textContent === "Bersihkan");
    expect(clearBtn).toBeDefined();
    fire(clearBtn!, "click");
    await flushEffects();

    expect(textarea?.getAttribute("placeholder")).toBe("Tanya di samping…");
    expect(find(root, (n) => hasClass(n, "jk-aside-question"))).toBeUndefined();
  });

  test("kutipan tampil sebagai kartu Cuplikan di atas gelembung pertanyaan dengan title lengkap", async () => {
    cleanupDom = installDom();
    const api = { streamSideQuestion: async () => ({ answer: "Karena itu." }) };
    const root = mount(h(AsideTab, { api, sessionId: SESSION_ID, enabled: true }));
    mountedRoot = root;
    await flushEffects();

    await askAside(
      api,
      SESSION_ID,
      "Tentang kutipan ini:\n> baris pertama kutipan\n> baris kedua kutipan\n\nKenapa begini?",
    );
    await flushEffects();

    const entry = find(root, (n) => hasClass(n, "jk-aside-entry"));
    expect(entry).toBeDefined();

    const card = find(root, (n) => hasClass(n, "jk-aside-quote"));
    const bubble = find(root, (n) => hasClass(n, "jk-aside-question"));
    expect(card).toBeDefined();
    expect(bubble).toBeDefined();

    // Kartu berada di atas gelembung di dalam entri.
    const children = entry!.childNodes.filter((n) => n.nodeType === 1);
    expect(children.indexOf(card!)).toBeLessThan(children.indexOf(bubble!));

    expect(card?.getAttribute("title")).toBe("baris pertama kutipan\nbaris kedua kutipan");
    expect(find(card!, (n) => hasClass(n, "jk-aside-quote-text"))?.textContent).toBe(
      "baris pertama kutipan",
    );
    expect(find(card!, (n) => hasClass(n, "jk-aside-quote-label"))?.textContent).toBe("Cuplikan");
    expect(bubble?.textContent).toBe("Kenapa begini?");
  });

  test("hanya kutipan tanpa teks pertanyaan hanya menampilkan kartu Cuplikan", async () => {
    cleanupDom = installDom();
    const api = { streamSideQuestion: async () => ({ answer: "Penjelasan." }) };
    const root = mount(h(AsideTab, { api, sessionId: SESSION_ID, enabled: true }));
    mountedRoot = root;
    await flushEffects();

    await askAside(api, SESSION_ID, "Tentang kutipan ini:\n> potongan kode saja");
    await flushEffects();

    const card = find(root, (n) => hasClass(n, "jk-aside-quote"));
    expect(card).toBeDefined();
    expect(card?.getAttribute("title")).toBe("potongan kode saja");
    expect(find(root, (n) => hasClass(n, "jk-aside-question"))).toBeUndefined();
  });

  test("baris aksi jawaban selesai berisi salin, Bacakan, dan waktu; status membaca dan galat tampil", async () => {
    cleanupDom = installDom();
    const win = globalThis.window as unknown as Record<string, unknown>;
    win["speechSynthesis"] = { speak: () => {}, cancel: () => {} };
    win["SpeechSynthesisUtterance"] = class {
      text: string;
      constructor(text: string) {
        this.text = text;
      }
    };
    resetSharedSpeechOut();

    let finish: () => void = () => {};
    const api = {
      streamSideQuestion: async () => {
        await new Promise<void>((resolve) => {
          finish = resolve;
        });
        return { answer: "Hasil selesai." };
      },
    };
    const root = mount(h(AsideTab, { api, sessionId: SESSION_ID, enabled: true }));
    mountedRoot = root;
    await flushEffects();

    const pending = askAside(api, SESSION_ID, "Sedang proses?");
    await flushEffects();

    expect(root.textContent).toContain("Membaca percakapan sesi…");
    expect(find(root, (n) => hasClass(n, "jk-aside-time"))).toBeUndefined();
    expect(findByAttr(root, "aria-label", "Tanya")?.getAttribute("disabled")).not.toBeNull();
    expect(find(root, (n) => n.localName === "button" && n.textContent === "Bersihkan")).toBeUndefined();

    finish();
    await pending;
    await flushEffects();

    expect(findByAttr(root, "aria-label", "Salin markdown")).toBeDefined();
    const speakBtn = find(root, (n) => n.localName === "button" && hasClass(n, "jk-speak"));
    expect(speakBtn?.getAttribute("aria-label")).toBe("Bacakan");
    expect(find(root, (n) => hasClass(n, "jk-aside-time"))?.textContent).toBe("Sekarang");

    // Galat tetap ditampilkan sebagai alert.
    await askAside(
      {
        streamSideQuestion: async () => {
          throw new ApiError("batas tercapai", 429);
        },
      },
      SESSION_ID,
      "Lagi?",
    );
    await flushEffects();
    const alert = findByAttr(root, "role", "alert");
    expect(alert?.textContent).toBe("batas tercapai");
  });

  test("Enter mengirim, Shift+Enter tidak mengirim, dan dikte berhenti saat mengirim serta nonaktif saat menjawab", async () => {
    cleanupDom = installDom();
    const instances: { started: number; stopped: number }[] = [];
    class FakeRecognition implements SpeechRecognitionLike {
      continuous = false;
      interimResults = false;
      lang = "";
      onresult: SpeechRecognitionLike["onresult"] = null;
      onerror: SpeechRecognitionLike["onerror"] = null;
      onend: SpeechRecognitionLike["onend"] = null;
      started = 0;
      stopped = 0;
      constructor() {
        instances.push(this);
      }
      start(): void {
        this.started += 1;
      }
      stop(): void {
        this.stopped += 1;
      }
      abort(): void {
        this.stopped += 1;
      }
    }
    const win = globalThis.window as unknown as Record<string, unknown>;
    win["SpeechRecognition"] = FakeRecognition;
    win["isSecureContext"] = true;
    win["localStorage"] = {
      getItem: (key: string) => (key === CONSENT_KEY ? "1" : null),
      setItem: () => {},
    };

    const asked: string[] = [];
    let release: () => void = () => {};
    const api = {
      streamSideQuestion: async (_id: string, q: string) => {
        asked.push(q);
        await new Promise<void>((resolve) => {
          release = resolve;
        });
        return { answer: "Oke." };
      },
    };
    const root = mount(h(AsideTab, { api, sessionId: SESSION_ID, enabled: true }));
    mountedRoot = root;
    await flushEffects();

    const textarea = findByAttr(root, "aria-label", "Pertanyaan chat samping")!;
    (textarea as unknown as { value: string }).value = "Halo samping";
    fire(textarea, "input");
    await flushEffects();

    // Shift+Enter tidak mengirim.
    const shiftEv = fire(textarea, "keydown", { key: "Enter", shiftKey: true });
    expect(shiftEv["defaultPrevented"]).toBe(false);
    expect(asked).toEqual([]);

    // Mulai dikte, lalu tekan Enter: dikte berhenti dan pertanyaan terkirim.
    const dictBtn = findByAttr(root, "aria-label", "Mulai dikte")!;
    expect(dictBtn).toBeDefined();
    (dictBtn as unknown as { closest: () => null }).closest = () => null;
    fire(dictBtn, "click");
    await flushEffects();
    expect(instances).toHaveLength(1);
    expect(instances[0]?.started).toBe(1);

    const enterEv = fire(textarea, "keydown", { key: "Enter" });
    expect(enterEv["defaultPrevented"]).toBe(true);
    await flushEffects();

    expect(instances[0]?.stopped).toBeGreaterThanOrEqual(1);
    expect(asked).toEqual(["Halo samping"]);

    // Saat sedang menjawab, tombol dikte dan tombol kirim nonaktif.
    const micBtn = findAll(root, (n) => n.localName === "button" && hasClass(n, "jk-dictation-btn"))[0];
    expect(micBtn?.getAttribute("disabled")).not.toBeNull();
    expect(findByAttr(root, "aria-label", "Tanya")?.getAttribute("disabled")).not.toBeNull();

    release();
    await flushEffects();
  });
});
