import { useCallback, useLayoutEffect, useRef, useState } from "preact/hooks";
import { readDraft, settleDraft, subscribeSettled, writeDraft } from "./drafts";

export const DRAFT_DELAY_MS = 300;

export interface Draft {
  text: string;
  setText: (value: string | ((current: string) => string)) => void;
  /** Simpan sekarang juga tanpa menunggu jeda. */
  flush: () => void;
  /** Teks `sent` sudah berhasil terkirim. Aman dipanggil setelah komponen dilepas. */
  settle: (sent: string) => void;
}

/** Teks kolom ketik yang bertahan saat pindah sesi dan muat ulang. */
export function useDraft(key: string): Draft {
  const [, setVersion] = useState(0);
  const rerender = (): void => setVersion((value) => value + 1);
  const ref = useRef<{ key: string; text: string; dirty: boolean } | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const aliveRef = useRef(true);

  // Hanya instance yang benar-benar mengubah teks yang menulis, sehingga
  // instance lama tidak menghidupkan lagi draf yang sudah terkirim.
  const flush = useCallback((): void => {
    clearTimeout(timerRef.current);
    const current = ref.current;
    if (current === null || !current.dirty) return;
    current.dirty = false;
    writeDraft(current.key, current.text);
  }, []);

  if (ref.current === null || ref.current.key !== key) {
    flush();
    ref.current = { key, text: readDraft(key), dirty: false };
  }

  const setText = useCallback<Draft["setText"]>((value) => {
    const current = ref.current!;
    const next = typeof value === "function" ? value(current.text) : value;
    if (next === current.text) return;
    current.text = next;
    current.dirty = true;
    rerender();
    clearTimeout(timerRef.current);
    timerRef.current = setTimeout(flush, DRAFT_DELAY_MS);
  }, []);

  const settle = useCallback((sent: string): void => {
    const current = ref.current!;
    // Kolom terkunci selama mengirim, jadi tambahan di belakang teks terkirim
    // (mis. kutipan) dipertahankan.
    if (aliveRef.current && sent !== "" && current.text.startsWith(sent)) {
      setText(current.text.slice(sent.length).replace(/^\s+/, ""));
      flush();
    }
    settleDraft(current.key, sent);
  }, []);

  useLayoutEffect(() => {
    aliveRef.current = true;
    const onHidden = (): void => {
      if (document.visibilityState === "hidden") flush();
    };
    window.addEventListener?.("pagehide", flush);
    document.addEventListener("visibilitychange", onHidden);
    const unsubscribe = subscribeSettled((settledKey, sent) => {
      const current = ref.current!;
      if (settledKey !== current.key) return;
      if (sent !== undefined && current.text !== sent) return;
      clearTimeout(timerRef.current);
      current.dirty = false;
      if (current.text === "") return;
      current.text = "";
      rerender();
    });
    return () => {
      aliveRef.current = false;
      flush();
      unsubscribe();
      window.removeEventListener?.("pagehide", flush);
      document.removeEventListener("visibilitychange", onHidden);
    };
  }, []);

  return { text: ref.current.text, setText, flush, settle };
}
