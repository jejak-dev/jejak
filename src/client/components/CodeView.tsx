import type { ComponentChild } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { lineRangeLabel, normalizeLineRange, type LineRange } from "../lib/file-mention";
import { highlight, languageForPath, type Token } from "../lib/highlight";

/**
 * Render token satu baris. Token `plain` menjadi teks biasa agar tidak ada
 * span berlebih. Dipakai bersama oleh penampil dan penyunting kode.
 */
export function TokenSpans({ tokens }: { tokens: readonly Token[] }): ComponentChild {
  return tokens.map((token, at) =>
    token.kind === "plain" ? (
      token.text
    ) : (
      <span class={`tok-${token.kind}`} key={at}>
        {token.text}
      </span>
    ),
  );
}

export interface CodeViewProps {
  content: string;
  path: string;
  /** Baris yang disorot (1-based), mis. dari hasil pencarian. */
  highlightLine?: number;
  /** Wadah luar, dipakai pemanggil untuk menggulir ke baris tersorot. */
  viewRef?: { current: HTMLDivElement | null };
  /** Bila ada, seleksi baris memunculkan tombol "Sematkan ke konteks". */
  onPinLines?: (range: LineRange) => void;
}

interface PinState {
  range: LineRange;
  top: number;
  left: number;
}

/** Lebar perkiraan tombol sematkan, untuk menjaga tombol tetap di dalam penampil. */
const PIN_BUTTON_WIDTH = 240;

function lineNumberOf(node: Node): number | undefined {
  const element = node instanceof Element ? node : node.parentElement;
  const line = element?.closest("[data-ln]");
  const value = Number(line?.getAttribute("data-ln"));
  return Number.isInteger(value) && value > 0 ? value : undefined;
}

/**
 * Rentang baris dari seleksi di dalam `root`; `undefined` bila seleksi kosong
 * atau keluar dari penampil. Seleksi yang berakhir di awal baris berikutnya
 * (klik tiga kali, seret sampai awal baris) tidak ikut menghitung baris itu.
 */
export function selectionLineRange(root: HTMLElement, selection: Selection | null): LineRange | undefined {
  if (selection === null || selection.isCollapsed || selection.rangeCount === 0) return undefined;
  const range = selection.getRangeAt(0);
  if (!root.contains(range.startContainer) || !root.contains(range.endContainer)) return undefined;
  const start = lineNumberOf(range.startContainer);
  let end = lineNumberOf(range.endContainer);
  if (start === undefined || end === undefined) return undefined;
  if (range.endOffset === 0 && end > start) end -= 1;
  return normalizeLineRange(start, end);
}

/**
 * Penampil kode bergaya VS Code: nomor baris, latar tema, dan token berwarna.
 * Token `plain` dirender sebagai teks biasa agar tidak ada span berlebih.
 */
export function CodeView({ content, path, highlightLine, viewRef, onPinLines }: CodeViewProps) {
  const lines = highlight(content, languageForPath(path));
  const rootRef = useRef<HTMLDivElement | null>(null);
  const [pin, setPin] = useState<PinState | undefined>(undefined);

  useEffect(() => {
    if (onPinLines === undefined || typeof document === "undefined") return;
    const update = (): void => {
      const root = rootRef.current;
      if (root === null || typeof document.getSelection !== "function") return;
      const selection = document.getSelection();
      const range = selectionLineRange(root, selection);
      if (range === undefined || selection === null) {
        setPin(undefined);
        return;
      }
      // Tombol `position: fixed` (koordinat layar) supaya tak terpotong area
      // gulir penampil; tetap di dalam lebar penampil.
      const box = selection.getRangeAt(0).getBoundingClientRect();
      const rootBox = root.getBoundingClientRect();
      const maxLeft = Math.max(rootBox.left, rootBox.right - PIN_BUTTON_WIDTH);
      setPin({
        range,
        top: Math.min(box.bottom + 6, window.innerHeight - 40),
        left: Math.min(maxLeft, Math.max(rootBox.left, box.left)),
      });
    };
    document.addEventListener("selectionchange", update);
    // Gulir menggeser seleksi di layar: hitung ulang posisi tombol.
    window.addEventListener("scroll", update, true);
    return () => {
      document.removeEventListener("selectionchange", update);
      window.removeEventListener("scroll", update, true);
    };
  }, [onPinLines]);

  return (
    <div
      ref={(element) => {
        rootRef.current = element;
        if (viewRef !== undefined) viewRef.current = element;
      }}
      class="jk-perm-code jk-panel-code jk-vs-code"
      tabIndex={0}
      role="region"
      aria-label={`Isi ${path}`}
    >
      {pin !== undefined && onPinLines !== undefined && (
        <button
          type="button"
          class="jk-pin-lines"
          style={{ top: `${pin.top}px`, left: `${pin.left}px` }}
          // Jangan biarkan klik menghapus seleksi sebelum onClick berjalan.
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => {
            onPinLines(pin.range);
            document.getSelection()?.removeAllRanges();
            setPin(undefined);
          }}
        >
          Sematkan {lineRangeLabel(pin.range)} ke konteks
        </button>
      )}
      {lines.map((tokens, index) => (
        <div
          class={`jk-perm-line${index + 1 === highlightLine ? " jk-line-hit" : ""}`}
          key={index}
          data-ln={index + 1}
          data-line={highlightLine === index + 1 ? index + 1 : undefined}
        >
          <i aria-hidden="true">{index + 1}</i>
          <span>
            {tokens.length === 0 ? " " : <TokenSpans tokens={tokens} />}
          </span>
        </div>
      ))}
    </div>
  );
}
