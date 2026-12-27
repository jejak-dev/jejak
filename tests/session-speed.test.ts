import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentRunner } from "../src/server/agent";
import { FileBudgetStore } from "../src/server/budget/budget-store";
import { SqliteUsageLedger } from "../src/server/budget/usage-ledger";
import type { ResolvedProvider } from "../src/server/provider";
import { SessionManager, type SessionManagerOptions } from "../src/server/sessions/session-manager";
import { removeTemp } from "./helpers/temp";

const SPEED = { outputTokens: 100, genMs: 2000, calls: 1, ttftMs: 250 };
const RANGE = { sinceIso: "2000-01-01T00:00:00.000Z", untilIso: "2100-01-01T00:00:00.000Z" };

let dir: string;
let ledger: SqliteUsageLedger;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "jejak-session-speed-"));
  ledger = new SqliteUsageLedger(":memory:");
});

afterEach(async () => {
  ledger.close();
  await removeTemp(dir);
});

async function runOnce(
  runner: AgentRunner,
  provider: ResolvedProvider,
  options: Partial<SessionManagerOptions> = {},
): Promise<string> {
  const manager = new SessionManager({
    runner,
    resolveProvider: async () => provider,
    budget: { ledger, store: new FileBudgetStore(":memory:", { warnAt: 0.8 }) },
    ...options,
  });
  const info = await manager.create({ prompt: "Halo", cwd: dir });
  await manager.done(info.id);
  return info.id;
}

function speedRunner(sessionModel?: string): AgentRunner {
  return {
    async *run() {
      yield {
        type: "session",
        sessionId: "sdk-uji",
        ...(sessionModel === undefined ? {} : { model: sessionModel }),
      };
      yield { type: "result", ok: true, inputTokens: 10, outputTokens: 100, speed: SPEED };
    },
  };
}

describe("SessionManager kecepatan", () => {
  test("model tanpa tarif tetap tercatat dan tabel usage tak bertambah", async () => {
    await runOnce(speedRunner("model-sdk"), { profileId: "lokal", model: "model-uji" });
    expect(ledger.summarizeSpeed(RANGE)).toMatchObject([
      { profileId: "lokal", model: "model-uji", tokensPerSecond: 50, ttftMs: 250, turns: 1 },
    ]);
    expect(ledger.summarize(RANGE).turns).toBe(0);
  });

  test("tanpa model profil memakai model event session, lalu kosong", async () => {
    await runOnce(speedRunner("model-sdk"), { profileId: "a" });
    await runOnce(speedRunner(), { profileId: "b" });
    expect(ledger.summarizeSpeed(RANGE).map((row) => [row.profileId, row.model])).toEqual([
      ["a", "model-sdk"],
      ["b", null],
    ]);
  });

  test("fallback mencatat profil dan model cadangan", async () => {
    const runner: AgentRunner = {
      async *run(input) {
        if (input.provider.profileId === "asal") {
          yield { type: "error", message: "connect ECONNREFUSED" };
          yield { type: "result", ok: false, error: "connect ECONNREFUSED" };
          return;
        }
        yield { type: "text", text: "halo" };
        yield { type: "result", ok: true, speed: SPEED };
      },
    };
    await runOnce(
      runner,
      { profileId: "asal", model: "model-asal" },
      { fallback: async () => ({ profileId: "cadangan", model: "model-cadangan" }) },
    );
    expect(ledger.summarizeSpeed(RANGE)).toMatchObject([
      { profileId: "cadangan", model: "model-cadangan", turns: 1 },
    ]);
  });

  test("result tanpa speed tidak dicatat", async () => {
    await runOnce(
      {
        async *run() {
          yield { type: "result", ok: true };
        },
      },
      { profileId: "lokal" },
    );
    expect(ledger.summarizeSpeed(RANGE)).toEqual([]);
  });
});
