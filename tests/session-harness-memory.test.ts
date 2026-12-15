import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentRunner } from "../src/server/agent";
import type { MemoryBridge } from "../src/server/memory/memory-bridge";
import type { ProviderSelection, ResolvedProvider } from "../src/server/provider";
import { SessionManager, type HarnessRunner } from "../src/server/sessions/session-manager";
import { removeTemp } from "./helpers/temp";

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "jejak-harness-mem-"));
});

afterEach(async () => {
  await removeTemp(dir);
});

async function tungguSelesai(mgr: SessionManager, id: string): Promise<void> {
  for (let attempt = 0; attempt < 500; attempt += 1) {
    const info = mgr.get(id);
    if (info !== undefined && info.status !== "berjalan") return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error("sesi tak selesai");
}

function buatBridgePalsu(): {
  bridge: MemoryBridge;
  openCount: () => number;
  closeCount: () => number;
} {
  let opened = 0;
  let closed = 0;
  return {
    openCount: () => opened,
    closeCount: () => closed,
    bridge: {
      async open() {
        opened += 1;
        const token = `tok-${opened}`;
        return {
          memory: {
            url: "http://127.0.0.1:4321/mcp",
            token,
            indexLine: `memory-${opened}`,
            call: async () => ({ text: "ok", isError: false }),
          },
          close() {
            closed += 1;
          },
        };
      },
    },
  };
}

function buatRunnerPerekam(prefix: string): {
  runner: HarnessRunner;
  tokens: () => (string | undefined)[];
} {
  const tokens: (string | undefined)[] = [];
  const runner: HarnessRunner = {
    async *run(input) {
      tokens.push(input.memory?.token);
      yield { type: "session", sessionId: `${prefix}-1` };
      yield { type: "text", text: "ok" };
      yield { type: "result", ok: true };
    },
  };
  return { runner, tokens: () => tokens };
}

function buatManager(
  runner: AgentRunner,
  harnessRunner: HarnessRunner,
  memoryBridge: MemoryBridge,
): SessionManager {
  return new SessionManager({
    runner,
    harnessRunners: { palsu: harnessRunner },
    memoryBridge,
    resolveProvider: async (selection: ProviderSelection): Promise<ResolvedProvider> => ({
      profileId: selection.profileId ?? "lokal",
      apiKey: "kunci-uji",
      model: "model-uji",
    }),
  });
}

describe("Memory sesi ber-harness", () => {
  test("sesi ber-harness memakai token memory sama lintas giliran dan menutupnya saat sesi dihapus", async () => {
    const utama = buatRunnerPerekam("sdk");
    const harness = buatRunnerPerekam("acp");
    const bridge = buatBridgePalsu();
    const mgr = buatManager(utama.runner, harness.runner, bridge.bridge);

    const sesi = await mgr.create({ prompt: "giliran 1", cwd: dir }, { harness: "palsu" });
    await tungguSelesai(mgr, sesi.id);
    expect(bridge.openCount()).toBe(1);
    expect(bridge.closeCount()).toBe(0);

    expect(await mgr.send(sesi.id, "giliran 2")).toEqual({ queued: false });
    await tungguSelesai(mgr, sesi.id);

    expect(harness.tokens()).toEqual(["tok-1", "tok-1"]);
    expect(bridge.openCount()).toBe(1);
    expect(bridge.closeCount()).toBe(0);

    mgr.delete(sesi.id);
    expect(bridge.closeCount()).toBe(1);
  });

  test("sesi biasa tetap membuka dan menutup memory setiap giliran", async () => {
    const utama = buatRunnerPerekam("sdk");
    const harness = buatRunnerPerekam("acp");
    const bridge = buatBridgePalsu();
    const mgr = buatManager(utama.runner, harness.runner, bridge.bridge);

    const sesi = await mgr.create({ prompt: "giliran 1", cwd: dir });
    await tungguSelesai(mgr, sesi.id);
    expect(bridge.openCount()).toBe(1);
    expect(bridge.closeCount()).toBe(1);

    expect(await mgr.send(sesi.id, "giliran 2")).toEqual({ queued: false });
    await tungguSelesai(mgr, sesi.id);

    expect(utama.tokens()).toEqual(["tok-1", "tok-2"]);
    expect(bridge.openCount()).toBe(2);
    expect(bridge.closeCount()).toBe(2);
  });
});
