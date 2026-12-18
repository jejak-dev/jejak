import { describe, expect, test } from "bun:test";
import type { DesktopBridge } from "../src/client/lib/desktop";
import {
  CODE_BLOCK_SPEECH_TEXT,
  DEFAULT_SPEECH_LANG,
  NATIVE_SPEECH_COMMANDS,
  NATIVE_SPEECH_EVENT,
  chooseSpeechOutSource,
  cleanMarkdownForSpeech,
  createNativeSpeechOut,
  createSpeechOut,
  createWebSpeechOut,
  detectNativeSpeech,
  hasWebSpeechSynthesis,
  parseNativeSpeechDetail,
  parseNativeSpeechStatus,
  pickWebVoice,
  type SpeechEventTarget,
  type SpeechSynthesisHost,
  type SpeechSynthesisLike,
  type SpeechSynthesisUtteranceLike,
  type SpeechSynthesisVoiceLike,
} from "../src/client/lib/speech-out";

/* ---------- Tiruan ---------- */

interface Panggilan {
  cmd: string;
  args?: Record<string, unknown>;
}

function jembatanPalsu(
  jawab: Record<string, unknown | ((args?: Record<string, unknown>) => unknown)>,
) {
  const panggilan: Panggilan[] = [];
  const bridge: DesktopBridge = {
    invoke<T = unknown>(cmd: string, args?: Record<string, unknown>): Promise<T> {
      panggilan.push(args === undefined ? { cmd } : { cmd, args });
      if (!(cmd in jawab)) return Promise.reject(new Error(`perintah tak dikenal: ${cmd}`));
      const nilai = jawab[cmd];
      if (nilai instanceof Error) return Promise.reject(nilai);
      const hasil =
        typeof nilai === "function" ? (nilai as (a?: unknown) => unknown)(args) : nilai;
      return Promise.resolve(hasil as T);
    },
  };
  return { bridge, panggilan };
}

function targetPalsu() {
  const pendengar = new Map<string, Set<(event: Event) => void>>();
  const target: SpeechEventTarget = {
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
    jumlah: (type = NATIVE_SPEECH_EVENT) => pendengar.get(type)?.size ?? 0,
    kirim(detail: unknown, type = NATIVE_SPEECH_EVENT) {
      for (const l of [...(pendengar.get(type) ?? [])]) l({ detail } as unknown as Event);
    },
  };
}

class UtterancePalsu implements SpeechSynthesisUtteranceLike {
  readonly text: string;
  lang = "";
  voice: SpeechSynthesisVoiceLike | null = null;
  onstart: (() => void) | null = null;
  onend: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(text: string) {
    this.text = text;
  }
}

function webSynthPalsu(voices: readonly SpeechSynthesisVoiceLike[] = []) {
  const ucapan: UtterancePalsu[] = [];
  let cancelCount = 0;
  const speechSynthesis: SpeechSynthesisLike = {
    speak(u) {
      ucapan.push(u as UtterancePalsu);
    },
    cancel() {
      cancelCount += 1;
    },
    getVoices() {
      return voices;
    },
  };
  const host: SpeechSynthesisHost = {
    speechSynthesis,
    SpeechSynthesisUtterance: UtterancePalsu,
  };
  return {
    host,
    ucapan,
    get cancelCount() {
      return cancelCount;
    },
  };
}

/* ---------- Pembersih Markdown ---------- */

describe("cleanMarkdownForSpeech", () => {
  test("mengganti blok kode berpagar dengan (blok kode)", () => {
    const md = "Contoh:\n\n```ts\nconst x = 1;\nconsole.log(x);\n```\n\nSelesai.";
    expect(cleanMarkdownForSpeech(md)).toBe(`Contoh:\n${CODE_BLOCK_SPEECH_TEXT}\nSelesai.`);

    const tilde = "~~~bash\necho halo\n~~~";
    expect(cleanMarkdownForSpeech(tilde)).toBe(CODE_BLOCK_SPEECH_TEXT);
  });

  test("membacakan tautan sebagai teksnya saja tanpa URL", () => {
    const md =
      "Baca [dokumentasi Jejak](https://jejak.dev/docs) dan [**panduan cepat**](README.md).";
    expect(cleanMarkdownForSpeech(md)).toBe("Baca dokumentasi Jejak dan panduan cepat.");
  });

  test("tautan referensi dan tautan berkas lokal hanya membacakan labelnya", () => {
    const md = [
      "Lihat [arsitektur][ars] dan [`app.ts`](file:///tmp/app.ts#L1-L5).",
      "",
      "[ars]: https://example.com/arch",
    ].join("\n");
    expect(cleanMarkdownForSpeech(md)).toBe("Lihat arsitektur dan app.ts.");
  });

  test("menghilangkan simbol heading, tebal, miring, coret, dan kode inline", () => {
    const md = [
      "# Ringkasan",
      "",
      "Ini **tebal**, __tebal juga__, *miring*, _miring juga_, ***keduanya***, ~~lama~~, dan `bun test`.",
    ].join("\n");
    expect(cleanMarkdownForSpeech(md)).toBe(
      "Ringkasan\nIni tebal, tebal juga, miring, miring juga, keduanya, lama, dan bun test.",
    );
  });

  test("membersihkan kutipan, daftar, daftar tugas, garis, gambar, dan tabel", () => {
    const md = [
      "> Kutipan **penting**",
      "",
      "- Satu",
      "- Dua",
      "",
      "- [x] Tes lulus",
      "- [ ] Rilis",
      "",
      "---",
      "",
      "Gambar ![Diagram alur](alur.png) dan ![](kosong.png).",
      "",
      "| Komponen | Memori |",
      "| --- | --- |",
      "| Cangkang | 45 MB |",
      "| Server | 90 MB |",
    ].join("\n");
    expect(cleanMarkdownForSpeech(md)).toBe(
      [
        "Kutipan penting",
        "Satu",
        "Dua",
        "Tes lulus",
        "Rilis",
        "Gambar Diagram alur dan .",
        "Komponen, Memori",
        "Cangkang, 45 MB",
        "Server, 90 MB",
      ].join("\n"),
    );
  });

  test("tidak merusak snake_case, perkalian, simbol dalam kode inline, dan generik", () => {
    const md = "Jalankan `a * b` untuk `foo_bar_baz`, hitung 2 * 3 * 4, tipe Array<string>.";
    expect(cleanMarkdownForSpeech(md)).toBe(
      "Jalankan a * b untuk foo_bar_baz, hitung 2 * 3 * 4, tipe Array<string>.",
    );
  });

  test("teks kosong, hanya spasi, atau hanya garis menghasilkan string kosong", () => {
    expect(cleanMarkdownForSpeech("")).toBe("");
    expect(cleanMarkdownForSpeech("   \n\t  ")).toBe("");
    expect(cleanMarkdownForSpeech("---\n\n***")).toBe("");
    expect(cleanMarkdownForSpeech("[ref]: https://example.com")).toBe("");
  });
});

/* ---------- Parser & pemilihan sumber ---------- */

describe("parseNativeSpeechStatus & parseNativeSpeechDetail", () => {
  test("membaca balasan status sah dan menolak bentuk rusak", () => {
    expect(
      parseNativeSpeechStatus({ tersedia: true, suara: "Damayanti", kualitas: "default" }),
    ).toEqual({ tersedia: true, suara: "Damayanti", kualitas: "default" });
    expect(parseNativeSpeechStatus({ tersedia: true, suara: null, kualitas: null })).toEqual({
      tersedia: true,
    });
    expect(parseNativeSpeechStatus(null)).toBeUndefined();
    expect(parseNativeSpeechStatus({ tersedia: "ya" })).toBeUndefined();
  });

  test("membaca detail event mulai, selesai, batal dan mengabaikan bentuk rusak", () => {
    expect(parseNativeSpeechDetail({ jenis: "mulai", id: 1 })).toEqual({ jenis: "mulai", id: 1 });
    expect(parseNativeSpeechDetail({ jenis: "selesai", id: 2 })).toEqual({
      jenis: "selesai",
      id: 2,
    });
    expect(parseNativeSpeechDetail({ jenis: "batal", id: 3 })).toEqual({ jenis: "batal", id: 3 });
    expect(parseNativeSpeechDetail({ jenis: "selesai" })).toEqual({ jenis: "selesai" });
    expect(parseNativeSpeechDetail({ jenis: "lain", id: 1 })).toBeUndefined();
    expect(parseNativeSpeechDetail("mulai")).toBeUndefined();
  });
});

describe("detectNativeSpeech & chooseSpeechOutSource", () => {
  test("detectNativeSpeech true hanya bila bacakan_status menjawab tersedia", async () => {
    const ya = jembatanPalsu({
      bacakan_status: { tersedia: true, suara: "Damayanti", kualitas: "default" },
    });
    expect(await detectNativeSpeech(ya.bridge, "id-ID")).toBe(true);
    expect(ya.panggilan).toEqual([{ cmd: "bacakan_status", args: { lang: "id-ID" } }]);

    const tidak = jembatanPalsu({ bacakan_status: { tersedia: false } });
    expect(await detectNativeSpeech(tidak.bridge)).toBe(false);
    expect(await detectNativeSpeech(undefined)).toBe(false);
    expect(await detectNativeSpeech(jembatanPalsu({}).bridge)).toBe(false);
  });

  test("hasWebSpeechSynthesis mengecek speechSynthesis dan SpeechSynthesisUtterance", () => {
    const web = webSynthPalsu();
    expect(hasWebSpeechSynthesis(web.host)).toBe(true);
    expect(hasWebSpeechSynthesis({})).toBe(false);
    expect(hasWebSpeechSynthesis({ speechSynthesis: web.host.speechSynthesis })).toBe(false);
    expect(hasWebSpeechSynthesis(null)).toBe(false);
  });

  test("di cangkang memilih native walau speechSynthesis juga ada", async () => {
    const { bridge } = jembatanPalsu({ bacakan_status: { tersedia: true } });
    const web = webSynthPalsu();
    expect(await chooseSpeechOutSource({ bridge, synthesisHost: web.host })).toBe("native");
    expect(await chooseSpeechOutSource({ bridge, synthesisHost: undefined })).toBe("native");
  });

  test("di luar cangkang atau jembatan tanpa Bacakan memakai web speechSynthesis", async () => {
    const web = webSynthPalsu();
    expect(await chooseSpeechOutSource({ bridge: undefined, synthesisHost: web.host })).toBe("web");
    expect(
      await chooseSpeechOutSource({ bridge: jembatanPalsu({}).bridge, synthesisHost: web.host }),
    ).toBe("web");
    const nonaktif = jembatanPalsu({ bacakan_status: { tersedia: false } });
    expect(await chooseSpeechOutSource({ bridge: nonaktif.bridge, synthesisHost: web.host })).toBe(
      "web",
    );
  });

  test("mengembalikan null bila native dan speechSynthesis keduanya tidak ada", async () => {
    expect(await chooseSpeechOutSource({ bridge: undefined, synthesisHost: {} })).toBeNull();
    expect(
      await chooseSpeechOutSource({ bridge: jembatanPalsu({}).bridge, synthesisHost: null }),
    ).toBeNull();
  });
});

describe("pickWebVoice", () => {
  const voices: SpeechSynthesisVoiceLike[] = [
    { name: "Samantha", lang: "en-US", localService: true },
    { name: "Damayanti Remote", lang: "id-ID", localService: false },
    { name: "Damayanti Local", lang: "id-ID", localService: true },
    { name: "Indonesia Umum", lang: "id", localService: true },
  ];

  test("memilih locale sama dan localService lebih dulu", () => {
    expect(pickWebVoice(voices, "id-ID")?.name).toBe("Damayanti Local");
    expect(pickWebVoice(voices, "id_id")?.name).toBe("Damayanti Local");
    expect(pickWebVoice(voices, "en-GB")?.name).toBe("Samantha");
    expect(pickWebVoice(voices, "ja-JP")).toBeNull();
  });
});

/* ---------- Pengendali native ---------- */

describe("createNativeSpeechOut", () => {
  test("membersihkan Markdown sebelum memanggil bacakan dan melacak event mulai/selesai", async () => {
    const { bridge, panggilan } = jembatanPalsu({ bacakan: { id: 7, suara: "Damayanti" } });
    const ev = targetPalsu();
    const player = createNativeSpeechOut({ bridge, target: ev.target });
    const log: string[] = [];

    const ok = await player.speak("Halo **[Jejak](https://jejak.dev)**\n\n```js\n1\n```", {
      onStart: () => void log.push("mulai"),
      onEnd: () => void log.push("selesai"),
      onCancel: () => void log.push("batal"),
    });
    expect(ok).toBe(true);
    expect(panggilan).toEqual([
      {
        cmd: NATIVE_SPEECH_COMMANDS.speak,
        args: { teks: "Halo Jejak\n(blok kode)", lang: DEFAULT_SPEECH_LANG },
      },
    ]);

    // Event id lain diabaikan.
    ev.kirim({ jenis: "selesai", id: 99 });
    expect(log).toEqual([]);

    ev.kirim({ jenis: "mulai", id: 7 });
    ev.kirim({ jenis: "selesai", id: 7 });
    expect(log).toEqual(["mulai", "selesai"]);

    player.dispose();
    expect(ev.jumlah()).toBe(0);
  });

  test("ucapan baru membatalkan ucapan lama dan stop memanggil bacakan_berhenti", async () => {
    let nextId = 1;
    const { bridge, panggilan } = jembatanPalsu({
      bacakan: () => ({ id: nextId++, suara: "Damayanti" }),
      bacakan_berhenti: null,
    });
    const ev = targetPalsu();
    const player = createNativeSpeechOut({ bridge, target: ev.target });
    const log: string[] = [];

    await player.speak("Pertama", {
      onCancel: () => void log.push("batal-1"),
      onEnd: () => void log.push("selesai-1"),
    });
    await player.speak("Kedua", {
      onCancel: () => void log.push("batal-2"),
      onEnd: () => void log.push("selesai-2"),
    });
    // Event batal terlambat dari ucapan pertama tidak memicu callback lagi.
    ev.kirim({ jenis: "batal", id: 1 });
    expect(log).toEqual(["batal-1"]);

    player.stop();
    expect(log).toEqual(["batal-1", "batal-2"]);
    expect(panggilan.at(-1)).toEqual({ cmd: NATIVE_SPEECH_COMMANDS.stop });
  });

  test("teks kosong setelah dibersihkan tidak memanggil jembatan", async () => {
    const { bridge, panggilan } = jembatanPalsu({ bacakan: { id: 1 } });
    const ev = targetPalsu();
    const player = createNativeSpeechOut({ bridge, target: ev.target });
    expect(await player.speak("   \n---\n   ")).toBe(false);
    expect(panggilan).toEqual([]);
  });

  test("galat jembatan dilaporkan lewat onError", async () => {
    const { bridge } = jembatanPalsu({ bacakan: new Error("suara gagal") });
    const ev = targetPalsu();
    const player = createNativeSpeechOut({ bridge, target: ev.target });
    const galat: string[] = [];
    expect(await player.speak("Halo", { onError: (m) => void galat.push(m) })).toBe(false);
    expect(galat).toEqual(["suara gagal"]);
  });

  test("stop saat bacakan belum selesai menjawab tetap menghentikan ucapan yang terlambat mulai", async () => {
    let resolveSpeak!: (value: unknown) => void;
    const panggilan: Panggilan[] = [];
    const bridge: DesktopBridge = {
      invoke<T = unknown>(cmd: string, args?: Record<string, unknown>): Promise<T> {
        panggilan.push(args === undefined ? { cmd } : { cmd, args });
        if (cmd === NATIVE_SPEECH_COMMANDS.speak) {
          return new Promise<T>((resolve) => {
            resolveSpeak = resolve as (value: unknown) => void;
          });
        }
        return Promise.resolve(null as T);
      },
    };
    const ev = targetPalsu();
    const player = createNativeSpeechOut({ bridge, target: ev.target });
    const janji = player.speak("Halo");
    player.stop();
    resolveSpeak({ id: 4 });
    expect(await janji).toBe(false);
    expect(panggilan.filter((p) => p.cmd === NATIVE_SPEECH_COMMANDS.stop)).toHaveLength(2);
  });
});

/* ---------- Pengendali Web Speech ---------- */

describe("createWebSpeechOut & createSpeechOut", () => {
  test("membacakan teks bersih lewat speechSynthesis dan memilih suara", async () => {
    const web = webSynthPalsu([{ name: "Damayanti", lang: "id-ID", localService: true }]);
    const player = createWebSpeechOut({ host: web.host });
    const log: string[] = [];

    const ok = await player.speak("# Judul\n\n[Klik](https://a.test)", {
      onStart: () => void log.push("mulai"),
      onEnd: () => void log.push("selesai"),
    });
    expect(ok).toBe(true);
    expect(web.ucapan).toHaveLength(1);
    expect(web.ucapan[0]?.text).toBe("Judul\nKlik");
    expect(web.ucapan[0]?.lang).toBe(DEFAULT_SPEECH_LANG);
    expect(web.ucapan[0]?.voice?.name).toBe("Damayanti");

    web.ucapan[0]?.onstart?.();
    web.ucapan[0]?.onend?.();
    expect(log).toEqual(["mulai", "selesai"]);
  });

  test("ucapan baru memanggil cancel dan callback ucapan lama diabaikan", async () => {
    const web = webSynthPalsu();
    const player = createWebSpeechOut({ host: web.host });
    const log: string[] = [];

    await player.speak("Satu", {
      onCancel: () => void log.push("batal-1"),
      onEnd: () => void log.push("selesai-1"),
    });
    await player.speak("Dua", {
      onEnd: () => void log.push("selesai-2"),
    });
    // Callback onend terlambat dari ucapan 1 tidak mengganggu ucapan 2.
    web.ucapan[0]?.onend?.();
    expect(log).toEqual(["batal-1"]);
    web.ucapan[1]?.onend?.();
    expect(log).toEqual(["batal-1", "selesai-2"]);
    expect(web.cancelCount).toBe(2);
  });

  test("createSpeechOut memilih pengendali sesuai sumber atau undefined", () => {
    const { bridge } = jembatanPalsu({});
    const ev = targetPalsu();
    const web = webSynthPalsu();

    expect(
      createSpeechOut({ source: "native", bridge, target: ev.target, synthesisHost: web.host })
        ?.source,
    ).toBe("native");
    expect(
      createSpeechOut({ source: "web", bridge: undefined, target: undefined, synthesisHost: web.host })
        ?.source,
    ).toBe("web");
    expect(
      createSpeechOut({ source: null, bridge, target: ev.target, synthesisHost: web.host }),
    ).toBeUndefined();
  });
});
