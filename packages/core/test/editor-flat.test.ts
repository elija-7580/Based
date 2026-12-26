// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Eine Seite als fortlaufender Text (Editor der iPhone-App): Was das Textfeld meldet, tut dasselbe wie die Tastatur im
// Browser, und über Blockgrenzen geht nichts verloren, das nicht ausgewählt war.
import { describe, expect, it } from "vitest";
import { blockCommands as cmd, MemoryPersistence, plainText, WorkspaceStore, type Block, type WireRecord } from "../src/index.js";

const STAMP = { millis: 1, counter: 0, node: "x" };
type Extra = Partial<Omit<Block, "id" | "type" | "parent" | "sk">>;
const blk = (id: string, type: string, parent: string, sk: string, extra: Extra = {}): WireRecord => ({ kind: "block", data: { id, type, parent, sk, createdAt: 0, updatedAt: 0, stamp: STAMP, ...extra } as Block });
const make = (records: WireRecord[]) => {
  let now = 1000;
  return new WorkspaceStore({ persistence: new MemoryPersistence([blk("P", "page", "w", "a0", { text: "Page" }), ...records]), node: "n", now: () => (now += 10) });
};
const text = (s: WorkspaceStore) => cmd.flatText(cmd.flatPage(s, "P"));
const shape = (s: WorkspaceStore) => cmd.flatPage(s, "P").map((l) => `${"  ".repeat(l.depth)}${l.block.type}: ${plainText(l.block.text)}`);
/** Ändern und die Schreibmarke danach, als Stelle in der Seite. */
const edit = (s: WorkspaceStore, from: number, to: number, insert: string, forward = false) => {
  const focus = cmd.editFlat(s, "P", { from, to, insert, forward });
  return cmd.flatRange(cmd.flatPage(s, "P"), focus)?.from;
};

const three = () => make([blk("a", "text", "b:P", "a0", { text: "One" }), blk("b", "heading2", "b:P", "a1", { text: "Two" }), blk("c", "bulletedList", "b:P", "a2", { text: "Three" }), blk("d", "bulletedList", "b:c", "a0", { text: "Child" })]);

describe("flache Seite", () => {
  it("zeigt ein Ergebnis statt seines Codes und verbindet beides nie mit dem Absatz daneben", () => {
    const s = make([blk("a", "text", "b:P", "a0", { text: "One" }), blk("m", "code", "b:P", "a1", { text: "graph TD\nA-->B", props: { language: "mermaid" } }), blk("b", "text", "b:P", "a2", { text: "Two" }), blk("e", "text", "b:P", "a3", { text: "" }),
      blk("h", "code", "b:P", "a4", { text: "<b>Hi</b>", props: { language: "html" } }), blk("c", "code", "b:P", "a5", { text: "<i>raw</i>", props: { language: "html", codeView: "code" } })]);
    expect(text(s)).toBe("One\n\uFFFC\nTwo\n\n\uFFFC\n<i>raw</i>\n");
    // ⌫ vor „Two“ und ⌦ hinter „One“: Der Code bleibt, was er ist.
    edit(s, 5, 6, "");
    edit(s, 3, 4, "", true);
    expect(plainText(s.blocks.get("m")!.text)).toBe("graph TD\nA-->B");
    expect(text(s)).toBe("One\n\uFFFC\nTwo\n\n\uFFFC\n<i>raw</i>\n");
    // Der leere Absatz vor einem Ergebnis geht weg; über es hinweg fällt es ganz.
    edit(s, 10, 11, "");
    expect(text(s)).toBe("One\n\uFFFC\nTwo\n\uFFFC\n<i>raw</i>\n");
    edit(s, 2, 7, "");
    expect(text(s)).toBe("Onwo\n\uFFFC\n<i>raw</i>\n");
  });

  it("zeigt unter einer Kopie den Inhalt des Originals, jeden Block nur einmal, und die Vorlage eines Knopfs gar nicht", () => {
    const s = make([blk("q", "page", "w", "a1"), blk("o", "syncedBlock", "b:q", "a0", { props: { syncSource: "o" } }), blk("x", "text", "b:o", "a0", { text: "Shared" }),
      blk("s", "syncedBlock", "b:P", "a0", { props: { syncSource: "o" } }), blk("s2", "syncedBlock", "b:P", "a1", { props: { syncSource: "o" } }), blk("n", "button", "b:P", "a2"), blk("k", "text", "b:n", "a0", { text: "Template" })]);
    expect(shape(s)).toEqual(["syncedBlock: ", "  text: Shared", "syncedBlock: ", "button: "]);
    edit(s, 2, 2, "Now ");
    expect(plainText(s.blocks.get("x")!.text)).toBe("Now Shared");
  });

  it("bildet Zeilen, Umbrüche und Blöcke ohne Text ab", () => {
    const s = make([blk("a", "text", "b:P", "a0", { text: "One\nmore" }), blk("i", "divider", "b:P", "a1"), blk("t", "toggle", "b:P", "a2", { text: "Closed" }), blk("h", "text", "b:t", "a0", { text: "hidden" })]);
    expect(text(s)).toBe("One\u2028more\n\uFFFC\nClosed\n");
  });

  it("tippt, setzt Kürzel und Formate, teilt mit Return", () => {
    const s = three();
    expect(edit(s, 3, 3, "!")).toBe(4);
    expect(edit(s, 4, 4, "\n")).toBe(5);
    expect(edit(s, 5, 5, "-")).toBe(6);
    // „- “ wird zum Listenpunkt, das Kürzel verschwindet.
    expect(edit(s, 6, 6, " ")).toBe(5);
    expect(shape(s).slice(0, 2)).toEqual(["text: One!", "bulletedList: "]);
    for (const [i, c] of [..."**x**"].entries()) edit(s, 5 + i, 5 + i, c);
    expect(s.blocks.get(cmd.flatPage(s, "P")[1]!.id)!.text).toEqual([{ t: "x", m: { b: true } }]);
  });

  it("⌫ am Zeilenanfang geht Schritt für Schritt wie im Browser", () => {
    const s = three();
    // „Two“ ist eine Überschrift: erst Text, dann angehängt.
    expect(edit(s, 3, 4, "")).toBe(4);
    expect(shape(s)[1]).toBe("text: Two");
    expect(edit(s, 3, 4, "")).toBe(3);
    expect(shape(s)[0]).toBe("text: OneTwo");
    // ⌦ hängt gleich an.
    expect(edit(s, 6, 7, "", true)).toBe(6);
    expect(shape(s)[0]).toBe("text: OneTwoThree");
    expect(text(s)).toBe("OneTwoThree\nChild\n");
  });

  it("löscht über Absätze, Unterpunkte bleiben", () => {
    const s = three();
    // „O|ne Two Th|ree“
    expect(edit(s, 1, 10, "")).toBe(1);
    expect(shape(s)).toEqual(["text: Oree", "  bulletedList: Child"]);
    s.undo();
    expect(shape(s)).toEqual(shape(three()));
    // Ganze Zeile samt Umbruch: Die Überschrift dahinter bleibt eine.
    edit(s, 0, 4, "");
    expect(shape(s)[0]).toBe("heading2: Two");
  });

  it("schreibt neben Bilder und unter die Seite, löscht ein Bild als Ganzes", () => {
    const s = make([blk("i", "image", "b:P", "a0"), blk("a", "text", "b:P", "a1", { text: "x" })]);
    edit(s, 1, 1, "\n");
    expect(shape(s)).toEqual(["image: ", "text: ", "text: x"]);
    edit(s, 5, 5, "End");
    expect(shape(s).at(-1)).toBe("text: End");
    edit(s, 0, 1, "");
    expect(shape(s)[0]).toBe("text: ");
    edit(make([]), 0, 0, "First");
  });

  it("fügt mehrere Absätze als Absätze ein", () => {
    const s = make([blk("a", "text", "b:P", "a0", { text: "ab" })]);
    edit(s, 1, 1, "1\n2");
    expect(text(s)).toBe("a1\n2b\n");
  });

  it("verliert bei zufälligen Löschungen über Blöcke nichts, das nicht ausgewählt war", () => {
    let seed = 7;
    const rnd = (n: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
    const types = ["text", "bulletedList", "todo", "heading1", "quote", "divider", "toggle", "callout"];
    for (let round = 0; round < 400; round++) {
      const recs: WireRecord[] = [], nest: string[] = ["P"];
      for (let i = 0, n = 2 + rnd(8); i < n; i++) {
        const type = types[rnd(types.length)]!, id = "k" + i, parent = nest[rnd(nest.length)]!;
        recs.push(blk(id, type, "b:" + parent, "a" + String(i).padStart(2, "0"), type === "divider" ? {} : { text: "w".repeat(rnd(3)) + String.fromCharCode(97 + i), ...(type === "toggle" ? { props: { isOpen: true } } : {}) }));
        if (!["divider", "heading1"].includes(type)) nest.push(id);
      }
      const s = make(recs), old = text(s), lines = cmd.flatPage(s, "P");
      const from = rnd(old.length), to = from + 2 + rnd(old.length - from);
      if (to > old.length) continue;
      edit(s, from, to, "");
      const letters = (t: string) => [...t.replaceAll("\n", "")].join("");
      expect(letters(text(s)), `${round}: ${JSON.stringify(old)} ${from}-${to}\n${lines.map((l) => l.depth + l.block.type).join(" ")}`).toBe(letters(old.slice(0, from) + old.slice(to)));
      s.undo();
      expect(text(s)).toBe(old);
    }
  });
});
