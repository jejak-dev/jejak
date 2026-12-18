/**
 * Mesin keadaan murni untuk mode suara narator ("Bicara dengan Jejak").
 *
 * Alur utama: `mendengar → berpikir → berbicara → mendengar …`
 *
 * - Mendengar memakai adaptor dikte yang disuntikkan (native di cangkang,
 *   Web Speech di luar cangkang).
 * - Ucapan selesai bila ada hasil final (tanpa interim menyusul), atau tidak
 *   ada perubahan transkrip selama 1,5 detik setelah ada teks.
 * - Transkrip kosong tetap mendengar; diam 30 detik menghentikan mode suara
 *   dengan pesan singkat.
 * - Mikrofon selalu mati selama `berpikir` dan `berbicara`.
 * - Mengetuk tombol saat `berbicara` memotong ucapan dan langsung mendengar.
 * - Galat dikte, narator, atau bacakan menampilkan pesan singkat lalu keluar
 *   dari mode suara dengan rapi.
 * - Riwayat percakapan hanya disimpan di memori halaman (maks 10 giliran).
 */
import {
  describeError,
  joinText,
  type DictationController,
  type DictationHandlers,
} from "./dictation";
import { DEFAULT_SPEECH_LANG, type SpeechOutPlayer } from "./speech-out";

/** Jeda tanpa perubahan transkrip sebelum ucapan dianggap selesai (ms). */
export const VOICE_SETTLE_MS = 1_500;

/** Batas waktu diam tanpa suara sebelum mode suara berhenti sendiri (ms). */
export const VOICE_SILENCE_TIMEOUT_MS = 30_000;

/** Jumlah maksimum giliran riwayat percakapan yang disimpan di memori halaman. */
export const VOICE_MAX_HISTORY_TURNS = 10;

/** Pesan saat diam 30 detik tanpa ucapan. */
export const VOICE_SILENCE_NOTICE = "Tidak ada suara selama 30 detik. Mode suara berhenti.";

export type VoiceModePhase = "diam" | "mendengar" | "berpikir" | "berbicara";

export const VOICE_PHASE_LABELS: Record<VoiceModePhase, string> = {
  diam: "",
  mendengar: "Mendengarkan…",
  berpikir: "Berpikir…",
  berbicara: "Berbicara…",
};

export interface VoiceModeTurn {
  peran: "pengguna" | "narator";
  teks: string;
}

/** Jawaban narator beserta profil dan model yang menjawab (bila server mengirimnya). */
export interface NaratorAnswer {
  answer: string;
  profil?: string;
  model?: string;
}

/** Label "profil · model" untuk panel; `undefined` bila server tidak mengirimnya. */
export function describeAnsweredBy(result: NaratorAnswer): string | undefined {
  const parts = [result.profil, result.model].filter(
    (part): part is string => part !== undefined && part.trim() !== "",
  );
  return parts.length === 0 ? undefined : parts.join(" · ");
}

export interface VoiceModeSnapshot {
  /** Mode suara sedang aktif (bukan `"diam"`). */
  active: boolean;
  phase: VoiceModePhase;
  /** Transkrip ucapan pengguna terakhir (atau yang sedang terdengar). */
  transcript: string;
  /** Jawaban narator terbaru (mengalir saat berpikir, penuh saat berbicara). */
  answer: string;
  /** Profil dan model yang menjawab terakhir, mis. "kenari-id · deepseek-v4-1-flash". */
  answeredBy?: string;
  /** Pesan singkat (mis. galat atau diam 30 detik). */
  notice?: string;
  /** Riwayat percakapan mode suara di memori halaman. */
  history: readonly VoiceModeTurn[];
}

export interface VoiceModeTimers {
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

export interface AskNaratorParams {
  pertanyaan: string;
  riwayat: readonly VoiceModeTurn[];
  onDelta: (text: string) => void;
  signal: AbortSignal;
}

export interface VoiceModeDeps {
  /** Buat pengendali dikte baru untuk satu giliran mendengar. */
  createDictation: (handlers: DictationHandlers) => DictationController;
  /** Panggil endpoint `/api/narator/stream` dan alirkan potongan jawabannya. */
  askNarator: (params: AskNaratorParams) => Promise<NaratorAnswer>;
  /** Pengendali bacakan (`speech-out`). */
  speechOut: Pick<SpeechOutPlayer, "speak" | "stop">;
  /** Bahasa untuk bacakan; default `id-ID`. */
  lang?: () => string;
  /** Pengatur waktu (bisa ditiru di tes). */
  timers?: VoiceModeTimers;
  /** Jeda selesai ucapan setelah teks berhenti berubah (ms); default 1.500. */
  settleMs?: number;
  /** Batas diam sebelum berhenti sendiri (ms); default 30.000. */
  silenceTimeoutMs?: number;
  /** Maksimum giliran riwayat di memori; default 10. */
  maxHistoryTurns?: number;
}

export interface VoiceModeMachine {
  snapshot(): VoiceModeSnapshot;
  subscribe(listener: () => void): () => void;
  /** Mulai mode suara (atau potong ucapan bila sedang berbicara). */
  start(): void;
  /** Aksi tombol gelombang: mulai saat diam, potong saat berbicara, hentikan selain itu. */
  tapButton(): void;
  /** Potong ucapan narator dan langsung kembali mendengar. */
  interruptSpeaking(): void;
  /** Hentikan mode suara dengan rapi. */
  stop(): void;
  /** Tutup pesan singkat yang tersisa setelah berhenti. */
  dismissNotice(): void;
  /** Hapus riwayat percakapan di memori. */
  clearHistory(): void;
  /** Lepas sumber daya saat tidak lagi dipakai. */
  dispose(): void;
}

const DEFAULT_TIMERS: VoiceModeTimers = {
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

function shortError(caught: unknown, fallback: string): string {
  if (caught instanceof Error && caught.message.trim() !== "") return caught.message.trim();
  if (typeof caught === "string" && caught.trim() !== "") return caught.trim();
  return fallback;
}

export function createVoiceModeMachine(deps: VoiceModeDeps): VoiceModeMachine {
  const timers = deps.timers ?? DEFAULT_TIMERS;
  const settleMs = deps.settleMs ?? VOICE_SETTLE_MS;
  const silenceTimeoutMs = deps.silenceTimeoutMs ?? VOICE_SILENCE_TIMEOUT_MS;
  const maxHistoryTurns = Math.max(1, deps.maxHistoryTurns ?? VOICE_MAX_HISTORY_TURNS);

  let phase: VoiceModePhase = "diam";
  let transcript = "";
  let answer = "";
  let answeredBy: string | undefined;
  let notice: string | undefined;
  let history: VoiceModeTurn[] = [];

  let token = 0;
  let dictation: DictationController | undefined;
  let askAbort: AbortController | undefined;
  let settleTimer: unknown;
  let silenceTimer: unknown;
  let disposed = false;

  const listeners = new Set<() => void>();

  const emit = (): void => {
    for (const listener of [...listeners]) listener();
  };

  const clearSettleTimer = (): void => {
    if (settleTimer !== undefined) {
      timers.clearTimeout(settleTimer);
      settleTimer = undefined;
    }
  };

  const clearSilenceTimer = (): void => {
    if (silenceTimer !== undefined) {
      timers.clearTimeout(silenceTimer);
      silenceTimer = undefined;
    }
  };

  const clearAllTimers = (): void => {
    clearSettleTimer();
    clearSilenceTimer();
  };

  const stopDictation = (): void => {
    const active = dictation;
    dictation = undefined;
    if (active !== undefined) {
      try {
        active.abort();
      } catch {
        // Abaikan galat pembersihan mikrofon.
      }
    }
  };

  const abortNarator = (): void => {
    const active = askAbort;
    askAbort = undefined;
    if (active !== undefined) {
      active.abort();
    }
  };

  const stopSpeech = (): void => {
    try {
      deps.speechOut.stop();
    } catch {
      // Abaikan galat pembersihan synthesizer.
    }
  };

  const exitWithNotice = (message: string | undefined): void => {
    const wasSpeaking = phase === "berbicara";
    token += 1;
    clearAllTimers();
    stopDictation();
    abortNarator();
    if (wasSpeaking) stopSpeech();
    phase = "diam";
    notice = message;
    emit();
  };

  const beginSpeaking = (text: string): void => {
    if (disposed) return;
    token += 1;
    const myToken = token;
    clearAllTimers();
    // Pastikan mikrofon benar-benar mati selama narator berbicara.
    stopDictation();
    abortNarator();

    phase = "berbicara";
    answer = text;
    notice = undefined;
    emit();

    const lang = deps.lang?.() ?? DEFAULT_SPEECH_LANG;
    let errored = false;

    void Promise.resolve()
      .then(() =>
        deps.speechOut.speak(text, {
          lang,
          onEnd: () => {
            if (disposed || token !== myToken || phase !== "berbicara") return;
            beginListening();
          },
          onCancel: () => {
            // Pembatalan oleh `interruptSpeaking`/`stop` sudah menaikkan `token`;
            // bila sampai ke sini berarti dibatalkan dari luar, jadi berhenti rapi.
            if (disposed || token !== myToken || phase !== "berbicara") return;
            exitWithNotice(undefined);
          },
          onError: (message: string) => {
            if (disposed || token !== myToken) return;
            errored = true;
            exitWithNotice(message.trim() !== "" ? message.trim() : "Gagal membacakan jawaban.");
          },
        }),
      )
      .then((started) => {
        if (disposed || token !== myToken || errored) return;
        if (!started) {
          exitWithNotice("Jawaban tidak bisa dibacakan.");
        }
      })
      .catch((caught: unknown) => {
        if (disposed || token !== myToken || errored) return;
        exitWithNotice(shortError(caught, "Gagal membacakan jawaban."));
      });
  };

  const beginThinking = (utterance: string): void => {
    if (disposed) return;
    token += 1;
    const myToken = token;
    clearAllTimers();
    stopDictation();
    abortNarator();

    phase = "berpikir";
    transcript = utterance;
    answer = "";
    answeredBy = undefined;
    notice = undefined;
    emit();

    const controller = new AbortController();
    askAbort = controller;
    const historySnapshot = history.slice(-maxHistoryTurns);
    let streamed = "";

    void deps
      .askNarator({
        pertanyaan: utterance,
        riwayat: historySnapshot,
        signal: controller.signal,
        onDelta: (chunk: string) => {
          if (disposed || token !== myToken || phase !== "berpikir") return;
          if (chunk === "") return;
          streamed += chunk;
          answer = streamed;
          emit();
        },
      })
      .then((result) => {
        if (disposed || token !== myToken) return;
        askAbort = undefined;
        const finalAnswer = result.answer.trim() !== "" ? result.answer.trim() : streamed.trim();
        if (finalAnswer === "") {
          exitWithNotice("Narator tidak memberi jawaban.");
          return;
        }
        const nextHistory: VoiceModeTurn[] = [
          ...history,
          { peran: "pengguna", teks: utterance },
          { peran: "narator", teks: finalAnswer },
        ];
        history = nextHistory.slice(-maxHistoryTurns);
        answer = finalAnswer;
        answeredBy = describeAnsweredBy(result);
        beginSpeaking(finalAnswer);
      })
      .catch((caught: unknown) => {
        if (disposed || token !== myToken) return;
        askAbort = undefined;
        exitWithNotice(shortError(caught, "Narator gagal menjawab."));
      });
  };

  const beginListening = (): void => {
    if (disposed) return;
    token += 1;
    const myToken = token;
    clearAllTimers();
    stopDictation();
    abortNarator();

    phase = "mendengar";
    transcript = "";
    notice = undefined;
    emit();

    let captured = "";
    let committed = false;

    const commit = (text: string): void => {
      const cleaned = text.trim();
      if (cleaned === "") return;
      if (disposed || token !== myToken || committed) return;
      committed = true;
      clearAllTimers();
      stopDictation();
      beginThinking(cleaned);
    };

    const armSilenceTimer = (): void => {
      clearSilenceTimer();
      silenceTimer = timers.setTimeout(() => {
        silenceTimer = undefined;
        if (disposed || token !== myToken || committed || phase !== "mendengar") return;
        if (captured !== "") {
          commit(captured);
          return;
        }
        exitWithNotice(VOICE_SILENCE_NOTICE);
      }, silenceTimeoutMs);
    };

    const armSettleTimer = (): void => {
      clearSettleTimer();
      settleTimer = timers.setTimeout(() => {
        settleTimer = undefined;
        if (disposed || token !== myToken || committed || phase !== "mendengar") return;
        commit(captured);
      }, settleMs);
    };

    const startDictationRound = (): void => {
      if (disposed || token !== myToken || committed) return;
      let syncStarting = true;
      let ctrl: DictationController;
      try {
        ctrl = deps.createDictation({
          onResult: (finalText: string, interimText: string) => {
            if (disposed || token !== myToken || committed) return;
            const finalPart = finalText.trim();
            const interimPart = interimText.trim();
            const combined = joinText(finalPart, interimPart);
            if (combined === "") {
              // Transkrip kosong: tetap mendengar.
              return;
            }
            clearSilenceTimer();
            if (combined !== transcript) {
              transcript = combined;
              emit();
            }
            // Hasil final tanpa teks sementara menyusul langsung dianggap selesai.
            if (finalPart !== "" && interimPart === "") {
              captured = combined;
              commit(combined);
              return;
            }
            if (combined !== captured) {
              captured = combined;
              armSettleTimer();
            }
          },
          onError: (code: string, message?: string) => {
            if (disposed || token !== myToken || committed) return;
            if (code === "no-speech" || code === "aborted") return;
            const described =
              message !== undefined && message.trim() !== ""
                ? message.trim()
                : (describeError(code) ?? "Dikte berhenti karena kesalahan.");
            exitWithNotice(described);
          },
          onEnd: () => {
            if (disposed || token !== myToken || committed) return;
            dictation = undefined;
            if (captured !== "") {
              commit(captured);
              return;
            }
            if (syncStarting) {
              exitWithNotice("Dikte tidak dapat dimulai.");
              return;
            }
            // Pengenal suara peramban bisa berhenti sendiri saat hening singkat;
            // nyalakan lagi selama batas diam 30 detik belum habis.
            startDictationRound();
          },
        });
      } catch (caught) {
        exitWithNotice(shortError(caught, "Dikte tidak dapat dimulai."));
        return;
      }

      dictation = ctrl;
      try {
        ctrl.start();
      } catch (caught) {
        if (token === myToken && !committed) {
          exitWithNotice(shortError(caught, "Dikte tidak dapat dimulai."));
        }
      } finally {
        syncStarting = false;
      }
    };

    armSilenceTimer();
    startDictationRound();
  };

  const interruptSpeaking = (): void => {
    if (disposed || phase !== "berbicara") return;
    // Naikkan token lebih dulu supaya `onCancel` dari `speechOut.stop()` diabaikan.
    token += 1;
    stopSpeech();
    beginListening();
  };

  const start = (): void => {
    if (disposed) return;
    if (phase === "berbicara") {
      interruptSpeaking();
      return;
    }
    if (phase !== "diam") return;
    answer = "";
    answeredBy = undefined;
    transcript = "";
    notice = undefined;
    beginListening();
  };

  const stop = (): void => {
    if (phase === "diam" && notice === undefined) return;
    exitWithNotice(undefined);
  };

  const tapButton = (): void => {
    if (disposed) return;
    if (phase === "diam") {
      start();
    } else if (phase === "berbicara") {
      interruptSpeaking();
    } else {
      stop();
    }
  };

  const dismissNotice = (): void => {
    if (notice === undefined) return;
    notice = undefined;
    emit();
  };

  const clearHistory = (): void => {
    if (history.length === 0) return;
    history = [];
    emit();
  };

  const dispose = (): void => {
    disposed = true;
    const wasSpeaking = phase === "berbicara";
    token += 1;
    clearAllTimers();
    stopDictation();
    abortNarator();
    if (wasSpeaking) stopSpeech();
    phase = "diam";
    listeners.clear();
  };

  return {
    snapshot(): VoiceModeSnapshot {
      return {
        active: phase !== "diam",
        phase,
        transcript,
        answer,
        ...(answeredBy === undefined ? {} : { answeredBy }),
        ...(notice === undefined ? {} : { notice }),
        history: [...history],
      };
    },
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    start,
    tapButton,
    interruptSpeaking,
    stop,
    dismissNotice,
    clearHistory,
    dispose,
  };
}
