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

  it("klappt auf Wunsch auf und zu, ohne die Seite zu ändern", () => {
    const s = make([blk("t", "toggle", "b:P", "a0", { text: "More" }), blk("k", "text", "b:t", "a0", { text: "Inside" }), blk("o", "toggle", "b:P", "a1", { text: "Open", props: { isOpen: true } }), blk("l", "text", "b:o", "a0", { text: "Seen" })]);
    const as = (open?: (b: Block) => boolean | undefined) => cmd.flatPage(s, "P", undefined, open).map((l) => l.id);
    expect(as()).toEqual(["t", "o", "l"]);
    expect(as((b) => (b.id === "t" ? true : undefined))).toEqual(["t", "k", "o", "l"]);
    expect(as(() => false)).toEqual(["t", "o"]);
    expect(as()).toEqual(["t", "o", "l"]);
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

  it("stellt Spalten untereinander und lässt Text in seiner Spalte", () => {
    const cols = () => make([
      blk("a", "text", "b:P", "a0", { text: "Top" }), blk("L", "columnList", "b:P", "a1"), blk("c1", "column", "b:L", "a0"), blk("c2", "column", "b:L", "a1"),
      blk("x", "text", "b:c1", "a0", { text: "One" }), blk("y", "text", "b:c1", "a1", { text: "Two" }), blk("z", "text", "b:c2", "a0", { text: "Right" }), blk("k", "bulletedList", "b:z", "a0", { text: "Kid" }),
      blk("e", "text", "b:P", "a2", { text: "End" }),
    ]);
    const at = (s: WorkspaceStore, id: string) => s.blocks.get(id)?.parent;
    const col = (s: WorkspaceStore, id: string) => s.children("b:" + id).map((c) => plainText(s.blocks.get(c)!.text));
    expect(text(cols())).toBe("Top\nOne\nTwo\nRight\nKid\nEnd\n");
    // ⌫ am Anfang der zweiten Spalte und ⌦ am Ende der ersten: nichts wandert, die Marke bleibt.
    let s = cols();
    expect(edit(s, 11, 12, "")).toBe(12);
    expect(edit(s, 11, 12, "", true)).toBe(11);
    expect(edit(s, 3, 4, "")).toBe(4);
    expect(text(s)).toBe(text(cols()));
    // Return und Tippen am Rand der Spalte bleiben in ihr.
    expect(edit(s, 11, 11, "\n")).toBe(12);
    edit(s, 12, 12, "New");
    expect(col(s, "c1")).toEqual(["One", "Two", "New"]);
    expect(col(s, "c2")).toEqual(["Right"]);
    // Über den Rand gelöscht: Beide Hälften bleiben, wo sie sind; Getipptes kommt an den Anfang der Auswahl.
    s = cols();
    expect(edit(s, 9, 14, "!")).toBe(10);
    expect(col(s, "c1")).toEqual(["One", "T!"]);
    expect(col(s, "c2")).toEqual(["ght"]);
    s.undo();
    expect(text(s)).toBe(text(cols()));
    // Die zweite Spalte ganz weg: Übrig bleibt keine Liste mit nur einer Spalte, der Unterpunkt war nicht gewählt.
    edit(s, 11, 17, "");
    expect(text(s)).toBe("Top\nOne\nTwo\nKid\nEnd\n");
    expect(at(s, "k")).toBe("b:c2");
    s = cols();
    edit(s, 11, 21, "");
    expect(text(s)).toBe("Top\nOne\nTwo\nEnd\n");
    expect([at(s, "x"), at(s, "y"), s.blocks.has("L"), s.blocks.has("c1")]).toEqual(["b:P", "b:P", false, false]);
    // Davor bis dahinter ist eine gewöhnliche Auswahl.
    s = cols();
    edit(s, 1, 23, "");
    expect(text(s)).toBe("Tnd\n");
    expect(s.blocks.has("L")).toBe(false);
    // Ein leerer Absatz am Anfang der Spalte geht mit ⌫, eine leere Spalte mit ihm.
    s = cols();
    cmd.outdentBlocks(s, ["k"]);
    edit(s, 12, 17, "");
    expect(edit(s, 11, 12, "")).toBe(11);
    expect(col(s, "c2")).toEqual(["Kid"]);
    cmd.replaceText(s, { blockId: "k", from: 0, to: 3 }, "");
    edit(s, 11, 12, "");
    expect(s.blocks.get("k")!.type).toBe("text");
    edit(s, 11, 12, "");
    expect(text(s)).toBe("Top\nOne\nTwo\nEnd\n");
    expect(s.blocks.has("L")).toBe(false);
    // Alles in den Spalten gewählt: gemeint sind die Spalten.
    s = cols();
    expect(cmd.flatRoots(s, cmd.flatPage(s, "P"), ["x", "y", "z", "k"])).toEqual(["L"]);
    expect(cmd.flatRoots(s, cmd.flatPage(s, "P"), ["x", "y"])).toEqual(["x", "y"]);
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
      // Jede dritte Seite steht in Spalten, jede sechste in Spalten in einer Spalte.
      if (round % 3 === 0) {
        const outer = round % 6 === 0;
        recs.push(blk("L", "columnList", outer ? "b:C" : "b:P", "a045"), blk("L1", "column", "b:L", "a0"), blk("L2", "column", "b:L", "a1"));
        if (outer) recs.push(blk("O", "columnList", "b:P", "a045"), blk("C", "column", "b:O", "a0"), blk("D", "column", "b:O", "a1"), blk("dd", "text", "b:D", "a0", { text: "z" }));
        for (const r of recs) if (r.kind === "block" && r.data.parent === "b:P" && !["L", "O"].includes(r.data.id)) (r.data as { parent: string }).parent = rnd(3) === 0 ? "b:P" : "b:L" + (1 + rnd(2));
        for (const c of ["L1", "L2"]) if (!recs.some((r) => r.kind === "block" && r.data.parent === "b:" + c)) recs.push(blk("f" + c, "text", "b:" + c, "a0", { text: "q" }));
      }
      const s = make(recs), old = text(s), room = (id: string): string => { const p = s.blocks.get(id)!.parent.slice(2), b = s.blocks.get(p); return !b || b.type === "column" || b.type === "page" ? p : room(p); };
      const rooms = new Map(cmd.flatPage(s, "P").map((l) => [l.id, room(l.id)])), lines = cmd.flatPage(s, "P");
      const from = rnd(old.length), to = from + 2 + rnd(old.length - from);
      if (to > old.length) continue;
      edit(s, from, to, "");
      const letters = (t: string) => [...t.replaceAll("\n", "")].join("");
      expect(letters(text(s)), `${round}: ${JSON.stringify(old)} ${from}-${to}\n${lines.map((l) => l.depth + l.block.type).join(" ")}`).toBe(letters(old.slice(0, from) + old.slice(to)));
      // Keine leere Spalte, keine Liste mit nur einer, und was noch in einer Spalte steht, steht in seiner.
      for (const b of s.blocks.values()) if (/^column/.test(b.type)) expect(s.children("b:" + b.id).length, `${round}: ${b.id}`).toBeGreaterThan(b.type === "column" ? 0 : 1);
      for (const l of cmd.flatPage(s, "P")) if (rooms.has(l.id) && s.blocks.has(rooms.get(l.id)!)) expect(room(l.id), `${round}: ${l.id}`).toBe(rooms.get(l.id));
      s.undo();
      expect(text(s)).toBe(old);
    }
  });
});
