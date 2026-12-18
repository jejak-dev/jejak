import { useEffect, useRef, useState } from "preact/hooks";
import {
  CHAT_WIDTH_DEFAULT,
  CHAT_WIDTH_MAX,
  CHAT_WIDTH_MIN,
  applyChatWidth,
  chatWidth,
  fittedChatWidth,
} from "../lib/chat-width";
import { PaneResizer } from "./PaneResizer";

function rootElement(): HTMLElement | undefined {
  return typeof document === "undefined" ? undefined : document.documentElement;
}

function storage(): Storage | undefined {
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
}

/**
 * Dua pegangan di tepi kiri dan kanan kolom chat. Kolom di tengah, jadi
 * geseran satu sisi melebarkan dua sisi (skala 2). Lebar disimpan di
 * perangkat dan dipasang sebagai variabel CSS `--chat-col`.
 */
export function ChatColumnResizer() {
  const [width, setWidth] = useState<number>(() => chatWidth.load(storage()));

  const [available, setAvailable] = useState<number | undefined>(undefined);
  const probeRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    applyChatWidth(rootElement(), width);
  }, [width]);

  // Ruang kolom yang tersedia: lebar isi area gulir timeline. Lebar tersimpan
  // yang lebih besar dari ruang ini tak terlihat, jadi geseran mulai dari
  // lebar yang tampak.
  useEffect(() => {
    const probe = probeRef.current;
    if (
      probe === null ||
      typeof probe.closest !== "function" ||
      typeof ResizeObserver === "undefined" ||
      typeof getComputedStyle !== "function"
    ) {
      return;
    }
    const scroller = probe.closest(".jk-timeline-scroll");
    if (!(scroller instanceof HTMLElement)) return;
    const measure = (): void => {
      const style = getComputedStyle(scroller);
      const pad = parseFloat(style.paddingLeft) + parseFloat(style.paddingRight);
      setAvailable(scroller.clientWidth - (Number.isFinite(pad) ? pad : 0));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(scroller);
    return () => observer.disconnect();
  }, []);

  const shown = fittedChatWidth(width, available);

  const commit = (next: number): void => {
    setWidth(next);
    chatWidth.save(storage(), next);
  };

  const common = {
    width: shown,
    min: CHAT_WIDTH_MIN,
    max: CHAT_WIDTH_MAX,
    def: CHAT_WIDTH_DEFAULT,
    label: "Lebar kolom chat",
    style: {},
    clamp: chatWidth.clamp,
    onChange: setWidth,
    onCommit: commit,
    scale: 2,
  };

  return (
    <>
      <span ref={probeRef} hidden />
      <PaneResizer
        {...common}
        edge="start"
        className="jk-resizer-chat-start"
        keyFor={(current, key) => chatWidth.forKey(current, key, "ArrowLeft")}
      />
      <PaneResizer
        {...common}
        edge="end"
        className="jk-resizer-chat-end"
        keyFor={(current, key) => chatWidth.forKey(current, key, "ArrowRight")}
      />
    </>
  );
}
