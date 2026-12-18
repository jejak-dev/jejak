import { paneWidth } from "./pane-width";

/** Lebar pohon berkas di samping penampil berkas pada panel Berkas. */
export const FILE_TREE_WIDTH_STORAGE_KEY = "jejak.fileTreeWidth";
export const FILE_TREE_WIDTH_DEFAULT = 240;
export const FILE_TREE_WIDTH_MIN = 160;
export const FILE_TREE_WIDTH_MAX = 560;

export const fileTreeWidth = paneWidth({
  key: FILE_TREE_WIDTH_STORAGE_KEY,
  def: FILE_TREE_WIDTH_DEFAULT,
  min: FILE_TREE_WIDTH_MIN,
  max: FILE_TREE_WIDTH_MAX,
  step: 16,
});
