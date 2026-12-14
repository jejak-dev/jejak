import { describe, expect, test } from "bun:test";
import type { VNode } from "preact";
import {
  dedupeToolPermission,
  reduceTimeline,
  type TimelineItem,
} from "../src/client/lib/timeline";
import { UserItem } from "../src/client/components/Timeline";

describe("reduceTimeline: seq pada tool dan izin", () => {
  test("mengisi seq pada tool dan permission bila options.seq diberikan", () => {
    let items: TimelineItem[] = [];
    items = reduceTimeline(
      items,
      { type: "tool_call", id: "t1", name: "Bash", input: { command: "bun test" } },
      { seq: 12 },
    );
    items = reduceTimeline(
      items,
      {
        type: "permission_request",
        id: "p1",
        toolUseId: "t1",
        name: "Bash",
        input: { command: "bun test" },
      },
      { seq: 13 },
    );

    expect(items[0]).toMatchObject({ kind: "tool", id: "t1", seq: 12 });
    expect(items[1]).toMatchObject({ kind: "permission", id: "p1", seq: 13 });
  });

  test("tidak menambah field seq bila options.seq undefined", () => {
    const tool = reduceTimeline([], {
      type: "tool_call",
      id: "t1",
      name: "Read",
      input: { file_path: "a.ts" },
    })[0];
    const perm = reduceTimeline([], {
      type: "permission_request",
      id: "p1",
      name: "Write",
      input: { file_path: "a.ts" },
    })[0];

    expect(tool).toBeDefined();
    expect(perm).toBeDefined();
    expect("seq" in (tool as object)).toBe(false);
    expect("seq" in (perm as object)).toBe(false);
  });

  test("tool_result dan result tidak menghapus seq pada tool", () => {
    let items = reduceTimeline(
      [],
      { type: "tool_call", id: "t1", name: "Bash", input: { command: "bun test" } },
      { seq: 20 },
    );
    items = reduceTimeline(
      items,
      { type: "tool_call", id: "t2", name: "Bash", input: { command: "sleep 1" } },
      { seq: 21 },
    );
    items = reduceTimeline(
      items,
      { type: "tool_result", id: "t1", output: "ok", isError: false },
      { seq: 22 },
    );
    items = reduceTimeline(items, { type: "result", ok: true }, { seq: 23 });

    const tools = items.filter((item) => item.kind === "tool");
    expect(tools[0]).toMatchObject({ id: "t1", status: "selesai", output: "ok", seq: 20 });
    expect(tools[1]).toMatchObject({ id: "t2", status: "gagal", seq: 21 });
  });

  test("permission_resolved dan dedupeToolPermission mempertahankan seq", () => {
    let items: TimelineItem[] = [];
    items = reduceTimeline(
      items,
      { type: "tool_call", id: "tu1", name: "Write", input: { file_path: "a.ts" } },
      { seq: 30 },
    );
    items = reduceTimeline(
      items,
      {
        type: "permission_request",
        id: "p1",
        toolUseId: "tu1",
        name: "Write",
        input: { file_path: "a.ts" },
      },
      { seq: 31 },
    );

    // Menunggu -> kartu izin bertahan dengan seq 31.
    const pending = dedupeToolPermission(items);
    expect(pending).toHaveLength(1);
    expect(pending[0]).toMatchObject({ kind: "permission", id: "p1", seq: 31 });

    // Ditolak -> kartu izin bertahan dengan seq 31 dan alasan.
    const denied = dedupeToolPermission(
      reduceTimeline(
        items,
        { type: "permission_resolved", id: "p1", decision: "deny", message: "jangan tulis" },
        { seq: 32 },
      ),
    );
    expect(denied).toHaveLength(1);
    expect(denied[0]).toMatchObject({
      kind: "permission",
      id: "p1",
      status: "ditolak",
      message: "jangan tulis",
      seq: 31,
    });

    // Diizinkan -> baris tool bertahan dengan seq 30.
    const allowed = dedupeToolPermission(
      reduceTimeline(
        items,
        { type: "permission_resolved", id: "p1", decision: "allow" },
        { seq: 32 },
      ),
    );
    expect(allowed).toHaveLength(1);
    expect(allowed[0]).toMatchObject({ kind: "tool", id: "tu1", seq: 30 });
  });
});

describe("UserItem: atribut data-seq", () => {
  test("merender data-seq hanya bila seq terdefinisi", () => {
    const withSeq = UserItem({
      item: { kind: "user", text: "halo", seq: 7 },
      canRewind: false,
      rewinding: false,
      onRequestRewind: () => {},
    }) as VNode;
    expect((withSeq.props as Record<string, unknown>)["data-seq"]).toBe(7);

    const withoutSeq = UserItem({
      item: { kind: "user", text: "halo" },
      canRewind: false,
      rewinding: false,
      onRequestRewind: () => {},
    }) as VNode;
    expect("data-seq" in (withoutSeq.props as Record<string, unknown>)).toBe(false);

    const goalWithSeq = UserItem({
      item: { kind: "user", text: "lanjut", seq: 15, auto: "goal" },
      turn: 2,
      canRewind: false,
      rewinding: false,
      onRequestRewind: () => {},
    }) as VNode;
    expect((goalWithSeq.props as Record<string, unknown>)["data-seq"]).toBe(15);
  });
});
