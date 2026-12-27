import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../src/server";
import { SqliteAuditStore } from "../src/server/audit/audit-store";
import { checkSecretAccess } from "../src/server/security/secret-paths";
import {
  IDLE_MS,
  STALE_MS,
  TerminalError,
  TerminalManager,
  UNUSED_MS,
  scrubEnv,
} from "../src/server/terminal/terminal-manager";
import { removeTemp } from "./helpers/temp";
import { ENTER, WINDOWS, opsiShell } from "./helpers/platform";

let dir: string;
let manager: TerminalManager | undefined;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "jejak-terminal-"));
});

afterEach(async () => {
  manager?.closeAll();
  manager = undefined;
  await removeTemp(dir);
});

function newManager(options: ConstructorParameters<typeof TerminalManager>[0] = {}): TerminalManager {
  manager = new TerminalManager({ ...opsiShell(dir), ...options });
  return manager;
}

async function waitFor(predicate: () => boolean, ms = 5000): Promise<void> {
  const start = Date.now();
  while (!predicate()) {
    if (Date.now() - start > ms) throw new Error("waktu habis menunggu keluaran");
    await Bun.sleep(25);
  }
}

describe("scrubEnv", () => {
  test("membuang kunci internal dan rahasia, mempertahankan PATH, mengatur TERM", () => {
    const env = scrubEnv({
      PATH: "/usr/bin",
      HOME: "/h",
      ANTHROPIC_AUTH_TOKEN: "a",
      JEJAK_API_KEY: "b",
      CLAUDE_CODE_OAUTH_TOKEN: "c",
      GITHUB_TOKEN: "d",
      DB_PASSWORD: "e",
      LANG: "id_ID.UTF-8",
      KOSONG: undefined,
    });
    expect(Object.keys(env).sort()).toEqual(["HOME", "LANG", "PATH", "TERM"]);
    expect(env.TERM).toBe("xterm-256color");
  });
});

describe("TerminalManager (PTY nyata)", () => {
  test("membuat shell, menulis perintah, membaca keluaran dan replay", async () => {
    const m = newManager();
    const info = m.create({ cwd: dir });
    expect(info.cols).toBe(80);
    let text = "";
    const sub = m.subscribe(info.id, {
      onData: (bytes) => (text += new TextDecoder().decode(bytes)),
      onExit: () => {},
    });
    m.write(
      info.id,
      (WINDOWS ? "set /a A=20+22 >nul & call echo halo-%A%" : "echo halo-$((20+22))") + ENTER,
    );
    await waitFor(() => text.includes("halo-42"));
    sub.unsubscribe();
    const again = m.subscribe(info.id, { onData: () => {}, onExit: () => {} });
    expect(new TextDecoder().decode(again.replay)).toContain("halo-42");
    expect(m.list()).toHaveLength(1);
  });

  test("shell memakai cwd yang diminta dan env tersaring", async () => {
    const m = newManager({ env: { ...opsiShell(dir).env, JEJAK_API_KEY: "rahasia-uji" } });
    const info = m.create({ cwd: dir });
    let text = "";
    m.subscribe(info.id, { onData: (b) => (text += new TextDecoder().decode(b)), onExit: () => {} });
    if (WINDOWS) {
      m.write(
        info.id,
        "if defined JEJAK_API_KEY (echo kunci=%JEJAK_API_KEY%) else (echo kosong-%OS%)" + ENTER,
      );
      await waitFor(() => text.includes("kosong-Windows_NT"));
      expect(text).not.toContain("rahasia-uji");
      return;
    }
    m.write(info.id, "pwd; echo kunci=[$JEJAK_API_KEY]\n");
    // Gema perintah memuat "kunci=[$JEJAK_API_KEY]"; tunggu hasil sebenarnya, bukan gema.
    await waitFor(() => text.replace(/\r/g, "").includes("kunci=[]"));
    expect(text.replace(/\r/g, "")).toContain("kunci=[]");
    expect(text).not.toContain("rahasia-uji");
  });

  test("resize, exit, dan close", async () => {
    const m = newManager();
    const info = m.create({ cwd: dir, cols: 100, rows: 30 });
    expect(m.resize(info.id, 120, 40)).toMatchObject({ cols: 120, rows: 40 });
    expect(() => m.resize(info.id, 5, 40)).toThrow(TerminalError);
    let exitCode: number | null | undefined;
    m.subscribe(info.id, { onData: () => {}, onExit: (code) => (exitCode = code) });
    m.write(info.id, `exit 3${ENTER}`);
    await waitFor(() => exitCode !== undefined);
    expect(exitCode).toBe(3);
    expect(() => m.write(info.id, "x")).toThrow(/selesai/);
    m.close(info.id);
    expect(m.list()).toHaveLength(0);
    expect(() => m.close(info.id)).toThrow(/tidak ditemukan/);
  });

  test("validasi: cwd, ukuran, input, batas jumlah, penyapu idle", async () => {
    let now = 1_000_000;
    const m = newManager({ maxTerminals: 2, idleMs: 60_000, now: () => now });
    expect(() => m.create({ cwd: "relatif" })).toThrow(TerminalError);
    expect(() => m.create({ cwd: join(dir, "nihil") })).toThrow(TerminalError);
    expect(() => m.create({ cwd: dir, cols: 5 })).toThrow(TerminalError);
    const a = m.create({ cwd: dir });
    const b = m.create({ cwd: dir });
    const listener = { onData() {}, onExit() {} };
    const subA = m.subscribe(a.id, listener);
    const subB = m.subscribe(b.id, listener);
    expect(() => m.create({ cwd: dir })).toThrow(/Batas 2/);
    expect(() => m.write(a.id, "")).toThrow(TerminalError);
    expect(() => m.write(a.id, "x".repeat(64 * 1024 + 1))).toThrow(/terlalu besar/);
    expect(() => m.write("nihil", "x")).toThrow(/tidak ditemukan/);
    subA.unsubscribe();
    subB.unsubscribe();
    now += 61_000;
    m.sweep();
    expect(m.list()).toHaveLength(0);
  });
});

describe("terminal yatim", () => {
  test("batas tercapai: terminal tanpa penonton diusir, yang ditonton aman", () => {
    let now = 1_000_000;
    const m = newManager({ maxTerminals: 2, idleMs: 60_000, now: () => now });
    const watched = m.create({ cwd: dir });
    m.subscribe(watched.id, { onData() {}, onExit() {} });
    now += 1000;
    const orphan = m.create({ cwd: dir });
    now += 1000;
    const fresh = m.create({ cwd: dir });
    const ids = m.list().map((t) => t.id);
    expect(ids).toContain(watched.id);
    expect(ids).toContain(fresh.id);
    expect(ids).not.toContain(orphan.id);
  });

  test("close memberi tahu penonton yang masih tersambung", () => {
    const m = newManager();
    const t = m.create({ cwd: dir });
    const codes: (number | null)[] = [];
    m.subscribe(t.id, { onData() {}, onExit: (c) => codes.push(c) });
    m.close(t.id);
    expect(codes).toEqual([null]);
  });
});

describe("shell bertahan per sesi dan slot (waktu palsu)", () => {
  const penonton = { onData() {}, onExit() {} };
  function jam(options: ConstructorParameters<typeof TerminalManager>[0] = {}) {
    const waktu = { now: 1_000_000 };
    const m = newManager({ now: () => waktu.now, ...options });
    const buka = (slot: number, extra: { sessionId?: string; fresh?: boolean; cwd?: string } = {}) =>
      m.open({ cwd: dir, sessionId: "s1", slot, ...extra });
    const ids = () => m.list().map((t) => t.id);
    return { m, waktu, buka, ids };
  }

  test("sambung ulang memakai terminal yang sama; slot atau sesi lain berbeda", () => {
    const { m, buka } = jam();
    const a = buka(1);
    const lagi = buka(1);
    expect([a.created, lagi.created]).toEqual([true, false]);
    expect(lagi.info).toMatchObject({ id: a.info.id, sessionId: "s1", slot: 1 });
    expect(buka(2).created).toBe(true);
    expect(buka(1, { sessionId: "s2" }).created).toBe(true);
    expect(m.list()).toHaveLength(3);
  });

  test("cwd beda atau fresh menutup yang lama", () => {
    const { m, buka, ids } = jam();
    const a = buka(1).info;
    const b = buka(1, { fresh: true }).info;
    expect(b.id).not.toBe(a.id);
    const c = buka(1, { cwd: tmpdir() }).info;
    expect(c.id).not.toBe(b.id);
    expect(ids()).toEqual([c.id]);
    expect(m.list()).toHaveLength(1);
  });

  test("cwd yang sama lewat symlink dipakai lagi", async () => {
    const { buka } = jam();
    const tautan = join(dir, "tautan");
    await symlink(dir, tautan, "junction");
    const a = buka(1).info;
    expect(buka(1, { cwd: tautan }).info.id).toBe(a.id);
    expect(buka(1, { cwd: `${dir}/` }).created).toBe(false);
  });

  test("validasi pemilik dan fresh", () => {
    const { m } = jam();
    for (const extra of [
      { sessionId: "s1" },
      { slot: 1 },
      { sessionId: "", slot: 1 },
      { sessionId: "x".repeat(201), slot: 1 },
      { sessionId: "s1", slot: 0 },
      { sessionId: "s1", slot: 21 },
      { sessionId: "s1", slot: 1.5 },
      { fresh: "ya" },
    ]) {
      expect(() => m.create({ cwd: dir, ...extra })).toThrow(TerminalError);
    }
    expect(m.list()).toHaveLength(0);
  });

  test("terminal yang sudah selesai tetap dikembalikan beserta keluarannya", async () => {
    const { m, waktu, buka, ids } = jam();
    const a = buka(1).info;
    let selesai = false;
    let text = "";
    const sub = m.subscribe(a.id, {
      onData: (b) => (text += new TextDecoder().decode(b)),
      onExit: () => (selesai = true),
    });
    m.write(a.id, `echo jejak-akhir${ENTER}exit${ENTER}`);
    await waitFor(() => selesai && text.includes("jejak-akhir"));
    sub.unsubscribe();
    const lagi = buka(1);
    expect(lagi.created).toBe(false);
    expect(lagi.info).toMatchObject({ id: a.id, exited: true });
    const { replay, unsubscribe } = m.subscribe(a.id, penonton);
    expect(new TextDecoder().decode(replay)).toContain("jejak-akhir");
    unsubscribe();
    waktu.now += 60 * 60_000;
    m.sweep();
    expect(ids()).toEqual([a.id]);
    waktu.now += IDLE_MS;
    m.sweep();
    expect(ids()).toEqual([]);
  });

  test("sapuan: tak pernah diketik ditutup 2 menit setelah penonton pergi", () => {
    const { m, waktu, buka, ids } = jam();
    const kosong = buka(1).info;
    const dipakai = buka(2).info;
    const ditonton = buka(3).info;
    m.write(dipakai.id, "a");
    // Jawaban otomatis xterm bukan ketikan orang.
    m.write(kosong.id, "\x1b[2;1R\x1b[?1;2c\x1b[I");
    m.subscribe(ditonton.id, penonton);
    const sub = m.subscribe(kosong.id, penonton);
    waktu.now += 10 * 60_000;
    m.sweep();
    expect(ids()).toContain(kosong.id);
    sub.unsubscribe();
    waktu.now += UNUSED_MS;
    m.sweep();
    expect(ids()).toContain(kosong.id);
    waktu.now += 1;
    m.sweep();
    expect(ids()).toEqual([dipakai.id, ditonton.id]);
    waktu.now += IDLE_MS;
    m.sweep();
    expect(ids()).toEqual([ditonton.id]);
  });

  test("penuh: yang selesai dulu, lalu tak diketik, lalu menganggur terlama", async () => {
    const { m, waktu, buka, ids } = jam({ maxTerminals: 4 });
    const lama = buka(1).info;
    m.write(lama.id, "a");
    waktu.now += 1000;
    const agakLama = buka(2).info;
    m.write(agakLama.id, "a");
    waktu.now += 1000;
    const kosong = buka(3).info;
    const mati = buka(4).info;
    let selesai = false;
    const sub = m.subscribe(mati.id, { onData() {}, onExit: () => (selesai = true) });
    m.write(mati.id, `exit${ENTER}`);
    await waitFor(() => selesai);
    sub.unsubscribe();
    waktu.now += STALE_MS + 5000;

    const x = buka(5).info;
    expect(ids()).not.toContain(mati.id);
    expect(ids()).toContain(kosong.id);
    m.write(x.id, "a");
    const y = buka(6).info;
    expect(ids()).not.toContain(kosong.id);
    expect(ids()).toContain(lama.id);
    m.write(y.id, "a");
    const z = buka(7).info;
    expect(ids()).not.toContain(lama.id);
    expect(ids()).toContain(agakLama.id);
    m.write(z.id, "a");
  });

  test("penuh tanpa korban: yang baru aktif tidak dimatikan", () => {
    const { m, waktu, buka, ids } = jam({ maxTerminals: 2 });
    const a = buka(1).info;
    const b = buka(2).info;
    m.write(a.id, "a");
    m.write(b.id, "a");
    waktu.now += STALE_MS;
    expect(() => buka(3)).toThrow(/Batas 2.*Tutup terminal/);
    expect(ids()).toEqual([a.id, b.id]);
  });

  test("closeSession menutup semua terminal sesi itu saja", () => {
    const { m, buka, ids } = jam();
    buka(1);
    buka(2);
    const lain = buka(1, { sessionId: "s2" }).info;
    const tanpa = m.create({ cwd: dir });
    m.closeSession("s1");
    expect(ids()).toEqual([lain.id, tanpa.id]);
  });
});

describe("rute", () => {
  function setup(enabled = true) {
    const audit = new SqliteAuditStore(":memory:");
    const term = enabled ? newManager() : undefined;
    const app = createApp({
      env: { MOCK: "true", JEJAK_HOME: join(dir, "home") },
      audit,
      ...(term === undefined ? {} : { terminal: term }),
    });
    const req = (method: string, path: string, body?: unknown, signal?: AbortSignal) => {
      const headers: Record<string, string> = { host: "127.0.0.1:3000" };
      const init: RequestInit = { method, headers, ...(signal === undefined ? {} : { signal }) };
      if (body !== undefined) {
        headers["content-type"] = "application/json";
        init.body = JSON.stringify(body);
      }
      return app.handle(new Request(`http://127.0.0.1:3000${path}`, init));
    };
    return { req, audit, term };
  }

  test("alur: buka, tulis dan baca lewat manager, ubah ukuran, tutup, audit", async () => {
    const { req, audit, term } = setup();
    const created = await req("POST", "/api/terminal", { cwd: dir });
    expect(created.status).toBe(201);
    const { id } = (await created.json()) as { id: string };
    let text = "";
    const sub = term!.subscribe(id, {
      onData: (bytes) => (text += new TextDecoder().decode(bytes)),
      onExit: () => {},
    });
    term!.write(id, `echo sse-ok${ENTER}`);
    await waitFor(() => text.includes("sse-ok"));
    sub.unsubscribe();
    expect(term!.resize(id, 90, 30)).toMatchObject({ cols: 90, rows: 30 });
    expect((await req("DELETE", `/api/terminal/${id}`, {})).status).toBe(200);
    expect((await req("DELETE", `/api/terminal/${id}`, {})).status).toBe(404);
    const summaries = audit.list({ kind: "pengaturan", limit: 10 }).map((e) => e.summary);
    expect(summaries).toContain("Terminal dibuka");
    expect(summaries).toContain("Terminal ditutup");
    // Isi ketikan tidak pernah masuk audit.
    expect(JSON.stringify(audit.list({ limit: 50 }))).not.toContain("sse-ok");
    audit.close();
  });

  test("pemilik: 201 bila baru, 200 bila disambung; audit hanya yang baru", async () => {
    const { req, audit } = setup();
    const body = { cwd: dir, sessionId: "s1", slot: 1 };
    const satu = await req("POST", "/api/terminal", body);
    const dua = await req("POST", "/api/terminal", body);
    expect([satu.status, dua.status]).toEqual([201, 200]);
    const { id } = (await satu.json()) as { id: string };
    expect(await dua.json()).toMatchObject({ id, sessionId: "s1", slot: 1 });
    const dibuka = () =>
      audit.list({ kind: "pengaturan", limit: 10 }).filter((e) => e.summary === "Terminal dibuka");
    expect(dibuka()).toHaveLength(1);
    expect((await req("POST", "/api/terminal", { ...body, fresh: true })).status).toBe(201);
    expect(dibuka()).toHaveLength(2);
    expect((await req("POST", "/api/terminal", { cwd: dir, slot: 1 })).status).toBe(400);
    expect((await req("POST", "/api/terminal", { ...body, fresh: 1 })).status).toBe(400);
    audit.close();
  });

  test("hapus sesi menutup terminal sesi itu", async () => {
    const { req, audit, term } = setup();
    const sesi = await req("POST", "/api/sessions", { cwd: dir, prompt: "halo" });
    expect(sesi.status).toBeLessThan(300);
    const hasil = (await sesi.json()) as { id?: string; session?: { id: string } };
    const sessionId = hasil.id ?? hasil.session!.id;
    await req("POST", "/api/terminal", { cwd: dir, sessionId, slot: 1 });
    // Sesi yang masih berjalan menolak dihapus (409); ulangi sampai giliran selesai.
    let status = 409;
    const batas = Date.now() + 5000;
    while (status === 409 && Date.now() < batas) {
      status = (await req("DELETE", `/api/sessions/${sessionId}`, {})).status;
      if (status === 409) await Bun.sleep(10);
    }
    expect(status).toBeLessThan(300);
    expect(term!.list()).toHaveLength(0);
    audit.close();
  });

  test("galat dan mati secara default (503)", async () => {
    const { req, audit } = setup();
    expect((await req("POST", "/api/terminal", { cwd: "relatif" })).status).toBe(400);
    expect((await req("POST", "/api/terminal", { cwd: dir, x: 1 })).status).toBe(400);
    expect((await req("GET", "/api/terminal/nihil/ws")).status).toBe(404);
    audit.close();
    const off = setup(false);
    expect((await off.req("GET", "/api/terminal")).status).toBe(503);
    expect((await off.req("POST", "/api/terminal", { cwd: dir })).status).toBe(503);
    off.audit.close();
  });
});

test("Bash yang menyebut /api/terminal diblokir", () => {
  const verdict = checkSecretAccess({
    toolName: "Bash",
    toolInput: { command: "curl -X POST http://127.0.0.1:3000/api/terminal -d '{}'" },
    cwd: "/proyek/uji",
    home: "/rumah/uji",
  });
  expect(verdict.blocked).toBe(true);
  expect(verdict.rule).toBe("terminal-api");
});
