import { mkdirSync } from "node:fs";
import type { AgentRunner } from "../agent";
import type { ProviderSelection, ResolvedProvider } from "../provider";
import type { QuestionService } from "../questions/question-service";
import type { HeldPromptService } from "../sessions/held-prompts";
import type { SessionManager } from "../sessions/session-manager";
import { buildNaratorContext, type NaratorSessionInput } from "./context";
import { NARATOR_SYSTEM_PROMPT, buildNaratorPrompt, type NaratorTurn } from "./prompt";
import { tcpProbe, unreachableEndpoint, type TcpProbe } from "./reachability";

/** Batas waktu panggilan model narator (60 detik). */
export const NARATOR_TIMEOUT_MS = 60_000;

/** Panjang maksimum pertanyaan pengguna (karakter). */
export const NARATOR_MAX_QUESTION_CHARS = 2_000;

/** Maksimum giliran riwayat percakapan yang dipertahankan. */
export const NARATOR_MAX_HISTORY_TURNS = 10;

/** Batas atas jumlah entri riwayat mentah yang diterima dari klien. */
export const NARATOR_MAX_HISTORY_INPUT = 100;

/** Panjang maksimum teks per giliran riwayat (karakter). */
export const NARATOR_MAX_TURN_CHARS = 2_000;

export type NaratorErrorCode = "tidak-valid" | "gagal";

export class NaratorError extends Error {
  constructor(
    message: string,
    public readonly code: NaratorErrorCode,
  ) {
    super(message);
    this.name = "NaratorError";
  }
}

export interface NaratorRequest {
  pertanyaan: string;
  riwayat: NaratorTurn[];
  /** Sesi yang sedang dibuka pengguna; modelnya dipakai bila model narator kosong. */
  sesiId?: string;
}

/** Pola id sesi yang diterima dari klien. */
const SESSION_ID_PATTERN = /^[A-Za-z0-9_-]{1,100}$/;

export interface AskNaratorOptions {
  signal?: AbortSignal;
  onDelta?: (text: string) => void;
}

export interface NaratorServiceOptions {
  runner: AgentRunner;
  manager: Pick<SessionManager, "list" | "reportSource" | "reportDone" | "get">;
  resolveProvider: (selection?: ProviderSelection) => Promise<ResolvedProvider>;
  /** Pilihan profil/model narator dari Pengaturan; kosong berarti bawaan sesi baru. */
  selection?: () => ProviderSelection | Promise<ProviderSelection>;
  /** Direktori kerja narator (jejakHome). */
  cwd: string;
  heldPrompts?: Pick<HeldPromptService, "list">;
  questions?: Pick<QuestionService, "openCount">;
  /** Jam acuan (ms epoch) untuk waktu relatif konteks. */
  now?: () => number;
  /** Batas waktu panggilan model (ms); default 60.000. */
  timeoutMs?: number;
  /** Cek sambungan TCP ke server model sebelum dipanggil; bawaan sambungan sungguhan. */
  probe?: TcpProbe;
}

function invalid(message: string): NaratorError {
  return new NaratorError(message, "tidak-valid");
}

function errorMessage(error: unknown): string {
  return error instanceof Error && error.message !== "" ? error.message : "gagal menjawab pertanyaan";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Validasi body permintaan `POST /api/narator/stream`. */
export function parseNaratorRequest(raw: unknown): NaratorRequest {
  if (!isRecord(raw)) {
    throw invalid("Body permintaan harus berupa objek.");
  }

  for (const key of Object.keys(raw)) {
    if (key !== "pertanyaan" && key !== "riwayat" && key !== "sesiId") {
      throw invalid(`Field "${key}" tidak dikenal.`);
    }
  }

  const rawQuestion = raw.pertanyaan;
  if (typeof rawQuestion !== "string") {
    throw invalid("Field pertanyaan wajib berupa string.");
  }
  const pertanyaan = rawQuestion.trim();
  if (pertanyaan === "") {
    throw invalid("Field pertanyaan tidak boleh kosong.");
  }
  if (pertanyaan.length > NARATOR_MAX_QUESTION_CHARS) {
    throw invalid(`Field pertanyaan maksimal ${NARATOR_MAX_QUESTION_CHARS} karakter.`);
  }

  const riwayat: NaratorTurn[] = [];
  if (raw.riwayat !== undefined) {
    if (!Array.isArray(raw.riwayat)) {
      throw invalid("Field riwayat harus berupa array.");
    }
    if (raw.riwayat.length > NARATOR_MAX_HISTORY_INPUT) {
      throw invalid(`Field riwayat maksimal ${NARATOR_MAX_HISTORY_INPUT} giliran.`);
    }
    for (let i = 0; i < raw.riwayat.length; i += 1) {
      const item = raw.riwayat[i];
      if (!isRecord(item)) {
        throw invalid(`riwayat[${i}] harus berupa objek.`);
      }
      for (const key of Object.keys(item)) {
        if (key !== "peran" && key !== "teks") {
          throw invalid(`Field riwayat[${i}].${key} tidak dikenal.`);
        }
      }
      const peran = item.peran;
      if (peran !== "pengguna" && peran !== "narator") {
        throw invalid(`riwayat[${i}].peran harus "pengguna" atau "narator".`);
      }
      const rawText = item.teks;
      if (typeof rawText !== "string") {
        throw invalid(`riwayat[${i}].teks wajib berupa string.`);
      }
      const teks = rawText.trim();
      if (teks === "") {
        throw invalid(`riwayat[${i}].teks tidak boleh kosong.`);
      }
      if (teks.length > NARATOR_MAX_TURN_CHARS) {
        throw invalid(`riwayat[${i}].teks maksimal ${NARATOR_MAX_TURN_CHARS} karakter.`);
      }
      riwayat.push({ peran, teks });
    }
  }

  let sesiId: string | undefined;
  if (raw.sesiId !== undefined && raw.sesiId !== null) {
    if (typeof raw.sesiId !== "string" || !SESSION_ID_PATTERN.test(raw.sesiId)) {
      throw invalid("Field sesiId tidak valid.");
    }
    sesiId = raw.sesiId;
  }

  return {
    pertanyaan,
    riwayat: riwayat.slice(-NARATOR_MAX_HISTORY_TURNS),
    ...(sesiId === undefined ? {} : { sesiId }),
  };
}

/**
 * Layanan narator: mengumpulkan ringkasan sesi dari data server yang ada
 * lalu memanggil runner tanpa tool (`noTools: true`, `permissionMode: "plan"`).
 */
export class NaratorService {
  private readonly runner: AgentRunner;
  private readonly manager: NaratorServiceOptions["manager"];
  private readonly resolveProvider: NaratorServiceOptions["resolveProvider"];
  private readonly selection: NaratorServiceOptions["selection"];
  private readonly cwd: string;
  private readonly heldPrompts: NaratorServiceOptions["heldPrompts"];
  private readonly questions: NaratorServiceOptions["questions"];
  private readonly now: () => number;
  private readonly timeoutMs: number;
  private readonly probe: TcpProbe;

  constructor(options: NaratorServiceOptions) {
    this.runner = options.runner;
    this.manager = options.manager;
    this.resolveProvider = options.resolveProvider;
    this.selection = options.selection;
    this.cwd = options.cwd;
    this.heldPrompts = options.heldPrompts;
    this.questions = options.questions;
    this.now = options.now ?? (() => Date.now());
    this.timeoutMs = options.timeoutMs ?? NARATOR_TIMEOUT_MS;
    this.probe = options.probe ?? tcpProbe;
  }

  /** Susun ringkasan konteks seluruh sesi; sesi yang sedang dibuka (bila ada) ditaruh paling atas. */
  buildContext(focusSessionId?: string): string {
    const sessions: NaratorSessionInput[] = [];
    for (const info of this.manager.list()) {
      if (info.archivedAt !== undefined) continue;
      try {
        const source = this.manager.reportSource(info.id);
        const doneIds = this.manager.reportDone(info.id);
        sessions.push({
          info: source.info,
          events: source.events.map((item) => ({ seq: item.seq, event: item.event })),
          agentNotes: source.notes,
          doneIds,
        });
      } catch {
        // Sesi mungkin baru saja dihapus bersamaan; tetap pakai info bila tersedia.
        sessions.push({ info });
      }
    }

    const heldPrompts = (this.heldPrompts?.list() ?? []).map((item) => ({
      id: item.id,
      waitForSessionId: item.waitForSessionId,
      status: item.status,
    }));

    const openQuestions = this.questions?.openCount() ?? 0;

    return buildNaratorContext({
      sessions,
      heldPrompts,
      openQuestions,
      now: this.now(),
      ...(focusSessionId === undefined ? {} : { focusSessionId }),
    });
  }

  /**
   * Urutan pilihan provider: pengaturan Model narator bila diisi, lalu model
   * sesi yang sedang dibuka pengguna, lalu bawaan sesi baru (profil aktif).
   */
  private async pickProvider(sesiId?: string): Promise<ResolvedProvider> {
    const configured = this.selection === undefined ? undefined : await this.selection();
    const hasCustom =
      configured !== undefined &&
      ((configured.profileId !== undefined && configured.profileId !== "") ||
        (configured.model !== undefined && configured.model !== ""));

    if (hasCustom) {
      try {
        return await this.resolveProvider(configured);
      } catch {
        // Profil atau model narator yang dulu tersimpan mungkin sudah dihapus;
        // jatuh kembali ke model sesi atau bawaan sesi baru.
      }
    }
    const session = sesiId === undefined ? undefined : this.manager.get(sesiId);
    if (session !== undefined && session.profileId !== "") {
      try {
        return await this.resolveProvider({
          profileId: session.profileId,
          ...(session.model === undefined ? {} : { model: session.model }),
        });
      } catch {
        // Profil sesi bukan provider biasa (mis. agent eksternal) atau sudah dihapus.
      }
    }
    return this.resolveProvider({});
  }

  async ask(
    request: NaratorRequest,
    options: AskNaratorOptions = {},
  ): Promise<{ answer: string; context: string; profileId: string; model?: string }> {
    let provider: ResolvedProvider;
    try {
      provider = await this.pickProvider(request.sesiId);
    } catch (error) {
      throw new NaratorError(errorMessage(error), "gagal");
    }

    // Server model yang mati membuat CLI mencoba ulang sampai batas waktu habis;
    // cek sambungan dulu supaya pengguna langsung tahu penyebabnya.
    const unreachable = await unreachableEndpoint(provider.baseUrl, this.probe);
    if (unreachable !== undefined) {
      throw new NaratorError(
        `Server model narator (profil ${provider.profileId}, ${unreachable}) tidak bisa dihubungi. ` +
          "Nyalakan servernya, atau pilih model lain di Pengaturan > Fitur > Model narator.",
        "gagal",
      );
    }

    // Pastikan direktori kerja (`jejakHome`) sudah ada agar CLI/SDK tidak gagal ENOENT.
    try {
      mkdirSync(this.cwd, { recursive: true, mode: 0o700 });
    } catch {
      // Abaikan bila direktori sudah ada atau tidak dapat diubah izinnya.
    }

    const context = this.buildContext(request.sesiId);
    const prompt = buildNaratorPrompt({
      pertanyaan: request.pertanyaan,
      konteks: context,
      riwayat: request.riwayat,
    });

    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, this.timeoutMs);

    const external = options.signal;
    const onExternalAbort = (): void => controller.abort();
    if (external?.aborted === true) controller.abort();
    else external?.addEventListener("abort", onExternalAbort, { once: true });

    const parts: string[] = [];
    const deltas: string[] = [];
    let failure: string | undefined;

    try {
      for await (const event of this.runner.run({
        prompt,
        systemPrompt: NARATOR_SYSTEM_PROMPT,
        cwd: this.cwd,
        provider,
        permissionMode: "plan",
        noTools: true,
        signal: controller.signal,
      })) {
        if (event.type === "text") {
          if (event.parentToolUseId === undefined) {
            parts.push(event.text);
          }
        } else if (event.type === "text_delta") {
          if (event.parentToolUseId === undefined && event.text !== "") {
            deltas.push(event.text);
            options.onDelta?.(event.text);
          }
        } else if (event.type === "error") {
          failure = event.message;
        } else if (event.type === "result" && !event.ok) {
          failure = event.error ?? "gagal menjawab pertanyaan";
        }
      }
    } catch (error) {
      throw new NaratorError(errorMessage(error), "gagal");
    } finally {
      clearTimeout(timer);
      external?.removeEventListener("abort", onExternalAbort);
    }

    if (external?.aborted === true && !timedOut) {
      throw new NaratorError("Permintaan narator dibatalkan.", "gagal");
    }
    if (timedOut) {
      throw new NaratorError(
        `Waktu menjawab narator habis (${Math.round(this.timeoutMs / 1000)} detik).`,
        "gagal",
      );
    }
    if (failure !== undefined) {
      throw new NaratorError(failure, "gagal");
    }

    const fromBlocks = parts
      .map((part) => part.trim())
      .filter((part) => part !== "")
      .join("\n\n");
    const answer = fromBlocks !== "" ? fromBlocks : deltas.join("").trim();
    return {
      answer,
      context,
      profileId: provider.profileId,
      ...(provider.model === undefined ? {} : { model: provider.model }),
    };
  }
}
