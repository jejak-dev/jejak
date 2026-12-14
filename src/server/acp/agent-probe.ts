/**
 * Probe agent ACP: "terpasang? sudah login? siap dipakai?" tanpa mengirim
 * prompt. Jejak tidak menyimpan kredensial; probe hanya membaca status dari
 * agent, lalu menutup prosesnya lewat `client.close()`.
 */
import { AcpClient, AcpError, spawnTransport, type AcpTransport } from "./acp-client";
import { getAcpAgent, type AcpAgentDef } from "./agent-defs";
import { findCommand, resolveCommand } from "./command-path";

export type AcpAgentState = "tidak-terpasang" | "belum-login" | "siap" | "galat";

export interface AcpModelOption {
  value: string;
  name: string;
}

export interface AcpAgentStatus {
  id: string;
  label: string;
  state: AcpAgentState;
  hint?: string;
  authMethods?: { id: string; name: string }[];
  models?: number;
  modelOptions?: AcpModelOption[];
  thoughtLevels?: string[];
  detail?: string;
}

export interface ProbeDeps {
  which?: (cmd: string) => string | null;
  spawnTransport?: typeof spawnTransport;
  timeoutMs?: number;
  env?: Record<string, string>;
}

const TIMEOUT_BAWAAN_MS = 10_000;
const BATAS_DETAIL = 300;
const POLA_RAHASIA = /(key|token|secret|password)\s*[=:]\s*\S+/gi;

/** Buang string mirip rahasia lalu potong panjangnya. */
function samarkan(teks: string): string {
  return teks.replace(POLA_RAHASIA, "$1=[disamarkan]").slice(0, BATAS_DETAIL);
}

function pesanGalat(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function nilaiOpsi(opt: Record<string, unknown>): string | undefined {
  if (typeof opt.value === "string" && opt.value !== "") return opt.value;
  if (typeof opt.optionId === "string" && opt.optionId !== "") return opt.optionId;
  return undefined;
}

/** Opsi dan jumlah model pada config option berkategori/id `model`; undefined bila tak ada. */
function ekstrakModel(
  configOptions: unknown[],
): { count: number; options: AcpModelOption[] } | undefined {
  for (const item of configOptions) {
    if (!isRecord(item)) continue;
    if (item.category !== "model" && item.id !== "model") continue;
    if (!Array.isArray(item.options)) return undefined;
    const options: AcpModelOption[] = [];
    for (const raw of item.options) {
      if (!isRecord(raw)) continue;
      const value = nilaiOpsi(raw);
      if (value === undefined) continue;
      const name = typeof raw.name === "string" && raw.name !== "" ? raw.name : value;
      options.push({ value, name });
    }
    return { count: item.options.length, options };
  }
  return undefined;
}

/** Daftar tingkat upaya (`thought_level`) dari configOptions; undefined bila tak ada. */
function ekstrakThoughtLevels(configOptions: unknown[]): string[] | undefined {
  for (const item of configOptions) {
    if (!isRecord(item)) continue;
    if (item.id !== "thought_level" && item.category !== "thought_level") continue;
    if (!Array.isArray(item.options)) return undefined;
    const levels: string[] = [];
    for (const raw of item.options) {
      if (!isRecord(raw)) continue;
      const value = nilaiOpsi(raw);
      if (value !== undefined) levels.push(value);
    }
    return levels;
  }
  return undefined;
}

export async function probeAgent(
  def: AcpAgentDef,
  cwd: string,
  deps?: ProbeDeps,
): Promise<AcpAgentStatus> {
  const which = deps?.which ?? ((cmd: string) => findCommand(cmd));
  const spawn = deps?.spawnTransport ?? spawnTransport;
  const timeoutMs = deps?.timeoutMs ?? TIMEOUT_BAWAAN_MS;
  const dasar = { id: def.id, label: def.label };

  const perintah = def.command[0];
  if (perintah === undefined || which(perintah) === null) {
    return { ...dasar, state: "tidak-terpasang", hint: def.installHint };
  }

  let transport: AcpTransport;
  try {
    transport = spawn(deps?.which ? def.command : resolveCommand(def.command), cwd, deps?.env);
  } catch {
    // Perintah tak bisa dijalankan sama sekali.
    return { ...dasar, state: "tidak-terpasang", hint: def.installHint };
  }

  let exitCode: number | null | undefined;
  const client = new AcpClient(transport, {
    requestTimeoutMs: timeoutMs,
    onExit: (code) => {
      exitCode = code;
    },
  });

  let authMethods: { id: string; name: string }[] | undefined;
  try {
    const init = await client.initialize();
    authMethods = init.authMethods;
    const sesi = await client.newSession(cwd);
    const hasil: AcpAgentStatus = { ...dasar, state: "siap" };
    const modelConfig = ekstrakModel(sesi.configOptions);
    if (modelConfig !== undefined) {
      hasil.models = modelConfig.count;
      if (modelConfig.options.length > 0) {
        hasil.modelOptions = modelConfig.options;
      }
    }
    const thoughtLevels = ekstrakThoughtLevels(sesi.configOptions);
    if (thoughtLevels !== undefined && thoughtLevels.length > 0) {
      hasil.thoughtLevels = thoughtLevels;
    }
    return hasil;
  } catch (error) {
    if (error instanceof AcpError && error.needsAuth) {
      return authMethods === undefined
        ? { ...dasar, state: "belum-login", hint: def.loginHint }
        : { ...dasar, state: "belum-login", hint: def.loginHint, authMethods };
    }
    if (exitCode === 127) {
      // Executable tak bisa dijalankan (keluar ala shell) sebelum membalas.
      return { ...dasar, state: "tidak-terpasang", hint: def.installHint };
    }
    return { ...dasar, state: "galat", detail: samarkan(pesanGalat(error)) };
  } finally {
    client.close();
  }
}

export async function probeAgentById(
  id: string,
  cwd: string,
  deps?: ProbeDeps,
): Promise<AcpAgentStatus | undefined> {
  const def = getAcpAgent(id);
  if (!def) return undefined;
  return probeAgent(def, cwd, deps);
}
