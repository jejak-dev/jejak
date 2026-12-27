/**
 * Pencarian isi percakapan di sisi klien: menunda permintaan, membatalkan yang
 * lama, dan membuang jawaban basi.
 */

import { useEffect, useRef, useState } from "preact/hooks";
import {
  parseSearchQuery,
  type TranscriptSearchResponse,
} from "../../server/sessions/transcript-search";

export const SEARCH_DELAY_MS = 200;

export type SearchSessions = (query: string, signal: AbortSignal) => Promise<TranscriptSearchResponse>;

export interface TranscriptSearchState {
  status: "idle" | "mencari" | "selesai" | "galat";
  /** Hasil terakhir; tetap tampil selagi kueri baru dicari. */
  data?: TranscriptSearchResponse;
  /** Istilah milik `data`, untuk menyorot setelah melompat. */
  terms: string[];
  error?: string;
}

export const IDLE_SEARCH: TranscriptSearchState = { status: "idle", terms: [] };

export function createTranscriptSearch(
  search: SearchSessions,
  onState: (state: TranscriptSearchState) => void,
  delayMs: number = SEARCH_DELAY_MS,
): { setQuery: (query: string) => void; dispose: () => void } {
  let state = IDLE_SEARCH;
  let ticket = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let controller: AbortController | undefined;

  const emit = (next: TranscriptSearchState): void => {
    state = next;
    onState(next);
  };
  const cancel = (): void => {
    ticket += 1;
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
    controller?.abort();
    controller = undefined;
  };

  return {
    setQuery(query) {
      cancel();
      const terms = parseSearchQuery(query);
      if (terms.length === 0) {
        if (state !== IDLE_SEARCH) emit(IDLE_SEARCH);
        return;
      }
      const mine = ticket;
      emit({ status: "mencari", terms: state.terms, ...(state.data === undefined ? {} : { data: state.data }) });
      timer = setTimeout(() => {
        timer = undefined;
        controller = new AbortController();
        search(query, controller.signal).then(
          (data) => {
            if (mine === ticket) emit({ status: "selesai", data, terms });
          },
          (caught: unknown) => {
            if (mine !== ticket) return;
            const error = caught instanceof Error && caught.message !== "" ? caught.message : "terjadi kesalahan";
            emit({ status: "galat", terms: [], error });
          },
        );
      }, delayMs);
    },
    dispose: cancel,
  };
}

export function useTranscriptSearch(
  search: SearchSessions | undefined,
  query: string,
): TranscriptSearchState {
  const [state, setState] = useState<TranscriptSearchState>(IDLE_SEARCH);
  const ref = useRef<ReturnType<typeof createTranscriptSearch> | undefined>(undefined);
  useEffect(() => {
    if (search === undefined) return;
    const instance = createTranscriptSearch(search, setState);
    ref.current = instance;
    return () => {
      instance.dispose();
      ref.current = undefined;
    };
  }, [search]);
  useEffect(() => {
    ref.current?.setQuery(query);
  }, [search, query]);
  return state;
}
