import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import type { ApiClient } from "./api";
import { desktopBridge } from "./desktop";
import {
  DICTATION_LANG_OPTIONS,
  LANG_KEY,
  createDictation,
  defaultLang,
  getRecognitionCtor,
  type DictationHandlers,
  type RecognitionHost,
} from "./dictation";
import {
  chooseDictationSource,
  createNativeDictation,
  type DictationEventTarget,
  type DictationSource,
} from "./dictation-native";
import {
  chooseSpeechOutSource,
  createSpeechOut,
  hasWebSpeechSynthesis,
  type SpeechEventTarget,
  type SpeechOutPlayer,
  type SpeechOutSource,
  type SpeechSynthesisHost,
} from "./speech-out";
import {
  createVoiceModeMachine,
  type VoiceModeMachine,
  type VoiceModePhase,
  type VoiceModeSnapshot,
} from "./voice-mode";

/** Lama pesan singkat tetap tampil setelah mode suara berhenti (ms). */
const NOTICE_TIMEOUT_MS = 8_000;

export interface VoiceModeState {
  /** Tersedia hanya bila dikte (native/Web Speech) DAN bacakan tersedia. */
  available: boolean;
  /** Mode suara sedang berjalan (mendengar, berpikir, atau berbicara). */
  active: boolean;
  phase: VoiceModePhase;
  /** Transkrip ucapan pengguna terakhir. */
  transcript: string;
  /** Jawaban narator (mengalir saat berpikir, penuh saat berbicara). */
  answer: string;
  /** Profil dan model yang menjawab terakhir ("profil · model"). */
  answeredBy?: string;
  /** Pesan singkat bila berhenti karena diam 30 detik atau galat. */
  notice?: string;
  /** Mulai saat diam, potong saat berbicara, hentikan saat mendengar/berpikir. */
  tapButton: () => void;
  /** Potong ucapan narator dan langsung kembali mendengar. */
  interruptSpeaking: () => void;
  /** Hentikan mode suara dengan rapi. */
  stop: () => void;
  /** Tutup pesan singkat. */
  dismissNotice: () => void;
}

/** Mode suara tersedia hanya bila dikte DAN bacakan sama-sama tersedia. */
export function isVoiceModeAvailable(
  dictationSource: DictationSource | null,
  speechSource: SpeechOutSource | null,
): boolean {
  return dictationSource !== null && speechSource !== null;
}

function recognitionHost(): RecognitionHost | undefined {
  if (typeof window === "undefined") return undefined;
  return window as unknown as RecognitionHost;
}

function synthesisHost(): SpeechSynthesisHost | undefined {
  if (typeof window === "undefined") return undefined;
  return window as unknown as SpeechSynthesisHost;
}

function eventTarget(): (DictationEventTarget & SpeechEventTarget) | undefined {
  if (typeof window === "undefined") return undefined;
  return window;
}

function secureContext(): boolean {
  if (typeof window === "undefined") return false;
  return window.isSecureContext === true;
}

function currentVoiceLang(): string {
  try {
    if (typeof window !== "undefined") {
      const stored = window.localStorage.getItem(LANG_KEY);
      if (
        stored !== null &&
        DICTATION_LANG_OPTIONS.some((option) => option.value === stored)
      ) {
        return stored;
      }
    }
  } catch {
    // Penyimpanan opsional; pakai bahasa bawaan.
  }
  const navLang = typeof navigator === "undefined" ? undefined : navigator.language;
  return defaultLang(navLang);
}

function initialDictationSource(): DictationSource | null {
  if (desktopBridge() !== undefined) return null;
  return getRecognitionCtor(recognitionHost()) !== undefined ? "web" : null;
}

function initialSpeechSource(): SpeechOutSource | null {
  if (desktopBridge() !== undefined) return null;
  return hasWebSpeechSynthesis(synthesisHost()) ? "web" : null;
}

const EMPTY_SNAPSHOT: VoiceModeSnapshot = {
  active: false,
  phase: "diam",
  transcript: "",
  answer: "",
  history: [],
};

/**
 * Hook aplikasi untuk mode suara narator ("Bicara dengan Jejak").
 *
 * Dipasang di akar `App` agar riwayat percakapan (di memori halaman) dan
 * sesi mode suara yang sedang aktif tetap utuh saat berpindah antara layar
 * awal dan sesi, serta mencegah dua komposer berebut mikrofon.
 */
export function useVoiceMode({
  api,
  sessionId,
}: {
  api: ApiClient;
  /** Sesi yang sedang dibuka; modelnya dipakai narator bila model narator kosong. */
  sessionId?: () => string | undefined;
}): VoiceModeState {
  const [dictationSource, setDictationSource] = useState<DictationSource | null>(
    initialDictationSource,
  );
  const [speechSource, setSpeechSource] = useState<SpeechOutSource | null>(initialSpeechSource);
  const [snap, setSnap] = useState<VoiceModeSnapshot>(EMPTY_SNAPSHOT);
  const [preNotice, setPreNotice] = useState<string | undefined>(undefined);

  const apiRef = useRef(api);
  apiRef.current = api;
  const sessionIdRef = useRef(sessionId);
  sessionIdRef.current = sessionId;
  const dictSourceRef = useRef(dictationSource);
  dictSourceRef.current = dictationSource;
  const speechPlayerRef = useRef<SpeechOutPlayer | undefined>(undefined);
  const machineRef = useRef<VoiceModeMachine | null>(null);
  const noticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const available = isVoiceModeAvailable(dictationSource, speechSource);

  // Deteksi jembatan native cangkang desktop secara asinkron.
  useEffect(() => {
    const bridge = desktopBridge();
    if (bridge === undefined) return;
    let cancelled = false;
    const lang = currentVoiceLang();
    void Promise.all([
      chooseDictationSource({ bridge, recognitionHost: recognitionHost(), lang }),
      chooseSpeechOutSource({ bridge, synthesisHost: synthesisHost(), lang }),
    ]).then(([nextDict, nextSpeech]) => {
      if (cancelled) return;
      setDictationSource(nextDict);
      setSpeechSource(nextSpeech);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Buat atau perbarui mesin keadaan ketika sumber dikte/bacakan siap.
  useEffect(() => {
    speechPlayerRef.current?.dispose();
    speechPlayerRef.current = undefined;
    machineRef.current?.dispose();
    machineRef.current = null;

    if (!isVoiceModeAvailable(dictationSource, speechSource)) {
      setSnap(EMPTY_SNAPSHOT);
      return;
    }

    const bridge = desktopBridge();
    const target = eventTarget();
    const player = createSpeechOut({
      source: speechSource,
      bridge,
      target,
      synthesisHost: synthesisHost(),
    });
    if (player === undefined) {
      setSnap(EMPTY_SNAPSHOT);
      return;
    }
    speechPlayerRef.current = player;

    const machine = createVoiceModeMachine({
      createDictation: (handlers: DictationHandlers) => {
        const lang = currentVoiceLang();
        if (dictationSource === "native" && bridge !== undefined && target !== undefined) {
          return createNativeDictation({ bridge, target, lang, ...handlers });
        }
        const ctor = getRecognitionCtor(recognitionHost());
        if (ctor === undefined) {
          throw new Error("Pengenal suara tidak tersedia.");
        }
        return createDictation({ ctor, lang, ...handlers });
      },
      askNarator: ({ pertanyaan, riwayat, onDelta, signal }) => {
        const sesiId = sessionIdRef.current?.();
        return apiRef.current.streamNarator(
          { pertanyaan, riwayat, ...(sesiId === undefined ? {} : { sesiId }) },
          onDelta,
          signal,
        );
      },
      speechOut: player,
      lang: currentVoiceLang,
    });

    machineRef.current = machine;
    setSnap(machine.snapshot());
    const unsub = machine.subscribe(() => {
      setSnap(machine.snapshot());
    });

    return () => {
      unsub();
      machine.dispose();
      if (machineRef.current === machine) machineRef.current = null;
      player.dispose();
      if (speechPlayerRef.current === player) speechPlayerRef.current = undefined;
    };
  }, [dictationSource, speechSource]);

  const stop = useCallback((): void => {
    setPreNotice(undefined);
    machineRef.current?.stop();
  }, []);

  const interruptSpeaking = useCallback((): void => {
    machineRef.current?.interruptSpeaking();
  }, []);

  const tapButton = useCallback((): void => {
    const machine = machineRef.current;
    if (machine === null) return;
    const current = machine.snapshot();
    if (!current.active && dictSourceRef.current === "web" && !secureContext()) {
      setPreNotice("Mode suara butuh HTTPS atau localhost.");
      return;
    }
    setPreNotice(undefined);
    machine.tapButton();
  }, []);

  const dismissNotice = useCallback((): void => {
    setPreNotice(undefined);
    machineRef.current?.dismissNotice();
  }, []);

  // Esc menutup mode suara saat aktif.
  useEffect(() => {
    if (!snap.active) return;
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      stop();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [snap.active, stop]);

  // Halaman tersembunyi atau ditutup: hentikan mikrofon & bacakan.
  useEffect(() => {
    if (typeof document === "undefined" || typeof window === "undefined") return;
    const onVisibility = (): void => {
      if (document.visibilityState === "hidden") machineRef.current?.stop();
    };
    const onPageHide = (): void => {
      machineRef.current?.stop();
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", onPageHide);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", onPageHide);
    };
  }, []);

  const notice = preNotice ?? snap.notice;

  // Hilangkan pesan singkat otomatis setelah beberapa detik agar tidak menumpuk.
  useEffect(() => {
    if (noticeTimerRef.current !== null) {
      clearTimeout(noticeTimerRef.current);
      noticeTimerRef.current = null;
    }
    if (notice === undefined || snap.active) return;
    noticeTimerRef.current = setTimeout(() => {
      noticeTimerRef.current = null;
      setPreNotice(undefined);
      machineRef.current?.dismissNotice();
    }, NOTICE_TIMEOUT_MS);
    return () => {
      if (noticeTimerRef.current !== null) {
        clearTimeout(noticeTimerRef.current);
        noticeTimerRef.current = null;
      }
    };
  }, [notice, snap.active]);

  return {
    available,
    active: snap.active,
    phase: snap.phase,
    transcript: snap.transcript,
    answer: snap.answer,
    ...(snap.answeredBy === undefined ? {} : { answeredBy: snap.answeredBy }),
    ...(notice === undefined ? {} : { notice }),
    tapButton,
    interruptSpeaking,
    stop,
    dismissNotice,
  };
}
