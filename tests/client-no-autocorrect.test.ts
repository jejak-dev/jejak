import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Kolom ketik pesan tidak boleh dikoreksi otomatis oleh macOS/WebKit
 * (kata diganti saat spasi). Periksa atribut di tiap textarea pesan.
 */
const COMPONENTS: [string, string][] = [
  ["Composer.tsx", 'id="jk-prompt"'],
  ["ReplyBar.tsx", 'id="jk-reply"'],
  ["AsideTab.tsx", 'class="jk-input jk-aside-input"'],
];

function textareaTag(source: string, marker: string): string {
  const at = source.indexOf(marker);
  expect(at).toBeGreaterThan(-1);
  const start = source.lastIndexOf("<textarea", at);
  const end = source.indexOf("/>", at);
  return source.slice(start, end);
}

describe("kolom pesan tanpa koreksi otomatis", () => {
  for (const [file, marker] of COMPONENTS) {
    test(file, () => {
      const source = readFileSync(join(import.meta.dir, "../src/client/components", file), "utf8");
      const tag = textareaTag(source, marker);
      expect(tag).toContain('autocorrect="off"');
      expect(tag).toContain('autocapitalize="off"');
      expect(tag).toContain("spellcheck={false}");
    });
  }
});
