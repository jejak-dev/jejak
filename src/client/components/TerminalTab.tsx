import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import "@xterm/xterm/css/xterm.css";
import { ApiError, type ApiClient } from "../lib/api";
import { featureOffHint, openFeatureSettings, type FeatureState } from "../lib/features";
import { connectTerminal, terminalWsUrl, type TerminalSocket } from "../lib/terminal-socket";
import {
  createXtermEngine,
  type TerminalEngine,
  type TerminalEngineFactory,
} from "../lib/xterm-engine";

export interface TerminalTabProps {
  api: ApiClient;
  /** Folder kerja sesi; terminal dibuka di sini. */
  cwd: string;
  /** Sesi pemilik; bersama `slot` membuat shell bertahan dan tersambung lagi. */
  sessionId?: string;
  slot?: number;
  /** Terminal yang sudah ada (mis. dibuat peluncur perintah) untuk ditempel. */
  attachId?: string;
  /** Dipanggil saat tempelan `attachId` ditinggalkan (ditutup atau dibuka lagi). */
  onDetach?: () => void;
  /** Penutupan shell yang masih berjalan; ditunggu sebelum meminta terminal. */
  menunggu?: Promise<unknown>;
  /** Pabrik mesin terminal; bisa diganti di tes. */
  engineFactory?: TerminalEngineFactory;
  /** Pembuat soket; bisa diganti di tes. */
  connect?: typeof connectTerminal;
}

const NOTE =
  "Terminal ini memberi akses shell penuh dengan hak akunmu dan TIDAK disandbox. Env dibersihkan dari kunci Jejak. Ketikan tidak dicatat; pembukaan dan penutupan tercatat di Log audit. Mendukung program layar penuh (vim, htop). Shell tetap hidup saat panel ditutup, pindah tab atau sesi, dan halaman dimuat ulang, lalu tersambung lagi dengan layar dipulihkan dari riwayat terbaru (±256 KB). Tombol Tutup atau menutup tab Terminal mematikannya. Ditutup otomatis setelah 8 jam tanpa aktivitas saat tidak dilihat (2 menit bila belum pernah diketik); paling banyak 16 terminal.";

type State = "siap" | "membuka" | "aktif" | "selesai" | "mati";
type Conn = "menyambung" | "tersambung" | "terputus";

function errorMessage(caught: unknown): string {
  if (caught instanceof ApiError) return caught.message;
  return caught instanceof Error ? caught.message : "Permintaan gagal.";
}

export function TerminalTab({
  api,
  cwd,
  sessionId,
  slot = 1,
  attachId,
  onDetach,
  menunggu,
  engineFactory = createXtermEngine,
  connect = connectTerminal,
}: TerminalTabProps) {
  const [state, setState] = useState<State>("siap");
  const [conn, setConn] = useState<Conn | undefined>(undefined);
  const [error, setError] = useState<string | undefined>();
  const [fitur, setFitur] = useState<FeatureState | undefined>(undefined);
  const hostRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<TerminalEngine | undefined>(undefined);
  const socketRef = useRef<TerminalSocket | undefined>(undefined);
  const idRef = useRef<string | undefined>(undefined);
  // Terminal yang ditempel (dibuat peluncur perintah, bukan milik slot ini).
  const attachedRef = useRef<string | undefined>(undefined);
  // Id yang sedang ditempel pada pembukaan berikutnya.
  const attachRef = useRef<string | undefined>(undefined);
  const resizeTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // Buka otomatis hanya sekali per mount; setelah ditutup pengguna tetap lewat tombol.
  const autoOpenedRef = useRef(false);
  // Tiap percobaan buka punya generasi; hasil generasi lama diabaikan.
  const genRef = useRef(0);
  const startedRef = useRef(0);
  // Generasi terakhir yang dibatalkan lewat tombol Tutup.
  const closedRef = useRef(0);
  const freshRef = useRef(false);
  const aliveRef = useRef(true);
  // Riwayat yang diputar ulang bisa memuat pertanyaan ke terminal (posisi kursor);
  // jawaban xterm atasnya tidak boleh sampai ke shell sebagai ketikan.
  const replayRef = useRef(0);
  const engineTaskRef = useRef<Promise<TerminalEngine | undefined> | undefined>(undefined);
  const [percobaan, setPercobaan] = useState(0);

  // Saat tab dilepas hanya soket dan mesin yang dibuang; shell di server tetap hidup.
  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      genRef.current += 1;
      socketRef.current?.close();
      socketRef.current = undefined;
      engineRef.current?.dispose();
      engineRef.current = undefined;
      engineTaskRef.current = undefined;
    };
  }, [api]);

  const getEngine = useCallback(
    (host: HTMLDivElement): Promise<TerminalEngine | undefined> => {
      const current = engineRef.current;
      if (current !== undefined) {
        current.reset();
        return Promise.resolve(current);
      }
      engineTaskRef.current ??= engineFactory(host).then(
        (engine) => {
          if (!aliveRef.current) {
            engine.dispose();
            return undefined;
          }
          engineRef.current = engine;
          engine.onData((text) => {
            if (replayRef.current === 0) socketRef.current?.sendInput(text);
          });
          return engine;
        },
        (caught: unknown) => {
          engineTaskRef.current = undefined;
          throw caught;
        },
      );
      return engineTaskRef.current;
    },
    [engineFactory],
  );

  const start = useCallback(
    async (gen: number): Promise<void> => {
      const host = hostRef.current;
      if (host === null) return;
      const usang = (): boolean => genRef.current !== gen;
      try {
        const engine = await getEngine(host);
        if (engine === undefined || usang()) return;
        engine.fit();

        let id: string;
        let exited = false;
        const attach = attachRef.current;
        if (attach !== undefined) {
          id = attach;
          attachedRef.current = attach;
        } else {
          if (menunggu !== undefined) {
            await menunggu;
            if (usang()) return;
          }
          const size = { cols: engine.cols, rows: engine.rows };
          const info =
            sessionId === undefined || sessionId === ""
              ? await api.createTerminal(cwd, size)
              : await api.createTerminal(cwd, size, {
                  sessionId,
                  slot,
                  ...(freshRef.current ? { fresh: true } : {}),
                });
          if (usang()) {
            // Ditutup pengguna selagi dibuat; dilepas saja berarti tetap hidup.
            if (gen <= closedRef.current) void api.closeTerminal(info.id).catch(() => undefined);
            return;
          }
          freshRef.current = false;
          id = info.id;
          exited = info.exited === true;
        }
        idRef.current = id;

        // Shell sudah tidak ada di server (mis. server dimulai ulang).
        const hilang = (): void => {
          if (usang()) return;
          socketRef.current?.close();
          socketRef.current = undefined;
          idRef.current = undefined;
          setConn(undefined);
          setState("selesai");
        };

        socketRef.current?.close();
        const socket = connect({
          url: terminalWsUrl(id),
          onReset: () => engineRef.current?.reset(),
          onOutput: (bytes, replay) => {
            const current = engineRef.current;
            if (current === undefined) return;
            if (!replay) return current.write(bytes);
            replayRef.current += 1;
            current.write(bytes, () => {
              replayRef.current -= 1;
            });
          },
          onExit: () => {
            setConn(undefined);
            setState("selesai");
          },
          onError: (message, code) => {
            if (code === "tidak-ditemukan") hilang();
            else setError(message);
          },
          onStatus: (status) => {
            setConn(status);
            if (status === "tersambung") {
              const current = engineRef.current;
              if (current !== undefined) {
                current.fit();
                socketRef.current?.resize(current.cols, current.rows);
              }
            }
            // Upgrade untuk id yang hilang ditolak 404, jadi tanyakan daftarnya.
            if (status === "terputus") {
              void (async () => {
                const list = await api.listTerminals();
                if (!list.some((terminal) => terminal.id === id)) hilang();
              })().catch(() => undefined);
            }
          },
        });
        socketRef.current = socket;
        setState(exited ? "selesai" : "aktif");
        engine.focus();
      } catch (caught) {
        if (usang()) return;
        if (caught instanceof ApiError && caught.status === 503) {
          setState("mati");
          // Status fitur diketahui supaya tahu saklar terkunci env atau tidak.
          void api
            .getFeatures()
            .then((features) => setFitur(features.terminal))
            .catch(() => undefined);
        } else {
          setState("siap");
          setError(errorMessage(caught));
        }
      }
    },
    [api, connect, cwd, getEngine, menunggu, sessionId, slot],
  );

  // Mulai sesi setelah host ter-render (state "membuka").
  useEffect(() => {
    if (state !== "membuka" || startedRef.current === genRef.current) return;
    startedRef.current = genRef.current;
    void start(genRef.current);
  }, [state, percobaan, start]);

  const mulai = (): void => {
    genRef.current += 1;
    setPercobaan(genRef.current);
    setError(undefined);
    setConn(undefined);
    setState("membuka");
  };

  // Ukuran terminal mengikuti host; resize dikirim setelah fit.
  useEffect(() => {
    const host = hostRef.current;
    if (host === null || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      if (resizeTimerRef.current !== undefined) clearTimeout(resizeTimerRef.current);
      resizeTimerRef.current = setTimeout(() => {
        resizeTimerRef.current = undefined;
        const engine = engineRef.current;
        if (engine === undefined) return;
        engine.fit();
        socketRef.current?.resize(engine.cols, engine.rows);
      }, 100);
    });
    observer.observe(host);
    return () => {
      observer.disconnect();
      if (resizeTimerRef.current !== undefined) {
        clearTimeout(resizeTimerRef.current);
        resizeTimerRef.current = undefined;
      }
    };
  }, [state]);

  // Permukaan terminal langsung siap diketik saat aktif.
  useEffect(() => {
    if (state === "aktif") engineRef.current?.focus();
  }, [state]);

  const open = (): void => {
    if (state === "membuka" || cwd === "") return;
    // "Buka lagi" mengganti shell milik slot; tempelan tidak boleh mematikannya.
    if (attachedRef.current !== undefined) onDetach?.();
    else if (state === "selesai") freshRef.current = true;
    attachedRef.current = undefined;
    attachRef.current = undefined;
    mulai();
  };

  const close = async (): Promise<void> => {
    const id = idRef.current;
    closedRef.current = genRef.current;
    genRef.current += 1;
    socketRef.current?.close();
    socketRef.current = undefined;
    idRef.current = undefined;
    if (attachedRef.current !== undefined) onDetach?.();
    else freshRef.current = true;
    attachedRef.current = undefined;
    attachRef.current = undefined;
    setConn(undefined);
    setState("siap");
    if (id !== undefined) await api.closeTerminal(id).catch(() => undefined);
  };

  // Tempel ke terminal yang sudah ada (dibuat peluncur perintah).
  useEffect(() => {
    if (attachId === undefined || attachId === "") return;
    if (attachedRef.current === attachId && idRef.current === attachId) return;
    attachRef.current = attachId;
    // Tempelan menggantikan buka otomatis, juga setelah dilepas.
    autoOpenedRef.current = true;
    mulai();
  }, [attachId]);

  // Buka sendiri saat tab muncul (sekali per mount); lewat tombol setelahnya.
  useEffect(() => {
    if (autoOpenedRef.current) return;
    if (state !== "siap" || cwd === "" || (attachId !== undefined && attachId !== "")) return;
    autoOpenedRef.current = true;
    open();
  }, [state, cwd, attachId]);

  const send = (data: string): void => {
    if (state !== "aktif") return;
    socketRef.current?.sendInput(data);
  };

  if (state === "mati") {
    const hint = featureOffHint("terminal", fitur);
    return (
      <div class="jk-terminal">
        <p class="jk-note" role="status">
          {hint.text}
        </p>
        {hint.locked ? (
          <p class="jk-note">
            Jalankan Jejak dengan <code>JEJAK_TERMINAL=1</code> untuk menyalakannya.
          </p>
        ) : (
          <button
            type="button"
            class="jk-button"
            aria-label="Aktifkan terminal di Pengaturan"
            onClick={() => openFeatureSettings()}
          >
            Aktifkan di Pengaturan
          </button>
        )}
        <p class="jk-note">{NOTE}</p>
      </div>
    );
  }

  const statusText =
    state === "membuka"
      ? "Membuka…"
      : state === "aktif"
        ? conn === "terputus"
          ? "Menyambung ulang…"
          : "Aktif"
        : state === "selesai"
          ? "Selesai"
          : "";

  return (
    <div class="jk-terminal">
      <div class="jk-terminal-bar">
        <span class="jk-terminal-status" role="status">
          {state === "aktif" && conn !== "terputus" && <span class="jk-terminal-dot" aria-hidden="true" />}
          {statusText}
        </span>
        <span class="jk-terminal-actions">
          {state === "aktif" && (
            <>
              <button type="button" class="jk-link-btn" onClick={() => send("\x03")}>
                Ctrl+C
              </button>
              <button type="button" class="jk-link-btn" onClick={() => send("\x04")}>
                Ctrl+D
              </button>
            </>
          )}
          {state === "aktif" || state === "membuka" ? (
            <button type="button" class="jk-link-btn" aria-label="Tutup terminal" onClick={() => void close()}>
              Tutup
            </button>
          ) : (
            <button type="button" class="jk-link-btn" disabled={cwd === ""} onClick={() => open()}>
              {state === "selesai" ? "Buka lagi" : "Buka terminal"}
            </button>
          )}
        </span>
      </div>
      {error !== undefined && (
        <p class="jk-error-line" role="alert">
          {error}
        </p>
      )}
      <div
        ref={hostRef}
        class="jk-terminal-host"
        hidden={state === "siap"}
        role="log"
        aria-label="Terminal; ketik di sini"
        aria-live="off"
        onClick={() => engineRef.current?.focus()}
      />
      <details class="jk-terminal-info">
        <summary>Tentang terminal ini</summary>
        <p class="jk-note">{NOTE}</p>
      </details>
    </div>
  );
}
