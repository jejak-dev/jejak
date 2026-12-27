/**
 * Konversi teks yang diblok di DOM terender menjadi Markdown atau format WhatsApp.
 *
 * Logika inti bekerja pada bentuk node minimal agar bisa diuji tanpa DOM
 * sungguhan; `formatSelectionRange` menyiapkan fragmen DOM nyata (klon isi
 * Range beserta leluhur yang memberi format) lalu meneruskannya ke inti.
 */

export type SelectionFormat = "markdown" | "whatsapp";

export interface MinimalNode {
  nodeType: number;
  nodeName: string;
  childNodes: ArrayLike<MinimalNode>;
  textContent: string | null;
  getAttribute?: (name: string) => string | null;
}

interface Block {
  kind: "block" | "line";
  text: string;
}

const SKIP_TAGS = new Set([
  "BUTTON",
  "SVG",
  "SCRIPT",
  "STYLE",
  "NOSCRIPT",
  "TEMPLATE",
  "INPUT",
  "SELECT",
  "TEXTAREA",
  "IMG",
]);

const SKIP_CLASSES = new Set([
  "jk-copy",
  "jk-md-lang",
  "jk-md-foot",
  "jk-md-actions",
  "jk-md-mermaid",
  "jk-md-mermaid-bar",
  "jk-md-mermaid-btn",
  "jk-md-table-expand",
  "jk-md-table-modal-backdrop",
  "jk-selbar",
]);

const BLOCK_TAGS = new Set([
  "P",
  "DIV",
  "SECTION",
  "ARTICLE",
  "HEADER",
  "FOOTER",
  "MAIN",
  "NAV",
  "ASIDE",
  "FIGURE",
  "FIGCAPTION",
  "DL",
  "DT",
  "DD",
  "FORM",
  "FIELDSET",
  "ADDRESS",
  "LI",
  "H1",
  "H2",
  "H3",
  "H4",
  "H5",
  "H6",
  "UL",
  "OL",
  "PRE",
  "BLOCKQUOTE",
  "TABLE",
  "HR",
]);

function tagOf(node: MinimalNode): string {
  return node.nodeType === 1 ? node.nodeName.toUpperCase() : "";
}

function attr(node: MinimalNode, name: string): string | null {
  if (node.nodeType !== 1 || typeof node.getAttribute !== "function") return null;
  return node.getAttribute(name);
}

function hasClass(node: MinimalNode, name: string): boolean {
  const value = attr(node, "class");
  return value !== null && value.split(/\s+/).includes(name);
}

function childrenOf(node: MinimalNode): MinimalNode[] {
  const out: MinimalNode[] = [];
  const list = node.childNodes;
  if (list === undefined || list === null) return out;
  for (let i = 0; i < list.length; i++) {
    const child = list[i];
    if (child !== undefined) out.push(child);
  }
  return out;
}

function isSkipped(node: MinimalNode): boolean {
  if (node.nodeType !== 1) return false;
  const tag = tagOf(node);
  if (SKIP_TAGS.has(tag)) return true;
  if (tag === "I" && attr(node, "aria-hidden") === "true") return true;
  for (const name of SKIP_CLASSES) {
    if (hasClass(node, name)) return true;
  }
  return false;
}

function isBlockish(node: MinimalNode): boolean {
  return node.nodeType === 1 && (BLOCK_TAGS.has(tagOf(node)) || hasClass(node, "jk-perm-line"));
}

function rawText(node: MinimalNode): string {
  if (node.nodeType === 3) return node.textContent ?? "";
  if (isSkipped(node)) return "";
  return childrenOf(node)
    .map((child) => rawText(child))
    .join("");
}

function isHeadingTag(tag: string): boolean {
  return /^H[1-6]$/.test(tag);
}

/** Bungkus teks dengan penanda; spasi di tepi dipindah ke luar dan penanda kosong dihindari. */
function withMarker(inner: string, open: string, close: string): string {
  const lead = inner.match(/^\s*/)?.[0] ?? "";
  const trail = inner.match(/\s*$/)?.[0] ?? "";
  const core = inner.slice(lead.length, inner.length - trail.length);
  if (core === "") return inner;
  return `${lead}${open}${core}${close}${trail}`;
}

function inlineCode(text: string): string {
  return withMarker(text.replace(/\r\n?/g, "\n"), "`", "`");
}

function renderInlineNodes(nodes: readonly MinimalNode[], format: SelectionFormat): string {
  return nodes
    .filter((node) => !isSkipped(node))
    .map((node) => renderInlineNode(node, format))
    .join("");
}

function renderInlineChildren(node: MinimalNode, format: SelectionFormat): string {
  return renderInlineNodes(childrenOf(node), format);
}

function renderLink(node: MinimalNode, format: SelectionFormat): string {
  const href = (attr(node, "href") ?? "").trim();
  const inner = renderInlineChildren(node, format);
  if (href === "") return inner;
  const lead = inner.match(/^\s*/)?.[0] ?? "";
  const trail = inner.match(/\s*$/)?.[0] ?? "";
  const core = inner.slice(lead.length, inner.length - trail.length);
  if (core === "" || core === href) return `${lead}${href}${trail}`;
  const out = format === "markdown" ? `[${core}](${href})` : `${core} (${href})`;
  return `${lead}${out}${trail}`;
}

function renderInlineNode(node: MinimalNode, format: SelectionFormat): string {
  if (node.nodeType === 3) return node.textContent ?? "";
  if (node.nodeType !== 1) return renderInlineChildren(node, format);
  if (isSkipped(node)) return "";
  const tag = tagOf(node);
  const inner = () => renderInlineChildren(node, format);
  switch (tag) {
    case "BR":
      return "\n";
    case "STRONG":
    case "B":
      return withMarker(inner(), format === "markdown" ? "**" : "*", format === "markdown" ? "**" : "*");
    case "EM":
    case "I":
      return withMarker(inner(), "_", "_");
    case "DEL":
      return withMarker(inner(), format === "markdown" ? "~~" : "~", format === "markdown" ? "~~" : "~");
    case "CODE":
      return inlineCode(rawText(node));
    case "A":
      return renderLink(node, format);
    case "P":
      return inner();
    case "PRE":
      return `\n${renderCodeBlock(node, format)}\n`;
    case "BLOCKQUOTE":
      return `\n${renderQuote(node, format)}\n`;
    case "UL":
    case "OL":
      return `\n${renderList(node, format)}\n`;
    default:
      if (isBlockish(node)) {
        return renderBlockElement(node, format)
          .map((block) => block.text)
          .join("\n");
      }
      return inner();
  }
}

function isAlreadyBold(node: MinimalNode): boolean {
  const meaningful = childrenOf(node).filter(
    (child) => !isSkipped(child) && !(child.nodeType === 3 && (child.textContent ?? "").trim() === ""),
  );
  if (meaningful.length !== 1) return false;
  const only = meaningful[0];
  return only !== undefined && only.nodeType === 1 && (tagOf(only) === "STRONG" || tagOf(only) === "B");
}

function renderHeading(node: MinimalNode, format: SelectionFormat): string {
  const tag = tagOf(node);
  const level = Math.min(Math.max(Number(tag.slice(1)) || 1, 1), 6);
  const inner = renderInlineChildren(node, format).trim();
  if (inner === "") return "";
  if (format === "markdown") return `${"#".repeat(level)} ${inner}`;
  if (isAlreadyBold(node)) return inner;
  return withMarker(inner, "*", "*");
}

function renderQuote(node: MinimalNode, format: SelectionFormat): string {
  const inner = joinBlocks(collectBlocks(node, format));
  if (inner === "") return "";
  return inner
    .split("\n")
    .map((line) => (line === "" ? ">" : `> ${line}`))
    .join("\n");
}

function findDescendant(node: MinimalNode, predicate: (node: MinimalNode) => boolean): MinimalNode | undefined {
  for (const child of childrenOf(node)) {
    if (child.nodeType !== 1) continue;
    if (predicate(child)) return child;
    const found = findDescendant(child, predicate);
    if (found !== undefined) return found;
  }
  return undefined;
}

function renderCodeBlock(node: MinimalNode, format: SelectionFormat): string {
  let lang = (attr(node, "data-lang") ?? "").trim();
  if (lang === "") {
    const label = findDescendant(node, (child) => hasClass(child, "jk-md-lang"));
    if (label !== undefined) lang = (label.textContent ?? "").trim();
  }
  const codeElement = findDescendant(node, (child) => tagOf(child) === "CODE");
  const raw = rawText(codeElement ?? node)
    .replace(/\r\n?/g, "\n")
    .replace(/^\n+|\n+$/g, "");
  if (raw.trim() === "") return "";
  const langLabel = format === "markdown" ? lang : "";
  return `\`\`\`${langLabel}\n${raw}\n\`\`\``;
}

function parseOlStart(value: string | null): number {
  if (value === null) return 1;
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) ? parsed : 1;
}

function cleanInlineBlock(text: string): string {
  const lines = text.replace(/\r\n?/g, "\n").split("\n").map((line) => line.replace(/[ \t]+$/g, ""));
  while (lines.length > 0 && (lines[0] ?? "").trim() === "") lines.shift();
  while (lines.length > 0 && (lines[lines.length - 1] ?? "").trim() === "") lines.pop();
  return lines.join("\n");
}

function renderListItemContent(li: MinimalNode, format: SelectionFormat): string[] {
  const blocks: string[] = [];
  let inlineNodes: MinimalNode[] = [];
  const flush = (): void => {
    if (inlineNodes.length === 0) return;
    const text = cleanInlineBlock(renderInlineNodes(inlineNodes, format));
    inlineNodes = [];
    if (text !== "") blocks.push(text);
  };
  for (const child of childrenOf(li)) {
    if (isSkipped(child)) continue;
    if (isBlockish(child)) {
      flush();
      const tag = tagOf(child);
      if (tag === "UL" || tag === "OL") {
        const nested = renderList(child, format);
        if (nested !== "") blocks.push(nested);
      } else {
        for (const block of renderBlockElement(child, format)) {
          if (block.text.trim() !== "") blocks.push(block.text);
        }
      }
    } else {
      inlineNodes.push(child);
    }
  }
  flush();
  if (blocks.length === 0) return [];
  return blocks
    .join("\n")
    .split("\n")
    .map((line) => line.replace(/[ \t]+$/g, ""));
}

function renderList(node: MinimalNode, format: SelectionFormat): string {
  const ordered = tagOf(node) === "OL";
  let number = parseOlStart(attr(node, "start"));
  const lines: string[] = [];
  for (const child of childrenOf(node)) {
    if (isSkipped(child) || child.nodeType !== 1 || tagOf(child) !== "LI") continue;
    const content = renderListItemContent(child, format);
    const marker = ordered ? `${number}. ` : "- ";
    number += 1;
    if (content.length === 0) continue;
    const first = content[0] ?? "";
    lines.push(`${marker}${first}`);
    for (const line of content.slice(1)) {
      if (line === "") lines.push("");
      else lines.push(`  ${line}`);
    }
  }
  return lines.join("\n");
}

function cellText(cell: MinimalNode | undefined, format: SelectionFormat): string {
  if (cell === undefined) return "";
  return renderInlineChildren(cell, format)
    .replace(/\s*\n\s*/g, " ")
    .trim();
}

function renderTable(node: MinimalNode, format: SelectionFormat): string {
  const headRows: MinimalNode[][] = [];
  const bodyRows: MinimalNode[][] = [];
  const walk = (current: MinimalNode, inHead: boolean): void => {
    for (const child of childrenOf(current)) {
      if (isSkipped(child) || child.nodeType !== 1) continue;
      const tag = tagOf(child);
      if (tag === "THEAD") {
        walk(child, true);
        continue;
      }
      if (tag === "TBODY" || tag === "TFOOT") {
        walk(child, false);
        continue;
      }
      if (tag === "TR") {
        const cells = childrenOf(child).filter(
          (cell) => cell.nodeType === 1 && (tagOf(cell) === "TH" || tagOf(cell) === "TD"),
        );
        if (inHead) headRows.push(cells);
        else bodyRows.push(cells);
        continue;
      }
      if (tag === "TABLE") continue;
      walk(child, inHead);
    }
  };
  walk(node, false);

  let header: MinimalNode[] | undefined = headRows[0];
  if (header === undefined && bodyRows.length > 0) header = bodyRows.shift();
  if (header === undefined && bodyRows.length === 0) return "";

  if (format === "markdown") {
    const headerCells = header ?? [];
    const rows = [headerCells, ...bodyRows];
    const columns = Math.max(0, ...rows.map((row) => row.length));
    if (columns === 0) return "";
    const renderRow = (cells: MinimalNode[]): string => {
      const values: string[] = [];
      for (let i = 0; i < columns; i++) {
        values.push(cellText(cells[i], format).replace(/\|/g, "\\|"));
      }
      return `| ${values.join(" | ")} |`;
    };
    const lines = [
      renderRow(headerCells),
      `| ${Array.from({ length: columns }, () => "---").join(" | ")} |`,
      ...bodyRows.map(renderRow),
    ];
    return lines.join("\n");
  }

  const labels = (header ?? []).map((cell) => cellText(cell, format));
  const blocks: string[] = [];
  for (const row of bodyRows) {
    const columns = Math.max(labels.length, row.length);
    const lines: string[] = [];
    for (let i = 0; i < columns; i++) {
      const label = labels[i] ?? "";
      const value = cellText(row[i], format);
      if (label === "" && value === "") continue;
      lines.push(label === "" ? value : `${label}: ${value}`);
    }
    if (lines.length > 0) blocks.push(lines.join("\n"));
  }
  return blocks.join("\n\n");
}

function renderHr(format: SelectionFormat): string {
  return format === "markdown" ? "---" : "";
}

function renderBlockElement(node: MinimalNode, format: SelectionFormat): Block[] {
  if (isSkipped(node)) return [];
  const tag = tagOf(node);
  if (isHeadingTag(tag)) {
    const text = renderHeading(node, format);
    return text === "" ? [] : [{ kind: "block", text }];
  }
  switch (tag) {
    case "P": {
      const text = cleanInlineBlock(renderInlineChildren(node, format));
      return text === "" ? [] : [{ kind: "block", text }];
    }
    case "PRE": {
      const text = renderCodeBlock(node, format);
      return text === "" ? [] : [{ kind: "block", text }];
    }
    case "HR": {
      const text = renderHr(format);
      return text === "" ? [] : [{ kind: "block", text }];
    }
    case "UL":
    case "OL": {
      const text = renderList(node, format);
      return text === "" ? [] : [{ kind: "block", text }];
    }
    case "BLOCKQUOTE": {
      const text = renderQuote(node, format);
      return text === "" ? [] : [{ kind: "block", text }];
    }
    case "TABLE": {
      const text = renderTable(node, format);
      return text === "" ? [] : [{ kind: "block", text }];
    }
    default: {
      const hasBlockChild = childrenOf(node).some(
        (child) => !isSkipped(child) && child.nodeType === 1 && isBlockish(child),
      );
      if (hasBlockChild) return collectBlocks(node, format);
      const text = cleanInlineBlock(renderInlineChildren(node, format));
      if (text === "") return [];
      return [{ kind: tag === "DIV" ? "line" : "block", text }];
    }
  }
}

function collectBlocks(node: MinimalNode, format: SelectionFormat): Block[] {
  const blocks: Block[] = [];
  let inlineNodes: MinimalNode[] = [];
  const flush = (): void => {
    if (inlineNodes.length === 0) return;
    const text = cleanInlineBlock(renderInlineNodes(inlineNodes, format));
    inlineNodes = [];
    if (text !== "") blocks.push({ kind: "block", text });
  };
  for (const child of childrenOf(node)) {
    if (isSkipped(child)) continue;
    if (isBlockish(child)) {
      flush();
      blocks.push(...renderBlockElement(child, format));
    } else {
      inlineNodes.push(child);
    }
  }
  flush();
  return blocks;
}

function joinBlocks(blocks: readonly Block[]): string {
  let result = "";
  let previous: Block | undefined;
  for (const block of blocks) {
    if (block.text.trim() === "") continue;
    if (result === "") {
      result = block.text;
    } else {
      const separator = previous?.kind === "line" && block.kind === "line" ? "\n" : "\n\n";
      result += `${separator}${block.text}`;
    }
    previous = block;
  }
  return result.replace(/^\n+|\n+$/g, "");
}

/** Ubah node (fragmen DOM atau bentuk minimal) menjadi teks berformat. */
export function formatSelectionNode(node: MinimalNode, format: SelectionFormat): string {
  if (node.nodeType === 3) {
    return cleanInlineBlock(node.textContent ?? "");
  }
  if (node.nodeType !== 1) {
    return joinBlocks(collectBlocks(node, format));
  }
  const tag = tagOf(node);
  if (isSkipped(node)) return "";
  if (tag === "P") {
    return cleanInlineBlock(renderInlineChildren(node, format));
  }
  if (isHeadingTag(tag) || tag === "PRE" || tag === "TABLE" || tag === "UL" || tag === "OL" || tag === "BLOCKQUOTE" || tag === "HR") {
    return joinBlocks(renderBlockElement(node, format));
  }
  if (!isBlockish(node)) {
    return cleanInlineBlock(renderInlineNode(node, format));
  }
  return joinBlocks(collectBlocks(node, format));
}

const WRAP_TAGS = new Set([
  "STRONG",
  "B",
  "EM",
  "I",
  "DEL",
  "S",
  "CODE",
  "PRE",
  "A",
  "LI",
  "UL",
  "OL",
  "BLOCKQUOTE",
  "H1",
  "H2",
  "H3",
  "H4",
  "H5",
  "H6",
  "TABLE",
  "THEAD",
  "TBODY",
  "TFOOT",
  "TR",
  "TD",
  "TH",
]);

/** Pembungkus susunan daftar/tabel; tak dipakai bila blok ada di dalam satu butir atau sel. */
const STRUCTURE_TAGS = new Set(["LI", "UL", "OL", "TABLE", "THEAD", "TBODY", "TFOOT", "TR", "TD", "TH"]);

/**
 * Leluhur pemberi format dari yang terdalam. Beberapa kata di dalam satu butir
 * daftar atau sel tabel disalin apa adanya, tanpa "1." atau kerangka tabel.
 */
function formattingAncestors(common: Node, boundary: Element | null): Element[] {
  const found: Element[] = [];
  let insideItem = false;
  let node: Node | null = common.nodeType === 1 ? common : common.parentNode;
  while (node !== null && node !== boundary) {
    if (node.nodeType === 1) {
      const element = node as Element;
      if (boundary !== null && !boundary.contains(element)) break;
      const tag = element.tagName.toUpperCase();
      if (tag === "LI" || tag === "TD" || tag === "TH") insideItem = true;
      if (WRAP_TAGS.has(tag) && !(insideItem && STRUCTURE_TAGS.has(tag))) found.push(element);
    }
    node = node.parentNode;
  }
  return found;
}

interface AdjustableStart {
  element: Element;
  previous: string | null;
}

/**
 * Geser atribut `start` pada ol leluhur yang dimulai di tengah daftar, agar
 * klon Range mewarisi nomor item pertama yang sebenarnya. Atribut asli
 * dikembalikan setelah `cloneContents`.
 */
function adjustOlStarts(range: Range): AdjustableStart[] {
  const adjusted: AdjustableStart[] = [];
  const start = range.startContainer;
  let element: Element | null = start.nodeType === 1 ? (start as Element) : start.parentElement;
  while (element !== null) {
    if (element.tagName.toUpperCase() === "OL") {
      const base = parseOlStart(element.getAttribute("start"));
      const first = firstItemNumber(element, range);
      if (first !== undefined && first !== base) {
        adjusted.push({ element, previous: element.getAttribute("start") });
        element.setAttribute("start", String(first));
      }
    }
    element = element.parentElement;
  }
  return adjusted;
}

function firstItemNumber(ol: Element, range: Range): number | undefined {
  const base = parseOlStart(ol.getAttribute("start"));
  const items = Array.from(ol.children).filter((child) => child.tagName.toUpperCase() === "LI");
  let current: Node | null = range.startContainer;
  let directChild: Node | null = null;
  while (current !== null && current !== ol) {
    if (current.parentNode === ol) {
      directChild = current;
      break;
    }
    current = current.parentNode;
  }
  if (directChild === null) {
    if (range.startContainer === ol) {
      const offset = range.startOffset;
      for (let i = offset; i < ol.childNodes.length; i++) {
        const child = ol.childNodes[i];
        if (
          child !== undefined &&
          child.nodeType === 1 &&
          (child as Element).tagName.toUpperCase() === "LI"
        ) {
          const index = items.indexOf(child as Element);
          if (index >= 0) return base + index;
        }
      }
    }
    return undefined;
  }
  if (directChild.nodeType === 1 && (directChild as Element).tagName.toUpperCase() === "LI") {
    const index = items.indexOf(directChild as Element);
    return index >= 0 ? base + index : undefined;
  }
  return undefined;
}

function restoreOlStarts(adjusted: readonly AdjustableStart[]): void {
  for (const item of adjusted) {
    if (item.previous === null) item.element.removeAttribute("start");
    else item.element.setAttribute("start", item.previous);
  }
}

function copyPreLanguage(original: Element, clone: Element): void {
  const existing = original.getAttribute("data-lang");
  if (existing !== null) {
    clone.setAttribute("data-lang", existing);
    return;
  }
  const label = original.querySelector(".jk-md-lang");
  if (label !== null) {
    const lang = (label.textContent ?? "").trim();
    if (lang !== "") clone.setAttribute("data-lang", lang);
  }
}

/**
 * Ubah isi Range (yang sudah terender) menjadi teks berformat. Leluhur yang
 * memberi format di luar isi terpilih ikut diklon dangkal sampai batas
 * kontainer pesan, sehingga potongan sebagian tetap berformat.
 */
export function formatSelectionRange(
  range: Range,
  boundary: Element | null,
  format: SelectionFormat,
): string {
  const wrappers = formattingAncestors(range.commonAncestorContainer, boundary);

  // Atribut `start` hasil geseran harus ikut terklon, baik pada ol di dalam isi
  // maupun pada ol leluhur; aslinya baru dipulihkan sesudahnya.
  const adjusted = adjustOlStarts(range);
  let fragment: DocumentFragment;
  let content: Node;
  try {
    fragment = range.cloneContents();
    content = fragment;
    for (const original of wrappers) {
      const clone = original.cloneNode(false) as Element;
      const tag = original.tagName.toUpperCase();
      if (tag === "PRE") copyPreLanguage(original, clone);
      if (tag === "TABLE" && !wrappers.some((item) => item.tagName.toUpperCase() === "THEAD")) {
        const thead = original.querySelector("thead");
        if (thead !== null) {
          clone.appendChild(thead.cloneNode(true));
        }
      }
      clone.appendChild(content);
      content = clone;
    }
  } finally {
    restoreOlStarts(adjusted);
  }

  const root =
    content === fragment ? fragment : (() => {
      const holder = document.createElement("div");
      holder.appendChild(content);
      return holder;
    })();
  return formatSelectionNode(root as unknown as MinimalNode, format);
}
