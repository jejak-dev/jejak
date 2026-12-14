/**
 * Skill Jejak (`.claude/skills` proyek dan pengguna) untuk sesi agent eksternal.
 *
 * Agent ACP seperti agy tidak memuat skill Claude sendiri. Jejak memberinya
 * daftar skill beserta jalur SKILL.md lewat tambahan system prompt, lalu agent
 * membaca berkas itu saat dibutuhkan. Berbeda dari `listSkills`, symlink yang
 * keluar folder skills ikut didaftarkan (mis. skill yang dipasang aplikasi lain),
 * karena berkasnya hanya dibaca agent, tidak ditulis Jejak.
 *
 * agy menolak membaca berkas di dalam folder aplikasi sistem (`/Applications`,
 * `/System`). Skill yang berkasnya ada di sana disalin ke folder cache Jejak.
 */
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
} from "node:fs";
import { homedir } from "node:os";
import { join, sep } from "node:path";
import { MAX_SKILL_BYTES, SKILL_NAME_PATTERN, parseDescription } from "../claude-config/skills";

export interface AgySkill {
  name: string;
  description: string;
  /** Jalur absolut SKILL.md yang boleh dibaca agent. */
  path: string;
  /** `true` bila berkas disalin dari folder aplikasi ke cache Jejak. */
  copied?: boolean;
}

export interface AgySkillsOptions {
  cwd: string;
  /** Home pengguna; bawaan `os.homedir()`. */
  home?: string;
  /** Sertakan `~/.claude/skills` (mengikuti pengaturan sumber pengguna). */
  userSettings: boolean;
  /** Nama skill yang dimatikan pengguna untuk folder ini. */
  disabled?: readonly string[];
  /** Folder cache salinan skill dari folder aplikasi. */
  cacheDir: string;
  /** Batas ukuran satu folder skill yang disalin; bawaan 5 MB. */
  maxCopyBytes?: number;
  /** Folder yang ditolak agent untuk dibaca; bawaan `/Applications` dan `/System`. */
  lockedRoots?: readonly string[];
}

/** Folder yang isinya ditolak agy untuk dibaca. */
const FOLDER_TERKUNCI = ["/Applications", "/System"];
const MAX_DESKRIPSI = 200;
const MAX_SKILL = 200;
const MAX_COPY_BYTES = 5 * 1024 * 1024;

function realOrUndefined(path: string): string | undefined {
  try {
    return realpathSync(path);
  } catch {
    return undefined;
  }
}

/** True bila jalur nyata berada di folder aplikasi sistem yang diblokir agy. */
export function diFolderTerkunci(
  real: string,
  roots: readonly string[] = FOLDER_TERKUNCI,
): boolean {
  return roots.some((root) => real === root || real.startsWith(root + sep));
}

function ringkas(teks: string): string {
  const satuBaris = teks.replace(/\s+/g, " ").trim();
  return satuBaris.length > MAX_DESKRIPSI ? `${satuBaris.slice(0, MAX_DESKRIPSI - 1)}…` : satuBaris;
}

function ukuranFolder(dir: string, batas: number): number {
  let total = 0;
  const tumpukan = [dir];
  while (tumpukan.length > 0) {
    const sekarang = tumpukan.pop()!;
    let isi;
    try {
      isi = readdirSync(sekarang, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entri of isi) {
      const jalur = join(sekarang, entri.name);
      if (entri.isDirectory()) {
        tumpukan.push(jalur);
      } else if (entri.isFile()) {
        try {
          total += statSync(jalur).size;
        } catch {
          // Berkas yang hilang di tengah pemindaian diabaikan.
        }
      }
      if (total > batas) return total;
    }
  }
  return total;
}

/**
 * Salin folder skill ke cache bila isi SKILL.md berbeda dari salinan lama.
 * Mengembalikan jalur SKILL.md salinan, atau undefined bila terlalu besar/gagal.
 */
function salinKeCache(
  realDir: string,
  tujuan: string,
  isiSkill: string,
  maxBytes: number,
): string | undefined {
  const skillTujuan = join(tujuan, "SKILL.md");
  try {
    if (existsSync(skillTujuan) && readFileSync(skillTujuan, "utf8") === isiSkill) {
      return skillTujuan;
    }
    if (ukuranFolder(realDir, maxBytes) > maxBytes) return undefined;
    rmSync(tujuan, { recursive: true, force: true });
    mkdirSync(tujuan, { recursive: true });
    cpSync(realDir, tujuan, { recursive: true, dereference: true });
    return existsSync(skillTujuan) ? skillTujuan : undefined;
  } catch {
    return undefined;
  }
}

function pindaiAkar(
  akar: string,
  cakupan: "project" | "user",
  opsi: AgySkillsOptions,
  dipakai: Set<string>,
  hasil: AgySkill[],
): void {
  let nama: string[];
  try {
    nama = readdirSync(akar, { withFileTypes: true })
      .filter((entri) => entri.isDirectory() || entri.isSymbolicLink())
      .map((entri) => entri.name)
      .sort();
  } catch {
    return;
  }
  const dimatikan = new Set(opsi.disabled ?? []);
  for (const name of nama) {
    if (hasil.length >= MAX_SKILL) return;
    if (!SKILL_NAME_PATTERN.test(name) || dipakai.has(name) || dimatikan.has(name)) continue;
    const realDir = realOrUndefined(join(akar, name));
    if (realDir === undefined) continue;
    const realSkill = join(realDir, "SKILL.md");
    let isi: string;
    try {
      if (statSync(realSkill).size > MAX_SKILL_BYTES) continue;
      isi = readFileSync(realSkill, "utf8");
    } catch {
      continue;
    }
    const skill: AgySkill = { name, description: ringkas(parseDescription(isi)), path: realSkill };
    if (diFolderTerkunci(realDir, opsi.lockedRoots)) {
      const salinan = salinKeCache(
        realDir,
        join(opsi.cacheDir, `${cakupan}-${name}`),
        isi,
        opsi.maxCopyBytes ?? MAX_COPY_BYTES,
      );
      if (salinan === undefined) continue;
      skill.path = salinan;
      skill.copied = true;
    }
    dipakai.add(name);
    hasil.push(skill);
  }
}

/** Skill aktif untuk sesi agent eksternal; skill proyek menang atas skill pengguna bernama sama. */
export function skillUntukAgentEksternal(opsi: AgySkillsOptions): AgySkill[] {
  const hasil: AgySkill[] = [];
  const dipakai = new Set<string>();
  pindaiAkar(join(opsi.cwd, ".claude", "skills"), "project", opsi, dipakai, hasil);
  if (opsi.userSettings) {
    const home = opsi.home !== undefined && opsi.home !== "" ? opsi.home : homedir();
    pindaiAkar(join(home, ".claude", "skills"), "user", opsi, dipakai, hasil);
  }
  return hasil;
}
