import { listModels, type ConnectionTestOptions } from "./connection-test";
import type { ResolvedProvider } from "./provider";

/**
 * Deteksi jendela konteks otomatis.
 *
 * Profil tanpa `contextWindow` membuat CLI menebak (sering 1 juta untuk model
 * non-Claude), sehingga auto compact terlambat. Untuk provider kustom, jendela
 * dibaca dari `GET <baseUrl>/v1/models` (llama.cpp, vLLM, OpenRouter, dll).
 * Nilai yang sudah diisi pengguna di profil tidak pernah ditimpa.
 */

const HIT_TTL_MS = 10 * 60_000;
const MISS_TTL_MS = 60_000;
const DETECT_TIMEOUT_MS = 2_000;

interface CacheEntry {
  window: number | undefined;
  expiresAt: number;
}

export interface WindowDetectorOptions {
  fetch?: ConnectionTestOptions["fetch"];
  now?: () => number;
  timeoutMs?: number;
}

export type WindowDetector = (resolved: ResolvedProvider) => Promise<ResolvedProvider>;

export function createWindowDetector(options: WindowDetectorOptions = {}): WindowDetector {
  const now = options.now ?? Date.now;
  const cache = new Map<string, CacheEntry>();
  const pending = new Map<string, Promise<number | undefined>>();

  async function lookup(resolved: ResolvedProvider, model: string): Promise<number | undefined> {
    const key = `${resolved.baseUrl}\n${model}`;
    const cached = cache.get(key);
    if (cached !== undefined && cached.expiresAt > now()) return cached.window;

    let task = pending.get(key);
    if (task === undefined) {
      task = (async () => {
        let window: number | undefined;
        try {
          const listed = await listModels(resolved, {
            ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
            timeoutMs: options.timeoutMs ?? DETECT_TIMEOUT_MS,
          });
          window = listed.ok ? listed.contextWindows?.[model] : undefined;
        } catch {
          window = undefined;
        }
        cache.set(key, {
          window,
          expiresAt: now() + (window === undefined ? MISS_TTL_MS : HIT_TTL_MS),
        });
        return window;
      })().finally(() => pending.delete(key));
      pending.set(key, task);
    }
    return task;
  }

  return async (resolved) => {
    if (resolved.contextWindow !== undefined) return resolved;
    if (resolved.baseUrl === undefined || resolved.model === undefined) return resolved;
    const window = await lookup(resolved, resolved.model);
    return window === undefined ? resolved : { ...resolved, contextWindow: window };
  };
}
