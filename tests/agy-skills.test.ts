import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { diFolderTerkunci, skillUntukAgentEksternal } from "../src/server/acp/agy-skills";
import { appendUntukAcp, bagianSkillAcp } from "../src/server/acp/acp-runner";
import { removeTemp } from "./helpers/temp";
import { WINDOWS } from "./helpers/platform";

let dir: string;
let home: string;
let proyek: string;
let cache: string;
let luar: string;

function buatSkill(akar: string, nama: string, deskripsi: string, ekstra?: Record<string, string>): string {
  const folder = join(akar, nama);
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, "SKILL.md"), `---\nname: ${nama}\ndescription: ${deskripsi}\n---\n\nIsi ${nama}.\n`);
  for (const [berkas, isi] of Object.entries(ekstra ?? {})) {
    mkdirSync(join(folder, berkas, ".."), { recursive: true });
    writeFileSync(join(folder, berkas), isi);
  }
  return folder;
}

beforeEach(async () => {
  dir = realpathSync(await mkdtemp(join(tmpdir(), "jejak-agy-skills-")));
  home = join(dir, "home");
  proyek = join(dir, "proyek");
  cache = join(dir, "cache");
  luar = join(dir, "Aplikasi");
  mkdirSync(join(home, ".claude", "skills"), { recursive: true });
  mkdirSync(join(proyek, ".claude", "skills"), { recursive: true });
});

afterEach(async () => {
  await removeTemp(dir);
});

describe("skillUntukAgentEksternal", () => {
  test("skill pengguna dan proyek terdaftar, proyek menang, yang dimatikan dan tanpa SKILL.md dilewati", () => {
    buatSkill(join(home, ".claude", "skills"), "seo-audit", "Audit SEO situs.");
    buatSkill(join(home, ".claude", "skills"), "sama", "Versi pengguna.");
    buatSkill(join(home, ".claude", "skills"), "mati", "Dimatikan.");
    mkdirSync(join(home, ".claude", "skills", "kosong"));
    buatSkill(join(proyek, ".claude", "skills"), "sama", "Versi proyek.");

    const hasil = skillUntukAgentEksternal({
      cwd: proyek,
      home,
      userSettings: true,
      disabled: ["mati"],
      cacheDir: cache,
      lockedRoots: [luar],
    });

    expect(hasil.map((s) => s.name)).toEqual(["sama", "seo-audit"]);
    expect(hasil[0]?.description).toBe("Versi proyek.");
    expect(hasil[0]?.path).toBe(join(proyek, ".claude", "skills", "sama", "SKILL.md"));
  });

  test("tanpa userSettings hanya skill proyek", () => {
    buatSkill(join(home, ".claude", "skills"), "pengguna", "P.");
    buatSkill(join(proyek, ".claude", "skills"), "proyek", "Q.");
    const hasil = skillUntukAgentEksternal({
      cwd: proyek,
      home,
      userSettings: false,
      cacheDir: cache,
      lockedRoots: [luar],
    });
    expect(hasil.map((s) => s.name)).toEqual(["proyek"]);
  });

  test("symlink ke luar folder skills ikut terdaftar dengan jalur nyata", () => {
    const asli = buatSkill(join(dir, "lain"), "ego-browser", "Browser.");
    symlinkSync(asli, join(home, ".claude", "skills", "ego-browser"));
    const hasil = skillUntukAgentEksternal({
      cwd: proyek,
      home,
      userSettings: true,
      cacheDir: cache,
      lockedRoots: [luar],
    });
    expect(hasil).toHaveLength(1);
    expect(hasil[0]?.path).toBe(join(asli, "SKILL.md"));
    expect(hasil[0]?.copied).toBeUndefined();
  });

  test("skill di folder terkunci disalin ke cache beserta isinya, dan salinan lama dipakai ulang", () => {
    const asli = buatSkill(luar, "ego-browser", "Browser.", { "references/api.md": "API" });
    symlinkSync(asli, join(home, ".claude", "skills", "ego-browser"));
    const opsi = { cwd: proyek, home, userSettings: true, cacheDir: cache, lockedRoots: [luar] };

    const pertama = skillUntukAgentEksternal(opsi);
    const tujuan = join(cache, "user-ego-browser");
    expect(pertama[0]?.path).toBe(join(tujuan, "SKILL.md"));
    expect(pertama[0]?.copied).toBe(true);
    expect(readFileSync(join(tujuan, "references", "api.md"), "utf8")).toBe("API");

    // Salinan tidak diperbarui bila SKILL.md sama; berkas lain yang berubah tak ikut tersalin.
    writeFileSync(join(asli, "references", "api.md"), "API baru");
    skillUntukAgentEksternal(opsi);
    expect(readFileSync(join(tujuan, "references", "api.md"), "utf8")).toBe("API");

    // SKILL.md berubah: salinan diganti seluruhnya.
    writeFileSync(join(asli, "SKILL.md"), "---\ndescription: Browser v2.\n---\n");
    const ketiga = skillUntukAgentEksternal(opsi);
    expect(ketiga[0]?.description).toBe("Browser v2.");
    expect(readFileSync(join(tujuan, "references", "api.md"), "utf8")).toBe("API baru");
  });

  test("skill terkunci yang terlalu besar tidak didaftarkan", () => {
    const asli = buatSkill(luar, "besar", "Besar.", { "data.bin": "x".repeat(2000) });
    symlinkSync(asli, join(home, ".claude", "skills", "besar"));
    const hasil = skillUntukAgentEksternal({
      cwd: proyek,
      home,
      userSettings: true,
      cacheDir: cache,
      lockedRoots: [luar],
      maxCopyBytes: 1000,
    });
    expect(hasil).toEqual([]);
    expect(existsSync(join(cache, "user-besar"))).toBe(false);
  });

  test("deskripsi panjang diringkas ke satu baris", () => {
    buatSkill(join(home, ".claude", "skills"), "panjang", "a".repeat(400));
    const hasil = skillUntukAgentEksternal({
      cwd: proyek,
      home,
      userSettings: true,
      cacheDir: cache,
      lockedRoots: [luar],
    });
    expect(hasil[0]?.description.length).toBe(200);
    expect(hasil[0]?.description.endsWith("…")).toBe(true);
  });
});

describe("diFolderTerkunci", () => {
  test.skipIf(WINDOWS)("bawaan mengenali /Applications dan /System, bukan folder bernama mirip", () => {
    expect(diFolderTerkunci("/Applications/ego lite.app/x")).toBe(true);
    expect(diFolderTerkunci("/System/Library/x")).toBe(true);
    expect(diFolderTerkunci("/ApplicationsLain/x")).toBe(false);
    expect(diFolderTerkunci("/Users/boy/.claude/skills/x")).toBe(false);
  });
});

describe("bagianSkillAcp", () => {
  test("kosong tanpa skill", () => {
    expect(bagianSkillAcp(undefined)).toBe("");
    expect(bagianSkillAcp([])).toBe("");
  });

  test("berisi petunjuk /nama, read_file, dan baris per skill", () => {
    const teks = bagianSkillAcp([
      { name: "seo-audit", description: "Audit SEO.", path: "/h/.claude/skills/seo-audit/SKILL.md" },
      { name: "tanpa", description: "", path: "/h/t/SKILL.md" },
    ]);
    expect(teks).toContain("/<nama-skill>");
    expect(teks).toContain("read_file");
    expect(teks).toContain("bukan skill bernama sama di folder skill agent sendiri");
    expect(teks).toContain("- seo-audit: Audit SEO. — /h/.claude/skills/seo-audit/SKILL.md");
    expect(teks).toContain("- tanpa: (tanpa deskripsi) — /h/t/SKILL.md");
  });

  test("daftar dipotong pada batas panjang dengan catatan jumlah", () => {
    const banyak = Array.from({ length: 200 }, (_, i) => ({
      name: `skill-${i}`,
      description: "d".repeat(150),
      path: `/h/.claude/skills/skill-${i}/SKILL.md`,
    }));
    const teks = bagianSkillAcp(banyak);
    expect(teks.length).toBeLessThanOrEqual(16_100);
    expect(teks).toMatch(/\(\d+ skill lain tidak dicantumkan karena batas panjang\.\)$/);
  });

  test("appendUntukAcp menyertakan daftar skill setelah bagian utama", () => {
    const teks = appendUntukAcp({
      prompt: "x",
      cwd: "/proyek",
      provider: { profileId: "p", apiKey: "" },
      agentSkills: [{ name: "seo-audit", description: "Audit.", path: "/s/SKILL.md" }],
    });
    expect(teks).toContain("Antarmuka ini adalah Jejak");
    expect(teks.indexOf("Skill Jejak tersedia")).toBeGreaterThan(teks.indexOf("Antarmuka ini adalah Jejak"));
  });
});
