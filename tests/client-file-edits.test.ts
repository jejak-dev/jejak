import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { h, render } from "preact";
import { FilesTab } from "../src/client/components/FilesTab";
import { ApiError, type ApiClient, type FileContent } from "../src/client/lib/api";
import {
  dropSessionFileEdits,
  FILE_EDITS_DELAY_MS,
  FILE_EDITS_KEY,
  flushFileEdits,
  MAX_FILE_EDITS_CHARS,
  readFileEdit,
  removeFileEdit,
  resetFileEditsForTest,
  settleSavedFile,
  startUnsavedReport,
  subscribeUnsaved,
  unsavedKeys,
  writeFileEdit,
} from "../src/client/lib/file-edits";
import { asElement, FakeNode, findAll, fire, installDom } from "./helpers/dom";

let bersihkan: (() => void) | undefined;
let sebelumnya: PropertyDescriptor | undefined;
const isi = new Map<string, string>();
let tolak = false;
/** Timer palsu: dijalankan hanya lewat `jalankanTimer`. */
let antrean: Array<{ fn: () => void; ms: number }> = [];

const jalankanTimer = (): void => {
  for (const { fn } of antrean.splice(0)) fn();
};

beforeAll(() => {
  bersihkan = installDom();
  sebelumnya = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");
  Object.defineProperty(globalThis, "sessionStorage", {
    configurable: true,
    value: {
      getItem: (key: string) => isi.get(key) ?? null,
      setItem: (key: string, value: string) => {
        if (tolak) throw new Error("penuh");
        isi.set(key, value);
      },
      removeItem: (key: string) => void isi.delete(key),
    },
  });
});

afterAll(() => {
  if (sebelumnya === undefined) delete (globalThis as { sessionStorage?: unknown }).sessionStorage;
  else Object.defineProperty(globalThis, "sessionStorage", sebelumnya);
  bersihkan?.();
});

function muatUlang(): void {
  resetFileEditsForTest({
    setTimer: (fn, ms) => antrean.push({ fn, ms }),
    clearTimer: () => (antrean = []),
  });
}

let lepas: Array<() => void> = [];

beforeEach(() => {
  isi.clear();
  tolak = false;
  antrean = [];
  muatUlang();
});

afterEach(() => {
  for (const fn of lepas.splice(0)) fn();
  resetFileEditsForTest();
});

const berkas = (content: string, extra: Partial<FileContent> = {}): FileContent => ({
  path: "a.txt",
  size: content.length,
  binary: false,
  truncated: false,
  content,
  version: "v1",
  ...extra,
});

const suntingan = (draft: string, file = berkas("asli")) => ({
  path: file.path,
  edit: { file, draft },
});

/** Jalankan beforeunload tiruan; true bila peramban akan memperingatkan. */
function diperingatkan(): boolean {
  let dicegah = false;
  (globalThis.window as unknown as { emit(type: string, event: object): void }).emit(
    "beforeunload",
    { preventDefault: () => (dicegah = true) },
  );
  return dicegah;
}

describe("file-edits", () => {
  test("tulis lalu baca sinkron; storage ditulis dengan jeda dan bertahan muat ulang", () => {
    writeFileEdit("s1", "files", suntingan("draf"));
    expect(readFileEdit("s1", "files")?.edit?.draft).toBe("draf");
    expect(isi.has(FILE_EDITS_KEY)).toBe(false);
    expect(antrean.map((entry) => entry.ms)).toEqual([FILE_EDITS_DELAY_MS]);
    jalankanTimer();
    muatUlang();
    expect(readFileEdit("s1", "files")?.edit?.draft).toBe("draf");
    expect(readFileEdit("s1", "files-2")).toBeUndefined();
  });

  test("draf yang sama dengan aslinya hanya mengingat berkas terbuka", () => {
    writeFileEdit("s1", "files", suntingan("asli"));
    expect(readFileEdit("s1", "files")).toMatchObject({ path: "a.txt" });
    expect(readFileEdit("s1", "files")?.edit).toBeUndefined();
    expect(unsavedKeys("s1")).toEqual([]);
  });

  test("bentuk rusak di storage diabaikan", () => {
    isi.set(FILE_EDITS_KEY, "{rusak");
    muatUlang();
    expect(unsavedKeys("s1")).toEqual([]);

    isi.set(
      FILE_EDITS_KEY,
      JSON.stringify({
        entries: [
          null,
          { sessionId: "s1", key: "git", path: "a" },
          { sessionId: "s1", key: "files", path: 3 },
          { sessionId: "s1", key: "files-2", path: "a.txt", edit: { file: {}, draft: "x" } },
        ],
      }),
    );
    muatUlang();
    expect(readFileEdit("s1", "files")).toBeUndefined();
    expect(readFileEdit("s1", "files-2")).toEqual({ sessionId: "s1", key: "files-2", path: "a.txt" } as never);
  });

  test("berkas rahasia tidak masuk sessionStorage", () => {
    writeFileEdit("s1", "files", suntingan("KUNCI=baru", berkas("KUNCI=lama", { secret: true })));
    flushFileEdits();
    const mentah = isi.get(FILE_EDITS_KEY) ?? "";
    expect(mentah).not.toContain("KUNCI");
    expect(readFileEdit("s1", "files")?.edit?.draft).toBe("KUNCI=baru");
    expect(diperingatkan()).toBe(true);
  });

  test("cangkang desktop diberi tahu jumlah suntingan dan yang hilang bila dimuat ulang", () => {
    const kiriman: string[] = [];
    const scope = globalThis as { __TAURI_INTERNALS__?: unknown };
    scope.__TAURI_INTERNALS__ = {
      invoke: (cmd: string, args: { total: number; hilang: number }) => {
        kiriman.push(`${cmd} ${args.total}/${args.hilang}`);
        return Promise.reject(new Error("perintah tak dikenal"));
      },
    };
    lepas.push(() => delete scope.__TAURI_INTERNALS__);

    writeFileEdit("s1", "files", suntingan("draf"));
    writeFileEdit("s1", "files", suntingan("draf lagi"));
    jalankanTimer();
    expect(kiriman).toEqual(["desktop_suntingan 1/0"]);

    writeFileEdit("s1", "files-2", suntingan("KUNCI=baru", berkas("KUNCI=lama", { secret: true })));
    expect(kiriman.at(-1)).toBe("desktop_suntingan 2/1");
    jalankanTimer();

    // Halaman baru melapor dari simpanan, sebelum panel dibuka.
    muatUlang();
    startUnsavedReport();
    expect(kiriman.at(-1)).toBe("desktop_suntingan 1/0");
    removeFileEdit("s1", "files");
    expect(kiriman.at(-1)).toBe("desktop_suntingan 0/0");
  });

  test("melebihi batas: hanya di memori", () => {
    writeFileEdit("s1", "files", suntingan("kecil"));
    writeFileEdit("s1", "files-2", suntingan("x".repeat(MAX_FILE_EDITS_CHARS)));
    flushFileEdits();
    expect(isi.get(FILE_EDITS_KEY)!.length).toBeLessThan(MAX_FILE_EDITS_CHARS);
    expect(diperingatkan()).toBe(true);
    muatUlang();
    expect(readFileEdit("s1", "files")?.edit?.draft).toBe("kecil");
    expect(readFileEdit("s1", "files-2")?.edit).toBeUndefined();
  });

  test("beforeunload hanya bila ada suntingan yang tidak tersimpan", () => {
    writeFileEdit("s1", "files", suntingan("draf"));
    // Jeda belum terbilas: dibilas saat itu juga sehingga tak perlu dialog.
    expect(diperingatkan()).toBe(false);
    expect(isi.get(FILE_EDITS_KEY)).toContain("draf");

    tolak = true;
    writeFileEdit("s1", "files", suntingan("draf dua"));
    expect(diperingatkan()).toBe(true);
    // Draf usang tidak tertinggal untuk dipulihkan.
    expect(isi.has(FILE_EDITS_KEY)).toBe(false);
  });

  test("langganan hanya saat status berubah", () => {
    let jumlah = 0;
    subscribeUnsaved(() => (jumlah += 1));
    writeFileEdit("s1", "files", { path: "a.txt" });
    writeFileEdit("s1", "files", suntingan("a"));
    writeFileEdit("s1", "files", suntingan("ab"));
    expect(jumlah).toBe(1);
    removeFileEdit("s1", "files");
    expect(jumlah).toBe(2);
  });

  test("hapus per sesi", () => {
    writeFileEdit("s1", "files", suntingan("a"));
    writeFileEdit("s2", "files", suntingan("b"));
    dropSessionFileEdits("s1");
    expect(unsavedKeys("s1")).toEqual([]);
    expect(unsavedKeys("s2")).toEqual(["files"]);
    expect(isi.get(FILE_EDITS_KEY)).not.toContain('"s1"');
  });

  test("hasil simpan membuang draf yang sama, mempertahankan yang sudah berubah", () => {
    const hasil = { path: "a.txt", sent: "kirim", version: "v2", size: 5 };
    writeFileEdit("s1", "files", suntingan("kirim"));
    settleSavedFile("s1", "files", hasil);
    expect(readFileEdit("s1", "files")?.edit).toBeUndefined();

    writeFileEdit("s1", "files", suntingan("kirim lagi"));
    settleSavedFile("s1", "files", hasil);
    expect(readFileEdit("s1", "files")?.edit).toEqual({
      file: berkas("kirim", { version: "v2", size: 5 }),
      draft: "kirim lagi",
    });
  });
});

/* ---------- FilesTab ---------- */

async function tunggu(kondisi: () => boolean): Promise<void> {
  const batas = Date.now() + 2000;
  while (!kondisi()) {
    if (Date.now() > batas) throw new Error("kondisi tidak tercapai");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

function apiBerkas() {
  const disimpan: Array<{ content: string; baseVersion: string; repo?: string }> = [];
  const diambil: Array<[string, string | undefined]> = [];
  const kontrol = {
    hilang: false,
    simpan: async (): Promise<{ version: string; size: number }> => ({ version: "v2", size: 4 }),
  };
  const api = {
    getFiles: async (_id: string, path?: string) => ({
      path: path ?? "",
      entries: path === undefined ? [{ name: "a.txt", type: "file" }] : [],
      truncated: false,
    }),
    getFile: async (_id: string, path: string, repo?: string) => {
      diambil.push([path, repo]);
      if (kontrol.hilang) throw new ApiError("tidak ada", 404);
      return berkas("asli");
    },
    saveFile: (_id: string, input: { content: string; baseVersion: string; repo?: string }) => {
      disimpan.push({ content: input.content, baseVersion: input.baseVersion, repo: input.repo });
      return kontrol.simpan();
    },
  } as unknown as ApiClient;
  return { api, kontrol, disimpan, diambil };
}

function pasang(api: ApiClient, props: Record<string, unknown> = {}) {
  const root = asElement(new FakeNode("div")) as unknown as FakeNode;
  const gambar = (extra: Record<string, unknown> = {}): void => {
    render(
      h(FilesTab, { api, sessionId: "s1", open: true, refreshToken: 0, ...props, ...extra }),
      root as unknown as HTMLElement,
    );
  };
  gambar();
  const buang = (): void => render(null, root as unknown as HTMLElement);
  lepas.push(buang);
  const semua = (cocok: (node: FakeNode) => boolean): FakeNode[] => findAll(root, cocok);
  const tombol = (teks: string): FakeNode | undefined =>
    semua((node) => node.localName === "button" && node.textContent.trim() === teks)[0];
  const area = (): FakeNode | undefined => semua((node) => node.localName === "textarea")[0];
  // Nilai awal dipasang Preact sebagai atribut karena DOM tiruan tak punya `value`.
  const nilai = (): string | undefined =>
    (area() as unknown as { value?: string } | undefined)?.value ??
    area()?.getAttribute("value") ??
    undefined;
  const klik = async (teks: string): Promise<void> => {
    await tunggu(() => tombol(teks) !== undefined);
    fire(tombol(teks)!, "click");
  };
  const ketik = async (teks: string): Promise<void> => {
    await tunggu(() => area() !== undefined);
    (area() as unknown as { value: string }).value = teks;
    fire(area()!, "input");
  };
  const buka = async (): Promise<void> => {
    const baris = (): FakeNode | undefined =>
      semua(
        (node) => node.getAttribute("role") === "treeitem" && node.textContent.trim() === "a.txt",
      )[0];
    await tunggu(() => baris() !== undefined);
    fire(baris()!, "click");
  };
  return { root, gambar, buang, tombol, nilai, klik, ketik, buka };
}

async function sunting(api: ApiClient, teks: string, props: Record<string, unknown> = {}) {
  const view = pasang(api, props);
  await view.buka();
  await view.klik("Sunting");
  await view.ketik(teks);
  return view;
}

describe("FilesTab: suntingan tidak hilang", () => {
  test("lepas-pasang memulihkan draf; simpan memakai versi dan repo asal", async () => {
    const { api, disimpan, diambil } = apiBerkas();
    (await sunting(api, "draf", { repo: "lain" })).buang();
    const jumlah = diambil.length;

    // Repo panel kembali ke bawaan, lalu daftar repo memberi nama lain.
    const view = pasang(api);
    await tunggu(() => view.nilai() === "draf");
    view.gambar({ repo: "utama" });
    await view.klik("Simpan");
    await tunggu(() => disimpan.length === 1);
    expect(disimpan[0]).toEqual({ content: "draf", baseVersion: "v1", repo: "lain" });
    expect(view.tombol("Buang")).toBeUndefined();
    expect(diambil).toHaveLength(jumlah);
    await tunggu(() => view.tombol("Sunting") !== undefined);
    expect(readFileEdit("s1", "files")).toMatchObject({ path: "a.txt", repo: "lain" });
    expect(unsavedKeys("s1")).toEqual([]);
  });

  test("muat ulang berkas yang dipulihkan memakai repo utama asalnya", async () => {
    const { api, diambil } = apiBerkas();
    writeFileEdit("s1", "files", { path: "a.txt" });
    const view = pasang(api);
    await tunggu(() => view.tombol("Sunting") !== undefined);
    view.gambar({ repo: "lain" });
    view.gambar({ repo: "lain", refreshToken: 1 });
    await tunggu(() => diambil.length === 2);
    expect(diambil).toEqual([
      ["a.txt", undefined],
      ["a.txt", undefined],
    ]);
  });

  test("konflik 409 pada draf yang dipulihkan", async () => {
    const { api, kontrol } = apiBerkas();
    (await sunting(api, "draf")).buang();
    kontrol.simpan = async () => {
      throw new ApiError("Berkas berubah di disk.", 409);
    };
    const view = pasang(api);
    await view.klik("Simpan");
    await tunggu(() => view.tombol("Muat ulang dari disk") !== undefined);
    expect(unsavedKeys("s1")).toEqual(["files"]);
  });

  test("simpan selesai setelah lepas membersihkan draf", async () => {
    const { api, kontrol } = apiBerkas();
    let selesai!: () => void;
    kontrol.simpan = () => new Promise((resolve) => (selesai = () => resolve({ version: "v2", size: 4 })));
    const view = await sunting(api, "draf");
    await view.klik("Simpan");
    view.buang();
    selesai();
    await tunggu(() => unsavedKeys("s1").length === 0);
  });

  test("instans baru ikut selesai bila simpan dikirim instans lama", async () => {
    const { api, kontrol, disimpan } = apiBerkas();
    let selesai!: () => void;
    kontrol.simpan = () => new Promise((resolve) => (selesai = () => resolve({ version: "v2", size: 4 })));
    const lama = await sunting(api, "draf");
    await lama.klik("Simpan");
    lama.buang();
    const baru = pasang(api);
    await baru.ketik("draf lanjut");
    selesai();
    await tunggu(() => readFileEdit("s1", "files")?.edit?.file.version === "v2");
    expect(baru.nilai()).toBe("draf lanjut");
    await baru.klik("Simpan");
    await tunggu(() => disimpan.length === 2);
    expect(disimpan[1]?.baseVersion).toBe("v2");
  });

  test("Batal membuang draf; Kembali melupakan berkas", async () => {
    const { api } = apiBerkas();
    const view = await sunting(api, "draf");
    await view.klik("Batal");
    await view.klik("Buang");
    await tunggu(() => unsavedKeys("s1").length === 0);
    expect(readFileEdit("s1", "files")).toMatchObject({ path: "a.txt" });
    await view.klik("← Kembali");
    await tunggu(() => readFileEdit("s1", "files") === undefined);
  });

  test("berkas terbuka tanpa suntingan dibuka lagi", async () => {
    const { api, diambil } = apiBerkas();
    writeFileEdit("s1", "files", { path: "a.txt", repo: "lain" });
    const view = pasang(api);
    await tunggu(() => view.tombol("Sunting") !== undefined);
    expect(diambil).toEqual([["a.txt", "lain"]]);
  });

  test("berkas yang terhapus jatuh ke daftar tanpa galat", async () => {
    const { api, kontrol } = apiBerkas();
    kontrol.hilang = true;
    writeFileEdit("s1", "files", { path: "a.txt" });
    const view = pasang(api);
    await tunggu(() => readFileEdit("s1", "files") === undefined);
    expect(view.root.textContent).not.toContain("tidak ada");
    expect(view.tombol("← Kembali")).toBeUndefined();
  });
});
