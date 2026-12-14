import { useEffect, useState } from "preact/hooks";
import { ApiError, type ApiClient, type SessionRepoSummary } from "../lib/api";
import { DetailDialog } from "./DetailDialog";

export interface RepoSelectionDialogProps {
  api: ApiClient;
  sessionId: string;
  open: boolean;
  repos: readonly SessionRepoSummary[];
  truncated: boolean;
  onClose: () => void;
  onSaved: () => void;
}

export interface RepoSelectionDialogViewProps {
  open: boolean;
  repos: readonly SessionRepoSummary[];
  selected: ReadonlySet<string>;
  truncated: boolean;
  saving: boolean;
  error?: string;
  onToggle: (name: string) => void;
  onSelectAll: () => void;
  onClearAll: () => void;
  onSave: () => void;
  onShowAll: () => void;
  onClose: () => void;
}

function initialSelected(repos: readonly SessionRepoSummary[]): Set<string> {
  return new Set(repos.filter((repo) => repo.shown !== false).map((repo) => repo.name));
}

/** Tampilan murni dialog pengatur repo yang ditampilkan tanpa hook agar dapat diuji tanpa DOM. */
export function RepoSelectionDialogView({
  open,
  repos,
  selected,
  truncated,
  saving,
  error,
  onToggle,
  onSelectAll,
  onClearAll,
  onSave,
  onShowAll,
  onClose,
}: RepoSelectionDialogViewProps) {
  if (!open) return null;

  return (
    <DetailDialog
      open={open}
      title="Repo yang ditampilkan"
      idPrefix="jk-repo-selection"
      busy={saving}
      onClose={onClose}
    >
      <div class="jk-repo-sel">
        {truncated && (
          <p class="jk-panel-note">
            Folder ini besar; pemindaian berhenti lebih awal sehingga sebagian repo mungkin tidak terdaftar.
          </p>
        )}

        <div class="jk-repo-sel-tools">
          <button
            type="button"
            class="jk-link-btn"
            disabled={saving}
            onClick={onSelectAll}
          >
            Pilih semua
          </button>
          <button
            type="button"
            class="jk-link-btn"
            disabled={saving}
            onClick={onClearAll}
          >
            Kosongkan
          </button>
        </div>

        <fieldset class="jk-repo-sel-list">
          <legend class="jk-visually-hidden">Daftar repo</legend>
          {repos.map((repo) => (
            <label class="jk-repo-sel-item" key={repo.name}>
              <input
                type="checkbox"
                checked={selected.has(repo.name)}
                disabled={saving}
                onChange={() => onToggle(repo.name)}
              />
              <span class="jk-repo-sel-name">{repo.name}</span>
              {repo.primary && <span class="jk-repo-sel-tag">(utama)</span>}
              {repo.isNew === true && <span class="jk-repo-sel-new">baru</span>}
              {repo.files !== undefined && (
                <span class="jk-repo-sel-count">
                  {repo.files > 0 ? `${repo.files} berkas` : "bersih"}
                </span>
              )}
            </label>
          ))}
        </fieldset>

        {error !== undefined && (
          <p class="jk-error-line" role="alert">
            {error}
          </p>
        )}

        <div class="jk-confirm-actions jk-repo-sel-actions">
          <button
            type="button"
            class="jk-button"
            disabled={saving}
            onClick={onShowAll}
          >
            Tampilkan semua
          </button>
          <button
            type="button"
            class="jk-button"
            disabled={saving}
            onClick={onClose}
          >
            Batal
          </button>
          <button
            type="button"
            class="jk-button jk-button-primary"
            disabled={saving || selected.size === 0}
            onClick={onSave}
          >
            Simpan
          </button>
        </div>
      </div>
    </DetailDialog>
  );
}

/** Dialog pengatur daftar repo yang ditampilkan untuk folder sesi otomatis. */
export function RepoSelectionDialog({
  api,
  sessionId,
  open,
  repos,
  truncated,
  onClose,
  onSaved,
}: RepoSelectionDialogProps) {
  const [selected, setSelected] = useState<Set<string>>(() => initialSelected(repos));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | undefined>(undefined);

  useEffect(() => {
    if (!open) return;
    setSelected(initialSelected(repos));
    setSaving(false);
    setError(undefined);
  }, [open, sessionId]);

  const onToggle = (name: string): void => {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
    setError(undefined);
  };

  const onSelectAll = (): void => {
    setSelected(new Set(repos.map((repo) => repo.name)));
    setError(undefined);
  };

  const onClearAll = (): void => {
    setSelected(new Set());
    setError(undefined);
  };

  const submit = async (payload: string[] | null): Promise<void> => {
    if (saving) return;
    setSaving(true);
    setError(undefined);
    try {
      await api.setRepoSelection(sessionId, payload);
      onClose();
      onSaved();
    } catch (caught) {
      setError(
        caught instanceof ApiError && caught.message !== ""
          ? caught.message
          : "Pilihan repo gagal disimpan.",
      );
    } finally {
      setSaving(false);
    }
  };

  const onSave = (): void => {
    if (selected.size === 0) return;
    const ordered = repos.filter((repo) => selected.has(repo.name)).map((repo) => repo.name);
    void submit(ordered);
  };

  const onShowAll = (): void => {
    void submit(null);
  };

  return (
    <RepoSelectionDialogView
      open={open}
      repos={repos}
      selected={selected}
      truncated={truncated}
      saving={saving}
      error={error}
      onToggle={onToggle}
      onSelectAll={onSelectAll}
      onClearAll={onClearAll}
      onSave={onSave}
      onShowAll={onShowAll}
      onClose={onClose}
    />
  );
}
