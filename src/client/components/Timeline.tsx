import { Fragment, type ComponentChildren, type VNode } from "preact";
import { ChatColumnResizer } from "./ChatColumnResizer";
import { useEffect, useRef, useState } from "preact/hooks";
import { CANCELLED_MESSAGE, dedupeToolPermission, type TimelineItem } from "../lib/timeline";
import { resumablePermissionIds } from "../lib/plans";
import { isChildReportNotice, isSpawnToolName } from "../lib/team";
import { endedByRestart } from "../lib/sessions";
import { StepsGroup } from "./StepsGroup";
import { foldWork, groupSteps, stepsStatus, summarizeSteps, workTitle, type StepItem, type TextItem } from "../lib/step-groups";
import { clipContent, diffCopyText, toolView, type ToolView } from "../lib/tool-view";
import { formatCost, formatCount } from "../lib/format";
import { formatElapsed } from "../lib/background-tasks";
import { formatSpeed, turnSpeed } from "../lib/usage";
import { attachmentUrl, splitAttachments } from "../lib/attachments";
import { extractMedia, mediaFromToolInput } from "../lib/media";
import { AttachmentImages } from "./AttachmentParts";
import { CopyButton } from "./CopyButton";
import { ConfirmDialog } from "./ConfirmDialog";
import { Icon } from "./Icon";
import { Markdown } from "./Markdown";
import { MediaStrip } from "./MediaStrip";
import { PermissionCard } from "./PermissionCard";
import { ReportCardView } from "./ReportCard";
import { SpeakButton } from "./SpeakButton";
import { TeamItemView } from "./TeamItem";
import { cleanMarkdownForSpeech } from "../lib/speech-out";
import { useSpeechOut } from "../lib/use-speech-out";
import type { ReportCardData } from "../lib/report";
import { findJumpTarget } from "../lib/pending-jump";
import { revealTerms } from "../lib/find-in-element";
import { activeTurn, turnEntries } from "../lib/turn-nav";
import { TurnNav } from "./TurnNav";

export interface TimelineProps {
  items: TimelineItem[];
  connection: string;
  /** Sesi sedang bekerja: tampilkan indikator aktivitas di dasar timeline. */
  running?: boolean;
  /** Bash berjalan dalam sandbox (diizinkan otomatis di dalam batasnya). */
  sandboxed?: boolean;
  cwd: string;
  /** Sesi aktif; tanpa id, media folder kerja tidak dirender. */
  sessionId?: string;
  onDecide: (
    requestId: string,
    decision: "allow" | "deny",
    message?: string,
    answers?: Record<string, string>,
  ) => Promise<void>;
  /** Nomor urut pesan pengguna yang bisa dimundurkan. */
  rewindableSeqs?: number[];
  /** Jalankan mundur percakapan; galat ditampilkan di timeline. */
  onRewind?: (seq: number) => Promise<void>;
  /** Buka tab Rencana pada rencana ini (dokumennya tak tampil di chat). */
  onOpenPlan?: (permissionId: string) => void;
  /** Sesi bisa dilanjutkan (aplikasi berhenti mendadak); tampilkan spanduk. */
  canContinue?: boolean;
  /** Lanjutkan sesi yang terputus. */
  onContinue?: () => Promise<void>;
  /** Pindah ke sesi anak dari kartu tim (team_spawn, laporan anak). */
  onOpenSession?: (id: string) => void;
  /** Ringkasan laporan sesi untuk kartu setelah giliran terakhir. */
  reportCard?: ReportCardData;
  /** Buka tab Laporan di panel. */
  onOpenReport?: () => void;
  /**
   * Permintaan lompat dan sorot item terdekat dengan seq <= target. `terms` ada
   * pada lompatan dari pencarian isi: kata itu dicari dan disorot di pesannya.
   */
  jumpRequest?: { seq: number; nonce: number; terms?: readonly string[] };
  /** Waktu sesi dibuat (ms epoch), untuk pesan pertama di navigasi pesan. */
  startedAt?: number;
}

const MAX_INPUT_CHARS = 2000;
const MAX_OUTPUT_CHARS = 20000;
const PIN_THRESHOLD_PX = 80;
const JUMP_FLASH_MS = 1600;
/** Jarak garis baca dari atas timeline untuk menentukan pesan yang sedang dibaca. */
const TURN_READ_LINE_PX = 120;

function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

function rawInput(input: unknown): string {
  if (input === undefined) return "";
  try {
    const json = JSON.stringify(input, null, 2);
    return json === undefined ? String(input) : json;
  } catch {
    return String(input);
  }
}

function prettyInput(input: unknown): string {
  const text = rawInput(input);
  return text === "" ? "" : clip(text, MAX_INPUT_CHARS);
}

function SectionHead({ label, children }: { label: string; children?: ComponentChildren }) {
  return (
    <div class="jk-step-head">
      <h4 class="jk-step-label">{label}</h4>
      {children}
    </div>
  );
}

function ToolInputView({
  name,
  input,
  view,
}: {
  name: string;
  input: unknown;
  view: ToolView;
}) {
  switch (view.kind) {
    case "command":
      return (
        <section>
          <SectionHead label="Perintah">
            <CopyButton text={view.command} label="Salin perintah" />
          </SectionHead>
          <pre class="jk-pre jk-tool-cmd">{view.command}</pre>
          {view.description !== undefined && <p class="jk-tool-note">{view.description}</p>}
        </section>
      );

    case "diff": {
      const truncated = view.lines.some((line) => line.type === "more");
      const removed = view.lines.filter((line) => line.type === "del").length;
      const added = view.lines.filter((line) => line.type === "add").length;
      return (
        <section>
          <SectionHead label={view.path}>
            {!truncated && (
              <span class="jk-tool-count">
                −{removed} +{added}
              </span>
            )}
            <CopyButton text={() => diffCopyText(name, input)} label="Salin isi baru" />
          </SectionHead>
          <div class="jk-tool-diff" tabIndex={0} role="region" aria-label={`Perubahan ${view.path}`}>
            {view.lines.map((line, index) => {
              if (line.type === "sep") return <div class="jk-tool-dsep" key={index} />;
              if (line.type === "more") {
                return (
                  <div class="jk-tool-dmore" key={index}>
                    … {formatCount(line.count)} baris lagi
                  </div>
                );
              }
              return (
                <div
                  class={`jk-tool-dline ${line.type === "add" ? "jk-perm-add" : "jk-perm-del"}`}
                  key={index}
                >
                  <i>{line.type === "add" ? "+" : "-"}</i>
                  <span>{line.text === "" ? " " : line.text}</span>
                </div>
              );
            })}
          </div>
          {view.note !== undefined && <p class="jk-tool-note">{view.note}</p>}
        </section>
      );
    }

    case "write": {
      const shown = clipContent(view.content);
      return (
        <section>
          <SectionHead label={view.path}>
            <CopyButton text={view.content} label="Salin isi berkas" />
          </SectionHead>
          <pre class="jk-pre jk-pre-output">
            {shown.text}
            {shown.hidden > 0 ? `\n… ${formatCount(shown.hidden)} baris lagi` : ""}
          </pre>
        </section>
      );
    }

    case "generic":
      return null;
  }
}

function depthStyle(depth: number): Record<string, string> | undefined {
  return depth > 0 ? { marginLeft: `${Math.min(depth, 3) * 16}px` } : undefined;
}

function hasDescription(view: ReturnType<typeof toolView>): boolean {
  return view.kind === "command" && view.description !== undefined && view.description !== "";
}

/** Judul blok saat berjalan: deskripsi (atau ringkasan) langkah terbaru. */
function liveLabelOf(step: StepItem | undefined): string {
  if (step === undefined) return "";
  if (step.kind === "thinking") return "Berpikir";
  const view = toolView(step.name, step.input);
  if (hasDescription(view) && view.kind === "command") return view.description ?? "";
  return step.summary !== "" ? `${step.name} ${step.summary}` : step.name;
}

export interface UserItemProps {
  item: Extract<TimelineItem, { kind: "user" }>;
  /** Nomor giliran otomatis (pesan lanjutan mode Goal). */
  turn?: number;
  /** Urutan pesan untuk navigasi (`data-turn`); pesan Goal otomatis tak punya. */
  turnIndex?: number;
  /** Pesan boleh dimundurkan. */
  canRewind: boolean;
  /** Mundur percakapan sedang berjalan. */
  rewinding: boolean;
  onRequestRewind: (seq: number) => void;
}

/**
 * Baris pesan pengguna. Pesan lanjutan otomatis mode Goal (`auto`) tampil
 * sebagai baris kecil "Melanjutkan tujuan", bukan gelembung, dan tak punya
 * tombol mundur. Tombol mundur tetap terpasang saat konfirmasi terbuka
 * supaya fokus bisa kembali ke sana.
 */
export function UserItem({
  item,
  turn,
  turnIndex,
  canRewind,
  rewinding,
  onRequestRewind,
}: UserItemProps) {
  if (item.auto === "goal") {
    return (
      <div
        class="jk-goal-auto"
        title="Pesan lanjutan otomatis mode Goal"
        {...(item.seq === undefined ? {} : { "data-seq": item.seq })}
      >
        <Icon name="target" />
        <span>
          Melanjutkan tujuan
          {turn !== undefined ? ` (giliran ke-${turn})` : ""}
        </span>
      </div>
    );
  }

  const parsed = splitAttachments(item.text);
  const seq = item.seq;
  return (
    <div
      class="jk-user"
      {...(seq === undefined ? {} : { "data-seq": seq })}
      {...(turnIndex === undefined ? {} : { "data-turn": turnIndex })}
    >
      {parsed.body}
      {parsed.files.length > 0 && (
        <div class="jk-user-atts">
          <AttachmentImages files={parsed.files} />
          {parsed.files
            .filter((file) => !file.image)
            .map((file) => (
              <a
                key={file.path}
                class="jk-user-att-file"
                href={attachmentUrl(file)}
                target="_blank"
                rel="noreferrer"
              >
                <Icon name="file" />
                {file.name}
              </a>
            ))}
        </div>
      )}
      {canRewind && seq !== undefined && (
        <button
          type="button"
          class="jk-rewind-btn"
          disabled={rewinding}
          onClick={() => onRequestRewind(seq)}
        >
          Mundur ke sini
        </button>
      )}
    </div>
  );
}

/**
 * Spanduk lanjutkan sesi di dasar timeline.
 *
 * Tampilan murni tanpa hook supaya bisa diuji tanpa DOM.
 */
export function ResumeBannerView(props: {
  visible: boolean;
  busy: boolean;
  error?: string;
  onContinue: () => void;
}) {
  if (!props.visible) return null;
  return (
    <>
      <div class="jk-resume-banner" role="status">
        <span>Sesi terputus karena aplikasi berhenti.</span>
        <button
          type="button"
          class="jk-button jk-button-primary"
          disabled={props.busy}
          onClick={props.onContinue}
        >
          {props.busy ? "Melanjutkan…" : "Lanjutkan sesi"}
        </button>
      </div>
      {props.error !== undefined && (
        <p class="jk-error-line jk-resume-error" role="alert">
          {props.error}
        </p>
      )}
    </>
  );
}

export function Timeline({
  items: rawItems,
  connection,
  running,
  sandboxed,
  cwd,
  sessionId,
  onDecide,
  rewindableSeqs,
  onRewind,
  onOpenPlan,
  canContinue,
  onContinue,
  onOpenSession,
  reportCard,
  onOpenReport,
  jumpRequest,
  startedAt,
}: TimelineProps) {
  // Sesi sudah berhenti (gagal, selesai, server restart): izin yang masih "menunggu"
  // tidak bisa diputuskan lagi, jadi tampilkan sebagai dihentikan.
  const items =
    running === false
      ? rawItems.map((item) =>
          item.kind === "permission" && item.status === "menunggu"
            ? { ...item, status: "dihentikan" as const }
            : item,
        )
      : rawItems;
  const visibleItems = dedupeToolPermission(items);
  // Izin terputus yang masih bisa diputuskan (rencana atau pertanyaan agent).
  const resumableIds = resumablePermissionIds(items);
  // Nomor giliran otomatis yang terlihat (pesan lanjutan mode Goal).
  const autoTurns = new Map<number, number>();
  let autoTotal = 0;
  visibleItems.forEach((entry, position) => {
    if (entry.kind === "user" && entry.auto === "goal") {
      autoTotal += 1;
      autoTurns.set(position, autoTotal);
    }
  });
  // Urutan pesan pengguna untuk rel navigasi (pesan Goal otomatis tak dihitung).
  const turnOf = new Map<TimelineItem, number>();
  for (const entry of visibleItems) {
    if (entry.kind === "user" && entry.auto !== "goal") turnOf.set(entry, turnOf.size);
  }
  const turns = turnEntries(visibleItems, startedAt);
  // Setelah baris hasil, giliran sudah selesai walau status sesi belum diperbarui.
  const finished = items[items.length - 1]?.kind === "result";
  // Total durasi sesi hanya ditampilkan pada baris hasil paling akhir.
  const lastResult = visibleItems.findLast((entry) => entry.kind === "result");
  const lastItem = items[items.length - 1];
  const streamingNow = lastItem?.kind === "text" && lastItem.streaming === true;
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [pinned, setPinned] = useState(true);
  // Dibaca efek "tempel ke bawah": lompatan di render yang sama belum terlihat lewat `pinned`.
  const pinnedRef = useRef(true);
  const stick = (value: boolean): void => {
    pinnedRef.current = value;
    setPinned(value);
  };
  const clearTermsRef = useRef<(() => void) | undefined>(undefined);
  const jumpFlashRef = useRef<{ el: HTMLElement; timer: ReturnType<typeof setTimeout> } | undefined>(
    undefined,
  );

  const clearJumpFlash = (): void => {
    clearTermsRef.current?.();
    clearTermsRef.current = undefined;
    const active = jumpFlashRef.current;
    if (active === undefined) return;
    clearTimeout(active.timer);
    active.el.classList.remove("jk-jump-flash");
    jumpFlashRef.current = undefined;
  };

  useEffect(() => clearJumpFlash, []);

  // Lompat ke item terdekat dengan seq <= target; buka leluhur <details> agar terlihat.
  useEffect(() => {
    if (jumpRequest === undefined) return;
    const root = scrollRef.current;
    if (root === null) return;
    const terms = jumpRequest.terms;
    const target = findJumpTarget(root, jumpRequest.seq, terms !== undefined);
    if (target === undefined) return;

    let parent: HTMLElement | null = target.parentElement;
    while (parent !== null && parent !== root) {
      if (parent instanceof HTMLDetailsElement) parent.open = true;
      parent = parent.parentElement;
    }

    stick(false);
    clearJumpFlash();
    if (terms === undefined) target.scrollIntoView({ block: "center" });
    else clearTermsRef.current = revealTerms(root, target, terms);

    void target.offsetWidth;
    target.classList.add("jk-jump-flash");
    const timer = setTimeout(() => {
      target.classList.remove("jk-jump-flash");
      if (jumpFlashRef.current?.el === target) {
        jumpFlashRef.current = undefined;
      }
    }, JUMP_FLASH_MS);
    jumpFlashRef.current = { el: target, timer };
    // Efek sengaja hanya bergantung pada nonce permintaan lompat.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jumpRequest?.nonce]);

  // Bacakan jawaban agent (native di cangkang macOS, cadangan speechSynthesis).
  const speech = useSpeechOut();
  const textCache = useRef(new Map<number, { signature: unknown[]; vnode: VNode }>());

  // Mundur percakapan: tombol kecil di pesan pengguna, konfirmasi dua langkah.
  const [confirmSeq, setConfirmSeq] = useState<number | undefined>(undefined);
  const [rewinding, setRewinding] = useState(false);
  const [rewindError, setRewindError] = useState<string | undefined>(undefined);

  // Sesi terputus karena aplikasi berhenti: tombol lanjutkan di dasar timeline.
  const [continuing, setContinuing] = useState(false);
  const [continueError, setContinueError] = useState<string | undefined>(undefined);
  const restartVisible =
    canContinue === true && running !== true && endedByRestart(items);

  const runContinue = async (): Promise<void> => {
    if (onContinue === undefined || continuing) return;
    setContinuing(true);
    setContinueError(undefined);
    try {
      await onContinue();
    } catch (error) {
      setContinueError(
        error instanceof Error && error.message !== ""
          ? error.message
          : "gagal melanjutkan sesi",
      );
    } finally {
      setContinuing(false);
    }
  };

  const runRewind = async (seq: number): Promise<void> => {
    if (onRewind === undefined || rewinding) return;
    setRewinding(true);
    setRewindError(undefined);
    try {
      await onRewind(seq);
      setConfirmSeq(undefined);
    } catch (error) {
      setRewindError(error instanceof Error ? error.message : "gagal mundur percakapan");
    } finally {
      setRewinding(false);
    }
  };

  useEffect(() => {
    const element = scrollRef.current;
    if (element === null || !pinned || !pinnedRef.current) return;
    element.scrollTop = element.scrollHeight;
  }, [items, pinned]);

  const [currentTurn, setCurrentTurn] = useState(0);
  const turnFrameRef = useRef<number | undefined>(undefined);
  const measureCurrentTurn = (): void => {
    const root = scrollRef.current;
    if (root === null) return;
    const nodes = Array.from(root.querySelectorAll<HTMLElement>("[data-turn]"));
    const atBottom = root.scrollHeight - root.scrollTop - root.clientHeight <= PIN_THRESHOLD_PX;
    if (atBottom && nodes.length > 0) {
      setCurrentTurn(nodes.length - 1);
      return;
    }
    const tops = nodes.map((node) => node.getBoundingClientRect().top);
    setCurrentTurn(activeTurn(tops, root.getBoundingClientRect().top + TURN_READ_LINE_PX));
  };
  // Diukur sekali per bingkai saat menggulir. Tanpa requestAnimationFrame
  // (lingkungan tes yang sudah dibongkar) pengukuran dilewati.
  const updateCurrentTurn = (): void => {
    if (turnFrameRef.current !== undefined) return;
    if (typeof requestAnimationFrame !== "function") return;
    turnFrameRef.current = requestAnimationFrame(() => {
      turnFrameRef.current = undefined;
      measureCurrentTurn();
    });
  };
  useEffect(() => {
    updateCurrentTurn();
  }, [turns.length]);
  useEffect(
    () => () => {
      if (turnFrameRef.current !== undefined && typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(turnFrameRef.current);
      }
    },
    [],
  );

  const jumpToTurn = (turn: number): void => {
    const root = scrollRef.current;
    const target = root?.querySelector<HTMLElement>(`[data-turn="${turn}"]`);
    if (target === null || target === undefined) return;
    stick(false);
    target.scrollIntoView({ block: "start" });
    setCurrentTurn(turn);
  };

  const onScroll = (): void => {
    const element = scrollRef.current;
    if (element === null) return;
    const distance = element.scrollHeight - element.scrollTop - element.clientHeight;
    stick(distance <= PIN_THRESHOLD_PX);
    updateCurrentTurn();
  };

  const pending = items.filter(
    (item): item is Extract<TimelineItem, { kind: "permission" }> =>
      item.kind === "permission" && item.status === "menunggu",
  );
  const firstPendingId = pending[0]?.id;
  const [pendingHidden, setPendingHidden] = useState(false);

  // Kartu izin pertama yang menunggu di luar layar: tampilkan pil penunjuk.
  useEffect(() => {
    const root = scrollRef.current;
    if (root === null || firstPendingId === undefined) {
      setPendingHidden(false);
      return;
    }
    const node = Array.from(root.querySelectorAll<HTMLElement>("[data-permission-id]")).find(
      (element) => element.dataset.permissionId === firstPendingId,
    );
    if (node === undefined) return;
    const observer = new IntersectionObserver(
      ([entry]) => setPendingHidden(entry !== undefined && !entry.isIntersecting),
      { root, threshold: 0.1 },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [firstPendingId, items.length]);

  const jumpToPending = (): void => {
    const root = scrollRef.current;
    if (root === null || firstPendingId === undefined) return;
    const node = Array.from(root.querySelectorAll<HTMLElement>("[data-permission-id]")).find(
      (element) => element.dataset.permissionId === firstPendingId,
    );
    node?.scrollIntoView({ block: "center" });
    node?.focus({ preventScroll: true });
  };

  const scrollToBottom = (): void => {
    const element = scrollRef.current;
    if (element === null) return;
    element.scrollTop = element.scrollHeight;
    stick(true);
  };

  const renderStep = (item: StepItem, index: number) => {
    if (item.kind === "thinking") {
                return (
                  <details class="jk-step jk-step-think" key={index} style={depthStyle(item.depth)}>
                    <summary>
                      <span class="jk-chev">
                        <Icon name="chevron" />
                      </span>
                      Berpikir
                    </summary>
                    <div class="jk-step-body jk-pre-wrap">{item.text}</div>
                  </details>
                );
    }
              // Pertanyaan agent ditampilkan oleh kartu izin; baris tool-nya dobel.
              if (item.name === "AskUserQuestion" || item.name === "ExitPlanMode") return null;
              // Pembuatan anak tim memakai kartu ringkas bergaya kartu rencana.
              if (isSpawnToolName(item.name)) {
                return (
                  <div
                    key={index}
                    style={depthStyle(item.depth)}
                    {...(item.seq === undefined ? {} : { "data-seq": item.seq })}
                  >
                    <TeamItemView item={item} onOpenSession={onOpenSession} />
                  </div>
                );
              }
              const view = toolView(item.name, item.input);
              const input = prettyInput(item.input);
              const media =
                sessionId === undefined ? undefined : mediaFromToolInput(cwd, item.name, item.input);
              return (
                <details
                  class={`jk-step${hasDescription(view) ? " jk-step-has-desc" : ""}`}
                  key={index}
                  style={depthStyle(item.depth)}
                  {...(item.seq === undefined ? {} : { "data-seq": item.seq })}
                >
                  <summary>
                    <span class="jk-chev">
                      <Icon name="chevron" />
                    </span>
                    <span class="jk-step-name">{item.name}</span>
                    {view.kind === "command" && view.description !== undefined && view.description !== "" ? (
                      <span class="jk-step-arg jk-step-desc" title={item.summary}>
                        {view.description}
                      </span>
                    ) : (
                      item.summary !== "" && <span class="jk-step-arg">{item.summary}</span>
                    )}
                    {sandboxed === true && item.name === "Bash" && (
                      <span
                        class="jk-step-tag"
                        title="Berjalan dalam sandbox: tulis hanya di folder kerja, jaringan dibatasi, tanpa kartu izin."
                      >
                        sandbox
                      </span>
                    )}
                    {running === false && item.status === "berjalan" ? (
                      // Sesi sudah berhenti (mis. server restart): jangan berputar selamanya.
                      <span class="jk-step-status">terhenti</span>
                    ) : (
                      <span class={`jk-step-status jk-step-${item.status}`}>
                        {item.status === "berjalan" && <span class="jk-spinner" aria-hidden="true" />}
                        {item.status}
                      </span>
                    )}
                  </summary>
                  <div class="jk-step-body">
                    {view.kind === "generic"
                      ? input !== "" && (
                          <section>
                            <SectionHead label="Masukan">
                              <CopyButton text={rawInput(item.input)} label="Salin JSON masukan" />
                            </SectionHead>
                            <pre class="jk-pre">{input}</pre>
                          </section>
                        )
                      : <ToolInputView name={item.name} input={item.input} view={view} />}
                    {item.output !== undefined && (
                      <section>
                        <SectionHead label="Hasil">
                          <CopyButton text={item.output} label="Salin hasil" />
                        </SectionHead>
                        <pre class="jk-pre jk-pre-output">{clip(item.output, MAX_OUTPUT_CHARS)}</pre>
                      </section>
                    )}
                    {sessionId !== undefined && media !== undefined && (
                      <div class="jk-media-step">
                        <MediaStrip sessionId={sessionId} items={[media]} />
                      </div>
                    )}
                  </div>
                </details>
              );
  };

  /** Teks agen, dipakai di luar blok "Bekerja" maupun di dalamnya. */
  const renderText = (item: TextItem, index: number): VNode => {
    const speaking = speech.activeKey === `${sessionId ?? "local"}:text:${index}`;
    const signature = [sessionId, cwd, speech.supported, speaking, item.depth, item.streaming, item.text, item.seq];
    const cached = textCache.current.get(index);
    // vnode yang sama membuat Preact melewati seluruh isinya: tanpa ini tiap
    // potongan teks baru menggambar ulang semua pesan lama di sesi panjang.
    if (cached !== undefined && cached.signature.every((value, i) => value === signature[i])) {
      return cached.vnode;
    }
    const vnode = buildText(item, index);
    textCache.current.set(index, { signature, vnode });
    return vnode;
  };

  const buildText = (item: TextItem, index: number): VNode => {
    const media =
      sessionId !== undefined && item.streaming !== true ? extractMedia(item.text, cwd) : [];
    const speakKey = `${sessionId ?? "local"}:text:${index}`;
    const speakAction =
      item.streaming !== true && speech.supported && cleanMarkdownForSpeech(item.text) !== "" ? (
        <SpeakButton
          speaking={speech.activeKey === speakKey}
          onToggle={() => speech.toggle(speakKey, item.text)}
        />
      ) : null;
    return (
      <div
        class={`jk-text${item.streaming === true ? " jk-text-streaming" : ""}`}
        key={index}
        style={depthStyle(item.depth)}
        {...(item.seq === undefined ? {} : { "data-seq": item.seq })}
      >
        <Markdown text={item.text} actions={speakAction} />
        {sessionId !== undefined && media.length > 0 && (
          <MediaStrip sessionId={sessionId} items={media} />
        )}
      </div>
    );
  };

  return (
    <div class={turns.length >= 2 ? "jk-timeline has-turnnav" : "jk-timeline"}>
      <div
        class="jk-timeline-scroll"
        ref={scrollRef}
        onScroll={onScroll}
        aria-live="polite"
        aria-label="Timeline sesi"
      >
        <div class="jk-col">
          <ChatColumnResizer />
          {items.length === 0 && <p class="jk-empty-line">Belum ada aktivitas.</p>}

          {foldWork(groupSteps(visibleItems), { live: running === true }).map((block) => {
            if (block.kind === "work") {
              const langkah = block.items.filter(
                (item): item is StepItem => item.kind === "tool" || item.kind === "thinking",
              );
              const status = stepsStatus(langkah);
              return (
                <StepsGroup
                  key={`work-${block.index}`}
                  summary={workTitle(block)}
                  liveLabel=""
                  live={false}
                  failed={status.failed}
                >
                  {block.items.map((item, offset) =>
                    item.kind === "text"
                      ? renderText(item, block.index + offset)
                      : renderStep(item, block.index + offset),
                  )}
                </StepsGroup>
              );
            }
            if (block.kind === "steps") {
              const summary = summarizeSteps(block.items);
              const status = stepsStatus(block.items);
              const live = status.running && running !== false;
              return (
                <StepsGroup
                  key={`steps-${block.index}`}
                  summary={summary}
                  liveLabel={liveLabelOf(block.items[block.items.length - 1])}
                  live={live}
                  failed={status.failed}
                >
                  {block.items.map((step, offset) => renderStep(step, block.index + offset))}
                </StepsGroup>
              );
            }
            const item = block.item;
            const index = block.index;
            switch (item.kind) {
              case "user": {
                const seq = item.seq;
                const canRewind =
                  running !== true &&
                  onRewind !== undefined &&
                  seq !== undefined &&
                  rewindableSeqs?.includes(seq) === true;
                return (
                  <UserItem
                    key={index}
                    item={item}
                    turn={autoTurns.get(index)}
                    turnIndex={turnOf.get(item)}
                    canRewind={canRewind}
                    rewinding={rewinding}
                    onRequestRewind={(value) => setConfirmSeq(value)}
                  />
                );
              }


              case "text":
                return renderText(item, index);


              case "permission":
                return (
                  <div
                    key={item.id}
                    class="jk-perm-slot"
                    {...(item.seq === undefined ? {} : { "data-seq": item.seq })}
                  >
                    <PermissionCard
                      item={item}
                      cwd={cwd}
                      onDecide={onDecide}
                      onOpenPlan={onOpenPlan}
                      resumable={resumableIds.has(item.id)}
                    />
                  </div>
                );

              case "error":
                return (
                  <div class="jk-danger-box" key={index} role="status">
                    {item.message}
                  </div>
                );

              case "notice":
                if (isChildReportNotice(item.text)) {
                  return <TeamItemView key={index} item={item} onOpenSession={onOpenSession} />;
                }
                return (
                  <p
                    class={`jk-notice${item.level === "warn" ? " jk-notice-warn" : ""}`}
                    key={index}
                    role="status"
                  >
                    {item.text}
                  </p>
                );

              case "result": {
                const isLast = index === visibleItems.length - 1;
                const totalTokens =
                  item.costUsd === undefined &&
                  item.estimatedCostUsd === undefined &&
                  (item.inputTokens !== undefined || item.outputTokens !== undefined)
                    ? (item.inputTokens ?? 0) + (item.outputTokens ?? 0)
                    : undefined;
                return (
                  <Fragment key={index}>
                    <footer class="jk-result" title={resultDetail(item)}>
                      <span class={`jk-result-mark ${item.ok ? "jk-ok" : item.error === CANCELLED_MESSAGE ? "" : "jk-bad"}`}>
                        {item.ok ? "Selesai" : item.error === CANCELLED_MESSAGE ? "Dihentikan" : "Gagal"}
                      </span>
                      {item.durationMs !== undefined && (
                        <span title="Lama eksekusi prompt ini">{formatElapsed(item.durationMs)}</span>
                      )}
                      {formatSpeed(turnSpeed(item.speed)) !== "" && item.speed !== undefined && (
                        <span
                          title={`Kecepatan model menulis: ${item.speed.outputTokens} token dalam ${(item.speed.genMs / 1000).toFixed(1)} dtk. Tidak termasuk waktu tunggu awal dan menjalankan alat.`}
                        >
                          {formatSpeed(turnSpeed(item.speed))}
                        </span>
                      )}
                      {item === lastResult && item.totalDurationMs !== undefined && (
                        <span title="Jumlah lama eksekusi semua prompt di sesi ini">
                          total sesi {formatElapsed(item.totalDurationMs)}
                        </span>
                      )}
                      {item.estimatedCostUsd !== undefined && (
                        <span title="Perkiraan dari tarif di profil provider">{formatCost(item.estimatedCostUsd)}</span>
                      )}
                      {item.costUsd !== undefined && item.estimatedCostUsd === undefined && (
                        <span title="Dihitung SDK dengan tarif Claude, mungkin tidak akurat untuk model lain">SDK {formatCost(item.costUsd)}</span>
                      )}
                      {totalTokens !== undefined && (
                        <span title="Token giliran ini; biaya ditanggung kuota akun agent">
                          {formatCount(totalTokens)} token
                        </span>
                      )}
                      {!item.ok && item.error !== undefined && item.error !== CANCELLED_MESSAGE && (
                        <span class="jk-bad">{item.error}</span>
                      )}
                    </footer>
                    {isLast && reportCard !== undefined && (
                      <ReportCardView
                        data={reportCard}
                        onOpen={() => onOpenReport?.()}
                      />
                    )}
                  </Fragment>
                );
              }

              default:
                return null;
            }
          })}
          {running === true && !finished && !streamingNow && pending.length === 0 && (
            <div class="jk-working" role="status" aria-label="Agent sedang bekerja">
              <span class="jk-working-dots" aria-hidden="true">
                <i />
                <i />
                <i />
              </span>
              <span class="jk-working-text">Working…</span>
            </div>
          )}
        </div>
      </div>

      <TurnNav entries={turns} active={currentTurn} onJump={jumpToTurn} />

      <div class="jk-timeline-foot">
        <ResumeBannerView
          visible={restartVisible}
          busy={continuing}
          error={continueError}
          onContinue={() => void runContinue()}
        />
        {rewindError !== undefined && (
          <p class="jk-error-line" role="alert">
            {rewindError}
          </p>
        )}
        {pendingHidden && pending.length > 0 && (
          <button type="button" class="jk-pending-pill" onClick={jumpToPending}>
            <span>
              Menunggu izin: {pending[0]?.name}
              {pending.length > 1 ? ` (+${pending.length - 1})` : ""}
            </span>
            <span class="jk-pending-go">Lihat</span>
          </button>
        )}
        {connection === "menyambung" && (
          <p class="jk-float-note" role="status">
            Menyambung ulang…
          </p>
        )}
        {!pinned && (
          <button type="button" class="jk-float-btn" onClick={scrollToBottom}>
            Ke bawah
          </button>
        )}
      </div>

      {/* Modal di luar wadah gulir: penempatan fixed tak terpotong isi timeline. */}
      <ConfirmDialog
        open={confirmSeq !== undefined}
        title="Buang pesan ini dan sesudahnya?"
        message="Berkas tidak ikut dikembalikan."
        confirmLabel="Ya, buang"
        cancelLabel="Batal"
        busyLabel="Membuang…"
        tone="danger"
        busy={rewinding}
        error={rewindError}
        confirmAriaLabel="Buang pesan ini dan sesudahnya"
        cancelAriaLabel="Batal membuang pesan"
        onConfirm={() => {
          if (confirmSeq !== undefined) void runRewind(confirmSeq);
        }}
        onCancel={() => setConfirmSeq(undefined)}
      />
    </div>
  );
}

/** Rincian token/giliran untuk tooltip baris hasil (tidak ditampilkan terbuka). */
function resultDetail(item: {
  inputTokens?: number;
  outputTokens?: number;
  cacheReadTokens?: number;
  numTurns?: number;
}): string | undefined {
  const parts: string[] = [];
  if (item.inputTokens !== undefined) parts.push(`${formatCount(item.inputTokens)} token masuk`);
  if (item.outputTokens !== undefined) parts.push(`${formatCount(item.outputTokens)} keluar`);
  if (item.cacheReadTokens !== undefined && item.cacheReadTokens > 0) {
    parts.push(`${formatCount(item.cacheReadTokens)} dari cache`);
  }
  if (item.numTurns !== undefined) parts.push(`${formatCount(item.numTurns)} giliran`);
  return parts.length > 0 ? parts.join(" · ") : undefined;
}
