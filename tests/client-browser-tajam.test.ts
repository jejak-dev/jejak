import { describe, expect, test } from "bun:test";
import type { ComponentChild, VNode } from "preact";
import {
  FrameDecoder,
  InputBatcher,
  bacaUkuranTampilan,
  browserRenderPlan,
  browserSetViewport,
  canvasToPage,
  permintaanSama,
  permintaanViewport,
  simpanUkuranTampilan,
  viewportUntuk,
  type BrowserCanvasRect,
  type BrowserFrameInfo,
  type BrowserInputEvent,
  type BrowserMouseEvent,
  type UkuranTampilan,
} from "../src/client/lib/browser";
import {
  browserInputWsUrl,
  connectBrowserInput,
  type InputSocketLike,
} from "../src/client/lib/browser-input-socket";
import { BrowserToolbar } from "../src/client/components/BrowserToolbar";
import { Select } from "../src/client/components/Select";

/** Jam dan penjadwal palsu yang melayani banyak timer sekaligus. */
function waktuPalsu() {
  let sekarang = 1000;
  let nomor = 0;
  const timer = new Map<number, { pada: number; fn: () => void }>();
  const pasang = (fn: () => void, ms: number): number => {
    nomor += 1;
    timer.set(nomor, { pada: sekarang + ms, fn });
    return nomor;
  };
  return {
    now: (): number => sekarang,
    setTimer: pasang,
    clearTimer: (handle: unknown): void => {
      timer.delete(handle as number);
    },
    schedule: (fn: () => void, ms: number): (() => void) => {
      const id = pasang(fn, ms);
      return () => {
        timer.delete(id);
      };
    },
    maju(ms: number): void {
      const sampai = sekarang + ms;
      for (;;) {
        const berikut = [...timer].filter(([, t]) => t.pada <= sampai).sort((a, b) => a[1].pada - b[1].pada)[0];
        if (berikut === undefined) break;
        timer.delete(berikut[0]);
        sekarang = berikut[1].pada;
        berikut[1].fn();
      }
      sekarang = sampai;
    },
    get jumlah(): number {
      return timer.size;
    },
  };
}

/** Biarkan rantai janji yang sudah siap berjalan. */
async function reda(): Promise<void> {
  for (let index = 0; index < 20; index += 1) await Promise.resolve();
}

function mouse(over: Partial<BrowserMouseEvent> = {}): BrowserMouseEvent {
  return { kind: "mouse", type: "move", x: 1, y: 1, button: "none", modifiers: 0, ...over };
}

function gulir(deltaY: number, over: Partial<BrowserMouseEvent> = {}): BrowserMouseEvent {
  return mouse({ type: "wheel", deltaX: 1, deltaY, ...over });
}

function klik(type: "down" | "up" = "down"): BrowserMouseEvent {
  return mouse({ type, button: "left" });
}

/** Batcher dengan pengirim yang jawabannya dikendalikan tes. */
function batcherUji() {
  const jam = waktuPalsu();
  const terkirim: BrowserInputEvent[][] = [];
  const jawab: (() => void)[] = [];
  const batcher = new InputBatcher({
    send: (events) => {
      terkirim.push(events);
      return new Promise<void>((resolve) => jawab.push(resolve));
    },
    now: jam.now,
    schedule: jam.schedule,
  });
  /** Penuhi kuota tiga batch. */
  const penuhi = (): void => {
    for (let index = 0; index < 3; index += 1) batcher.push(klik());
    terkirim.length = 0;
  };
  return { jam, terkirim, jawab, batcher, penuhi };
}

describe("InputBatcher: penggabungan", () => {
  test("gulir dijumlahkan, posisi terakhir dipakai, gerak di ekor dibuang", async () => {
    const { batcher, terkirim, jawab, penuhi } = batcherUji();
    penuhi();
    batcher.push(gulir(10));
    batcher.push(mouse({ x: 5 }));
    batcher.push(gulir(20, { x: 9 }));
    expect(batcher.panjang).toBe(1);
    jawab[0]?.();
    await reda();
    batcher.flush();
    expect(terkirim).toEqual([[gulir(30, { x: 9, deltaX: 2 })]]);
  });

  test("modifier berbeda, seretan, dan klik tak digabung atau dibuang", () => {
    const { batcher, penuhi } = batcherUji();
    penuhi();
    batcher.push(gulir(10));
    batcher.push(gulir(10, { modifiers: 2 }));
    batcher.push(mouse({ button: "left" }));
    batcher.push(gulir(10, { modifiers: 2 }));
    batcher.push(klik("up"));
    batcher.push(gulir(10, { modifiers: 2 }));
    expect(batcher.panjang).toBe(6);
  });
});

describe("InputBatcher: tepi depan dan kendali aliran", () => {
  test("event kontinu pertama seketika, berikutnya menunggu sisa jeda", () => {
    const { jam, batcher, terkirim } = batcherUji();
    batcher.push(mouse());
    expect(terkirim.length).toBe(1);
    jam.maju(5);
    batcher.push(mouse({ x: 2 }));
    jam.maju(2);
    expect(terkirim.length).toBe(1);
    jam.maju(1);
    expect(terkirim.length).toBe(2);
    jam.maju(8);
    batcher.push(mouse({ x: 3 }));
    expect(terkirim.length).toBe(3);
  });

  test("event diskret mem-flush antrean dengan urutan terjaga", () => {
    const { batcher, terkirim } = batcherUji();
    batcher.push(mouse());
    batcher.push(mouse({ x: 2 }));
    batcher.push(klik());
    expect(terkirim[1]).toEqual([mouse({ x: 2 }), klik()]);
  });

  test("saat tiga batch belum dijawab, klik ikut menunggu lalu dikirim seketika", async () => {
    const { batcher, terkirim, jawab, penuhi } = batcherUji();
    penuhi();
    batcher.push(mouse());
    batcher.push(klik());
    expect(terkirim.length).toBe(0);
    jawab[0]?.();
    await reda();
    expect(terkirim).toEqual([[mouse(), klik()]]);
  });

  test("batch tanpa jawaban dianggap selesai setelah 5 detik", () => {
    const { jam, batcher, terkirim, penuhi } = batcherUji();
    penuhi();
    batcher.push(klik("up"));
    jam.maju(4999);
    expect(terkirim.length).toBe(0);
    jam.maju(1);
    expect(terkirim).toEqual([[klik("up")]]);
  });

  test("dispose membersihkan batas waktu", () => {
    const { jam, batcher, penuhi } = batcherUji();
    penuhi();
    batcher.dispose();
    expect(jam.jumlah).toBe(0);
  });
});

/* ---------- Soket input ---------- */

class SoketPalsu implements InputSocketLike {
  onopen: ((e: unknown) => void) | null = null;
  onmessage: ((e: { data: unknown }) => void) | null = null;
  onclose: ((e: unknown) => void) | null = null;
  onerror: ((e: unknown) => void) | null = null;
  terkirim: { id: number; events: BrowserInputEvent[] }[] = [];
  ditutup = false;
  send(data: string): void {
    this.terkirim.push(JSON.parse(data) as SoketPalsu["terkirim"][number]);
  }
  close(): void {
    this.ditutup = true;
  }
  balas(pesan: unknown): void {
    this.onmessage?.({ data: JSON.stringify(pesan) });
  }
}

function soketUji() {
  const jam = waktuPalsu();
  const soket: SoketPalsu[] = [];
  const post: { body: string; selesai: (status: number) => void }[] = [];
  const kursor: string[] = [];
  let galat = 0;
  const klien = connectBrowserInput({
    url: "ws://uji",
    createSocket: () => {
      const baru = new SoketPalsu();
      soket.push(baru);
      return baru;
    },
    fetch: ((_url: unknown, init?: RequestInit) =>
      new Promise<Response>((resolve) => {
        post.push({
          body: String(init?.body),
          selesai: (status) => resolve(new Response("{}", { status })),
        });
      })) as typeof fetch,
    setTimer: jam.setTimer,
    clearTimer: jam.clearTimer,
    onCursor: (nilai) => kursor.push(nilai),
    onError: () => {
      galat += 1;
    },
  });
  return { jam, soket, post, kursor, klien, galat: () => galat };
}

const teks = (isi: string): BrowserInputEvent[] => [{ kind: "text", text: isi }];

describe("connectBrowserInput", () => {
  test("tersambung: id naik dan janji selesai saat id cocok", async () => {
    const { soket, klien, post, galat } = soketUji();
    soket[0]?.onopen?.({});
    let pertama: boolean | undefined;
    let kedua: boolean | undefined;
    void klien.send(teks("a")).then((ok) => (pertama = ok));
    void klien.send(teks("b")).then((ok) => (kedua = ok));
    expect(soket[0]?.terkirim.map((item) => item.id)).toEqual([1, 2]);
    soket[0]?.balas({ id: 2, ok: true });
    await reda();
    expect([pertama, kedua]).toEqual([undefined, true]);
    soket[0]?.balas({ id: 1, ok: false, error: "ditolak" });
    await reda();
    expect(pertama).toBe(false);
    expect(galat()).toBe(1);
    expect(post.length).toBe(0);
  });

  test("belum tersambung: POST satu per satu, lalu WS menunggu POST selesai", async () => {
    const { soket, klien, post } = soketUji();
    void klien.send(teks("a"));
    void klien.send(teks("b"));
    await reda();
    expect(post.length).toBe(1);
    soket[0]?.onopen?.({});
    void klien.send(teks("c"));
    await reda();
    // POST "a" masih berjalan, jadi belum ada yang lewat soket.
    expect(soket[0]?.terkirim.length).toBe(0);
    post[0]?.selesai(200);
    await reda();
    expect(post.length).toBe(1);
    expect(soket[0]?.terkirim.map((item) => item.events)).toEqual([teks("b"), teks("c")]);
  });

  test("putus: batch tak dikirim ulang, sambung ulang cepat menahan galat", async () => {
    const { jam, soket, klien, post, galat, kursor } = soketUji();
    soket[0]?.onopen?.({});
    let hasil: boolean | undefined;
    void klien.send(teks("a")).then((ok) => (hasil = ok));
    soket[0]?.onclose?.({});
    await reda();
    expect(hasil).toBe(false);
    expect(kursor).toEqual(["default"]);
    jam.maju(250);
    expect(soket.length).toBe(2);
    soket[1]?.onopen?.({});
    jam.maju(5000);
    expect(galat()).toBe(0);
    expect(soket[1]?.terkirim.length).toBe(0);
    expect(post.length).toBe(0);
  });

  test("putus lebih dari 3 detik: galat dilaporkan sekali", async () => {
    const { jam, soket, klien, galat } = soketUji();
    soket[0]?.onopen?.({});
    void klien.send(teks("a"));
    soket[0]?.onclose?.({});
    jam.maju(2999);
    expect(galat()).toBe(0);
    jam.maju(1);
    expect(galat()).toBe(1);
  });

  test("backoff membesar dan close membersihkan semua timer", () => {
    const { jam, soket, klien } = soketUji();
    soket[0]?.onclose?.({});
    jam.maju(250);
    soket[1]?.onclose?.({});
    jam.maju(499);
    expect(soket.length).toBe(2);
    jam.maju(1);
    expect(soket.length).toBe(3);
    soket[2]?.onopen?.({});
    void klien.send(teks("a"));
    soket[2]?.onclose?.({});
    klien.close();
    expect(jam.jumlah).toBe(0);
  });

  test("kursor di luar daftar putih menjadi default", () => {
    const { soket, kursor } = soketUji();
    soket[0]?.onopen?.({});
    soket[0]?.balas({ cursor: "pointer" });
    soket[0]?.balas({ cursor: "url(x), auto" });
    expect(kursor).toEqual(["pointer", "default"]);
  });

  test("alamat mengikuti skema halaman", () => {
    expect(browserInputWsUrl({ protocol: "https:", host: "h:1" })).toBe("wss://h:1/api/browser/input/ws");
    expect(browserInputWsUrl({ protocol: "http:", host: "h:1" })).toBe("ws://h:1/api/browser/input/ws");
  });
});

/* ---------- Dekode frame ---------- */

const bingkai = (data: string): BrowserFrameInfo => ({ data, width: 1, height: 1 });

function decoderUji() {
  const tugas: { data: string; ok: () => void; gagal: () => void }[] = [];
  const tampil: string[] = [];
  const dibuang: string[] = [];
  const decoder = new FrameDecoder<string>({
    decode: (frame) =>
      new Promise((resolve, reject) => {
        tugas.push({
          data: frame.data,
          ok: () => resolve(frame.data),
          gagal: () => reject(new Error("rusak")),
        });
      }),
    tampil: (gambar) => tampil.push(gambar),
    buang: (gambar) => dibuang.push(gambar),
  });
  return { tugas, tampil, dibuang, decoder };
}

describe("FrameDecoder", () => {
  test("satu dekode pada satu waktu; yang terbaru menang", async () => {
    const { tugas, tampil, dibuang, decoder } = decoderUji();
    for (const data of ["a", "b", "c"]) decoder.masuk(bingkai(data));
    expect(tugas.length).toBe(1);
    tugas[0]?.ok();
    await reda();
    expect(tugas.map((item) => item.data)).toEqual(["a", "c"]);
    tugas[1]?.ok();
    await reda();
    expect(tampil).toEqual(["a", "c"]);
    expect(dibuang).toEqual(["a"]);
  });

  test("galat dekode melanjutkan ke frame tunggu", async () => {
    const { tugas, tampil, decoder } = decoderUji();
    decoder.masuk(bingkai("a"));
    decoder.masuk(bingkai("b"));
    tugas[0]?.gagal();
    await reda();
    tugas[1]?.ok();
    await reda();
    expect(tampil).toEqual(["b"]);
  });

  test("gagal memasang satu gambar tak membekukan frame berikutnya", async () => {
    const tampil: string[] = [];
    const decoder = new FrameDecoder<string>({
      decode: async (frame) => frame.data,
      tampil: (gambar) => {
        if (gambar === "a") throw new Error("kanvas");
        tampil.push(gambar);
      },
    });
    decoder.masuk(bingkai("a"));
    await reda();
    decoder.masuk(bingkai("b"));
    await reda();
    expect(tampil).toEqual(["b"]);
  });

  test("hasil dekode sebelum reset tak dipasang", async () => {
    const { tugas, tampil, dibuang, decoder } = decoderUji();
    decoder.masuk(bingkai("a"));
    decoder.reset();
    tugas[0]?.ok();
    await reda();
    expect(tampil).toEqual([]);
    expect(dibuang).toEqual(["a"]);
  });
});

/* ---------- Ukuran tampilan ---------- */

describe("ukuran tampilan", () => {
  test("viewport per preset", () => {
    const area = { width: 400, height: 300 };
    expect(viewportUntuk("panel", area)).toEqual({ width: 400, height: 300 });
    expect(viewportUntuk("desktop", area)).toEqual({ width: 1280, height: 960 });
    expect(viewportUntuk("desktop", { width: 1000, height: 300 }).height).toBe(720);
    expect(viewportUntuk("desktop", { width: 300, height: 900 }).height).toBe(1200);
    expect(viewportUntuk("tablet", area)).toEqual({ width: 768, height: 1024 });
    expect(viewportUntuk("hp", area)).toEqual({ width: 390, height: 844 });
  });

  test("preset tak diperbesar, menempel di atas, dan klik tetap tepat", () => {
    const area = { width: 1600, height: 1300 };
    const rect: BrowserCanvasRect = { left: 0, top: 0, ...area };
    for (const preset of ["desktop", "tablet", "hp"] satisfies UkuranTampilan[]) {
      for (const kotak of [area, { width: 320, height: 500 }]) {
        for (const dpr of [1, 2]) {
          const page = viewportUntuk(preset, kotak);
          const { draw } = browserRenderPlan(page, kotak, dpr, { preset });
          const lebar = draw.width / dpr;
          const tinggi = draw.height / dpr;
          const kiri = draw.offsetX / dpr;
          expect(draw.offsetY).toBe(0);
          expect(lebar).toBeLessThanOrEqual(page.width);
          expect(Math.abs(kiri - (kotak.width - lebar) / 2)).toBeLessThanOrEqual(0.5);
          const petakan = (x: number, y: number) =>
            canvasToPage(x, y, { ...rect, ...kotak }, page, draw, dpr);
          expect(petakan(kiri, 0)).toEqual({ x: 0, y: 0 });
          expect(petakan(kiri + lebar, tinggi)).toEqual({ x: page.width, y: page.height });
          const tengah = petakan(kiri + lebar / 2, tinggi / 2);
          expect(Math.abs(tengah.x - page.width / 2)).toBeLessThanOrEqual(1);
          expect(Math.abs(tengah.y - page.height / 2)).toBeLessThanOrEqual(1);
        }
      }
    }
  });

  test("pixelWidth mengikuti gambar tergambar dan ikut dibandingkan", async () => {
    expect(permintaanViewport("panel", { width: 800, height: 600 }, 2).pixelWidth).toBe(1600);
    expect(permintaanViewport("hp", { width: 800, height: 900 }, 2).pixelWidth).toBe(780);
    const kecil = permintaanViewport("desktop", { width: 500, height: 600 }, 1);
    expect(kecil).toEqual({ width: 1280, height: 1200, pixelWidth: 500 });
    expect(permintaanSama(kecil, { ...kecil })).toBe(true);
    expect(permintaanSama(kecil, { ...kecil, pixelWidth: 1000 })).toBe(false);
    expect(permintaanSama(undefined, kecil)).toBe(false);
    let body = "";
    await browserSetViewport(
      390,
      844,
      (async (_url: unknown, init?: RequestInit) => {
        body = String(init?.body);
        return new Response("{}");
      }) as typeof fetch,
      780,
    );
    expect(JSON.parse(body)).toEqual({ width: 390, height: 844, pixelWidth: 780 });
  });

  test("preferensi tersimpan; nilai asing dan galat akses jadi panel", () => {
    const isi = new Map<string, string>();
    const simpan = {
      getItem: (key: string) => isi.get(key) ?? null,
      setItem: (key: string, value: string) => void isi.set(key, value),
    };
    expect(bacaUkuranTampilan(simpan)).toBe("panel");
    simpanUkuranTampilan("hp", simpan);
    expect(isi.get("jejak.browser.ukuran")).toBe("hp");
    expect(bacaUkuranTampilan(simpan)).toBe("hp");
    isi.set("jejak.browser.ukuran", "raksasa");
    expect(bacaUkuranTampilan(simpan)).toBe("panel");
    const rusak = {
      getItem: (): string | null => {
        throw new Error("ditolak");
      },
      setItem: (): void => {
        throw new Error("ditolak");
      },
    };
    expect(bacaUkuranTampilan(rusak)).toBe("panel");
    expect(() => simpanUkuranTampilan("hp", rusak)).not.toThrow();
  });
});

/* ---------- Toolbar ---------- */

/** Cari VNode pemilih tanpa menjalankan komponennya (memakai hook). */
function cariSelect(node: ComponentChild): VNode<Record<string, unknown>>[] {
  if (Array.isArray(node)) return node.flatMap(cariSelect);
  if (node === null || typeof node !== "object") return [];
  const vnode = node as VNode<Record<string, unknown>>;
  if ((vnode.type as unknown) === Select) return [vnode];
  return cariSelect(vnode.props.children as ComponentChild);
}

describe("pemilih ukuran di toolbar", () => {
  test("opsi lengkap dan pilihan diteruskan", () => {
    const dipilih: UkuranTampilan[] = [];
    const [select] = cariSelect(
      BrowserToolbar({ ukuran: "hp", onUkuran: (nilai) => dipilih.push(nilai) }),
    );
    expect(select?.props.ariaLabel).toBe("Ukuran tampilan");
    expect(select?.props.value).toBe("hp");
    expect((select?.props.options as { label: string }[]).map((item) => item.label)).toEqual([
      "Ikuti panel",
      "Desktop 1280",
      "Tablet 768",
      "HP 390",
    ]);
    (select?.props.onChange as (nilai: string) => void)("tablet");
    expect(dipilih).toEqual(["tablet"]);
  });

  test("tanpa pengubah, pemilih disembunyikan", () => {
    expect(cariSelect(BrowserToolbar({}))).toHaveLength(0);
  });
});
