/**
 * Mengenali perintah Bash yang menulis atau sekadar menyebut `.env` tanpa
 * menampilkan isinya (membuat baru, menambah baris, `sed -i`, `chmod`, dst.).
 *
 * Kata yang aman ditutupi `x` sepanjang aslinya, lalu pemindai rahasia biasa
 * memeriksa sisa perintah. Perintah yang tak terurai tidak dibebaskan sama
 * sekali. Ini upaya terbaik, sama seperti pemindai Bash itu sendiri.
 */

type Redirect = "read" | "write" | "append" | "other";

interface Word {
  text: string;
  start: number;
  end: number;
  redirect?: Redirect;
  /** Seluruh kata berada dalam sepasang tanda petik tunggal. */
  single: boolean;
  /** Memuat ekspansi shell, jadi nilainya tak diketahui. */
  dynamic: boolean;
}

interface Heredoc {
  start: number;
  end: number;
  quoted: boolean;
}

interface SimpleCommand {
  words: Word[];
  heredocs: Heredoc[];
  terminator: string;
}

export interface EnvWriteContext {
  /** Folder kerja; `undefined` bila tak diketahui (mis. setelah `cd "$X"`). */
  cwd: string | undefined;
  /** Perintah berjalan di mesin lain, jadi keberadaan berkas tak bisa dicek. */
  remote: boolean;
}

export interface EnvWriteHooks {
  /** Apakah jalur ini `.env`/`.env.*` yang boleh ditulis (bukan contoh publik). */
  isEnv(path: string, context: EnvWriteContext): boolean;
  /** Apakah jalur sudah ada; hanya dipanggil untuk jalur lokal yang diketahui. */
  exists(path: string, cwd: string): boolean;
  isAbsolute(path: string): boolean;
  resolve(cwd: string, path: string): string;
  /** Indeks tujuan `cp` yang aman pada daftar token satu perintah. */
  cpTargets(tokens: readonly string[], cwd: string): Set<number>;
}

const KEYWORDS = new Set(["if", "then", "else", "elif", "do", "while", "until", "!", "{", "time"]);
const NO_READ = new Set(["ls", "stat", "chmod", "chown", "touch", "test", "[", "[[", "echo", "printf"]);
/** Perintah yang keluarannya memuat nama berkas; berbahaya bila dialirkan ke pembaca. */
const PRINTS_NAME = new Set(["ls", "echo", "printf"]);
const SAFE_PIPE = new Set(["head", "tail", "wc", "grep", "sort", "tr", "cut", "tee"]);
const EXCLUDERS = new Set(["tar", "rsync", "grep"]);
const SHELLS = new Set(["bash", "sh", "zsh"]);
const RERUNNERS = new Set(["xargs", "eval", "parallel"]);
const MAX_NESTING = 2;

function baseName(text: string): string {
  return text.split(/[\\/]+/).pop() ?? text;
}

/** Posisi setelah kurung penutup yang sepadan; -1 bila tak ada. */
function skipParens(text: string, open: number): number {
  let depth = 0;
  for (let i = open; i < text.length; i += 1) {
    const char = text[i];
    if (char === "\\") i += 1;
    else if (char === "'") {
      i = text.indexOf("'", i + 1);
      if (i < 0) return -1;
    } else if (char === "(") depth += 1;
    else if (char === ")") {
      depth -= 1;
      if (depth === 0) return i + 1;
    }
  }
  return -1;
}

/** Urai perintah menjadi perintah sederhana; `undefined` bila tak yakin. */
function parse(text: string): SimpleCommand[] | undefined {
  const commands: SimpleCommand[] = [];
  let current: SimpleCommand = { words: [], heredocs: [], terminator: "" };
  let word: Word | undefined;
  let redirect: Redirect | undefined;
  let heredocNext: { stripTabs: boolean } | undefined;
  let pending: Array<{ owner: SimpleCommand; delimiter: string; quoted: boolean; stripTabs: boolean }> = [];
  let i = 0;

  const open = (): Word => {
    word ??= { text: "", start: i, end: i, single: false, dynamic: false };
    return word;
  };
  const closeWord = (): void => {
    if (word === undefined) return;
    word.end = i;
    if (heredocNext !== undefined) {
      const raw = text.slice(word.start, word.end);
      pending.push({
        owner: current,
        delimiter: word.text,
        quoted: /['"\\]/.test(raw),
        stripTabs: heredocNext.stripTabs,
      });
      heredocNext = undefined;
    } else {
      if (redirect !== undefined) word.redirect = redirect;
      current.words.push(word);
    }
    redirect = undefined;
    word = undefined;
  };
  /** Tutup perintah; `false` bila pengalihan tak punya sasaran. */
  const closeCommand = (terminator: string): boolean => {
    closeWord();
    if (redirect !== undefined || heredocNext !== undefined) return false;
    current.terminator = terminator;
    if (current.words.length > 0) commands.push(current);
    current = { words: [], heredocs: [], terminator: "" };
    return true;
  };

  while (i < text.length) {
    const char = text[i]!;
    const next = text[i + 1];
    if (char === " " || char === "\t" || char === "\r") {
      closeWord();
      i += 1;
    } else if (char === "\\") {
      if (next === undefined) return undefined;
      if (next !== "\n") open().text += next;
      i += 2;
    } else if (char === "\n") {
      if (!closeCommand("\n")) return undefined;
      i += 1;
      for (const doc of pending) {
        const start = i;
        for (;;) {
          if (i >= text.length) return undefined;
          const newline = text.indexOf("\n", i);
          const stop = newline < 0 ? text.length : newline;
          const line = text.slice(i, stop);
          const lineStart = i;
          i = Math.min(text.length, stop + 1);
          if ((doc.stripTabs ? line.replace(/^\t+/, "") : line) === doc.delimiter) {
            doc.owner.heredocs.push({ start, end: lineStart, quoted: doc.quoted });
            break;
          }
        }
      }
      pending = [];
    } else if (char === "#" && word === undefined) {
      const newline = text.indexOf("\n", i);
      i = newline < 0 ? text.length : newline;
    } else if (char === "'") {
      const close = text.indexOf("'", i + 1);
      if (close < 0) return undefined;
      const fresh = word === undefined;
      const target = open();
      target.text += text.slice(i + 1, close);
      i = close + 1;
      const after = text[i];
      target.single = fresh && (after === undefined || /[\s;&|<>)]/.test(after));
    } else if (char === '"') {
      const target = open();
      i += 1;
      while (i < text.length && text[i] !== '"') {
        if (text[i] === "\\" && i + 1 < text.length) i += 1;
        else if (text[i] === "$" || text[i] === "`") target.dynamic = true;
        target.text += text[i];
        i += 1;
      }
      if (i >= text.length) return undefined;
      i += 1;
    } else if ((char === "$" || char === "<" || char === ">") && next === "(") {
      const target = open();
      target.dynamic = true;
      target.text += "$()";
      i = skipParens(text, i + 1);
      if (i < 0) return undefined;
    } else if (char === "`") {
      const close = text.indexOf("`", i + 1);
      if (close < 0) return undefined;
      const target = open();
      target.dynamic = true;
      target.text += "$()";
      i = close + 1;
    } else if (char === "(") {
      // Subshell: isinya tidak diurai, jadi tak ada yang dibebaskan di dalamnya.
      closeWord();
      i = skipParens(text, i);
      if (i < 0) return undefined;
    } else if (char === ")") {
      return undefined;
    } else if (char === "<" || char === ">" || (char === "&" && next === ">")) {
      if (word !== undefined && /^\d+$/.test(word.text)) word = undefined;
      closeWord();
      if (redirect !== undefined || heredocNext !== undefined) return undefined;
      const op = /^(?:&>>|&>|<<<|<<-|<<|<&|<>|<|>>|>\||>&|>)/.exec(text.slice(i, i + 3))![0];
      if (op === "<<" || op === "<<-") heredocNext = { stripTabs: op === "<<-" };
      else if (op === ">>" || op === "&>>") redirect = "append";
      else if (op === ">" || op === ">|" || op === "&>") redirect = "write";
      else redirect = op === "<" ? "read" : "other";
      i += op.length;
    } else if (char === ";" || char === "&" || char === "|") {
      const op = /^(?:&&|\|\||\|&|;;|[;&|])/.exec(text.slice(i, i + 2))![0];
      if (!closeCommand(op === "|&" ? "|" : op)) return undefined;
      i += op.length;
    } else {
      const target = open();
      if (char === "$") target.dynamic = true;
      target.text += char;
      i += 1;
    }
  }
  if (!closeCommand("") || pending.length > 0) return undefined;
  return commands;
}

/** Kata perintah tanpa pengalihan, kata kunci shell, dan penugasan di depan. */
function argumentsOf(command: SimpleCommand): Word[] {
  const args = command.words.filter((word) => word.redirect === undefined);
  while (args.length > 0 && (KEYWORDS.has(args[0]!.text) || /^\w+=/.test(args[0]!.text))) {
    args.shift();
  }
  return args;
}

function nameOf(command: SimpleCommand | undefined): string {
  return command === undefined ? "" : baseName(argumentsOf(command)[0]?.text ?? "");
}

/** `sed` yang hanya mengubah berkas di tempat, tanpa mencetak isinya. */
function isInPlaceSed(args: readonly Word[]): boolean {
  let inPlace = false;
  for (const { text } of args.slice(1)) {
    if (/\/dev\/(?:std|tty|fd)/.test(text)) return false;
    if (text === "--quiet" || text === "--silent" || /^-[A-Za-z]*n/.test(text)) return false;
    if (/^-[Er]*i/.test(text) || text.startsWith("--in-place")) inPlace = true;
  }
  return inPlace;
}

function gitSubcommand(args: readonly Word[]): string {
  for (let index = 1; index < args.length; index += 1) {
    const text = args[index]!.text;
    if (text === "-C" || text === "-c") index += 1;
    else if (!text.startsWith("-")) return text;
  }
  return "";
}

function collect(
  text: string,
  offset: number,
  context: EnvWriteContext,
  hooks: EnvWriteHooks,
  nesting: number,
  ranges: Array<[number, number]>,
): void {
  const commands = parse(text);
  if (commands === undefined) return;
  if (commands.some((command) => RERUNNERS.has(nameOf(command)))) return;

  let cwd = context.cwd;
  const here = (): EnvWriteContext => ({ cwd, remote: context.remote });
  const isEnv = (word: Word): boolean => hooks.isEnv(word.text, here());
  const isNew = (word: Word): boolean => {
    if (context.remote) return true;
    if (word.dynamic) return false;
    if (cwd === undefined && !hooks.isAbsolute(word.text)) return false;
    return !hooks.exists(word.text, cwd ?? "/");
  };
  const cover = (word: Word): void => {
    ranges.push([offset + word.start, offset + word.end]);
  };

  commands.forEach((command, position) => {
    const args = argumentsOf(command);
    const name = nameOf(command);
    const piped = command.terminator === "|";
    const operands = args.slice(1);

    for (const word of command.words) {
      if (!isEnv(word)) continue;
      if (word.redirect === "append" || (word.redirect === "write" && isNew(word))) cover(word);
    }

    if (name === "cd" || name === "pushd" || name === "popd") {
      const target = operands[0];
      if (name !== "cd" || target === undefined || target.dynamic || target.text.startsWith("-")) {
        cwd = undefined;
      } else if (cwd !== undefined || hooks.isAbsolute(target.text)) {
        cwd = hooks.resolve(cwd ?? "/", target.text);
      }
      return;
    }

    const pipeSafe =
      !piped || !PRINTS_NAME.has(name) || SAFE_PIPE.has(nameOf(commands[position + 1]));
    const git = name === "git" ? gitSubcommand(args) : "";
    if (
      (NO_READ.has(name) && pipeSafe) ||
      (name === "sed" && isInPlaceSed(args)) ||
      ((git === "check-ignore" || git === "ls-files") && !piped)
    ) {
      operands.filter(isEnv).forEach(cover);
    } else if (name === "tee") {
      const append = operands.some((word) => word.text === "-a" || word.text === "--append");
      operands.filter((word) => isEnv(word) && (append || isNew(word))).forEach(cover);
    } else if (name === "cp" && cwd !== undefined && !args.some((word) => word.dynamic)) {
      for (const index of hooks.cpTargets(["cp", ...operands.map((word) => word.text)], cwd)) {
        cover(args[index]!);
      }
    } else if (EXCLUDERS.has(name)) {
      operands.forEach((word, index) => {
        if (word.text.startsWith("--exclude=")) cover(word);
        else if (operands[index - 1]?.text === "--exclude" && isEnv(word)) cover(word);
      });
    }

    const script = operands.at(-1);
    if (script?.single === true && nesting < MAX_NESTING) {
      const inner = text.slice(script.start + 1, script.end - 1);
      const start = offset + script.start + 1;
      if (name === "ssh") {
        collect(inner, start, { cwd: undefined, remote: true }, hooks, nesting + 1, ranges);
      } else if (SHELLS.has(name) && /^-[a-z]*c$/.test(operands.at(-2)?.text ?? "")) {
        collect(inner, start, here(), hooks, nesting + 1, ranges);
      }
    }

    // Heredoc ke `cat`/`tee` adalah isi berkas, bukan perintah.
    if ((name === "cat" || name === "tee") && !piped) {
      for (const doc of command.heredocs) {
        const body = text.slice(doc.start, doc.end);
        if (!doc.quoted && /\$\(|`/.test(body)) continue;
        for (const match of body.matchAll(/[^\s'"`=;&|<>()]*\.env[^\s'"`=;&|<>()]*/g)) {
          if (!hooks.isEnv(match[0], here())) continue;
          const start = offset + doc.start + match.index;
          ranges.push([start, start + match[0].length]);
        }
      }
    }
  });
}

/** Perintah yang sama dengan sebutan `.env` yang aman ditutupi `x`. */
export function coverEnvWrites(command: string, cwd: string, hooks: EnvWriteHooks): string {
  if (!command.includes(".env")) return command;
  const ranges: Array<[number, number]> = [];
  collect(command, 0, { cwd, remote: false }, hooks, 0, ranges);
  let result = command;
  for (const [start, end] of ranges) {
    result = result.slice(0, start) + "x".repeat(end - start) + result.slice(end);
  }
  return result;
}
