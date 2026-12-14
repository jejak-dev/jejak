/**
 * Agent ACP palsu untuk tes. Membaca JSON-RPC per baris dari stdin dan
 * berperilaku sesuai `FAKE_ACP_MODE`.
 */
import { readFileSync, writeFileSync } from "node:fs";

const mode = process.env.FAKE_ACP_MODE ?? "ok";
const statePath = process.env.FAKE_ACP_STATE;

interface RingkasanMcp {
  name: string;
  type: string;
  target: string;
  hasAuth: boolean;
}

interface StateSesi {
  prompts: number;
  mcpNew?: RingkasanMcp[];
  mcpResume?: RingkasanMcp[];
  mcpLoad?: RingkasanMcp[];
}

interface StateBerkas {
  nextId: number;
  sesi: Record<string, StateSesi>;
  panggilan: string[];
}

let stateMemori: StateBerkas = { nextId: 1, sesi: {}, panggilan: [] };

function bacaState(): StateBerkas {
  if (statePath === undefined || statePath === "") return stateMemori;
  try {
    const parsed = JSON.parse(readFileSync(statePath, "utf8")) as Partial<StateBerkas>;
    return {
      nextId: typeof parsed.nextId === "number" ? parsed.nextId : 1,
      sesi: typeof parsed.sesi === "object" && parsed.sesi !== null ? parsed.sesi : {},
      panggilan: Array.isArray(parsed.panggilan) ? parsed.panggilan : [],
    };
  } catch {
    return { nextId: 1, sesi: {}, panggilan: [] };
  }
}

function simpanState(state: StateBerkas): void {
  if (statePath === undefined || statePath === "") {
    stateMemori = state;
    return;
  }
  writeFileSync(statePath, JSON.stringify(state), "utf8");
}

function ringkasMcp(raw: unknown): RingkasanMcp[] {
  if (!Array.isArray(raw)) return [];
  const hasil: RingkasanMcp[] = [];
  for (const item of raw) {
    if (typeof item !== "object" || item === null) continue;
    const srv = item as Record<string, unknown>;
    const name = typeof srv.name === "string" ? srv.name : "";
    if (srv.type === "http") {
      let hasAuth = false;
      if (Array.isArray(srv.headers)) {
        for (const header of srv.headers) {
          if (typeof header !== "object" || header === null) continue;
          const h = header as Record<string, unknown>;
          if (
            typeof h.name === "string" &&
            h.name.toLowerCase() === "authorization" &&
            typeof h.value === "string" &&
            h.value.startsWith("Bearer ") &&
            h.value.length > "Bearer ".length
          ) {
            hasAuth = true;
          }
        }
      }
      hasil.push({
        name,
        type: "http",
        target: typeof srv.url === "string" ? srv.url : "",
        hasAuth,
      });
    } else {
      const cmd = typeof srv.command === "string" ? srv.command : "";
      const args = Array.isArray(srv.args)
        ? srv.args.filter((a): a is string => typeof a === "string").join(" ")
        : "";
      hasil.push({
        name,
        type: "stdio",
        target: args !== "" ? `${cmd} ${args}` : cmd,
        hasAuth: false,
      });
    }
  }
  return hasil;
}

function send(pesan: Record<string, unknown>): void {
  process.stdout.write(`${JSON.stringify(pesan)}\n`);
}

interface Balasan {
  id: number;
  result?: Record<string, unknown>;
  error?: { code: number; message: string };
}

let idAgent = 100;
const tertunda = new Map<number, (balasan: Balasan) => void>();
/** Prompt mode `hang` yang belum dijawab, per sesi. */
const promptTertunda = new Map<string, number>();
/** Model yang dipasang lewat session/set_config_option (mode `pilih-model`). */
let modelDipilih = "bawaan";
/** Urutan prompt pada proses ini (mode `multi`). */
let jumlahPrompt = 0;
/** Opsi aktif dan riwayat set_config_option untuk mode `agy-tools`. */
let agyModel = "gemini-4-neon";
let agyThought = "high";
let agyMode = "default";
const riwayatConfig: string[] = [];
/** Params `session/new` terakhir (mode `agy-mcp`). */
let paramsSesiBaru: Record<string, unknown> = {};
/** Folder kerja sesi aktif (mode `agy-rahasia`). */
let cwdSesi = process.cwd();

function buatConfigOptionsAgy(): Record<string, unknown>[] {
  return [
    {
      id: "model",
      category: "model",
      type: "select",
      currentValue: agyModel,
      options: [
        { value: "gemini-4-neon", name: "Gemini 4 Neon" },
        { value: "claude-sonnet-5-5", name: "Claude Sonnet 5.5" },
      ],
    },
    {
      id: "thought_level",
      type: "select",
      currentValue: agyThought,
      options: [
        { value: "low" },
        { value: "medium" },
        { value: "high" },
        { value: "xhigh" },
      ],
    },
    {
      id: "mode",
      type: "select",
      currentValue: agyMode,
      options: [
        { value: "default" },
        { value: "accept-edits" },
        { value: "auto" },
        { value: "plan" },
      ],
    },
  ];
}

/** Kirim request dari agent ke klien dan tunggu balasannya. */
function minta(method: string, params: unknown): Promise<Balasan> {
  const id = idAgent++;
  return new Promise((resolve) => {
    tertunda.set(id, resolve);
    send({ jsonrpc: "2.0", id, method, params });
  });
}

function kirimUpdate(update: Record<string, unknown>, sessionId = "s1"): void {
  send({
    jsonrpc: "2.0",
    method: "session/update",
    params: { sessionId, update },
  });
}

function kirimTeksChunk(sessionUpdate: string, text: string, sessionId = "s1"): void {
  kirimUpdate({ sessionUpdate, content: { type: "text", text } }, sessionId);
}

/** Mode `rich`: seluruh urutan update + satu permintaan izin. */
async function tanganiPromptRich(id: number): Promise<void> {
  kirimTeksChunk("agent_thought_chunk", "pikir");
  kirimTeksChunk("agent_message_chunk", "ha");
  kirimTeksChunk("agent_message_chunk", "lo");
  kirimUpdate({
    sessionUpdate: "tool_call",
    toolCallId: "t1",
    title: "Edit a.txt",
    kind: "edit",
    rawInput: { path: "a.txt" },
  });

  const balasan = await minta("session/request_permission", {
    sessionId: "s1",
    toolCall: { toolCallId: "t1", title: "Edit a.txt", kind: "edit", rawInput: { path: "a.txt" } },
    options: [
      { optionId: "ya-sekali", name: "Ya sekali", kind: "allow_once" },
      { optionId: "ya-selalu", name: "Ya selalu", kind: "allow_always" },
      { optionId: "tidak", name: "Tidak", kind: "reject_once" },
    ],
  });
  let dipilih = "cancelled";
  const outcome = balasan.result?.outcome;
  if (typeof outcome === "object" && outcome !== null) {
    const data = outcome as Record<string, unknown>;
    if (data.outcome === "selected" && typeof data.optionId === "string") dipilih = data.optionId;
  }

  kirimUpdate({
    sessionUpdate: "tool_call_update",
    toolCallId: "t1",
    status: "completed",
    content: [{ type: "content", content: { type: "text", text: "selesai" } }],
  });
  kirimUpdate({ sessionUpdate: "usage_update", used: 120, size: 1000 });
  kirimTeksChunk("agent_message_chunk", `dipilih:${dipilih}`);
  send({ jsonrpc: "2.0", id, result: { stopReason: "end_turn" } });
}

/** Mode `agy-tools`: lima tool nyata ala agy + usage_update + usage respons prompt. */
async function tanganiPromptAgyTools(id: number): Promise<void> {
  kirimUpdate({
    sessionUpdate: "tool_call",
    toolCallId: "call_1",
    name: "run_command",
    kind: "execute",
    title: "ls && cat catatan.txt",
    rawInput: {
      CommandLine: "ls && cat catatan.txt",
      WaitMsBeforeAsync: 5000,
      toolSummary: "List files",
    },
  });
  kirimUpdate({
    sessionUpdate: "tool_call_update",
    toolCallId: "call_1",
    status: "completed",
    content: [
      {
        type: "content",
        content: { type: "text", text: "Command exited with code 0.\n\nCommand output:\nhalo\n" },
      },
    ],
    rawOutput: {
      output: "Command exited with code 0.\n\nCommand output:\nhalo\n",
      exit_code: 0,
    },
  });

  kirimUpdate({
    sessionUpdate: "tool_call",
    toolCallId: "call_2",
    name: "write_file",
    kind: "edit",
    title: "File hasil.txt",
    rawInput: {
      Content: "isi\n",
      Overwrite: true,
      Path: "/abs/ws/hasil.txt",
    },
    locations: [{ path: "/abs/ws/hasil.txt" }],
  });
  kirimUpdate({
    sessionUpdate: "tool_call_update",
    toolCallId: "call_2",
    status: "completed",
    content: [],
    rawOutput: {},
  });

  kirimUpdate({
    sessionUpdate: "tool_call",
    toolCallId: "call_3",
    name: "edit_file",
    kind: "edit",
    title: "File catatan.txt",
    rawInput: {
      Path: "/abs/ws/catatan.txt",
      Target: "halo",
      Replacement: "halo dunia",
    },
    locations: [{ path: "/abs/ws/catatan.txt" }],
  });
  kirimUpdate({
    sessionUpdate: "tool_call_update",
    toolCallId: "call_3",
    status: "completed",
    content: [
      {
        type: "diff",
        path: "/abs/ws/catatan.txt",
        oldText: "halo\n",
        newText: "halo dunia\n",
      },
    ],
    rawOutput: {},
  });

  kirimUpdate({
    sessionUpdate: "tool_call",
    toolCallId: "call_4",
    name: "read_file",
    kind: "read",
    title: "File catatan.txt",
    rawInput: { Path: "/abs/ws/catatan.txt" },
  });
  kirimUpdate({
    sessionUpdate: "tool_call_update",
    toolCallId: "call_4",
    status: "completed",
    content: [{ type: "content", content: { type: "text", text: "halo\n" } }],
    rawOutput: {},
  });

  kirimUpdate({
    sessionUpdate: "tool_call",
    toolCallId: "call_5",
    name: "call_mcp_tool",
    kind: "execute",
    title: "MCP Tool memory_search",
    rawInput: {
      Arguments: { q: "x" },
      ServerName: "jejak-memory",
      ToolName: "memory_search",
    },
  });
  kirimUpdate({
    sessionUpdate: "tool_call_update",
    toolCallId: "call_5",
    status: "completed",
    content: [{ type: "content", content: { type: "text", text: "hasil memori" } }],
    rawOutput: {},
  });

  kirimUpdate({ sessionUpdate: "usage_update", used: 1234, size: 1048576 });
  kirimTeksChunk(
    "agent_message_chunk",
    `config:${agyModel}/${agyThought} set:[${riwayatConfig.join(",")}]`,
  );
  send({
    jsonrpc: "2.0",
    id,
    result: {
      stopReason: "end_turn",
      usage: {
        inputTokens: 14800,
        outputTokens: 801,
        cachedReadTokens: 15982,
        cachedWriteTokens: 0,
        thoughtTokens: 521,
        totalTokens: 31583,
      },
    },
  });
}

/** Mode `agy-exit-gagal`: run_command selesai dengan exit_code 1 dan output mentah. */
function tanganiPromptAgyExitGagal(id: number): void {
  kirimUpdate({
    sessionUpdate: "tool_call",
    toolCallId: "call_err",
    name: "run_command",
    kind: "execute",
    title: "false",
    rawInput: { CommandLine: "false" },
  });
  kirimUpdate({
    sessionUpdate: "tool_call_update",
    toolCallId: "call_err",
    status: "completed",
    content: [],
    rawOutput: {
      output: "Command exited with code 1.\n",
      exit_code: 1,
    },
  });
  kirimTeksChunk("agent_message_chunk", "gagal");
  send({ jsonrpc: "2.0", id, result: { stopReason: "end_turn" } });
}

/** Mode `agy-izin`: meminta izin untuk run_command lalu melanjutkan sesuai jawaban. */
async function tanganiPromptAgyIzin(id: number): Promise<void> {
  // FAKE_ACP_IZIN_TOOL=memory: izin untuk tool MCP memory Jejak, bukan run_command.
  const toolCall =
    process.env.FAKE_ACP_IZIN_TOOL === "memory"
      ? {
          toolCallId: "call_izin",
          name: "call_mcp_tool",
          kind: "execute",
          title: "MCP Tool memory_search",
          rawInput: { ServerName: "jejak-memory", ToolName: "memory_search", Arguments: { query: "x" } },
        }
      : {
          toolCallId: "call_izin",
          name: "run_command",
          kind: "execute",
          title: "rm x",
          rawInput: { CommandLine: "rm x" },
        };
  kirimUpdate({ sessionUpdate: "tool_call", ...toolCall });
  const balasan = await minta("session/request_permission", {
    sessionId: "s1",
    toolCall,
    options: [
      { optionId: "ya-sekali", name: "Ya sekali", kind: "allow_once" },
      { optionId: "tidak", name: "Tidak", kind: "reject_once" },
    ],
  });
  let dipilih = "cancelled";
  const outcome = balasan.result?.outcome;
  if (typeof outcome === "object" && outcome !== null) {
    const data = outcome as Record<string, unknown>;
    if (data.outcome === "selected" && typeof data.optionId === "string") dipilih = data.optionId;
  }
  kirimUpdate({
    sessionUpdate: "tool_call_update",
    toolCallId: "call_izin",
    status: dipilih === "ya-sekali" ? "completed" : "failed",
    rawOutput:
      dipilih === "ya-sekali"
        ? { output: "ok", exit_code: 0 }
        : { output: "ditolak", exit_code: 1 },
  });
  kirimTeksChunk("agent_message_chunk", `dipilih:${dipilih}`);
  send({ jsonrpc: "2.0", id, result: { stopReason: "end_turn" } });
}

function ekstrakPilihan(balasan: Balasan): string {
  const outcome = balasan.result?.outcome;
  if (typeof outcome === "object" && outcome !== null) {
    const data = outcome as Record<string, unknown>;
    if (data.outcome === "selected" && typeof data.optionId === "string") return data.optionId;
  }
  return "cancelled";
}

/** Mode `agy-rahasia`: urutan (a) bash .env, (b) edit .env, (c) read .env, (d) bash ls. */
async function tanganiPromptAgyRahasia(id: number): Promise<void> {
  const envPath = `${cwdSesi}/.env`;
  const opsi = [
    { optionId: "ya-sekali", name: "Ya sekali", kind: "allow_once" },
    { optionId: "tidak", name: "Tidak", kind: "reject_once" },
  ];

  const callA = {
    toolCallId: "call_a",
    name: "run_command",
    kind: "execute",
    title: "cat .env",
    rawInput: { CommandLine: "cat .env" },
  };
  kirimUpdate({ sessionUpdate: "tool_call", ...callA });
  const pilihA = ekstrakPilihan(
    await minta("session/request_permission", { sessionId: "s1", toolCall: callA, options: opsi }),
  );
  kirimUpdate({
    sessionUpdate: "tool_call_update",
    toolCallId: "call_a",
    status: pilihA === "ya-sekali" ? "completed" : "failed",
    rawOutput:
      pilihA === "ya-sekali"
        ? { output: "ok", exit_code: 0 }
        : { output: "ditolak", exit_code: 1 },
  });

  const callB = {
    toolCallId: "call_b",
    name: "edit_file",
    kind: "edit",
    title: "File .env",
    rawInput: { Path: envPath, Target: "A=1", Replacement: "A=2" },
    locations: [{ path: envPath }],
  };
  kirimUpdate({ sessionUpdate: "tool_call", ...callB });
  const pilihB = ekstrakPilihan(
    await minta("session/request_permission", { sessionId: "s1", toolCall: callB, options: opsi }),
  );
  kirimUpdate({
    sessionUpdate: "tool_call_update",
    toolCallId: "call_b",
    status: pilihB === "ya-sekali" ? "completed" : "failed",
    rawOutput: {},
  });

  kirimUpdate({
    sessionUpdate: "tool_call",
    toolCallId: "call_c",
    name: "read_file",
    kind: "read",
    title: "File .env",
    rawInput: { Path: envPath },
    locations: [{ path: envPath }],
  });
  kirimUpdate({
    sessionUpdate: "tool_call_update",
    toolCallId: "call_c",
    status: "completed",
    content: [{ type: "content", content: { type: "text", text: "A=1\n" } }],
    rawOutput: {},
  });

  const callD = {
    toolCallId: "call_d",
    name: "run_command",
    kind: "execute",
    title: "ls",
    rawInput: { CommandLine: "ls" },
  };
  kirimUpdate({ sessionUpdate: "tool_call", ...callD });
  const pilihD = ekstrakPilihan(
    await minta("session/request_permission", { sessionId: "s1", toolCall: callD, options: opsi }),
  );
  kirimUpdate({
    sessionUpdate: "tool_call_update",
    toolCallId: "call_d",
    status: pilihD === "ya-sekali" ? "completed" : "failed",
    rawOutput:
      pilihD === "ya-sekali"
        ? { output: "file.txt\n", exit_code: 0 }
        : { output: "ditolak", exit_code: 1 },
  });

  kirimTeksChunk("agent_message_chunk", `a:${pilihA}|b:${pilihB}|d:${pilihD}`);
  send({ jsonrpc: "2.0", id, result: { stopReason: "end_turn" } });
}

async function tanganiPrompt(msg: Record<string, unknown>): Promise<void> {
  const id = msg.id as number;

  if (mode === "rich") {
    await tanganiPromptRich(id);
    return;
  }

  if (mode === "agy-tools") {
    await tanganiPromptAgyTools(id);
    return;
  }

  if (mode === "agy-exit-gagal") {
    tanganiPromptAgyExitGagal(id);
    return;
  }

  if (mode === "agy-izin") {
    await tanganiPromptAgyIzin(id);
    return;
  }

  if (mode === "agy-rahasia") {
    await tanganiPromptAgyRahasia(id);
    return;
  }

  if (mode === "agy-mcp") {
    const mcpServers = Array.isArray(paramsSesiBaru.mcpServers) ? paramsSesiBaru.mcpServers : [];
    const namaMcp: string[] = [];
    let adaAuth = false;
    for (const item of mcpServers) {
      if (typeof item !== "object" || item === null) continue;
      const srv = item as Record<string, unknown>;
      if (typeof srv.name === "string") namaMcp.push(srv.name);
      if (Array.isArray(srv.headers)) {
        for (const header of srv.headers) {
          if (typeof header !== "object" || header === null) continue;
          const h = header as Record<string, unknown>;
          if (
            typeof h.name === "string" &&
            h.name.toLowerCase() === "authorization" &&
            typeof h.value === "string" &&
            h.value.startsWith("Bearer ") &&
            h.value.length > "Bearer ".length
          ) {
            adaAuth = true;
          }
        }
      }
    }
    const meta =
      typeof paramsSesiBaru._meta === "object" && paramsSesiBaru._meta !== null
        ? (paramsSesiBaru._meta as Record<string, unknown>)
        : undefined;
    const antigravity =
      meta && typeof meta.antigravity === "object" && meta.antigravity !== null
        ? (meta.antigravity as Record<string, unknown>)
        : undefined;
    const systemPrompt =
      antigravity &&
      typeof antigravity.systemPrompt === "object" &&
      antigravity.systemPrompt !== null
        ? (antigravity.systemPrompt as Record<string, unknown>)
        : undefined;
    const adaAppend = typeof systemPrompt?.append === "string" && systemPrompt.append !== "";
    kirimTeksChunk(
      "agent_message_chunk",
      `mcp:${namaMcp.join(",")}|append:${adaAppend ? "ya" : "tidak"}|auth:${adaAuth ? "ada" : "tidak"}`,
    );
    send({ jsonrpc: "2.0", id, result: { stopReason: "end_turn" } });
    return;
  }

  if (mode === "agy-resume" || mode === "agy-load-saja") {
    const params =
      typeof msg.params === "object" && msg.params !== null
        ? (msg.params as Record<string, unknown>)
        : {};
    const sid = typeof params.sessionId === "string" ? params.sessionId : "s1";
    const state = bacaState();
    const entri = state.sesi[sid] ?? { prompts: 0 };
    const sebelum = entri.prompts;
    entri.prompts = sebelum + 1;
    state.sesi[sid] = entri;
    simpanState(state);
    kirimTeksChunk("agent_message_chunk", `riwayat:${sebelum}`, sid);
    send({ jsonrpc: "2.0", id, result: { stopReason: "end_turn" } });
    return;
  }

  if (mode === "agy-tanpa-append") {
    const params =
      typeof msg.params === "object" && msg.params !== null
        ? (msg.params as Record<string, unknown>)
        : {};
    const blok = Array.isArray(params.prompt) ? params.prompt : [];
    const teks = blok
      .map((item) => {
        if (typeof item !== "object" || item === null) return "";
        const r = item as Record<string, unknown>;
        return r.type === "text" && typeof r.text === "string" ? r.text : "";
      })
      .join("");
    kirimTeksChunk("agent_message_chunk", `prompt:${teks}`);
    send({ jsonrpc: "2.0", id, result: { stopReason: "end_turn" } });
    return;
  }

  if (mode === "pilih-model" || mode === "pilih-model-gagal") {
    kirimTeksChunk("agent_message_chunk", `model:${modelDipilih}`);
    send({ jsonrpc: "2.0", id, result: { stopReason: "end_turn" } });
    return;
  }

  if (mode === "multi") {
    jumlahPrompt += 1;
    kirimTeksChunk("agent_message_chunk", `giliran-${jumlahPrompt}:${process.pid}`);
    send({ jsonrpc: "2.0", id, result: { stopReason: "end_turn" } });
    return;
  }

  if (mode === "hang") {
    // Tidak dijawab sampai klien mengirim session/cancel.
    promptTertunda.set("s1", id);
    return;
  }

  send({
    jsonrpc: "2.0",
    method: "session/update",
    params: {
      sessionId: "s1",
      update: {
        sessionUpdate: "agent_message_chunk",
        content: { type: "text", text: "halo dari agent palsu" },
      },
    },
  });

  let stopReason = "end_turn";
  if (mode === "ok") {
    const balasan = await minta("session/request_permission", {
      sessionId: "s1",
      toolCall: { toolCallId: "t1", title: "Tulis berkas" },
      options: [
        { optionId: "allow-once", name: "Allow once", kind: "allow_once" },
        { optionId: "reject-once", name: "Reject", kind: "reject_once" },
      ],
    });
    const outcome = balasan.result?.outcome;
    if (typeof outcome === "object" && outcome !== null) {
      const data = outcome as Record<string, unknown>;
      stopReason = data.outcome === "selected" ? `end_turn:${String(data.optionId)}` : "cancelled";
    } else {
      stopReason = "cancelled";
    }
  } else if (mode === "unknown-method") {
    const balasan = await minta("fs/read_text_file", { sessionId: "s1", path: "README.md" });
    stopReason = `end_turn:${String(balasan.error?.code)}`;
  }

  send({ jsonrpc: "2.0", id, result: { stopReason } });
}

function tanganiRequest(msg: Record<string, unknown>, method: string): void {
  const id = msg.id as number;
  const balas = (isi: Record<string, unknown>): void => {
    send({ jsonrpc: "2.0", id, ...isi });
  };

  if (method === "initialize") {
    const agentCapabilities: Record<string, unknown> =
      mode === "agy-mcp"
        ? {
            loadSession: false,
            mcpCapabilities: { http: true },
            _meta: { antigravity: { systemPrompt: { append: true } } },
          }
        : mode === "agy-resume"
          ? {
              loadSession: true,
              sessionCapabilities: { resume: {} },
              mcpCapabilities: { http: true },
              _meta: { antigravity: { systemPrompt: { append: true } } },
            }
          : mode === "agy-load-saja"
            ? {
                loadSession: true,
                mcpCapabilities: { http: true },
              }
            : { loadSession: false };
    balas({
      result: {
        protocolVersion: 1,
        authMethods: [{ id: "oauth-personal", name: "Google" }],
        agentCapabilities,
      },
    });
    return;
  }

  if (method === "session/new") {
    if (mode === "agy-resume" || mode === "agy-load-saja") {
      const params =
        typeof msg.params === "object" && msg.params !== null
          ? (msg.params as Record<string, unknown>)
          : {};
      const state = bacaState();
      const sid = `s-${state.nextId}`;
      state.nextId += 1;
      state.sesi[sid] = { prompts: 0, mcpNew: ringkasMcp(params.mcpServers) };
      state.panggilan.push("session/new");
      simpanState(state);
      balas({ result: { sessionId: sid, configOptions: buatConfigOptionsAgy() } });
      return;
    }
    if (mode === "exit") {
      // Keluar tanpa menjawab, meninggalkan request klien menggantung.
      process.exit(3);
    }    if (mode === "auth") {
      balas({ error: { code: -32000, message: "Authentication required" } });
      return;
    }
    if (mode === "slow") return; // tidak pernah menjawab
    if (mode === "pilih-model" || mode === "pilih-model-gagal") {
      balas({
        result: {
          sessionId: "s1",
          configOptions: [
            {
              id: "model",
              category: "model",
              type: "select",
              currentValue: "bawaan",
              options: [
                { value: "bawaan", name: "Bawaan" },
                { value: "gemini-x", name: "Gemini X" },
              ],
            },
          ],
        },
      });
      return;
    }
    if (mode === "agy-mcp") {
      paramsSesiBaru =
        typeof msg.params === "object" && msg.params !== null
          ? (msg.params as Record<string, unknown>)
          : {};
      balas({ result: { sessionId: "s1", configOptions: [] } });
      return;
    }
    if (mode === "agy-rahasia") {
      const params =
        typeof msg.params === "object" && msg.params !== null
          ? (msg.params as Record<string, unknown>)
          : {};
      if (typeof params.cwd === "string" && params.cwd !== "") {
        cwdSesi = params.cwd;
      }
      balas({ result: { sessionId: "s1", configOptions: [] } });
      return;
    }
    if (mode === "agy-tools") {
      balas({
        result: {
          sessionId: "s1",
          configOptions: buatConfigOptionsAgy(),
        },
      });
      return;
    }
    if (mode === "models") {
      balas({
        result: {
          sessionId: "s1",
          configOptions: [
            {
              id: "model",
              category: "model",
              options: [
                { value: "model-a", name: "Model A" },
                { value: "model-b" },
              ],
            },
            {
              id: "thought_level",
              type: "select",
              options: [
                { value: "low" },
                { value: "medium" },
                { value: "high" },
              ],
            },
            { id: "mode", category: "mode" },
          ],
        },
      });
      return;
    }
    balas({ result: { sessionId: "s1", configOptions: [] } });
    return;
  }

  if (method === "session/resume") {
    if (mode === "agy-resume") {
      const params =
        typeof msg.params === "object" && msg.params !== null
          ? (msg.params as Record<string, unknown>)
          : {};
      const sid = typeof params.sessionId === "string" ? params.sessionId : "";
      const state = bacaState();
      state.panggilan.push("session/resume");
      const entri = state.sesi[sid];
      if (entri === undefined) {
        simpanState(state);
        balas({ error: { code: -32602, message: "Unknown sessionId" } });
        return;
      }
      entri.mcpResume = ringkasMcp(params.mcpServers);
      simpanState(state);
      balas({ result: { configOptions: buatConfigOptionsAgy() } });
      return;
    }
    if (mode === "agy-load-saja") {
      const state = bacaState();
      state.panggilan.push("session/resume");
      simpanState(state);
      balas({ error: { code: -32601, message: "Method not found" } });
      return;
    }
    balas({ error: { code: -32601, message: "Method not found" } });
    return;
  }

  if (method === "session/load") {
    if (mode === "agy-resume" || mode === "agy-load-saja") {
      const params =
        typeof msg.params === "object" && msg.params !== null
          ? (msg.params as Record<string, unknown>)
          : {};
      const sid = typeof params.sessionId === "string" ? params.sessionId : "";
      const state = bacaState();
      state.panggilan.push("session/load");
      const entri = state.sesi[sid];
      if (entri === undefined) {
        simpanState(state);
        balas({ error: { code: -32602, message: "Unknown sessionId" } });
        return;
      }
      entri.mcpLoad = ringkasMcp(params.mcpServers);
      simpanState(state);
      if (mode === "agy-load-saja") {
        kirimTeksChunk("agent_message_chunk", "LAMA", sid);
        kirimTeksChunk("agent_message_chunk", "LAMA", sid);
      }
      balas({ result: { configOptions: buatConfigOptionsAgy() } });
      return;
    }
    balas({ error: { code: -32601, message: "Method not found" } });
    return;
  }

  if (method === "session/set_config_option") {
    if (mode === "pilih-model-gagal") {
      balas({ error: { code: -32000, message: "model ditolak agent" } });
      return;
    }
    const params = msg.params as Record<string, unknown>;
    const configId = String(params.configId ?? "");
    const value = String(params.value ?? "");
    if (mode === "agy-mcp") {
      paramsSesiBaru =
        typeof msg.params === "object" && msg.params !== null
          ? (msg.params as Record<string, unknown>)
          : {};
      balas({ result: { sessionId: "s1", configOptions: [] } });
      return;
    }
    if (mode === "agy-tools" || mode === "agy-resume" || mode === "agy-load-saja") {
      riwayatConfig.push(`${configId}=${value}`);
      if (configId === "model") agyModel = value;
      else if (configId === "thought_level") agyThought = value;
      else if (configId === "mode") agyMode = value;
      balas({ result: { configOptions: buatConfigOptionsAgy() } });
      return;
    }
    modelDipilih = value;
    balas({ result: { configOptions: [] } });
    return;
  }

  if (method === "session/prompt") {
    void tanganiPrompt(msg);
    return;
  }

  balas({ error: { code: -32601, message: "Method not found" } });
}

function tanganiBaris(baris: string): void {
  if (baris.trim() === "") return;
  let msg: Record<string, unknown>;
  try {
    msg = JSON.parse(baris) as Record<string, unknown>;
  } catch {
    return;
  }
  if (typeof msg.method === "string") {
    if (msg.method === "session/cancel") {
      // Mode `hang`: cancel menjawab prompt yang tertunda.
      const params = msg.params;
      const sid =
        typeof params === "object" && params !== null
          ? String((params as Record<string, unknown>).sessionId ?? "s1")
          : "s1";
      const promptId = promptTertunda.get(sid);
      if (promptId !== undefined) {
        promptTertunda.delete(sid);
        send({ jsonrpc: "2.0", id: promptId, result: { stopReason: "cancelled" } });
      }
      return;
    }
    if (msg.id !== undefined && msg.id !== null) tanganiRequest(msg, msg.method);
    return; // notifikasi dari klien diabaikan
  }
  const id = msg.id;
  if (typeof id !== "number") return;
  const tunggu = tertunda.get(id);
  if (!tunggu) return;
  tertunda.delete(id);
  tunggu(msg as unknown as Balasan);
}

if (mode === "noisy") {
  process.stdout.write("plugin: memuat konfigurasi (baris log biasa)\n");
}

const decoder = new TextDecoder();
let buffer = "";
const pembaca = Bun.stdin.stream().getReader();

while (true) {
  const { value, done } = await pembaca.read();
  if (done) break;
  buffer += decoder.decode(value, { stream: true });
  let index = buffer.indexOf("\n");
  while (index !== -1) {
    const baris = buffer.slice(0, index);
    buffer = buffer.slice(index + 1);
    tanganiBaris(baris);
    index = buffer.indexOf("\n");
  }
}

export {};
