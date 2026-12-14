import { useEffect, useRef, useState } from "preact/hooks";
import { formatTurnTime, type TurnEntry } from "../lib/turn-nav";

export interface TurnNavProps {
  entries: TurnEntry[];
  /** Urutan pesan yang sedang dibaca. */
  active: number;
  onJump: (turn: number) => void;
}

/**
 * Rel titik di tepi kiri timeline: satu titik per pesan pengguna. Titik yang
 * disorot atau difokus menampilkan kartu berisi pesan, awal jawaban, urutan,
 * dan waktu; klik melompat ke pesan itu.
 */
export function TurnNav({ entries, active, onJump }: TurnNavProps) {
  const [preview, setPreview] = useState<{ turn: number; top: number } | undefined>(undefined);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const railRef = useRef<HTMLDivElement | null>(null);
  const dotRefs = useRef<(HTMLButtonElement | null)[]>([]);

  // Titik aktif tetap terlihat bila rel lebih panjang dari layar.
  useEffect(() => {
    const rail = railRef.current;
    const dot = dotRefs.current[active];
    if (rail === null || dot === null || dot === undefined) return;
    const top = dot.offsetTop;
    if (top < rail.scrollTop || top + dot.offsetHeight > rail.scrollTop + rail.clientHeight) {
      rail.scrollTop = top - rail.clientHeight / 2;
    }
  }, [active, entries.length]);

  if (entries.length < 2) return null;

  const show = (turn: number, element: HTMLElement): void => {
    const wrap = wrapRef.current;
    if (wrap === null) return;
    const dot = element.getBoundingClientRect();
    const base = wrap.getBoundingClientRect();
    setPreview({ turn, top: dot.top + dot.height / 2 - base.top });
  };

  const shown = preview === undefined ? undefined : entries[preview.turn];

  return (
    <nav class="jk-turnnav" ref={wrapRef} aria-label="Navigasi pesan">
      <div class="jk-turnnav-rail" ref={railRef} onMouseLeave={() => setPreview(undefined)}>
        {entries.map((entry) => (
          <button
            key={entry.turn}
            type="button"
            class={`jk-turnnav-dot${entry.turn === active ? " is-active" : ""}${
              preview?.turn === entry.turn ? " is-hover" : ""
            }`}
            ref={(element) => {
              dotRefs.current[entry.turn] = element;
            }}
            aria-label={`Pesan ${entry.turn + 1} dari ${entries.length}: ${entry.prompt}`}
            aria-current={entry.turn === active ? "true" : undefined}
            onMouseEnter={(event) => show(entry.turn, event.currentTarget)}
            onFocus={(event) => show(entry.turn, event.currentTarget)}
            onBlur={() => setPreview(undefined)}
            onClick={() => onJump(entry.turn)}
          >
            <i aria-hidden="true" />
          </button>
        ))}
      </div>
      {shown !== undefined && preview !== undefined && (
        <div class="jk-turnnav-card" style={{ top: `${preview.top}px` }} aria-hidden="true">
          <p class="jk-turnnav-prompt">{shown.prompt}</p>
          {shown.reply !== "" && <p class="jk-turnnav-reply">{shown.reply}</p>}
          <p class="jk-turnnav-meta">
            <span>
              {shown.turn + 1} dari {entries.length}
            </span>
            {shown.at !== undefined && <span>{formatTurnTime(shown.at)}</span>}
          </p>
        </div>
      )}
    </nav>
  );
}
