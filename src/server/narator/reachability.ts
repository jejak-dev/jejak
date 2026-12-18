import { connect } from "node:net";

/** Batas waktu cek sambungan ke server model sebelum narator dipanggil. */
export const REACHABILITY_TIMEOUT_MS = 3_000;

/** Pembuka sambungan TCP; diinjeksi supaya bisa diuji tanpa jaringan. */
export type TcpProbe = (host: string, port: number, timeoutMs: number) => Promise<boolean>;

/** Sambungan TCP sungguhan: `true` bila berhasil tersambung sebelum batas waktu. */
export const tcpProbe: TcpProbe = (host, port, timeoutMs) =>
  new Promise((resolve) => {
    const socket = connect({ host, port });
    let selesai = false;
    const akhiri = (hasil: boolean): void => {
      if (selesai) return;
      selesai = true;
      clearTimeout(timer);
      socket.destroy();
      resolve(hasil);
    };
    const timer = setTimeout(() => akhiri(false), timeoutMs);
    socket.once("connect", () => akhiri(true));
    socket.once("error", () => akhiri(false));
  });

/** Host dan port dari base URL provider; `undefined` bila URL tak bisa diurai. */
export function endpointOf(baseUrl: string): { host: string; port: number } | undefined {
  let url: URL;
  try {
    url = new URL(baseUrl);
  } catch {
    return undefined;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return undefined;
  const host = url.hostname.replace(/^\[(.*)\]$/, "$1");
  if (host === "") return undefined;
  const port = url.port !== "" ? Number(url.port) : url.protocol === "https:" ? 443 : 80;
  if (!Number.isInteger(port) || port <= 0 || port > 65_535) return undefined;
  return { host, port };
}

/**
 * Cek cepat apakah server model bisa dihubungi. Tanpa base URL (API Anthropic
 * bawaan) atau URL yang tak bisa diurai tidak dicek. Hasilnya `undefined` bila
 * tersambung, atau `host:port` yang gagal dihubungi.
 */
export async function unreachableEndpoint(
  baseUrl: string | undefined,
  probe: TcpProbe = tcpProbe,
  timeoutMs: number = REACHABILITY_TIMEOUT_MS,
): Promise<string | undefined> {
  if (baseUrl === undefined || baseUrl.trim() === "") return undefined;
  const target = endpointOf(baseUrl.trim());
  if (target === undefined) return undefined;
  const ok = await probe(target.host, target.port, timeoutMs);
  if (ok) return undefined;
  const host = target.host.includes(":") ? `[${target.host}]` : target.host;
  return `${host}:${target.port}`;
}
