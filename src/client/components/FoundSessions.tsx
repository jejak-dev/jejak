import { useEffect, useState } from "preact/hooks";
import type { SessionInfo } from "../../server/sessions/session-manager";
import type { TranscriptSessionResult } from "../../server/sessions/transcript-search";
import { segmentByRanges } from "../lib/editor";
import { folderName } from "../lib/format";
import type { SearchHitTarget } from "../lib/pending-jump";
import { isArchived } from "../lib/sessions";
import type { TranscriptSearchState } from "../lib/transcript-search";

const HITS_SHOWN = 3;

export interface FoundSession {
  session: SessionInfo;
  result: TranscriptSessionResult;
}

/** Hasil yang sesinya masih ada di daftar. */
export function visibleFound(
  state: TranscriptSearchState,
  sessions: readonly SessionInfo[],
): FoundSession[] {
  const byId = new Map(sessions.map((session) => [session.id, session]));
  return (state.data?.results ?? []).flatMap((result) => {
    const session = byId.get(result.sessionId);
    return session === undefined ? [] : [{ session, result }];
  });
}

export function FoundSessions({
  state,
  found,
  dotClass,
  onOpenHit,
}: {
  state: TranscriptSearchState;
  found: readonly FoundSession[];
  dotClass: (session: SessionInfo) => string;
  onOpenHit: (hit: SearchHitTarget) => void;
}) {
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => setExpanded(new Set()), [state.data]);

  if (found.length === 0) {
    if (state.status === "mencari") return <p class="jk-found-note" role="status">Mencari di percakapan…</p>;
    if (state.status === "galat") {
      return (
        <p class="jk-error-line" role="alert">
          Gagal mencari di percakapan: {state.error}
        </p>
      );
    }
    return null;
  }

  return (
    <section class="jk-found" aria-label="Di percakapan">
      <h2 class="jk-group-label">Di percakapan ({found.length})</h2>
      {found.map(({ session, result }) => {
        const open = expanded.has(session.id);
        const hits = open ? result.hits : result.hits.slice(0, HITS_SHOWN);
        const jump = (seq: number): void =>
          onOpenHit({ sessionId: session.id, seq, lastSeq: result.lastSeq, terms: state.terms });
        return (
          <div class="jk-found-session" key={session.id}>
            <button
              type="button"
              class="jk-attention-row"
              title={session.title}
              onClick={() => jump(result.hits[0]!.seq)}
            >
              <span class={dotClass(session)} aria-hidden="true" />
              <span class="jk-attention-title">{session.title}</span>
              <span class="jk-attention-meta">
                {folderName(session.cwd)}
                {isArchived(session) ? " · Arsip" : ""}
              </span>
            </button>
            {hits.map((hit) => (
              <button type="button" class="jk-found-hit" key={hit.seq} onClick={() => jump(hit.seq)}>
                <span class="jk-found-text">
                  <span class="jk-found-role">{hit.role === "user" ? "Kamu:" : "Agent:"} </span>
                  {segmentByRanges(
                    hit.snippet,
                    hit.ranges.map(([start, end]) => ({ start, end })),
                  ).map((segment, at) =>
                    segment.hit ? (
                      <mark class="jk-search-match" key={at}>
                        {segment.text}
                      </mark>
                    ) : (
                      segment.text
                    ),
                  )}
                </span>
              </button>
            ))}
            {!open && result.hits.length > HITS_SHOWN && (
              <button
                type="button"
                class="jk-link-btn"
                onClick={() => setExpanded(new Set([...expanded, session.id]))}
              >
                {result.hits.length - HITS_SHOWN} lainnya
              </button>
            )}
            {open && result.total > result.hits.length && (
              <p class="jk-found-note">Hanya {result.hits.length} terbaru yang ditampilkan.</p>
            )}
          </div>
        );
      })}
      {state.data?.truncated === true && (
        <p class="jk-found-note">Hanya {state.data.results.length} sesi terbaru yang ditampilkan.</p>
      )}
    </section>
  );
}
