import { afterEach, describe, expect, test } from "bun:test";
import { ApiError } from "../src/client/lib/api";
import {
  ASIDE_THREAD_MAX,
  askAside,
  asideBusy,
  asideThread,
  clearAside,
  formatAsideTime,
  splitAsideQuote,
  subscribeAside,
} from "../src/client/lib/aside-thread";
import { parseBtw } from "../src/client/lib/btw";
import { asideDraft, quoteMarkdown } from "../src/client/lib/selection";

afterEach(() => {
  clearAside("s_1");
  clearAside("s_2");
});

describe("askAside", () => {
  test("jawaban mengalir lalu selesai dengan jawaban akhir", async () => {
    const snapshots: string[] = [];
    const stop = subscribeAside(() => {
      const last = asideThread("s_1").at(-1);
      if (last !== undefined) snapshots.push(`${last.status}:${last.answer}`);
    });
    let release: () => void = () => {};
    const pending = askAside(
      {
        streamSideQuestion: async (_id, _q, onDelta) => {
          onDelta("Ha");
          await new Promise<void>((resolve) => {
            release = resolve;
          });
          onDelta("lo");
          return { answer: "Halo." };
        },
      },
      "s_1",
      "apa?",
    );
    expect(asideBusy("s_1")).toBe(true);
    release();
    await pending;
    stop();

    expect(snapshots).toEqual(["menjawab:", "menjawab:Ha", "menjawab:Halo", "selesai:Halo."]);
    expect(asideBusy("s_1")).toBe(false);
    expect(asideThread("s_2")).toEqual([]);
  });

  test("entri mendapat cap waktu ISO yang valid", async () => {
    await askAside({ streamSideQuestion: async () => ({ answer: "ok" }) }, "s_1", "kapan?");
    const entry = asideThread("s_1")[0];
    expect(entry).toBeDefined();
    expect(Number.isNaN(new Date(entry?.createdAt ?? "").getTime())).toBe(false);
  });

  test("galat menandai entri gagal dengan pesan", async () => {
    await askAside(
      {
        streamSideQuestion: async () => {
          throw new ApiError("kuota habis", 200);
        },
      },
      "s_1",
      "apa?",
    );
    expect(asideThread("s_1")[0]).toMatchObject({ status: "gagal", error: "kuota habis" });
  });

  test("riwayat dibatasi entri terbaru", async () => {
    const api = { streamSideQuestion: async () => ({ answer: "ok" }) };
    for (let index = 0; index < ASIDE_THREAD_MAX + 2; index += 1) {
      await askAside(api, "s_1", `q${index}`);
    }
    const thread = asideThread("s_1");
    expect(thread).toHaveLength(ASIDE_THREAD_MAX);
    expect(thread[0]?.question).toBe("q2");
  });
});

describe("splitAsideQuote", () => {
  test("pertanyaan biasa tanpa kutipan tetap utuh", () => {
    expect(splitAsideQuote("Apa fungsi berkas ini?")).toEqual({
      question: "Apa fungsi berkas ini?",
    });
  });

  test("memisahkan kutipan dari format asideDraft dan parseBtw", () => {
    const quote = quoteMarkdown("baris satu\n\nbaris dua");
    const raw = parseBtw(`${asideDraft("", quote)}Kenapa begini?`) ?? "";
    expect(splitAsideQuote(raw)).toEqual({
      quote: "baris satu\n\nbaris dua",
      question: "Kenapa begini?",
    });
  });

  test("memisahkan kutipan markdown langsung tanpa awalan Tentang kutipan ini", () => {
    expect(splitAsideQuote("> baris satu\n> baris dua\n\nApa artinya?")).toEqual({
      quote: "baris satu\nbaris dua",
      question: "Apa artinya?",
    });
  });

  test("hanya kutipan tanpa teks pertanyaan menghasilkan question kosong", () => {
    expect(splitAsideQuote("Tentang kutipan ini:\n> potongan saja")).toEqual({
      quote: "potongan saja",
      question: "",
    });
    expect(splitAsideQuote("> hanya kutipan\n> baris dua")).toEqual({
      quote: "hanya kutipan\nbaris dua",
      question: "",
    });
  });

  test("awalan tanpa baris kutipan, tanda > di tengah, atau kutipan kosong tetap pertanyaan biasa", () => {
    expect(splitAsideQuote("Tentang kutipan ini:\ntanpa tanda")).toEqual({
      question: "Tentang kutipan ini:\ntanpa tanda",
    });
    expect(splitAsideQuote("Lihat ini:\n\n> kutipan di tengah")).toEqual({
      question: "Lihat ini:\n\n> kutipan di tengah",
    });
    expect(splitAsideQuote(">\n>   \n\nHalo")).toEqual({
      question: ">\n>   \n\nHalo",
    });
  });

  test("akhir baris CRLF dinormalisasi", () => {
    expect(splitAsideQuote("Tentang kutipan ini:\r\n> satu\r\n> dua\r\n\r\nTanya?")).toEqual({
      quote: "satu\ndua",
      question: "Tanya?",
    });
  });
});

describe("formatAsideTime", () => {
  const now = new Date("2026-11-07T12:00:00.000Z");

  test("menampilkan Sekarang di bawah 45 detik", () => {
    expect(formatAsideTime("2026-11-07T11:59:30.000Z", now)).toBe("Sekarang");
    expect(formatAsideTime("2026-11-07T11:59:16.000Z", now)).toBe("Sekarang");
  });

  test("memakai formatRelative mulai 45 detik ke atas", () => {
    expect(formatAsideTime("2026-11-07T11:59:15.000Z", now)).toBe("1 mnt lalu");
    expect(formatAsideTime("2026-11-07T11:55:00.000Z", now)).toBe("5 mnt lalu");
    expect(formatAsideTime("2026-11-07T09:00:00.000Z", now)).toBe("3 jam lalu");
    expect(formatAsideTime("2026-11-06T11:00:00.000Z", now)).toBe("kemarin");
  });

  test("ISO tidak valid menjadi string kosong", () => {
    expect(formatAsideTime("bukan-tanggal", now)).toBe("");
  });
});
