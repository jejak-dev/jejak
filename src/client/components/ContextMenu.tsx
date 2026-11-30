import type { VNode } from "preact";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { copyText } from "../lib/clipboard";
import { clampMenuPosition, folderContextPath } from "../lib/context-menu";
import { Icon } from "./Icon";

export interface ContextMenuItem {
  label: string;
  onSelect?: () => void;
  children?: ContextMenuItem[];
  separator?: boolean;
}

export interface ContextMenuProps {
  x: number;
  y: number;
  items: ContextMenuItem[];
  onClose: () => void;
}

interface MenuState {
  x: number;
  y: number;
  items: ContextMenuItem[];
}

export interface ContextMenuController {
  menu: VNode | null;
  open: (event: MouseEvent, items: ContextMenuItem[]) => void;
  close: () => void;
}

function copyName(path: string): string {
  const slash = path.lastIndexOf("/");
  return slash >= 0 ? path.slice(slash + 1) : path;
}

/**
 * Item menu untuk satu baris berkas/folder: "Lampirkan sebagai konteks" bila
 * pemakai memberi handler, lalu submenu "Salin".
 */
export function fileContextItems(
  path: string,
  isDir: boolean,
  onAddContext?: (path: string) => void,
): ContextMenuItem[] {
  const target = isDir ? folderContextPath(path) : path;
  const items: ContextMenuItem[] = [];
  if (onAddContext !== undefined) {
    items.push({ label: "Lampirkan sebagai konteks", onSelect: () => onAddContext(target) });
    items.push({ label: "", separator: true });
  }
  items.push({
    label: "Salin",
    children: [
      { label: "Salin path relatif", onSelect: () => void copyText(target) },
      { label: "Salin nama", onSelect: () => void copyText(copyName(path)) },
    ],
  });
  return items;
}

function focusSibling(
  refs: ReadonlyArray<HTMLButtonElement | null>,
  current: HTMLButtonElement,
  delta: number,
): void {
  const nodes = refs.filter((node): node is HTMLButtonElement => node !== null);
  if (nodes.length === 0) return;
  const index = nodes.indexOf(current);
  const next = index < 0 ? 0 : (index + delta + nodes.length) % nodes.length;
  nodes[next]?.focus();
}

/** Menu konteks melayang: tutup saat klik luar, Esc, scroll, resize, atau setelah memilih. */
export function ContextMenu({ x, y, items, onClose }: ContextMenuProps) {
  const menuRef = useRef<HTMLDivElement | null>(null);
  const topRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const subRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const focusSubmenu = useRef(false);
  const [position, setPosition] = useState({ x, y });
  const [openSubmenu, setOpenSubmenu] = useState<number | null>(null);

  // Ukur setelah render lalu jepit agar menu tidak keluar viewport.
  useLayoutEffect(() => {
    const node = menuRef.current;
    if (node === null || typeof window === "undefined") return;
    const rect = node.getBoundingClientRect();
    const clamped = clampMenuPosition(
      x,
      y,
      rect.width,
      rect.height,
      window.innerWidth,
      window.innerHeight,
    );
    if (clamped.x !== x || clamped.y !== y) setPosition(clamped);
  }, [x, y]);

  useEffect(() => {
    topRefs.current.find((node) => node !== null)?.focus();
  }, []);

  // Fokus ke submenu hanya bila dibuka lewat keyboard/klik, bukan hover.
  useEffect(() => {
    if (openSubmenu === null || !focusSubmenu.current) return;
    focusSubmenu.current = false;
    subRefs.current.find((node) => node !== null)?.focus();
  }, [openSubmenu]);

  useEffect(() => {
    const onPointerDown = (event: PointerEvent): void => {
      const node = menuRef.current;
      if (node !== null && event.target instanceof Node && !node.contains(event.target)) onClose();
    };
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      onClose();
    };
    const onDismiss = (): void => onClose();
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown);
    window.addEventListener("scroll", onDismiss, true);
    window.addEventListener("resize", onDismiss);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("scroll", onDismiss, true);
      window.removeEventListener("resize", onDismiss);
    };
  }, [onClose]);

  const onMenuKeyDown = (event: KeyboardEvent): void => {
    const target = event.target;
    if (!(target instanceof HTMLButtonElement)) return;
    const inSubmenu = subRefs.current.includes(target);
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      focusSibling(
        inSubmenu ? subRefs.current : topRefs.current,
        target,
        event.key === "ArrowDown" ? 1 : -1,
      );
      return;
    }
    if (event.key === "ArrowRight" && !inSubmenu) {
      const index = topRefs.current.indexOf(target);
      const item = index >= 0 ? items[index] : undefined;
      if (item?.children !== undefined) {
        event.preventDefault();
        if (openSubmenu === index) {
          subRefs.current.find((node) => node !== null)?.focus();
        } else {
          focusSubmenu.current = true;
          setOpenSubmenu(index);
        }
      }
      return;
    }
    if (event.key === "ArrowLeft" && inSubmenu) {
      event.preventDefault();
      const owner = openSubmenu;
      setOpenSubmenu(null);
      if (owner !== null) topRefs.current[owner]?.focus();
    }
  };

  return (
    <div
      ref={menuRef}
      class="jk-ctx-menu"
      role="menu"
      aria-label="Menu konteks"
      style={{ left: `${position.x}px`, top: `${position.y}px` }}
      onKeyDown={onMenuKeyDown}
    >
      {items.map((item, index) => {
        if (item.separator === true) {
          return <div class="jk-ctx-sep" role="separator" key={`sep-${index}`} />;
        }
        return (
          <div class="jk-ctx-entry" role="none" key={`${item.label}-${index}`}>
            <button
              type="button"
              role="menuitem"
              class="jk-ctx-item"
              aria-haspopup={item.children === undefined ? undefined : "menu"}
              aria-expanded={item.children === undefined ? undefined : openSubmenu === index}
              ref={(node) => {
                topRefs.current[index] = node;
              }}
              onMouseEnter={() => setOpenSubmenu(item.children === undefined ? null : index)}
              onClick={() => {
                if (item.children === undefined) {
                  item.onSelect?.();
                  onClose();
                  return;
                }
                if (openSubmenu === index) {
                  setOpenSubmenu(null);
                  return;
                }
                focusSubmenu.current = true;
                setOpenSubmenu(index);
              }}
            >
              <span class="jk-ctx-label">{item.label}</span>
              {item.children !== undefined && (
                <span class="jk-ctx-arrow" aria-hidden="true">
                  <Icon name="chevron" size={12} />
                </span>
              )}
            </button>
            {item.children !== undefined && openSubmenu === index && (
              <div class="jk-ctx-menu jk-ctx-submenu" role="menu">
                {item.children.map((child, childIndex) => (
                  <button
                    type="button"
                    role="menuitem"
                    class="jk-ctx-item"
                    key={`${child.label}-${childIndex}`}
                    ref={(node) => {
                      subRefs.current[childIndex] = node;
                    }}
                    onClick={() => {
                      child.onSelect?.();
                      onClose();
                    }}
                  >
                    <span class="jk-ctx-label">{child.label}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

/** State menu konteks: `open` dipakai sebagai handler `onContextMenu`. */
export function useContextMenu(): ContextMenuController {
  const [state, setState] = useState<MenuState | null>(null);
  const close = useCallback(() => setState(null), []);
  const open = useCallback((event: MouseEvent, items: ContextMenuItem[]) => {
    event.preventDefault();
    setState({ x: event.clientX, y: event.clientY, items });
  }, []);
  const menu =
    state === null ? null : (
      <ContextMenu x={state.x} y={state.y} items={state.items} onClose={close} />
    );
  return { menu, open, close };
}
