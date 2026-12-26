/**
 * Data palet warna antarmuka (8 warna sumber per varian).
 *
 * Diambil dari Kabmo (MIT, Copyright (c) 2026 Wijanarko Putra Rajeb) yang
 * mem-port sebagian nilai dari OpenChamber (MIT). Nilai warna disalin apa
 * adanya; jangan ubah warna di sini, ubah penurunannya di palette-css.ts.
 */

export type PaletteId =
  | "jejak"
  | "catppuccin"
  | "tokyonight"
  | "nord"
  | "gruvbox"
  | "dracula"
  | "solarized"
  | "rose-pine"
  | "github"
  | "everforest"
  | "kanagawa"
  | "ayu"
  | "onedarkpro";

export interface PaletteSwatch {
  canvas: string;
  paper: string;
  ink: string;
  error: string;
  success: string;
  info: string;
  warning: string;
  meta: string;
}

export interface PaletteFamily {
  id: PaletteId;
  name: string;
  light: PaletteSwatch;
  dark: PaletteSwatch;
}

export const PALETTE_STORAGE_KEY = "jejak.palette";

export const DEFAULT_PALETTE: PaletteId = "jejak";

/**
 * Keluarga palet: `jejak` bawaan (warna styles.css) lalu 12 keluarga
 * lain dengan varian terang dan gelap.
 */
export const PALETTES: readonly PaletteFamily[] = [
  {
    id: "jejak",
    name: "Jejak",
    light: {
      canvas: "#faf9f6",
      paper: "#ffffff",
      ink: "#1f1e1b",
      error: "#b3402f",
      success: "#2e7a4d",
      info: "#1d5fb3",
      warning: "#9e5c0c",
      meta: "#ba96cd",
    },
    dark: {
      canvas: "#1d1c1a",
      paper: "#262523",
      ink: "#ece9e2",
      error: "#f08a7a",
      success: "#6cc08b",
      info: "#7ab3f0",
      warning: "#e0a24a",
      meta: "#966eb4",
    },
  },
  {
    id: "catppuccin",
    name: "Catppuccin",
    light: {
      canvas: "#fff6f4",
      paper: "#fbefea",
      ink: "#2e314a",
      error: "#D20F39",
      success: "#40A02B",
      info: "#04A5E5",
      warning: "#DF8E1D",
      meta: "#7287FD",
    },
    dark: {
      canvas: "#1E1E2E",
      paper: "#282841",
      ink: "#CDD6F4",
      error: "#F38BA8",
      success: "#A6D189",
      info: "#89DCEB",
      warning: "#F4B8E4",
      meta: "#7d8fff",
    },
  },
  {
    id: "tokyonight",
    name: "Tokyo Night",
    light: {
      canvas: "#E1E2E7",
      paper: "#dee0ee",
      ink: "#273153",
      error: "#C94060",
      success: "#587539",
      info: "#007197",
      warning: "#8C6C3E",
      meta: "#2E7DE9",
    },
    dark: {
      canvas: "#0F111A",
      paper: "#131629",
      ink: "#C0CAF5",
      error: "#F7768E",
      success: "#9ECE6A",
      info: "#7DCFFF",
      warning: "#E0AF68",
      meta: "#7AA2F7",
    },
  },
  {
    id: "nord",
    name: "Nord",
    light: {
      canvas: "#ECEFF4",
      paper: "#e7ebf5",
      ink: "#2E3440",
      error: "#BF616A",
      success: "#8FBCBB",
      info: "#81A1C1",
      warning: "#D08770",
      meta: "#5E81AC",
    },
    dark: {
      canvas: "#1F2430",
      paper: "#1C202A",
      ink: "#E5E9F0",
      error: "#BF616A",
      success: "#A3BE8C",
      info: "#81A1C1",
      warning: "#D08770",
      meta: "#88C0D0",
    },
  },
  {
    id: "gruvbox",
    name: "Gruvbox",
    light: {
      canvas: "#f8f1d5",
      paper: "#efebcd",
      ink: "#3C3836",
      error: "#9D0006",
      success: "#79740E",
      info: "#8F3F71",
      warning: "#B57614",
      meta: "#076678",
    },
    dark: {
      canvas: "#282828",
      paper: "#25292b",
      ink: "#EBDBB2",
      error: "#FB4934",
      success: "#B8BB26",
      info: "#D3869B",
      warning: "#FABD2F",
      meta: "#83A598",
    },
  },
  {
    id: "dracula",
    name: "Dracula",
    light: {
      canvas: "#F8F8F2",
      paper: "#eeeee5",
      ink: "#1F1F2F",
      error: "#D9536F",
      success: "#2FBF71",
      info: "#1D7FC5",
      warning: "#F7A14D",
      meta: "#7C6BF5",
    },
    dark: {
      canvas: "#14151F",
      paper: "#161722",
      ink: "#F8F8F2",
      error: "#FF5555",
      success: "#50FA7B",
      info: "#8BE9FD",
      warning: "#FFB86C",
      meta: "#BD93F9",
    },
  },
  {
    id: "solarized",
    name: "Solarized",
    light: {
      canvas: "#FDF6E3",
      paper: "#FAF3DC",
      ink: "#586E75",
      error: "#DC322F",
      success: "#859900",
      info: "#2AA198",
      warning: "#B58900",
      meta: "#268BD2",
    },
    dark: {
      canvas: "#001e25",
      paper: "#052832",
      ink: "#93A1A1",
      error: "#DC322F",
      success: "#859900",
      info: "#2AA198",
      warning: "#B58900",
      meta: "#278BD2",
    },
  },
  {
    id: "rose-pine",
    name: "Rose Pine",
    light: {
      canvas: "#fbf5ef",
      paper: "#f5ede7",
      ink: "#464061",
      error: "#942a50",
      success: "#347846",
      info: "#0c4b62",
      warning: "#965f0b",
      meta: "#177394",
    },
    dark: {
      canvas: "#12101d",
      paper: "#1c1a28",
      ink: "#dbdade",
      error: "#eb6f92",
      success: "#80b888",
      info: "#9ccfd8",
      warning: "#f6c177",
      meta: "#9ccfd8",
    },
  },
  {
    id: "github",
    name: "GitHub",
    light: {
      canvas: "#ffffff",
      paper: "#f5f5f4",
      ink: "#464a4e",
      error: "#8f0617",
      success: "#105122",
      info: "#09448f",
      warning: "#664407",
      meta: "#0f69d8",
    },
    dark: {
      canvas: "#0a0e14",
      paper: "#13171e",
      ink: "#d7d8da",
      error: "#f85149",
      success: "#3fb950",
      info: "#83afe0",
      warning: "#e3b341",
      meta: "#58a6ff",
    },
  },
  {
    id: "everforest",
    name: "Everforest",
    light: {
      canvas: "#fdf8e8",
      paper: "#f5f2e2",
      ink: "#3b474e",
      error: "#c4222a",
      success: "#66731b",
      info: "#366eaa",
      warning: "#ad5410",
      meta: "#65740b",
    },
    dark: {
      canvas: "#1c252b",
      paper: "#222c32",
      ink: "#f0efed",
      error: "#e67e80",
      success: "#a7c080",
      info: "#83afe0",
      warning: "#e69875",
      meta: "#a7c080",
    },
  },
  {
    id: "kanagawa",
    name: "Kanagawa",
    light: {
      canvas: "#f6f3d6",
      paper: "#eae4bf",
      ink: "#545464",
      error: "#E82424",
      success: "#6F894E",
      info: "#4D699B",
      warning: "#DE9800",
      meta: "#4D699B",
    },
    dark: {
      canvas: "#1F1F28",
      paper: "#2A2A37",
      ink: "#DCD7BA",
      error: "#E82424",
      success: "#98BB6C",
      info: "#7E9CD8",
      warning: "#FF9E3B",
      meta: "#7FB4CA",
    },
  },
  {
    id: "ayu",
    name: "Ayu",
    light: {
      canvas: "#FDFAF4",
      paper: "#faf6ed",
      ink: "#394049",
      error: "#E6656A",
      success: "#5FB978",
      info: "#2F9BCE",
      warning: "#EA9F41",
      meta: "#4AA8C8",
    },
    dark: {
      canvas: "#0F1419",
      paper: "#17202a",
      ink: "#D6DAE0",
      error: "#F58572",
      success: "#78D05C",
      info: "#66C6F1",
      warning: "#E4A75C",
      meta: "#3FB7E3",
    },
  },
  {
    id: "onedarkpro",
    name: "One Dark Pro",
    light: {
      canvas: "#F5F6F8",
      paper: "#f0f5fa",
      ink: "#2B303B",
      error: "#E06C75",
      success: "#4FA66D",
      info: "#61AFEF",
      warning: "#D19A66",
      meta: "#528BFF",
    },
    dark: {
      canvas: "#1E222A",
      paper: "#232832",
      ink: "#ABB2BF",
      error: "#E06C75",
      success: "#98C379",
      info: "#56B6C2",
      warning: "#E5C07B",
      meta: "#61AFEF",
    },
  },
];

export function isPaletteId(value: unknown): value is PaletteId {
  return typeof value === "string" && PALETTES.some((item) => item.id === value);
}

export function parsePalette(value: unknown): PaletteId {
  return isPaletteId(value) ? value : DEFAULT_PALETTE;
}

export function paletteById(id: PaletteId): PaletteFamily {
  return PALETTES.find((item) => item.id === id) ?? PALETTES[0]!;
}

export function loadPalette(storage: Pick<Storage, "getItem"> | undefined): PaletteId {
  try {
    return parsePalette(storage?.getItem(PALETTE_STORAGE_KEY));
  } catch {
    return DEFAULT_PALETTE;
  }
}

export function savePalette(storage: Pick<Storage, "setItem"> | undefined, id: PaletteId): void {
  try {
    storage?.setItem(PALETTE_STORAGE_KEY, id);
  } catch {
    // penyimpanan diblokir: pilihan berlaku untuk sesi ini saja
  }
}
