import { useEffect, useRef, useState } from "preact/hooks";
import { lineRangeLabel, type LineRange } from "../lib/file-mention";

export interface SelectionPinState {
  range: LineRange;
  top: number;
  left: number;
}

/** Lebar perkiraan tombol sematkan, untuk menjaga tombol tetap di dalam penampil. */
const PIN_BUTTON_WIDTH = 240;

/**
 * Pantau seleksi di dalam `rootRef` dan hitung posisi tombol sematkan.
 * `toRange` memetakan seleksi ke rentang baris; `undefined` menyembunyikan tombol.
 * Tidak aktif bila `enabled` salah.
 */
export function useSelectionPin(
  rootRef: { current: HTMLElement | null },
  toRange: (root: HTMLElement, selection: Selection) => LineRange | undefined,
  enabled: boolean,
): [SelectionPinState | undefined, () => void] {
  const [pin, setPin] = useState<SelectionPinState | undefined>(undefined);
  const toRangeRef = useRef(toRange);
  toRangeRef.current = toRange;

  useEffect(() => {
    if (!enabled || typeof document === "undefined") return;
    const update = (): void => {
      const root = rootRef.current;
      if (root === null || typeof document.getSelection !== "function") return;
      const selection = document.getSelection();
      if (selection === null || selection.isCollapsed || selection.rangeCount === 0) {
        setPin(undefined);
        return;
      }
      const first = selection.getRangeAt(0);
      if (!root.contains(first.startContainer) || !root.contains(first.endContainer)) {
        setPin(undefined);
        return;
      }
      const range = toRangeRef.current(root, selection);
      if (range === undefined) {
        setPin(undefined);
        return;
      }
      // Tombol `position: fixed` (koordinat layar) supaya tak terpotong area
      // gulir penampil; tetap di dalam lebar penampil.
      const box = first.getBoundingClientRect();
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
  }, [enabled, rootRef]);

  return [pin, () => setPin(undefined)];
}

/** Tombol mengambang "Sematkan baris … ke konteks". */
export function SelectionPinButton({
  pin,
  onPin,
  onDone,
}: {
  pin: SelectionPinState;
  onPin: (range: LineRange) => void;
  onDone: () => void;
}) {
  return (
    <button
      type="button"
      class="jk-pin-lines"
      style={{ top: `${pin.top}px`, left: `${pin.left}px` }}
      // Jangan biarkan klik menghapus seleksi sebelum onClick berjalan.
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => {
        onPin(pin.range);
        document.getSelection()?.removeAllRanges();
        onDone();
      }}
    >
      Sematkan {lineRangeLabel(pin.range)} ke konteks
    </button>
  );
}
