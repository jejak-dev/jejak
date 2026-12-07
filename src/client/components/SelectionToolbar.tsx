import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { getRecognitionCtor, type RecognitionHost } from "../lib/dictation";
import { toolbarPlacement } from "../lib/selection";
import { Icon } from "./Icon";

export type SelectionAction = "sampingan" | "kutip" | "dikte";

export interface SelectionToolbarProps {
  /** Selector wadah; hanya blok di dalamnya yang memunculkan bilah. */
  within: string;
  /** Pertanyaan sampingan tersedia (bukan sesi agent eksternal). */
  aside: boolean;
  onAction: (action: SelectionAction, text: string) => void;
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
}: {
  aside: boolean;
  dictation: boolean;
  onPick: (action: SelectionAction) => void;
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
  const barRef = useRef<HTMLDivElement | null>(null);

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
      />
    </div>
  );
}
