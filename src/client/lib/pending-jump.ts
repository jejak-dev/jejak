/** Lompatan dari hasil pencarian yang menunggu riwayat sesi tujuan termuat. */

import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { nearestSeqTarget } from "./report";

/** Batas tunggu riwayat sebelum melompat seadanya. */
export const JUMP_WAIT_MS = 3000;

export interface SearchHitTarget {
  sessionId: string;
  seq: number;
  lastSeq: number;
  terms: string[];
}

export function historyLoaded(
  hit: SearchHitTarget,
  timeline: { sessionId?: string; events?: readonly { seq: number }[] },
): boolean {
  if (timeline.sessionId !== hit.sessionId) return false;
  if (hit.lastSeq === 0) return true;
  return (timeline.events?.at(-1)?.seq ?? 0) >= hit.lastSeq;
}

/**
 * Tahan lompatan sampai riwayat sesi tujuan termuat, lalu panggil `deliver`.
 * Panggil sesudah efek yang mengosongkan permintaan lompat saat pindah sesi,
 * supaya lompatan ini tak ikut terhapus.
 */
export function usePendingJump(
  selectedId: string | undefined,
  timeline: { sessionId?: string; events?: readonly { seq: number }[] },
  deliver: (hit: SearchHitTarget) => void,
): (hit: SearchHitTarget) => void {
  const [pending, setPending] = useState<SearchHitTarget | undefined>(undefined);
  const selectedRef = useRef(selectedId);
  selectedRef.current = selectedId;
  const deliverRef = useRef(deliver);
  deliverRef.current = deliver;

  const finish = useCallback((hit: SearchHitTarget): void => {
    setPending(undefined);
    deliverRef.current(hit);
  }, []);

  // Pindah ke sesi lain sebelum termuat membatalkan lompatan.
  useEffect(() => {
    setPending((current) => (current?.sessionId === selectedId ? current : undefined));
  }, [selectedId]);

  useEffect(() => {
    if (pending !== undefined && historyLoaded(pending, timeline)) finish(pending);
  }, [pending, timeline.sessionId, timeline.events, finish]);

  useEffect(() => {
    if (pending === undefined) return;
    const timer = setTimeout(() => {
      if (selectedRef.current === pending.sessionId) finish(pending);
      else setPending(undefined);
    }, JUMP_WAIT_MS);
    return () => clearTimeout(timer);
  }, [pending, finish]);

  // Objek baru tiap kali: memilih hasil yang sama dua kali harus melompat lagi.
  return useCallback((hit: SearchHitTarget) => setPending({ ...hit }), []);
}

/**
 * Elemen tujuan lompat. Tanpa `fromSearch` (tab Laporan) teks jawaban tidak
 * ikut dipilih: lompatan itu menunjuk langkah.
 */
export function findJumpTarget(
  root: Pick<HTMLElement, "querySelector" | "querySelectorAll">,
  seq: number,
  fromSearch: boolean,
): HTMLElement | undefined {
  const bySeq = new Map<number, HTMLElement>();
  for (const element of root.querySelectorAll<HTMLElement>("[data-seq]")) {
    if (!fromSearch && element.classList.contains("jk-text")) continue;
    const raw = element.dataset.seq;
    if (raw === undefined || raw === "") continue;
    const value = Number(raw);
    if (Number.isFinite(value)) bySeq.set(value, element);
  }
  const matched = nearestSeqTarget([...bySeq.keys()], seq);
  if (matched !== undefined) return bySeq.get(matched);
  // Prompt awal tak punya seq.
  return fromSearch ? (root.querySelector<HTMLElement>('[data-turn="0"]') ?? undefined) : undefined;
}
