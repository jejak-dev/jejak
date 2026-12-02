import { defaultLayout, normalizeLayout, type PaneLayout } from "./pane-layout";
import { readPanelTabPreference } from "./panel-prefs";

const STORAGE_KEY = "jejak.panes";

/**
 * Baca tata letak jendela dari penyimpanan. Tanpa preferensi tersimpan
 * hasilnya tata letak kosong (peluncur); bila pengguna lama punya tab panel
 * tersimpan, tab itu dipakai sebagai titik awal. Data rusak juga menjadi tata
 * letak kosong, sedangkan tata letak yang sah dipertahankan apa adanya.
 */
export function readPaneLayout(storage?: Pick<Storage, "getItem">): PaneLayout {
  try {
    const sumber = storage ?? globalThis.localStorage;
    const raw = sumber.getItem(STORAGE_KEY);
    if (raw === null || raw === undefined || raw === "") {
      const tab = readPanelTabPreference();
      return tab === undefined ? defaultLayout() : defaultLayout(tab);
    }
    return normalizeLayout(JSON.parse(raw) as unknown);
  } catch {
    return defaultLayout();
  }
}

/** Simpan tata letak jendela; kegagalan penyimpanan tidak menggagalkan UI. */
export function writePaneLayout(layout: PaneLayout, storage?: Pick<Storage, "setItem">): void {
  try {
    const sumber = storage ?? globalThis.localStorage;
    sumber.setItem(STORAGE_KEY, JSON.stringify(normalizeLayout(layout)));
  } catch {
    // Penyimpanan diblokir (mode privat); tata letak tetap berlaku untuk sesi ini.
  }
}
