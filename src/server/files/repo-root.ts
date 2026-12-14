import { realpath } from "node:fs/promises";
import { basename } from "node:path";
import type {
  SessionInfo,
  WorkspaceResolver,
  WorkspaceResolverRepo,
} from "../sessions/session-manager";
import { detectNestedRepos } from "./nested-repos";
import { FileError } from "./path";
import { applyRepoSelection, type RepoSelectionStore } from "./repo-selection";

/** Bagian SessionInfo yang dibutuhkan pemilihan akar repo. */
export type RepoRootSession = Pick<SessionInfo, "cwd" | "workspaceId">;

/** Sumber daftar repo milik sebuah sesi: workspace manual atau deteksi otomatis. */
export type SessionRepoSource = "workspace" | "otomatis";

/** Opsi tambahan untuk `sessionRepoView`. */
export interface SessionRepoViewOptions {
  selection?: RepoSelectionStore;
}

/** Satu sumber daftar repo sesi untuk panel, rute berkas, dan laporan. */
export interface SessionRepoView {
  source: SessionRepoSource;
  repos: WorkspaceResolverRepo[];
  truncated: boolean;
  filtered: boolean;
  shown: Set<string>;
  newNames: Set<string>;
}

const NO_WORKSPACE = "Sesi ini tidak punya workspace.";
const UNKNOWN_REPO = "Repo tidak ada di workspace.";
const MISSING_REPO = "Folder repo tidak ditemukan.";
const INVALID_REPO = "Parameter repo tidak valid.";
const FALLBACK_CWD_REPO_NAME = "(folder sesi)";

function invalid(message: string): FileError {
  return new FileError(message, "tidak-valid");
}

/**
 * Mengembalikan daftar repo milik sebuah sesi: dari workspace bila sesi memakai
 * `workspaceId`, atau dari deteksi otomatis folder repo git di bawah `cwd`.
 */
export async function sessionRepoView(
  session: RepoRootSession,
  resolver: WorkspaceResolver | undefined,
  options?: SessionRepoViewOptions,
): Promise<SessionRepoView | undefined> {
  const workspaceId = session.workspaceId;
  if (workspaceId !== undefined) {
    if (resolver === undefined) return undefined;
    try {
      const view = await resolver.get(workspaceId);
      if (view === undefined) return undefined;
      return {
        source: "workspace",
        repos: view.repos,
        truncated: false,
        filtered: false,
        shown: new Set(view.repos.map((repo) => repo.name)),
        newNames: new Set(),
      };
    } catch {
      return undefined;
    }
  }

  const scan = await detectNestedRepos(session.cwd);
  if (scan.repos.length === 0) return undefined;

  let cwdReal: string;
  try {
    cwdReal = await realpath(session.cwd);
  } catch {
    return undefined;
  }

  const repos: WorkspaceResolverRepo[] = [];
  if (scan.cwdIsRepo) {
    const base = basename(cwdReal);
    const collision = base === "" || scan.repos.some((repo) => repo.name === base);
    repos.push({
      name: collision ? FALLBACK_CWD_REPO_NAME : base,
      path: cwdReal,
      kind: "git",
      missing: false,
    });
  }
  for (const repo of scan.repos) {
    repos.push({
      name: repo.name,
      path: repo.path,
      kind: "git",
      missing: false,
    });
  }

  const stored =
    options?.selection === undefined ? undefined : await options.selection.get(cwdReal);
  const applied = applyRepoSelection(
    repos.map((repo) => repo.name),
    stored,
  );

  return {
    source: "otomatis",
    repos,
    truncated: scan.truncated,
    filtered: applied.filtered,
    shown: applied.shown,
    newNames: applied.newNames,
  };
}

/**
 * Akar folder untuk panel berkas/perubahan.
 * Tanpa `repo` perilaku lama dipertahankan: cwd sesi apa adanya. Dengan `repo`,
 * nama dicari di daftar repo sesi (workspace atau deteksi otomatis) dan yang
 * dipakai selalu path dari daftar (hasil realpath), tidak pernah nilai `repo`
 * itu sendiri.
 */
export async function resolveRepoRoot(
  session: RepoRootSession,
  repoParam: unknown,
  resolver: WorkspaceResolver | undefined,
): Promise<string> {
  if (repoParam === undefined) {
    return session.cwd;
  }
  if (typeof repoParam !== "string" || repoParam === "") {
    throw invalid(INVALID_REPO);
  }

  const view = await sessionRepoView(session, resolver);
  if (view === undefined) {
    throw invalid(NO_WORKSPACE);
  }

  const repo = view.repos.find((item) => item.name === repoParam);
  if (repo === undefined) {
    throw invalid(UNKNOWN_REPO);
  }
  if (repo.missing) {
    throw invalid(MISSING_REPO);
  }

  try {
    return await realpath(repo.path);
  } catch {
    throw invalid(MISSING_REPO);
  }
}

/**
 * Kunci snapshot undo untuk repo terpilih. Repo yang realpath-nya sama dengan
 * cwd dihitung sebagai cwd sehingga snapshot lama tetap satu jalur.
 */
export async function repoSnapshotName(
  session: RepoRootSession,
  repoParam: unknown,
  root: string,
): Promise<string | undefined> {
  if (typeof repoParam !== "string") return undefined;
  try {
    if ((await realpath(session.cwd)) === root) return undefined;
  } catch {
    // cwd tidak terbaca: perlakukan sebagai repo lain.
  }
  return repoParam;
}

/** Membaca field `repo` dari body yang belum/telah di-parse, tanpa melempar galat. */
export function repoFieldFromBody(body: unknown): unknown {
  let parsed: unknown = body;
  if (typeof body === "string") {
    if (body.trim() === "") return undefined;
    try {
      parsed = JSON.parse(body);
    } catch {
      return undefined;
    }
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return undefined;
  }
  return (parsed as Record<string, unknown>).repo;
}
