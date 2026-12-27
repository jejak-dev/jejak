import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { ApiError, type ApiClient } from "../lib/api";
import {
  ANDROID_QUALITIES,
  ANDROID_QUALITY_LABELS,
  INPUT_GUARD,
  PointerSender,
  contentBox,
  isAndroidQuality,
  keyAction,
  pasteMessage,
  readAndroidQuality,
  toDevicePoint,
  typedMessages,
  wheelDelta,
  writeAndroidQuality,
  type AndroidClientMessage,
  type AndroidDevice,
  type AndroidKey,
  type AndroidQuality,
  type AndroidStatus,
} from "../lib/android-input";
import {
  androidWsUrl,
  connectAndroid,
  nativeDecoderFactory,
  nativeScheduler,
  type AndroidPhase,
  type AndroidStream,
  type AndroidStreamOptions,
} from "../lib/android-stream";
import { featureOffHint, openFeatureSettings, type FeatureState } from "../lib/features";
import { Select, type SelectOption } from "./Select";

/** Bagian aliran yang bisa diganti di tes. */
export type AndroidStreamDeps = Partial<
  Pick<
    AndroidStreamOptions,
    "createDecoder" | "createChunk" | "createSocket" | "scheduler" | "setTimer" | "clearTimer"
  >
>;

export interface AndroidTabProps {
  api: ApiClient;
  /** Lampirkan berkas ke pesan utama; tidak mengirim apa pun. */
  onAttach?: (files: File[]) => void;
  deps?: AndroidStreamDeps;
  /** Jeda penyegaran daftar perangkat (ms). */
  pollMs?: number;
  /** Lama tersembunyi sebelum aliran ditutup (ms). */
  hiddenMs?: number;
}

const UNAUTHORIZED_HINT = "Buka kunci HP lalu ketuk Izinkan pada pertanyaan USB debugging.";
const UNSUPPORTED =
  "Layar Android butuh WebCodecs (VideoDecoder). Peramban atau OS ini terlalu lama, atau Jejak dibuka lewat http dari perangkat lain.";
const AVD_PREFIX = "avd:";

const QUALITY_OPTIONS: SelectOption[] = ANDROID_QUALITIES.map((value) => ({
  value,
  label: ANDROID_QUALITY_LABELS[value],
}));

const NAV_KEYS: readonly (readonly [AndroidKey, string])[] = [
  ["back", "Kembali"],
  ["home", "Beranda"],
  ["recents", "Terkini"],
];
const DEVICE_KEYS: readonly (readonly [AndroidKey, string])[] = [
  ["volume-down", "Volume −"],
  ["volume-up", "Volume +"],
  ["power", "Daya"],
];

const PHASE_TEXT: Record<AndroidPhase | "diam", string> = {
  diam: "Tidak tersambung",
  menyambung: "Menyambung…",
  tersambung: "Tersambung",
  "menyambung-ulang": "Menyambung ulang…",
  putus: "Terputus",
  selesai: "Sesi berakhir",
};

function errorText(caught: unknown): string {
  return caught instanceof Error && caught.message !== "" ? caught.message : "Permintaan gagal.";
}

function deviceOptions(status: AndroidStatus): SelectOption[] {
  const devices = status.devices.map((device) => ({
    value: device.serial,
    label: `${device.name} · ${device.kind === "emulator" ? "Emulator" : device.tablet === true ? "Tablet" : "HP"}`,
    ...(device.state === "siap"
      ? {}
      : { hint: device.state === "offline" ? "offline" : "belum diizinkan" }),
  }));
  const stopped = status.avds
    .filter((avd) => avd.serial === undefined)
    .map((avd) => ({ value: `${AVD_PREFIX}${avd.name}`, label: `Nyalakan ${avd.name}` }));
  return [...devices, ...stopped];
}

function screenshotName(now: Date): string {
  const stamp = now.toISOString().replace(/[-:]/g, "").replace(/\..*/, "").replace("T", "-");
  return `android-${stamp}.png`;
}

export function AndroidTab({
  api,
  onAttach,
  deps,
  pollMs = 3000,
  hiddenMs = 30_000,
}: AndroidTabProps) {
  const createDecoder = useMemo(() => deps?.createDecoder ?? nativeDecoderFactory(), [deps]);
  const scheduler = useMemo(() => deps?.scheduler ?? nativeScheduler(), [deps]);
  const [status, setStatus] = useState<AndroidStatus | undefined>(undefined);
  const [off, setOff] = useState(false);
  const [feature, setFeature] = useState<FeatureState | undefined>(undefined);
  const [serial, setSerial] = useState<string | undefined>(undefined);
  const [quality, setQuality] = useState<AndroidQuality>(readAndroidQuality);
  const [phase, setPhase] = useState<AndroidPhase | "diam">("diam");
  const [attempt, setAttempt] = useState(0);
  const [paused, setPaused] = useState(false);
  const [starting, setStarting] = useState<string | undefined>(undefined);
  const [error, setError] = useState<string | undefined>(undefined);
  const [notice, setNotice] = useState<string | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<AndroidStream | undefined>(undefined);
  const textRef = useRef<HTMLTextAreaElement | null>(null);
  const composingRef = useRef(false);
  const stoppedRef = useRef<string | undefined>(undefined);

  const send = useCallback((message: AndroidClientMessage | undefined): void => {
    if (message !== undefined) streamRef.current?.send(message);
  }, []);
  const pointers = useMemo(() => new PointerSender(send, scheduler), [send, scheduler]);

  const refresh = useCallback(async (): Promise<void> => {
    try {
      const next = await api.getAndroid();
      setStatus(next);
      setOff(false);
    } catch (caught) {
      if (caught instanceof ApiError && caught.status === 503) {
        setOff(true);
        void api
          .getFeatures()
          .then((features) => setFeature(features.android))
          .catch(() => undefined);
        return;
      }
      setError(errorText(caught));
    }
  }, [api]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const linked = phase === "menyambung" || phase === "tersambung" || phase === "menyambung-ulang";

  useEffect(() => {
    if (linked || off) return;
    const timer = setInterval(() => {
      if (!document.hidden) void refresh();
    }, pollMs);
    return () => clearInterval(timer);
  }, [linked, off, pollMs, refresh]);

  const selected: AndroidDevice | undefined = status?.devices.find((d) => d.serial === serial);
  const ready = selected?.state === "siap";

  // Pilihan otomatis: AVD yang baru dinyalakan, atau satu-satunya perangkat siap.
  useEffect(() => {
    if (status === undefined) return;
    if (starting !== undefined) {
      const avd = status.avds.find((entry) => entry.name === starting);
      const up = status.devices.find((d) => d.serial === avd?.serial && d.state === "siap");
      if (up !== undefined) {
        setStarting(undefined);
        setSerial(up.serial);
      }
      return;
    }
    if (serial !== undefined) {
      if (!status.devices.some((d) => d.serial === serial)) setSerial(undefined);
      return;
    }
    const usable = status.devices.filter(
      (d) => d.state === "siap" && d.serial !== stoppedRef.current,
    );
    if (usable.length === 1) setSerial(usable[0]?.serial);
  }, [status, serial, starting]);

  useEffect(() => {
    if (off || paused || !ready || serial === undefined || createDecoder === undefined) return;
    setError(undefined);
    setNotice(undefined);
    const stream = connectAndroid({
      ...deps,
      url: androidWsUrl(serial, quality),
      canvas: () => canvasRef.current,
      createDecoder,
      scheduler,
      onPhase: (next) => {
        if (next !== "tersambung") pointers.cancelAll();
        if (next === "tersambung") setError(undefined);
        setPhase(next);
      },
      onMessage: setError,
      onQuality: (next, reason) =>
        setNotice(
          `Kualitas sekarang ${ANDROID_QUALITY_LABELS[next]}${reason === "" ? "" : `: ${reason}`}`,
        ),
    });
    streamRef.current = stream;
    return () => {
      pointers.cancelAll();
      stream.close();
      streamRef.current = undefined;
      setPhase("diam");
    };
  }, [off, paused, ready, serial, quality, attempt, createDecoder, scheduler, pointers, deps]);

  // Tersembunyi lama: aliran ditutup, lalu disambung lagi saat terlihat.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onVisibility = (): void => {
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
      if (document.hidden) timer = setTimeout(() => setPaused(true), hiddenMs);
      else setPaused(false);
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [hiddenMs]);

  const choose = async (value: string): Promise<void> => {
    setError(undefined);
    stoppedRef.current = undefined;
    if (!value.startsWith(AVD_PREFIX)) {
      setStarting(undefined);
      setSerial(value);
      setAttempt((n) => n + 1);
      return;
    }
    const name = value.slice(AVD_PREFIX.length);
    setSerial(undefined);
    setStarting(name);
    try {
      await api.startAndroidAvd(name);
      await refresh();
    } catch (caught) {
      setStarting(undefined);
      setError(errorText(caught));
    }
  };

  const stopEmulator = async (target: string): Promise<void> => {
    setBusy(true);
    try {
      stoppedRef.current = target;
      setSerial(undefined);
      await api.stopAndroidAvd(target);
      await refresh();
    } catch (caught) {
      setError(errorText(caught));
    } finally {
      setBusy(false);
    }
  };

  const attach = async (target: string): Promise<void> => {
    if (onAttach === undefined) return;
    setBusy(true);
    setError(undefined);
    try {
      const blob = await api.androidScreenshot(target);
      onAttach([new File([blob], screenshotName(new Date()), { type: "image/png" })]);
      setNotice("Tangkapan layar dilampirkan ke pesan.");
    } catch (caught) {
      setError(errorText(caught));
    } finally {
      setBusy(false);
    }
  };

  /* ---------- Masukan ---------- */

  const locate = (event: MouseEvent) => {
    const canvas = canvasRef.current;
    if (canvas === null) return undefined;
    const content = contentBox(canvas.getBoundingClientRect(), canvas.width, canvas.height);
    return toDevicePoint(event.clientX, event.clientY, content);
  };

  const focusText = (): void => textRef.current?.focus({ preventScroll: true });

  /** Kembalikan textarea ke penjaganya, kursor di belakangnya. */
  const resetText = (): void => {
    const field = textRef.current;
    if (field === null) return;
    field.value = INPUT_GUARD;
    field.setSelectionRange?.(INPUT_GUARD.length, INPUT_GUARD.length);
  };

  const onPointerDown = (event: PointerEvent): void => {
    if (event.button > 0) return;
    const point = locate(event);
    if (point === undefined || !point.inside) return;
    event.preventDefault();
    // Sentuhan tidak memfokuskan supaya papan ketik HP tidak muncul tiap ketukan.
    if (event.pointerType !== "touch") focusText();
    try {
      canvasRef.current?.setPointerCapture(event.pointerId);
    } catch {
      // Tangkapan pointer ditolak; sentuhan tetap dikirim.
    }
    pointers.down(event.pointerId, point);
  };

  const onPointerMove = (event: PointerEvent): void => {
    if (!pointers.has(event.pointerId)) return;
    const point = locate(event);
    if (point !== undefined) pointers.move(event.pointerId, point);
  };

  const onPointerUp = (event: PointerEvent): void => {
    if (!pointers.has(event.pointerId)) return;
    const point = locate(event);
    if (point !== undefined) pointers.up(event.pointerId, point);
  };

  const onPointerCancel = (event: PointerEvent): void => pointers.cancel(event.pointerId);

  const onWheel = (event: WheelEvent): void => {
    event.preventDefault();
    const point = locate(event);
    if (point === undefined || !point.inside) return;
    const delta = wheelDelta(event.deltaX, event.deltaY, event.deltaMode);
    pointers.scroll(point, delta.dx, delta.dy);
  };

  const onKeyDown = (event: KeyboardEvent): void => {
    // Pintasan aplikasi lewat apa adanya; selain itu tidak boleh sampai ke pendengar lain.
    if (event.key !== "Escape" && (event.ctrlKey || event.metaKey || event.altKey)) return;
    event.stopPropagation();
    const action = keyAction(event);
    if (action === undefined) return;
    event.preventDefault();
    if (action === "lepas") textRef.current?.blur();
    else send(action);
  };

  const onPaste = (event: ClipboardEvent): void => {
    event.preventDefault();
    send(pasteMessage(event.clipboardData?.getData("text") ?? ""));
  };

  // Isi textarea adalah sumber kebenaran; setelah dikirim dikosongkan, jadi peristiwa
  // susulan (urutan WebKit dan Chromium berbeda) tidak mengirim ulang.
  const flushText = (inputType?: string): void => {
    const field = textRef.current;
    if (field === null || field.value === INPUT_GUARD) return;
    for (const message of typedMessages(field.value, inputType)) send(message);
    resetText();
  };

  const onInput = (event: Event): void => {
    const input = event as InputEvent;
    if (composingRef.current || input.isComposing) return;
    flushText(input.inputType);
  };

  const onCompositionEnd = (): void => {
    composingRef.current = false;
    // Komposisi yang dibatalkan bisa meninggalkan textarea kosong; itu bukan Backspace.
    if (textRef.current?.value === "") resetText();
    else flushText();
  };

  const toggleKeyboard = (): void => {
    if (document.activeElement === textRef.current) textRef.current?.blur();
    else focusText();
  };

  if (off) {
    const hint = featureOffHint("android", feature);
    return (
      <div class="jk-android jk-android-off">
        <p class="jk-note" role="status">
          {hint.text}
        </p>
        {hint.locked ? (
          <p class="jk-note">
            Jalankan Jejak dengan <code>JEJAK_ANDROID=1</code> untuk menyalakannya.
          </p>
        ) : (
          <button type="button" class="jk-button" onClick={() => openFeatureSettings()}>
            Aktifkan di Pengaturan
          </button>
        )}
      </div>
    );
  }

  const tools = status?.tools;
  const toolProblem =
    tools === undefined
      ? undefined
      : (tools.problem ??
        (tools.adb && tools.scrcpy !== null
          ? undefined
          : "adb atau scrcpy tidak ditemukan. Pasang scrcpy (macOS: brew install scrcpy)."));
  const options = status === undefined ? [] : deviceOptions(status);
  const unauthorized =
    selected?.state === "belum-diizinkan" ||
    (selected === undefined &&
      status !== undefined &&
      !status.devices.some((d) => d.state === "siap") &&
      status.devices.some((d) => d.state === "belum-diizinkan"));

  let placeholder: string | undefined;
  if (createDecoder === undefined) placeholder = UNSUPPORTED;
  else if (status === undefined) placeholder = "Memuat perangkat…";
  else if (starting !== undefined) placeholder = `Menyalakan ${starting}…`;
  else if (unauthorized) placeholder = UNAUTHORIZED_HINT;
  else if (options.length === 0) {
    placeholder =
      "Tidak ada perangkat. Nyalakan emulator atau hubungkan HP/tablet lewat USB. Bila sudah tercolok tapi belum muncul, nyalakan USB debugging di Opsi developer perangkat.";
  } else if (selected === undefined) placeholder = "Pilih perangkat.";
  else if (selected.state === "offline") placeholder = "Perangkat offline.";

  const inactive = phase !== "tersambung";
  const showCanvas = phase !== "diam" && placeholder === undefined;

  const keyButton = ([key, label]: readonly [AndroidKey, string]) => (
    <button
      key={key}
      type="button"
      class="jk-link-btn"
      disabled={inactive}
      onClick={() => send({ t: "key", k: key })}
    >
      {label}
    </button>
  );

  return (
    <div class="jk-android">
      <div class="jk-android-bar">
        <span class="jk-android-device">
          <Select
            size="compact"
            ariaLabel="Perangkat Android"
            value={starting === undefined ? (serial ?? "") : `${AVD_PREFIX}${starting}`}
            options={options}
            placeholder={options.length === 0 ? "Tidak ada perangkat" : "Pilih perangkat"}
            disabled={options.length === 0}
            onChange={(value) => void choose(value)}
          />
        </span>
        <Select
          size="compact"
          class="jk-android-quality"
          ariaLabel="Kualitas video"
          value={quality}
          options={QUALITY_OPTIONS}
          onChange={(value) => {
            if (!isAndroidQuality(value)) return;
            writeAndroidQuality(value);
            setQuality(value);
          }}
        />
        <span class="jk-android-status" role="status">
          {phase === "tersambung" && <span class="jk-android-dot" aria-hidden="true" />}
          {PHASE_TEXT[phase]}
        </span>
        {(phase === "putus" || phase === "selesai") && (
          <button type="button" class="jk-link-btn" onClick={() => setAttempt((n) => n + 1)}>
            Sambungkan lagi
          </button>
        )}
      </div>
      {toolProblem !== undefined && (
        <p class="jk-note jk-android-line" role="status">
          {toolProblem}
        </p>
      )}
      {error !== undefined && (
        <p class="jk-error-line" role="alert">
          {error}
        </p>
      )}
      {notice !== undefined && <p class="jk-note jk-android-line">{notice}</p>}
      <div class="jk-android-view">
        <canvas
          ref={canvasRef}
          class="jk-android-canvas"
          hidden={!showCanvas}
          aria-label="Layar Android; ketuk untuk mengendalikan"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerCancel}
          onLostPointerCapture={onPointerCancel}
          onWheel={onWheel}
          onContextMenu={(event) => event.preventDefault()}
        />
        <textarea
          ref={textRef}
          class="jk-android-input"
          aria-label="Ketik ke perangkat Android"
          autocapitalize="off"
          autocorrect="off"
          autocomplete="off"
          spellcheck={false}
          rows={1}
          onFocus={() => {
            composingRef.current = false;
            resetText();
          }}
          onBlur={() => {
            composingRef.current = false;
            pointers.cancelAll();
          }}
          onKeyDown={onKeyDown}
          onPaste={onPaste}
          onInput={onInput}
          onCompositionStart={() => {
            composingRef.current = true;
          }}
          onCompositionEnd={onCompositionEnd}
        />
        {placeholder !== undefined && <p class="jk-note jk-android-empty">{placeholder}</p>}
      </div>
      <div class="jk-android-keys">
        {NAV_KEYS.map(keyButton)}
        <button
          type="button"
          class="jk-link-btn"
          disabled={inactive}
          onClick={() => send({ t: "rotate" })}
        >
          Putar
        </button>
        {DEVICE_KEYS.map(keyButton)}
        <button
          type="button"
          class="jk-link-btn jk-android-keyboard"
          disabled={inactive}
          // Fokus textarea tidak boleh lepas sebelum klik diproses.
          onPointerDown={(event) => event.preventDefault()}
          onClick={toggleKeyboard}
        >
          Papan ketik
        </button>
        {onAttach !== undefined && (
          <button
            type="button"
            class="jk-link-btn"
            disabled={!ready || busy}
            onClick={() => serial !== undefined && void attach(serial)}
          >
            Lampirkan ke chat
          </button>
        )}
        {selected?.owned === true && selected.kind === "emulator" && (
          <button
            type="button"
            class="jk-link-btn"
            disabled={busy}
            onClick={() => void stopEmulator(selected.serial)}
          >
            Matikan emulator
          </button>
        )}
      </div>
    </div>
  );
}
