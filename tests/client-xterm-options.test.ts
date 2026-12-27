import { describe, expect, test } from "bun:test";
import { terminalOptions } from "../src/client/lib/xterm-engine";

describe("opsi terminal", () => {
  test("warna teks dijaga minimal 4,5:1 terhadap latar", () => {
    expect(terminalOptions("monospace").minimumContrastRatio).toBe(4.5);
  });

  test("font mengikuti pilihan yang diberikan", () => {
    expect(terminalOptions('"Jejak Fira Code", monospace').fontFamily).toBe(
      '"Jejak Fira Code", monospace',
    );
  });
});
