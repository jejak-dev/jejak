import { afterEach, describe, expect, test } from "bun:test";
import {
  AcpClient,
  AcpError,
  spawnTransport,
  type AcpMcpServer,
  type AcpTransport,
  type AcpUpdate,
  type PermissionRequest,
} from "../src/server/acp/acp-client";

const FIXTURE = "tests/fixtures/fake-acp-server.ts";

/** Proses anak yang dibuka tes; ditutup di afterEach agar tak ada yatim. */
const terbuka: AcpClient[] = [];

function buat(mode: string, opts?: ConstructorParameters<typeof AcpClient>[1]): AcpClient {
  const transport = spawnTransport(["bun", FIXTURE], process.cwd(), { FAKE_ACP_MODE: mode });
  const client = new AcpClient(transport, opts);
  terbuka.push(client);
  return client;
}

afterEach(() => {
  for (const client of terbuka.splice(0, terbuka.length)) client.close();
});

describe("AcpClient dengan agent palsu", () => {
  test("alur ok: initialize, newSession, prompt, update, dan izin sampai ke agent", async () => {
    const update: AcpUpdate[] = [];
    const diminta: PermissionRequest[] = [];
    const client = buat("ok", {
      onUpdate: (u) => update.push(u),
      onPermission: async (params) => {
        diminta.push(params);
        return { optionId: "allow-once" };
      },
    });

    const init = await client.initialize();
    expect(init.protocolVersion).toBe(1);
    expect(init.authMethods).toEqual([{ id: "oauth-personal", name: "Google" }]);
    expect(typeof init.agentCapabilities).toBe("object");

    const sesi = await client.newSession(process.cwd());
    expect(sesi.sessionId).toBe("s1");

    const hasil = await client.prompt(sesi.sessionId, "halo");
    expect(hasil.stopReason).toBe("end_turn:allow-once");
    expect(update.some((u) => u.kind === "agent_message_chunk")).toBe(true);
    expect(update[0]?.sessionId).toBe("s1");
    expect(diminta).toHaveLength(1);
    expect(diminta[0]?.options.map((o) => o.optionId)).toEqual(["allow-once", "reject-once"]);
  });

  test("tanpa onPermission agent menerima outcome cancelled", async () => {
    const client = buat("ok");
    await client.initialize();
    const sesi = await client.newSession(process.cwd());
    const hasil = await client.prompt(sesi.sessionId, "halo");
    expect(hasil.stopReason).toBe("cancelled");
  });

  test("mode auth: AcpError -32000 dengan needsAuth", async () => {
    const client = buat("auth");
    await client.initialize();
    let galat: unknown;
    try {
      await client.newSession(process.cwd());
    } catch (error) {
      galat = error;
    }
    expect(galat).toBeInstanceOf(AcpError);
    const acpError = galat as AcpError;
    expect(acpError.code).toBe(-32000);
    expect(acpError.needsAuth).toBe(true);
  });

  test("mode noisy: log non-JSON tidak menghalangi initialize", async () => {
    const client = buat("noisy");
    const init = await client.initialize();
    expect(init.authMethods[0]?.id).toBe("oauth-personal");
  });

  test("mode slow: batas waktu menolak request dengan pesan jelas", async () => {
    const client = buat("slow", { requestTimeoutMs: 200 });
    await client.initialize();
    const mulai = Date.now();
    let galat: unknown;
    try {
      await client.newSession(process.cwd());
    } catch (error) {
      galat = error;
    }
    expect(Date.now() - mulai).toBeLessThan(2000);
    expect(galat).toBeInstanceOf(Error);
    expect((galat as Error).message).toContain("batas waktu");
  });

  test("mode exit: request tertunda ditolak dan onExit menerima kode 3", async () => {
    let kodeKeluar: number | null | undefined;
    const client = buat("exit", {
      onExit: (code) => {
        kodeKeluar = code;
      },
    });
    await client.initialize();
    let galat: unknown;
    try {
      await client.newSession(process.cwd());
    } catch (error) {
      galat = error;
    }
    expect(galat).toBeInstanceOf(Error);
    expect((galat as Error).message).toContain("3");
    expect(kodeKeluar).toBe(3);
  });

  test("mode unknown-method: agent menerima error -32601", async () => {
    const client = buat("unknown-method");
    await client.initialize();
    const sesi = await client.newSession(process.cwd());
    const hasil = await client.prompt(sesi.sessionId, "halo");
    expect(hasil.stopReason).toBe("end_turn:-32601");
  });
});

describe("AcpClient.close", () => {
  test("dipanggil dua kali tidak melempar dan menolak request tertunda", async () => {
    const client = buat("slow", { requestTimeoutMs: 30_000 });
    await client.initialize();
    const tertunda = client.newSession(process.cwd());
    client.close();
    expect(() => client.close()).not.toThrow();
    let galat: unknown;
    try {
      await tertunda;
    } catch (error) {
      galat = error;
    }
    expect(galat).toBeInstanceOf(Error);
  });
});

describe("spawnTransport", () => {
  test("perintah tidak ada memanggil onExit non-nol tanpa crash", async () => {
    const transport = spawnTransport(["jejak-perintah-yang-tidak-ada-xyz"], process.cwd());
    const kode = await new Promise<number | null>((resolve) => transport.onExit(resolve));
    expect(kode).not.toBeNull();
    expect(kode).not.toBe(0);
    expect(() => transport.kill()).not.toThrow();
  });

  test("perintah kosong melempar Error", () => {
    expect(() => spawnTransport([], process.cwd())).toThrow();
  });
});

/** Transport di memori: tanpa proses, untuk memeriksa bentuk pesan. */
function transportPalsu(): {
  transport: AcpTransport;
  ditulis: string[];
  kirim: (chunk: string) => void;
} {
  const ditulis: string[] = [];
  const dataHandlers: Array<(chunk: string) => void> = [];
  return {
    ditulis,
    kirim: (chunk) => {
      for (const handler of dataHandlers) handler(chunk);
    },
    transport: {
      write: (line) => {
        ditulis.push(line);
      },
      onData: (cb) => {
        dataHandlers.push(cb);
      },
      onExit: () => {},
      kill: () => {},
    },
  };
}

describe("AcpClient dengan transport palsu", () => {
  test("cancel menulis tepat satu baris JSON tanpa field id", () => {
    const { transport, ditulis } = transportPalsu();
    const client = new AcpClient(transport);
    client.cancel("s1");
    expect(ditulis).toHaveLength(1);
    const pesan = JSON.parse(ditulis[0] ?? "") as Record<string, unknown>;
    expect(pesan.method).toBe("session/cancel");
    expect(pesan.params).toEqual({ sessionId: "s1" });
    expect("id" in pesan).toBe(false);
    client.close();
  });

  test("galat di onUpdate tidak menghentikan pembacaan pesan berikutnya", async () => {
    const { transport, kirim } = transportPalsu();
    const client = new AcpClient(transport, {
      onUpdate: () => {
        throw new Error("callback rusak");
      },
    });
    const hasil = client.prompt("s1", "halo");
    kirim(
      '{"jsonrpc":"2.0","method":"session/update","params":{"sessionId":"s1","update":{"sessionUpdate":"agent_message_chunk"}}}\n',
    );
    kirim('{"jsonrpc":"2.0","id":1,"result":{"stopReason":"end_turn"}}\n');
    expect(await hasil).toEqual({ stopReason: "end_turn" });
    client.close();
  });

  test("prompt mem-parse usage angka yang ada dan mengabaikan field lain", async () => {
    const { transport, kirim } = transportPalsu();
    const client = new AcpClient(transport);
    const hasil = client.prompt("s1", "halo");
    kirim(
      `${JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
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
      })}\n`,
    );
    expect(await hasil).toEqual({
      stopReason: "end_turn",
      usage: {
        inputTokens: 14800,
        outputTokens: 801,
        cachedReadTokens: 15982,
        cachedWriteTokens: 0,
      },
    });
    client.close();
  });

  test("setConfigOption mengembalikan configOptions terbaru atau [] bila tak ada", async () => {
    const { transport, kirim } = transportPalsu();
    const client = new AcpClient(transport);

    const p1 = client.setConfigOption("s1", "model", "claude-sonnet-5-5");
    kirim(
      `${JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        result: {
          configOptions: [{ id: "model", currentValue: "claude-sonnet-5-5" }],
        },
      })}\n`,
    );
    expect(await p1).toEqual([{ id: "model", currentValue: "claude-sonnet-5-5" }]);

    const p2 = client.setConfigOption("s1", "model", "gemini-4-neon");
    kirim('{"jsonrpc":"2.0","id":2,"result":{}}\n');
    expect(await p2).toEqual([]);

    client.close();
  });

  test("capabilities sebelum dan sesudah initialize membaca mcpHttp, systemPromptAppend, resume, dan load", async () => {
    const { transport, kirim } = transportPalsu();
    const client = new AcpClient(transport);

    expect(client.capabilities()).toEqual({
      mcpHttp: false,
      systemPromptAppend: false,
      resume: false,
      load: false,
    });

    const p1 = client.initialize();
    kirim(
      `${JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        result: {
          protocolVersion: 1,
          authMethods: [],
          agentCapabilities: {
            loadSession: true,
            sessionCapabilities: { resume: {} },
            mcpCapabilities: { http: true },
            _meta: { antigravity: { systemPrompt: { append: true } } },
          },
        },
      })}\n`,
    );
    await p1;
    expect(client.capabilities()).toEqual({
      mcpHttp: true,
      systemPromptAppend: true,
      resume: true,
      load: true,
    });

    const p2 = client.initialize();
    kirim(
      `${JSON.stringify({
        jsonrpc: "2.0",
        id: 2,
        result: {
          protocolVersion: 1,
          authMethods: [],
          agentCapabilities: {
            loadSession: false,
            sessionCapabilities: { resume: true },
            mcpCapabilities: { http: false },
          },
        },
      })}\n`,
    );
    await p2;
    expect(client.capabilities()).toEqual({
      mcpHttp: false,
      systemPromptAppend: false,
      resume: false,
      load: false,
    });

    client.close();
  });

  test("resumeSession dan loadSession mengirim params lengkap dan mem-parse configOptions", async () => {
    const { transport, ditulis, kirim } = transportPalsu();
    const client = new AcpClient(transport);

    const mcpServers: AcpMcpServer[] = [
      {
        type: "http",
        name: "jejak-memory",
        url: "http://127.0.0.1:9999/mcp",
        headers: [{ name: "Authorization", value: "Bearer rahasia-uji" }],
      },
    ];

    const p1 = client.resumeSession("s-lama", "/tmp/ws", {
      mcpServers,
      systemPromptAppend: "instruksi tambahan",
    });
    kirim('{"jsonrpc":"2.0","id":1,"result":{"configOptions":[{"id":"model"}]}}\n');
    expect(await p1).toEqual({ configOptions: [{ id: "model" }] });

    const req1 = JSON.parse(ditulis[0] ?? "") as Record<string, unknown>;
    expect(req1.method).toBe("session/resume");
    expect(req1.params).toEqual({
      sessionId: "s-lama",
      cwd: "/tmp/ws",
      mcpServers,
      _meta: { antigravity: { systemPrompt: { append: "instruksi tambahan" } } },
    });

    const p2 = client.resumeSession("s-lama", "/tmp/ws");
    kirim('{"jsonrpc":"2.0","id":2,"result":{}}\n');
    expect(await p2).toEqual({ configOptions: [] });

    const req2 = JSON.parse(ditulis[1] ?? "") as Record<string, unknown>;
    expect(req2.params).toEqual({ sessionId: "s-lama", cwd: "/tmp/ws", mcpServers: [] });
    expect("_meta" in (req2.params as Record<string, unknown>)).toBe(false);

    const p3 = client.loadSession("s-lama", "/tmp/ws", {
      mcpServers,
      systemPromptAppend: "instruksi load",
    });
    kirim('{"jsonrpc":"2.0","id":3,"result":{"configOptions":[{"id":"thought_level"}]}}\n');
    expect(await p3).toEqual({ configOptions: [{ id: "thought_level" }] });

    const req3 = JSON.parse(ditulis[2] ?? "") as Record<string, unknown>;
    expect(req3.method).toBe("session/load");
    expect(req3.params).toEqual({
      sessionId: "s-lama",
      cwd: "/tmp/ws",
      mcpServers,
      _meta: { antigravity: { systemPrompt: { append: "instruksi load" } } },
    });

    const p4 = client.loadSession("s-lama", "/tmp/ws", { systemPromptAppend: "" });
    kirim('{"jsonrpc":"2.0","id":4,"result":{}}\n');
    expect(await p4).toEqual({ configOptions: [] });

    const req4 = JSON.parse(ditulis[3] ?? "") as Record<string, unknown>;
    expect(req4.params).toEqual({ sessionId: "s-lama", cwd: "/tmp/ws", mcpServers: [] });
    expect("_meta" in (req4.params as Record<string, unknown>)).toBe(false);

    client.close();
  });

  test("resumeSession dan loadSession mematuhi requestTimeoutMs", async () => {
    const { transport } = transportPalsu();
    const client = new AcpClient(transport, { requestTimeoutMs: 50 });

    await expect(client.resumeSession("s1", "/tmp/ws")).rejects.toThrow("batas waktu");
    await expect(client.loadSession("s1", "/tmp/ws")).rejects.toThrow("batas waktu");

    client.close();
  });

  test("newSession meneruskan mcpServers dan _meta hanya bila systemPromptAppend tidak kosong", async () => {
    const { transport, ditulis, kirim } = transportPalsu();
    const client = new AcpClient(transport);

    const mcpServers: AcpMcpServer[] = [
      {
        type: "http",
        name: "jejak-memory",
        url: "http://127.0.0.1:9999/mcp",
        headers: [{ name: "Authorization", value: "Bearer rahasia-uji" }],
      },
      {
        name: "alat-lokal",
        command: "bun",
        args: ["server.ts"],
        env: [{ name: "KUNCI", value: "nilai" }],
      },
    ];

    const p1 = client.newSession("/tmp/ws", {
      mcpServers,
      systemPromptAppend: "instruksi tambahan",
    });
    kirim('{"jsonrpc":"2.0","id":1,"result":{"sessionId":"s1","configOptions":[]}}\n');
    await p1;

    const req1 = JSON.parse(ditulis[0] ?? "") as Record<string, unknown>;
    expect(req1.method).toBe("session/new");
    expect(req1.params).toEqual({
      cwd: "/tmp/ws",
      mcpServers,
      _meta: { antigravity: { systemPrompt: { append: "instruksi tambahan" } } },
    });

    const p2 = client.newSession("/tmp/ws", { systemPromptAppend: "" });
    kirim('{"jsonrpc":"2.0","id":2,"result":{"sessionId":"s2","configOptions":[]}}\n');
    await p2;

    const req2 = JSON.parse(ditulis[1] ?? "") as Record<string, unknown>;
    expect(req2.params).toEqual({ cwd: "/tmp/ws", mcpServers: [] });
    expect("_meta" in (req2.params as Record<string, unknown>)).toBe(false);

    client.close();
  });

  test("galat newSession tidak menyertakan token atau header dari params", async () => {
    const transport: AcpTransport = {
      write: () => {
        throw new Error("pipe putus");
      },
      onData: () => {},
      onExit: () => {},
      kill: () => {},
    };
    const client = new AcpClient(transport);
    let galat: unknown;
    try {
      await client.newSession("/tmp/ws", {
        mcpServers: [
          {
            type: "http",
            name: "jejak-memory",
            url: "http://127.0.0.1:9999/mcp",
            headers: [{ name: "Authorization", value: "Bearer TOKEN_SUPER_RAHASIA" }],
          },
        ],
      });
    } catch (error) {
      galat = error;
    }
    expect(galat).toBeInstanceOf(Error);
    expect((galat as Error).message).not.toContain("TOKEN_SUPER_RAHASIA");
    expect((galat as Error).message).not.toContain("Authorization");
    client.close();
  });
});
