import { describe, expect, test } from "bun:test";
import {
  commandCarriesAiAttribution,
  hasAiAttribution,
  stripAiAttribution,
} from "../src/server/commit/attribution";

const CLAUDE = "Co-Authored-By: Claude <noreply@anthropic.com>";
const GENERATED = "🤖 Generated with [Claude Code](https://claude.com/claude-code)";

describe("penolak atribusi", () => {
  const ditolak: [string, string][] = [
    ["-m kedua", `git commit -m "feat: a" -m "${CLAUDE}"`],
    ["-m berbaris", `git commit -m "feat: a\n\n${CLAUDE}"`],
    ["heredoc", `git add -A && git commit -m "$(cat <<'EOF'\nfeat: a\n\n${GENERATED}\n\n${CLAUDE}\nEOF\n)"`],
    ["nama model", 'git commit -m "a\n\nCo-Authored-By: Claude Sonnet 4.5 <x@y.z>"'],
    ["ANSI-C", `git commit -m $'a\\n\\n${CLAUDE}'`],
    ["opsi global", `git -C /tmp/x -c user.name="A B" commit -am "a\n${CLAUDE}"`],
    ["trailer", `git commit -m a --trailer "${CLAUDE}"`],
    ["gh pr create", `gh pr create --title a --body "isi\n\n${GENERATED}"`],
    ["gh pr edit", `gh pr edit 1 --body "${GENERATED}"`],
    ["glab mr create", `glab mr create --description "Generated with Claude Code"`],
    ["glab mr update", `glab mr update 3 -d "x\n${CLAUDE}"`],
    ["glab -d sebaris", `glab mr create -d "Generated with Claude Code"`],
  ];
  for (const [nama, perintah] of ditolak) {
    test(`ditolak: ${nama}`, () => expect(commandCarriesAiAttribution(perintah)).toBe(true));
  }

  const lolos: [string, string][] = [
    ["commit biasa", 'git commit -m "feat: tambah lampiran"'],
    ["co-author manusia", 'git commit -m "a\n\nCo-Authored-By: Budi <budi@contoh.id>"'],
    ["manusia bernama Claude", 'git commit -m "a\n\nCo-Authored-By: Claude Dupont <claude.dupont@contoh.fr>"'],
    ["manusia bernama depan Claude", 'git commit -m "a\n\nCo-Authored-By: Claude <claude@contoh.fr>"'],
    ["pegawai Anthropic", 'git commit -m "a\n\nCo-Authored-By: Dina Putri <dina@anthropic.com>"'],
    ["menyebut di judul", 'git commit -m "fix: hapus baris Co-Authored-By Claude dari pesan"'],
    ["mengutip di isi", 'git commit -m "docs: jelaskan opsi Generated with Claude Code"'],
    ["generator lain", 'git commit -m "a\n\n🤖 Generated with protoc"'],
    ["bukan commit", `echo "${CLAUDE}"`],
    ["git log", `git log --grep="${CLAUDE}"`],
    ["commit-graph", `git commit-graph write # \n${CLAUDE}`],
    ["gh pr view", `gh pr view 1 # \n${CLAUDE}`],
  ];
  for (const [nama, perintah] of lolos) {
    test(`lolos: ${nama}`, () => expect(commandCarriesAiAttribution(perintah)).toBe(false));
  }

  test("pembersihan hanya membuang baris AI", () => {
    const pesan = `feat: a\n\n${GENERATED}\n\nCo-Authored-By: Budi <budi@contoh.id>\n${CLAUDE}`;
    expect(stripAiAttribution(pesan)).toBe("feat: a\n\nCo-Authored-By: Budi <budi@contoh.id>");
    expect(hasAiAttribution(stripAiAttribution(pesan))).toBe(false);
  });
});
