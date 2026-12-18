import { describe, expect, test } from "bun:test";
import { createApiClient, ApiError } from "../src/client/lib/api";
import type { DictationController, DictationHandlers } from "../src/client/lib/dictation";
import type { SpeakOptions, SpeechOutPlayer } from "../src/client/lib/speech-out";
import {
  VOICE_MAX_HISTORY_TURNS,
  VOICE_SETTLE_MS,
  VOICE_SILENCE_NOTICE,
  VOICE_SILENCE_TIMEOUT_MS,
  createVoiceModeMachine,
  describeAnsweredBy,
  type AskNaratorParams,
  type VoiceModeTimers,
} from "../src/client/lib/voice-mode";

/* ---------- Tiruan deterministik ---------- */

class FakeClock implements VoiceModeTimers {
  private now = 0;
  private nextId = 1;
  private tasks = new Map<number, { at: number; fn: () => void }>();

  setTimeout(fn: () => void, ms: number): unknown {
    const id = this.nextId++;
    this.tasks.set(id, { at: this.now + ms, fn });
    return id;
  }

  clearTimeout(handle: unknown): void {
    this.tasks.delete(handle as number);
  }

  advance(ms: number): void {
    const target = this.now + ms;
    for (;;) {
      let earliestId: number | undefined;
      let earliestAt = Infinity;
      for (const [id, task] of this.tasks) {
        if (task.at <= target && task.at < earliestAt) {
          earliestAt = task.at;
          earliestId = id;
        }
      }
      if (earliestId === undefined) break;
      const task = this.tasks.get(earliestId)!;
      this.tasks.delete(earliestId);
      this.now = task.at;
      task.fn();
    }
    this.now = target;
  }
}

interface FakeDictationInstance {
  handlers: DictationHandlers;
  started: boolean;
  stopped: boolean;
  aborted: boolean;
  ended: boolean;
  readonly running: boolean;
  emitEnd(): void;
}

function fakeDictationFactory() {
  const instances: FakeDictationInstance[] = [];
  const create = (handlers: DictationHandlers): DictationController => {
    const inst: FakeDictationInstance = {
      handlers,
      started: false,
      stopped: false,
      aborted: false,
      ended: false,
      get running() {
        return this.started && !this.stopped && !this.aborted && !this.ended;
      },
      emitEnd() {
        this.ended = true;
        this.handlers.onEnd();
      },
    };
    instances.push(inst);
    return {
      start() {
        inst.started = true;
      },
      stop() {
        inst.stopped = true;
      },
      abort() {
        inst.aborted = true;
      },
    };
  };
  return {
    create,
    instances,
    get latest(): FakeDictationInstance {
      const last = instances[instances.length - 1];
      if (last === undefined) throw new Error("belum ada dikte");
      return last;
    },
    anyRunning(): boolean {
      return instances.some((item) => item.running);
    },
  };
}

interface FakeSpeakCall {
  text: string;
  options?: SpeakOptions;
}

function fakeSpeechOut(options: { startResult?: boolean } = {}) {
  const calls: FakeSpeakCall[] = [];
  let stopCount = 0;
  let speaking = false;
  const player: Pick<SpeechOutPlayer, "speak" | "stop"> = {
    async speak(text: string, opts?: SpeakOptions): Promise<boolean> {
      calls.push({ text, options: opts });
      if (options.startResult === false) return false;
      speaking = true;
      return true;
    },
    stop(): void {
      stopCount += 1;
      const prev = calls[calls.length - 1];
      const wasSpeaking = speaking;
      speaking = false;
      if (wasSpeaking) prev?.options?.onCancel?.();
    },
  };
  return {
    player,
    calls,
    get stopCount() {
      return stopCount;
    },
    get speaking() {
      return speaking;
    },
    finishCurrent(): void {
      speaking = false;
      calls[calls.length - 1]?.options?.onEnd?.();
    },
    failCurrent(message: string): void {
      speaking = false;
      calls[calls.length - 1]?.options?.onError?.(message);
    },
  };
}

interface PendingNarator {
  params: AskNaratorParams;
  resolve: (value: { answer: string }) => void;
  reject: (reason: unknown) => void;
}

function fakeNarator() {
  const calls: PendingNarator[] = [];
  const ask = (params: AskNaratorParams): Promise<{ answer: string }> =>
    new Promise((resolve, reject) => {
      calls.push({ params, resolve, reject });
    });
  return {
    ask,
    calls,
    get latest(): PendingNarator {
      const last = calls[calls.length - 1];
      if (last === undefined) throw new Error("belum ada panggilan narator");
      return last;
    },
  };
}

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

describe("createVoiceModeMachine", () => {
  test("alur lengkap mendengar -> berpikir -> berbicara -> mendengar dengan mikrofon mati saat berpikir dan berbicara", async () => {
    const clock = new FakeClock();
    const dict = fakeDictationFactory();
    const narator = fakeNarator();
    const speech = fakeSpeechOut();
    const phases: string[] = [];

    const machine = createVoiceModeMachine({
      createDictation: dict.create,
      askNarator: narator.ask,
      speechOut: speech.player,
      timers: clock,
    });
    machine.subscribe(() => {
      const snap = machine.snapshot();
      if (phases[phases.length - 1] !== snap.phase) phases.push(snap.phase);
    });

    // 1. Mulai -> mendengar
    machine.tapButton();
    expect(machine.snapshot().phase).toBe("mendengar");
    expect(machine.snapshot().active).toBe(true);
    expect(dict.anyRunning()).toBe(true);

    // 2. Hasil final -> langsung berpikir, mikrofon dimatikan
    dict.latest.handlers.onResult("Progresnya gimana?", "");
    expect(machine.snapshot().phase).toBe("berpikir");
    expect(machine.snapshot().transcript).toBe("Progresnya gimana?");
    expect(dict.anyRunning()).toBe(false);
    expect(narator.calls).toHaveLength(1);
    expect(narator.latest.params.pertanyaan).toBe("Progresnya gimana?");
    expect(narator.latest.params.riwayat).toEqual([]);

    // 3. Delta mengalir saat berpikir, lalu selesai -> berbicara (mikrofon tetap mati!)
    narator.latest.params.onDelta("Ada dua ");
    expect(machine.snapshot().answer).toBe("Ada dua ");
    narator.latest.params.onDelta("sesi berjalan.");
    expect(machine.snapshot().answer).toBe("Ada dua sesi berjalan.");

    narator.latest.resolve({ answer: "Ada dua sesi berjalan." });
    await flush();

    expect(machine.snapshot().phase).toBe("berbicara");
    expect(dict.anyRunning()).toBe(false);
    expect(speech.calls).toHaveLength(1);
    expect(speech.calls[0]?.text).toBe("Ada dua sesi berjalan.");
    expect(machine.snapshot().history).toEqual([
      { peran: "pengguna", teks: "Progresnya gimana?" },
      { peran: "narator", teks: "Ada dua sesi berjalan." },
    ]);

    // 4. Bacakan selesai -> otomatis kembali mendengar untuk giliran berikutnya
    speech.finishCurrent();
    expect(machine.snapshot().phase).toBe("mendengar");
    expect(dict.instances).toHaveLength(2);
    expect(dict.anyRunning()).toBe(true);

    // 5. Giliran kedua menerima riwayat giliran pertama
    dict.latest.handlers.onResult("Ada yang nunggu izin?", "");
    expect(narator.calls).toHaveLength(2);
    expect(narator.latest.params.riwayat).toEqual([
      { peran: "pengguna", teks: "Progresnya gimana?" },
      { peran: "narator", teks: "Ada dua sesi berjalan." },
    ]);

    expect(phases).toEqual(["mendengar", "berpikir", "berbicara", "mendengar", "berpikir"]);
    machine.dispose();
  });

  test("hasil sementara dianggap selesai setelah 1,5 detik tanpa perubahan transkrip", () => {
    const clock = new FakeClock();
    const dict = fakeDictationFactory();
    const narator = fakeNarator();
    const speech = fakeSpeechOut();

    const machine = createVoiceModeMachine({
      createDictation: dict.create,
      askNarator: narator.ask,
      speechOut: speech.player,
      timers: clock,
    });

    machine.start();
    dict.latest.handlers.onResult("", "Sesi erp-kis");
    clock.advance(1_000);
    expect(machine.snapshot().phase).toBe("mendengar");

    // Transkrip berubah -> jeda 1,5 detik dihitung ulang.
    dict.latest.handlers.onResult("", "Sesi erp-kis lagi ngapain");
    clock.advance(1_000);
    expect(machine.snapshot().phase).toBe("mendengar");

    // Callback berulang dengan teks yang sama tidak menunda timer 1,5 detik.
    dict.latest.handlers.onResult("", "Sesi erp-kis lagi ngapain");
    clock.advance(VOICE_SETTLE_MS - 1_000);
    expect(machine.snapshot().phase).toBe("berpikir");
    expect(narator.latest.params.pertanyaan).toBe("Sesi erp-kis lagi ngapain");
    expect(dict.anyRunning()).toBe(false);

    machine.dispose();
  });

  test("transkrip kosong tetap mendengar, dan diam 30 detik menghentikan mode suara dengan pesan singkat", () => {
    const clock = new FakeClock();
    const dict = fakeDictationFactory();
    const narator = fakeNarator();
    const speech = fakeSpeechOut();

    const machine = createVoiceModeMachine({
      createDictation: dict.create,
      askNarator: narator.ask,
      speechOut: speech.player,
      timers: clock,
    });

    machine.start();
    // Transkrip kosong dan no-speech tidak menghentikan mendengar.
    dict.latest.handlers.onResult("", "   ");
    dict.latest.handlers.onError("no-speech");
    dict.latest.emitEnd();
    expect(machine.snapshot().phase).toBe("mendengar");
    expect(dict.instances).toHaveLength(2);
    expect(narator.calls).toHaveLength(0);

    clock.advance(VOICE_SILENCE_TIMEOUT_MS - 1);
    expect(machine.snapshot().phase).toBe("mendengar");

    clock.advance(1);
    expect(machine.snapshot().phase).toBe("diam");
    expect(machine.snapshot().active).toBe(false);
    expect(machine.snapshot().notice).toBe(VOICE_SILENCE_NOTICE);
    expect(dict.anyRunning()).toBe(false);

    machine.dispose();
  });

  test("mengetuk tombol saat narator berbicara memotong ucapan dan langsung kembali mendengar", async () => {
    const clock = new FakeClock();
    const dict = fakeDictationFactory();
    const narator = fakeNarator();
    const speech = fakeSpeechOut();

    const machine = createVoiceModeMachine({
      createDictation: dict.create,
      askNarator: narator.ask,
      speechOut: speech.player,
      timers: clock,
    });

    machine.tapButton();
    dict.latest.handlers.onResult("Halo", "");
    narator.latest.resolve({ answer: "Halo, semua sesi berjalan lancar." });
    await flush();
    expect(machine.snapshot().phase).toBe("berbicara");
    expect(dict.anyRunning()).toBe(false);

    // Ketuk tombol saat berbicara -> potong ucapan, langsung dengar lagi!
    machine.tapButton();
    expect(speech.stopCount).toBe(1);
    expect(machine.snapshot().phase).toBe("mendengar");
    expect(dict.instances).toHaveLength(2);
    expect(dict.anyRunning()).toBe(true);

    // Ketuk tombol saat mendengar -> berhenti rapi.
    machine.tapButton();
    expect(machine.snapshot().phase).toBe("diam");
    expect(dict.anyRunning()).toBe(false);

    machine.dispose();
  });

  test("menghentikan saat berpikir membatalkan sinyal narator", () => {
    const clock = new FakeClock();
    const dict = fakeDictationFactory();
    const narator = fakeNarator();
    const speech = fakeSpeechOut();

    const machine = createVoiceModeMachine({
      createDictation: dict.create,
      askNarator: narator.ask,
      speechOut: speech.player,
      timers: clock,
    });

    machine.start();
    dict.latest.handlers.onResult("Cek semua sesi", "");
    expect(machine.snapshot().phase).toBe("berpikir");
    expect(narator.latest.params.signal.aborted).toBe(false);

    machine.stop();
    expect(machine.snapshot().phase).toBe("diam");
    expect(narator.latest.params.signal.aborted).toBe(true);

    machine.dispose();
  });

  test("galat dikte, narator, dan bacakan menampilkan pesan singkat lalu keluar dengan rapi", async () => {
    const clock = new FakeClock();

    // 1. Galat dikte
    const dict1 = fakeDictationFactory();
    const m1 = createVoiceModeMachine({
      createDictation: dict1.create,
      askNarator: fakeNarator().ask,
      speechOut: fakeSpeechOut().player,
      timers: clock,
    });
    m1.start();
    dict1.latest.handlers.onError("not-allowed");
    expect(m1.snapshot().phase).toBe("diam");
    expect(m1.snapshot().notice).toContain("Izin mikrofon ditolak");

    // 2. Galat narator
    const dict2 = fakeDictationFactory();
    const narator2 = fakeNarator();
    const m2 = createVoiceModeMachine({
      createDictation: dict2.create,
      askNarator: narator2.ask,
      speechOut: fakeSpeechOut().player,
      timers: clock,
    });
    m2.start();
    dict2.latest.handlers.onResult("Gimana?", "");
    narator2.latest.reject(new Error("kuota habis"));
    await flush();
    expect(m2.snapshot().phase).toBe("diam");
    expect(m2.snapshot().notice).toBe("kuota habis");

    // 3. Galat bacakan
    const dict3 = fakeDictationFactory();
    const narator3 = fakeNarator();
    const speech3 = fakeSpeechOut();
    const m3 = createVoiceModeMachine({
      createDictation: dict3.create,
      askNarator: narator3.ask,
      speechOut: speech3.player,
      timers: clock,
    });
    m3.start();
    dict3.latest.handlers.onResult("Status?", "");
    narator3.latest.resolve({ answer: "Semua aman." });
    await flush();
    expect(m3.snapshot().phase).toBe("berbicara");
    speech3.failCurrent("Suara tidak tersedia.");
    expect(m3.snapshot().phase).toBe("diam");
    expect(m3.snapshot().notice).toBe("Suara tidak tersedia.");
  });

  test("riwayat percakapan di memori dibatasi 10 giliran terakhir", async () => {
    const clock = new FakeClock();
    const dict = fakeDictationFactory();
    const narator = fakeNarator();
    const speech = fakeSpeechOut();

    const machine = createVoiceModeMachine({
      createDictation: dict.create,
      askNarator: narator.ask,
      speechOut: speech.player,
      timers: clock,
    });

    machine.start();
    for (let i = 1; i <= 7; i += 1) {
      dict.latest.handlers.onResult(`Tanya ${i}`, "");
      narator.latest.resolve({ answer: `Jawab ${i}` });
      await flush();
      speech.finishCurrent();
    }

    const hist = machine.snapshot().history;
    expect(hist).toHaveLength(VOICE_MAX_HISTORY_TURNS);
    expect(hist[0]).toEqual({ peran: "pengguna", teks: "Tanya 3" });
    expect(hist[9]).toEqual({ peran: "narator", teks: "Jawab 7" });

    machine.dispose();
  });
});

describe("describeAnsweredBy", () => {
  test("menggabungkan profil dan model, atau kosong bila server tak mengirimnya", () => {
    expect(describeAnsweredBy({ answer: "x", profil: "kenari-id", model: "deepseek-v4-1-flash" })).toBe(
      "kenari-id · deepseek-v4-1-flash",
    );
    expect(describeAnsweredBy({ answer: "x", profil: "poly-ai" })).toBe("poly-ai");
    expect(describeAnsweredBy({ answer: "x", profil: " " })).toBeUndefined();
    expect(describeAnsweredBy({ answer: "x" })).toBeUndefined();
  });
});

describe("api.streamNarator profil dan model", () => {
  test("membawa profil dan model dari baris done, dan mengirim sesiId", async () => {
    const encoder = new TextEncoder();
    const bodies: string[] = [];
    const api = createApiClient({
      baseUrl: "http://127.0.0.1:3000",
      fetch: (async (_url: RequestInfo | URL, init?: RequestInit) => {
        bodies.push(String(init?.body ?? ""));
        return new Response(
          new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(
                encoder.encode(
                  '{"type":"done","answer":"Aman.","profil":"kenari-id","model":"deepseek-v4-1-flash"}\n',
                ),
              );
              controller.close();
            },
          }),
          { status: 200, headers: { "content-type": "application/x-ndjson" } },
        );
      }) as unknown as typeof fetch,
    });
    const result = await api.streamNarator({ pertanyaan: "Halo", sesiId: "s_buka" }, () => {});
    expect(result).toEqual({ answer: "Aman.", profil: "kenari-id", model: "deepseek-v4-1-flash" });
    expect(JSON.parse(bodies[0]!)).toEqual({ pertanyaan: "Halo", sesiId: "s_buka" });
  });
});

describe("api.streamNarator", () => {
  test("mengalirkan delta dan mengembalikan jawaban akhir dari NDJSON", async () => {
    const receivedBody: string[] = [];
    const encoder = new TextEncoder();
    const api = createApiClient({
      baseUrl: "http://127.0.0.1:3000",
      fetch: (async (_url: RequestInfo | URL, init?: RequestInit) => {
        receivedBody.push(String(init?.body ?? ""));
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(encoder.encode('\n{"type":"delta","text":"Halo "}\n'));
            controller.enqueue(encoder.encode('{"type":"delta","text":"dunia."}\n'));
            controller.enqueue(encoder.encode('{"type":"done","answer":"Halo dunia."}\n'));
            controller.close();
          },
        });
        return new Response(stream, {
          status: 200,
          headers: { "content-type": "application/x-ndjson" },
        });
      }) as unknown as typeof fetch,
    });

    const deltas: string[] = [];
    const result = await api.streamNarator(
      {
        pertanyaan: "Progresnya?",
        riwayat: [{ peran: "pengguna", teks: "Sebelumnya" }],
      },
      (text) => deltas.push(text),
    );

    expect(deltas).toEqual(["Halo ", "dunia."]);
    expect(result).toEqual({ answer: "Halo dunia." });
    expect(JSON.parse(receivedBody[0]!)).toEqual({
      pertanyaan: "Progresnya?",
      riwayat: [{ peran: "pengguna", teks: "Sebelumnya" }],
    });
  });

  test("melempar ApiError saat server mengirim baris error atau status gagal", async () => {
    const encoder = new TextEncoder();
    const apiErr = createApiClient({
      baseUrl: "http://127.0.0.1:3000",
      fetch: (async () =>
        new Response(
          new ReadableStream<Uint8Array>({
            start(c) {
              c.enqueue(encoder.encode('{"type":"error","message":"model gagal"}\n'));
              c.close();
            },
          }),
          { status: 200 },
        )) as unknown as typeof fetch,
    });

    await expect(apiErr.streamNarator({ pertanyaan: "Halo" }, () => {})).rejects.toThrow(
      "model gagal",
    );

    let unauthorizedCalled = false;
    const api401 = createApiClient({
      baseUrl: "http://127.0.0.1:3000",
      onUnauthorized: () => {
        unauthorizedCalled = true;
      },
      fetch: (async () =>
        new Response(JSON.stringify({ error: "perlu login" }), { status: 401 })) as unknown as typeof fetch,
    });

    try {
      await api401.streamNarator({ pertanyaan: "Halo" }, () => {});
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(ApiError);
      expect((err as ApiError).status).toBe(401);
      expect(unauthorizedCalled).toBe(true);
    }
  });
});
