import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnTransport, type AcpTransport } from "../src/server/acp/acp-client";
import type { AcpAgentDef } from "../src/server/acp/agent-defs";
import {
  appendUntukAcp,
  createAcpRunner,
  labelModelAcp,
  PERINGATAN_BYPASS_ACP,
  mcpUntukAcp,
  petakanToolAcp,
  type AcpRunner,
  type AcpRunnerDeps,
} from "../src/server/acp/acp-runner";
import type {
  AgentEvent,
  PermissionDecision,
  PermissionRequest,
  RunInput,
  RunMemory,
} from "../src/server/agent/events";
import { removeTempSync } from "./helpers/temp";

const FIXTURE = "tests/fixtures/fake-acp-server.ts";

const DEF: AcpAgentDef = {
  id: "palsu",
  label: "Palsu",
  command: ["bun", FIXTURE],
  installHint: "pasang dulu",
  loginHint: "login dulu",
};

const runnerAktif: AcpRunner[] = [];
const dirSementara: string[] = [];

function buatRunner(deps?: AcpRunnerDeps): AcpRunner {
  const runner = createAcpRunner(DEF, deps);
  runnerAktif.push(runner);
  return runner;
}

function buatPathState(): string {
  const dir = mkdtempSync(join(tmpdir(), "jejak-acp-resume-"));
  dirSementara.push(dir);
  return join(dir, "state.json");
}

afterEach(() => {
  for (const runner of runnerAktif.splice(0, runnerAktif.length)) runner.dispose();
  for (const dir of dirSementara.splice(0, dirSementara.length)) {
    removeTempSync(dir);
  }
});

function depsUntuk(mode: string, tambahan?: Partial<AcpRunnerDeps>): AcpRunnerDeps {
  return { env: { FAKE_ACP_MODE: mode }, ...tambahan };
}

function masukan(tambahan?: Partial<RunInput>): RunInput {
  return {
    prompt: "halo",
    cwd: process.cwd(),
    provider: { profileId: "uji" },
    ...tambahan,
  };
}

async function kumpulkan(runner: AcpRunner, input: RunInput): Promise<AgentEvent[]> {
  const hasil: AgentEvent[] = [];
  for await (const ev of runner.run(input)) hasil.push(ev);
  return hasil;
}

function hanya<T extends AgentEvent["type"]>(
  events: AgentEvent[],
  tipe: T,
): Extract<AgentEvent, { type: T }>[] {
  return events.filter((e): e is Extract<AgentEvent, { type: T }> => e.type === tipe);
}

/** Pid yang dibawa teks `giliran-<n>:<pid>`. */
function pidDari(events: AgentEvent[]): number {
  const teks = hanya(events, "text")
    .map((e) => e.text)
    .join("");
  const cocok = /giliran-\d+:(\d+)/.exec(teks);
  return cocok === null ? -1 : Number(cocok[1]);
}

interface Catatan {
  spawn: number;
  kill: number;
}

/** Bungkus transport agar tes bisa memastikan proses ditutup. */
function pembungkus(catatan: Catatan): typeof spawnTransport {
  return (command: string[], cwd: string, env?: Record<string, string>): AcpTransport => {
    catatan.spawn += 1;
    const asli = spawnTransport(command, cwd, env);
    return {
      write: (line: string) => asli.write(line),
      onData: (cb: (chunk: string) => void) => asli.onData(cb),
      onExit: (cb: (code: number | null) => void) => asli.onExit(cb),
      kill: () => {
        catatan.kill += 1;
        asli.kill();
      },
    };
  };
}

const IZINKAN: () => Promise<PermissionDecision> = async () => ({
  behavior: "allow",
});
const TOLAK: () => Promise<PermissionDecision> = async () => ({
  behavior: "deny",
  message: "tidak",
});

describe("AcpRunner mode rich", () => {
  test("urutan event lengkap dan allow_once dipilih (bukan allow_always)", async () => {
    const runner = buatRunner(depsUntuk("rich"));
    const events = await kumpulkan(runner, masukan({ requestPermission: IZINKAN }));

    const urutan = events.map((e) => e.type);
    expect(urutan).toEqual([
      "session",
      "thinking",
      "text_delta",
      "text_delta",
      "text",
      "tool_call",
      "tool_result",
      "context",
      "text_delta",
      "text",
      "result",
    ]);

    expect(hanya(events, "thinking")[0]?.text).toBe("pikir");
    expect(hanya(events, "text_delta").map((e) => e.text)).toEqual([
      "ha",
      "lo",
      "dipilih:ya-sekali",
    ]);
    expect(hanya(events, "text").map((e) => e.text)).toEqual(["halo", "dipilih:ya-sekali"]);

    const call = hanya(events, "tool_call")[0];
    expect(call).toMatchObject({ id: "t1", name: "Edit a.txt", input: { path: "a.txt" } });
    const result = hanya(events, "tool_result")[0];
    expect(result).toMatchObject({ id: "t1", output: "selesai", isError: false });
    expect(hanya(events, "context")[0]).toMatchObject({ tokens: 120, window: 1000 });
    expect(hanya(events, "result")[0]).toMatchObject({ ok: true, summary: "dipilih:ya-sekali" });
  });

  test("deny: agent menerima opsi reject_once", async () => {
    const runner = buatRunner(depsUntuk("rich"));
    const events = await kumpulkan(runner, masukan({ requestPermission: TOLAK }));
    expect(hanya(events, "text").map((e) => e.text)).toContain("dipilih:tidak");
  });

  test("tanpa handler izin: aksi ditolak (tidak)", async () => {
    const runner = buatRunner(depsUntuk("rich"));
    const events = await kumpulkan(runner, masukan());
    expect(hanya(events, "text").map((e) => e.text)).toContain("dipilih:tidak");
  });

  test("mode plan: handler tidak dipanggil, ditolak, ada notice", async () => {
    const runner = buatRunner(depsUntuk("rich"));
    let dipanggil = 0;
    const events = await kumpulkan(
      runner,
      masukan({
        permissionMode: "plan",
        requestPermission: async () => {
          dipanggil += 1;
          return { behavior: "allow" };
        },
      }),
    );
    expect(dipanggil).toBe(0);
    expect(hanya(events, "text").map((e) => e.text)).toContain("dipilih:tidak");
    expect(hanya(events, "notice").some((e) => e.text.includes("Mode rencana"))).toBe(true);
  });

  test("mode acceptEdits: kind edit diizinkan tanpa handler", async () => {
    const runner = buatRunner(depsUntuk("rich"));
    let dipanggil = 0;
    const events = await kumpulkan(
      runner,
      masukan({
        permissionMode: "acceptEdits",
        requestPermission: async () => {
          dipanggil += 1;
          return { behavior: "allow" };
        },
      }),
    );
    expect(dipanggil).toBe(0);
    expect(hanya(events, "text").map((e) => e.text)).toContain("dipilih:ya-sekali");
  });

  test("mode bypassPermissions: izin lewat tanpa handler dan peringatan tampil", async () => {
    const runner = buatRunner(depsUntuk("rich"));
    let dipanggil = 0;
    const events = await kumpulkan(
      runner,
      masukan({
        permissionMode: "bypassPermissions",
        requestPermission: async () => {
          dipanggil += 1;
          return { behavior: "allow" };
        },
      }),
    );
    expect(dipanggil).toBe(0);
    expect(
      hanya(events, "notice").filter((n) => n.level === "warn" && n.text === PERINGATAN_BYPASS_ACP),
    ).toHaveLength(1);
  });

  test("peringatan bypass sekali per masa aktif mode, muncul lagi setelah mode diganti", async () => {
    const runner = buatRunner(depsUntuk("multi"));
    const jumlah = (events: AgentEvent[]): number =>
      hanya(events, "notice").filter((n) => n.text === PERINGATAN_BYPASS_ACP).length;
    const g1 = await kumpulkan(runner, masukan({ permissionMode: "bypassPermissions" }));
    const sid = hanya(g1, "session")[0]?.sessionId;
    expect(jumlah(g1)).toBe(1);
    const g2 = await kumpulkan(
      runner,
      masukan({ resumeSessionId: sid, prompt: "lagi", permissionMode: "bypassPermissions" }),
    );
    expect(jumlah(g2)).toBe(0);
    const g3 = await kumpulkan(runner, masukan({ resumeSessionId: sid, prompt: "biasa" }));
    expect(jumlah(g3)).toBe(0);
    const g4 = await kumpulkan(
      runner,
      masukan({ resumeSessionId: sid, prompt: "bypass lagi", permissionMode: "bypassPermissions" }),
    );
    expect(jumlah(g4)).toBe(1);
  });
});

describe("AcpRunner sesi", () => {
  test("resume memakai proses yang sama; tanpa resume memakai proses baru", async () => {
    const catatan: Catatan = { spawn: 0, kill: 0 };
    const runner = buatRunner(depsUntuk("multi", { spawnTransport: pembungkus(catatan) }));

    const giliran1 = await kumpulkan(runner, masukan());
    const sesi = hanya(giliran1, "session")[0]?.sessionId;
    expect(sesi).toBeDefined();
    const pid1 = pidDari(giliran1);
    expect(pid1).toBeGreaterThan(0);

    const giliran2 = await kumpulkan(
      runner,
      masukan({ resumeSessionId: sesi, prompt: "lagi" }),
    );
    expect(hanya(giliran2, "text").map((e) => e.text).join("")).toContain("giliran-2");
    expect(pidDari(giliran2)).toBe(pid1);
    expect(catatan.spawn).toBe(1);

    const giliran3 = await kumpulkan(runner, masukan({ prompt: "baru" }));
    expect(pidDari(giliran3)).not.toBe(pid1);
    expect(catatan.spawn).toBe(2);
  });

  test("release lalu giliran dengan id lama: proses baru + notice warn", async () => {
    const catatan: Catatan = { spawn: 0, kill: 0 };
    const runner = buatRunner(depsUntuk("multi", { spawnTransport: pembungkus(catatan) }));
    const giliran1 = await kumpulkan(runner, masukan());
    const sesi = hanya(giliran1, "session")[0]?.sessionId ?? "";
    runner.release(sesi);

    const giliran2 = await kumpulkan(runner, masukan({ resumeSessionId: sesi, prompt: "lagi" }));
    expect(catatan.spawn).toBe(2);
    const notice = hanya(giliran2, "notice").find((e) => e.level === "warn");
    expect(notice?.text).toContain("konteks percakapan dimulai ulang");
    expect(hanya(giliran2, "text").map((e) => e.text).join("")).toContain("giliran-1");
  });

  test("idleMs menutup proses setelah jeda", async () => {
    const catatan: Catatan = { spawn: 0, kill: 0 };
    const runner = buatRunner(
      depsUntuk("multi", { spawnTransport: pembungkus(catatan), idleMs: 150 }),
    );
    await kumpulkan(runner, masukan());
    await Bun.sleep(400);
    expect(catatan.kill).toBe(1);
  });
});

describe("AcpRunner galat dan batal", () => {
  test("mode auth: error memuat loginHint dan proses ditutup", async () => {
    const catatan: Catatan = { spawn: 0, kill: 0 };
    const runner = buatRunner(depsUntuk("auth", { spawnTransport: pembungkus(catatan) }));
    const events = await kumpulkan(runner, masukan());
    expect(hanya(events, "result")).toHaveLength(0);
    expect(hanya(events, "error")[0]?.message).toContain(DEF.loginHint);
    expect(catatan.kill).toBe(1);
  });

  test("perintah tak ada: error memuat installHint", async () => {
    const runner = buatRunner(depsUntuk("ok"));
    const defTakAda: AcpAgentDef = { ...DEF, command: ["perintah-tidak-ada-xyz"] };
    const lain = createAcpRunner(defTakAda, depsUntuk("ok"));
    runnerAktif.push(lain);
    const events = await kumpulkan(lain, masukan());
    expect(hanya(events, "error")[0]?.message).toContain(DEF.installHint);
    expect(events.some((e) => e.type === "result")).toBe(false);
    void runner;
  });

  test("hang + abort: result dibatalkan, cepat, proses ditutup", async () => {
    const catatan: Catatan = { spawn: 0, kill: 0 };
    const runner = buatRunner(depsUntuk("hang", { spawnTransport: pembungkus(catatan) }));
    const kontrol = new AbortController();
    setTimeout(() => kontrol.abort(), 100);
    const mulai = Date.now();
    const events = await kumpulkan(runner, masukan({ signal: kontrol.signal }));
    expect(Date.now() - mulai).toBeLessThan(5_000);
    const result = hanya(events, "result");
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({ ok: false, error: "dibatalkan" });
    expect(events[events.length - 1]?.type).toBe("result");
    expect(catatan.kill).toBe(1);
  });

  test("signal sudah abort sebelum run: dibatalkan tanpa spawn", async () => {
    let dipanggil = 0;
    const runner = buatRunner(
      depsUntuk("ok", {
        spawnTransport: () => {
          dipanggil += 1;
          throw new Error("spawn tidak boleh dipanggil");
        },
      }),
    );
    const kontrol = new AbortController();
    kontrol.abort();
    const events = await kumpulkan(runner, masukan({ signal: kontrol.signal }));
    expect(events).toEqual([{ type: "result", ok: false, error: "dibatalkan" }]);
    expect(dipanggil).toBe(0);
  });

  test("galat disamarkan: key=ABC123 tidak bocor", async () => {
    let onData: ((chunk: string) => void) | undefined;
    const transport: AcpTransport = {
      write: (line: string): void => {
        let msg: unknown;
        try {
          msg = JSON.parse(line);
        } catch {
          return;
        }
        if (typeof msg !== "object" || msg === null) return;
        const record = msg as Record<string, unknown>;
        if (record.method !== "initialize" || typeof record.id !== "number") return;
        const balasan = JSON.stringify({
          jsonrpc: "2.0",
          id: record.id,
          error: { code: -32603, message: "gagal key=ABC123" },
        });
        queueMicrotask(() => onData?.(`${balasan}\n`));
      },
      onData: (cb) => {
        onData = cb;
      },
      onExit: () => {},
      kill: () => {},
    };
    const runner = buatRunner(
      depsUntuk("ok", { spawnTransport: () => transport, requestTimeoutMs: 2000 }),
    );
    const events = await kumpulkan(runner, masukan());
    const pesan = hanya(events, "error")[0]?.message ?? "";
    expect(pesan).not.toContain("ABC123");
    expect(pesan).toContain("disamarkan");
  });
});


describe("AcpRunner memilih model", () => {
  const teksDari = (events: AgentEvent[]): string =>
    hanya(events, "text")
      .map((e) => e.text)
      .join("");
  const noticeDari = (events: AgentEvent[]): string[] =>
    hanya(events, "notice").map((e) => e.text);

  test("model yang dikenal dipasang lewat session/set_config_option", async () => {
    const runner = buatRunner(depsUntuk("pilih-model"));
    const events = await kumpulkan(
      runner,
      masukan({ provider: { profileId: "palsu", model: "gemini-x" } }),
    );
    expect(teksDari(events)).toContain("model:gemini-x");
    expect(noticeDari(events)).toEqual([]);
  });

  test("tanpa model, agent tetap memakai bawaannya", async () => {
    const runner = buatRunner(depsUntuk("pilih-model"));
    const events = await kumpulkan(runner, masukan());
    expect(teksDari(events)).toContain("model:bawaan");
  });

  test("model tak dikenal memberi peringatan berisi daftar dan memakai bawaan", async () => {
    const runner = buatRunner(depsUntuk("pilih-model"));
    const events = await kumpulkan(
      runner,
      masukan({ provider: { profileId: "palsu", model: "ngawur" } }),
    );
    expect(teksDari(events)).toContain("model:bawaan");
    const catatan = noticeDari(events).join(" ");
    expect(catatan).toContain("ngawur");
    expect(catatan).toContain("gemini-x");
  });

  test("agent menolak model: peringatan, giliran tetap berjalan", async () => {
    const runner = buatRunner(depsUntuk("pilih-model-gagal"));
    const events = await kumpulkan(
      runner,
      masukan({ provider: { profileId: "palsu", model: "gemini-x" } }),
    );
    expect(teksDari(events)).toContain("model:bawaan");
    expect(noticeDari(events).join(" ")).toContain("Gagal memasang model");
    expect(hanya(events, "result")[0]?.ok).toBe(true);
  });

  test("agent tanpa opsi model memberi peringatan", async () => {
    const runner = buatRunner(depsUntuk("multi"));
    const events = await kumpulkan(
      runner,
      masukan({ provider: { profileId: "palsu", model: "gemini-x" } }),
    );
    expect(noticeDari(events).join(" ")).toContain("tidak menyediakan pilihan model");
  });
});

describe("petakanToolAcp", () => {
  test("memetakan lima tool agy ke nama dan input kanonik", () => {
    expect(
      petakanToolAcp({
        name: "run_command",
        kind: "execute",
        title: "ls && cat catatan.txt",
        rawInput: {
          CommandLine: "ls && cat catatan.txt",
          WaitMsBeforeAsync: 5000,
          toolSummary: "List files",
        },
      }),
    ).toEqual({
      name: "Bash",
      input: { command: "ls && cat catatan.txt", description: "List files" },
    });

    expect(
      petakanToolAcp({
        name: "run_command",
        kind: "execute",
        title: "rm x",
        rawInput: { CommandLine: "rm x" },
      }),
    ).toEqual({
      name: "Bash",
      input: { command: "rm x" },
    });

    expect(
      petakanToolAcp({
        name: "write_file",
        kind: "edit",
        title: "File hasil.txt",
        rawInput: { Content: "isi\n", Overwrite: true, Path: "/abs/ws/hasil.txt" },
      }),
    ).toEqual({
      name: "Write",
      input: { file_path: "/abs/ws/hasil.txt", content: "isi\n" },
    });

    expect(
      petakanToolAcp({
        name: "edit_file",
        kind: "edit",
        title: "File catatan.txt",
        rawInput: { Path: "/abs/ws/catatan.txt", Target: "halo", Replacement: "halo dunia" },
      }),
    ).toEqual({
      name: "Edit",
      input: { file_path: "/abs/ws/catatan.txt", old_string: "halo", new_string: "halo dunia" },
    });

    expect(
      petakanToolAcp({
        name: "read_file",
        kind: "read",
        title: "File catatan.txt",
        args: { Path: "/abs/ws/catatan.txt" },
      }),
    ).toEqual({
      name: "Read",
      input: { file_path: "/abs/ws/catatan.txt" },
    });

    expect(
      petakanToolAcp({
        name: "call_mcp_tool",
        kind: "execute",
        title: "MCP Tool memory_search",
        rawInput: {
          Arguments: { q: "x" },
          ServerName: "jejak-memory",
          ToolName: "memory_search",
        },
      }),
    ).toEqual({
      name: "mcp__jejak-memory__memory_search",
      input: { q: "x" },
    });
  });

  test("fallback kind edit/read dengan locations dan nama asing", () => {
    expect(
      petakanToolAcp({
        name: "sunting_lain",
        kind: "edit",
        title: "Sunting berkas",
        locations: [{ path: "/abs/ws/ubah.ts" }],
      }),
    ).toEqual({
      name: "Edit",
      input: { file_path: "/abs/ws/ubah.ts" },
    });

    expect(
      petakanToolAcp({
        kind: "read",
        title: "Baca berkas",
        locations: [{ path: "/abs/ws/baca.ts" }],
      }),
    ).toEqual({
      name: "Read",
      input: { file_path: "/abs/ws/baca.ts" },
    });

    expect(
      petakanToolAcp({
        name: "run_command",
        kind: "execute",
        title: "Perintah tanpa CommandLine",
        rawInput: { CommandLine: 42 },
      }),
    ).toEqual({
      name: "Perintah tanpa CommandLine",
      input: { CommandLine: 42 },
    });

    expect(
      petakanToolAcp({
        name: "alat_asing",
        title: "Alat Khusus",
        rawInput: { kunci: "nilai" },
      }),
    ).toEqual({
      name: "Alat Khusus",
      input: { kunci: "nilai" },
    });

    expect(petakanToolAcp({ name: "tanpa_judul" })).toEqual({
      name: "tool",
      input: {},
    });
  });
});

describe("AcpRunner mode agy", () => {
  const teksDari = (events: AgentEvent[]): string =>
    hanya(events, "text")
      .map((e) => e.text)
      .join("");

  test("agy-tools: nama tool kanonik, diff Edit, dan token di result tanpa costUsd", async () => {
    const runner = buatRunner(depsUntuk("agy-tools"));
    const events = await kumpulkan(runner, masukan());

    const calls = hanya(events, "tool_call");
    expect(calls).toEqual([
      {
        type: "tool_call",
        id: "call_1",
        name: "Bash",
        input: { command: "ls && cat catatan.txt", description: "List files" },
      },
      {
        type: "tool_call",
        id: "call_2",
        name: "Write",
        input: { file_path: "/abs/ws/hasil.txt", content: "isi\n" },
      },
      {
        type: "tool_call",
        id: "call_3",
        name: "Edit",
        input: {
          file_path: "/abs/ws/catatan.txt",
          old_string: "halo",
          new_string: "halo dunia",
        },
      },
      {
        type: "tool_call",
        id: "call_4",
        name: "Read",
        input: { file_path: "/abs/ws/catatan.txt" },
      },
      {
        type: "tool_call",
        id: "call_5",
        name: "mcp__jejak-memory__memory_search",
        input: { q: "x" },
      },
    ]);

    const results = hanya(events, "tool_result");
    const editResult = results.find((r) => r.id === "call_3");
    expect(editResult).toEqual({
      type: "tool_result",
      id: "call_3",
      output: "Mengubah /abs/ws/catatan.txt",
      isError: false,
    });
    const bashResult = results.find((r) => r.id === "call_1");
    expect(bashResult?.isError).toBe(false);

    const hasilAkhir = hanya(events, "result")[0];
    expect(hasilAkhir).toBeDefined();
    expect(hasilAkhir).toMatchObject({
      ok: true,
      inputTokens: 14800,
      outputTokens: 801,
      cacheReadTokens: 15982,
      cacheWriteTokens: 0,
      contextTokens: 1234,
      contextWindow: 1048576,
    });
    expect(hasilAkhir?.costUsd).toBeUndefined();
    expect("costUsd" in (hasilAkhir ?? {})).toBe(false);
  });

  test("agy-exit-gagal: exit_code bukan nol menandai isError true dan memakai rawOutput.output", async () => {
    const runner = buatRunner(depsUntuk("agy-exit-gagal"));
    const events = await kumpulkan(runner, masukan());

    const res = hanya(events, "tool_result")[0];
    expect(res).toEqual({
      type: "tool_result",
      id: "call_err",
      output: "Command exited with code 1.\n",
      isError: true,
    });
  });

  test("ganti model di awal, di tengah sesi hidup, dan skip bila model sama", async () => {
    const runner = buatRunner(depsUntuk("agy-tools"));

    // Giliran 1: bawaan gemini-4-neon -> ganti ke claude-sonnet-5-5.
    const g1 = await kumpulkan(
      runner,
      masukan({ provider: { profileId: "palsu", model: "claude-sonnet-5-5" } }),
    );
    const sesi1 = hanya(g1, "session")[0];
    expect(sesi1?.model).toBe("claude-sonnet-5-5");
    expect(sesi1?.modelLabel).toBe("Claude Sonnet 5.5");
    expect(teksDari(g1)).toContain("config:claude-sonnet-5-5/high");
    expect(teksDari(g1)).toContain("set:[model=claude-sonnet-5-5]");

    // Giliran 2 (resume sesi hidup): ganti balik ke gemini-4-neon.
    const g2 = await kumpulkan(
      runner,
      masukan({
        resumeSessionId: sesi1?.sessionId,
        provider: { profileId: "palsu", model: "gemini-4-neon" },
      }),
    );
    expect(hanya(g2, "session")[0]?.model).toBe("gemini-4-neon");
    expect(teksDari(g2)).toContain("config:gemini-4-neon/high");
    expect(teksDari(g2)).toContain("set:[model=claude-sonnet-5-5,model=gemini-4-neon]");

    // Giliran 3 (resume sesi hidup): model sama -> set_config_option tidak dipanggil lagi.
    const g3 = await kumpulkan(
      runner,
      masukan({
        resumeSessionId: sesi1?.sessionId,
        provider: { profileId: "palsu", model: "gemini-4-neon" },
      }),
    );
    expect(hanya(g3, "session")[0]?.model).toBe("gemini-4-neon");
    expect(teksDari(g3)).toContain("set:[model=claude-sonnet-5-5,model=gemini-4-neon]");
    expect(hanya(g3, "notice")).toEqual([]);
  });

  test("effort max dipetakan ke thought_level xhigh; opsi tak ada diabaikan diam-diam", async () => {
    const runner = buatRunner(depsUntuk("agy-tools"));
    const events = await kumpulkan(runner, masukan({ effort: "max" }));
    expect(teksDari(events)).toContain("config:gemini-4-neon/xhigh");
    expect(teksDari(events)).toContain("set:[thought_level=xhigh]");
    expect(hanya(events, "notice")).toEqual([]);

    const runnerLain = buatRunner(depsUntuk("multi"));
    const eventsLain = await kumpulkan(runnerLain, masukan({ effort: "max" }));
    expect(hanya(eventsLain, "notice")).toEqual([]);
  });

  test("agy-izin: handler izin menerima nama dan input kanonik Bash; mode plan memakai judul", async () => {
    const runner = buatRunner(depsUntuk("agy-izin"));
    const diterima: PermissionRequest[] = [];
    const events = await kumpulkan(
      runner,
      masukan({
        requestPermission: async (req) => {
          diterima.push(req);
          return { behavior: "allow" };
        },
      }),
    );
    expect(diterima).toEqual([
      { toolUseId: "call_izin", name: "Bash", input: { command: "rm x" } },
    ]);
    expect(teksDari(events)).toContain("dipilih:ya-sekali");

    const runnerPlan = buatRunner(depsUntuk("agy-izin"));
    const eventsPlan = await kumpulkan(runnerPlan, masukan({ permissionMode: "plan" }));
    expect(hanya(eventsPlan, "notice")[0]?.text).toContain("Mode rencana: aksi rm x ditolak");
    expect(teksDari(eventsPlan)).toContain("dipilih:tidak");
  });

  test("tool MCP memory Jejak diizinkan otomatis tanpa kartu izin, juga di mode rencana", async () => {
    for (const permissionMode of [undefined, "plan"] as const) {
      const runner = buatRunner({ env: { FAKE_ACP_MODE: "agy-izin", FAKE_ACP_IZIN_TOOL: "memory" } });
      const diterima: PermissionRequest[] = [];
      const events = await kumpulkan(
        runner,
        masukan({
          ...(permissionMode === undefined ? {} : { permissionMode }),
          requestPermission: async (req) => {
            diterima.push(req);
            return { behavior: "deny", message: "tidak" };
          },
        }),
      );
      expect(diterima).toEqual([]);
      expect(teksDari(events)).toContain("dipilih:ya-sekali");
    }
  });

  test("config_option_update memperbarui model sesi untuk giliran berikutnya", async () => {
    let onData: ((chunk: string) => void) | undefined;
    const setDipanggil: Array<{ configId: string; value: string }> = [];
    const kirim = (pesan: Record<string, unknown>): void => {
      queueMicrotask(() => onData?.(`${JSON.stringify(pesan)}\n`));
    };
    const transport: AcpTransport = {
      write: (line: string): void => {
        const msg = JSON.parse(line) as Record<string, unknown>;
        const id = msg.id;
        if (msg.method === "initialize") {
          kirim({ jsonrpc: "2.0", id, result: { protocolVersion: 1, authMethods: [], agentCapabilities: {} } });
        } else if (msg.method === "session/new") {
          kirim({
            jsonrpc: "2.0",
            id,
            result: {
              sessionId: "s-cfg",
              configOptions: [
                {
                  id: "model",
                  category: "model",
                  type: "select",
                  currentValue: "gemini-4-neon",
                  options: [{ value: "gemini-4-neon" }, { value: "claude-sonnet-5-5" }],
                },
              ],
            },
          });
        } else if (msg.method === "session/set_config_option") {
          const params = msg.params as Record<string, unknown>;
          setDipanggil.push({ configId: String(params.configId), value: String(params.value) });
          kirim({ jsonrpc: "2.0", id, result: { configOptions: [] } });
        } else if (msg.method === "session/prompt") {
          kirim({
            jsonrpc: "2.0",
            method: "session/update",
            params: {
              sessionId: "s-cfg",
              update: {
                sessionUpdate: "config_option_update",
                configOptions: [
                  {
                    id: "model",
                    category: "model",
                    type: "select",
                    currentValue: "claude-sonnet-5-5",
                    options: [{ value: "gemini-4-neon" }, { value: "claude-sonnet-5-5" }],
                  },
                ],
              },
            },
          });
          kirim({ jsonrpc: "2.0", id, result: { stopReason: "end_turn" } });
        }
      },
      onData: (cb) => {
        onData = cb;
      },
      onExit: () => {},
      kill: () => {},
    };

    const runner = buatRunner(depsUntuk("ok", { spawnTransport: () => transport }));
    const g1 = await kumpulkan(runner, masukan());
    expect(hanya(g1, "session")[0]?.model).toBe("gemini-4-neon");

    // Setelah config_option_update di giliran 1, model sudah claude-sonnet-5-5
    // sehingga giliran 2 dengan model itu tidak perlu memanggil set_config_option.
    const g2 = await kumpulkan(
      runner,
      masukan({
        resumeSessionId: "s-cfg",
        provider: { profileId: "palsu", model: "claude-sonnet-5-5" },
      }),
    );
    expect(hanya(g2, "session")[0]?.model).toBe("claude-sonnet-5-5");
    expect(setDipanggil).toEqual([]);
  });
});

function memoryPalsu(tambahan?: Partial<RunMemory>): RunMemory {
  return {
    url: "http://127.0.0.1:4123/mcp",
    token: "tok-uji-rahasia",
    indexLine: "Ringkasan proyek: 3 catatan memory aktif.",
    call: async () => ({ text: "ok", isError: false }),
    ...tambahan,
  };
}

describe("mcpUntukAcp", () => {
  test("menyusun memory http dan MCP eksternal stdio + http saat dukungHttp=true", () => {
    const hasil = mcpUntukAcp(
      masukan({
        memory: memoryPalsu(),
        mcpServers: [
          {
            name: "db-lokal",
            transport: "stdio",
            command: "bun",
            args: ["db-mcp.ts"],
            env: { DB_PATH: "/tmp/a.db", MODE: "ro" },
          },
          {
            name: "docs-http",
            transport: "http",
            url: "http://127.0.0.1:5000/mcp",
            headers: { "X-Api": "abc" },
          },
        ],
      }),
      true,
    );

    expect(hasil).toEqual([
      {
        type: "http",
        name: "jejak-memory",
        url: "http://127.0.0.1:4123/mcp",
        headers: [{ name: "Authorization", value: "Bearer tok-uji-rahasia" }],
      },
      {
        name: "db-lokal",
        command: "bun",
        args: ["db-mcp.ts"],
        env: [
          { name: "DB_PATH", value: "/tmp/a.db" },
          { name: "MODE", value: "ro" },
        ],
      },
      {
        type: "http",
        name: "docs-http",
        url: "http://127.0.0.1:5000/mcp",
        headers: [{ name: "X-Api", value: "abc" }],
      },
    ]);
  });

  test("dukungHttp=false melewati memory http dan eksternal http, tetapi tetap menyertakan stdio", () => {
    const hasil = mcpUntukAcp(
      masukan({
        memory: memoryPalsu(),
        mcpServers: [
          {
            name: "alat-stdio",
            transport: "stdio",
            command: "node",
            args: ["tool.js"],
            env: {},
          },
          {
            name: "alat-http",
            transport: "http",
            url: "http://127.0.0.1:5000/mcp",
            headers: {},
          },
        ],
      }),
      false,
    );

    expect(hasil).toEqual([
      {
        name: "alat-stdio",
        command: "node",
        args: ["tool.js"],
        env: [],
      },
    ]);
  });

  test("noTools=true mengembalikan array kosong", () => {
    const hasil = mcpUntukAcp(
      masukan({
        noTools: true,
        memory: memoryPalsu(),
        mcpServers: [
          { name: "alat", transport: "stdio", command: "bun", args: [], env: {} },
        ],
      }),
      true,
    );
    expect(hasil).toEqual([]);
  });

  test("melewati nama cadangan jejak-memory dan nama duplikat (pertama menang)", () => {
    const hasil = mcpUntukAcp(
      masukan({
        mcpServers: [
          {
            name: "jejak-memory",
            transport: "stdio",
            command: "palsu",
            args: [],
            env: {},
          },
          {
            name: "kembar",
            transport: "stdio",
            command: "pertama",
            args: ["1"],
            env: {},
          },
          {
            name: "kembar",
            transport: "stdio",
            command: "kedua",
            args: ["2"],
            env: {},
          },
        ],
      }),
      true,
    );

    expect(hasil).toEqual([
      {
        name: "kembar",
        command: "pertama",
        args: ["1"],
        env: [],
      },
    ]);
  });
});

describe("appendUntukAcp", () => {
  test("menyertakan cwd, memory, workspace, mode plan, dan membersihkan karakter kontrol", () => {
    const teks = appendUntukAcp(
      masukan({
        cwd: "/tmp/proyek\nbaris",
        memory: memoryPalsu({ indexLine: "Indeks:\t2 berkas\naktif" }),
        workspace: {
          name: "inti\rws",
          repos: [
            { name: "api", kind: "git", path: "/tmp/api" },
            { name: "web", kind: "git", path: "/tmp/web" },
          ],
          additionalDirectories: ["/tmp/api", "/tmp/web"],
        },
        permissionMode: "plan",
      }),
    );

    expect(teks).not.toMatch(/[\u0000-\u001f\u007f-\u009f]/);
    expect(teks).toContain(
      "Folder kerja sesi ini adalah /tmp/proyek baris. Semua path relatif merujuk ke folder itu.",
    );
    expect(teks).toContain("Indeks: 2 berkas aktif");
    expect(teks).toContain(
      'Tool memory, catatan laporan (report_note), dan tool Jejak lain tersedia lewat server MCP "jejak-memory"; panggil lewat call_mcp_tool.',
    );
    expect(teks).toContain(
      'Sesi ini bagian dari workspace "inti ws" dengan repo: api (git) di /tmp/api, web (git) di /tmp/web; folder kerja utama tetap /tmp/proyek baris.',
    );
    expect(teks).toContain(
      "Mode rencana: jangan mengubah berkas atau menjalankan perintah yang mengubah sistem; susun rencana lalu minta persetujuan.",
    );
    expect(teks.endsWith("Antarmuka ini adalah Jejak; balas dalam bahasa yang dipakai pengguna.")).toBe(
      true,
    );
  });

  test("tanpa memory/workspace/plan hanya memuat cwd dan penutup Jejak", () => {
    const teks = appendUntukAcp(masukan({ cwd: "/tmp/sederhana" }));
    expect(teks).toBe(
      "Folder kerja sesi ini adalah /tmp/sederhana. Semua path relatif merujuk ke folder itu. Antarmuka ini adalah Jejak; balas dalam bahasa yang dipakai pengguna.",
    );
  });
});

describe("AcpRunner MCP dan system prompt append", () => {
  const teksDari = (events: AgentEvent[]): string =>
    hanya(events, "text")
      .map((e) => e.text)
      .join("");

  test("mode agy-mcp meneruskan jejak-memory, MCP eksternal, append, dan header auth tanpa membocorkan token", async () => {
    const runner = buatRunner(depsUntuk("agy-mcp"));
    const events = await kumpulkan(
      runner,
      masukan({
        memory: memoryPalsu({ token: "TOKEN_RAHASIA_TIDAK_BOLEH_BOCOR" }),
        mcpServers: [
          { name: "ext-stdio", transport: "stdio", command: "bun", args: ["a.ts"], env: {} },
          {
            name: "ext-http",
            transport: "http",
            url: "http://127.0.0.1:4999/mcp",
            headers: {},
          },
        ],
      }),
    );

    const teks = teksDari(events);
    expect(teks).toContain("mcp:jejak-memory,ext-stdio,ext-http");
    expect(teks).toContain("append:ya");
    expect(teks).toContain("auth:ada");
    expect(teks).not.toContain("TOKEN_RAHASIA_TIDAK_BOLEH_BOCOR");
  });

  test("mode agy-tanpa-append menyisipkan append di depan prompt pertama saja, tidak di giliran kedua", async () => {
    const runner = buatRunner(depsUntuk("agy-tanpa-append"));
    const inputPertama = masukan({
      prompt: "tolong cek berkas",
    });
    const g1 = await kumpulkan(runner, inputPertama);
    const sid = hanya(g1, "session")[0]?.sessionId;
    expect(sid).toBeDefined();

    const appendHarapan = appendUntukAcp(inputPertama);
    expect(teksDari(g1)).toBe(`prompt:${appendHarapan}\n\ntolong cek berkas`);

    const g2 = await kumpulkan(
      runner,
      masukan({
        resumeSessionId: sid,
        prompt: "lanjut langkah berikutnya",
      }),
    );
    expect(teksDari(g2)).toBe("prompt:lanjut langkah berikutnya");
  });
});

describe("AcpRunner resume dan load sesi antar proses", () => {
  const teksDari = (events: AgentEvent[]): string =>
    hanya(events, "text")
      .map((e) => e.text)
      .join("");

  test("release lalu giliran dengan id lama pada agy-resume melanjutkan sesi lewat session/resume", async () => {
    const statePath = buatPathState();
    const runner = buatRunner({
      env: { FAKE_ACP_MODE: "agy-resume", FAKE_ACP_STATE: statePath },
    });

    const g1 = await kumpulkan(runner, masukan({ prompt: "pertama" }));
    const sid = hanya(g1, "session")[0]?.sessionId;
    expect(sid).toBeDefined();
    expect(teksDari(g1)).toBe("riwayat:0");

    runner.release(sid ?? "");

    const g2 = await kumpulkan(
      runner,
      masukan({
        resumeSessionId: sid,
        prompt: "kedua",
        provider: { profileId: "palsu", model: "claude-sonnet-5-5" },
        effort: "max",
      }),
    );
    expect(hanya(g2, "session")[0]?.sessionId).toBe(sid);
    expect(hanya(g2, "session")[0]?.model).toBe("claude-sonnet-5-5");
    expect(hanya(g2, "notice")).toContainEqual({
      type: "notice",
      text: "Melanjutkan sesi agent sebelumnya.",
      level: "info",
    });
    expect(teksDari(g2)).toBe("riwayat:1");

    const state = JSON.parse(readFileSync(statePath, "utf8")) as { panggilan: string[] };
    expect(state.panggilan).toEqual(["session/new", "session/resume"]);
  });

  test("mode agy-load-saja memakai session/load dan menyaring replay LAMA dari timeline", async () => {
    const statePath = buatPathState();
    const runner = buatRunner({
      env: { FAKE_ACP_MODE: "agy-load-saja", FAKE_ACP_STATE: statePath },
    });

    const g1 = await kumpulkan(runner, masukan({ prompt: "pertama" }));
    const sid = hanya(g1, "session")[0]?.sessionId;
    expect(sid).toBeDefined();
    expect(teksDari(g1)).toBe("riwayat:0");

    runner.release(sid ?? "");

    const g2 = await kumpulkan(runner, masukan({ resumeSessionId: sid, prompt: "kedua" }));
    expect(hanya(g2, "session")[0]?.sessionId).toBe(sid);
    expect(hanya(g2, "notice")).toContainEqual({
      type: "notice",
      text: "Melanjutkan sesi agent sebelumnya.",
      level: "info",
    });
    expect(teksDari(g2)).toBe("riwayat:1");
    expect(JSON.stringify(g2)).not.toContain("LAMA");

    const state = JSON.parse(readFileSync(statePath, "utf8")) as { panggilan: string[] };
    expect(state.panggilan).toEqual(["session/new", "session/load"]);
  });

  test("resume id tak dikenal jatuh ke sesi baru dengan notice warn lama dan sid baru", async () => {
    const statePath = buatPathState();
    const runner = buatRunner({
      env: { FAKE_ACP_MODE: "agy-resume", FAKE_ACP_STATE: statePath },
    });

    const events = await kumpulkan(
      runner,
      masukan({ resumeSessionId: "s-tidak-ada", prompt: "halo lagi" }),
    );
    const sidBaru = hanya(events, "session")[0]?.sessionId;
    expect(sidBaru).toBeDefined();
    expect(sidBaru).not.toBe("s-tidak-ada");
    expect(hanya(events, "notice")).toContainEqual({
      type: "notice",
      text: "Sesi agent sebelumnya sudah berhenti; konteks percakapan dimulai ulang.",
      level: "warn",
    });
    expect(teksDari(events)).toBe("riwayat:0");
  });

  test("resume mengirim mcpServers yang sama dengan sesi baru tanpa menggema token", async () => {
    const statePath = buatPathState();
    const runner = buatRunner({
      env: { FAKE_ACP_MODE: "agy-resume", FAKE_ACP_STATE: statePath },
    });
    const tokenRahasia = "TOKEN_RESUME_RAHASIA_999";
    const opsiInput: Partial<RunInput> = {
      memory: memoryPalsu({ token: tokenRahasia }),
      mcpServers: [
        { name: "ext-stdio", transport: "stdio", command: "bun", args: ["a.ts"], env: {} },
        {
          name: "ext-http",
          transport: "http",
          url: "http://127.0.0.1:4999/mcp",
          headers: {},
        },
      ],
    };

    const g1 = await kumpulkan(runner, masukan({ ...opsiInput, prompt: "awal" }));
    const sid = hanya(g1, "session")[0]?.sessionId ?? "";
    expect(sid).not.toBe("");
    runner.release(sid);

    const g2 = await kumpulkan(
      runner,
      masukan({ ...opsiInput, resumeSessionId: sid, prompt: "lanjut" }),
    );
    expect(hanya(g2, "session")[0]?.sessionId).toBe(sid);

    const mentahState = readFileSync(statePath, "utf8");
    expect(mentahState).not.toContain(tokenRahasia);
    expect(JSON.stringify(g1)).not.toContain(tokenRahasia);
    expect(JSON.stringify(g2)).not.toContain(tokenRahasia);

    const state = JSON.parse(mentahState) as {
      sesi: Record<
        string,
        {
          mcpNew?: Array<{ name: string; type: string; target: string; hasAuth: boolean }>;
          mcpResume?: Array<{ name: string; type: string; target: string; hasAuth: boolean }>;
        }
      >;
    };
    const entri = state.sesi[sid];
    expect(entri?.mcpNew).toEqual([
      { name: "jejak-memory", type: "http", target: "http://127.0.0.1:4123/mcp", hasAuth: true },
      { name: "ext-stdio", type: "stdio", target: "bun a.ts", hasAuth: false },
      { name: "ext-http", type: "http", target: "http://127.0.0.1:4999/mcp", hasAuth: false },
    ]);
    expect(entri?.mcpResume).toEqual(entri?.mcpNew);
  });

  test("needsAuth saat session/resume melempar galat login tanpa jatuh ke session/new", async () => {
    const metode: string[] = [];
    let ditutup = 0;
    const buatTransport = (): AcpTransport => {
      let onData: ((chunk: string) => void) | undefined;
      const kirim = (pesan: Record<string, unknown>): void => {
        queueMicrotask(() => onData?.(`${JSON.stringify(pesan)}\n`));
      };
      return {
        write: (line: string): void => {
          const msg = JSON.parse(line) as Record<string, unknown>;
          const id = msg.id;
          const method = String(msg.method ?? "");
          metode.push(method);
          if (method === "initialize") {
            kirim({
              jsonrpc: "2.0",
              id,
              result: {
                protocolVersion: 1,
                authMethods: [],
                agentCapabilities: { loadSession: true, sessionCapabilities: { resume: {} } },
              },
            });
          } else if (method === "session/resume") {
            kirim({
              jsonrpc: "2.0",
              id,
              error: { code: -32000, message: "Authentication required" },
            });
          }
        },
        onData: (cb) => {
          onData = cb;
        },
        onExit: () => {},
        kill: () => {
          ditutup += 1;
        },
      };
    };

    const runner = buatRunner({ spawnTransport: buatTransport });
    const events = await kumpulkan(runner, masukan({ resumeSessionId: "s-auth" }));

    expect(hanya(events, "error")[0]?.message).toContain(DEF.loginHint);
    expect(hanya(events, "result")).toHaveLength(0);
    expect(metode).toEqual(["initialize", "session/resume"]);
    expect(ditutup).toBe(1);
  });

  test("gagal session/resume jatuh ke session/load tanpa menyisipkan append di depan prompt", async () => {
    const promptDiterima: string[] = [];
    const buatTransport = (): AcpTransport => {
      let onData: ((chunk: string) => void) | undefined;
      const kirim = (pesan: Record<string, unknown>): void => {
        queueMicrotask(() => onData?.(`${JSON.stringify(pesan)}\n`));
      };
      return {
        write: (line: string): void => {
          const msg = JSON.parse(line) as Record<string, unknown>;
          const id = msg.id;
          const method = String(msg.method ?? "");
          if (method === "initialize") {
            kirim({
              jsonrpc: "2.0",
              id,
              result: {
                protocolVersion: 1,
                authMethods: [],
                agentCapabilities: { loadSession: true, sessionCapabilities: { resume: {} } },
              },
            });
          } else if (method === "session/resume") {
            kirim({
              jsonrpc: "2.0",
              id,
              error: { code: -32603, message: "resume gagal sementara" },
            });
          } else if (method === "session/load") {
            kirim({
              jsonrpc: "2.0",
              method: "session/update",
              params: {
                sessionId: "s-cadangan",
                update: {
                  sessionUpdate: "agent_message_chunk",
                  content: { type: "text", text: "LAMA" },
                },
              },
            });
            kirim({ jsonrpc: "2.0", id, result: {} });
          } else if (method === "session/prompt") {
            const params = msg.params as { prompt?: Array<{ text?: string }> };
            promptDiterima.push(params.prompt?.map((p) => p.text ?? "").join("") ?? "");
            kirim({
              jsonrpc: "2.0",
              method: "session/update",
              params: {
                sessionId: "s-cadangan",
                update: {
                  sessionUpdate: "agent_message_chunk",
                  content: { type: "text", text: "ok-load" },
                },
              },
            });
            kirim({ jsonrpc: "2.0", id, result: { stopReason: "end_turn" } });
          }
        },
        onData: (cb) => {
          onData = cb;
        },
        onExit: () => {},
        kill: () => {},
      };
    };

    const runner = buatRunner({ spawnTransport: buatTransport });
    const events = await kumpulkan(
      runner,
      masukan({ resumeSessionId: "s-cadangan", prompt: "lanjut saja" }),
    );

    expect(hanya(events, "session")[0]?.sessionId).toBe("s-cadangan");
    expect(hanya(events, "notice")).toContainEqual({
      type: "notice",
      text: "Melanjutkan sesi agent sebelumnya.",
      level: "info",
    });
    expect(teksDari(events)).toBe("ok-load");
    expect(JSON.stringify(events)).not.toContain("LAMA");
    expect(promptDiterima).toEqual(["lanjut saja"]);
  });
});

describe("AcpRunner penjaga rahasia", () => {
  const teksDari = (events: AgentEvent[]): string =>
    hanya(events, "text")
      .map((e) => e.text)
      .join("");

  const INFO_BACA_EKSTERNAL =
    "Agent eksternal dapat membaca berkas tanpa kartu izin; penjaga rahasia Jejak hanya menahan perintah dan penulisan berkas.";

  const guardEnv: NonNullable<RunInput["secretGuard"]> = ({ toolInput }) => {
    const teks = JSON.stringify(toolInput ?? {});
    if (teks.includes(".env")) {
      return { reason: "Berkas .env diblokir kebijakan rahasia.", rule: ".env" };
    }
    return undefined;
  };

  test("agy-rahasia: (a) & (b) ditolak tanpa handler, (d) lewat handler, notice baca (c) & info sesi baru muncul sekali", async () => {
    const runner = buatRunner(depsUntuk("agy-rahasia"));
    const diterima: PermissionRequest[] = [];
    const cwd = process.cwd();

    const g1 = await kumpulkan(
      runner,
      masukan({
        cwd,
        secretGuard: guardEnv,
        requestPermission: async (req) => {
          diterima.push(req);
          return { behavior: "allow" };
        },
      }),
    );

    expect(teksDari(g1)).toBe("a:tidak|b:tidak|d:ya-sekali");
    expect(diterima).toEqual([{ toolUseId: "call_d", name: "Bash", input: { command: "ls" } }]);

    const notices = hanya(g1, "notice");
    const noticeInfo = notices.filter((n) => n.level === "info" && n.text === INFO_BACA_EKSTERNAL);
    expect(noticeInfo).toHaveLength(1);

    const noticeTolak = notices.filter(
      (n) => n.level === "warn" && n.text.startsWith("Akses berkas rahasia ditolak: "),
    );
    expect(noticeTolak).toHaveLength(2);
    expect(noticeTolak[0]?.text).toBe(
      "Akses berkas rahasia ditolak: Berkas .env diblokir kebijakan rahasia.",
    );

    const noticeBaca = notices.filter(
      (n) =>
        n.level === "warn" &&
        n.text ===
          `Agent membaca berkas rahasia tanpa kartu izin (${cwd}/.env); Jejak tidak dapat memblokir baca pada agent eksternal.`,
    );
    expect(noticeBaca).toHaveLength(1);

    // Giliran kedua (proses hidup): notice info sesi baru tidak muncul lagi.
    const sid = hanya(g1, "session")[0]?.sessionId;
    expect(sid).toBeDefined();
    const g2 = await kumpulkan(
      runner,
      masukan({
        cwd,
        resumeSessionId: sid,
        secretGuard: guardEnv,
        requestPermission: IZINKAN,
      }),
    );
    expect(hanya(g2, "notice").filter((n) => n.text === INFO_BACA_EKSTERNAL)).toHaveLength(0);
    expect(
      hanya(g2, "notice").filter((n) => n.text.includes("Agent membaca berkas rahasia tanpa kartu izin")),
    ).toHaveLength(1);
  });

  test("mode acceptEdits tetap menolak edit ke berkas rahasia (b) tanpa memanggil handler", async () => {
    const runner = buatRunner(depsUntuk("agy-rahasia"));
    const diterima: PermissionRequest[] = [];

    const events = await kumpulkan(
      runner,
      masukan({
        permissionMode: "acceptEdits",
        secretGuard: guardEnv,
        requestPermission: async (req) => {
          diterima.push(req);
          return { behavior: "allow" };
        },
      }),
    );

    expect(teksDari(events)).toBe("a:tidak|b:tidak|d:ya-sekali");
    expect(diterima).toEqual([{ toolUseId: "call_d", name: "Bash", input: { command: "ls" } }]);
    expect(
      hanya(events, "notice").filter(
        (n) => n.level === "warn" && n.text.startsWith("Akses berkas rahasia ditolak: "),
      ),
    ).toHaveLength(2);
  });

  test("mode bypass tetap menolak perintah dan edit ke berkas rahasia", async () => {
    const runner = buatRunner(depsUntuk("agy-rahasia"));
    const diterima: PermissionRequest[] = [];
    const events = await kumpulkan(
      runner,
      masukan({
        permissionMode: "bypassPermissions",
        secretGuard: guardEnv,
        requestPermission: async (req) => {
          diterima.push(req);
          return { behavior: "allow" };
        },
      }),
    );
    expect(teksDari(events)).toBe("a:tidak|b:tidak|d:ya-sekali");
    expect(diterima).toEqual([]);
  });

  test("tanpa secretGuard: perilaku lama (semua izin lewat handler/acceptEdits, tanpa notice rahasia)", async () => {
    const runner = buatRunner(depsUntuk("agy-rahasia"));
    const diterima: PermissionRequest[] = [];

    const events = await kumpulkan(
      runner,
      masukan({
        requestPermission: async (req) => {
          diterima.push(req);
          return { behavior: "allow" };
        },
      }),
    );

    expect(teksDari(events)).toBe("a:ya-sekali|b:ya-sekali|d:ya-sekali");
    expect(diterima.map((r) => r.toolUseId)).toEqual(["call_a", "call_b", "call_d"]);
    expect(hanya(events, "notice")).toEqual([]);

    const runnerAccept = buatRunner(depsUntuk("agy-rahasia"));
    const diterimaAccept: PermissionRequest[] = [];
    const eventsAccept = await kumpulkan(
      runnerAccept,
      masukan({
        permissionMode: "acceptEdits",
        requestPermission: async (req) => {
          diterimaAccept.push(req);
          return { behavior: "allow" };
        },
      }),
    );
    expect(teksDari(eventsAccept)).toBe("a:ya-sekali|b:ya-sekali|d:ya-sekali");
    expect(diterimaAccept.map((r) => r.toolUseId)).toEqual(["call_a", "call_d"]);
    expect(hanya(eventsAccept, "notice")).toEqual([]);
  });

  test("galat dari secretGuard dianggap tidak diblokir dan tidak menggagalkan giliran", async () => {
    const runner = buatRunner(depsUntuk("agy-rahasia"));
    const diterima: PermissionRequest[] = [];

    const events = await kumpulkan(
      runner,
      masukan({
        secretGuard: () => {
          throw new Error("guard rusak");
        },
        requestPermission: async (req) => {
          diterima.push(req);
          return { behavior: "allow" };
        },
      }),
    );

    expect(hanya(events, "result")[0]?.ok).toBe(true);
    expect(teksDari(events)).toBe("a:ya-sekali|b:ya-sekali|d:ya-sekali");
    expect(diterima.map((r) => r.toolUseId)).toEqual(["call_a", "call_b", "call_d"]);
    expect(hanya(events, "notice").filter((n) => n.level === "warn")).toEqual([]);
  });

  test("verdict reason dipotong 300 karakter, cadangan reject_always/cancelled, dan baca sama dide-duplikasi per giliran", async () => {
    let onData: ((chunk: string) => void) | undefined;
    const hasilIzin: Array<unknown> = [];
    let reqId = 500;
    let promptId: unknown;
    const kirim = (pesan: Record<string, unknown>): void => {
      queueMicrotask(() => onData?.(`${JSON.stringify(pesan)}\n`));
    };
    const transport: AcpTransport = {
      write: (line: string): void => {
        const msg = JSON.parse(line) as Record<string, unknown>;
        if (typeof msg.method === "string") {
          const id = msg.id;
          if (msg.method === "initialize") {
            kirim({ jsonrpc: "2.0", id, result: { protocolVersion: 1, authMethods: [], agentCapabilities: {} } });
          } else if (msg.method === "session/new") {
            kirim({ jsonrpc: "2.0", id, result: { sessionId: "s-edge", configOptions: [] } });
          } else if (msg.method === "session/prompt") {
            promptId = id;
            // Baca path rahasia yang sama dua kali + path rahasia lain sekali.
            kirim({
              jsonrpc: "2.0",
              method: "session/update",
              params: {
                sessionId: "s-edge",
                update: {
                  sessionUpdate: "tool_call",
                  toolCallId: "r1",
                  name: "read_file",
                  kind: "read",
                  rawInput: { Path: "/tmp/.env" },
                },
              },
            });
            kirim({
              jsonrpc: "2.0",
              method: "session/update",
              params: {
                sessionId: "s-edge",
                update: {
                  sessionUpdate: "tool_call",
                  toolCallId: "r2",
                  name: "read_file",
                  kind: "read",
                  rawInput: { Path: "/tmp/.env" },
                },
              },
            });
            kirim({
              jsonrpc: "2.0",
              method: "session/update",
              params: {
                sessionId: "s-edge",
                update: {
                  sessionUpdate: "tool_call",
                  toolCallId: "r3",
                  name: "read_file",
                  kind: "read",
                  rawInput: { Path: "/tmp/.env.local" },
                },
              },
            });
            // Izin 1: hanya punya reject_always.
            kirim({
              jsonrpc: "2.0",
              id: (reqId += 1),
              method: "session/request_permission",
              params: {
                sessionId: "s-edge",
                toolCall: {
                  toolCallId: "p1",
                  name: "run_command",
                  kind: "execute",
                  rawInput: { CommandLine: "cat .env" },
                },
                options: [
                  { optionId: "ya", name: "Ya", kind: "allow_once" },
                  { optionId: "tolak-selalu", name: "Tolak selalu", kind: "reject_always" },
                ],
              },
            });
          }
          return;
        }
        // Balasan klien atas request_permission.
        hasilIzin.push((msg.result as Record<string, unknown> | undefined)?.outcome);
        if (hasilIzin.length === 1) {
          // Izin 2: tidak punya opsi reject sama sekali -> harus "cancelled".
          kirim({
            jsonrpc: "2.0",
            id: (reqId += 1),
            method: "session/request_permission",
            params: {
              sessionId: "s-edge",
              toolCall: {
                toolCallId: "p2",
                name: "run_command",
                kind: "execute",
                rawInput: { CommandLine: "cat .env" },
              },
              options: [{ optionId: "ya", name: "Ya", kind: "allow_once" }],
            },
          });
        } else {
          kirim({ jsonrpc: "2.0", id: promptId, result: { stopReason: "end_turn" } });
        }
      },
      onData: (cb) => {
        onData = cb;
      },
      onExit: () => {},
      kill: () => {},
    };

    const alasanPanjang = `alasan token=RAHASIA_BESAR ${"x".repeat(400)}`;
    const runner = buatRunner({ spawnTransport: () => transport });
    const events = await kumpulkan(
      runner,
      masukan({
        secretGuard: () => ({ reason: alasanPanjang, rule: ".env" }),
        requestPermission: IZINKAN,
      }),
    );

    expect(hasilIzin).toEqual([
      { outcome: "selected", optionId: "tolak-selalu" },
      { outcome: "cancelled" },
    ]);

    const noticeTolak = hanya(events, "notice").filter((n) =>
      n.text.startsWith("Akses berkas rahasia ditolak: "),
    );
    expect(noticeTolak).toHaveLength(2);
    const isiAlasan = noticeTolak[0]?.text.slice("Akses berkas rahasia ditolak: ".length) ?? "";
    expect(isiAlasan.length).toBeLessThanOrEqual(300);
    expect(isiAlasan).not.toContain("RAHASIA_BESAR");

    const noticeBaca = hanya(events, "notice").filter((n) =>
      n.text.startsWith("Agent membaca berkas rahasia tanpa kartu izin ("),
    );
    expect(noticeBaca.map((n) => n.text)).toEqual([
      "Agent membaca berkas rahasia tanpa kartu izin (/tmp/.env); Jejak tidak dapat memblokir baca pada agent eksternal.",
      "Agent membaca berkas rahasia tanpa kartu izin (/tmp/.env.local); Jejak tidak dapat memblokir baca pada agent eksternal.",
    ]);
  });

  test("resume antar proses dengan secretGuard tidak memunculkan lagi notice info sesi baru", async () => {
    const statePath = buatPathState();
    const runner = buatRunner({
      env: { FAKE_ACP_MODE: "agy-resume", FAKE_ACP_STATE: statePath },
    });

    const g1 = await kumpulkan(runner, masukan({ secretGuard: guardEnv, prompt: "awal" }));
    const sid = hanya(g1, "session")[0]?.sessionId ?? "";
    expect(hanya(g1, "notice").filter((n) => n.text === INFO_BACA_EKSTERNAL)).toHaveLength(1);

    runner.release(sid);

    const g2 = await kumpulkan(
      runner,
      masukan({ resumeSessionId: sid, secretGuard: guardEnv, prompt: "lanjut" }),
    );
    expect(hanya(g2, "notice").filter((n) => n.text === INFO_BACA_EKSTERNAL)).toHaveLength(0);
  });
});

describe("labelModelAcp", () => {
  test("mengambil nama model dari configOptions, tanpa nama hasilnya undefined", () => {
    const opsi = [
      { id: "model", type: "select", options: [{ value: "a", name: "Model A" }, { value: "b" }] },
    ];
    expect(labelModelAcp(opsi, "a")).toBe("Model A");
    expect(labelModelAcp(opsi, "b")).toBeUndefined();
    expect(labelModelAcp(opsi, "c")).toBeUndefined();
  });
});
