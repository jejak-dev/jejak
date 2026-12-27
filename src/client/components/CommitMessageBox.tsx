import type { Ref } from "preact";
import { COMMIT_MESSAGE_MAX } from "../lib/git";
import { formatCount } from "../lib/format";

export interface CommitMessageBoxProps {
  draft: string;
  placeholder: string;
  stagedCount: number;
  commitEnabled: boolean;
  commitBusy: boolean;
  /** Sedang menyusun draf dari model. */
  drafting: boolean;
  error: string | undefined;
  note: string | undefined;
  buttonRef?: Ref<HTMLButtonElement>;
  onInput: (value: string) => void;
  onCommit: () => void;
  onDraft: () => void;
  onCancelDraft: () => void;
}

const NO_STAGED_HINT = "Stage perubahan dulu untuk membuat pesan.";

/** Kotak pesan commit tanpa hook; dipakai GitTab dan uji render. */
export function CommitMessageBox(props: CommitMessageBoxProps) {
  const noStaged = props.stagedCount === 0;
  return (
    <div class="jk-git-commit">
      <label class="jk-visually-hidden" for="jk-git-message">
        Pesan commit
      </label>
      <textarea
        id="jk-git-message"
        class="jk-editor jk-git-message"
        aria-label="Pesan commit"
        placeholder={props.placeholder}
        maxLength={COMMIT_MESSAGE_MAX}
        value={props.draft}
        disabled={props.commitBusy || props.drafting}
        onInput={(event) => props.onInput((event.currentTarget as HTMLTextAreaElement).value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
            event.preventDefault();
            if (props.commitEnabled) props.onCommit();
          }
        }}
      />
      <div class="jk-git-commit-meta">
        <span class="jk-git-counter">
          {formatCount(props.draft.length)}/{formatCount(COMMIT_MESSAGE_MAX)}
        </span>
        <div class="jk-git-commit-actions">
          <button
            type="button"
            class="jk-button jk-git-commit-btn"
            disabled={!props.drafting && (noStaged || props.commitBusy)}
            title={noStaged ? NO_STAGED_HINT : "Susun pesan dari perubahan yang di-stage"}
            onClick={() => (props.drafting ? props.onCancelDraft() : props.onDraft())}
          >
            {props.drafting ? "Batal menyusun" : "Buat pesan"}
          </button>
          <button
            ref={props.buttonRef}
            type="button"
            class="jk-button jk-button-primary jk-git-commit-btn"
            disabled={!props.commitEnabled}
            onClick={props.onCommit}
          >
            {props.commitBusy
              ? "Meng-commit…"
              : `Commit (${formatCount(props.stagedCount)} berkas)`}
          </button>
        </div>
      </div>
      {noStaged && <p class="jk-git-counter">{NO_STAGED_HINT}</p>}
      {props.drafting && (
        <p class="jk-git-counter" role="status">
          Menyusun pesan…
        </p>
      )}
      {props.error !== undefined && (
        <p class="jk-error-line" role="alert">
          {props.error}
        </p>
      )}
      {props.note !== undefined && (
        <p class="jk-saved-mark" role="status">
          {props.note}
        </p>
      )}
    </div>
  );
}
