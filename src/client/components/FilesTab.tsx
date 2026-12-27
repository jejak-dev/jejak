import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import {
  ApiError,
  type ApiClient,
  type DirEntry,
  type FileContent,
  type SearchResult,
} from "../lib/api";
import { formatSize, joinPath, parentPath } from "../lib/files";
import {
  ancestorDirs,
  isMarkdownPath,
  loadTreeHidden,
  saveTreeHidden,
  toggleExpanded,
} from "../lib/file-tree";
import {
  describeSaveError,
  segmentByRanges,
  isDirty,
  isEditable,
} from "../lib/editor";
import { formatCount } from "../lib/format";
import { mediaKind, mediaUrl } from "../lib/media";
import {
  flushFileEdits,
  readFileEdit,
  removeFileEdit,
  settleSavedFile,
  subscribeSaved,
  writeFileEdit,
} from "../lib/file-edits";
import type { PaneTabKey } from "../lib/panel-prefs";
import { prepareMarkdownPreview } from "../lib/md-preview";
import { CodeEditor } from "./CodeEditor";
import { CodeView } from "./CodeView";
import { FileTree } from "./FileTree";
import type { LineRange } from "../lib/file-mention";
import { PaneResizer } from "./PaneResizer";
import {
  FILE_TREE_WIDTH_DEFAULT,
  FILE_TREE_WIDTH_MAX,
  FILE_TREE_WIDTH_MIN,
  fileTreeWidth,
} from "../lib/file-tree-width";
import { AddContextButton } from "./AddContextButton";
import { fileContextItems, useContextMenu } from "./ContextMenu";
import { Icon } from "./Icon";
import { Markdown } from "./Markdown";
import { SelectionPinButton, useSelectionPin } from "./SelectionPin";
import { renderedSelectionLines } from "../lib/rendered-selection-lines";

export interface FilesTabProps {
  api: ApiClient;
  sessionId: string;
  open: boolean;
  refreshToken: number;
  /** Nama repo workspace; undefined berarti repo utama (cwd sesi). */
  repo?: string;
  /** Kunci tab; berkas terbuka dan draf disimpan per (sesi, tab). */
  tabKey?: PaneTabKey;
  /** Pengguna sudah memilih repo sendiri (bukan bawaan panel). */
  repoDipilih?: boolean;
  /** Sesi sedang berjalan: penyuntingan dinonaktifkan sampai selesai. */
  sessionRunning?: boolean;
  /** Tambah referensi berkas ke kolom pesan (jalur relatif repo + repo). */
  onAddContext?: (path: string, repo?: string, lines?: LineRange) => void;
}

const SEARCH_DEBOUNCE_MS = 300;
const SAVED_NOTE_MS = 2500;

function errorMessage(caught: unknown): string {
  return caught instanceof ApiError ? caught.message : "isi folder tidak dapat dimuat";
}

/** "a, b" -> ["a", "b"]; item kosong dibuang. */
function splitGlobs(value: string): string[] {
  return value
    .split(",")
    .map((item) => item.trim())
    .filter((item) => item !== "");
}

/** Mengelompokkan hasil per berkas, mempertahankan urutan server. */
function groupByFile<T extends { path: string }>(matches: T[]): Array<{ path: string; items: T[] }> {
  const groups: Array<{ path: string; items: T[] }> = [];
  for (const match of matches) {
    const last = groups[groups.length - 1];
    if (last !== undefined && last.path === match.path) last.items.push(match);
    else groups.push({ path: match.path, items: [match] });
  }
  return groups;
}

function searchErrorMessage(caught: unknown): string {
  return caught instanceof ApiError ? caught.message : "pencarian tidak dapat dijalankan";
}

export function FilesTab({
  api,
  sessionId,
  open,
  refreshToken,
  repo,
  tabKey = "files",
  repoDipilih = false,
  sessionRunning = false,
  onAddContext,
}: FilesTabProps) {
  const addContext = onAddContext === undefined ? undefined : (path: string): void => onAddContext(path, repo);
  const context = useContextMenu();
  // Simpanan dibaca sekali saat dipasang; suntingan langsung tampil lagi.
  const [saved] = useState(() => readFileEdit(sessionId, tabKey));
  const [file, setFile] = useState<FileContent | undefined>(saved?.edit?.file);
  const [error, setError] = useState<string | undefined>(undefined);
  const [loading, setLoading] = useState(false);

  const [searchInput, setSearchInput] = useState("");
  const [searchCase, setSearchCase] = useState(false);
  const [searchRegex, setSearchRegex] = useState(false);
  const [searchWord, setSearchWord] = useState(false);
  const [searchInclude, setSearchInclude] = useState("");
  const [searchExclude, setSearchExclude] = useState("");
  const [searchResult, setSearchResult] = useState<SearchResult | undefined>(undefined);
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchError, setSearchError] = useState<string | undefined>(undefined);

  const [editing, setEditing] = useState(saved?.edit !== undefined);
  const [draft, setDraft] = useState(saved?.edit?.draft ?? "");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | undefined>(undefined);
  const [conflict, setConflict] = useState(false);
  const [confirmReload, setConfirmReload] = useState(false);
  const [editDisabled, setEditDisabled] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [savedNote, setSavedNote] = useState(false);
  const [highlightLine, setHighlightLine] = useState<number | undefined>(undefined);
  const [codeMode, setCodeMode] = useState(false);
  const [treeHidden, setTreeHidden] = useState(() =>
    loadTreeHidden(typeof localStorage === "undefined" ? undefined : localStorage),
  );
  const [treeListings, setTreeListings] = useState<Record<string, DirEntry[]>>({});
  const [treeExpanded, setTreeExpanded] = useState<Set<string>>(new Set());
  const [treeFilter, setTreeFilter] = useState("");

  const requestRef = useRef(0);
  const lastPathRef = useRef<string | undefined>(saved?.path);
  const searchRef = useRef(0);
  const searchTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const tokenRef = useRef(0);
  const loadedRef = useRef(false);
  const repoRef = useRef(repo);
  // Repo asal berkas yang terbuka; bisa berbeda dari prop setelah dipulihkan.
  const openedRepoRef = useRef(saved === undefined ? repo : saved.repo);
  // Berkas yang tampil berasal dari simpanan: repo bawaan tidak boleh menimpanya.
  const pulihRef = useRef(saved !== undefined);
  const pendingActionRef = useRef<(() => void) | undefined>(undefined);
  const savedTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const backRef = useRef<HTMLButtonElement | null>(null);
  const codeRef = useRef<HTMLDivElement | null>(null);

  const original = file?.content ?? "";
  const dirty = file !== undefined && editing && isDirty(original, draft);
  const dirtyRef = useRef(false);
  dirtyRef.current = dirty;
  const fileRef = useRef(file);
  fileRef.current = file;
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const editingRef = useRef(editing);
  editingRef.current = editing;

  /** Catat berkas terbuka, beserta draf bila ada, ke simpanan tab ini. */
  const remember = (target: FileContent, text?: string): void => {
    writeFileEdit(sessionId, tabKey, {
      path: target.path,
      repo: openedRepoRef.current,
      ...(text === undefined ? {} : { edit: { file: target, draft: text } }),
    });
  };

  const changeDraft = (text: string): void => {
    draftRef.current = text;
    setDraft(text);
    if (file !== undefined) remember(file, text);
  };

  // `from` berupa objek karena repo undefined berarti repo utama, bukan "pakai prop".
  const run = async (
    path: string,
    line?: number,
    from: { repo?: string } = { repo },
  ): Promise<void> => {
    requestRef.current += 1;
    lastPathRef.current = path;
    const ticket = requestRef.current;
    setLoading(true);
    setError(undefined);
    try {
      const payload = await api.getFile(sessionId, path, from.repo);
      // Ketikan yang dimulai selagi memuat tidak boleh tertimpa.
      if (ticket !== requestRef.current || dirtyRef.current) return;
      openedRepoRef.current = from.repo;
      setFile(payload);
      remember(payload);
      setHighlightLine(line);
    } catch (caught) {
      if (ticket !== requestRef.current) return;
      setError(errorMessage(caught));
    } finally {
      if (ticket === requestRef.current) setLoading(false);
    }
  };

  const resetEditor = (): void => {
    dirtyRef.current = false;
    setEditing(false);
    setDraft("");
    setSaveError(undefined);
    setConflict(false);
    setConfirmReload(false);
  };

  const clearSavedNote = (): void => {
    if (savedTimerRef.current !== undefined) clearTimeout(savedTimerRef.current);
    savedTimerRef.current = undefined;
    setSavedNote(false);
  };

  const showSavedNote = (): void => {
    if (savedTimerRef.current !== undefined) clearTimeout(savedTimerRef.current);
    setSavedNote(true);
    savedTimerRef.current = setTimeout(() => {
      savedTimerRef.current = undefined;
      setSavedNote(false);
    }, SAVED_NOTE_MS);
  };

  useEffect(() => {
    return () => {
      if (savedTimerRef.current !== undefined) clearTimeout(savedTimerRef.current);
    };
  }, []);

  /** Jalankan navigasi; tahan dulu bila ada suntingan yang belum disimpan. */
  const leave = (action: () => void): void => {
    if (dirtyRef.current) {
      pendingActionRef.current = action;
      setConfirmDiscard(true);
      return;
    }
    action();
  };

  const discardAndRun = (): void => {
    setConfirmDiscard(false);
    const action = pendingActionRef.current;
    pendingActionRef.current = undefined;
    if (file !== undefined) remember(file);
    resetEditor();
    clearSavedNote();
    action?.();
  };

  const keepEditing = (): void => {
    setConfirmDiscard(false);
    pendingActionRef.current = undefined;
  };

  const clearSearch = (): void => {
    searchRef.current += 1;
    setSearchResult(undefined);
    setSearchError(undefined);
    setSearchLoading(false);
  };

  // Muat saat tab dibuka; refresh hanya berlaku untuk tampilan yang sedang aktif.
  // Repo berganti: kembali ke akar pohon dan muat ulang dari awal.
  useEffect(() => {
    if (!open) return;
    const forced = refreshToken !== tokenRef.current;
    const repoChanged = repoRef.current !== repo;
    repoRef.current = repo;
    if (!forced && !repoChanged && loadedRef.current) return;
    if (repoChanged) clearSearch();
    // Repo yang berubah sendiri (daftar repo baru dimuat) tidak boleh membuang
    // berkas yang dipulihkan; hanya pilihan pengguna yang boleh.
    const tetap = repoChanged && pulihRef.current && !repoDipilih;
    if (tetap || (repoChanged && file !== undefined && repo === openedRepoRef.current)) {
      tokenRef.current = refreshToken;
      return;
    }
    // Draf yang sedang dikerjakan tidak boleh tertimpa muat ulang otomatis.
    if (dirtyRef.current) {
      tokenRef.current = refreshToken;
      if (repoChanged) {
        pendingActionRef.current = () => {
          removeFileEdit(sessionId, tabKey);
          setFile(undefined);
        };
        setConfirmDiscard(true);
      }
      return;
    }
    loadedRef.current = true;
    tokenRef.current = refreshToken;
    if (repoChanged) {
      // Tanpa berkas terbuka, simpanan yang belum dipulihkan dibiarkan.
      if (file !== undefined) {
        removeFileEdit(sessionId, tabKey);
        setFile(undefined);
      }
      return;
    }
    if (file !== undefined) void run(file.path, undefined, { repo: openedRepoRef.current });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, sessionId, refreshToken, repo]);

  // Pencarian teks: debounce 300 ms; respons lama diabaikan lewat penghitung.
  useEffect(() => {
    if (!open) return;
    const trimmed = searchInput.trim();
    const query = trimmed.startsWith("?") ? trimmed.slice(1).trim() : "";
    if (query === "") {
      clearSearch();
      return;
    }
    setSearchLoading(true);
    const timer = setTimeout(() => {
      searchTimerRef.current = undefined;
      void runSearch(query);
    }, SEARCH_DEBOUNCE_MS);
    searchTimerRef.current = timer;
    return () => {
      clearTimeout(timer);
      if (searchTimerRef.current === timer) searchTimerRef.current = undefined;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, searchInput, searchCase, searchRegex, searchWord, searchInclude, searchExclude, repo, sessionId]);

  const runSearch = async (query: string): Promise<void> => {
    searchRef.current += 1;
    const ticket = searchRef.current;
    setSearchLoading(true);
    setSearchError(undefined);
    try {
      const payload = await api.searchFiles(sessionId, query, {
        repo,
        caseSensitive: searchCase,
        regex: searchRegex,
        wholeWord: searchWord,
        include: splitGlobs(searchInclude),
        exclude: splitGlobs(searchExclude),
      });
      if (ticket !== searchRef.current) return;
      setSearchResult(payload);
    } catch (caught) {
      if (ticket !== searchRef.current) return;
      setSearchResult(undefined);
      setSearchError(searchErrorMessage(caught));
    } finally {
      if (ticket === searchRef.current) setSearchLoading(false);
    }
  };

  // Saat membuka berkas: fokus ke tombol "Kembali".
  useEffect(() => {
    if (file !== undefined) backRef.current?.focus();
  }, [file]);

  // Gulir ke baris hasil pencarian setelah berkas termuat.
  useEffect(() => {
    if (file === undefined || highlightLine === undefined) return;
    const node = codeRef.current?.querySelector(`[data-line="${highlightLine}"]`);
    if (node instanceof HTMLElement) node.scrollIntoView({ block: "center" });
  }, [file, highlightLine]);

  // Buka lagi berkas yang tadi terbuka tanpa suntingan.
  useEffect(() => {
    if (saved === undefined || saved.edit !== undefined) return;
    requestRef.current += 1;
    const ticket = requestRef.current;
    void api.getFile(sessionId, saved.path, saved.repo).then(
      (payload) => {
        if (ticket === requestRef.current) setFile(payload);
      },
      () => {
        // Terhapus atau tak terbaca: kembali ke daftar tanpa galat.
        if (ticket === requestRef.current) removeFileEdit(sessionId, tabKey);
      },
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Simpan yang selesai, termasuk yang dikirim instans sebelum tab dipindah.
  useEffect(
    () =>
      subscribeSaved(sessionId, tabKey, (result) => {
        const current = fileRef.current;
        if (current?.path !== result.path || openedRepoRef.current !== result.repo) return;
        setFile({
          ...current,
          content: result.sent,
          size: result.size,
          version: result.version,
        });
        // Ketikan sesudah simpan dikirim tetap disunting di atas versi baru.
        if (editingRef.current && draftRef.current !== result.sent) return;
        resetEditor();
        showSavedNote();
      }),
    [sessionId, tabKey],
  );

  // Lepas tab: bilas simpanan supaya muat ulang berikutnya tidak kehilangan, dan
  // abaikan berkas yang masih dimuat supaya tidak menulis ke simpanan tab tertutup.
  useEffect(
    () => () => {
      requestRef.current += 1;
      flushFileEdits();
    },
    [],
  );

  const openFile = (path: string, line?: number, from?: { repo?: string }): void => {
    leave(() => {
      resetEditor();
      setCodeMode(false);
      pulihRef.current = false;
      void run(path, line, from);
    });
  };

  const goBack = (): void => {
    leave(() => {
      resetEditor();
      requestRef.current += 1;
      pulihRef.current = false;
      removeFileEdit(sessionId, tabKey);
      setFile(undefined);
      setError(undefined);
    });
  };

  /** Muat isi satu folder pohon bila belum ada di cache. */
  const loadTreeDir = async (path: string): Promise<void> => {
    try {
      const payload = await api.getFiles(sessionId, path === "" ? undefined : path, repo);
      setTreeListings((current) => ({ ...current, [path]: payload.entries }));
    } catch {
      // pohon hanya pelengkap; kegagalan muat tidak mengganggu penampil
    }
  };

  const toggleTreeDir = (path: string): void => {
    const willExpand = !treeExpanded.has(path);
    setTreeExpanded((current) => toggleExpanded(current, path));
    if (willExpand && treeListings[path] === undefined) void loadTreeDir(path);
  };

  // Pohon: reset cache saat repo/sesi/refresh berganti, lalu muat akar dan
  // folder induk berkas yang sedang dibuka.
  useEffect(() => {
    if (!open) return;
    setTreeListings({});
    setTreeExpanded(new Set());
    setTreeFilter("");
    void loadTreeDir("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, sessionId, refreshToken, repo]);

  useEffect(() => {
    if (!open || file === undefined) return;
    const dirs = ancestorDirs(file.path);
    setTreeExpanded((current) => {
      const next = new Set(current);
      for (const path of dirs) next.add(path);
      return next;
    });
    for (const path of dirs) {
      if (treeListings[path] === undefined) void loadTreeDir(path);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, file?.path, sessionId, repo]);

  const toggleTree = (): void => {
    setTreeHidden((current) => {
      const next = !current;
      if (typeof localStorage !== "undefined") saveTreeHidden(localStorage, next);
      return next;
    });
  };

  /** Tautan relatif di pratinjau Markdown -> berkas di repo. */
  const openRelativeLink = (href: string): boolean => {
    if (file === undefined) return false;
    if (href.startsWith("#") || /^[A-Za-z][A-Za-z0-9+.-]*:/.test(href)) return false;
    const clean = href.split("#")[0]?.split("?")[0] ?? "";
    if (clean === "") return false;
    const base = parentPath(file.path);
    const segments = (clean.startsWith("/") ? clean.slice(1) : joinPath(base, clean)).split("/");
    const resolved: string[] = [];
    for (const segment of segments) {
      if (segment === "" || segment === ".") continue;
      if (segment === "..") resolved.pop();
      else resolved.push(segment);
    }
    if (resolved.length === 0) return false;
    openFile(resolved.join("/"), undefined, { repo: openedRepoRef.current });
    return true;
  };

  const startEdit = (): void => {
    if (file === undefined || !isEditable(file)) return;
    setEditing(true);
    setDraft(file.content ?? "");
    setSaveError(undefined);
    setConflict(false);
    setConfirmReload(false);
    clearSavedNote();
  };

  const cancelEdit = (): void => {
    if (dirty) {
      pendingActionRef.current = () => {
        resetEditor();
        clearSavedNote();
      };
      setConfirmDiscard(true);
      return;
    }
    resetEditor();
    clearSavedNote();
  };

  const save = async (): Promise<void> => {
    if (file === undefined || file.version === undefined || saving) return;
    setSaving(true);
    setSaveError(undefined);
    setConflict(false);
    setConfirmReload(false);
    const target = { path: file.path, repo: openedRepoRef.current };
    const sent = draft;
    try {
      const result = await api.saveFile(sessionId, {
        path: target.path,
        content: sent,
        baseVersion: file.version,
        repo: target.repo,
      });
      settleSavedFile(sessionId, tabKey, {
        ...target,
        sent,
        version: result.version,
        size: result.size,
      });
    } catch (caught) {
      const described = describeSaveError(caught);
      setSaveError(described.message);
      setConflict(described.conflict);
      if (caught instanceof ApiError && caught.status === 403) setEditDisabled(true);
    } finally {
      setSaving(false);
    }
  };

  const reloadFromDisk = async (): Promise<void> => {
    if (file === undefined) return;
    setConfirmReload(false);
    setSaveError(undefined);
    requestRef.current += 1;
    const ticket = requestRef.current;
    try {
      const payload = await api.getFile(sessionId, file.path, openedRepoRef.current);
      if (ticket !== requestRef.current) return;
      setFile(payload);
      setDraft(payload.content ?? "");
      remember(payload);
      setConflict(false);
      setHighlightLine(undefined);
    } catch (caught) {
      setSaveError(errorMessage(caught));
    }
  };

  const keepEditingAfterConflict = (): void => {
    setConflict(false);
    setConfirmReload(false);
    setSaveError(undefined);
  };

  const onEditorKeyDown = (event: KeyboardEvent): void => {
    if (event.key === "s" && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      void save();
    }
  };

  const trimmedInput = searchInput.trim();
  const searchMode = trimmedInput.startsWith("?");
  const searchQuery = searchMode ? trimmedInput.slice(1).trim() : "";
  const treeFilterFull = searchMode ? "" : searchInput;
  const showResults = searchMode && searchQuery !== "";
  const isMarkdown = file !== undefined && isMarkdownPath(file.path);
  const showPreview = isMarkdown && !codeMode;
  const showTree = !treeHidden;
  const [treeWidth, setTreeWidth] = useState<number>(() => {
    try {
      return fileTreeWidth.load(window.localStorage);
    } catch {
      return FILE_TREE_WIDTH_DEFAULT;
    }
  });
  const commitTreeWidth = (width: number): void => {
    setTreeWidth(width);
    try {
      fileTreeWidth.save(window.localStorage, width);
    } catch {
      // penyimpanan tidak tersedia
    }
  };
  const previewText = useMemo(
    () => prepareMarkdownPreview(file?.content ?? ""),
    [file?.content],
  );
  const previewRef = useRef<HTMLDivElement | null>(null);
  const [previewPin, clearPreviewPin] = useSelectionPin(
    previewRef,
    (root, selection) => {
      // Teks render dari awal pratinjau sampai awal seleksi, untuk membedakan
      // teks yang muncul lebih dari sekali.
      const selected = selection.getRangeAt(0);
      const before = document.createRange();
      before.setStart(root, 0);
      before.setEnd(selected.startContainer, selected.startOffset);
      return renderedSelectionLines(file?.content ?? "", before.toString(), selection.toString());
    },
    showPreview && onAddContext !== undefined,
  );
  const retry = (): void => {
    if (file !== undefined) void run(file.path, undefined, { repo: openedRepoRef.current });
    else if (lastPathRef.current !== undefined) void run(lastPathRef.current);
  };

  return (
    <div class="jk-panel-body">
      {error !== undefined && (
        <div class="jk-panel-error">
          <p class="jk-error-line" role="alert">
            {error}
          </p>
          <button
            type="button"
            class="jk-link-btn"
            onClick={retry}
          >
            Coba lagi
          </button>
        </div>
      )}

      {confirmDiscard && (
        <div class="jk-panel-note jk-discard-prompt" role="alert">
          <span>Ada perubahan yang belum disimpan. Buang?</span>
          <button type="button" class="jk-link-btn" onClick={discardAndRun}>
            Buang
          </button>
          <button type="button" class="jk-link-btn" onClick={keepEditing}>
            Tetap di sini
          </button>
        </div>
      )}

      {loading && <p class="jk-panel-note">Memuat…</p>}

      {file !== undefined ? (
        <div class="jk-panel-file-view">
          <div
            class={showTree ? "jk-file-split" : undefined}
            style={showTree ? { "--file-tree-w": `${treeWidth}px` } : undefined}
          >
            <div class="jk-file-main">
            <div class="jk-panel-file-head">
              <button
                ref={backRef}
                type="button"
                class="jk-link-btn"
                onClick={goBack}
              >
                ← Kembali
              </button>
              <span class="jk-panel-name" title={file.path}>
                {file.path}
              </span>
              {dirty && <span class="jk-dirty-mark">Belum disimpan</span>}
              {!dirty && savedNote && <span class="jk-saved-mark" role="status">Tersimpan</span>}
              <span class="jk-panel-size">{formatSize(file.size)}</span>
              {!editing && isMarkdown && (
                <button
                  type="button"
                  class="jk-icon-btn jk-panel-tool-btn"
                  aria-label={codeMode ? "Tampilkan pratinjau" : "Tampilkan kode"}
                  aria-pressed={codeMode}
                  title={codeMode ? "Tampilkan pratinjau" : "Tampilkan kode"}
                  onClick={() => setCodeMode((value) => !value)}
                >
                  <Icon name={codeMode ? "eye" : "code"} />
                </button>
              )}
              {onAddContext !== undefined && (
                <AddContextButton
                  path={file.path}
                  onAdd={(path) => onAddContext(path, openedRepoRef.current)}
                />
              )}
              <button
                type="button"
                class="jk-icon-btn jk-panel-tool-btn"
                aria-label={treeHidden ? "Tampilkan pohon berkas" : "Sembunyikan pohon berkas"}
                aria-pressed={!treeHidden}
                title={treeHidden ? "Tampilkan pohon berkas" : "Sembunyikan pohon berkas"}
                onClick={toggleTree}
              >
                <Icon name="list" />
              </button>
              {!editing && !editDisabled && isEditable(file) && (
                <button
                  type="button"
                  class="jk-button jk-button-secondary jk-panel-edit-btn"
                  disabled={sessionRunning}
                  title={sessionRunning ? "Tunggu sesi selesai" : undefined}
                  onClick={startEdit}
                >
                  Sunting
                </button>
              )}
              {editing && (
                <>
                  <button
                    type="button"
                    class="jk-button jk-button-primary jk-panel-edit-btn"
                    disabled={!dirty || saving}
                    onClick={() => void save()}
                  >
                    {saving ? "Menyimpan…" : "Simpan"}
                  </button>
                  <button
                    type="button"
                    class="jk-button jk-button-secondary jk-panel-edit-btn"
                    onClick={cancelEdit}
                  >
                    Batal
                  </button>
                </>
              )}
            </div>

            {editDisabled && !editing && (
              <p class="jk-panel-note">Penyuntingan berkas dimatikan di server.</p>
            )}
            {sessionRunning && !editing && !editDisabled && isEditable(file) && (
              <p class="jk-panel-note">Tunggu sesi selesai untuk menyunting berkas ini.</p>
            )}

            {saveError !== undefined && (
              <div class="jk-panel-error">
                <p class="jk-error-line" role="alert">
                  {saveError}
                </p>
                {conflict && (
                  <div class="jk-save-actions">
                    {confirmReload ? (
                      <>
                        <span class="jk-panel-note">Buang perubahan?</span>
                        <button type="button" class="jk-link-btn" onClick={() => void reloadFromDisk()}>
                          Buang
                        </button>
                        <button type="button" class="jk-link-btn" onClick={() => setConfirmReload(false)}>
                          Tetap di sini
                        </button>
                      </>
                    ) : (
                      <>
                        <button type="button" class="jk-link-btn" onClick={() => setConfirmReload(true)}>
                          Muat ulang dari disk
                        </button>
                        <button type="button" class="jk-link-btn" onClick={keepEditingAfterConflict}>
                          Tetap sunting
                        </button>
                      </>
                    )}
                  </div>
                )}
              </div>
            )}

            {file.binary ? (
              mediaKind(file.path) === "image" ? (
                <div class="jk-file-media">
                  <img src={mediaUrl(sessionId, file.path, openedRepoRef.current)} alt={file.path} />
                </div>
              ) : mediaKind(file.path) === "video" ? (
                <div class="jk-file-media">
                  <video src={mediaUrl(sessionId, file.path, openedRepoRef.current)} controls playsInline />
                </div>
              ) : (
                <p class="jk-panel-note">Berkas biner tidak ditampilkan.</p>
              )
            ) : editing ? (
              <CodeEditor
                path={file.path}
                value={draft}
                onInput={changeDraft}
                onKeyDown={onEditorKeyDown}
                ariaLabel={`Sunting ${file.path}`}
              />
            ) : showPreview ? (
              <>
                {/* Di luar pratinjau supaya teks tombol tak ikut dihitung pemeta seleksi. */}
                {previewPin !== undefined && onAddContext !== undefined && (
                  <SelectionPinButton
                    pin={previewPin}
                    onPin={(lines) => onAddContext(file.path, openedRepoRef.current, lines)}
                    onDone={clearPreviewPin}
                  />
                )}
                <div class="jk-file-preview" ref={previewRef}>
                  <Markdown text={previewText} onLink={openRelativeLink} rich />
                </div>
              </>
            ) : (
              <>
                <CodeView
                  content={file.content ?? ""}
                  path={file.path}
                  highlightLine={highlightLine}
                  viewRef={codeRef}
                  onPinLines={
                    onAddContext === undefined
                      ? undefined
                      : (lines) => onAddContext(file.path, openedRepoRef.current, lines)
                  }
                />
                {file.truncated && <p class="jk-panel-note">Hanya 256 KB pertama yang ditampilkan.</p>}
              </>
            )}
          </div>
          {showTree && (
            <PaneResizer
              width={treeWidth}
              min={FILE_TREE_WIDTH_MIN}
              max={FILE_TREE_WIDTH_MAX}
              def={FILE_TREE_WIDTH_DEFAULT}
              label="Lebar daftar berkas"
              edge="start"
              className="jk-resizer-file-tree"
              style={{ right: `${treeWidth - 3}px` }}
              clamp={fileTreeWidth.clamp}
              keyFor={(current, key) => fileTreeWidth.forKey(current, key, "ArrowLeft")}
              onChange={setTreeWidth}
              onCommit={commitTreeWidth}
            />
          )}
          {showTree && (
            <FileTree
              listings={treeListings}
              expanded={treeExpanded}
              activePath={file.path}
              filter={treeFilter}
              onFilterChange={setTreeFilter}
              onToggle={toggleTreeDir}
              onOpen={(path) => openFile(path)}
              onAddContext={addContext}
            />
          )}
          </div>
        </div>
      ) : (
        <>
          <div class="jk-search">
            <input
              type="search"
              class="jk-input jk-search-input"
              placeholder="Filter, atau ? untuk mencari"
              aria-label="Saring berkas atau cari teks"
              maxLength={200}
              value={searchInput}
              onInput={(event) => setSearchInput((event.currentTarget as HTMLInputElement).value)}
              onKeyDown={(event) => {
                if (event.key !== "Enter" || !searchMode) return;
                event.preventDefault();
                if (searchTimerRef.current !== undefined) {
                  clearTimeout(searchTimerRef.current);
                  searchTimerRef.current = undefined;
                }
                if (searchQuery !== "") void runSearch(searchQuery);
              }}
            />
            {searchMode && (
              <>
                <button
                  type="button"
                  class={`jk-search-case${searchCase ? " jk-search-case-on" : ""}`}
                  aria-pressed={searchCase}
                  aria-label="Peka huruf besar-kecil"
                  title="Peka huruf besar-kecil"
                  onClick={() => setSearchCase((value) => !value)}
                >
                  Aa
                </button>
                <button
                  type="button"
                  class={`jk-search-case${searchWord ? " jk-search-case-on" : ""}`}
                  aria-pressed={searchWord}
                  aria-label="Kata utuh"
                  title="Kata utuh"
                  onClick={() => setSearchWord((value) => !value)}
                >
                  ab
                </button>
                <button
                  type="button"
                  class={`jk-search-case${searchRegex ? " jk-search-case-on" : ""}`}
                  aria-pressed={searchRegex}
                  aria-label="Regex"
                  title="Regex (PCRE)"
                  onClick={() => setSearchRegex((value) => !value)}
                >
                  .*
                </button>
              </>
            )}
          </div>
          {searchMode && (
            <div class="jk-search-globs">
              <input
                type="text"
                class="jk-input"
                placeholder="Sertakan: *.ts, src/**"
                aria-label="Sertakan berkas (glob, pisah koma)"
                value={searchInclude}
                onInput={(event) => setSearchInclude((event.currentTarget as HTMLInputElement).value)}
              />
              <input
                type="text"
                class="jk-input"
                placeholder="Kecualikan: tests/**"
                aria-label="Kecualikan berkas (glob, pisah koma)"
                value={searchExclude}
                onInput={(event) => setSearchExclude((event.currentTarget as HTMLInputElement).value)}
              />
            </div>
          )}

          {searchError !== undefined && (
            <p class="jk-error-line" role="alert">
              {searchError}
            </p>
          )}

          {showResults ? (
            <div class="jk-search-results" aria-live="polite">
              {searchLoading && <p class="jk-panel-note">Mencari…</p>}
              {!searchLoading && searchResult !== undefined && (
                <>
                  {searchResult.matches.length === 0 ? (
                    <p class="jk-panel-note">Tidak ada hasil.</p>
                  ) : (
                    groupByFile(searchResult.matches).map((group) => (
                      <div class="jk-search-group" key={group.path}>
                        <div
                          class="jk-search-file"
                          onContextMenu={(event) =>
                            context.open(event, fileContextItems(group.path, false, addContext))
                          }
                        >
                          <span class="jk-search-path">{group.path}</span>
                          <span class="jk-search-count">{group.items.length}</span>
                          {addContext !== undefined && (
                            <AddContextButton path={group.path} onAdd={addContext} />
                          )}
                        </div>
                        {group.items.map((match, index) => {
                          const segments =
                            match.ranges !== undefined
                              ? segmentByRanges(match.text, match.ranges)
                              : undefined;
                          return (
                            <button
                              type="button"
                              class="jk-search-hit"
                              key={`${match.line}\0${index}`}
                              onClick={() => openFile(match.path, match.line)}
                            >
                              <span class="jk-search-line">{match.line}</span>
                              <span class="jk-search-text">
                                {segments === undefined
                                  ? match.text
                                  : segments.map((segment, at) =>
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
                          );
                        })}
                      </div>
                    ))
                  )}
                  {searchResult.truncated && <p class="jk-panel-note">Hasil dipotong.</p>}
                  <p class="jk-panel-note">
                    {formatCount(searchResult.matches.length)} hasil dari{" "}
                    {formatCount(searchResult.files)} berkas dipindai.
                  </p>
                </>
              )}
            </div>
          ) : (
            <div class="jk-panel-tree-full">
              <FileTree
                listings={treeListings}
                expanded={treeExpanded}
                filter={treeFilterFull}
                onFilterChange={() => {}}
                onToggle={toggleTreeDir}
                onOpen={(path) => openFile(path)}
                onAddContext={addContext}
                showFilter={false}
              />
            </div>
          )}
        </>
      )}
      {context.menu}
    </div>
  );
}
