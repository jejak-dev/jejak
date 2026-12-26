import { useEffect, useState } from "preact/hooks";
import type { VNode } from "preact";
import { loadPalette, PALETTES, type PaletteFamily, type PaletteId, type PaletteSwatch } from "../lib/palettes";
import {
  safeStorage,
  setFontPref,
  setPalettePref,
  setSurfacePref,
  setThemePref,
  subscribeAppearance,
  systemDarkMedia,
} from "../lib/appearance";
import { loadTheme, themeLabel, type ThemePref } from "../lib/theme";
import {
  glassRenderedSolid,
  loadSurface,
  reducedTransparencyMedia,
  SURFACES,
  surfaceLabel,
  type SurfacePref,
} from "../lib/surface";
import { DEFAULT_FONTS, FONT_SLOTS, loadFonts, type FontPrefs } from "../lib/fonts";
import { Select } from "./Select";

const MODES: readonly ThemePref[] = ["system", "light", "dark"];

/** Titik contoh warna: latar, tinta, aksen, dan tiga status. */
const DOT_KEYS: readonly (keyof PaletteSwatch)[] = [
  "canvas",
  "ink",
  "meta",
  "success",
  "warning",
  "error",
];

export interface AppearanceSettingsViewProps {
  theme: ThemePref;
  palette: PaletteId;
  surface: SurfacePref;
  /** Varian efektif untuk titik contoh (true = gelap). */
  dark: boolean;
  /** True bila peramban menampilkan glass sebagai solid (tanpa blur). */
  solid?: boolean;
  /** Pilihan font per slot; bawaan bila tidak diberikan. */
  fonts?: FontPrefs;
  onThemeChange: (pref: ThemePref) => void;
  onPaletteChange: (id: PaletteId) => void;
  onSurfaceChange: (pref: SurfacePref) => void;
  onFontChange?: (prefs: FontPrefs) => void;
}

const FONT_PREVIEW: Record<string, string> = {
  ui: "Teks antarmuka: Jejak cepat membaca berkas.",
  reading: "Teks jawaban dan judul tampil dengan font ini.",
  code: "const nilai = 0 != 1; // => O0 l1",
};

function effectiveDark(theme: ThemePref, systemDark: boolean): boolean {
  if (theme === "dark") return true;
  if (theme === "light") return false;
  return systemDark;
}

function nextByKey<T>(items: readonly T[], current: T, key: string): T | undefined {
  const index = items.indexOf(current);
  if (index < 0) return undefined;
  if (key === "ArrowRight" || key === "ArrowDown") {
    return items[(index + 1) % items.length];
  }
  if (key === "ArrowLeft" || key === "ArrowUp") {
    return items[(index - 1 + items.length) % items.length];
  }
  if (key === "Home") return items[0];
  if (key === "End") return items[items.length - 1];
  return undefined;
}

/** Pindahkan fokus ke pilihan lain dalam grup yang sama (roving tabindex). */
function focusOption(from: EventTarget | null, selector: string): void {
  const group = (from as HTMLElement | null)?.parentElement;
  group?.querySelector?.<HTMLElement>(selector)?.focus();
}

/** Tampilan pengaturan Mode + Palet tanpa hook; dipakai uji render. */
export function AppearanceSettingsView({
  theme,
  palette,
  surface,
  dark,
  solid = false,
  fonts = DEFAULT_FONTS,
  onThemeChange,
  onPaletteChange,
  onSurfaceChange,
  onFontChange = () => {},
}: AppearanceSettingsViewProps): VNode {
  const modeIds = MODES;
  const paletteIds = PALETTES.map((item) => item.id);
  const surfaceIds = SURFACES;

  return (
    <section class="jk-feature-settings jk-appearance" aria-labelledby="jk-appearance-title">
      <h2 class="jk-feature-title" id="jk-appearance-title">
        Tampilan
      </h2>
      <p class="jk-help">
        Pilih mode terang atau gelap, palet warna antarmuka, permukaan, dan font. Pilihan
        disimpan di perangkat ini saja.
      </p>

      <div class="jk-appearance-group">
        <h3 class="jk-appearance-subtitle" id="jk-appearance-mode-title">
          Mode
        </h3>
        <div
          class="jk-appearance-modes"
          role="radiogroup"
          aria-labelledby="jk-appearance-mode-title"
        >
          {modeIds.map((pref) => {
            const checked = theme === pref;
            return (
              <button
                key={pref}
                type="button"
                role="radio"
                aria-checked={checked}
                tabIndex={checked ? 0 : -1}
                class={`jk-pill-btn jk-appearance-mode${checked ? " jk-appearance-active" : ""}`}
                data-theme-option={pref}
                onClick={() => onThemeChange(pref)}
                onKeyDown={(event) => {
                  const next = nextByKey(modeIds, pref, event.key);
                  if (next !== undefined) {
                    event.preventDefault();
                    focusOption(event.currentTarget, `[data-theme-option="${next}"]`);
                    onThemeChange(next);
                  }
                }}
              >
                {themeLabel(pref)}
              </button>
            );
          })}
        </div>
      </div>

      <div class="jk-appearance-group">
        <h3 class="jk-appearance-subtitle" id="jk-appearance-palette-title">
          Palet warna
        </h3>
        <div
          class="jk-appearance-grid"
          role="radiogroup"
          aria-labelledby="jk-appearance-palette-title"
        >
          {PALETTES.map((family: PaletteFamily) => {
            const checked = palette === family.id;
            const swatch = dark ? family.dark : family.light;
            return (
              <button
                key={family.id}
                type="button"
                role="radio"
                aria-checked={checked}
                tabIndex={checked ? 0 : -1}
                class={`jk-appearance-palette${checked ? " jk-appearance-active" : ""}`}
                data-palette-option={family.id}
                onClick={() => onPaletteChange(family.id)}
                onKeyDown={(event) => {
                  const next = nextByKey(paletteIds, family.id, event.key);
                  if (next !== undefined) {
                    event.preventDefault();
                    focusOption(event.currentTarget, `[data-palette-option="${next}"]`);
                    onPaletteChange(next);
                  }
                }}
              >
                <span class="jk-appearance-palette-head">
                  <span class="jk-appearance-palette-name">{family.name}</span>
                  <span class="jk-appearance-check" aria-hidden="true">
                    {checked ? "✓" : ""}
                  </span>
                </span>
                <span class="jk-appearance-dots" aria-hidden="true">
                  {DOT_KEYS.map((key) => (
                    <span
                      key={key}
                      class="jk-appearance-dot"
                      style={{ background: swatch[key] }}
                    />
                  ))}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      <div class="jk-appearance-group">
        <h3 class="jk-appearance-subtitle" id="jk-appearance-surface-title">
          Permukaan
        </h3>
        <div
          class="jk-appearance-modes"
          role="radiogroup"
          aria-labelledby="jk-appearance-surface-title"
        >
          {surfaceIds.map((pref) => {
            const checked = surface === pref;
            return (
              <button
                key={pref}
                type="button"
                role="radio"
                aria-checked={checked}
                tabIndex={checked ? 0 : -1}
                class={`jk-pill-btn jk-appearance-mode${checked ? " jk-appearance-active" : ""}`}
                data-surface-option={pref}
                onClick={() => onSurfaceChange(pref)}
                onKeyDown={(event) => {
                  const next = nextByKey(surfaceIds, pref, event.key);
                  if (next !== undefined) {
                    event.preventDefault();
                    focusOption(event.currentTarget, `[data-surface-option="${next}"]`);
                    onSurfaceChange(next);
                  }
                }}
              >
                {surfaceLabel(pref)}
              </button>
            );
          })}
        </div>
        <p class="jk-help">
          Glass menampilkan aura warna di balik bidang dan permukaan melayang buram. Classic
          memakai latar solid seperti semula.
        </p>
        {solid && (
          <p class="jk-help jk-appearance-solid" role="note">
            Perangkat ini menampilkan permukaan Glass sebagai solid (blur tidak didukung atau
            pengurangan transparansi aktif).
          </p>
        )}
      </div>

      <div class="jk-appearance-group">
        <h3 class="jk-appearance-subtitle" id="jk-appearance-font-title">
          Font
        </h3>
        <p class="jk-help" id="jk-appearance-font-help">
          Font bundel memakai huruf Latin; Kustom hanya berlaku bila font terpasang di perangkat.
        </p>
        <div class="jk-font-list">
          {FONT_SLOTS.map((slot) => {
            const choice = fonts[slot.id];
            const selectId = `jk-font-${slot.id}`;
            return (
              <div class="jk-font-row" key={slot.id}>
                <div class="jk-font-row-head">
                  <label class="jk-font-label" for={selectId}>
                    {slot.label}
                  </label>
                  <Select
                    id={selectId}
                    value={choice.id}
                    options={slot.options.map((option) => ({
                      value: option.id,
                      label: option.label,
                    }))}
                    onChange={(value) =>
                      onFontChange({ ...fonts, [slot.id]: { ...choice, id: value } })
                    }
                  />
                </div>
                {choice.id === "custom" && (
                  <div class="jk-font-custom">
                    <input
                      class="jk-input"
                      type="text"
                      value={choice.name ?? ""}
                      aria-label="Nama font yang terpasang di perangkat"
                      placeholder="Nama font yang terpasang di perangkat"
                      onInput={(event) =>
                        onFontChange({
                          ...fonts,
                          [slot.id]: {
                            id: "custom",
                            name: (event.currentTarget as HTMLInputElement).value,
                          },
                        })
                      }
                    />
                  </div>
                )}
                <p class={`jk-font-preview jk-font-preview-${slot.id}`}>
                  {FONT_PREVIEW[slot.id] ?? ""}
                </p>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}

/** Kartu Tampilan di Pengaturan: Mode dan Palet warna. */
export function AppearanceSettings(): VNode {
  const [state, setState] = useState(() => {
    const storage = safeStorage();
    return {
      theme: loadTheme(storage),
      palette: loadPalette(storage),
      surface: loadSurface(storage),
      fonts: loadFonts(storage),
    };
  });
  const [systemDark, setSystemDark] = useState(() => systemDarkMedia()?.matches ?? false);
  const [solid, setSolid] = useState(() => glassRenderedSolid());

  useEffect(() => {
    return subscribeAppearance((next) => {
      setState((current) => ({
        ...current,
        theme: next.theme,
        palette: next.palette,
        surface: next.surface,
      }));
    });
  }, []);

  useEffect(() => {
    const media = reducedTransparencyMedia();
    if (media === undefined || typeof media.addEventListener !== "function") return;
    const onChange = (): void => setSolid(glassRenderedSolid());
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, []);

  useEffect(() => {
    const media = systemDarkMedia();
    if (media === undefined || typeof media.addEventListener !== "function") return;
    const onChange = (): void => setSystemDark(media.matches);
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, []);

  const dark = effectiveDark(state.theme, systemDark);

  return (
    <AppearanceSettingsView
      theme={state.theme}
      palette={state.palette}
      surface={state.surface}
      dark={dark}
      solid={solid}
      fonts={state.fonts}
      onThemeChange={(pref) => {
        setState((current) => ({ ...current, theme: pref }));
        setThemePref(pref, undefined, safeStorage());
      }}
      onPaletteChange={(id) => {
        setState((current) => ({ ...current, palette: id }));
        setPalettePref(id, undefined, safeStorage());
      }}
      onSurfaceChange={(pref) => {
        setState((current) => ({ ...current, surface: pref }));
        setSurfacePref(pref, undefined, safeStorage());
      }}
      onFontChange={(fonts) => {
        setState((current) => ({ ...current, fonts }));
        setFontPref(fonts, undefined, safeStorage());
      }}
    />
  );
}
