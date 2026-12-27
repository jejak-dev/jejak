import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { copyText } from "../lib/clipboard";
import { getRecognitionCtor, type RecognitionHost } from "../lib/dictation";
import { toolbarPlacement } from "../lib/selection";
import { formatSelectionRange, type SelectionFormat } from "../lib/selection-format";
import { Icon } from "./Icon";

export type SelectionAction = "sampingan" | "kutip" | "dikte";

export interface SelectionToolbarProps {
  /** Selector wadah; hanya blok di dalamnya yang memunculkan bilah. */
  within: string;
  /** Pertanyaan sampingan tersedia (bukan sesi agent eksternal). */
  aside: boolean;
  onAction: (action: SelectionAction, text: string) => void;
}

export interface CopyFeedback {
  format: SelectionFormat;
  message: string;
}

const COPY_FEEDBACK_MS = 1000;

function closestWithin(node: Node, selector: string): Element | null {
  const element = node.nodeType === 1 ? (node as Element) : node.parentElement;
  return element?.closest(selector) ?? null;
}

interface Picked {
  text: string;
  rect: { top: number; bottom: number; left: number; width: number };
}

/** Blok teks saat ini, bila kedua ujungnya ada di dalam wadah. */
function readSelection(within: string): Picked | undefined {
  const selection = window.getSelection();
  if (selection === null || selection.isCollapsed || selection.rangeCount === 0) return undefined;
  const inside = (node: Node | null): boolean => {
    const element = node instanceof Element ? node : (node?.parentElement ?? null);
    return element?.closest(within) != null;
  };
  if (!inside(selection.anchorNode) || !inside(selection.focusNode)) return undefined;
  const text = selection.toString();
  if (text.trim() === "") return undefined;
  const rect = selection.getRangeAt(0).getBoundingClientRect();
  return { text, rect: { top: rect.top, bottom: rect.bottom, left: rect.left, width: rect.width } };
}

export function SelectionToolbarView({
  aside,
  dictation,
  onPick,
  onCopy,
  copyFeedback,
}: {
  aside: boolean;
  dictation: boolean;
  onPick: (action: SelectionAction) => void;
  onCopy?: (format: SelectionFormat) => void;
  copyFeedback?: CopyFeedback | undefined;
}) {
  return (
    <>
      {aside && (
        <button type="button" class="jk-selbar-btn" onClick={() => onPick("sampingan")}>
          Tanyakan di chat sampingan
        </button>
      )}
      <button type="button" class="jk-selbar-btn" onClick={() => onPick("kutip")}>
        Kutip
      </button>
      <button
        type="button"
        class="jk-selbar-btn"
        title="Salin sebagai Markdown"
        aria-label="Salin sebagai Markdown"
        onClick={() => onCopy?.("markdown")}
      >
        <span aria-live="polite">
          {copyFeedback?.format === "markdown" ? copyFeedback.message : "Salin MD"}
        </span>
      </button>
      <button
        type="button"
        class="jk-selbar-btn"
        title="Salin dengan format WhatsApp"
        aria-label="Salin dengan format WhatsApp"
        onClick={() => onCopy?.("whatsapp")}
      >
        <span aria-live="polite">
          {copyFeedback?.format === "whatsapp" ? copyFeedback.message : "Salin WA"}
        </span>
      </button>
      {dictation && (
        <button
          type="button"
          class="jk-selbar-btn"
          onClick={() => onPick("dikte")}
          aria-label="Kutip lalu dikte"
          title="Kutip lalu dikte"
        >
          <Icon name="mic" />
        </button>
      )}
    </>
  );
}

/** Bilah kecil di dekat teks yang diblok, seperti di aplikasi Claude. */
export function SelectionToolbar({ within, aside, onAction }: SelectionToolbarProps) {
  const [picked, setPicked] = useState<Picked | undefined>(undefined);
  const [position, setPosition] = useState<{ top: number; left: number } | undefined>(undefined);
  const [copyFeedback, setCopyFeedback] = useState<CopyFeedback | undefined>(undefined);
  const barRef = useRef<HTMLDivElement | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => {
    return () => {
      clearTimeout(copyTimerRef.current);
    };
  }, []);

  const copySelection = (format: SelectionFormat): void => {
    const selection = window.getSelection();
    if (selection === null || selection.rangeCount === 0) return;
    const range = selection.getRangeAt(0);
    const boundary = closestWithin(range.commonAncestorContainer, within);
    const text = formatSelectionRange(range, boundary, format);
    void copyText(text).then((ok) => {
      setCopyFeedback({ format, message: ok ? "Disalin" : "Gagal menyalin" });
      clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => {
        setCopyFeedback(undefined);
        window.getSelection()?.removeAllRanges();
        setPicked(undefined);
      }, COPY_FEEDBACK_MS);
    });
  };

  useEffect(() => {
    // Bilah baru muncul setelah tombol mouse dilepas, bukan selagi menyeret.
    let dragging = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const update = (): void => {
      clearTimeout(timer);
      timer = setTimeout(() => setPicked(dragging ? undefined : readSelection(within)), 120);
    };
    const down = (event: Event): void => {
      if (barRef.current?.contains(event.target as Node) === true) return;
      dragging = true;
      setPicked(undefined);
    };
    const up = (): void => {
      dragging = false;
      update();
    };
    const key = (event: KeyboardEvent): void => {
      if (event.key === "Escape") setPicked(undefined);
    };
    document.addEventListener("selectionchange", update);
    document.addEventListener("pointerdown", down);
    document.addEventListener("pointerup", up);
    document.addEventListener("pointercancel", up);
    document.addEventListener("keydown", key);
    document.addEventListener("scroll", update, true);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("selectionchange", update);
      document.removeEventListener("pointerdown", down);
      document.removeEventListener("pointerup", up);
      document.removeEventListener("pointercancel", up);
      document.removeEventListener("keydown", key);
      document.removeEventListener("scroll", update, true);
    };
  }, [within]);

  useLayoutEffect(() => {
    const bar = barRef.current;
    if (picked === undefined || bar === null) {
      setPosition(undefined);
      return;
    }
    setPosition(
      toolbarPlacement(
        picked.rect,
        { width: bar.offsetWidth, height: bar.offsetHeight },
        { width: window.innerWidth, height: window.innerHeight },
        window.matchMedia("(pointer: coarse)").matches,
      ),
    );
  }, [picked]);

  if (picked === undefined) return null;

  return (
    <div
      ref={barRef}
      class="jk-selbar"
      role="toolbar"
      aria-label="Aksi teks terpilih"
      style={
        position === undefined
          ? { visibility: "hidden" }
          : { top: `${position.top}px`, left: `${position.left}px` }
      }
      // Menekan tombol tak boleh menghapus blok teksnya.
      onPointerDown={(event) => event.preventDefault()}
      onMouseDown={(event) => event.preventDefault()}
    >
      <SelectionToolbarView
        aside={aside}
        dictation={getRecognitionCtor(window as unknown as RecognitionHost) !== undefined}
        onPick={(action) => {
          const text = picked.text;
          window.getSelection()?.removeAllRanges();
          setPicked(undefined);
          onAction(action, text);
        }}
        onCopy={copySelection}
        copyFeedback={copyFeedback}
      />
    </div>
  );
}
