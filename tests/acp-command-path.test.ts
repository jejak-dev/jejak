import { describe, expect, test } from "bun:test";
import { findCommand, resolveCommand } from "../src/server/acp/command-path";

describe("findCommand", () => {
  test("memakai hasil PATH bila ada", () => {
    expect(findCommand("agy", { which: () => "/usr/bin/agy", exists: () => false })).toBe(
      "/usr/bin/agy",
    );
  });

  test("jatuh ke ~/.local/bin saat PATH aplikasi desktop tak memuatnya", () => {
    const path = findCommand("agy", {
      which: () => null,
      home: "/Users/uji",
      exists: (p) => p === "/Users/uji/.local/bin/agy",
    });
    expect(path).toBe("/Users/uji/.local/bin/agy");
  });

  test("null bila tak ada di mana pun", () => {
    expect(findCommand("agy", { which: () => null, exists: () => false })).toBeNull();
  });

  test("jalur dengan pemisah tidak dicari di lokasi umum", () => {
    expect(findCommand("../agy", { which: () => null, exists: () => true })).toBeNull();
  });
});

describe("resolveCommand", () => {
  test("mengganti elemen pertama dan mempertahankan argumen", () => {
    const argv = resolveCommand(["agy", "acp"], {
      which: () => null,
      home: "/Users/uji",
      exists: (p) => p.endsWith("/.local/bin/agy"),
    });
    expect(argv).toEqual(["/Users/uji/.local/bin/agy", "acp"]);
  });

  test("tak berubah bila perintah tak ditemukan", () => {
    expect(resolveCommand(["agy", "acp"], { which: () => null, exists: () => false })).toEqual([
      "agy",
      "acp",
    ]);
  });
});
