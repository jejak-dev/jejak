import { describe, expect, test } from "bun:test";
import type { ComponentChild, VNode } from "preact";
import { CommitMessageBox, type CommitMessageBoxProps } from "../src/client/components/CommitMessageBox";
import {
  CommitStyleSettingsView,
  commitStylePayload,
  withCommitChoice,
  type CommitStyleSettingsViewProps,
} from "../src/client/components/CommitStyleSettings";
import { createApiClient } from "../src/client/lib/api";
import {
  COMMIT_STYLES,
  DEFAULT_TEMPLATE,
  defaultCommitStyle,
} from "../src/shared/commit-style";

function nodes(node: ComponentChild): VNode<Record<string, unknown>>[] {
  if (node === null || node === undefined || typeof node !== "object") return [];
  if (Array.isArray(node)) return node.flatMap(nodes);
  const vnode = node as VNode<Record<string, unknown>>;
  if (typeof vnode.type === "function") {
    return nodes((vnode.type as (props: unknown) => ComponentChild)(vnode.props));
  }
  return [vnode, ...nodes(vnode.props.children as ComponentChild)];
}

function text(node: ComponentChild): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(text).join("");
  if (node === null || node === undefined || typeof node !== "object") return "";
  return text((node as VNode<{ children?: ComponentChild }>).props.children);
}

function view(patch: Partial<CommitStyleSettingsViewProps> = {}): VNode<Record<string, unknown>>[] {
  return nodes(
    CommitStyleSettingsView({
      form: defaultCommitStyle(),
      loading: false,
      saving: false,
      savedOk: false,
      error: undefined,
      onChoose: () => {},
      onEdit: () => {},
      onSave: () => {},
      ...patch,
    }),
  );
}

describe("kartu Pesan commit", () => {
  test("tiap gaya punya radio dan contoh; atribusi bawaan tanpa nama AI", () => {
    const semua = view();
    const radio = semua.filter((n) => n.type === "input" && n.props.name === "jk-commit-style");
    expect(radio.map((n) => n.props.value)).toEqual([...COMMIT_STYLES]);
    expect(semua.filter((n) => n.type === "pre")).toHaveLength(COMMIT_STYLES.length);
    const tanpa = semua.find((n) => n.props.value === "tanpa");
    expect(tanpa?.props.checked).toBe(true);
    expect(semua.some((n) => n.type === "textarea")).toBe(false);
  });

  test("kustom menampilkan templat, penanda, pratinjau, dan teks sendiri", () => {
    let dipilih: unknown;
    const semua = view({
      form: {
        ...defaultCommitStyle(),
        style: "kustom",
        template: "T {judul}",
        attribution: "kustom",
        customAttribution: "Dibantu: Tim",
      },
      onChoose: (patch) => {
        dipilih = patch;
      },
    });
    expect(semua.some((n) => n.type === "textarea")).toBe(true);
    expect(semua.map((n) => text(n)).join(" ")).toContain("{lingkup}");
    const contoh = semua.filter((n) => n.type === "pre").at(-1);
    expect(text(contoh)).toBe("T Wajibkan lampiran saat simpan draft\n\nDibantu: Tim");
    expect(semua.some((n) => n.props.id === "jk-commit-attribution-text")).toBe(true);
    const inggris = semua.find((n) => n.props.value === "en");
    (inggris?.props.onChange as () => void)();
    expect(dipilih).toEqual({ language: "en" });
  });

  test("gaya kustom memakai templat bawaan; isian belum lengkap tak disimpan", () => {
    expect(withCommitChoice(defaultCommitStyle(), { style: "kustom" }).template).toBe(
      DEFAULT_TEMPLATE,
    );
    expect(commitStylePayload({ ...defaultCommitStyle(), attribution: "kustom" })).toBeUndefined();
    expect(commitStylePayload(defaultCommitStyle())).toEqual(defaultCommitStyle());
  });
});

describe("kotak pesan commit", () => {
  const box = (patch: Partial<CommitMessageBoxProps>) =>
    nodes(
      CommitMessageBox({
        draft: "",
        placeholder: "contoh",
        stagedCount: 1,
        commitEnabled: false,
        commitBusy: false,
        drafting: false,
        error: undefined,
        note: undefined,
        onInput: () => {},
        onCommit: () => {},
        onDraft: () => {},
        onCancelDraft: () => {},
        ...patch,
      }),
    );
  const tombol = (semua: VNode<Record<string, unknown>>[], label: string) =>
    semua.find((n) => n.type === "button" && text(n) === label);

  test("placeholder dan tombol Buat pesan", () => {
    let dibuat = 0;
    const semua = box({ onDraft: () => (dibuat += 1) });
    expect(semua.find((n) => n.type === "textarea")?.props.placeholder).toBe("contoh");
    const buat = tombol(semua, "Buat pesan");
    expect(buat?.props.disabled).toBe(false);
    (buat?.props.onClick as () => void)();
    expect(dibuat).toBe(1);
  });

  test("tanpa staged nonaktif dengan keterangan", () => {
    const semua = box({ stagedCount: 0 });
    expect(tombol(semua, "Buat pesan")?.props.disabled).toBe(true);
    expect(semua.map((n) => text(n)).join(" ")).toContain("Stage perubahan dulu");
  });

  test("saat menyusun bisa dibatalkan dan kotak terkunci", () => {
    let batal = 0;
    const semua = box({ drafting: true, onCancelDraft: () => (batal += 1) });
    (tombol(semua, "Batal menyusun")?.props.onClick as () => void)();
    expect(batal).toBe(1);
    expect(semua.find((n) => n.type === "textarea")?.props.disabled).toBe(true);
  });
});

describe("klien API", () => {
  test("draf membaca pesan dan galat yang datang setelah status 200", async () => {
    const jawab = (body: string) =>
      createApiClient({ fetch: (async () => new Response(body)) as unknown as typeof fetch });
    expect(await jawab('\n\n{"message":"feat: a"}').gitCommitDraft("s")).toEqual({
      message: "feat: a",
    });
    await expect(jawab('{"error":"model gagal"}').gitCommitDraft("s")).rejects.toThrow("model gagal");
  });

  test("gaya commit ditolak bila bentuk respons asing", async () => {
    const api = createApiClient({
      fetch: (async () => new Response('{"style":"x"}')) as unknown as typeof fetch,
    });
    await expect(api.getCommitStyle()).rejects.toThrow("tidak valid");
  });
});
