import { describe, expect, test } from "bun:test";
import { appendUntukAcp } from "../src/server/acp/acp-runner";
import type { RunInput } from "../src/server/agent/events";
import { createSdkRunner, type SdkModule, type SdkQuery } from "../src/server/agent/sdk-runner";
import { defaultCommitStyle, type CommitStyleSettings } from "../src/shared/commit-style";

const TANPA = defaultCommitStyle();
const NOTE = "Saat membuat commit:";

async function optionsFor(input: Partial<RunInput>): Promise<Record<string, unknown>> {
  let received: Record<string, unknown> = {};
  const module: SdkModule = {
    query(args) {
      received = args.options as Record<string, unknown>;
      const query: SdkQuery = {
        async *[Symbol.asyncIterator]() {
          yield {
            type: "result",
            subtype: "success",
            is_error: false,
            result: "ok",
            num_turns: 1,
            usage: { input_tokens: 1, output_tokens: 1 },
          };
        },
      };
      return query;
    },
  };
  const runner = createSdkRunner({ load: async () => module, baseEnv: {} });
  for await (const _ of runner.run({
    prompt: "halo",
    cwd: "/tmp/kerja",
    provider: { profileId: "proxy", apiKey: "sk-uji" },
    ...input,
  })) {
    // Hanya opsi yang diperiksa.
  }
  return received;
}

const append = (options: Record<string, unknown>): string =>
  (options.systemPrompt as { append?: string }).append ?? "";

type Hook = (input: unknown) => Promise<unknown>;
function preHooks(options: Record<string, unknown>): Hook[] {
  const hooks = options.hooks as { PreToolUse?: { hooks: Hook[] }[] } | undefined;
  return (hooks?.PreToolUse ?? []).flatMap((item) => item.hooks);
}

const bash = (command: string): Record<string, unknown> => ({
  hook_event_name: "PreToolUse",
  tool_name: "Bash",
  tool_input: { command },
});

describe("gaya commit di runner SDK", () => {
  test("tanpa gaya perilaku lama", async () => {
    const options = await optionsFor({});
    expect(options.settings).toBeUndefined();
    expect(options.hooks).toBeUndefined();
    expect(append(options)).not.toContain(NOTE);
  });

  test("tanpa nama AI: atribusi kosong, catatan, dan hook", async () => {
    const options = await optionsFor({ commitStyle: TANPA });
    expect(options.settings).toEqual({
      attribution: { commit: "", pr: "", sessionUrl: false },
      includeCoAuthoredBy: false,
    });
    expect(append(options)).toContain(NOTE);
    const [hook] = preHooks(options);
    expect(
      await hook!(bash('git commit -m "a\n\nCo-Authored-By: Claude <noreply@anthropic.com>"')),
    ).toMatchObject({ hookSpecificOutput: { permissionDecision: "deny" } });
    expect(await hook!(bash('git commit -m "a"'))).toEqual({});
    expect(await hook!({ ...bash("git commit"), tool_name: "Read" })).toEqual({});
  });

  test("digabung dengan settings dan hook lain", async () => {
    const options = await optionsFor({
      commitStyle: TANPA,
      claude: { userSettings: false, hooksEnabled: false },
      secretGuard: () => ({ reason: "rahasia" }),
    });
    expect(options.settings).toEqual({
      disableAllHooks: true,
      attribution: { commit: "", pr: "", sessionUrl: false },
      includeCoAuthoredBy: false,
    });
    expect(preHooks(options)).toHaveLength(2);
  });

  test("teks sendiri dan bawaan Claude", async () => {
    const kustom: CommitStyleSettings = {
      ...TANPA,
      attribution: "kustom",
      customAttribution: "Dibantu: Tim",
    };
    const sendiri = await optionsFor({ commitStyle: kustom });
    expect(sendiri.settings).toEqual({
      attribution: { commit: "Dibantu: Tim", pr: "Dibantu: Tim", sessionUrl: false },
    });
    const claudeTrailer = bash(
      'git commit -m "a\n\nCo-Authored-By: Claude <noreply@anthropic.com>"',
    );
    expect(await preHooks(sendiri)[0]!(claudeTrailer)).toMatchObject({
      hookSpecificOutput: { permissionDecision: "deny" },
    });
    // Teks sendiri yang memang menyebut Claude tidak menolak dirinya sendiri.
    const claudeSendiri = await optionsFor({
      commitStyle: { ...kustom, customAttribution: "Co-Authored-By: Claude <noreply@anthropic.com>" },
    });
    expect(claudeSendiri.hooks).toBeUndefined();
    const bawaan = await optionsFor({ commitStyle: { ...TANPA, attribution: "claude" } });
    expect(bawaan.settings).toBeUndefined();
    expect(bawaan.hooks).toBeUndefined();
    expect(append(bawaan)).toContain(NOTE);
  });

  test("tidak ada pada noTools, denyTools, dan system prompt kustom", async () => {
    for (const patch of [{ noTools: true }, { denyTools: true }, { systemPrompt: "narator" }]) {
      const options = await optionsFor({ commitStyle: TANPA, ...patch });
      expect(JSON.stringify(options.systemPrompt)).not.toContain(NOTE);
      expect(JSON.stringify(options.settings ?? {})).not.toContain("attribution");
    }
  });
});

test("agent ACP menerima catatan yang sama", () => {
  const input: RunInput = { prompt: "a", cwd: "/tmp/k", provider: { profileId: "agy" } };
  expect(appendUntukAcp(input)).not.toContain(NOTE);
  expect(appendUntukAcp({ ...input, commitStyle: TANPA })).toContain(NOTE);
  expect(appendUntukAcp({ ...input, commitStyle: TANPA, noTools: true })).not.toContain(NOTE);
});
