import { describe, expect, test } from "bun:test";
import type { DesktopBridge } from "../src/client/lib/desktop";
import type { RecognitionHost, SpeechRecognitionConstructor } from "../src/client/lib/dictation";
import {
  NATIVE_DICTATION_COMMANDS,
  NATIVE_DICTATION_EVENT,
  NATIVE_ERROR_CODE,
  chooseDictationSource,
  createNativeDictation,
  detectNativeDictation,
  parseNativeDictationDetail,
  parseNativeDictationStatus,
  type DictationEventTarget,
} from "../src/client/lib/dictation-native";

/* ---------- Tiruan ---------- */

interface Panggilan {
  cmd: string;
  args?: Record<string, unknown>;
}

/** Jembatan tiruan: jawaban per perintah berupa nilai, fungsi, atau galat. */
function jembatanPalsu(jawab: Record<string, unknown | ((args?: Record<string, unknown>) => unknown)>) {
  const panggilan: Panggilan[] = [];
  const bridge: DesktopBridge = {
    invoke<T = unknown>(cmd: string, args?: Record<string, unknown>): Promise<T> {
      panggilan.push(args === undefined ? { cmd } : { cmd, args });
      if (!(cmd in jawab)) return Promise.reject(new Error(`perintah tak dikenal: ${cmd}`));
      const nilai = jawab[cmd];
      if (nilai instanceof Error) return Promise.reject(nilai);
      const hasil = typeof nilai === "function" ? (nilai as (a?: unknown) => unknown)(args) : nilai;
      return Promise.resolve(hasil as T);
    },
  };
  return { bridge, panggilan };
}

/** Target event tiruan yang mencatat pendengar dan bisa mengirim detail. */
function targetPalsu() {
  const pendengar = new Map<string, Set<(event: Event) => void>>();
  const target: DictationEventTarget = {
    addEventListener(type, listener) {
      if (!pendengar.has(type)) pendengar.set(type, new Set());
      pendengar.get(type)!.add(listener);
    },
    removeEventListener(type, listener) {
      pendengar.get(type)?.delete(listener);
    },
  };
  return {
    target,
    jumlah: (type = NATIVE_DICTATION_EVENT) => pendengar.get(type)?.size ?? 0,
    kirim(detail: unknown, type = NATIVE_DICTATION_EVENT) {
      for (const l of [...(pendengar.get(type) ?? [])]) l({ detail } as unknown as Event);
    },
  };
}

const tunda = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

function rekam() {
  const hasil: [string, string][] = [];
  const galat: [string, string | undefined][] = [];
  let selesai = 0;
  return {
    hasil,
    galat,
    get selesai() {
      return selesai;
    },
    onResult: (final: string, interim: string) => void hasil.push([final, interim]),
    onError: (code: string, message?: string) => void galat.push([code, message]),
    onEnd: () => {
      selesai += 1;
    },
  };
}

/* ---------- Tes ---------- */

describe("parseNativeDictationStatus", () => {
  test("membaca balasan sah", () => {
    expect(parseNativeDictationStatus({ tersedia: true, onDevice: true, izin: "granted" })).toEqual({
      tersedia: true,
      onDevice: true,
      izin: "granted",
    });
  });

  test("izin tak dikenal menjadi undetermined; bentuk rusak menjadi undefined", () => {
    expect(parseNativeDictationStatus({ tersedia: false, onDevice: false, izin: "x" })?.izin).toBe(
      "undetermined",
    );
    expect(parseNativeDictationStatus(null)).toBeUndefined();
    expect(parseNativeDictationStatus({ tersedia: "ya", onDevice: true })).toBeUndefined();
    expect(parseNativeDictationStatus([true])).toBeUndefined();
  });
});

describe("parseNativeDictationDetail", () => {
  test("empat jenis event dikenali", () => {
    expect(parseNativeDictationDetail({ jenis: "sementara", teks: "ha", sesi: 1 })).toEqual({
      jenis: "sementara",
      teks: "ha",
      sesi: 1,
    });
    expect(parseNativeDictationDetail({ jenis: "final", teks: "halo" })).toEqual({
      jenis: "final",
      teks: "halo",
    });
    expect(parseNativeDictationDetail({ jenis: "galat", pesan: "x", sesi: 2 })).toEqual({
      jenis: "galat",
      pesan: "x",
      sesi: 2,
    });
    expect(parseNativeDictationDetail({ jenis: "selesai", sesi: 3 })).toEqual({ jenis: "selesai", sesi: 3 });
  });

  test("galat tanpa pesan memakai pesan umum; bentuk rusak diabaikan", () => {
    expect(parseNativeDictationDetail({ jenis: "galat" })).toEqual({
      jenis: "galat",
      pesan: "Dikte berhenti karena kesalahan.",
    });
    expect(parseNativeDictationDetail({ jenis: "final" })).toBeUndefined();
    expect(parseNativeDictationDetail({ jenis: "lain", teks: "x" })).toBeUndefined();
    expect(parseNativeDictationDetail("final")).toBeUndefined();
    expect(parseNativeDictationDetail({ jenis: "final", teks: "x", sesi: "1" })).toEqual({
      jenis: "final",
      teks: "x",
    });
  });
});

describe("detectNativeDictation", () => {
  test("true hanya bila dikte_status menjawab tersedia", async () => {
    const ya = jembatanPalsu({ dikte_status: { tersedia: true, onDevice: true, izin: "undetermined" } });
    expect(await detectNativeDictation(ya.bridge, "id-ID")).toBe(true);
    expect(ya.panggilan).toEqual([{ cmd: "dikte_status", args: { lang: "id-ID" } }]);

    const tidak = jembatanPalsu({ dikte_status: { tersedia: false, onDevice: false, izin: "granted" } });
    expect(await detectNativeDictation(tidak.bridge)).toBe(false);
  });

  test("tanpa jembatan, perintah tak dikenal (Tauri), atau balasan rusak berarti false", async () => {
    expect(await detectNativeDictation(undefined)).toBe(false);
    expect(await detectNativeDictation(jembatanPalsu({}).bridge)).toBe(false);
    expect(await detectNativeDictation(jembatanPalsu({ dikte_status: "ya" }).bridge)).toBe(false);
  });
});

describe("chooseDictationSource", () => {
  const ctor = class {} as unknown as SpeechRecognitionConstructor;
  const peramban: RecognitionHost = { webkitSpeechRecognition: ctor };

  test("native bila jembatan menjawab tersedia, walau Web Speech ada", async () => {
    const { bridge } = jembatanPalsu({ dikte_status: { tersedia: true, onDevice: true, izin: "granted" } });
    expect(await chooseDictationSource({ bridge, recognitionHost: peramban })).toBe("native");
    expect(await chooseDictationSource({ bridge, recognitionHost: undefined })).toBe("native");
  });

  test("Web Speech bila native tak tersedia atau tak ada jembatan", async () => {
    const tidak = jembatanPalsu({ dikte_status: { tersedia: false, onDevice: false, izin: "granted" } });
    expect(await chooseDictationSource({ bridge: tidak.bridge, recognitionHost: peramban })).toBe("web");
    expect(await chooseDictationSource({ bridge: jembatanPalsu({}).bridge, recognitionHost: peramban })).toBe(
      "web",
    );
    expect(await chooseDictationSource({ bridge: undefined, recognitionHost: peramban })).toBe("web");
  });

  test("null bila keduanya tidak ada", async () => {
    expect(await chooseDictationSource({ bridge: undefined, recognitionHost: {} })).toBeNull();
    expect(await chooseDictationSource({ bridge: jembatanPalsu({}).bridge, recognitionHost: null })).toBeNull();
  });
});

describe("createNativeDictation", () => {
  test("start memanggil dikte_mulai dengan bahasa dan menyusun hasil", async () => {
    const { bridge, panggilan } = jembatanPalsu({ dikte_mulai: { sesi: 5, locale: "id-ID" } });
    const ev = targetPalsu();
    const r = rekam();
    const c = createNativeDictation({ bridge, target: ev.target, lang: "id-ID", ...r });
    c.start();
    expect(ev.jumlah()).toBe(1);
    await tunda();
    expect(panggilan).toEqual([{ cmd: NATIVE_DICTATION_COMMANDS.start, args: { lang: "id-ID" } }]);

    ev.kirim({ jenis: "sementara", teks: "halo", sesi: 5 });
    ev.kirim({ jenis: "final", teks: "halo dunia", sesi: 5 });
    ev.kirim({ jenis: "sementara", teks: " apa ", sesi: 5 });
    ev.kirim({ jenis: "final", teks: "apa kabar", sesi: 5 });
    expect(r.hasil).toEqual([
      ["", "halo"],
      ["halo dunia", ""],
      ["halo dunia", "apa"],
      ["halo dunia apa kabar", ""],
    ]);
    ev.kirim({ jenis: "selesai", sesi: 5 });
    expect(r.selesai).toBe(1);
    expect(ev.jumlah()).toBe(0);
  });

  test("event sesi lain, tanpa sesi, atau sebelum balasan diabaikan", async () => {
    const { bridge } = jembatanPalsu({ dikte_mulai: { sesi: 2 } });
    const ev = targetPalsu();
    const r = rekam();
    createNativeDictation({ bridge, target: ev.target, lang: "id-ID", ...r }).start();
    // Balasan belum diproses: nomor sesi belum diketahui.
    ev.kirim({ jenis: "final", teks: "terlalu awal", sesi: 2 });
    await tunda();
    ev.kirim({ jenis: "final", teks: "sesi lama", sesi: 1 });
    ev.kirim({ jenis: "selesai", sesi: 1 });
    ev.kirim({ jenis: "final", teks: "tanpa sesi" });
    ev.kirim({ jenis: "aneh", sesi: 2 });
    expect(r.hasil).toEqual([]);
    expect(r.selesai).toBe(0);
    ev.kirim({ jenis: "final", teks: "benar", sesi: 2 });
    expect(r.hasil).toEqual([["benar", ""]]);
  });

  test("galat dari cangkang diteruskan dengan pesannya", async () => {
    const { bridge } = jembatanPalsu({ dikte_mulai: { sesi: 1 } });
    const ev = targetPalsu();
    const r = rekam();
    createNativeDictation({ bridge, target: ev.target, lang: "id-ID", ...r }).start();
    await tunda();
    ev.kirim({ jenis: "galat", pesan: "Dikte berhenti karena tidak ada suara selama 60 detik.", sesi: 1 });
    expect(r.galat).toEqual([[NATIVE_ERROR_CODE, "Dikte berhenti karena tidak ada suara selama 60 detik."]]);
    expect(r.selesai).toBe(0);
  });

  test("dikte_mulai ditolak: galat jelas lalu onEnd, pendengar dilepas", async () => {
    const pesan = "Pengenalan suara di perangkat untuk id-ID tidak tersedia di Mac ini.";
    const { bridge } = jembatanPalsu({ dikte_mulai: new Error(pesan) });
    const ev = targetPalsu();
    const r = rekam();
    createNativeDictation({ bridge, target: ev.target, lang: "id-ID", ...r }).start();
    await tunda();
    expect(r.galat).toEqual([[NATIVE_ERROR_CODE, pesan]]);
    expect(r.selesai).toBe(1);
    expect(ev.jumlah()).toBe(0);
  });

  test("balasan dikte_mulai tanpa sesi dianggap gagal", async () => {
    const { bridge } = jembatanPalsu({ dikte_mulai: null });
    const ev = targetPalsu();
    const r = rekam();
    createNativeDictation({ bridge, target: ev.target, lang: "en-US", ...r }).start();
    await tunda();
    expect(r.galat[0]?.[0]).toBe(NATIVE_ERROR_CODE);
    expect(r.selesai).toBe(1);
  });

  test("stop memanggil dikte_berhenti tetapi tetap menerima final terakhir", async () => {
    const { bridge, panggilan } = jembatanPalsu({ dikte_mulai: { sesi: 3 }, dikte_berhenti: null });
    const ev = targetPalsu();
    const r = rekam();
    const c = createNativeDictation({ bridge, target: ev.target, lang: "id-ID", ...r });
    c.start();
    await tunda();
    c.stop();
    expect(panggilan.map((p) => p.cmd)).toEqual(["dikte_mulai", "dikte_berhenti"]);
    ev.kirim({ jenis: "final", teks: "kata terakhir", sesi: 3 });
    ev.kirim({ jenis: "selesai", sesi: 3 });
    expect(r.hasil).toEqual([["kata terakhir", ""]]);
    expect(r.selesai).toBe(1);
  });

  test("abort melepas pendengar seketika dan tak memanggil onEnd", async () => {
    const { bridge, panggilan } = jembatanPalsu({ dikte_mulai: { sesi: 4 }, dikte_berhenti: null });
    const ev = targetPalsu();
    const r = rekam();
    const c = createNativeDictation({ bridge, target: ev.target, lang: "id-ID", ...r });
    c.start();
    await tunda();
    c.abort();
    expect(ev.jumlah()).toBe(0);
    expect(panggilan.map((p) => p.cmd)).toEqual(["dikte_mulai", "dikte_berhenti"]);
    ev.kirim({ jenis: "final", teks: "dibuang", sesi: 4 });
    ev.kirim({ jenis: "selesai", sesi: 4 });
    expect(r.hasil).toEqual([]);
    expect(r.selesai).toBe(0);
  });

  test("abort sebelum dikte_mulai menjawab menghentikan sesi yang baru dimulai", async () => {
    const { bridge, panggilan } = jembatanPalsu({ dikte_mulai: { sesi: 9 }, dikte_berhenti: null });
    const ev = targetPalsu();
    const r = rekam();
    const c = createNativeDictation({ bridge, target: ev.target, lang: "id-ID", ...r });
    c.start();
    c.abort();
    await tunda();
    await tunda();
    expect(panggilan.filter((p) => p.cmd === "dikte_berhenti").length).toBeGreaterThanOrEqual(1);
    expect(panggilan.at(-1)?.cmd).toBe("dikte_berhenti");
    expect(r.selesai).toBe(0);
  });

  test("selesai ganda hanya memanggil onEnd sekali", async () => {
    const { bridge } = jembatanPalsu({ dikte_mulai: { sesi: 1 } });
    const ev = targetPalsu();
    const r = rekam();
    createNativeDictation({ bridge, target: ev.target, lang: "id-ID", ...r }).start();
    await tunda();
    ev.kirim({ jenis: "selesai", sesi: 1 });
    ev.kirim({ jenis: "selesai", sesi: 1 });
    expect(r.selesai).toBe(1);
  });
});
