/**
 * Klien soket input browser: murni, tanpa DOM.
 *
 * Protokol (`/api/browser/input/ws`): klien mengirim `{id, events}`; server
 * membalas `{id, ok}` setelah batch diterapkan, dan `{cursor}` saat bentuk
 * kursor berubah. Selagi soket tak tersambung, batch dikirim lewat POST satu
 * per satu supaya urutannya terjaga.
 */

import { browserSendInput, type BrowserInputEvent } from "./browser";

/** Bentuk kursor yang boleh dipasang; selain ini menjadi "default". */
const KURSOR_SAH = new Set(
  (
    "default pointer text vertical-text move grab grabbing not-allowed no-drop wait progress help " +
    "crosshair cell copy alias context-menu zoom-in zoom-out none all-scroll col-resize row-resize " +
    "n-resize e-resize s-resize w-resize ne-resize nw-resize se-resize sw-resize ew-resize " +
    "ns-resize nesw-resize nwse-resize"
  ).split(" "),
);

const DEFAULT_BACKOFF_MS = [250, 500, 1000, 2000, 4000];

/** Kegagalan saat soket putus baru dilaporkan bila selama ini belum tersambung lagi. */
const TENGGANG_GALAT_MS = 3000;

export interface InputSocketLike {
  send(data: string): void;
  close(): void;
  onopen: ((e: unknown) => void) | null;
  onmessage: ((e: { data: unknown }) => void) | null;
  onclose: ((e: unknown) => void) | null;
  onerror: ((e: unknown) => void) | null;
}

export interface BrowserInputSocketOptions {
  url: string;
  createSocket?: (url: string) => InputSocketLike;
  fetch?: typeof fetch;
  onCursor?: (cursor: string) => void;
  /** Ada batch yang gagal dan perlu diberitahukan ke pengguna. */
  onError?: () => void;
  backoffMs?: number[];
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (h: unknown) => void;
}

export interface BrowserInputSocket {
  /** Kirim satu batch; `false` bila gagal atau tak diketahui sampai. */
  send(events: BrowserInputEvent[]): Promise<boolean>;
  close(): void;
}

export function connectBrowserInput(options: BrowserInputSocketOptions): BrowserInputSocket {
  const backoff = options.backoffMs ?? DEFAULT_BACKOFF_MS;
  const setTimer = options.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
  const clearTimer =
    options.clearTimer ?? ((handle) => clearTimeout(handle as ReturnType<typeof setTimeout>));
  const createSocket =
    options.createSocket ?? ((url: string) => new WebSocket(url) as InputSocketLike);

  let socket: InputSocketLike | undefined;
  let connected = false;
  let stopped = false;
  let retryIndex = 0;
  let retryTimer: unknown;
  let galatTimer: unknown;
  let nomor = 0;
  /** Batch lewat soket yang belum dibalas. */
  const menunggu = new Map<number, (ok: boolean) => void>();
  /** Antrean POST cadangan dan jumlah batch yang masih di dalamnya. */
  let rantai: Promise<unknown> = Promise.resolve();
  let diRantai = 0;

  const batalGalat = (): void => {
    if (galatTimer === undefined) return;
    clearTimer(galatTimer);
    galatTimer = undefined;
  };

  /** Galat saat terputus ditahan dulu; sambung ulang yang cepat membatalkannya. */
  const tundaGalat = (): void => {
    if (stopped || galatTimer !== undefined) return;
    galatTimer = setTimer(() => {
      galatTimer = undefined;
      options.onError?.();
    }, TENGGANG_GALAT_MS);
  };

  const gagal = (): void => {
    if (stopped) return;
    if (connected) options.onError?.();
    else tundaGalat();
  };

  const terputus = (): void => {
    connected = false;
    socket = undefined;
    options.onCursor?.("default");
    // Tak dikirim ulang: server mungkin sudah menerapkannya (klik ganda).
    const tertunda = [...menunggu.values()];
    menunggu.clear();
    for (const selesai of tertunda) selesai(false);
    if (tertunda.length > 0) tundaGalat();
  };

  const terima = (data: unknown): void => {
    if (typeof data !== "string") return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(data);
    } catch {
      return;
    }
    if (parsed === null || typeof parsed !== "object") return;
    const pesan = parsed as { id?: unknown; ok?: unknown; cursor?: unknown };
    if (typeof pesan.cursor === "string") {
      options.onCursor?.(KURSOR_SAH.has(pesan.cursor) ? pesan.cursor : "default");
      return;
    }
    if (typeof pesan.id !== "number") return;
    const selesai = menunggu.get(pesan.id);
    if (selesai === undefined) return;
    menunggu.delete(pesan.id);
    if (pesan.ok !== true) gagal();
    selesai(pesan.ok === true);
  };

  const sambungUlang = (): void => {
    if (stopped) return;
    const delay = backoff[Math.min(retryIndex, backoff.length - 1)] ?? 0;
    retryIndex += 1;
    retryTimer = setTimer(() => {
      retryTimer = undefined;
      open();
    }, delay);
  };

  const open = (): void => {
    if (stopped) return;
    let next: InputSocketLike;
    try {
      next = createSocket(options.url);
    } catch {
      sambungUlang();
      return;
    }
    socket = next;
    next.onopen = () => {
      if (socket !== next) return;
      connected = true;
      retryIndex = 0;
      batalGalat();
    };
    next.onmessage = (event) => {
      if (socket === next) terima(event.data);
    };
    next.onclose = () => {
      if (socket !== next) return;
      terputus();
      sambungUlang();
    };
    next.onerror = () => {};
  };

  const lewatSoket = (events: BrowserInputEvent[]): Promise<boolean> =>
    new Promise((resolve) => {
      nomor += 1;
      menunggu.set(nomor, resolve);
      try {
        socket?.send(JSON.stringify({ id: nomor, events }));
      } catch {
        menunggu.delete(nomor);
        gagal();
        resolve(false);
      }
    });

  const send = (events: BrowserInputEvent[]): Promise<boolean> => {
    if (stopped) return Promise.resolve(false);
    if (connected && diRantai === 0) return lewatSoket(events);
    diRantai += 1;
    return new Promise((resolve) => {
      rantai = rantai.then(async () => {
        diRantai -= 1;
        if (stopped) {
          resolve(false);
        } else if (connected) {
          // Tersambung selagi menunggu giliran; balasan tak menahan antrean.
          void lewatSoket(events).then(resolve);
        } else {
          const ok = await browserSendInput(events, options.fetch ?? fetch);
          if (!ok) gagal();
          resolve(ok);
        }
      });
    });
  };

  open();

  return {
    send,
    close(): void {
      stopped = true;
      connected = false;
      batalGalat();
      if (retryTimer !== undefined) clearTimer(retryTimer);
      retryTimer = undefined;
      const tertunda = [...menunggu.values()];
      menunggu.clear();
      for (const selesai of tertunda) selesai(false);
      const current = socket;
      socket = undefined;
      current?.close();
    },
  };
}

export function browserInputWsUrl(location?: { protocol: string; host: string }): string {
  const loc = location ?? globalThis.location;
  const scheme = loc.protocol === "https:" ? "wss:" : "ws:";
  return `${scheme}//${loc.host}/api/browser/input/ws`;
}
