/**
 * Mesin terminal berbasis xterm.js.
 *
 * xterm dimuat malas (import dinamis) supaya bundel awal tetap ringan; CSS-nya
 * diimpor statis di komponen karena CSS chunk malas tidak dimuat otomatis.
 */

export interface TerminalEngine {
  cols: number;
  rows: number;
  /** `done` dipanggil setelah byte selesai diurai. */
  write(bytes: Uint8Array, done?: () => void): void;
  reset(): void;
  fit(): void;
  focus(): void;
  onData(cb: (text: string) => void): void;
  dispose(): void;
}

export type TerminalEngineFactory = (container: HTMLElement) => Promise<TerminalEngine>;

function cssVar(name: string, fallback: string): string {
  if (typeof getComputedStyle !== "function") return fallback;
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return value === "" ? fallback : value;
}

const DEFAULT_MONO = "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";

/** Tunggu font siap diukur bila Font Loading API tersedia. */
async function waitForFont(family: string): Promise<void> {
  const fonts =
    typeof document === "undefined"
      ? undefined
      : (document as Document & { fonts?: { load?: (font: string) => Promise<unknown> } }).fonts;
  if (fonts === undefined || typeof fonts.load !== "function") return;
  try {
    await fonts.load(`13px ${family}`);
  } catch {
    // font gagal dimuat: ukur dengan font cadangan
  }
}

/** Tema xterm dari variabel CSS efektif (--bg, --ink, --t3). */
export function xtermTheme(): {
  background: string;
  foreground: string;
  cursor: string;
  selectionBackground: string;
} {
  return {
    background: cssVar("--bg", "#1d1c1a"),
    foreground: cssVar("--ink", "#ece9e2"),
    cursor: cssVar("--ink", "#ece9e2"),
    selectionBackground: cssVar("--t3", "#908d85"),
  };
}

/** Opsi dasar xterm; dipisah agar bisa diuji tanpa DOM. */
export function terminalOptions(fontFamily: string) {
  return {
    fontFamily,
    fontSize: 13,
    lineHeight: 1.25,
    cursorBlink: true,
    scrollback: 5000,
    allowProposedApi: false,
    // Warna ANSI bawaan xterm tak mengikuti palet: tanpa batas kontras, kuning,
    // sian, dan putih nyaris hilang di latar terang.
    minimumContrastRatio: 4.5,
  };
}

export const createXtermEngine: TerminalEngineFactory = async (container) => {
  const [{ Terminal }, { FitAddon }] = await Promise.all([
    import("@xterm/xterm"),
    import("@xterm/addon-fit"),
  ]);

  let currentFont = cssVar("--mono", DEFAULT_MONO);
  // Muat font sebelum terminal dibuka dan diukur.
  await waitForFont(currentFont);

  const term = new Terminal({ ...terminalOptions(currentFont), theme: xtermTheme() });
  const fitAddon = new FitAddon();
  term.loadAddon(fitAddon);
  term.open(container);

  let disposed = false;

  const fit = (): void => {
    // Container 0×0 (mis. tab tersembunyi) membuat fit melempar galat.
    if (container.clientWidth === 0 || container.clientHeight === 0) return;
    fitAddon.fit();
  };

  // Ikuti perubahan tema/palet/skema sistem dan font kode selama terminal hidup.
  const observer =
    typeof MutationObserver === "undefined"
      ? undefined
      : new MutationObserver(() => {
          term.options.theme = xtermTheme();
          const nextFont = cssVar("--mono", DEFAULT_MONO);
          if (nextFont !== currentFont) {
            currentFont = nextFont;
            term.options.fontFamily = nextFont;
            void waitForFont(nextFont).then(() => {
              if (!disposed) fit();
            });
          }
        });
  observer?.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["data-theme", "data-palette", "style"],
  });
  const media =
    typeof window !== "undefined" && typeof window.matchMedia === "function"
      ? window.matchMedia("(prefers-color-scheme: dark)")
      : undefined;
  const onMedia = (): void => {
    term.options.theme = xtermTheme();
  };
  media?.addEventListener("change", onMedia);

  return {
    get cols() {
      return term.cols;
    },
    get rows() {
      return term.rows;
    },
    write(bytes: Uint8Array, done?: () => void): void {
      term.write(bytes, done);
    },
    reset(): void {
      term.reset();
    },
    fit,
    focus(): void {
      term.focus();
    },
    onData(cb: (text: string) => void): void {
      term.onData(cb);
    },
    dispose(): void {
      disposed = true;
      observer?.disconnect();
      media?.removeEventListener("change", onMedia);
      term.dispose();
    },
  };
};
