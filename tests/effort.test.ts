import { describe, expect, test } from "bun:test";
import { createSdkRunner, type SdkModule } from "../src/server/agent/sdk-runner";
import type { AgentRunner, RunInput } from "../src/server/agent/events";
import { parseCreateBody } from "../src/server/routes/sessions";
import { SessionManager } from "../src/server/sessions/session-manager";
import { SqliteSessionStore } from "../src/server/sessions/session-store";
import { submenuPlacement } from "../src/client/components/Dropdown";
import { effortChoice, effortSubmenu, modelChipDetail } from "../src/client/lib/effort";

async function optionsFor(extra: Partial<RunInput>): Promise<Record<string, unknown>> {
  let seen: Record<string, unknown> = {};
  const sdk = {
    query: ({ options }: { options: Record<string, unknown> }) => {
      seen = options;
      return (async function* () {
        yield { type: "result", subtype: "success", is_error: false, result: "ok" };
      })();
    },
  } as unknown as SdkModule;
  const runner = createSdkRunner({
    load: async () => sdk,
    baseEnv: { CLAUDE_CODE_EFFORT_LEVEL: "low" },
    locateClaude: async () => null,
  });
  for await (const _ of runner.run({
    prompt: "hai",
    cwd: process.cwd(),
    provider: { profileId: "p", model: "deepseek-v4-pro" },
    ...extra,
  })) {
    // habiskan event
  }
  return seen;
}

describe("upaya di runner SDK", () => {
  test("pilihan diteruskan dan env pengalah dibuang", async () => {
    const options = await optionsFor({ effort: "xhigh" });
    expect(options.effort).toBe("xhigh");
    expect((options.env as Record<string, string>).CLAUDE_CODE_EFFORT_LEVEL).toBeUndefined();
  });

  test("tanpa pilihan, opsi tidak dikirim dan env dibiarkan", async () => {
    const options = await optionsFor({});
    expect("effort" in options).toBe(false);
    expect((options.env as Record<string, string>).CLAUDE_CODE_EFFORT_LEVEL).toBe("low");
  });
});

function setup(store = new SqliteSessionStore(":memory:")) {
  const inputs: RunInput[] = [];
  let release: () => void = () => {};
  let gate: Promise<void> | undefined;
  const runner: AgentRunner = {
    async *run(input) {
      inputs.push(input);
      yield { type: "session", sessionId: "sdk-1" };
      await gate;
      yield { type: "result", ok: true };
    },
  };
  const manager = new SessionManager({
    runner,
    store,
    resolveProvider: async () => ({ profileId: "p" }),
  });
  const hold = () => {
    gate = new Promise<void>((resolve) => {
      release = resolve;
    });
  };
  return { manager, inputs, store, hold, release: () => release() };
}

describe("upaya pada sesi", () => {
  test("dipakai sejak giliran pertama dan bertahan setelah dimuat ulang", async () => {
    const { manager, inputs, store } = setup();
    const session = await manager.create({ prompt: "hai", cwd: process.cwd(), effort: "high" });
    await manager.done(session.id);
    expect(session.effort).toBe("high");
    expect(inputs[0]?.effort).toBe("high");
    expect(setup(store).manager.get(session.id)?.effort).toBe("high");
  });

  test("ganti di tengah giliran berlaku pada giliran berikutnya", async () => {
    const { manager, inputs, hold, release } = setup();
    hold();
    const session = await manager.create({ prompt: "hai", cwd: process.cwd() });
    manager.setEffort(session.id, "max");
    release();
    await manager.done(session.id);
    expect(inputs[0] !== undefined && "effort" in inputs[0]).toBe(false);

    await manager.send(session.id, "lanjut");
    await manager.done(session.id);
    expect(inputs[1]?.effort).toBe("max");

    expect(manager.setEffort(session.id, "").effort).toBeUndefined();
    await manager.send(session.id, "lagi");
    await manager.done(session.id);
    expect(inputs[2] !== undefined && "effort" in inputs[2]).toBe(false);
  });

  test("nilai tak dikenal ditolak", async () => {
    const { manager } = setup();
    const session = await manager.create({ prompt: "hai", cwd: process.cwd() });
    expect(() => manager.setEffort(session.id, "ultra")).toThrow("Field effort");
    await expect(
      manager.create({ prompt: "hai", cwd: process.cwd(), effort: "ultra" as never }),
    ).rejects.toThrow("Field effort");
    expect(() => parseCreateBody(JSON.stringify({ prompt: "a", effort: 3 }))).toThrow("Field effort");
  });

  test("body pembuatan membawa effort; kosong berarti bawaan", () => {
    expect(parseCreateBody(JSON.stringify({ prompt: "a", effort: "low" })).effort).toBe("low");
    expect(parseCreateBody(JSON.stringify({ prompt: "a", effort: "" })).effort).toBeUndefined();
  });
});

describe("menu upaya", () => {
  test("submenu menandai pilihan dan rekomendasi", () => {
    const menu = effortSubmenu(effortChoice("medium"), () => {});
    expect(menu.valueLabel).toBe("Sedang");
    expect(menu.options.map((option) => option.label)).toEqual([
      "Bawaan",
      "Rendah",
      "Sedang",
      "Tinggi",
      "Ekstra",
      "Maks",
    ]);
    expect(menu.options.find((option) => option.badge !== undefined)?.value).toBe("medium");
  });

  test("label chip: bawaan tak ditulis, provider digabung", () => {
    expect(modelChipDetail(undefined, "")).toBeUndefined();
    expect(modelChipDetail("DeepSeek", "")).toBe("DeepSeek");
    expect(modelChipDetail("DeepSeek", "max")).toBe("DeepSeek · Maks");
    expect(effortChoice("ngawur")).toBe("");
  });

  test("panel memilih sisi yang muat dan tak keluar jendela", () => {
    const panel = { width: 280, height: 320 };
    const viewport = { width: 1200, height: 800 };
    const row = { top: 700, bottom: 732 };
    expect(submenuPlacement({ left: 100, right: 340 }, row, panel, viewport).side).toBe("right");
    expect(submenuPlacement({ left: 900, right: 1140 }, row, panel, viewport).side).toBe("left");
    const sempit = { width: 375, height: 812 };
    expect(submenuPlacement({ left: 100, right: 340 }, row, panel, sempit).side).toBe("inline");
    // Baris dekat tepi atas: panel digeser turun sampai jarak 8px.
    const atas = submenuPlacement({ left: 100, right: 340 }, { top: 40, bottom: 72 }, panel, viewport);
    expect(40 + atas.top).toBe(8);
  });
});
