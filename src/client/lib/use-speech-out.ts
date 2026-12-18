import { useEffect, useState } from "preact/hooks";
import { desktopBridge, type DesktopBridge } from "./desktop";
import {
  DEFAULT_SPEECH_LANG,
  chooseSpeechOutSource,
  cleanMarkdownForSpeech,
  createSpeechOut,
  hasWebSpeechSynthesis,
  type SpeechEventTarget,
  type SpeechOutPlayer,
  type SpeechOutSource,
  type SpeechSynthesisHost,
} from "./speech-out";

export interface SpeechOutSnapshot {
  /** Bacakan bisa dipakai (jembatan native atau `speechSynthesis` tersedia). */
  supported: boolean;
  /** Sumber Bacakan terpilih; `null` bila tidak tersedia atau masih diperiksa. */
  source: SpeechOutSource | null;
  /** Kunci pesan yang sedang dibacakan; `null` bila diam. */
  activeKey: string | null;
}

export interface SpeechOutState extends SpeechOutSnapshot {
  /** Mulai membacakan pesan `key`, atau hentikan bila `key` sedang dibacakan. */
  toggle(key: string, markdown: string, lang?: string): void;
  /** Hentikan bacaan yang sedang berjalan. */
  stop(): void;
}

export interface SpeechOutStore extends SpeechOutState {
  snapshot(): SpeechOutSnapshot;
  subscribe(listener: () => void): () => void;
  /** Pastikan pemeriksaan sumber asinkron (cangkang desktop) sudah dijalankan. */
  detect(): Promise<SpeechOutSource | null>;
  dispose(): void;
}

export interface SpeechOutStoreDeps {
  bridge?: DesktopBridge;
  target?: SpeechEventTarget;
  synthesisHost?: SpeechSynthesisHost | null;
  lang?: string;
}

/**
 * Store global kecil untuk Bacakan: hanya satu pesan yang bisa dibacakan
 * pada satu waktu di seluruh panel/tab, sehingga tombol "Berhenti" di pesan
 * lama otomatis kembali menjadi "Bacakan" saat pesan lain dimulai.
 */
export function createSpeechOutStore(deps: SpeechOutStoreDeps): SpeechOutStore {
  const { bridge, target, synthesisHost, lang = DEFAULT_SPEECH_LANG } = deps;
  let source: SpeechOutSource | null =
    bridge !== undefined ? null : hasWebSpeechSynthesis(synthesisHost) ? "web" : null;
  let player: SpeechOutPlayer | undefined = createSpeechOut({
    source,
    bridge,
    target,
    synthesisHost,
  });
  let activeKey: string | null = null;
  let runId = 0;
  let detectPromise: Promise<SpeechOutSource | null> | undefined;
  let disposed = false;
  const listeners = new Set<() => void>();

  const emit = (): void => {
    for (const listener of [...listeners]) listener();
  };

  const setActive = (next: string | null): void => {
    if (activeKey === next) return;
    activeKey = next;
    emit();
  };

  const clearIfCurrent = (myRun: number): void => {
    if (runId !== myRun) return;
    setActive(null);
  };

  const stop = (): void => {
    runId += 1;
    setActive(null);
    player?.stop();
  };

  const toggle = (key: string, markdown: string, speakLang?: string): void => {
    if (activeKey === key) {
      stop();
      return;
    }
    if (player === undefined) return;
    if (cleanMarkdownForSpeech(markdown) === "") return;

    runId += 1;
    const myRun = runId;
    setActive(key);
    void player
      .speak(markdown, {
        lang: speakLang ?? lang,
        onEnd: () => clearIfCurrent(myRun),
        onCancel: () => clearIfCurrent(myRun),
        onError: () => clearIfCurrent(myRun),
      })
      .then((started) => {
        if (!started) clearIfCurrent(myRun);
      });
  };

  const detect = (): Promise<SpeechOutSource | null> => {
    if (bridge === undefined) return Promise.resolve(source);
    if (detectPromise !== undefined) return detectPromise;
    detectPromise = chooseSpeechOutSource({ bridge, synthesisHost, lang }).then((chosen) => {
      if (disposed) return chosen;
      if (chosen !== source) {
        player?.dispose();
        source = chosen;
        player = createSpeechOut({ source, bridge, target, synthesisHost });
        emit();
      }
      return chosen;
    });
    return detectPromise;
  };

  return {
    get supported() {
      return source !== null;
    },
    get source() {
      return source;
    },
    get activeKey() {
      return activeKey;
    },
    snapshot(): SpeechOutSnapshot {
      return { supported: source !== null, source, activeKey };
    },
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    detect,
    toggle,
    stop,
    dispose(): void {
      disposed = true;
      runId += 1;
      activeKey = null;
      player?.dispose();
      player = undefined;
      listeners.clear();
    },
  };
}

let sharedStore: SpeechOutStore | undefined;
let pageHideAttached = false;

function onPageHide(): void {
  sharedStore?.stop();
}

function browserStore(): SpeechOutStore {
  if (sharedStore === undefined) {
    const win = typeof window === "undefined" ? undefined : window;
    sharedStore = createSpeechOutStore({
      bridge: desktopBridge(),
      target: win,
      synthesisHost: win as unknown as SpeechSynthesisHost | undefined,
    });
    if (win !== undefined && typeof win.addEventListener === "function" && !pageHideAttached) {
      win.addEventListener("pagehide", onPageHide);
      pageHideAttached = true;
    }
  }
  return sharedStore;
}

/** Hanya untuk tes: bersihkan store global antar pengujian DOM. */
export function resetSharedSpeechOut(): void {
  if (pageHideAttached && typeof window !== "undefined" && typeof window.removeEventListener === "function") {
    window.removeEventListener("pagehide", onPageHide);
    pageHideAttached = false;
  }
  sharedStore?.dispose();
  sharedStore = undefined;
}

function sameSnapshot(a: SpeechOutSnapshot, b: SpeechOutSnapshot): boolean {
  return a.supported === b.supported && a.source === b.source && a.activeKey === b.activeKey;
}

/** Status Bacakan global yang sinkron di semua pesan dan panel. */
export function useSpeechOut(): SpeechOutState {
  const store = browserStore();
  const [snap, setSnap] = useState<SpeechOutSnapshot>(() => store.snapshot());

  useEffect(() => {
    const sync = (): void => {
      const next = store.snapshot();
      setSnap((prev) => (sameSnapshot(prev, next) ? prev : next));
    };
    sync();
    const unsub = store.subscribe(sync);
    void store.detect();
    return unsub;
  }, [store]);

  return {
    supported: snap.supported,
    source: snap.source,
    activeKey: snap.activeKey,
    toggle: store.toggle,
    stop: store.stop,
  };
}
