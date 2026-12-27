import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import type { ApiClient } from "../lib/api";
import { featureOffHint, openFeatureSettings, type FeatureState } from "../lib/features";
import { parseSse } from "../lib/sse";
import {
  browserActivateTab,
  browserBack,
  browserBitmapSize,
  browserClose,
  browserCloseTab,
  browserForward,
  browserNavigate,
  browserNewTab,
  browserReload,
  browserRenderPlan,
  browserSetViewport,
  browserStop,
  browserView,
  activeTab,
  cobaLayarPenuh,
  copySelectionToClipboard,
  devicePixelRatioOf,
  dialogLabel,
  escapeMenutup,
  fullscreenPath,
  keyEventFrom,
  mouseEventFrom,
  parseBrowserEvent,
  parseBrowserState,
  textEvent,
  bacaUkuranTampilan,
  decodeBrowserFrame,
  permintaanSama,
  permintaanViewport,
  simpanUkuranTampilan,
  FrameDecoder,
  InputBatcher,
  type BrowserActionResult,
  type BrowserCanvasRect,
  type BrowserFrameInfo,
  type BrowserInputEvent,
  type BrowserRenderPlan,
  type BrowserStateInfo,
  type BrowserViewportInfo,
  type PermintaanViewport,
  type UkuranTampilan,
} from "../lib/browser";
import { browserInputWsUrl, connectBrowserInput } from "../lib/browser-input-socket";
import { BrowserAgentChip } from "./BrowserAgentChip";
import { BrowserTabStrip } from "./BrowserTabStrip";
import { BrowserToolbar } from "./BrowserToolbar";

const NOTE =
  "Browser memakai profil terpisah milik Jejak dan berjalan di latar belakang. Klik layar untuk mengendalikan halaman (klik, gulir, ketik). Tutup browser saat tidak dipakai.";

/** Pesan umum saat input gagal terkirim (isi input tak boleh ikut tampil). */
const PESAN_INPUT_GAGAL = "Gagal mengirim input ke browser";

/** Pesan umum saat salin gagal (isi halaman tak boleh ikut tampil). */
const PESAN_SALIN_GAGAL = "Gagal menyalin teks dari browser";

/** Jeda diam sebelum ukuran tampilan dikirim (ms). */
const VIEWPORT_DEBOUNCE_MS = 250;

/** Lebar area di bawah ini membuat toolbar memakai label pendek (px). */
const LEBAR_SEMPIT = 480;

/** Ukuran tampilan cadangan bila server belum melapor. */
const VIEWPORT_BAWAAN: BrowserViewportInfo = { width: 1280, height: 800 };

async function readError(response: Response): Promise<string> {
  try {
    const data: unknown = await response.json();
    if (typeof data === "object" && data !== null) {
      const message = (data as { error?: unknown }).error;
      if (typeof message === "string") return message;
    }
  } catch {
    // Respons tanpa JSON; pesan bawaan dipakai.
  }
  return "";
}

export interface BrowserTabProps {
  /** Klien API; dipakai membaca status fitur saat browser mati. */
  api: ApiClient;
}

export function BrowserTab({ api }: BrowserTabProps) {
  const [status, setStatus] = useState<number | undefined>(undefined);
  const [galat, setGalat] = useState<string | undefined>(undefined);
  const [fitur, setFitur] = useState<FeatureState | undefined>(undefined);
  const [state, setState] = useState<BrowserStateInfo | undefined>(undefined);
  /** Sudah ada frame? Isinya disimpan di ref supaya frame tak merender ulang tab. */
  const [adaFrame, setAdaFrame] = useState(false);
  /** Preset ukuran tampilan pilihan pengguna. */
  const [ukuran, setUkuran] = useState<UkuranTampilan>(() => bacaUkuranTampilan());
  const ukuranRef = useRef(ukuran);
  ukuranRef.current = ukuran;
  /** Panel sempit? (label pemilih ukuran dipendekkan). */
  const [sempit, setSempit] = useState(false);
  /** Ukuran tampilan halaman menurut server. */
  const viewport = state?.viewport;
  /** Apakah kolom URL sedang disunting (pengguna fokus)? */
  const [sunting, setSunting] = useState(false);
  /** Teks yang diketik pengguna. */
  const [ketikan, setKetikan] = useState("");
  const [busy, setBusy] = useState(false);
  const [ditutup, setDitutup] = useState(false);
  const [streamKey, setStreamKey] = useState(0);
  /** Apakah kanvas sedang fokus (mode kontrol aktif)? */
  const [fokus, setFokus] = useState(false);
  /** Pesan galat input yang ditampilkan sebaris (sekali saja). */
  const [galatInput, setGalatInput] = useState<string | undefined>(undefined);
  /** Apakah browser sedang layar penuh? */
  const [layarPenuh, setLayarPenuh] = useState(false);
  /** Browser mengisi jendela Jejak? (cadangan saat layar penuh tak tersedia). */
  const [isiJendela, setIsiJendela] = useState(false);
  /** Permintaan layar penuh ditolak? (ya → langsung memakai cadangan). */
  const [layarPenuhGagal, setLayarPenuhGagal] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  /** Wadah area layar; tinggi dan lebarnya menentukan ukuran tampilan. */
  const viewRef = useRef<HTMLDivElement | null>(null);
  /** Pembungkus browser; target layar penuh. */
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const streamAktif = useRef(false);
  /** Pengumpul event input; dibuat sekali saat komponen hidup. */
  const batcherRef = useRef<InputBatcher | undefined>(undefined);
  /** Galat yang sudah ditampilkan (tak diulang). */
  const galatTampil = useRef(new Set<string>());
  /** Ukuran tampilan terakhir yang dikirim ke server. */
  const viewportTerkirim = useRef<PermintaanViewport | undefined>(undefined);
  /** Frame terakhir yang gambarnya sudah terpasang; dipakai menggambar ulang. */
  const gambarRef = useRef<
    { gambar: ImageBitmap | HTMLImageElement; bingkai: BrowserFrameInfo } | undefined
  >(undefined);
  const decoderRef = useRef<FrameDecoder<ImageBitmap | HTMLImageElement> | undefined>(undefined);
  /** Ukur ulang area dan kirim ukuran tampilan bila berubah. */
  const ukurRef = useRef<() => void>(() => {});
  /** Bentuk kursor terakhir dari halaman. */
  const kursorRef = useRef("default");
  /** Rencana gambar terakhir; dipakai memetakan koordinat klik. */
  const rencanaRef = useRef<BrowserRenderPlan | undefined>(undefined);
  /** Apakah klik kanan terakhir sudah terkirim lewat pointerdown? */
  const klikKanan = useRef(false);

  const stopStream = useCallback((): void => {
    streamAktif.current = false;
  }, []);

  /** Tampilkan pesan galat input satu kali saja. */
  const tampilGalat = useCallback((pesan: string): void => {
    if (galatTampil.current.has(pesan)) return;
    galatTampil.current.add(pesan);
    setGalatInput(pesan);
  }, []);

  /** Pasang bentuk kursor ke kanvas tanpa merender ulang. */
  const pasangKursor = useCallback((kursor: string): void => {
    if (canvasRef.current !== null) canvasRef.current.style.cursor = kursor;
  }, []);

  // Pengumpul input dan soketnya. Tak disambung saat browser dimatikan.
  const mati = status === 503;
  useEffect(() => {
    if (mati) return;
    const socket = connectBrowserInput({
      url: browserInputWsUrl(),
      onCursor: (kursor) => {
        kursorRef.current = kursor;
        pasangKursor(kursor);
      },
      onError: () => tampilGalat(PESAN_INPUT_GAGAL),
    });
    const batcher = new InputBatcher({
      send: (events: BrowserInputEvent[]) => socket.send(events),
    });
    batcherRef.current = batcher;
    return () => {
      batcher.dispose();
      socket.close();
      batcherRef.current = undefined;
    };
  }, [mati, tampilGalat, pasangKursor]);

  // Aliran SSE: state lalu frame. Ditutup saat komponen dilepas atau tab diganti.
  useEffect(() => {
    const controller = new AbortController();
    streamAktif.current = true;
    void (async () => {
      try {
        const response = await fetch("/api/browser", { signal: controller.signal });
        if (!response.ok) {
          const err = await readError(response);
          setStatus(response.status);
          setGalat(err);
          if (response.status === 503) {
            // Status fitur diketahui supaya tahu saklar terkunci env atau tidak.
            void api
              .getFeatures()
              .then((features) => setFitur(features.browser))
              .catch(() => undefined);
          }
          return;
        }
        const parsed = parseBrowserState(await response.json());
        if (parsed !== undefined) setState(parsed);
      } catch (caught) {
        if (controller.signal.aborted) return;
        setGalat(caught instanceof Error ? caught.message : "Permintaan gagal.");
      }
    })();
    void (async () => {
      try {
        const response = await fetch("/api/browser/stream", { signal: controller.signal });
        if (!response.ok) {
          const err = await readError(response);
          setStatus(response.status);
          setGalat(err);
          return;
        }
        if (response.body === null) return;
        for await (const item of parseSse(response.body)) {
          if (controller.signal.aborted) break;
          const parsed = parseBrowserEvent(item.event, item.data);
          if (parsed === undefined) continue;
          if (parsed.kind === "state") {
            // State baru menggantikan seluruh state lama (tab, viewport, dialog).
            setState(parsed.state);
          } else {
            decoderRef.current?.masuk(parsed.frame);
          }
        }
        streamAktif.current = false;
      } catch (caught) {
        if (controller.signal.aborted) return;
        setGalat(caught instanceof Error ? caught.message : "Aliran browser terputus.");
      }
    })();
    return () => {
      controller.abort();
      stopStream();
    };
  }, [streamKey, stopStream, api]);

  /**
   * Gambar frame tersimpan ke kanvas sesuai ukuran area layar.
   *
   * Kanvas memakai seluruh area (lebar dan tinggi), jadi isi kanvas tak
   * bergantung pada frame dan tak bisa membuat lingkaran umpan balik.
   * Bitmap kanvas memakai rasio piksel layar supaya isi tetap tajam di layar
   * Retina; ukuran tampil (CSS) kanvas tetap mengikuti area layar.
   */
  const gambarKeKanvas = useCallback((): void => {
    const canvas = canvasRef.current;
    const view = viewRef.current;
    const tersimpan = gambarRef.current;
    if (canvas === null || view === null || tersimpan === undefined) return;
    const dpr = devicePixelRatioOf(
      typeof window === "undefined" ? undefined : window.devicePixelRatio,
    );
    const lebar = Math.max(1, Math.round(view.clientWidth));
    const tinggi = Math.max(1, Math.round(view.clientHeight));
    const rencana = browserRenderPlan(tersimpan.bingkai, { width: lebar, height: tinggi }, dpr, {
      preset: ukuranRef.current,
    });
    rencanaRef.current = rencana;
    const bitmap = browserBitmapSize({ width: lebar, height: tinggi }, dpr);
    if (canvas.width !== bitmap.width) canvas.width = bitmap.width;
    if (canvas.height !== bitmap.height) canvas.height = bitmap.height;
    const context = canvas.getContext("2d");
    if (context === null) return;
    const { draw } = rencana;
    // Gambar yang menutup seluruh kanvas tak perlu dibersihkan dulu.
    if (
      draw.offsetX > 0 ||
      draw.offsetY > 0 ||
      draw.width < canvas.width ||
      draw.height < canvas.height
    ) {
      context.clearRect(0, 0, canvas.width, canvas.height);
    }
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = "high";
    context.drawImage(
      tersimpan.gambar,
      rencana.draw.offsetX,
      rencana.draw.offsetY,
      rencana.draw.width,
      rencana.draw.height,
    );
  }, []);

  // Dekoder frame. Dibuat sebelum efek aliran SSE yang memberinya frame.
  useEffect(() => {
    const decoder = new FrameDecoder<ImageBitmap | HTMLImageElement>({
      decode: decodeBrowserFrame,
      tampil: (gambar, bingkai) => {
        gambarRef.current = { gambar, bingkai };
        setAdaFrame(true);
        gambarKeKanvas();
      },
      buang: (gambar) => {
        if ("close" in gambar) gambar.close();
      },
    });
    decoderRef.current = decoder;
    return () => {
      decoder.reset();
      gambarRef.current = undefined;
      decoderRef.current = undefined;
    };
  }, [gambarKeKanvas]);

  // Ukuran tampilan mengikuti preset dan area layar. Area layarnya yang
  // diamati (bukan kanvas) tak bergantung pada frame, jadi tak ada lingkaran
  // umpan balik.
  useEffect(() => {
    const view = viewRef.current;
    if (view === null) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const ukur = (): void => {
      timer = undefined;
      const lebar = Math.round(view.clientWidth);
      const tinggi = Math.round(view.clientHeight);
      if (lebar <= 0 || tinggi <= 0) return;
      setSempit(lebar < LEBAR_SEMPIT);
      // Gambar ulang supaya isi kanvas ikut ukuran area yang baru.
      gambarKeKanvas();
      // Ukuran diklem sama seperti server supaya koordinat klik tetap pas.
      const minta = permintaanViewport(
        ukuranRef.current,
        { width: lebar, height: tinggi },
        devicePixelRatioOf(window.devicePixelRatio),
      );
      if (permintaanSama(viewportTerkirim.current, minta)) return;
      viewportTerkirim.current = minta;
      void browserSetViewport(minta.width, minta.height, undefined, minta.pixelWidth);
    };
    ukurRef.current = ukur;
    const observer = new ResizeObserver(() => {
      // Gambar ulang seketika supaya isi layar tak teregang selagi menunggu.
      gambarKeKanvas();
      if (timer !== undefined) clearTimeout(timer);
      timer = setTimeout(ukur, VIEWPORT_DEBOUNCE_MS);
    });
    observer.observe(view);
    ukur();
    return () => {
      observer.disconnect();
      ukurRef.current = () => {};
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [adaFrame, ukuran, gambarKeKanvas]);

  // Rasio piksel layar bisa berubah (jendela dipindah antarlayar); kanvas
  // digambar ulang supaya ukuran bitmanya ikut rasio terbaru.
  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    let media: MediaQueryList | undefined;
    const onUbah = (): void => {
      pasang();
      gambarKeKanvas();
      // Lebar bitmap berubah bersama rasio, jadi server diberi tahu lagi.
      ukurRef.current();
    };
    const pasang = (): void => {
      const dpr = devicePixelRatioOf(window.devicePixelRatio);
      media?.removeEventListener("change", onUbah);
      media = window.matchMedia(`(resolution: ${dpr}dppx)`);
      media.addEventListener("change", onUbah);
    };
    pasang();
    return () => {
      media?.removeEventListener("change", onUbah);
      media = undefined;
    };
  }, [gambarKeKanvas]);

  // Dukungan layar penuh peramban; status layar penuh dipantau per peristiwa.
  const bisaLayarPenuh =
    typeof document !== "undefined" &&
    typeof document.documentElement.requestFullscreen === "function" &&
    typeof document.exitFullscreen === "function";

  useEffect(() => {
    if (!bisaLayarPenuh) return;
    const onUbah = (): void => {
      setLayarPenuh(document.fullscreenElement === wrapperRef.current);
    };
    document.addEventListener("fullscreenchange", onUbah);
    return () => {
      document.removeEventListener("fullscreenchange", onUbah);
    };
  }, [bisaLayarPenuh]);

  /**
   * Masuk atau keluar layar penuh; bila API ditolak atau tak tersedia,
   * browser mengisi seluruh jendela Jejak sebagai cadangan.
   */
  const toggleLayarPenuh = useCallback((): void => {
    const elemen = wrapperRef.current;
    if (elemen === null) return;
    if (document.fullscreenElement === elemen) {
      void document.exitFullscreen().catch(() => undefined);
      return;
    }
    if (isiJendela) {
      setIsiJendela(false);
      return;
    }
    if (!bisaLayarPenuh || layarPenuhGagal) {
      setIsiJendela(true);
      return;
    }
    void cobaLayarPenuh(elemen).then((hasil) => {
      if (fullscreenPath(hasil) === "isiJendela") {
        setLayarPenuhGagal(true);
        setIsiJendela(true);
      }
    });
  }, [bisaLayarPenuh, isiJendela, layarPenuhGagal]);

  useEffect(() => {
    if (!isiJendela) return;
    const onKunci = (event: KeyboardEvent): void => {
      if (!escapeMenutup(event)) return;
      event.preventDefault();
      event.stopPropagation();
      setIsiJendela(false);
    };
    document.addEventListener("keydown", onKunci);
    return () => {
      document.removeEventListener("keydown", onKunci);
    };
  }, [isiJendela]);

  /** Jalankan aksi browser; state dari respons langsung dipakai. */
  const jalankan = useCallback(async (aksi: () => Promise<BrowserActionResult>): Promise<boolean> => {
    setBusy(true);
    try {
      const hasil = await aksi();
      if (!hasil.ok) {
        setGalat(hasil.error ?? "Permintaan gagal.");
        if (hasil.status !== undefined) setStatus(hasil.status);
        return false;
      }
      setGalat(undefined);
      setStatus(undefined);
      if (hasil.state !== undefined) setState(hasil.state);
      return true;
    } finally {
      setBusy(false);
    }
  }, []);

  const navigate = useCallback(
    async (target: string): Promise<void> => {
      const trimmed = target.trim();
      if (trimmed === "") return;
      // Aliran yang sudah terputus (mis. browser ditutup) dinyalakan lagi.
      if (!streamAktif.current) setStreamKey((key) => key + 1);
      const ok = await jalankan(() => browserNavigate(trimmed));
      // Setelah sukses, kolom URL kembali mengikuti state server.
      if (ok) setSunting(false);
    },
    [jalankan],
  );

  const closeBrowser = useCallback(async (): Promise<void> => {
    const ok = await jalankan(browserClose);
    if (!ok) return;
    setState(undefined);
    decoderRef.current?.reset();
    gambarRef.current = undefined;
    rencanaRef.current = undefined;
    setAdaFrame(false);
    setDitutup(true);
    setIsiJendela(false);
  }, [jalankan]);

  const onUrlInput = (value: string): void => {
    setSunting(true);
    setKetikan(value);
  };

  const onUrlFocus = (): void => {
    setSunting(true);
    setKetikan(state?.url ?? "");
  };

  const onUrlBlur = (): void => {
    setSunting(false);
  };

  const onUrlSubmit = (): void => {
    const target = sunting ? ketikan : (state?.url ?? "");
    void navigate(target);
  };

  /* ---------- Kontrol langsung di kanvas ---------- */

  /** Ukuran tampilan halaman yang dipakai untuk pemetaan koordinat. */
  const viewportSekarang = useCallback((): BrowserViewportInfo => {
    // Ukuran halaman yang benar-benar digambar dipakai duluan supaya
    // koordinat klik cocok dengan isi layar.
    const rencana = rencanaRef.current;
    if (rencana !== undefined) return rencana.page;
    // Ukuran yang baru dikirim dipakai kalau belum ada gambar.
    return viewportTerkirim.current ?? viewport ?? VIEWPORT_BAWAAN;
  }, [viewport]);

  /** Kotak kanvas dalam piksel CSS. */
  const kotakKanvas = useCallback((): BrowserCanvasRect | undefined => {
    const canvas = canvasRef.current;
    if (canvas === null) return undefined;
    const rect = canvas.getBoundingClientRect();
    return { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
  }, []);

  /** Kirim satu event mouse ke antrean. */
  const kirimMouse = useCallback(
    (
      type: "move" | "down" | "up" | "wheel",
      event: MouseEvent,
      clickCount?: number,
    ): void => {
      const batcher = batcherRef.current;
      const kotak = kotakKanvas();
      if (batcher === undefined || kotak === undefined) return;
      const rencana = rencanaRef.current;
      batcher.push(
        mouseEventFrom(
          type,
          event,
          kotak,
          viewportSekarang(),
          clickCount,
          rencana?.draw,
          rencana?.dpr,
        ),
      );
    },
    [kotakKanvas, viewportSekarang],
  );

  /** Salin teks pilihan halaman ke clipboard pengguna. */
  const salin = useCallback(async (): Promise<void> => {
    const ok = await copySelectionToClipboard();
    if (!ok) tampilGalat(PESAN_SALIN_GAGAL);
  }, [tampilGalat]);

  const onPointerDown = (event: PointerEvent): void => {
    // Klik di kanvas memindahkan fokus ke mode kontrol.
    canvasRef.current?.focus();
    if (event.button === 2) klikKanan.current = true;
    kirimMouse("down", event, event.detail);
    try {
      canvasRef.current?.setPointerCapture(event.pointerId);
    } catch {
      // Tangkapan pointer ditolak; seret tetap jalan tanpa tangkapan.
    }
  };

  const onPointerUp = (event: PointerEvent): void => {
    if (event.button === 2) klikKanan.current = false;
    kirimMouse("up", event, event.detail);
    try {
      canvasRef.current?.releasePointerCapture(event.pointerId);
    } catch {
      // Tangkapan pointer sudah lepas.
    }
  };

  const onPointerMove = (event: PointerEvent): void => {
    kirimMouse("move", event);
  };

  const onWheel = (event: WheelEvent): void => {
    // Gulir dialihkan ke halaman; panel jangan ikut tergulir.
    event.preventDefault();
    kirimMouse("wheel", event);
  };

  const onContextMenu = (event: MouseEvent): void => {
    event.preventDefault();
    // Klik kanan biasanya sudah terkirim lewat pointerdown/pointerup.
    if (klikKanan.current) return;
    kirimMouse("down", event);
    kirimMouse("up", event);
  };

  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.isComposing) return;
    const batcher = batcherRef.current;
    if (batcher === undefined) return;
    const lower = event.key.toLowerCase();
    if ((event.metaKey || event.ctrlKey) && lower === "c") {
      event.preventDefault();
      void salin();
      return;
    }
    if ((event.metaKey || event.ctrlKey) && lower === "v") {
      // Ditangani event paste; tak dikirim sebagai tombol.
      return;
    }
    const kirim = keyEventFrom(event);
    if (kirim === undefined) return;
    // Tab diteruskan ke halaman, tapi tak dicegat supaya fokus bisa keluar
    // dari kanvas ke panel Jejak.
    if (event.key !== "Tab") event.preventDefault();
    batcher.push(kirim);
  };

  const onKeyUp = (event: KeyboardEvent): void => {
    if (event.isComposing) return;
    const batcher = batcherRef.current;
    if (batcher === undefined) return;
    const kirim = keyEventFrom(event);
    if (kirim === undefined) return;
    event.preventDefault();
    batcher.push(kirim);
  };

  const onPaste = (event: ClipboardEvent): void => {
    event.preventDefault();
    const batcher = batcherRef.current;
    if (batcher === undefined) return;
    const teks = event.clipboardData?.getData("text") ?? "";
    const kirim = textEvent(teks);
    if (kirim === undefined) return;
    batcher.push(kirim);
  };

  const onCompositionEnd = (event: CompositionEvent): void => {
    const batcher = batcherRef.current;
    if (batcher === undefined) return;
    // Hasil IME dikirim sebagai teks utuh, bukan sebagai tombol.
    const kirim = textEvent(event.data ?? "");
    if (kirim === undefined) return;
    batcher.push(kirim);
  };

  const gantiUkuran = (nilai: UkuranTampilan): void => {
    setUkuran(nilai);
    simpanUkuranTampilan(nilai);
  };

  const view = browserView({ status, message: galat, adaFrame, state });
  const dialog = dialogLabel(state?.lastDialog);

  if (view.kind === "mati") {
    const hint = featureOffHint("browser", fitur);
    return (
      <div class="jk-browser">
        <p class="jk-note" role="status">
          {hint.text}
        </p>
        {hint.locked ? (
          <p class="jk-note">
            Jalankan Jejak dengan <code>JEJAK_BROWSER=1</code> untuk menyalakannya.
          </p>
        ) : (
          <button type="button" class="jk-button" onClick={() => openFeatureSettings()}>
            Aktifkan di Pengaturan
          </button>
        )}
        <p class="jk-note">{NOTE}</p>
      </div>
    );
  }

  return (
    <div class={`jk-browser${isiJendela ? " jk-browser-isi-jendela" : ""}`} ref={wrapperRef} title={NOTE}>
      <BrowserToolbar
        state={state}
        editing={sunting}
        urlText={ketikan}
        onUrlInput={onUrlInput}
        onUrlFocus={onUrlFocus}
        onUrlBlur={onUrlBlur}
        onUrlSubmit={onUrlSubmit}
        onBack={() => void jalankan(browserBack)}
        onForward={() => void jalankan(browserForward)}
        onReload={() => void jalankan(browserReload)}
        onStop={() => void jalankan(browserStop)}
        onClose={() => void closeBrowser()}
        fullscreen={layarPenuh || isiJendela}
        onFullscreen={toggleLayarPenuh}
        ukuran={ukuran}
        onUkuran={gantiUkuran}
        sempit={sempit}
      />
      <BrowserTabStrip
        tabs={state?.tabs ?? []}
        activeId={activeTab(state)?.id}
        onActivate={(id) => void jalankan(() => browserActivateTab(id))}
        onClose={(id) => void jalankan(() => browserCloseTab(id))}
        onNew={() => void jalankan(() => browserNewTab(undefined))}
      />
      {view.kind === "galat" && (
        <p class="jk-error-line" role="alert">
          {view.pesan}
        </p>
      )}
      {galatInput !== undefined && (
        <p class="jk-error-line" role="alert">
          {galatInput}
        </p>
      )}
      {dialog !== "" && <p class="jk-note">{dialog}</p>}
      <BrowserAgentChip agent={state?.agent} />
      <div class="jk-browser-view" ref={viewRef}>
        {!adaFrame ? (
          <p class="jk-note jk-browser-waiting" role="status">
            {ditutup ? "Browser ditutup." : "Menunggu frame pertama…"}
          </p>
        ) : (
          <canvas
            ref={canvasRef}
            class="jk-browser-canvas"
            aria-label="Layar browser, klik untuk mengendalikan"
            tabIndex={0}
            onFocus={() => setFokus(true)}
            onBlur={() => setFokus(false)}
            onPointerDown={onPointerDown}
            onPointerUp={onPointerUp}
            onPointerMove={onPointerMove}
            onPointerEnter={() => pasangKursor(kursorRef.current)}
            onPointerLeave={() => pasangKursor("default")}
            onWheel={onWheel}
            onContextMenu={onContextMenu}
            onKeyDown={onKeyDown}
            onKeyUp={onKeyUp}
            onPaste={onPaste}
            onCompositionEnd={onCompositionEnd}
          />
        )}
        {busy && (
          <p class="jk-browser-overlay jk-browser-busy" role="status">
            Memproses…
          </p>
        )}
        {!fokus && adaFrame && (
          <p class="jk-browser-overlay jk-browser-hint">Klik layar untuk mengendalikan</p>
        )}
      </div>
    </div>
  );
}
