import { describe, expect, test } from "bun:test";
import type { ComponentChild, VNode } from "preact";
import { NaratorSettingsView } from "../src/client/components/NaratorSettings";
import { Select } from "../src/client/components/Select";
import {
  isNaratorSettingsDirty,
  naratorModelOptions,
  naratorProfileOptions,
  parseNaratorSettings,
} from "../src/client/lib/narator-settings";
import type { RegistryView } from "../src/client/lib/registry-view";

function findNodes(node: ComponentChild, predicate: (vnode: VNode) => boolean): VNode[] {
  if (node === null || node === undefined || typeof node === "boolean") return [];
  if (typeof node === "string" || typeof node === "number") return [];
  if (Array.isArray(node)) return node.flatMap((child) => findNodes(child, predicate));
  const vnode = node as VNode;
  if (predicate(vnode)) {
    const children = (vnode.props as { children?: ComponentChild } | undefined)?.children;
    return [vnode, ...findNodes(children, predicate)];
  }
  if (typeof vnode.type === "function") {
    // Jangan jalankan komponen ber-hook seperti Select dalam uji VNode murni.
    if (vnode.type === Select) return [];
    const rendered = (vnode.type as (props: unknown) => ComponentChild)(vnode.props);
    return findNodes(rendered, predicate);
  }
  const children = (vnode.props as { children?: ComponentChild } | undefined)?.children;
  return findNodes(children, predicate);
}

function textOf(node: ComponentChild): string {
  if (node === null || node === undefined || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join("");
  const vnode = node as VNode;
  if (typeof vnode.type === "function") {
    if (vnode.type === Select) return "";
    return textOf((vnode.type as (props: unknown) => ComponentChild)(vnode.props));
  }
  return textOf((vnode.props as { children?: ComponentChild } | undefined)?.children);
}

const REGISTRY_MULTI: RegistryView = {
  activeProfileId: "utama",
  profiles: [
    {
      id: "utama",
      name: "Anthropic",
      hasKey: true,
      models: [
        { id: "claude-sonnet-4-5", label: "Sonnet 4.5" },
        { id: "claude-haiku-4-5", label: "Haiku 4.5" },
      ],
      defaultModel: "claude-sonnet-4-5",
    },
    {
      id: "lokal",
      name: "Lokal",
      hasKey: false,
      models: [],
    },
  ],
};

const NOOP = (): void => {};

describe("narator-settings lib", () => {
  test("parseNaratorSettings membaca bentuk valid dan menolak bentuk asing", () => {
    expect(parseNaratorSettings({})).toEqual({});
    expect(parseNaratorSettings({ profileId: "utama", model: "haiku" })).toEqual({
      profileId: "utama",
      model: "haiku",
    });
    expect(parseNaratorSettings({ profileId: "  ", model: null })).toEqual({});
    expect(parseNaratorSettings(null)).toBeUndefined();
    expect(parseNaratorSettings({ model: 123 })).toBeUndefined();
  });

  test("naratorProfileOptions dan naratorModelOptions menyusun opsi bawaan serta fallback", () => {
    const profOpts = naratorProfileOptions(REGISTRY_MULTI, "hilang");
    expect(profOpts.map((o) => o.value)).toEqual(["", "utama", "lokal", "hilang"]);

    const modelOpts = naratorModelOptions(REGISTRY_MULTI, "", "lama");
    expect(modelOpts?.map((o) => o.value)).toEqual([
      "",
      "claude-sonnet-4-5",
      "claude-haiku-4-5",
      "lama",
    ]);

    // Profil tanpa daftar model mengembalikan undefined supaya tampil input teks.
    expect(naratorModelOptions(REGISTRY_MULTI, "lokal", "")).toBeUndefined();
  });

  test("isNaratorSettingsDirty mendeteksi perubahan dengan benar", () => {
    expect(isNaratorSettingsDirty({ profileId: "", model: "" }, {})).toBe(false);
    expect(isNaratorSettingsDirty({ profileId: "", model: "haiku" }, {})).toBe(true);
    expect(isNaratorSettingsDirty({ profileId: "utama", model: "haiku" }, { profileId: "utama", model: "haiku" })).toBe(false);
  });
});

describe("NaratorSettingsView", () => {
  test("menampilkan judul Model narator, pemilih profil & model, dan tombol Simpan nonaktif bila belum berubah", () => {
    const tree = NaratorSettingsView({
      saved: {},
      draft: { profileId: "", model: "" },
      registry: REGISTRY_MULTI,
      loading: false,
      saving: false,
      savedOk: false,
      error: undefined,
      onProfileChange: NOOP,
      onModelChange: NOOP,
      onSave: NOOP,
      onReset: NOOP,
    }) as unknown as ComponentChild;

    expect(textOf(tree)).toContain("Model narator");
    expect(textOf(tree)).toContain("model sesi yang sedang kamu buka");
    // Profil Bawaan: model ikut sesi yang dibuka, jadi hanya pemilih profil yang tampil.
    const selects = findNodes(tree, (v) => v.type === Select);
    expect(selects).toHaveLength(1);
    const profilOpsi = (selects[0]!.props as unknown as { options: { label: string }[] }).options;
    expect(profilOpsi[0]!.label).toBe("Bawaan (ikut model sesi yang sedang dibuka)");

    const pilihProfil = NaratorSettingsView({
      saved: {},
      draft: { profileId: "utama", model: "" },
      registry: REGISTRY_MULTI,
      loading: false,
      saving: false,
      savedOk: false,
      error: undefined,
      onProfileChange: NOOP,
      onModelChange: NOOP,
      onSave: NOOP,
      onReset: NOOP,
    }) as unknown as ComponentChild;
    expect(findNodes(pilihProfil, (v) => v.type === Select)).toHaveLength(2);

    const submit = findNodes(
      tree,
      (v) => v.type === "button" && (v.props as Record<string, unknown>).type === "submit",
    )[0];
    expect(submit).toBeDefined();
    expect((submit!.props as Record<string, unknown>).disabled).toBe(true);
  });

  test("menampilkan input teks model bila profil tidak mendaftar model dan tombol Pakai bawaan memanggil onReset", () => {
    let resetCalled = false;
    const tree = NaratorSettingsView({
      saved: { profileId: "lokal", model: "qwen-cepat" },
      draft: { profileId: "lokal", model: "qwen-cepat" },
      registry: REGISTRY_MULTI,
      loading: false,
      saving: false,
      savedOk: true,
      error: undefined,
      onProfileChange: NOOP,
      onModelChange: NOOP,
      onSave: NOOP,
      onReset: () => {
        resetCalled = true;
      },
    }) as unknown as ComponentChild;

    const inputs = findNodes(tree, (v) => v.type === "input");
    expect(inputs).toHaveLength(1);
    expect((inputs[0]!.props as Record<string, unknown>).value).toBe("qwen-cepat");
    expect(textOf(tree)).toContain("Tersimpan.");

    const resetBtn = findNodes(
      tree,
      (v) => v.type === "button" && textOf(v) === "Pakai bawaan",
    )[0];
    expect(resetBtn).toBeDefined();
    ((resetBtn!.props as Record<string, unknown>).onClick as () => void)();
    expect(resetCalled).toBe(true);
  });

  test("menampilkan status memuat dan galat dengan role alert", () => {
    const tree = NaratorSettingsView({
      saved: undefined,
      draft: { profileId: "", model: "" },
      registry: undefined,
      loading: true,
      saving: false,
      savedOk: false,
      error: "Gagal memuat",
      onProfileChange: NOOP,
      onModelChange: NOOP,
      onSave: NOOP,
      onReset: NOOP,
    }) as unknown as ComponentChild;

    expect(textOf(tree)).toContain("Memuat pengaturan narator");
    const alerts = findNodes(tree, (v) => (v.props as Record<string, unknown>).role === "alert");
    expect(alerts).toHaveLength(1);
    expect(textOf(alerts[0]!)).toContain("Gagal memuat");
  });
});
