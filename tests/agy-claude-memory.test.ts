import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  MAX_INDEKS_MEMORY_CLAUDE,
  memoryClaudeUntukAgentEksternal,
} from "../src/server/acp/agy-claude-memory";
import { appendUntukAcp, bagianMemoryClaudeAcp } from "../src/server/acp/acp-runner";
import type { RunInput } from "../src/server/agent/events";
import { removeTemp } from "./helpers/temp";

let dir: string;
let home: string;
let proyek: string;

const slug = (path: string): string => path.replace(/[^A-Za-z0-9]/g, "-");
const folderMemory = (path: string): string =>
  join(home, ".claude", "projects", slug(path), "memory");

beforeEach(async () => {
  dir = realpathSync(await mkdtemp(join(tmpdir(), "jejak-agy-mem-")));
  home = join(dir, "home");
  proyek = join(dir, "proyek");
  mkdirSync(proyek, { recursive: true });
});

afterEach(async () => {
  await removeTemp(dir);
});

describe("memoryClaudeUntukAgentEksternal", () => {
  test("membaca MEMORY.md dari folder memory proyek", () => {
    const mem = folderMemory(proyek);
    mkdirSync(mem, { recursive: true });
    writeFileSync(join(mem, "MEMORY.md"), "\n- [A](a.md) — fakta A\n");
    expect(memoryClaudeUntukAgentEksternal({ cwd: proyek, home, env: {} })).toEqual({
      dir: mem,
      index: "- [A](a.md) — fakta A",
    });
  });

  test("tanpa folder memory hasilnya undefined", () => {
    expect(memoryClaudeUntukAgentEksternal({ cwd: proyek, home, env: {} })).toBeUndefined();
  });

  test("tanpa MEMORY.md mendaftar nama berkas; folder kosong undefined", () => {
    const mem = folderMemory(proyek);
    mkdirSync(mem, { recursive: true });
    expect(memoryClaudeUntukAgentEksternal({ cwd: proyek, home, env: {} })).toBeUndefined();
    writeFileSync(join(mem, "b.md"), "b");
    writeFileSync(join(mem, "a.md"), "a");
    writeFileSync(join(mem, "catatan.txt"), "x");
    expect(memoryClaudeUntukAgentEksternal({ cwd: proyek, home, env: {} })?.index).toBe(
      "- a.md\n- b.md",
    );
  });

  test("indeks panjang dipotong", () => {
    const mem = folderMemory(proyek);
    mkdirSync(mem, { recursive: true });
    writeFileSync(join(mem, "MEMORY.md"), "x".repeat(MAX_INDEKS_MEMORY_CLAUDE + 50));
    const hasil = memoryClaudeUntukAgentEksternal({ cwd: proyek, home, env: {} });
    expect(hasil?.index.endsWith("(indeks dipotong)")).toBe(true);
    expect(hasil?.index.length).toBeLessThan(MAX_INDEKS_MEMORY_CLAUDE + 30);
  });

  test("folder kerja lewat symlink memakai jalur aslinya", () => {
    const tautan = join(dir, "tautan");
    symlinkSync(proyek, tautan);
    const mem = folderMemory(proyek);
    mkdirSync(mem, { recursive: true });
    writeFileSync(join(mem, "MEMORY.md"), "- isi");
    expect(memoryClaudeUntukAgentEksternal({ cwd: tautan, home, env: {} })?.dir).toBe(mem);
  });

  test("CLAUDE_CONFIG_DIR dihormati", () => {
    const root = join(dir, "konfig");
    const mem = join(root, "projects", slug(proyek), "memory");
    mkdirSync(mem, { recursive: true });
    writeFileSync(join(mem, "MEMORY.md"), "- isi");
    expect(
      memoryClaudeUntukAgentEksternal({ cwd: proyek, home, env: { CLAUDE_CONFIG_DIR: root } })?.dir,
    ).toBe(mem);
  });
});

describe("bagianMemoryClaudeAcp", () => {
  test("kosong tanpa memory", () => {
    expect(bagianMemoryClaudeAcp(undefined)).toBe("");
    expect(bagianMemoryClaudeAcp({ dir: "/m", index: "  " })).toBe("");
  });

  test("menyebut folder, memory_search terpisah, dan membawa indeks", () => {
    const teks = bagianMemoryClaudeAcp({ dir: "/m/memory", index: "- [A](a.md)\u0007 — fakta" });
    expect(teks).toContain("folder /m/memory");
    expect(teks).toContain("memory_search");
    expect(teks).toContain("read_file");
    expect(teks.endsWith("- [A](a.md)  — fakta")).toBe(true);
  });

  test("appendUntukAcp menaruh memory sebelum daftar skill", () => {
    const teks = appendUntukAcp({
      cwd: "/p",
      prompt: "hai",
      agentClaudeMemory: { dir: "/m", index: "- A" },
      agentSkills: [{ name: "s", description: "d", path: "/s/SKILL.md" }],
    } as unknown as RunInput);
    const bagian = teks.split("\n\n");
    expect(bagian).toHaveLength(3);
    expect(bagian[1]).toContain("Memory Claude Code");
    expect(bagian[2]).toContain("Skill Jejak tersedia");
  });
});
