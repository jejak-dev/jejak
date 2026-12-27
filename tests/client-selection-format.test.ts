import { describe, expect, test } from "bun:test";
import {
  formatSelectionNode,
  type MinimalNode,
  type SelectionFormat,
} from "../src/client/lib/selection-format";

function text(value: string): MinimalNode {
  return {
    nodeType: 3,
    nodeName: "#text",
    childNodes: [],
    textContent: value,
    getAttribute: () => null,
  };
}

function el(
  tag: string,
  attrs: Record<string, string> = {},
  children: Array<MinimalNode | string> = [],
): MinimalNode {
  const childNodes = children.map((child) => (typeof child === "string" ? text(child) : child));
  return {
    nodeType: 1,
    nodeName: tag.toUpperCase(),
    childNodes,
    get textContent(): string {
      return childNodes.map((child) => child.textContent ?? "").join("");
    },
    getAttribute: (name: string) => attrs[name.toLowerCase()] ?? null,
  };
}

function format(node: MinimalNode, mode: SelectionFormat): string {
  return formatSelectionNode(node, mode);
}

function root(...children: Array<MinimalNode | string>): MinimalNode {
  return el("div", { class: "jk-md" }, children);
}

describe("konversi teks terblok: contoh lengkap", () => {
  const content = root(
    el("h2", { class: "jk-md-heading" }, ["Catatan"]),
    el("ol", {}, [
      el("li", {}, [el("p", {}, [el("strong", {}, ["Satu"]), " pakai ", el("code", {}, ["a"])])]),
      el("li", {}, [el("p", {}, [el("strong", {}, ["Dua"])])]),
      el("li", {}, [el("p", {}, [el("strong", {}, ["Tiga"])])]),
    ]),
  );

  test("Markdown", () => {
    expect(format(content, "markdown")).toBe(
      "## Catatan\n\n1. **Satu** pakai `a`\n2. **Dua**\n3. **Tiga**",
    );
  });

  test("WhatsApp", () => {
    expect(format(content, "whatsapp")).toBe(
      "*Catatan*\n\n1. *Satu* pakai `a`\n2. *Dua*\n3. *Tiga*",
    );
  });
});

describe("penomoran, potongan sebagian, dan penanda", () => {
  test("daftar bernomor yang dimulai di tengah memakai nomor asli", () => {
    const node = root(
      el("ol", { start: "2" }, [
        el("li", {}, ["Dua"]),
        el("li", {}, ["Tiga"]),
      ]),
    );
    expect(format(node, "markdown")).toBe("2. Dua\n3. Tiga");
    expect(format(node, "whatsapp")).toBe("2. Dua\n3. Tiga");
  });

  test("hanya sebagian kata di dalam strong", () => {
    const node = root(el("p", {}, ["se", el("strong", {}, ["ba"]), "gi"]));
    expect(format(node, "markdown")).toBe("se**ba**gi");
    expect(format(node, "whatsapp")).toBe("se*ba*gi");
  });

  test("spasi di tepi penanda dipindah ke luar dan penanda kosong dihindari", () => {
    const node = root(
      el("p", {}, ["a", el("strong", {}, [" b "]), "c ", el("em", {}, [" "]), "d"]),
    );
    expect(format(node, "markdown")).toBe("a **b** c  d");
    expect(format(node, "whatsapp")).toBe("a *b* c  d");
  });

  test("em, del, tautan, dan garis pemisah", () => {
    const node = root(
      el("p", {}, [
        el("em", {}, ["miring"]),
        " ",
        el("del", {}, ["coret"]),
        " ",
        el("a", { href: "https://contoh.test" }, ["Lihat"]),
        " ",
        el("a", { href: "https://sama.test" }, ["https://sama.test"]),
      ]),
    );
    expect(format(node, "markdown")).toBe(
      "_miring_ ~~coret~~ [Lihat](https://contoh.test) https://sama.test",
    );
    expect(format(node, "whatsapp")).toBe(
      "_miring_ ~coret~ Lihat (https://contoh.test) https://sama.test",
    );

    const rule = root(el("p", {}, ["a"]), el("hr"), el("p", {}, ["b"]));
    expect(format(rule, "markdown")).toBe("a\n\n---\n\nb");
    expect(format(rule, "whatsapp")).toBe("a\n\nb");
  });

  test("blok kode beserta bahasa, tanpa tombol dan label ikut tersalin", () => {
    const node = root(
      el("div", { class: "jk-md-codeblock" }, [
        el("pre", { class: "jk-md-pre" }, [
          el("span", { class: "jk-md-lang" }, ["ts"]),
          el("code", {}, ["const x = 1;"]),
        ]),
        el("button", { class: "jk-copy" }, [el("svg"), el("span", { class: "jk-copy-text" }, ["Salin"])]),
      ]),
    );
    expect(format(node, "markdown")).toBe("```ts\nconst x = 1;\n```");
    expect(format(node, "whatsapp")).toBe("```\nconst x = 1;\n```");

    const partial = el("pre", { "data-lang": "ts" }, [el("code", {}, ["return 1;"])]);
    expect(format(partial, "markdown")).toBe("```ts\nreturn 1;\n```");
  });
});

describe("daftar bersarang, tabel, dan kutipan", () => {
  test("daftar bertitik bersarang menjorok 2 spasi", () => {
    const node = root(
      el("ul", {}, [
        el("li", {}, ["induk", el("ul", {}, [el("li", {}, ["anak"])])]),
        el("li", {}, ["kedua"]),
      ]),
    );
    expect(format(node, "markdown")).toBe("- induk\n  - anak\n- kedua");
    expect(format(node, "whatsapp")).toBe("- induk\n  - anak\n- kedua");
  });

  test("tabel pipa Markdown dan format kolom WhatsApp", () => {
    const node = root(
      el("table", {}, [
        el("thead", {}, [
          el("tr", {}, [el("th", {}, ["Nama"]), el("th", {}, ["Umur"])]),
        ]),
        el("tbody", {}, [
          el("tr", {}, [el("td", {}, ["Ani"]), el("td", {}, ["20"])]),
          el("tr", {}, [el("td", {}, ["Budi"]), el("td", {}, ["25"])]),
        ]),
      ]),
    );
    expect(format(node, "markdown")).toBe(
      "| Nama | Umur |\n| --- | --- |\n| Ani | 20 |\n| Budi | 25 |",
    );
    expect(format(node, "whatsapp")).toBe(
      "Nama: Ani\nUmur: 20\n\nNama: Budi\nUmur: 25",
    );
  });

  test("kutipan tiap baris diberi tanda >", () => {
    const node = root(el("blockquote", { class: "jk-md-quote" }, [el("p", {}, ["kutip"])]));
    expect(format(node, "markdown")).toBe("> kutip");
    expect(format(node, "whatsapp")).toBe("> kutip");
  });

  test("tombol dan ikon SVG tidak ikut", () => {
    const node = root(
      el("p", {}, ["isi"]),
      el("button", {}, ["Bacakan"]),
      el("div", { class: "jk-md-foot" }, [
        el("div", { class: "jk-md-actions" }, [el("button", { class: "jk-copy" }, [el("svg")])]),
      ]),
    );
    const output = format(node, "markdown");
    expect(output).toBe("isi");
    expect(output).not.toContain("Bacakan");
  });

  test("baris polos di luar Markdown tetap wajar", () => {
    const node = root(
      el("div", { class: "jk-perm-line" }, [el("i", { "aria-hidden": "true" }, ["1"]), el("span", {}, ["satu"])]),
      el("div", { class: "jk-perm-line" }, [el("i", { "aria-hidden": "true" }, ["2"]), el("span", {}, ["dua"])]),
    );
    expect(format(node, "markdown")).toBe("satu\ndua");
  });

  test("tanpa baris kosong di awal atau akhir", () => {
    const node = root(el("h1", {}, ["Judul"]), el("p", {}, ["Isi"]));
    const output = format(node, "markdown");
    expect(output.startsWith("\n")).toBe(false);
    expect(output.endsWith("\n")).toBe(false);
  });
});
