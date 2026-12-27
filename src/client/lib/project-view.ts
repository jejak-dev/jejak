import type { SessionInfo } from "../../server/sessions/session-manager";
import { canonicalPath, groupSessions } from "./format";

/** Pilihan lipat/sembunyi proyek di sidebar; kunci = `group.cwd`. */
export interface ProjectViewState {
  collapsed: string[];
  hidden: string[];
}

export interface ProjectViewStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

type Listener = (state: ProjectViewState) => void;

export const PROJECT_VIEW_KEY = "jejak.projects";

const listeners = new Set<Listener>();
let memori: ProjectViewState = { collapsed: [], hidden: [] };

function clone(state: ProjectViewState): ProjectViewState {
  return { collapsed: [...state.collapsed], hidden: [...state.hidden] };
}

function defaultStorage(): ProjectViewStorage | undefined {
  try {
    if (typeof window === "undefined") return undefined;
    const storage = (window as unknown as { localStorage?: ProjectViewStorage }).localStorage;
    return storage ?? undefined;
  } catch {
    return undefined;
  }
}

function resolveStorage(
  storage: ProjectViewStorage | null | undefined,
): ProjectViewStorage | undefined {
  if (storage === null) return undefined;
  if (storage !== undefined) return storage;
  return defaultStorage();
}

function uniqStrings(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const item of value) {
    if (typeof item === "string" && item !== "" && !out.includes(item)) out.push(item);
  }
  return out;
}

function normalize(state: ProjectViewState): ProjectViewState {
  return {
    collapsed: uniqStrings(state.collapsed),
    hidden: uniqStrings(state.hidden),
  };
}

/** Uraikan isi localStorage; JSON rusak atau bentuk salah menjadi state kosong. */
export function parseProjectView(raw: string | null | undefined): ProjectViewState {
  if (typeof raw !== "string" || raw.trim() === "") {
    return { collapsed: [], hidden: [] };
  }
  try {
    const data = JSON.parse(raw) as unknown;
    if (typeof data !== "object" || data === null || Array.isArray(data)) {
      return { collapsed: [], hidden: [] };
    }
    const record = data as Record<string, unknown>;
    return {
      collapsed: uniqStrings(record["collapsed"]),
      hidden: uniqStrings(record["hidden"]),
    };
  } catch {
    return { collapsed: [], hidden: [] };
  }
}

/** Baca state dari storage; storage melempar atau tak tersedia memakai memori sesi. */
export function loadProjectView(
  storage?: ProjectViewStorage | null,
): ProjectViewState {
  const target = resolveStorage(storage);
  if (target === undefined) return clone(memori);
  let raw: string | null;
  try {
    raw = target.getItem(PROJECT_VIEW_KEY);
  } catch {
    return clone(memori);
  }
  const parsed = raw === null ? { collapsed: [], hidden: [] } : parseProjectView(raw);
  memori = clone(parsed);
  return clone(parsed);
}

/** Simpan state; kegagalan storage diabaikan agar UI tetap berfungsi. */
export function saveProjectView(
  state: ProjectViewState,
  storage?: ProjectViewStorage | null,
): void {
  const next = normalize(state);
  memori = clone(next);
  const target = resolveStorage(storage);
  if (target === undefined) return;
  try {
    target.setItem(PROJECT_VIEW_KEY, JSON.stringify(next));
  } catch {
    // penyimpanan tidak tersedia atau penuh
  }
}

/** State terkini (storage bila bisa dibaca, selain itu memori sesi). */
export function getProjectView(): ProjectViewState {
  return loadProjectView();
}

function notify(state: ProjectViewState): void {
  const snapshot = clone(state);
  for (const listener of [...listeners]) {
    try {
      listener(snapshot);
    } catch {
      // pendengar gagal tidak boleh menghalangi pendengar lain
    }
  }
}

/** Terapkan state baru, simpan, dan beri tahu sidebar/beranda/pintasan. */
export function setProjectView(
  state: ProjectViewState,
  storage?: ProjectViewStorage | null,
): ProjectViewState {
  const next = normalize(state);
  saveProjectView(next, storage);
  notify(next);
  return clone(next);
}

/** Langganan perubahan state; kembalikan fungsi berhenti berlangganan. */
export function subscribeProjectView(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function update(
  mutate: (current: ProjectViewState) => ProjectViewState,
  storage?: ProjectViewStorage | null,
): ProjectViewState {
  const current = loadProjectView(storage);
  const next = normalize(mutate(current));
  saveProjectView(next, storage);
  notify(next);
  return clone(next);
}

export function isProjectCollapsed(
  state: ProjectViewState,
  cwd: string,
): boolean {
  return state.collapsed.includes(cwd);
}

export function isProjectHidden(state: ProjectViewState, cwd: string): boolean {
  return state.hidden.includes(cwd);
}

export function toggleProjectCollapsed(
  cwd: string,
  storage?: ProjectViewStorage | null,
): ProjectViewState {
  return update((state) => ({
    ...state,
    collapsed: state.collapsed.includes(cwd)
      ? state.collapsed.filter((key) => key !== cwd)
      : [...state.collapsed, cwd],
  }), storage);
}

export function hideProject(
  cwd: string,
  storage?: ProjectViewStorage | null,
): ProjectViewState {
  return update((state) => ({
    ...state,
    hidden: state.hidden.includes(cwd) ? state.hidden : [...state.hidden, cwd],
  }), storage);
}

export function showProject(
  cwd: string,
  storage?: ProjectViewStorage | null,
): ProjectViewState {
  return update((state) => ({
    ...state,
    hidden: state.hidden.filter((key) => key !== cwd),
  }), storage);
}

export function toggleProjectHidden(
  cwd: string,
  storage?: ProjectViewStorage | null,
): ProjectViewState {
  return update((state) => ({
    ...state,
    hidden: state.hidden.includes(cwd)
      ? state.hidden.filter((key) => key !== cwd)
      : [...state.hidden, cwd],
  }), storage);
}

/** Kunci grup proyek sebuah sesi; sama dengan `groupSessions` (induk worktree). */
export function projectKeyForSession(
  session: Pick<SessionInfo, "cwd" | "worktree">,
): string {
  return canonicalPath(session.worktree?.repoRoot ?? session.cwd);
}

function aktifDanPenting(session: SessionInfo, hidden: Set<string>): boolean {
  if (!hidden.has(projectKeyForSession(session))) return true;
  return session.status === "berjalan" || session.pendingPermissions > 0;
}

/** Sesuaikan daftar sesi beranda: lewati proyek tersembunyi kecuali yang penting. */
export function filterHiddenProjectSessions(
  sessions: readonly SessionInfo[],
  state: ProjectViewState = getProjectView(),
): SessionInfo[] {
  const hidden = new Set(state.hidden);
  if (hidden.size === 0) return [...sessions];
  return sessions.filter((session) => aktifDanPenting(session, hidden));
}

/**
 * Urutan id untuk pintasan sesi sebelumnya/berikutnya: per folder, terbaru
 * dulu; proyek tersembunyi dan terlipat dilewati.
 */
export function shortcutSessionIds(
  sessions: readonly SessionInfo[],
  state: ProjectViewState = getProjectView(),
): string[] {
  const hidden = new Set(state.hidden);
  const collapsed = new Set(state.collapsed);
  const active = sessions.filter((session) => session.archivedAt === undefined);
  return groupSessions(active)
    .filter((group) => !hidden.has(group.cwd) && !collapsed.has(group.cwd))
    .flatMap((group) => group.items.map((session) => session.id));
}
