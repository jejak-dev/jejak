/**
 * Catatan console dan jaringan satu tab: murni, tanpa CDP, hanya di memori.
 *
 * Params CDP datang sebagai `unknown`; bentuk aneh diabaikan, tak pernah
 * melempar. Header, cookie, dan isi kiriman (postData) tak pernah disalin.
 */

import { redactSecrets } from "../security/redact";

export type ConsoleLevel = "error" | "warning" | "info";

export interface ConsoleEntry {
  seq: number;
  level: ConsoleLevel;
  text: string;
  location?: string;
  count: number;
}

export type NetworkState = "berjalan" | "selesai" | "gagal" | "dibatalkan";

export interface NetworkEntry {
  seq: number;
  requestId: string;
  loaderId?: string;
  method: string;
  url: string;
  type: string;
  status?: number;
  state: NetworkState;
  error?: string;
  mime?: string;
  /** Jam CDP (detik). */
  startedAt: number;
  durationMs?: number;
  /** Lompatan redirect: isi responsnya milik permintaan penerus. */
  redirected?: boolean;
}

/** Penghitung kumulatif galat console dan permintaan bermasalah. */
export interface LogTotals {
  galat: number;
  gagal: number;
}

export const MAX_CONSOLE_ENTRIES = 200;
export const MAX_NETWORK_ENTRIES = 300;
const MAX_TEXT = 1000;
const MAX_LOCATION = 200;
const MAX_URL = 500;
/** Teks dipangkas kasar dulu agar penyamaran tak memindai pesan raksasa. */
const MAX_TEXT_SCAN = 4 * MAX_TEXT;

/** Permintaan gagal atau dijawab dengan status galat. */
export function bermasalah(entry: NetworkEntry): boolean {
  return entry.state === "gagal" || (entry.status !== undefined && entry.status >= 400);
}

/** Koneksi yang memang dibiarkan terbuka, atau kiriman latar berkala. */
function koneksiPanjang(entry: NetworkEntry): boolean {
  return (
    ["EventSource", "WebSocket", "Ping"].includes(entry.type) || entry.mime === "text/event-stream"
  );
}

type Objek = Record<string, unknown>;

function objek(value: unknown): Objek | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
  return value as Objek;
}

function teks(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function angka(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

/** Satu properti preview objek; teks diberi tanda petik. */
function nilaiPreview(prop: Objek): string {
  const value = teks(prop.value) ?? "";
  if (prop.type === "string") return JSON.stringify(value);
  if (prop.type === "function") return "function";
  return value === "" ? (teks(prop.type) ?? "") : value;
}

/** `{a: 1, b: "x"}` atau `[1, 2]` dari preview objek biasa dan array. */
function susunPreview(preview: Objek, array: boolean): string | undefined {
  if (!Array.isArray(preview.properties)) return undefined;
  const bagian: string[] = [];
  for (const item of preview.properties) {
    const prop = objek(item);
    if (prop === undefined) continue;
    const nilai = nilaiPreview(prop);
    bagian.push(array ? nilai : `${teks(prop.name) ?? "?"}: ${nilai}`);
  }
  if (preview.overflow === true) bagian.push("…");
  return array ? `[${bagian.join(", ")}]` : `{${bagian.join(", ")}}`;
}

/** Teks satu argumen console (RemoteObject CDP). */
function teksArgumen(arg: unknown): string {
  const obj = objek(arg);
  if (obj === undefined) return "";
  if (obj.type === "undefined") return "undefined";
  if (obj.subtype === "null") return "null";
  if (typeof obj.value === "string") return obj.value;
  if (typeof obj.value === "number" || typeof obj.value === "boolean") return String(obj.value);
  const tak = teks(obj.unserializableValue);
  if (tak !== undefined) return tak;
  const preview = objek(obj.preview);
  // Error, Map, node DOM, dan sejenisnya lebih terbaca lewat description.
  if (preview !== undefined && (obj.subtype === undefined || obj.subtype === "array")) {
    const hasil = susunPreview(preview, obj.subtype === "array");
    if (hasil !== undefined) return hasil;
  }
  return teks(obj.description) ?? teks(obj.type) ?? "";
}

/** Gabungkan argumen console, termasuk penanda format pada argumen pertama. */
function susunPesan(args: unknown[]): string {
  const sisa = args.slice(1);
  const pertama = objek(args[0]);
  let awal = args.length > 0 ? teksArgumen(args[0]) : "";
  if (pertama?.type === "string") {
    awal = awal.replace(/%[sdifoOc%]/g, (penanda) => {
      if (penanda === "%%") return "%";
      if (sisa.length === 0) return penanda;
      const arg = sisa.shift();
      return penanda === "%c" ? "" : teksArgumen(arg);
    });
  }
  return [awal, ...sisa.map(teksArgumen)].join(" ").trim();
}

/** `url:baris`; nomor baris CDP mulai dari 0. */
function lokasi(url: unknown, baris: unknown): string | undefined {
  const alamat = teks(url);
  if (alamat === undefined || alamat === "") return undefined;
  const nomor = angka(baris);
  const hasil = nomor === undefined ? alamat : `${alamat}:${nomor + 1}`;
  return hasil.slice(0, MAX_LOCATION);
}

function lokasiStack(stack: unknown): string | undefined {
  const frames = objek(stack)?.callFrames;
  if (!Array.isArray(frames)) return undefined;
  const frame = objek(frames[0]);
  return frame === undefined ? undefined : lokasi(frame.url, frame.lineNumber);
}

export class PageLog {
  private seq = 0;
  private consoleList: ConsoleEntry[] = [];
  private networkList: NetworkEntry[] = [];
  /** Entri jaringan terbaru per requestId. */
  private readonly perRequest = new Map<string, NetworkEntry>();
  private readonly terhitung = new WeakSet<NetworkEntry>();
  private awalHalaman = 1;
  private awalSebelumnya = 1;
  private loaderHalaman: string | undefined;
  private galat = 0;
  private gagal = 0;
  private dimulai = 0;

  /** `Runtime.consoleAPICalled`. */
  consoleApi(params: unknown): void {
    const p = objek(params);
    const type = teks(p?.type);
    if (p === undefined || type === undefined || !Array.isArray(p.args)) return;
    if (["clear", "endGroup", "profile", "profileEnd"].includes(type)) return;
    const level =
      type === "error" || type === "assert" ? "error" : type === "warning" ? "warning" : "info";
    this.tambahConsole(level, susunPesan(p.args), lokasiStack(p.stackTrace), true);
  }

  /** `Runtime.exceptionThrown`. */
  exception(params: unknown): void {
    const details = objek(objek(params)?.exceptionDetails);
    if (details === undefined) return;
    const exception = objek(details.exception);
    let pesan = teks(exception?.description);
    if (pesan === undefined && exception !== undefined && exception.type !== "object") {
      pesan = `Uncaught ${teksArgumen(exception)}`;
    }
    pesan ??= teks(details.text);
    if (pesan === undefined) return;
    const tempat = lokasiStack(details.stackTrace) ?? lokasi(details.url, details.lineNumber);
    this.tambahConsole("error", pesan, tempat, true);
  }

  /** `Log.entryAdded`. */
  logEntry(params: unknown): void {
    const entry = objek(objek(params)?.entry);
    const pesan = teks(entry?.text);
    if (entry === undefined || pesan === undefined) return;
    const level =
      entry.level === "error" ? "error" : entry.level === "warning" ? "warning" : "info";
    // Galat sumber jaringan sudah terhitung sebagai permintaan bermasalah.
    this.tambahConsole(level, pesan, lokasi(entry.url, entry.lineNumber), entry.source !== "network");
  }

  /** `Network.requestWillBeSent`. */
  requestWillBeSent(params: unknown): void {
    const p = objek(params);
    const request = objek(p?.request);
    const requestId = teks(p?.requestId);
    const url = teks(request?.url);
    if (p === undefined || requestId === undefined || url === undefined) return;
    const waktu = angka(p.timestamp) ?? 0;
    const lama = this.perRequest.get(requestId);
    const redirect = objek(p.redirectResponse);
    if (lama !== undefined && redirect !== undefined) {
      lama.status = angka(redirect.status);
      lama.mime = teks(redirect.mimeType);
      lama.redirected = true;
      this.tutup(lama, "selesai", waktu);
    }
    if (/^(data|blob):/i.test(url)) return;
    const loaderId = teks(p.loaderId);
    const entry: NetworkEntry = {
      seq: ++this.seq,
      requestId,
      ...(loaderId === undefined ? {} : { loaderId }),
      method: (teks(request?.method) ?? "GET").slice(0, 16),
      url: url.slice(0, MAX_URL),
      type: teks(p.type) ?? "Other",
      state: "berjalan",
      startedAt: waktu,
    };
    this.networkList.push(entry);
    if (!koneksiPanjang(entry)) this.dimulai += 1;
    this.perRequest.set(requestId, entry);
    while (this.networkList.length > MAX_NETWORK_ENTRIES) {
      const buang = this.networkList.shift();
      if (buang !== undefined) this.lupakan(buang);
    }
  }

  /** `Network.responseReceived`. */
  responseReceived(params: unknown): void {
    const p = objek(params);
    const entry = this.cari(p?.requestId);
    const response = objek(p?.response);
    if (p === undefined || entry === undefined || response === undefined) return;
    const status = angka(response.status);
    if (status !== undefined) entry.status = status;
    const mime = teks(response.mimeType);
    if (mime !== undefined) entry.mime = mime.slice(0, 100);
    const type = teks(p.type);
    if (type !== undefined) entry.type = type;
    this.hitung(entry);
  }

  /** `Network.loadingFinished`. */
  loadingFinished(params: unknown): void {
    const p = objek(params);
    const entry = this.cari(p?.requestId);
    if (entry !== undefined) this.tutup(entry, "selesai", angka(p?.timestamp));
  }

  /** `Network.loadingFailed`. */
  loadingFailed(params: unknown): void {
    const p = objek(params);
    const entry = this.cari(p?.requestId);
    if (p === undefined || entry === undefined) return;
    const alasan = teks(p.blockedReason);
    const pesan = [teks(p.errorText), alasan === undefined ? undefined : `(${alasan})`]
      .filter((bagian) => bagian !== undefined && bagian !== "")
      .join(" ");
    if (pesan !== "") entry.error = pesan.slice(0, 200);
    this.tutup(entry, p.canceled === true ? "dibatalkan" : "gagal", angka(p.timestamp));
  }

  /** Frame utama berpindah dokumen: mulai halaman baru. */
  tandaiHalaman(loaderId?: unknown): void {
    const loader = teks(loaderId);
    if (loader !== undefined && loader === this.loaderHalaman) return;
    this.loaderHalaman = loader;
    // Permintaan dokumen sudah tercatat sebelum navigasi di-commit.
    const dokumen = this.networkList.find(
      (entry) => entry.requestId === loader && entry.seq >= this.awalHalaman,
    );
    this.awalSebelumnya = this.awalHalaman;
    this.awalHalaman = dokumen?.seq ?? this.seq + 1;
    this.consoleList = this.consoleList.filter((entry) => entry.seq >= this.awalSebelumnya);
    for (const entry of this.networkList) {
      if (entry.seq < this.awalSebelumnya) this.lupakan(entry);
    }
    this.networkList = this.networkList.filter((entry) => entry.seq >= this.awalSebelumnya);
  }

  /** Pesan console halaman sekarang, atau halaman sebelumnya. */
  consoleEntries(previous = false): ConsoleEntry[] {
    return this.halaman(this.consoleList, previous);
  }

  /** Permintaan halaman sekarang, atau halaman sebelumnya. */
  networkEntries(previous = false): NetworkEntry[] {
    return this.halaman(this.networkList, previous);
  }

  /** Galat dan kegagalan baru sesudah penanda (hasil `ringkas()` terdahulu). */
  ringkas(sejak?: LogTotals): LogTotals {
    return { galat: this.galat - (sejak?.galat ?? 0), gagal: this.gagal - (sejak?.gagal ?? 0) };
  }

  /**
   * Cacah permintaan yang pernah dimulai. Dipakai menunggu jaringan tenang:
   * permintaan yang mulai dan selesai di antara dua jajak tetap terlihat.
   */
  permintaanDimulai(): number {
    return this.dimulai;
  }

  /** Permintaan halaman sekarang yang masih berjalan, tanpa koneksi panjang. */
  berjalan(): number {
    return this.networkEntries().filter(
      (entry) => entry.state === "berjalan" && !koneksiPanjang(entry),
    ).length;
  }

  private halaman<T extends { seq: number }>(daftar: T[], previous: boolean): T[] {
    return daftar
      .filter((entry) =>
        previous
          ? entry.seq >= this.awalSebelumnya && entry.seq < this.awalHalaman
          : entry.seq >= this.awalHalaman,
      )
      .map((entry) => ({ ...entry }));
  }

  private tambahConsole(
    level: ConsoleLevel,
    pesan: string,
    location: string | undefined,
    dihitung: boolean,
  ): void {
    // Disamarkan sebelum dipotong: rahasia yang terbelah bisa lolos penyamar.
    const text = redactSecrets(pesan.slice(0, MAX_TEXT_SCAN)).text.slice(0, MAX_TEXT);
    if (level === "error" && dihitung) this.galat += 1;
    const akhir = this.consoleList.at(-1);
    if (
      akhir !== undefined &&
      akhir.seq >= this.awalHalaman &&
      akhir.level === level &&
      akhir.text === text &&
      akhir.location === location
    ) {
      akhir.count += 1;
      return;
    }
    this.consoleList.push({
      seq: ++this.seq,
      level,
      text,
      ...(location === undefined ? {} : { location }),
      count: 1,
    });
    if (this.consoleList.length > MAX_CONSOLE_ENTRIES) this.consoleList.shift();
  }

  private cari(requestId: unknown): NetworkEntry | undefined {
    return typeof requestId === "string" ? this.perRequest.get(requestId) : undefined;
  }

  private tutup(entry: NetworkEntry, state: NetworkState, waktu: number | undefined): void {
    entry.state = state;
    if (waktu !== undefined) {
      entry.durationMs = Math.max(0, Math.round((waktu - entry.startedAt) * 1000));
    }
    this.hitung(entry);
  }

  /** Tiap permintaan bermasalah dihitung sekali, saat pertama kali terlihat. */
  private hitung(entry: NetworkEntry): void {
    if (!bermasalah(entry) || this.terhitung.has(entry)) return;
    this.terhitung.add(entry);
    this.gagal += 1;
  }

  private lupakan(entry: NetworkEntry): void {
    if (this.perRequest.get(entry.requestId) === entry) this.perRequest.delete(entry.requestId);
  }
}
