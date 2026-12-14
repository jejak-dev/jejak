import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { SessionInfo } from "../../server/sessions/session-manager";
import type { RegistryView } from "../lib/registry-view";
import { ApiError, type ApiClient, type SandboxMode, type SandboxState } from "../lib/api";
import { secretWarning } from "../lib/secret-warning";
import { canSendToSession } from "../lib/worktree";
import { BYPASS_WARNING } from "../lib/permission-mode";
import { parseBtw } from "../lib/btw";
import { parseGoalCommand, validateGoalOptions, type GoalView } from "../lib/goal";
import { formatTokens, type ContextUsage } from "../lib/context";
import { appendAttachments } from "../lib/attachments";
import { showsSuggestion, fillSuggestion, replyKeyAction, type Suggestion } from "../lib/suggestion";
import { caretOf } from "../lib/slash";
import { useSlashMenu } from "../hooks";
import { useDictation } from "../lib/use-dictation";
import { AttachButton, AttachmentTray, DropHint } from "./AttachmentParts";
import { ConfirmDialog } from "./ConfirmDialog";
import { DictationButton } from "./DictationButton";
import { Dropdown, type DropdownSection } from "./Dropdown";
import { effortChoice, effortSubmenu, modelChipDetail, type EffortChoice } from "../lib/effort";
import { ENGINE_BYPASS_WARNING, agyModelLabel, effortUntukMesin, engineEffortSubmenu } from "../lib/engine";
import { mergeMention, folderMention } from "../lib/file-mention";
import { asideDraft, quoteMarkdown, withQuote } from "../lib/selection";
import type { SelectionAction } from "./SelectionToolbar";
import { Icon } from "./Icon";
import { Markdown } from "./Markdown";
import { QueueList } from "./QueueList";
import { SlashMenu } from "./SlashMenu";
import { useAttachments } from "./useAttachments";

export interface ReplyBarProps {
  api: ApiClient;
  session: SessionInfo;
  refresh: () => Promise<void>;
  /** Penggunaan konteks dari hasil terakhir; kosong bila belum diketahui. */
  context?: ContextUsage;
  /** Profil provider untuk pemilih provider/model; tanpa ini pemilih tidak tampil. */
  registry?: RegistryView;
  /** Teks yang ditaruh di kolom input (mis. pesan yang dibuang saat mundur). */
  draft?: {
    text: string;
    nonce: number;
    append?: boolean;
    mention?: boolean;
    /** `text` adalah teks yang diblok di percakapan. */
    selection?: SelectionAction;
  };
  /** Saran prompt berikutnya; chipnya tampil di atas komposer. */
  suggestion?: Suggestion;
  /**
   * Sesi berjalan menurut aliran event (lebih cepat daripada polling).
   *
   * `undefined` berarti sinyal tak andal; pakai status sesi biasa.
   */
  liveRunning?: boolean;
  /** Dipanggil setelah tujuan dimulai atau berubah agar pita Goal langsung sinkron. */
  onGoalChanged?: (goal: GoalView | null) => void;
  /** Hentikan giliran yang sedang berjalan (tombol stop di dalam komposer). */
  onInterrupt: () => void;
  /** Permintaan henti sedang dikirim; tombol stop dinonaktifkan. */
  interrupting: boolean;
}

const MAX_TEXTAREA_PX = 8 * 24;

type LiveMode = "default" | "acceptEdits" | "plan" | "bypassPermissions";

const MODE_OPTIONS: { value: LiveMode; label: string }[] = [
  { value: "default", label: "Tanya izin" },
  { value: "acceptEdits", label: "Terima perubahan" },
  { value: "plan", label: "Rencana" },
  { value: "bypassPermissions", label: "Lewati izin (berbahaya)" },
];

/** Kartu pertanyaan sampingan: satu kartu pada satu waktu. */
interface AsideState {
  question: string;
  status: "menjawab" | "selesai";
  answer?: string;
}

function autosize(element: HTMLTextAreaElement): void {
  element.style.height = "auto";
  element.style.height = `${Math.min(element.scrollHeight, MAX_TEXTAREA_PX)}px`;
}

/** Jalur di dalam root jadi relatif; jalur lain dibiarkan absolut. */
function relativeToRoot(root: string, full: string): string {
  if (root === "") return full;
  const base = root.replace(/\\/g, "/").replace(/\/+$/, "");
  const normalized = full.replace(/\\/g, "/");
  if (normalized === base) return full;
  if (normalized.startsWith(`${base}/`)) return normalized.slice(base.length + 1);
  return full;
}

/** Tombol stop hanya tampil saat giliran sedang berjalan. */
export function showsStopButton(session: SessionInfo): boolean {
  return session.status === "berjalan";
}

export interface StopButtonProps {
  onInterrupt: () => void;
  interrupting: boolean;
}

/** Tombol hentikan: kotak berisi di dalam komposer, di kiri tombol mikrofon. */
export function StopButton({ onInterrupt, interrupting }: StopButtonProps) {
  return (
    <button
      type="button"
      class="jk-stop"
      onClick={onInterrupt}
      disabled={interrupting}
      aria-label="Hentikan"
      title="Hentikan"
    >
      <Icon name="stop" />
    </button>
  );
}

export interface SuggestionChipProps {
  /** Teks saran yang ditawarkan. */
  text: string;
  /** Isi kolom balasan dengan teks saran (tak langsung mengirim). */
  onUse: () => void;
  /** Tutup saran tanpa memakainya. */
  onDismiss: () => void;
}

/**
 * Chip saran prompt: satu baris kecil tepat di atas komposer balasan.
 *
 * Klik pada teksnya mengisi kolom balasan; tombol "x" menutupnya.
 */
export function SuggestionChip({ text, onUse, onDismiss }: SuggestionChipProps) {
  return (
    <div class="jk-suggestion" role="group" aria-label="Saran prompt">
      <button
        type="button"
        class="jk-suggestion-text"
        onClick={onUse}
        title="Isi kolom balasan dengan saran ini"
      >
        <span class="jk-suggestion-label">Saran:</span>
        <span class="jk-suggestion-body">{text}</span>
      </button>
      <button
        type="button"
        class="jk-suggestion-close"
        onClick={onDismiss}
        aria-label="Tutup saran"
        title="Tutup saran"
      >
        <Icon name="close" />
      </button>
    </div>
  );
}

export function ReplyBar({
  api,
  session,
  refresh,
  context,
  registry,
  draft,
  suggestion,
  liveRunning,
  onGoalChanged,
  onInterrupt,
  interrupting,
}: ReplyBarProps) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>(undefined);
  /** Saran yang sudah dipakai atau ditutup; nomornya jadi penanda chip mati. */
  const [dismissedSeq, setDismissedSeq] = useState<number | undefined>(undefined);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  /** Dikte diminta lewat bilah teks terblok; dimulai setelah draf terpasang. */
  const dictateRef = useRef(false);
  /** Kursor yang mau dipasang setelah render berikutnya. */
  const caretRef = useRef<number | undefined>(undefined);
  /**
   * Folder yang diseret: pakai jalur dari URI (tingkat 1), atau cari lewat
   * nama di sekitar cwd sesi; hasilnya masuk kolom pesan sebagai mention.
   */
  const insertFolders = (folders: { name: string; path?: string }[]): void => {
    void (async () => {
      const root = session.cwd.trim();
      const mentions: string[] = [];
      let failure: string | undefined;
      for (const folder of folders) {
        let resolved: string;
        if (folder.path !== undefined) {
          resolved = folder.path;
        } else {
          try {
            const found = await api.findDirs(folder.name, root === "" ? undefined : root);
            if (found.matches.length === 1) {
              resolved = found.matches[0] ?? "";
            } else if (found.matches.length === 0) {
              failure = `Folder "${folder.name}" tidak ditemukan di sekitar proyek; ketik jalurnya.`;
              continue;
            } else {
              failure = `Folder "${folder.name}" ada di ${found.matches.length} lokasi (${found.matches.slice(0, 3).join(", ")}); ketik jalurnya.`;
              continue;
            }
          } catch {
            failure = `Gagal mencari folder "${folder.name}".`;
            continue;
          }
        }
        if (resolved !== "") mentions.push(folderMention(relativeToRoot(root, resolved)));
      }
      att.setError(failure);
      if (mentions.length === 0) return;
      let next = textareaRef.current?.value ?? text;
      for (const mention of mentions) next = mergeMention(next, mention);
      setText(next);
      caretRef.current = next.length;
      textareaRef.current?.focus();
    })();
  };
  const att = useAttachments(api, insertFolders);
  const ctxRef = useRef<HTMLDetailsElement | null>(null);

  const sessionId = session.id;

  // Menu perintah slash: daftar perintah dari folder kerja sesi.
  const slash = useSlashMenu({
    api,
    cwd: session.cwd,
    ...(session.harness === undefined ? {} : { agentSessionId: session.id }),
    onApply: (next) => {
      setText(next.text);
      caretRef.current = next.caret;
    },
  });

  // Kursor baru (mis. setelah memilih perintah) dipasang setelah teks dirender.
  useEffect(() => {
    const element = textareaRef.current;
    if (element === null) return;
    const caret = caretRef.current;
    if (caret === undefined) return;
    caretRef.current = undefined;
    if (typeof element.setSelectionRange === "function") {
      element.setSelectionRange(caret, caret);
    }
  });

  // Kartu pertanyaan sampingan; hilang saat ganti sesi.
  const [aside, setAside] = useState<AsideState | undefined>(undefined);
  const asideSessionRef = useRef(sessionId);

  useEffect(() => {
    asideSessionRef.current = sessionId;
    setAside(undefined);
  }, [sessionId]);

  // Teks hasil mundur percakapan ditaruh di kolom input agar bisa disunting.
  // Kutipan wiki memakai `append`: ditambahkan ke teks yang sudah diketik.
  useEffect(() => {
    if (draft === undefined) return;
    const value = draft.text;
    const selection = draft.selection;
    if (selection !== undefined) {
      const quote = quoteMarkdown(value);
      if (quote === "") return;
      setText((current) => {
        const next =
          selection === "sampingan" ? asideDraft(current, quote) : withQuote(current, quote);
        caretRef.current = next.length;
        return next;
      });
      if (selection === "dikte") dictateRef.current = true;
    } else if (draft.mention === true) {
      setText((current) => mergeMention(current, value));
    } else if (draft.append === true) {
      setText((current) => (current.trim() === "" ? value : `${current}\n${value}`));
    } else {
      setText(value);
    }
    textareaRef.current?.focus();
  }, [draft]);

  // Tinggi kolom input mengikuti isi (termasuk teks yang ditaruh dari luar).
  useEffect(() => {
    const element = textareaRef.current;
    if (element === null) return;
    autosize(element);
  }, [text]);

  // Popover konteks menutup saat klik di luar atau tekan Esc.
  useEffect(() => {
    const close = (event: Event) => {
      const pop = ctxRef.current;
      if (pop === null || !pop.open) return;
      if (event instanceof KeyboardEvent) {
        if (event.key === "Escape") pop.open = false;
      } else if (!pop.contains(event.target as Node)) {
        pop.open = false;
      }
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", close);
    };
  }, []);

  useEffect(() => {
    const element = textareaRef.current;
    if (element === null) return;
    autosize(element);
    // Ukur ulang saat lebarnya berubah (mis. stylesheet baru selesai dimuat).
    let lastWidth = element.clientWidth;
    const observer = new ResizeObserver(() => {
      if (element.clientWidth === lastWidth) return;
      lastWidth = element.clientWidth;
      autosize(element);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const running = showsStopButton(session);
  const usable = canSendToSession(session);
  const dict = useDictation({
    draft: text,
    setDraft: setText,
    disabled: !usable.allowed || busy,
  });
  const abortDictation = dict.abort;

  // "Kutip lalu dikte": mulai merekam setelah kutipan tampil di kolom. Dipasang
  // setelah hook dikte supaya draf acuannya sudah yang baru.
  useEffect(() => {
    if (!dictateRef.current) return;
    dictateRef.current = false;
    if (!dict.active) dict.toggle(text.length);
  }, [text]);

  // Chip saran: tampil hanya saat sesi diam dan kolom balasan kosong.
  // Sinyal aliran event lebih cepat daripada polling; bila tak andal pakai status sesi.
  const giliranBerjalan = liveRunning ?? running;
  const suggestionVisible = showsSuggestion({
    suggestion,
    running: giliranBerjalan,
    text,
    dismissedSeq,
  });

  /** Isi kolom balasan dengan teks saran; tidak langsung mengirim. */
  const applySuggestion = (): void => {
    if (suggestion === undefined) return;
    const fill = fillSuggestion(suggestion);
    setText(fill.text);
    setDismissedSeq(fill.dismissedSeq);
    if (textareaRef.current !== null) {
      autosize(textareaRef.current);
      textareaRef.current.focus();
    }
  };

  // Ganti sesi: saran lama tak berlaku untuk sesi lain.
  useEffect(() => {
    setDismissedSeq(undefined);
  }, [sessionId]);

  const canSend =
    !busy &&
    usable.allowed &&
    att.pending === 0 &&
    (text.trim() !== "" || att.items.length > 0);
  const warning = useMemo(() => secretWarning(text), [text]);
  const describedBy = [
    usable.allowed ? undefined : "jk-reply-blocked",
    warning === undefined ? undefined : "jk-reply-secret-warning",
  ]
    .filter((id): id is string => id !== undefined)
    .join(" ");

  // Ganti sesi: mikrofon dilepas, tidak ada dikte yang nyala di sesi lain.
  useEffect(() => {
    abortDictation();
  }, [sessionId, abortDictation]);

  const [confirmingBypass, setConfirmingBypass] = useState(false);

  // Konfirmasi mulai tujuan (mode Goal).
  const [goalForm, setGoalForm] = useState<
    { objective: string; maxTurns: string; costCapUsd: string } | undefined
  >(undefined);
  const [goalError, setGoalError] = useState<string | undefined>(undefined);

  const startGoal = async (): Promise<void> => {
    if (busy || goalForm === undefined) return;
    const options = validateGoalOptions({
      maxTurns: goalForm.maxTurns,
      costCapUsd: goalForm.costCapUsd,
    });
    if (!options.ok) {
      setGoalError(options.error);
      return;
    }
    setBusy(true);
    setGoalError(undefined);
    try {
      const result = await api.startGoal(sessionId, {
        objective: goalForm.objective,
        ...(options.maxTurns === undefined ? {} : { maxTurns: options.maxTurns }),
        ...(options.costCapUsd === undefined ? {} : { costCapUsd: options.costCapUsd }),
      });
      setGoalForm(undefined);
      setText("");
      att.clear();
      if (textareaRef.current !== null) {
        autosize(textareaRef.current);
        textareaRef.current.focus();
      }
      onGoalChanged?.(result.goal);
      void refresh();
    } catch (caught) {
      // Draf tetap di kolom; galat ditampilkan dekat kolom.
      setGoalError(caught instanceof ApiError ? caught.message : "gagal memulai tujuan");
    } finally {
      setBusy(false);
    }
  };

  /** Perintah `/goal`: bukan pesan biasa; butuh konfirmasi kecil lebih dulu. */
  const prepareGoal = (objective: string): void => {
    if (running) {
      setError("Tunggu giliran selesai.");
      return;
    }
    if (session.permissionMode === "plan") {
      setError("Goal tidak jalan di mode plan.");
      return;
    }
    if (session.goal?.status === "active") {
      setError("Sesi ini sudah punya tujuan aktif.");
      return;
    }
    setError(undefined);
    setGoalError(undefined);
    setGoalForm({ objective, maxTurns: "", costCapUsd: "" });
  };

  const changeMode = async (mode: LiveMode, confirmBypass?: boolean): Promise<void> => {
    setError(undefined);
    if (mode === "bypassPermissions" && confirmBypass !== true) {
      setConfirmingBypass(true);
      return;
    }
    setConfirmingBypass(false);
    try {
      await api.setSessionPermissionMode(sessionId, mode, confirmBypass);
      void refresh();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : "gagal mengganti mode izin");
    }
  };

  const compact = async (): Promise<void> => {
    if (busy || running || !usable.allowed) return;
    setBusy(true);
    setError(undefined);
    try {
      await api.sendMessage(sessionId, "/compact");
      void refresh();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : "gagal memadatkan percakapan");
    } finally {
      setBusy(false);
    }
  };

  const contextTitle =
    context === undefined
      ? undefined
      : context.window === undefined
        ? `Konteks: ${formatTokens(context.tokens)} token`
        : `Konteks: ${formatTokens(context.tokens)} dari ${formatTokens(context.window)} token (jendela diatur di profil model; bila kosong, tebakan SDK)`;

  const modeLabel =
    MODE_OPTIONS.find((option) => option.value === session.permissionMode)?.label.replace(
      " (berbahaya)",
      "",
    ) ?? "";

  const harness = session.harness;
  const isHarness = harness !== undefined;
  const [harnessModels, setHarnessModels] = useState<{ value: string; name: string }[]>([]);

  useEffect(() => {
    if (harness === undefined) {
      setHarnessModels([]);
      return;
    }
    let active = true;
    void (async () => {
      try {
        const result = await api.getAcpAgentModels(harness);
        if (active) setHarnessModels(result.models);
      } catch {
        if (active) setHarnessModels([]);
      }
    })();
    return () => {
      active = false;
    };
  }, [api, sessionId, harness]);

  const profiles = registry?.profiles ?? [];
  const currentProfile = profiles.find((profile) => profile.id === session.profileId);
  const modelList = currentProfile?.models ?? [];
  const modelId = session.model ?? "";
  const modelLabel = isHarness
    ? agyModelLabel(harnessModels, session.model)
    : (modelList.find((entry) => entry.id === modelId)?.label ?? (modelId || "Model bawaan"));

  const changeProvider = async (selection: { profileId?: string; model?: string }): Promise<void> => {
    setError(undefined);
    try {
      await api.setSessionProvider(sessionId, selection);
      void refresh();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : "gagal mengganti provider");
    }
  };

  const changeEffort = async (effort: EffortChoice): Promise<void> => {
    setError(undefined);
    try {
      await api.setSessionEffort(sessionId, effort);
      void refresh();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : "gagal mengganti upaya");
    }
  };

  const effort = effortChoice(session.effort);
  const effortMenu = isHarness
    ? engineEffortSubmenu(effort, (next) => void changeEffort(next))
    : effortSubmenu(effort, (next) => void changeEffort(next));

  const [sandboxState, setSandboxState] = useState<SandboxState | undefined>(undefined);

  // Status sandbox hanya untuk menampilkan pilihan; galat/503 berarti pilihan disembunyikan.
  useEffect(() => {
    if (isHarness) return;
    let active = true;
    void (async () => {
      try {
        const next = await api.getSandbox();
        if (active) setSandboxState(next);
      } catch {
        // Pilihan sandbox tidak tampil; sesi memakai pengaturan server.
      }
    })();
    return () => {
      active = false;
    };
  }, [api, isHarness]);

  const sandboxMode: SandboxMode | undefined =
    sandboxState === undefined ? undefined : (session.sandbox ?? sandboxState.config.mode);

  const changeSandbox = async (mode: SandboxMode): Promise<void> => {
    setError(undefined);
    try {
      await api.setSessionSandbox(sessionId, mode);
      void refresh();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : "gagal mengganti sandbox");
    }
  };

  const modelSections: DropdownSection[] = [];
  if (isHarness) {
    if (harnessModels.length > 0) {
      modelSections.push({
        title: "Model",
        options: [
          { value: "", label: "Model bawaan agent" },
          ...harnessModels.map((entry) => ({
            value: entry.value,
            label: entry.name !== "" ? entry.name : entry.value,
          })),
        ],
        value: modelId,
        onSelect: (value) => void changeProvider({ model: value }),
      });
    }
  } else {
    if (modelList.length > 1) {
      modelSections.push({
        title: "Model",
        options: modelList.map((entry) => ({ value: entry.id, label: entry.label ?? entry.id })),
        value: modelId,
        onSelect: (value) => void changeProvider({ profileId: session.profileId, model: value }),
      });
    }
    if (profiles.length > 1) {
      modelSections.push({
        title: "Provider",
        options: profiles.map((profile) => ({ value: profile.id, label: profile.name })),
        value: session.profileId,
        onSelect: (value) => void changeProvider({ profileId: value }),
      });
    }
  }
  const visibleModeOptions = MODE_OPTIONS;

  /** Pertanyaan sampingan (`/btw`): dijawab dari salinan percakapan. */
  const submitAside = async (question: string): Promise<void> => {
    if (busy) return;
    const asked = sessionId;
    setBusy(true);
    setError(undefined);
    setAside({ question, status: "menjawab" });
    try {
      const result = await api.askSideQuestion(asked, question);
      if (asideSessionRef.current !== asked) return;
      setAside({ question, status: "selesai", answer: result.answer });
      setText("");
      att.clear();
      if (textareaRef.current !== null) {
        autosize(textareaRef.current);
        textareaRef.current.focus();
      }
    } catch (caught) {
      if (asideSessionRef.current !== asked) return;
      setAside(undefined);
      setError(
        caught instanceof ApiError ? caught.message : "gagal menjawab pertanyaan sampingan",
      );
    } finally {
      setBusy(false);
    }
  };

  const submit = async (): Promise<void> => {
    // Kirim pesan menghentikan dikte lebih dulu.
    dict.stop();
    // Kartu konfirmasi Goal terbuka: tombol "Mulai tujuan" yang menentukan.
    if (goalForm !== undefined) return;
    const question = parseBtw(text.trim());
    if (question !== undefined) {
      await submitAside(question);
      return;
    }
    const objective = parseGoalCommand(text.trim());
    if (objective !== undefined) {
      prepareGoal(objective);
      return;
    }
    if (!canSend) return;
    const trimmed = appendAttachments(text, att.items);
    setBusy(true);
    setError(undefined);
    try {
      await api.sendMessage(sessionId, trimmed);
      setText("");
      // Saran lama tak berlaku setelah pesan terkirim.
      setDismissedSeq(suggestion?.seq);
      att.clear();
      if (textareaRef.current !== null) {
        autosize(textareaRef.current);
        textareaRef.current.focus();
      }
      void refresh();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : "gagal mengirim pesan");
    } finally {
      setBusy(false);
    }
  };

  const onSubmit = (event: Event): void => {
    event.preventDefault();
    void submit();
  };

  // Antrean pesan: "Kirim sekarang" (giliran berjalan dihentikan, pesan itu
  // jadi giliran berikutnya) atau buang satu pesan dari antrean.
  const [queueBusy, setQueueBusy] = useState(false);

  const sendQueuedNow = async (queueId: string): Promise<void> => {
    if (queueBusy) return;
    setQueueBusy(true);
    setError(undefined);
    try {
      await api.sendQueuedNow(sessionId, queueId);
      void refresh();
    } catch (caught) {
      setError(
        caught instanceof ApiError ? caught.message : "gagal mengirim pesan antrean",
      );
    } finally {
      setQueueBusy(false);
    }
  };

  const steerQueued = async (queueId: string): Promise<void> => {
    if (queueBusy) return;
    setQueueBusy(true);
    setError(undefined);
    try {
      await api.steerQueued(sessionId, queueId);
      void refresh();
    } catch (caught) {
      setError(
        caught instanceof ApiError ? caught.message : "gagal mengarahkan pesan antrean",
      );
    } finally {
      setQueueBusy(false);
    }
  };

  const removeQueued = async (queueId: string): Promise<void> => {
    if (queueBusy) return;
    setQueueBusy(true);
    setError(undefined);
    try {
      await api.removeQueued(sessionId, queueId);
      void refresh();
    } catch (caught) {
      setError(
        caught instanceof ApiError ? caught.message : "gagal menghapus pesan antrean",
      );
    } finally {
      setQueueBusy(false);
    }
  };

  const onKeyDown = (event: KeyboardEvent): void => {
    // Menu perintah slash lebih dulu: Enter saat menu terbuka memilih perintah.
    if (slash.onKeyDown(event)) return;
    const action = replyKeyAction({
      key: event.key,
      shiftKey: event.shiftKey,
      composing: event.isComposing,
      suggestionVisible,
    });
    // Tab di kolom kosong: isi kolom dengan saran (tak langsung mengirim).
    if (action.kind === "pakai-saran") {
      event.preventDefault();
      applySuggestion();
      return;
    }
    if (action.kind !== "kirim") return;
    event.preventDefault();
    void submit();
  };

  const onInput = (event: Event): void => {
    const element = event.currentTarget as HTMLTextAreaElement;
    setText(element.value);
    autosize(element);
    slash.sync(element.value, caretOf(element));
  };

  return (
    <form class="jk-reply" onSubmit={onSubmit} aria-busy={busy}>
      <div class="jk-reply-inner">
        {aside !== undefined && (
          <div class="jk-btw-card" role="status" aria-label="Jawaban pertanyaan sampingan">
            <div class="jk-btw-head">
              <span class="jk-btw-question">{aside.question}</span>
              <button
                type="button"
                class="jk-link-btn"
                onClick={() => setAside(undefined)}
              >
                Tutup
              </button>
            </div>
            {aside.status === "menjawab" ? (
              <p class="jk-note jk-btw-waiting">Menjawab…</p>
            ) : (
              <div class="jk-btw-answer">
                <Markdown text={aside.answer ?? ""} />
              </div>
            )}
          </div>
        )}
        <QueueList
          items={session.queuedMessages ?? []}
          onSendNow={(queueId) => void sendQueuedNow(queueId)}
          onSteer={(queueId) => void steerQueued(queueId)}
          onRemove={(queueId) => void removeQueued(queueId)}
          disabled={!running || queueBusy}
          removeDisabled={queueBusy}
        />
        {suggestionVisible && suggestion !== undefined && (
          <SuggestionChip
            text={suggestion.text}
            onUse={applySuggestion}
            onDismiss={() => setDismissedSeq(suggestion.seq)}
          />
        )}
        <div class={`jk-comp-card${att.dragging ? " jk-dropping" : ""}`} {...att.dropProps}>
          {att.dragging && <DropHint />}
          <AttachmentTray items={att.items} pending={att.pending} error={att.error} onRemove={att.remove} />
          <label class="jk-visually-hidden" for="jk-reply">
            Pesan lanjutan
          </label>
          {slash.open && (
            <SlashMenu
              id={slash.listboxId}
              commands={slash.options}
              status={slash.status}
              source={slash.source}
              activeIndex={slash.activeIndex}
              onPick={slash.pick}
            />
          )}
          <div class="jk-pill-row">
            <AttachButton onFiles={(files) => void att.add(files)} disabled={!usable.allowed || busy} />
            <textarea
              id="jk-reply"
              ref={textareaRef}
              class="jk-comp-input"
              rows={1}
              placeholder={running ? "Tambahkan ke antrean…" : "Balas…"}
              value={text}
              onInput={onInput}
              onKeyDown={onKeyDown}
              onPaste={att.onPaste}
              disabled={!usable.allowed || busy}
              role="combobox"
              aria-expanded={slash.open}
              aria-controls={slash.open ? slash.listboxId : undefined}
              aria-activedescendant={slash.activeId}
              aria-autocomplete="list"
              aria-describedby={describedBy === "" ? undefined : describedBy}
            />
            {running && (
              <StopButton onInterrupt={onInterrupt} interrupting={interrupting} />
            )}
            <DictationButton dict={dict} />
            <button
              type="submit"
              class="jk-send"
              disabled={!canSend}
              aria-label="Kirim pesan"
              title={usable.reason}
            >
              <Icon name="send" />
            </button>
          </div>
        </div>

        <div class="jk-comp-meta jk-meta-end">
          {modelSections.length > 0 || effortMenu !== undefined ? (
            <Dropdown
              label={modelLabel}
              detail={modelChipDetail(
                !isHarness && profiles.length > 1
                  ? (currentProfile?.name ?? session.profileId)
                  : undefined,
                isHarness ? effortUntukMesin(effort) : effort,
              )}
              submenu={effortMenu}
              ariaLabel={isHarness ? "Model sesi" : "Model dan provider sesi"}
              title={
                isHarness
                  ? "Model sesi; berlaku mulai balasan berikutnya"
                  : "Model dan provider sesi; berlaku mulai balasan berikutnya"
              }
              sections={modelSections}
              chevron
            />
          ) : (
            modelId !== "" && <span class="jk-chip jk-chip-plain">{modelLabel}</span>
          )}
          <Dropdown
            label={modeLabel}
            ariaLabel="Mode izin sesi"
            title={running ? "Berlaku mulai balasan berikutnya" : "Mode izin sesi"}
            chevron
            sections={[
              {
                options: visibleModeOptions.map((option) => ({
                  value: option.value,
                  label: option.label,
                  danger: option.value === "bypassPermissions",
                })),
                value: session.permissionMode,
                onSelect: (value) => void changeMode(value as LiveMode),
              },
            ]}
          />
          {isHarness ? (
            <span
              class="jk-sandbox-na"
              title="Sandbox Jejak tidak berlaku untuk agent eksternal"
            >
              Sandbox Jejak tidak berlaku untuk agent eksternal
            </span>
          ) : (
            sandboxMode !== undefined && (
              <Dropdown
                label={sandboxMode === "mati" ? "Tanpa sandbox" : "Sandbox"}
                ariaLabel="Sandbox sesi"
                chevron
                title={
                  running
                    ? "Giliran yang sedang berjalan dihentikan lalu dilanjutkan otomatis dengan mode baru"
                    : "Sandbox sesi"
                }
                sections={[
                  {
                    options: [
                      {
                        value: "standar",
                        label: "Standar",
                        hint: "Bash dibatasi berkas dan jaringan",
                      },
                      {
                        value: "mati",
                        label: "Mati",
                        danger: true,
                        hint: "Bash tanpa batas; dicatat di Log audit",
                      },
                    ],
                    value: sandboxMode,
                    onSelect: (value) => void changeSandbox(value as SandboxMode),
                  },
                ]}
              />
            )
          )}
          {context !== undefined && (
            <details ref={ctxRef} class={`jk-ctx-pop jk-ctx-${context.level}`}>
              <summary class="jk-ctx-ring" title={contextTitle} aria-label={contextTitle}>
                <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true">
                  <circle class="jk-ring-bg" cx="10" cy="10" r="7.5" />
                  <circle
                    class="jk-ring-fg"
                    cx="10"
                    cy="10"
                    r="7.5"
                    pathLength="100"
                    stroke-dasharray={`${context.percent ?? 0} 100`}
                    transform="rotate(-90 10 10)"
                  />
                </svg>
                {context.percent !== undefined && (
                  <span class="jk-ctx-pct">{context.percent}%</span>
                )}
              </summary>
              <div class="jk-ctx-card">
                <strong>Konteks</strong>
                <p>
                  {context.percent !== undefined
                    ? `${context.percent}% terpakai`
                    : `${formatTokens(context.tokens)} token`}
                </p>
                <p class="jk-note">{contextTitle}</p>
                <button
                  type="button"
                  class="jk-button"
                  disabled={busy || running || !usable.allowed}
                  onClick={() => void compact()}
                  title="Padatkan percakapan (/compact) agar konteks lebih kecil"
                >
                  Compact
                </button>
              </div>
            </details>
          )}
        </div>

        {confirmingBypass && (
          <div class="jk-bypass-warn" role="alertdialog" aria-label="Konfirmasi lewati izin">
            <p>{BYPASS_WARNING}</p>
            {isHarness && <p>{ENGINE_BYPASS_WARNING}</p>}
            <div class="jk-bypass-actions">
              <button
                type="button"
                class="jk-button jk-button-danger"
                onClick={() => void changeMode("bypassPermissions", true)}
              >
                Aktifkan lewati izin
              </button>
              <button type="button" class="jk-link-btn" onClick={() => setConfirmingBypass(false)}>
                Batal
              </button>
            </div>
          </div>
        )}

        {warning !== undefined && (
          <p class="jk-secret-warning" id="jk-reply-secret-warning" role="status">
            {warning.message}
          </p>
        )}

        {!usable.allowed && usable.reason !== undefined && (
          <p class="jk-note" id="jk-reply-blocked" role="status">
            {usable.reason}
          </p>
        )}

        {error !== undefined && (
          <p class="jk-error-line" role="alert">
            {error}
          </p>
        )}
      </div>

      {/* Modal mulai tujuan: formulir lengkap, bukan tanya-jawab. */}
      <ConfirmDialog
        open={goalForm !== undefined}
        title="Mulai tujuan?"
        message={
          goalForm === undefined ? undefined : (
            <div class="jk-goal-confirm">
              <p class="jk-goal-confirm-objective">{goalForm.objective}</p>
              {session.permissionMode === "bypassPermissions" && (
                <p class="jk-note jk-goal-warn">
                  Mode bypass: agent bekerja tanpa meminta izin.
                </p>
              )}
              <div class="jk-goal-fields">
                <label class="jk-goal-field">
                  <span>Maks. giliran otomatis</span>
                  <input
                    class="jk-input"
                    type="text"
                    inputMode="numeric"
                    placeholder="10"
                    value={goalForm.maxTurns}
                    disabled={busy}
                    onKeyDown={(event) => {
                      if (event.key !== "Enter") return;
                      event.preventDefault();
                      void startGoal();
                    }}
                    onInput={(event) =>
                      setGoalForm({
                        ...goalForm,
                        maxTurns: (event.currentTarget as HTMLInputElement).value,
                      })
                    }
                  />
                </label>
                <label class="jk-goal-field">
                  <span>Plafon biaya (USD)</span>
                  <input
                    class="jk-input"
                    type="text"
                    inputMode="decimal"
                    placeholder="opsional"
                    value={goalForm.costCapUsd}
                    disabled={busy}
                    onKeyDown={(event) => {
                      if (event.key !== "Enter") return;
                      event.preventDefault();
                      void startGoal();
                    }}
                    onInput={(event) =>
                      setGoalForm({
                        ...goalForm,
                        costCapUsd: (event.currentTarget as HTMLInputElement).value,
                      })
                    }
                  />
                </label>
              </div>
              <p class="jk-note">
                Batas giliran 1-50; bawaan 10. Tanpa plafon biaya, biaya tidak dibatasi.
              </p>
            </div>
          )
        }
        confirmLabel="Mulai tujuan"
        cancelLabel="Batal"
        busyLabel="Memulai…"
        busy={busy}
        error={goalError}
        initialFocusSelector=".jk-goal-field input"
        onConfirm={() => void startGoal()}
        onCancel={() => {
          setGoalForm(undefined);
          setGoalError(undefined);
        }}
      />
    </form>
  );
}
