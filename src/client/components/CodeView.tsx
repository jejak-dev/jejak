import type { ComponentChild } from "preact";
import { useRef } from "preact/hooks";
import { normalizeLineRange, type LineRange } from "../lib/file-mention";
import { highlight, languageForPath, type Token } from "../lib/highlight";
import { SelectionPinButton, useSelectionPin } from "./SelectionPin";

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
  const [pin, clearPin] = useSelectionPin(
    rootRef,
    (root, selection) => selectionLineRange(root, selection),
    onPinLines !== undefined,
  );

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
        <SelectionPinButton pin={pin} onPin={onPinLines} onDone={clearPin} />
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
