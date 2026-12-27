/**
 * Pelipatan teks untuk pencarian: tanpa beda huruf besar/kecil dan aksen.
 * Dipakai server (mencari) dan klien (menyorot), supaya keduanya sepakat.
 */

const COMBINING = /[\u0300-\u036f]/g;

function foldUnit(value: string): string {
  // Sigma akhir disamakan: `toLowerCase` per karakter dan per kalimat berbeda hasilnya.
  return value.normalize("NFD").toLowerCase().replace(COMBINING, "").replace(/ς/g, "σ");
}

/** Versi cepat tanpa pemetaan; runtun spasi diratakan jadi satu. */
export function foldText(value: string): string {
  return foldUnit(value).replace(/\s+/g, " ");
}

export interface FoldedText {
  folded: string;
  /** Untuk tiap unit di `folded`: awal dan akhir karakter asalnya di teks asli. */
  starts: number[];
  ends: number[];
}

/** Seperti `foldText`, plus pemetaan balik; lipatan bisa mengubah panjang teks. */
export function foldWithMap(value: string): FoldedText {
  let folded = "";
  const starts: number[] = [];
  const ends: number[] = [];
  let at = 0;
  for (const char of value) {
    const end = at + char.length;
    let piece = foldUnit(char);
    if (/^\s+$/.test(piece)) piece = folded.endsWith(" ") ? "" : " ";
    if (piece === "" && ends.length > 0) {
      // Aksen terurai (atau spasi lanjutan) ikut karakter sebelumnya.
      ends[ends.length - 1] = end;
    }
    for (let i = 0; i < piece.length; i += 1) {
      starts.push(at);
      ends.push(end);
    }
    folded += piece;
    at = end;
  }
  return { folded, starts, ends };
}
