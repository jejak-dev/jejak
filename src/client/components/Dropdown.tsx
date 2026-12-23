import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Icon } from "./Icon";

export interface DropdownOption {
  value: string;
  label: string;
  /** Keterangan kecil di kanan (mis. nama provider). */
  hint?: string;
  /** Lencana kecil tepat setelah label (mis. "Direkomendasikan"). */
  badge?: string;
  danger?: boolean;
}

export interface DropdownSection {
  title?: string;
  /** Keterangan singkat di atas pilihan. */
  description?: string;
  options: DropdownOption[];
  /** Nilai terpilih bagian ini; diberi centang. */
  value?: string;
  onSelect: (value: string) => void;
  /** Daftar panjang (mis. model): beri kolom cari dan batasi tingginya. */
  searchable?: boolean;
}

/** Kolom cari baru muncul bila daftar yang bisa dicari lebih dari ini. */
export const SEARCH_MIN_OPTIONS = 8;

/** Saring pilihan: setiap kata harus ada di label atau nilainya (tanpa beda huruf besar). */
export function filterDropdownOptions(options: DropdownOption[], query: string): DropdownOption[] {
  const words = query.toLowerCase().split(/\s+/).filter((word) => word !== "");
  if (words.length === 0) return options;
  return options.filter((option) => {
    const haystack = `${option.label} ${option.value}`.toLowerCase();
    return words.every((word) => haystack.includes(word));
  });
}

/** Satu baris di dasar menu yang membuka panel pilihan di sampingnya. */
export interface DropdownSubmenu extends DropdownSection {
  label: string;
  /** Pilihan aktif, ditulis pudar di baris submenu. */
  valueLabel: string;
}

export interface DropdownProps {
  /** Teks chip (nama pilihan sekarang). */
  label: string;
  /** Teks pudar di samping label chip. */
  detail?: string;
  title?: string;
  ariaLabel: string;
  sections: DropdownSection[];
  submenu?: DropdownSubmenu;
  disabled?: boolean;
  /** Ikon kecil di depan label chip. */
  icon?: ComponentChildren;
  /** Arah buka menu; bawaan ke atas (bar balasan di dasar halaman). */
  placement?: "up" | "down";
  /** Sisi tempat menu menempel pada chip; bawaan kanan. */
  align?: "start" | "end";
  /** Tampilkan chevron kecil di pemicu sebagai tanda bisa diklik. */
  chevron?: boolean;
}

type SubSide = "right" | "left" | "inline";

/** Jarak panel submenu dari tepi jendela dan dari menu induk. */
const SUB_GAP = 8;

/**
 * Letak panel submenu: samping kanan bila muat, lalu kiri, selain itu di dalam
 * menu. `top` relatif terhadap baris pemicu; dasar panel sejajar dasar baris,
 * lalu digeser agar tak keluar jendela.
 */
export function submenuPlacement(
  menu: { left: number; right: number },
  row: { top: number; bottom: number },
  panel: { width: number; height: number },
  viewport: { width: number; height: number },
): { side: SubSide; top: number } {
  const need = panel.width + SUB_GAP * 2;
  const side: SubSide =
    viewport.width - menu.right >= need ? "right" : menu.left >= need ? "left" : "inline";
  if (side === "inline") return { side, top: 0 };
  const lowest = viewport.height - panel.height - SUB_GAP;
  const top = Math.max(SUB_GAP, Math.min(row.bottom - panel.height, lowest));
  return { side, top: top - row.top };
}

/** Pilihan satu bagian menu; dipakai menu utama dan panel submenu. */
export function DropdownItems({
  section,
  onPick,
}: {
  section: DropdownSection;
  onPick: (value: string) => void;
}) {
  return (
    <>
      {section.title !== undefined && <div class="jk-dd-title">{section.title}</div>}
      {section.description !== undefined && <p class="jk-dd-desc">{section.description}</p>}
      {section.options.map((option) => (
        <button
          type="button"
          role="menuitemradio"
          aria-checked={option.value === section.value}
          class={`jk-dd-item${option.danger === true ? " jk-dd-danger" : ""}`}
          key={option.value}
          onClick={() => onPick(option.value)}
        >
          <span class="jk-dd-label">
            {option.label}
            {option.badge !== undefined && <span class="jk-dd-badge">{option.badge}</span>}
          </span>
          {option.hint !== undefined && <span class="jk-dd-hint">{option.hint}</span>}
          <span class="jk-dd-check">
            {option.value === section.value && <Icon name="check" />}
          </span>
        </button>
      ))}
    </>
  );
}

/** Menu pilihan ala Claude: chip yang membuka daftar dengan centang; tutup saat klik di luar atau Esc. */
export function Dropdown({
  label,
  detail,
  title,
  ariaLabel,
  sections,
  submenu,
  disabled,
  icon,
  placement = "up",
  align = "end",
  chevron = false,
}: DropdownProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const showSearch = sections.some(
    (section) => section.searchable === true && section.options.length > SEARCH_MIN_OPTIONS,
  );
  const visibleSections = sections.map((section) =>
    showSearch && section.searchable === true
      ? { ...section, options: filterDropdownOptions(section.options, query) }
      : section,
  );
  const noMatch =
    showSearch &&
    query.trim() !== "" &&
    visibleSections.every((section) => section.searchable !== true || section.options.length === 0);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const [subOpen, setSubOpen] = useState(false);
  const [subPlace, setSubPlace] = useState<{ side: SubSide; top: number } | undefined>(undefined);
  const subRowRef = useRef<HTMLButtonElement | null>(null);
  const subPanelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) {
      setSubOpen(false);
      setQuery("");
      return;
    }
    // Menu baru dibuka: langsung bisa mengetik untuk mencari.
    searchRef.current?.focus();
  }, [open]);

  // Panel diukur dulu (masih tersembunyi), baru ditentukan sisinya.
  useLayoutEffect(() => {
    if (!subOpen) {
      setSubPlace(undefined);
      return;
    }
    const row = subRowRef.current;
    const panel = subPanelRef.current;
    const menu = row?.closest(".jk-dd-menu");
    if (row === null || panel === null || menu === null || menu === undefined) return;
    setSubPlace(
      submenuPlacement(
        menu.getBoundingClientRect(),
        row.getBoundingClientRect(),
        { width: panel.offsetWidth, height: panel.offsetHeight },
        { width: window.innerWidth, height: window.innerHeight },
      ),
    );
  }, [subOpen]);

  const pick = (section: DropdownSection, value: string): void => {
    setOpen(false);
    if (value !== section.value) section.onSelect(value);
  };
  // Kursor pindah ke pilihan lain menutup panel samping (bukan yang di dalam menu).
  const leaveSubmenu = (event: PointerEvent): void => {
    if (event.pointerType === "mouse" && subPlace?.side !== "inline") setSubOpen(false);
  };

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: Event): void => {
      if (rootRef.current !== null && !rootRef.current.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div class="jk-dd" ref={rootRef}>
      <button
        type="button"
        class="jk-chip jk-chip-plain jk-dd-btn"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={ariaLabel}
        title={title}
        disabled={disabled}
        onClick={() => setOpen((current) => !current)}
      >
        {icon}
        <span>{label}</span>
        {detail !== undefined && detail !== "" && <span class="jk-dd-detail">{detail}</span>}
        {chevron === true && (
          <svg
            class="jk-dd-chevron"
            viewBox="0 0 16 16"
            width="10"
            height="10"
            aria-hidden="true"
            focusable="false"
          >
            <path d="M4 6.5 8 10.5l4-4" />
          </svg>
        )}
      </button>
      {open && (
        <div
          class={`jk-dd-menu jk-dd-${placement} jk-dd-${align}${subPlace?.side === "inline" ? " jk-dd-menu-scroll" : ""}`}
          role="menu"
          aria-label={ariaLabel}
        >
          {showSearch && (
            <div class="jk-dd-search">
              <input
                type="search"
                class="jk-dd-search-input"
                placeholder="Cari…"
                aria-label={`Cari ${ariaLabel.toLowerCase()}`}
                value={query}
                ref={searchRef}
                onInput={(event) => setQuery((event.currentTarget as HTMLInputElement).value)}
                onKeyDown={(event) => {
                  if (event.key !== "Enter") return;
                  event.preventDefault();
                  const first = visibleSections.find(
                    (section) => section.searchable === true && section.options.length > 0,
                  );
                  const option = first?.options[0];
                  if (first !== undefined && option !== undefined) {
                    const original = sections[visibleSections.indexOf(first)];
                    if (original !== undefined) pick(original, option.value);
                  }
                }}
              />
            </div>
          )}
          {noMatch && <p class="jk-dd-desc">Tidak ada yang cocok.</p>}
          {visibleSections.map((section, index) =>
            section.options.length === 0 && showSearch && section.searchable === true ? null : (
              <div
                class={`jk-dd-section${showSearch && section.searchable === true ? " jk-dd-scrollable" : ""}`}
                key={section.title ?? index}
                onPointerEnter={leaveSubmenu}
              >
                <DropdownItems
                  section={section}
                  onPick={(value) => pick(sections[index] ?? section, value)}
                />
              </div>
            ),
          )}
          {submenu !== undefined && (
            <div class="jk-dd-section jk-dd-sub">
              <button
                type="button"
                role="menuitem"
                ref={subRowRef}
                class={`jk-dd-item${subOpen ? " jk-dd-item-active" : ""}`}
                aria-haspopup="menu"
                aria-expanded={subOpen}
                onPointerEnter={(event) => {
                  if (event.pointerType === "mouse") setSubOpen(true);
                }}
                onClick={() => setSubOpen((current) => subPlace?.side !== "inline" || !current)}
              >
                <span class="jk-dd-label">{submenu.label}</span>
                <span class="jk-dd-hint">{submenu.valueLabel}</span>
                <span class="jk-dd-sub-arrow">
                  <Icon name="chevron-down" />
                </span>
              </button>
              {subOpen && (
                <div
                  ref={subPanelRef}
                  class={`jk-dd-menu jk-dd-subpanel${subPlace === undefined ? " jk-dd-measuring" : ` jk-dd-sub-${subPlace.side}`}`}
                  style={subPlace === undefined || subPlace.side === "inline" ? undefined : { top: `${subPlace.top}px` }}
                  role="menu"
                  aria-label={submenu.label}
                >
                  <DropdownItems section={submenu} onPick={(value) => pick(submenu, value)} />
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
