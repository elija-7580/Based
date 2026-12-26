// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Eine Besprechung im fortlaufenden Text der iPhone-App: Notizen schreibt man wie jeden Absatz, und was aufgenommen oder
// mitgeschrieben ist, geht mit keiner Auswahl verloren, die es nur streift.
import { describe, expect, it } from "vitest";
import { blockCommands as cmd, MemoryPersistence, plainText, WorkspaceStore, type Block, type WireRecord } from "../src/index.js";

const STAMP = { millis: 1, counter: 0, node: "x" };
type Extra = Partial<Omit<Block, "id" | "type" | "parent" | "sk">>;
const blk = (id: string, type: string, parent: string, sk: string, extra: Extra = {}): WireRecord => ({ kind: "block", data: { id, type, parent, sk, createdAt: 0, updatedAt: 0, stamp: STAMP, ...extra } as Block });
const make = () => {
  let now = 1000;
  return new WorkspaceStore({ node: "n", now: () => (now += 10), persistence: new MemoryPersistence([
    blk("P", "page", "w", "a0", { text: "Page" }), blk("a", "text", "b:P", "a0", { text: "Before" }),
    blk("m", "meeting", "b:P", "a1", { text: "Weekly", props: { meeting: { status: "ready" } } }),
    blk("ns", "meetingSection", "b:m", "a0", { props: { meetingSection: "notes" } }), blk("n1", "text", "b:ns", "a0", { text: "One" }), blk("n2", "bulletedList", "b:ns", "a1", { text: "Two" }),
    blk("ss", "meetingSection", "b:m", "a1", { props: { meetingSection: "summary" } }), blk("s1", "text", "b:ss", "a0", { text: "Sum" }),
    blk("t1", "transcript", "b:m", "a2", { props: { segments: [{ id: "x", s: 0, e: 1, t: "Hello" }] } }), blk("t2", "transcript", "b:m", "a3", { props: { segments: [{ id: "y", s: 9, e: 10, t: "Bye" }] } }),
    blk("z", "text", "b:P", "a2", { text: "After" }),
  ] as WireRecord[]) });
};
const open = (part: cmd.FlatMeetingPart, busy = false): cmd.FlatMeetings => ({ part: () => part, busy: () => busy });
const shape = (s: WorkspaceStore, m: cmd.FlatMeetings) => cmd.flatPage(s, "P", m).map((l) => (cmd.isFlatText(l.block) ? plainText(l.block.text) : l.id));
/** Ändern zwischen zwei Zeilen; `end` zählt vom Ende der Zeile. */
const edit = (s: WorkspaceStore, m: cmd.FlatMeetings, from: [string, number], to: [string, number], insert = "", forward = false) => {
  const lines = cmd.flatPage(s, "P", m), at = ([id, n]: [string, number]) => lines.find((l) => l.id === id)!.start + n;
  return cmd.editFlat(s, "P", { from: at(from), to: at(to), insert, forward }, m);
};
const NOTES = open("notes"), WORDS = open("transcript");

describe("Besprechung im fortlaufenden Text", () => {
  it("zeigt den offenen Teil, und ohne Auskunft nur die eine Zeile", () => {
    const s = make();
    expect(cmd.flatPage(s, "P").map((l) => l.id)).toEqual(["a", "m", "z"]);
    expect(shape(s, NOTES)).toEqual(["Before", "m", "One", "Two", "ns", "After"]);
    expect(shape(s, open("summary"))).toEqual(["Before", "m", "Sum", "ss", "After"]);
    expect(shape(s, WORDS)).toEqual(["Before", "m", "t1", "t2", "After"]);
  });

  it("schreibt, teilt und verbindet Notizen in ihrem Abschnitt", () => {
    const s = make();
    edit(s, NOTES, ["n1", 3], ["n1", 3], "\n");
    edit(s, NOTES, ["n1", 0], ["n1", 3], "First");
    expect(shape(s, NOTES)).toEqual(["Before", "m", "First", "", "Two", "ns", "After"]);
    expect(edit(s, NOTES, ["m", 1], ["m", 1], "Top")).toMatchObject({ offset: 3 });
    expect(edit(s, NOTES, ["ns", 0], ["ns", 0], "End")).toMatchObject({ offset: 3 });
    expect(shape(s, NOTES)).toEqual(["Before", "m", "Top", "First", "", "Two", "End", "ns", "After"]);
    edit(s, NOTES, ["ns", 1], ["ns", 1], "Below");
    expect(shape(s, NOTES).slice(-3)).toEqual(["ns", "Below", "After"]);
  });

  it("⌫ am Anfang der ersten Notiz lässt die Besprechung stehen; eine leere erste Notiz geht", () => {
    const s = make(), before = shape(s, NOTES);
    edit(s, NOTES, ["m", 1], ["n1", 0]);
    expect(shape(s, NOTES)).toEqual(before);
    edit(s, NOTES, ["n1", 0], ["n1", 3]);
    expect(edit(s, NOTES, ["m", 1], ["n1", 0])).toEqual({ blockId: "n2", offset: 0 });
    expect(shape(s, NOTES)).toEqual(["Before", "m", "Two", "ns", "After"]);
    // Vor dem Fuß und hinter der Besprechung ebenso.
    edit(s, NOTES, ["n2", 3], ["ns", 0]);
    edit(s, NOTES, ["ns", 1], ["z", 0]);
    edit(s, WORDS, ["t2", 1], ["z", 0]);
    expect(shape(s, NOTES)).toEqual(["Before", "m", "Two", "ns", "After"]);
  });

  it("verliert nichts, wenn eine Auswahl die Besprechung nur streift", () => {
    for (const m of [NOTES, WORDS, open("summary")]) {
      const s = make(), lines = shape(s, m);
      edit(s, m, ["m", 0], ["m", 1]);
      expect(shape(s, m)).toEqual(lines);
      edit(s, m, ["a", 3], ["m", 1]);
      expect(shape(s, m)).toEqual(["Bef", ...lines.slice(1)]);
      expect([...s.blocks.values()].filter((b) => b.trashedAt === undefined)).toHaveLength(11);
    }
    const s = make();
    edit(s, NOTES, ["a", 3], ["n2", 1]);
    expect(shape(s, NOTES)).toEqual(["Bef", "m", "wo", "ns", "After"]);
    edit(s, NOTES, ["n2", 1], ["z", 2]);
    expect(shape(s, NOTES)).toEqual(["Bef", "m", "w", "ns", "ter"]);
    edit(s, WORDS, ["t1", 0], ["t2", 1]);
    edit(s, WORDS, ["t2", 0], ["z", 0]);
    expect(shape(s, WORDS)).toEqual(["Bef", "m", "t1", "t2", "ter"]);
    // Getippt statt des Gewählten: Es kommt dazu, die Zeile bleibt.
    edit(s, WORDS, ["t1", 0], ["t1", 1], "x");
    expect(shape(s, WORDS)).toEqual(["Bef", "m", "t1", "t2", "x", "ter"]);
    edit(s, NOTES, ["m", 0], ["m", 1], "y");
    expect(shape(s, NOTES)).toEqual(["Bef", "m", "y", "w", "ns", "x", "ter"]);
  });

  it("löscht sie nur ganz, und nie während der Aufnahme", () => {
    const s = make();
    edit(s, open("notes", true), ["a", 0], ["z", 0]);
    expect(shape(s, NOTES)).toEqual(["m", "ns", "After"]);
    const t = make();
    edit(t, WORDS, ["a", 2], ["z", 2]);
    expect(shape(t, WORDS)).toEqual(["Beter"]);
    expect(t.blocks.get("m")?.trashedAt ?? t.blocks.has("m")).not.toBe(true);
    t.undo();
    expect(shape(t, WORDS)).toEqual(["Before", "m", "t1", "t2", "After"]);
  });

  it("lässt auch einen zugeklappten Block stehen, unter dem gerade aufgenommen wird", () => {
    const s = make();
    s.transact("Move", (tx) => { tx.put(blk("T", "toggle", "b:P", "a05", { text: "Folded" })); tx.update("m", (b) => { b.parent = "b:T"; }); });
    const doomed = (busy: boolean) => { const m = open("notes", busy), lines = cmd.flatPage(s, "P", m); expect(lines.map((l) => l.id)).toEqual(["a", "T", "z"]); return [...cmd.flatDoomed(s, lines, new Set(["a", "T"]), m)]; };
    expect(doomed(true)).toEqual(["a"]);
    expect(doomed(false)).toEqual(["a", "T"]);
  });
});
