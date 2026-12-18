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

/** Pengaturan model narator; kosong berarti memakai profil/model bawaan sesi baru. */
export interface NaratorSettings {
  profileId?: string;
  model?: string;
}

const MAX_PROFILE_ID_CHARS = 64;
const MAX_MODEL_CHARS = 120;
const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f-\u009f]/;

/** Galat validasi pengaturan narator. */
export class NaratorSettingsError extends Error {
  readonly code = "tidak-valid" as const;

  constructor(message: string) {
    super(message);
    this.name = "NaratorSettingsError";
  }
}

export function defaultNaratorSettings(): NaratorSettings {
  return {};
}

export function naratorSettingsPath(
  env: Record<string, string | undefined> = process.env,
): string {
  return join(jejakHome(env), "narator.json");
}

function readOptionalField(
  record: Record<string, unknown>,
  key: "profileId" | "model",
  maxChars: number,
): string | undefined {
  const raw = record[key];
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== "string") {
    throw new NaratorSettingsError(`Field "${key}" harus berupa string atau kosong.`);
  }
  const trimmed = raw.trim();
  if (trimmed === "") return undefined;
  if (trimmed.length > maxChars) {
    throw new NaratorSettingsError(`Field "${key}" maksimal ${maxChars} karakter.`);
  }
  if (CONTROL_CHAR_RE.test(trimmed)) {
    throw new NaratorSettingsError(`Field "${key}" memuat karakter kontrol yang tidak valid.`);
  }
  return trimmed;
}

/** Validasi ketat isi pengaturan narator: hanya kunci `profileId` dan `model`. */
export function parseNaratorSettings(raw: unknown): NaratorSettings {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    throw new NaratorSettingsError("Pengaturan narator harus berupa objek JSON.");
  }
  const record = raw as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (key !== "profileId" && key !== "model") {
      throw new NaratorSettingsError(`Field "${key}" tidak dikenal.`);
    }
  }
  const next: NaratorSettings = {};
  const profileId = readOptionalField(record, "profileId", MAX_PROFILE_ID_CHARS);
  const model = readOptionalField(record, "model", MAX_MODEL_CHARS);
  if (profileId !== undefined) next.profileId = profileId;
  if (model !== undefined) next.model = model;
  return next;
}

/** Penyimpanan pengaturan narator; berkas JSON atomik di JEJAK_HOME. */
export interface NaratorSettingsStore {
  get(): NaratorSettings;
  set(next: NaratorSettings): NaratorSettings;
}

/** Penyimpanan berkas JSON atomik; `:memory:` untuk tes tanpa berkas. */
export class FileNaratorSettingsStore implements NaratorSettingsStore {
  private readonly path: string;
  private readonly inMemory: boolean;
  private settings: NaratorSettings | undefined;
  private loaded = false;

  constructor(path: string) {
    this.path = path;
    this.inMemory = path === ":memory:" || path === "";
  }

  /** Baca toleran: berkas tak ada, tak terbaca, atau rusak berarti bawaan kosong. */
  private load(): void {
    if (this.loaded) return;
    this.loaded = true;
    this.settings = defaultNaratorSettings();
    if (this.inMemory) return;

    let raw: string;
    try {
      raw = readFileSync(this.path, "utf8");
    } catch {
      return;
    }

    try {
      this.settings = parseNaratorSettings(JSON.parse(raw));
    } catch {
      this.settings = defaultNaratorSettings();
    }
  }

  private persist(settings: NaratorSettings): void {
    if (this.inMemory) return;
    const directory = dirname(this.path);
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    try {
      chmodSync(directory, 0o700);
    } catch {
      // Direktori induk bisa milik sistem; berkas tetap 0600 di bawah.
    }

    const payload: Record<string, string> = {};
    if (settings.profileId !== undefined) payload.profileId = settings.profileId;
    if (settings.model !== undefined) payload.model = settings.model;

    const body = `${JSON.stringify(payload, null, 2)}\n`;
    const tempPath = `${this.path}.${process.pid}-${crypto.randomUUID()}.tmp`;

    try {
      writeFileSync(tempPath, body, { mode: 0o600 });
      chmodSync(tempPath, 0o600);
      renameSync(tempPath, this.path);
      chmodSync(this.path, 0o600);
    } catch (error) {
      try {
        unlinkSync(tempPath);
      } catch {
        // Berkas sementara mungkin sudah hilang; galat asli yang dilempar.
      }
      throw error;
    }
  }

  get(): NaratorSettings {
    this.load();
    return { ...(this.settings ?? defaultNaratorSettings()) };
  }

  set(raw: NaratorSettings): NaratorSettings {
    this.load();
    const next = parseNaratorSettings(raw);
    this.settings = next;
    this.persist(next);
    return { ...next };
  }
}

/** Penyimpanan bawaan: berkas `narator.json` di JEJAK_HOME. */
export function defaultNaratorSettingsStore(
  env: Record<string, string | undefined> = process.env,
): NaratorSettingsStore {
  return new FileNaratorSettingsStore(naratorSettingsPath(env));
}
