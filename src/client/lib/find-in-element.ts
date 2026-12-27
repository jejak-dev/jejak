/**
 * Cari dan sorot istilah di dalam elemen yang sudah dirender, tanpa mengubah
 * DOM-nya (Markdown dimiliki Preact).
 */

import { foldText, foldWithMap } from "../../shared/search-fold";

const HIGHLIGHT_NAME = "jk-cari";
export const HIGHLIGHT_MS = 4000;
/** `NodeFilter.SHOW_TEXT`; konstanta global itu tak ada di luar peramban. */
const SHOW_TEXT = 4;

interface TextMatch {
  node: Node;
  start: number;
  end: number;
}

/** Semua kecocokan per simpul teks; urut menurut istilah, lalu posisi. Teks tombol dilewati. */
export function findTermMatches(root: Node, terms: readonly string[]): TextMatch[] {
  const walker = root.ownerDocument!.createTreeWalker(root, SHOW_TEXT);
  const nodes: Node[] = [];
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    if ((node.parentNode as Element | null)?.closest?.("button") != null) continue;
    nodes.push(node);
  }
  const maps = nodes.map((node) => foldWithMap(node.textContent ?? ""));
  const matches: TextMatch[] = [];
  for (const term of terms.map(foldText)) {
    if (term === "") continue;
    maps.forEach((map, index) => {
      for (let at = map.folded.indexOf(term); at !== -1; at = map.folded.indexOf(term, at + term.length)) {
        matches.push({ node: nodes[index]!, start: map.starts[at]!, end: map.ends[at + term.length - 1]! });
      }
    });
  }
  return matches;
}

function toRange(match: TextMatch): Range {
  const range = match.node.ownerDocument!.createRange();
  range.setStart(match.node, match.start);
  range.setEnd(match.node, match.end);
  return range;
}

/**
 * Gulirkan `scroller` sampai kata yang dicari ada di tengah, atau ke awal
 * `target` bila tak ketemu. Mengembalikan pembersih sorotan.
 */
export function revealTerms(
  scroller: HTMLElement,
  target: HTMLElement,
  terms: readonly string[],
): () => void {
  target.scrollIntoView({ block: "start" });
  if (typeof target.ownerDocument?.createTreeWalker !== "function") return () => {};
  const matches = findTermMatches(target, terms);
  const first = matches[0];
  if (first === undefined) return () => {};

  const rect = toRange(first).getBoundingClientRect();
  const view = scroller.getBoundingClientRect();
  scroller.scrollTop += rect.top + rect.height / 2 - (view.top + view.height / 2);

  if (typeof CSS === "undefined" || CSS.highlights === undefined || typeof Highlight !== "function") {
    return () => {};
  }
  const highlight = new Highlight(...matches.map(toRange));
  CSS.highlights.set(HIGHLIGHT_NAME, highlight);
  const clear = (): void => {
    clearTimeout(timer);
    if (CSS.highlights.get(HIGHLIGHT_NAME) === highlight) CSS.highlights.delete(HIGHLIGHT_NAME);
  };
  const timer = setTimeout(clear, HIGHLIGHT_MS);
  return clear;
}
