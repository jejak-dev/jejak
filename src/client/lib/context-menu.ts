/** Jarak aman menu dari tepi viewport. */
export const CONTEXT_MENU_MARGIN = 8;

export interface MenuPosition {
  x: number;
  y: number;
}

/** Jepit posisi menu agar seluruh kotaknya tetap di dalam viewport. */
export function clampMenuPosition(
  x: number,
  y: number,
  width: number,
  height: number,
  viewportWidth: number,
  viewportHeight: number,
): MenuPosition {
  const maxX = Math.max(CONTEXT_MENU_MARGIN, viewportWidth - width - CONTEXT_MENU_MARGIN);
  const maxY = Math.max(CONTEXT_MENU_MARGIN, viewportHeight - height - CONTEXT_MENU_MARGIN);
  return {
    x: Math.min(Math.max(x, CONTEXT_MENU_MARGIN), maxX),
    y: Math.min(Math.max(y, CONTEXT_MENU_MARGIN), maxY),
  };
}

/** Jalur folder dengan tepat satu garis miring penutup. */
export function folderContextPath(path: string): string {
  return path.endsWith("/") ? path : `${path}/`;
}
