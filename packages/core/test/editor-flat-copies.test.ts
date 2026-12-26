// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Eine Auswahl über synchronisierte Kopien und Spalten: Auf einer anderen Seite ändert sich nichts, und was nicht
// ausgewählt war, bleibt stehen, auch wenn es in Spalten unter einem gelöschten Block steht.
import { describe, expect, it } from "vitest";
import { blockCommands as cmd, MemoryPersistence, WorkspaceStore, type Block, type WireRecord } from "../src/index.js";

const STAMP = { millis: 1, counter: 0, node: "x" };
const blk = (id: string, type: string, parent: string, sk: string, extra: Partial<Block> = {}): WireRecord => ({ kind: "block", data: { id, type, parent, sk, createdAt: 0, updatedAt: 0, stamp: STAMP, ...extra } as Block });
const make = (records: WireRecord[]) => {
  let now = 1000;
  return new WorkspaceStore({ persistence: new MemoryPersistence([blk("P", "page", "w", "a0", { text: "Page" }), blk("Q", "page", "w", "a1", { text: "Other" }), ...records]), node: "n", now: () => (now += 10) });
};
const text = (s: WorkspaceStore, page = "P") => cmd.flatText(cmd.flatPage(s, page));
const edit = (s: WorkspaceStore, from: number, to: number, insert = "") => cmd.editFlat(s, "P", { from, to, insert });
const O = "\uFFFC";

/** „before“, eine Kopie von [one, two] auf Seite Q, „after“. */
const copied = () => make([blk("S", "syncedBlock", "b:Q", "a0", { props: { syncSource: "S" } }), blk("one", "text", "b:S", "a0", { text: "one" }), blk("two", "text", "b:S", "a1", { text: "two" }),
  blk("a", "text", "b:P", "a0", { text: "before" }), blk("C", "syncedBlock", "b:P", "a1", { props: { syncSource: "S" } }), blk("z", "text", "b:P", "a2", { text: "after" })]);

describe("Auswahl über eine synchronisierte Kopie", () => {
  it("löscht die Kopie, nie den Inhalt ihres Originals auf der anderen Seite", () => {
    for (const [from, to, rest] of [[3, 18, "beffter\n"], [0, 23, "\n"], [0, 17, "after\n"]] as const) {
      const s = copied();
      expect(text(s)).toBe(`before\n${O}\none\ntwo\nafter\n`);
      edit(s, from, to);
      expect(text(s), `${from}-${to}`).toBe(rest);
      expect(text(s, "Q"), `${from}-${to}`).toBe(`${O}\none\ntwo\n`);
    }
  });

  it("lässt den Inhalt stehen, wenn die Auswahl mitten darin beginnt oder endet", () => {
    for (const [from, to, rest] of [[10, 19, `before\n${O}\none\ntwo\nter\n`], [3, 11, `bef\n${O}\none\ntwo\nafter\n`], [8, 19, `before\n${O}\none\ntwo\nter\n`]] as const) {
      const s = copied();
      edit(s, from, to);
      expect(text(s), `${from}-${to}`).toBe(rest);
      expect(text(s, "Q"), `${from}-${to}`).toBe(`${O}\none\ntwo\n`);
    }
  });

  it("ändert den gemeinsamen Inhalt, wenn die Auswahl ganz darin liegt", () => {
    const s = copied();
    edit(s, 10, 14);
    expect(text(s, "Q")).toBe(`${O}\nowo\n`);
  });

  it("Getipptes ersetzt nur, was außerhalb liegt, und geht nie verloren", () => {
    const s = copied();
    edit(s, 3, 18, "X");
    expect([text(s), text(s, "Q")]).toEqual(["befXfter\n", `${O}\none\ntwo\n`]);
    const t = copied();
    edit(t, 10, 17, "X");
    expect([text(t), text(t, "Q")]).toEqual([`before\n${O}\none\ntwo\nXafter\n`, `${O}\none\ntwo\n`]);
  });

  it("löscht über „Delete“ nichts im Original, wenn die Auswahl darin beginnt oder endet", () => {
    const s = copied(), lines = cmd.flatPage(s, "P"), doomed = (...ids: string[]) => [...cmd.flatDoomed(s, lines, new Set(ids))];
    expect(doomed("two", "z")).toEqual(["z"]);
    expect(doomed("a", "C", "one")).toEqual(["a", "C"]);
    expect(doomed("one", "two")).toEqual(["one", "two"]);
  });

  it("bewegt die Spalten nicht, in denen das Original auf seiner Seite steht", () => {
    const s = make([blk("L", "columnList", "b:Q", "a0"), blk("c1", "column", "b:L", "a0"), blk("c2", "column", "b:L", "a1"), blk("other", "text", "b:c2", "a0", { text: "other" }),
      blk("S", "syncedBlock", "b:c1", "a0", { props: { syncSource: "S" } }), blk("one", "text", "b:S", "a0", { text: "one" }), blk("two", "text", "b:S", "a1", { text: "two" }),
      blk("C", "syncedBlock", "b:P", "a0", { props: { syncSource: "S" } }), blk("z", "text", "b:P", "a1", { text: "z" })]), lines = cmd.flatPage(s, "P");
    expect(cmd.flatRoots(s, lines, ["C", "one", "two"])).toEqual(["C"]);
    expect(cmd.flatRoots(s, lines, ["one", "two"])).toEqual(["one", "two"]);
  });

  it("kopiert eine ausgewählte Kopie einmal, nicht noch einmal mit ihrem Inhalt", () => {
    const s = copied(), lines = cmd.flatPage(s, "P");
    expect(cmd.flatRoots(s, lines, lines.map((l) => l.id))).toEqual(["a", "C", "z"]);
    expect([...cmd.flatDoomed(s, lines, new Set(lines.map((l) => l.id)))]).toEqual(["a", "C", "z"]);
  });

  it("Das Original auf dieser Seite löscht man wie jeden Block", () => {
    const s = make([blk("a", "text", "b:P", "a0", { text: "ab" }), blk("S", "syncedBlock", "b:P", "a1", { props: { syncSource: "S" } }), blk("one", "text", "b:S", "a0", { text: "one" }), blk("z", "text", "b:P", "a2", { text: "yz" })]);
    edit(s, 1, 10);
    expect(text(s)).toBe("az\n");
  });
});

describe("Spalten unter einem gelöschten Block", () => {
  /** „before“, ein Block mit zwei Spalten (left, more | right), „after“. */
  const nested = (type: string) => make([blk("a", "text", "b:P", "a0", { text: "before" }), blk("T", type, "b:P", "a1", { text: "Title", props: { isOpen: true } }), blk("L", "columnList", "b:T", "a0"),
    blk("L1", "column", "b:L", "a0"), blk("L2", "column", "b:L", "a1"), blk("l", "text", "b:L1", "a0", { text: "left" }), blk("m", "text", "b:L1", "a1", { text: "more" }), blk("r", "text", "b:L2", "a0", { text: "right" }), blk("z", "text", "b:P", "a2", { text: "after" })]);

  it.each(["toggle", "callout", "bulletedList"])("bleiben stehen, wenn sie nicht gewählt waren (%s)", (type) => {
    const s = nested(type);
    expect(text(s)).toBe("before\nTitle\nleft\nmore\nright\nafter\n");
    edit(s, 3, 15);
    expect(text(s)).toBe("bef\nft\nmore\nright\nafter\n");
    expect(s.blocks.get("r")!.parent).toBe("b:L2");
    const t = nested(type);
    edit(t, 7, 13);
    expect(text(t)).toBe("before\nleft\nmore\nright\nafter\n");
    const u = nested(type);
    edit(u, 3, 9);
    expect(text(u)).toBe("beftle\nleft\nmore\nright\nafter\n");
  });

  it("Text statt des einzigen Blocks einer Spalte steht in dieser Spalte", () => {
    const s = make([blk("a", "text", "b:P", "a0", { text: "ab" }), blk("L", "columnList", "b:P", "a1"), blk("L1", "column", "b:L", "a0"), blk("L2", "column", "b:L", "a1"), blk("d", "divider", "b:L1", "a0"), blk("r", "text", "b:L2", "a0", { text: "right" })]);
    edit(s, 3, 4, "X");
    expect(text(s)).toBe("ab\nX\nright\n");
    const made = cmd.flatPage(s, "P")[1]!;
    expect(made.block.parent).toBe("b:L1");
    const t = make([blk("d", "divider", "b:P", "a0")]);
    edit(t, 0, 1, "X");
    expect(text(t)).toBe("X\n");
  });
});

it("verliert bei zufälligen Löschungen über Kopien und Spalten nichts, das nicht ausgewählt war", () => {
  let seed = 11;
  const rnd = (n: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
  const types = ["text", "bulletedList", "toggle", "callout", "divider", "copy", "columns"];
  for (let round = 0; round < 1500; round++) {
    const recs: WireRecord[] = [blk("S", "syncedBlock", "b:Q", "a0", { props: { syncSource: "S" } }), blk("s1", "text", "b:S", "a0", { text: "UV" }), blk("s2", "toggle", "b:S", "a1", { text: "W", props: { isOpen: true } }), blk("s3", "text", "b:s2", "a0", { text: "XY" })];
    const nest = ["P"];
    let copy = false;
    for (let i = 0, n = 3 + rnd(7); i < n; i++) {
      const type = types[rnd(types.length)]!, id = "k" + i, parent = "b:" + nest[rnd(nest.length)]!, sk = "a" + String(i).padStart(2, "0");
      if (type === "columns") {
        recs.push(blk(id, "columnList", parent, sk));
        for (const c of ["x", "y"]) { recs.push(blk(id + c, "column", "b:" + id, "a" + (c === "x" ? 0 : 1)), blk(id + c + "t", "text", "b:" + id + c, "a00", { text: c + i })); nest.push(id + c); }
      } else if (type === "copy") {
        if (copy) continue;
        copy = true;
        recs.push(blk(id, "syncedBlock", parent, sk, { props: { syncSource: "S" } }));
      } else {
        recs.push(blk(id, type, parent, sk, type === "divider" ? {} : { text: "w".repeat(rnd(3)) + String.fromCharCode(97 + i), ...(type === "toggle" ? { props: { isOpen: true } } : {}) }));
        if (type !== "divider") nest.push(id);
      }
    }
    const s = make(recs), old = text(s), other = text(s, "Q"), lines = cmd.flatPage(s, "P");
    const from = rnd(old.length), to = from + 2 + rnd(old.length - from);
    if (to > old.length) continue;
    const why = `${round}: ${JSON.stringify(old)} ${from}-${to} ${lines.map((l) => l.depth + l.block.type + (l.via ? "*" : "")).join(" ")}`;
    const at = (p: number) => lines.findLast((l) => l.start <= p)!;
    // Gleich hinter dem Zeichen der Kopie beginnt ihr Inhalt.
    const starts = !!at(from).via || at(from).block.type === "syncedBlock" && from > at(from).start, inside = starts && !!at(to).via && to < old.length;
    edit(s, from, to);
    if (!inside) expect(text(s, "Q"), why).toBe(other);
    // Was außerhalb der Auswahl stand, steht noch da. Der Inhalt der Kopie zählt nur, solange sie selbst da ist.
    const kept = [...old].filter((c, i) => (i < from || i >= to) && c !== "\n" && !/[UVWXY]/.test(c)).join(""), now = [...text(s)].filter((c) => c !== "\n" && !/[UVWXY]/.test(c)).join("");
    expect(now.length, why).toBeGreaterThanOrEqual(kept.length);
    expect(now.replaceAll(O, ""), why).toBe(kept.replaceAll(O, ""));
    s.undo();
    expect([text(s), text(s, "Q")], why).toEqual([old, other]);
  }
});
