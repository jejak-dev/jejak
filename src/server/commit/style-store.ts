import {
  chmodSync,
  mkdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { jejakHome } from "../provider-store";
import {
  defaultCommitStyle,
  parseCommitStyle,
  type CommitStyleSettings,
} from "../../shared/commit-style";

export interface CommitStyleStore {
  get(): CommitStyleSettings;
  set(next: CommitStyleSettings): CommitStyleSettings;
}

export function commitStylePath(env: Record<string, string | undefined> = process.env): string {
  return join(jejakHome(env), "commit-style.json");
}

/** Berkas JSON atomik; `:memory:` untuk tes tanpa berkas. */
export class FileCommitStyleStore implements CommitStyleStore {
  private readonly inMemory: boolean;
  private settings: CommitStyleSettings | undefined;

  constructor(private readonly path: string) {
    this.inMemory = path === ":memory:" || path === "";
  }

  /** Berkas tak ada, tak terbaca, atau rusak berarti nilai bawaan. */
  private load(): CommitStyleSettings {
    if (this.settings !== undefined) return this.settings;
    let loaded = defaultCommitStyle();
    if (!this.inMemory) {
      try {
        loaded = parseCommitStyle(JSON.parse(readFileSync(this.path, "utf8")));
      } catch {
        loaded = defaultCommitStyle();
      }
    }
    this.settings = loaded;
    return loaded;
  }

  private persist(settings: CommitStyleSettings): void {
    if (this.inMemory) return;
    const directory = dirname(this.path);
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    try {
      chmodSync(directory, 0o700);
    } catch {
      // Direktori induk bisa milik sistem; berkas tetap 0600 di bawah.
    }
    const tempPath = `${this.path}.${process.pid}-${crypto.randomUUID()}.tmp`;
    try {
      writeFileSync(tempPath, `${JSON.stringify(settings, null, 2)}\n`, { mode: 0o600 });
      chmodSync(tempPath, 0o600);
      renameSync(tempPath, this.path);
    } catch (error) {
      try {
        unlinkSync(tempPath);
      } catch {
        // Berkas sementara mungkin sudah hilang; galat asli yang dilempar.
      }
      throw error;
    }
  }

  get(): CommitStyleSettings {
    return { ...this.load() };
  }

  set(raw: CommitStyleSettings): CommitStyleSettings {
    const next = parseCommitStyle(raw);
    this.persist(next);
    this.settings = next;
    return { ...next };
  }
}

export function defaultCommitStyleStore(
  env: Record<string, string | undefined> = process.env,
): CommitStyleStore {
  return new FileCommitStyleStore(commitStylePath(env));
}
