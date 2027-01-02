// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { blockCommands as cmd, MemoryPersistence, plainText, WorkspaceStore, type Block, type WireRecord } from "@based/core";
import { phoneTable } from "@based/database-ui/phone-table";
import { slashItemsFor } from "@based/editor";
import { describe, expect, it, vi } from "vitest";
import { nativePageFits, PageText, type NativeLine, type PageEdit, type PagePatch, type PageSuggestion } from "./pageText.js";

const record = (id: string, type: string, parent: string, sk: string, text: string): WireRecord =>
  ({ kind: "block", data: { id, type, parent, sk, text, createdAt: 0, updatedAt: 0, stamp: { millis: 1, counter: 0, node: "x" } } as Block });
/** Zugeklappter Abschnitt „Mehr“. */
const shut = (id: string, sk: string): WireRecord => { const made = record(id, "toggle", "b:P", sk, "Mehr"); (made.data as Block).props = { isOpen: false }; return made; };
function pageStore(text: string[]) {
  let now = 1000;
  const lines = text.map((t, i) => record("b" + i, "text", "b:P", "a" + String.fromCharCode(48 + Math.floor(i / 26)) + String.fromCharCode(97 + (i % 26)), t));
  return { pageID: "P", store: new WorkspaceStore({ persistence: new MemoryPersistence([record("P", "page", "w", "a0", "Page"), ...lines]), node: "n", now: () => (now += 10) }) };
}
const words = (l: NativeLine) => (l.runs ? l.runs.map((r) => r.t).join("") : cmd.FLAT_OBJECT) + "\n";

/** Das Textfeld von iOS, so weit es für die Verbindung zählt (Screens/PageText.swift): ändert sofort, übernimmt später. */
class Field {
  text = "";
  caret = 0;
  lines: NativeLine[] = [];
  suggest: PageSuggestion[] = [];
  rev = 0;
  private seq = 0;
  private feed = "";
  inbox: PagePatch[] = [];
  outbox: (() => void)[] = [];
  page!: PageText;

  take() {
    for (const p of this.inbox.splice(0)) {
      if (p.first) { this.lines = []; this.feed = p.feed; }
      this.lines.splice(p.at, p.gone, ...p.lines);
      if (p.suggest) this.suggest = p.suggest;
      if (p.ack < this.seq) continue;
      this.text = this.lines.map(words).join("");
      this.rev = p.rev;
      if (p.caret) this.caret = p.caret.from;
    }
  }
  send() { for (const run of this.outbox.splice(0)) run(); }
  edit(e: PageEdit) {
    const { rev } = this, seq = ++this.seq;
    this.outbox.push(() => this.page.edit(this.feed, rev, seq, e));
  }
  put(insert: string, from = this.caret, to = from) {
    this.edit({ op: "text", from, to, insert });
    this.text = this.text.slice(0, from) + insert + this.text.slice(to);
    this.caret = from + insert.length;
  }
  back() { if (this.caret) this.put("", this.caret - 1, this.caret); }
  settle() { this.send(); this.take(); }
  /** Ein Zeichen nach dem anderen, jedes gleich beantwortet. */
  type(text: string) { for (const c of text) { this.put(c); this.settle(); } }
  at(word: string) { this.caret = this.text.indexOf(word) + word.length; }
}

function open(text: string[]) {
  const { store, pageID } = pageStore(text);
  const field = new Field();
  const opened: string[] = [];
  field.page = new PageText({
    store, pageID, send: (p) => void field.inbox.push(structuredClone(p)), page: () => ({ title: "Other", lead: { symbol: "doc.text" } }),
    slash: slashItemsFor(false).filter((i) => !i.linkDatabase && !i.inline), slashLead: () => ({ symbol: "circle" }),
    mentions: async (q) => ({ items: [{ kind: "new", title: q || "x" }], failed: false }), mentionLead: () => ({ symbol: "plus" }), open: (id) => void opened.push(id),
  });
  field.page.start();
  field.take();
  return { store, pageID, field, opened };
}
const kinds = (store: WorkspaceStore, pageID: string) => cmd.flatPage(store, pageID).map((l) => `${"  ".repeat(l.depth)}${l.block.type}:${plainText(l.block.text)}`);
const shown = (store: WorkspaceStore, pageID: string) => cmd.flatText(cmd.flatPage(store, pageID));

describe("Seite als Text der iPhone-App", () => {
  it("schreibt, teilt und verbindet Zeilen", () => {
    const { store, pageID, field } = open(["Eins", "Zwei"]);
    field.at("Eins");
    field.type("!\nNeu");
    expect(kinds(store, pageID)).toEqual(["text:Eins!", "text:Neu", "text:Zwei"]);
    for (let i = 0; i < 4; i++) { field.back(); field.settle(); }
    expect(kinds(store, pageID)).toEqual(["text:Eins!", "text:Zwei"]);
    expect(field.text).toBe("Eins!\nZwei\n");
  });

  it("verliert nichts, wenn schneller getippt wird, als die Antwort kommt", () => {
    const { store, pageID, field } = open(["", "Danach"]);
    field.caret = 0;
    // „- “ wird hier zum Punkt, die Zeile verliert zwei Zeichen, während das Feld schon weiter ist.
    for (const c of "- Milch\nBrot\n\nEnde") field.put(c);
    field.settle();
    expect(kinds(store, pageID)).toEqual(["bulletedList:Milch", "bulletedList:Brot", "text:Ende", "text:Danach"]);
    expect(field.text).toBe("Milch\nBrot\nEnde\nDanach\n");
    expect(field.caret).toBe("Milch\nBrot\nEnde".length);
  });

  // PageScreen.swift, `catchUp`: Was iOS während des Einsetzens notiert, schickt das Feld danach nach, eine Taste nach der anderen.
  it("macht aus nachgeschickten Tasten dieselben Listen und Überschriften wie aus sofort gemeldeten", () => {
    const { store, pageID, field } = open([""]);
    field.caret = 0;
    field.type("- Ligh");
    for (const c of "t\nHeating\n\n## Costs\nRent") field.put(c);
    field.settle();
    expect(kinds(store, pageID)).toEqual(["bulletedList:Light", "bulletedList:Heating", "heading2:Costs", "text:Rent"]);
    expect(field.text).toBe("Light\nHeating\nCosts\nRent\n");
  });

  // UI-Test `testTyping`, 27.12.2026: Wartende Tasten notierte iOS hinter dem letzten Umbruch, davor stand dann eine leere Zeile zu viel.
  // Android sammelt, was während einer Antwort getippt wird, und schickt es als ein Stück.
  it.each([["## ", "heading2:"], ["- ", "bulletedList:"], ["1. ", "numberedList:"], ["[] ", "todo:"], ["> ", "toggle:"], ["**fett**", "text:fett"]])("erkennt „%s“ auch in einem Stück", (piece, made) => {
    const { store, pageID, field } = open([""]);
    field.caret = 0;
    field.put(piece);
    field.settle();
    expect(kinds(store, pageID)[0]).toBe(made);
  });

  it("meint hinter dem letzten Umbruch die leere letzte Zeile", () => {
    const { store, pageID, field } = open([""]);
    field.caret = 0;
    field.type("## Costs\n");
    field.caret = field.text.length;
    for (const c of "Rent and v") field.put(c);
    field.settle();
    for (const c of "an\n1. Keys") field.put(c);
    field.settle();
    expect(kinds(store, pageID)).toEqual(["heading2:Costs", "text:Rent and van", "numberedList:Keys"]);
    expect(field.text).toBe("Costs\nRent and van\nKeys\n");
    expect(field.caret).toBe(field.text.length - 1);
    // Steht dort schon etwas, beginnt dahinter eine neue Zeile.
    field.caret = field.text.length;
    for (const c of "Neu") field.put(c);
    field.settle();
    expect(kinds(store, pageID).at(-1)).toBe("text:Neu");
  });

  it("schreibt an der richtigen Stelle weiter, wenn ein anderes Gerät davor etwas einfügt", () => {
    const { store, pageID, field } = open(["Anfang", "Mitte"]);
    field.at("Mitte");
    field.put("!");
    const first = cmd.flatPage(store, pageID)[0]!;
    cmd.replaceText(store, { blockId: first.id, from: 0, to: 0 }, "Der ");
    field.put("?");
    field.settle();
    expect(kinds(store, pageID)).toEqual(["text:Der Anfang", "text:Mitte!?"]);
    expect(field.text).toBe(shown(store, pageID));
  });

  it("schickt beim Tippen nur die Zeile, die sich ändert", () => {
    const { field } = open(Array.from({ length: 300 }, (_, i) => "Zeile " + i));
    field.at("Zeile 150");
    field.put("x");
    field.send();
    expect(field.inbox).toHaveLength(1);
    expect(field.inbox[0]).toMatchObject({ at: 150, gone: 1, lines: [{ runs: [{ t: "Zeile 150x" }] }] });
  });

  it("nimmt „/“ und „@“ aus der Liste über der Tastatur", async () => {
    const { store, pageID, field, opened } = open(["Los "]);
    field.at("Los ");
    field.type("/head");
    expect(field.suggest[0]!.title).toBe("Heading 1");
    field.edit({ op: "pick", id: field.suggest[0]!.id });
    field.settle();
    expect(kinds(store, pageID)).toEqual(["text:Los ", "heading1:"]);
    expect(field.suggest).toEqual([]);
    expect(field.caret).toBe(5);
    field.type("Titel @Anna");
    await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
    field.take();
    expect(field.suggest.at(-1)!.title).toBe("New page “Anna”");
    field.edit({ op: "pick", id: field.suggest[0]!.id });
    field.settle();
    expect(field.lines[1]!.runs).toMatchObject([{ t: "Titel " }, { t: "Anna", atom: true }, { t: " " }]);
    field.type("\n/page");
    field.edit({ op: "pick", id: field.suggest.find((s) => s.title === "Page")!.id });
    field.settle();
    expect(opened).toHaveLength(1);
  });

  it("formatiert, wandelt um, hakt ab und rückt ein", () => {
    const { store, pageID, field } = open(["Eins zwei", "Drei"]);
    field.edit({ op: "format", from: 5, to: 9, key: "b" });
    field.settle();
    expect(field.lines[0]!.runs).toEqual([{ t: "Eins " }, { t: "zwei", m: "b" }]);
    field.edit({ op: "turn", from: 0, to: 14, type: "todo" });
    field.settle();
    expect(kinds(store, pageID)).toEqual(["todo:Eins zwei", "todo:Drei"]);
    field.edit({ op: "check", id: field.lines[1]!.id });
    field.edit({ op: "indent", from: 11, to: 11 });
    field.settle();
    expect(field.lines[1]).toMatchObject({ kind: "todo", depth: 1, on: true });
    field.edit({ op: "undo" });
    field.settle();
    expect(field.lines[1]!.depth).toBe(0);
  });

  it("kopiert die richtige Stelle, auch bevor etwas geschrieben wurde", () => {
    const { field } = open(["Eins", "Zwei", "Drei"]);
    expect(field.page.copy(5, 9)).toEqual({ text: "Zwei" });
    expect(open(["Eins", "Zwei", "Drei"]).field.page.copy(5, 9, 1)).toEqual({ text: "Zwei" });
  });

  it("fügt über eine Auswahl ein und kopiert ganze Blöcke als Blöcke", () => {
    const { store, pageID, field } = open(["Eins", "Zwei", "Drei"]);
    field.edit({ op: "turn", from: 0, to: 9, type: "bulletedList" });
    field.settle();
    const copy = field.page.copy(0, 9, field.rev);
    expect(copy.text).toContain("- Eins");
    expect(field.page.copy(1, 3, field.rev)).toEqual({ text: "in" });
    field.edit({ op: "paste", from: 10, to: 14, ...copy });
    field.settle();
    expect(kinds(store, pageID)).toEqual(["bulletedList:Eins", "bulletedList:Zwei", "bulletedList:Eins", "bulletedList:Zwei"]);
  });

  it("schneidet ein Diagramm oder einen Trenner allein aus und fügt es wieder ein", async () => {
    for (const [type, props] of [["code", { language: "mermaid" }], ["divider", {}]] as const) {
      const { store, pageID, field } = open(["Eins", "graph TD", "Drei"]);
      store.transact("Art", (tx) => tx.update("b1", (b) => { b.type = type; b.props = { ...props }; if (type === "divider") delete b.text; }));
      // Die Hülle bekommt den neuen Stand, bevor jemand darin etwas wählt.
      await Promise.resolve();
      field.settle();
      const before = kinds(store, pageID);
      const at = cmd.flatText(cmd.flatPage(store, pageID)).indexOf(cmd.FLAT_OBJECT);
      const copy = field.page.copy(at, at + 1);
      expect(copy.text).not.toContain(cmd.FLAT_OBJECT);
      expect(JSON.parse(copy.based!)).toMatchObject({ roots: ["b1"] });
      field.edit({ op: "text", from: at, to: at + 1, insert: "" });
      field.settle();
      expect(kinds(store, pageID)).toEqual(["text:Eins", "text:Drei"]);
      field.edit({ op: "paste", from: 4, to: 4, ...copy, text: "" });
      field.settle();
      expect(kinds(store, pageID)).toEqual(before);
    }
  });

  it("fügt neben einem Diagramm ein, nicht in seinen Code", () => {
    const { store, pageID, field } = open(["graph TD", "Zwei"]);
    store.transact("Art", (tx) => tx.update("b0", (b) => { b.type = "code"; b.props = { language: "mermaid" }; }));
    field.edit({ op: "paste", from: 1, to: 1, text: "Neu" });
    field.settle();
    expect(kinds(store, pageID)).toEqual(["code:graph TD", "text:Neu", "text:Zwei"]);
  });

  it("bleibt gleich, egal wie sich Tippen und Antworten verschränken", () => {
    let seed = 7;
    const roll = (n: number) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
    for (let round = 0; round < 60; round++) {
      const { store, pageID, field } = open(["Alpha", "Beta", "", "Gamma"]);
      for (let i = 0; i < 40; i++) {
        const what = roll(10);
        if (what < 4) field.put("abc -"[roll(5)]!);
        else if (what === 4) field.put("\n");
        else if (what === 5) field.back();
        else if (what === 6) field.caret = roll(field.text.length + 1);
        else if (what === 7) { const a = roll(field.text.length + 1), b = Math.min(field.text.length, a + roll(6)); if (a < b) field.put("", a, b); }
        else if (what === 8) field.send();
        else field.take();
      }
      field.settle();
      field.settle();
      expect(field.text).toBe(shown(store, pageID));
      expect(nativePageFits(store, pageID)).toBe(true);
    }
  });

  it("überlässt dem Web, was iOS nicht zeichnet, auch in einer Spalte", () => {
    const { store, pageID, field } = open(["Eins"]);
    expect(nativePageFits(store, pageID)).toBe(true);
    const first = cmd.flatPage(store, pageID)[0]!.id;
    cmd.insertTable(store, first, false);
    const column = cmd.insertColumns(store, first, 2)!;
    expect(nativePageFits(store, pageID)).toBe(true);
    field.take();
    expect(cmd.insertBlock(store, { after: column.blockId }, "transcript", {})).toBeDefined();
    expect(nativePageFits(store, pageID)).toBe(false);
  });

  it("klappt beim Lesen auf und zu, ohne die Seite zu ändern", async () => {
    const { store, pageID, field } = open(["Danach"]);
    store.transact("Seed", (tx) => { tx.put(shut("t", "a00")); tx.put(record("k", "text", "b:t", "a0", "Darin")); });
    await Promise.resolve();
    field.take();
    expect(field.text).toBe("Mehr\nDanach\n");
    const before = JSON.stringify(store.blocks.get("t"));
    field.page.peek("t");
    await Promise.resolve();
    field.take();
    expect(field.text).toBe("Mehr\nDarin\nDanach\n");
    expect(field.lines[0]).toMatchObject({ on: true });
    expect(field.page.copy(5, 10, field.rev)).toEqual({ text: "Darin" });
    expect(JSON.stringify(store.blocks.get("t"))).toBe(before);
    expect(shown(store, pageID)).toBe("Mehr\nDanach\n");
    // Darf man wieder schreiben, gilt, was in der Seite steht.
    field.page.unpeek();
    await Promise.resolve();
    field.take();
    expect(field.text).toBe("Mehr\nDanach\n");
  });

  it("gibt dem Feld die ganze Seite neu, wenn es nicht mehr schreiben darf", () => {
    const { store, field } = open(["Eins", "Zwei"]);
    field.at("Eins");
    field.edit({ op: "text", from: 4, to: 4, insert: "!" });
    field.outbox.length = 0;
    field.page.refuse("some-other-feed", 1);
    expect(field.inbox).toEqual([]);
    field.page.refuse(field["feed"], 1);
    expect(field.inbox).toHaveLength(1);
    expect(field.inbox[0]).toMatchObject({ first: true, ack: 0, at: 0, lines: [{ runs: [{ t: "Eins" }] }, { runs: [{ t: "Zwei" }] }] });
    expect(plainText(store.blocks.get("b0")!.text)).toBe("Eins");
  });

  it("sieht beim Lesen auch unter Zugeklapptes: Was nur das Web zeigt, bleibt dort", () => {
    const { store, pageID } = open(["Eins"]);
    store.transact("Seed", (tx) => { tx.put(shut("t", "a1")); tx.put(record("m", "meetingSection", "b:t", "a0", "")); });
    expect(nativePageFits(store, pageID)).toBe(true);
    expect(nativePageFits(store, pageID, true)).toBe(false);
  });

  // Astra Pro P3: Zwischen dem Stand, den das Feld zeigt, und der Seite liegen Änderungen eines anderen Geräts.
  const foreign = (store: WorkspaceStore, id: string, from: number, to: number, text: string) => cmd.replaceText(store, { blockId: id, from, to }, text);

  it("löscht den Block, auf dem die Schreibmarke steht, auch wenn sich davor und dahinter etwas geändert hat", () => {
    const { store, pageID, field } = open(["A", "B", "C"]);
    field.edit({ op: "delete", from: 2, to: 2 });
    foreign(store, "b0", 0, 0, "XX");
    foreign(store, "b2", 1, 1, "!");
    field.settle();
    expect(kinds(store, pageID)).toEqual(["text:XXA", "text:C!"]);
  });

  it("schreibt hinter dem eigenen Wort weiter, wenn ein anderes Gerät in derselben Zeile davor einfügt", async () => {
    const { store, pageID, field } = open(["A"]);
    field.caret = 1;
    field.put("!");
    field.send();
    foreign(store, "b0", 0, 0, "XX");
    await Promise.resolve();
    field.put("?");
    field.settle();
    expect(kinds(store, pageID)).toEqual(["text:XXA!?"]);
  });

  it("entfernt nichts, was im Feld nicht gewählt war", () => {
    const { store, pageID, field } = open(["Eins", "Zwei", "Drei"]);
    // Ein anderes Gerät fügt eine Zeile in die Auswahl ein, schreibt an ihre Ränder und ersetzt ein Wort.
    field.put("", 0, 10);
    cmd.insertBlock(store, { after: "b0" }, "text", { text: "Neu" });
    field.settle();
    expect(kinds(store, pageID)).toEqual(["text:Eins", "text:Neu", "text:Zwei", "text:Drei"]);
    expect(field.text).toBe(shown(store, pageID));
    field.put("", 0, 4);
    foreign(store, "b0", 0, 0, "<");
    foreign(store, "b0", 5, 5, ">");
    field.settle();
    expect(kinds(store, pageID)[0]).toBe("text:<>");
    field.put("", 3, 6);
    foreign(store, field.lines[1]!.id, 0, 3, "Rot");
    field.settle();
    expect(kinds(store, pageID)[1]).toBe("text:Rot");
  });

  it("schneidet nur aus, was in der Zwischenablage liegt", () => {
    const { store, pageID, field } = open(["Rot und Blau"]);
    foreign(store, "b0", 1, 1, "xx");
    field.edit({ op: "text", from: 0, to: 3, insert: "", only: "Rot" });
    field.settle();
    expect(kinds(store, pageID)).toEqual(["text:Rxxot und Blau"]);
    field.edit({ op: "text", from: 0, to: 5, insert: "", only: "Rxxot" });
    field.settle();
    expect(kinds(store, pageID)).toEqual(["text: und Blau"]);
  });

  it("nimmt, wer nach dem Ausschneiden gleich weiterschreibt, nichts vom Rest", () => {
    const { store, pageID, field } = open(["Rotkohl", "B"]);
    // Das Feld zeigt bis zur Antwort noch alles, die Auswahl steht noch darauf.
    field.edit({ op: "text", from: 0, to: 3, insert: "", only: "Rot" });
    field.put("X", 0, 3);
    field.settle();
    expect(kinds(store, pageID)).toEqual(["text:Xkohl", "text:B"]);
  });

  it("legt für Getipptes einen eigenen Absatz an, wenn ein anderes Gerät den Block gelöscht hat", () => {
    const { store, pageID, field } = open(["A", "B", "C"]);
    field.caret = 3;
    for (const c of "neu") field.put(c);
    cmd.deleteBlocks(store, ["b1"]);
    field.settle();
    expect(kinds(store, pageID)).toEqual(["text:A", "text:neu", "text:C"]);
    expect(field.caret).toBe("A\nneu".length);
    // Löschen und Umwandeln treffen dann niemanden.
    field.edit({ op: "delete", from: 3, to: 3 });
    cmd.deleteBlocks(store, [field.lines[1]!.id]);
    field.settle();
    expect(kinds(store, pageID)).toEqual(["text:A", "text:C"]);
  });

  it("schreibt nach Return im Titel und nach „/“ dort weiter, wohin es ging, auch vor der Antwort", () => {
    const { store, pageID, field } = open(["Alt"]);
    field.edit({ op: "start", text: "Rest" });
    field.caret = 0;
    for (const c of "Neu ") field.put(c);
    field.settle();
    expect(kinds(store, pageID)).toEqual(["text:Neu Rest", "text:Alt"]);
    field.at("Alt");
    field.type(" /head");
    field.edit({ op: "pick", id: field.suggest[0]!.id });
    for (const c of "Titel") field.put(c);
    field.settle();
    expect(kinds(store, pageID)).toEqual(["text:Neu Rest", "text:Alt ", "heading1:Titel"]);
  });

  it("löscht die erste Zeile mit ⌫ nur, solange nichts darin steht", () => {
    const { store, pageID, field } = open(["", "Danach"]);
    field.edit({ op: "delete", from: 0, to: 0, empty: true });
    foreign(store, "b0", 0, 0, "X");
    field.settle();
    expect(kinds(store, pageID)).toEqual(["text:X", "text:Danach"]);
    foreign(store, "b0", 0, 1, "");
    field.edit({ op: "delete", from: 0, to: 0, empty: true });
    field.settle();
    expect(kinds(store, pageID)).toEqual(["text:Danach"]);
  });

  it("kopiert über Absätze hinweg genau den gewählten Ausschnitt", () => {
    const { store, pageID, field } = open(["Alpha", "Mitte", "Beta"]);
    store.transact("Seed", (tx) => tx.put(record("k", "text", "b:b2", "a0", "Darunter")));
    const copy = field.page.copy(2, 14, field.rev);
    expect(copy.text).toContain("pha");
    expect(copy.text).toContain("Mitte");
    expect(copy.text).not.toMatch(/Al|ta|Darunter/);
    const { store: other, pageID: there, field: into } = open([""]);
    into.edit({ op: "paste", from: 0, to: 0, ...copy });
    into.settle();
    expect(kinds(other, there)).toEqual(["text:pha", "text:Mitte", "text:Be"]);
    // Auch im selben Workspace gilt der Ausschnitt, nicht der Block, den es dort noch ganz gibt.
    field.edit({ op: "paste", from: 5, to: 5, ...copy });
    field.settle();
    expect(shown(store, pageID)).toBe("Alpha\npha\nMitte\nBe\nMitte\nBeta\nDarunter\n");
    expect(field.page.copy(0, 9, field.rev).text).toBe("Alpha\n\npha");
    expect(field.page.copy(0, 6, field.rev)).toEqual({ text: "Alpha\n" });
    // Ganze Blöcke bleiben, was sie sind.
    expect(JSON.parse(field.page.copy(0, 9, field.rev).based!)).not.toHaveProperty("part");
  });

  it("lässt die Auswahl stehen, wenn sich nichts einfügen lässt", () => {
    const { store, pageID, field } = open(["ABC"]);
    field.edit({ op: "paste", from: 0, to: 3, text: "", based: "{}" });
    field.edit({ op: "paste", from: 0, to: 3, text: "", plain: true, based: field.page.copy(0, 3, field.rev).based ?? "" });
    field.settle();
    expect(kinds(store, pageID)).toEqual(["text:ABC"]);
  });

  it("fügt aus der Liste nur ein, was angetippt wurde, und nur an Stelle des Getippten", async () => {
    const { store, pageID, field } = open(["Los"]);
    field.at("Los");
    field.type(" /head");
    const old = field.suggest[1]!;
    expect(old.title).toBe("Heading 2");
    field.type("ing 1");
    field.edit({ op: "pick", id: old.id });
    field.settle();
    expect(kinds(store, pageID)).toEqual(["text:Los /heading 1"]);
    for (let i = 0; i < 10; i++) field.back();
    field.settle();
    field.type("/ta");
    const table = field.suggest.find((s) => s.title === "Simple table")!;
    foreign(store, "b0", 0, 0, "XYZ");
    field.edit({ op: "pick", id: table.id });
    field.settle();
    expect(kinds(store, pageID).slice(0, 2)).toEqual(["text:XYZLos ", "table:"]);
    // Ersetzt ein anderes Gerät gerade das Suchwort, bleibt alles stehen.
    field.at("XYZLos ");
    field.type("/ta");
    foreign(store, "b0", 8, 10, "to do");
    field.edit({ op: "pick", id: table.id });
    field.settle();
    expect(kinds(store, pageID)[0]).toBe("text:XYZLos /to do");
    await Promise.resolve();
  });

  // #682: „/table“ legte eine Liste an. Nur die neue Ansicht steht auf diesem Gerät als Tabelle, die gemeinsame bleibt, wie sie ist.
  it("„/table“ › Database steht auf diesem Gerät als Tabelle", () => {
    const kept = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) });
    try {
      const { store, field } = open([""]);
      field.caret = 0;
      field.type("/table");
      field.edit({ op: "pick", id: field.suggest.find((s) => s.title === "Database")!.id });
      field.settle();
      const made = [...store.blocks.values()].find((b) => b.type === "databaseInline")!;
      expect(made.props?.viewIDs).toHaveLength(1);
      expect([...kept.keys()]).toEqual(made.props!.viewIDs!.map(phoneTable.key));
      expect(phoneTable.get(made.props!.viewIDs![0]!)).toBe(true);
    } finally { vi.unstubAllGlobals(); }
  });

  it("zählt verschachtelte Listen über z und x hinaus weiter", () => {
    const store = new WorkspaceStore({ persistence: new MemoryPersistence([record("P", "page", "w", "a0", "Page"), record("o", "numberedList", "b:P", "a0", "o"),
      ...Array.from({ length: 28 }, (_, i) => record("l" + i, "numberedList", "b:o", "a" + String(i).padStart(2, "0") + "a", "")), ...Array.from({ length: 14 }, (_, i) => record("r" + i, "numberedList", "b:l0", "a" + String(i).padStart(2, "0") + "a", ""))]), node: "n", now: () => 1000 });
    const sent: PagePatch[] = [];
    new PageText({ store, pageID: "P", send: (p) => void sent.push(p), page: () => ({ title: "", lead: { symbol: "x" } }), slash: [], slashLead: () => ({ symbol: "x" }), mentions: async () => ({ items: [], failed: false }), mentionLead: () => ({ symbol: "x" }), open: () => undefined }).start();
    const mark = (id: string) => sent[0]!.lines.find((l) => l.id === id)!.mark;
    expect(["l0", "l25", "l26", "l27"].map(mark)).toEqual(["a.", "z.", "aa.", "ab."]);
    expect(["r3", "r8", "r9", "r10", "r13"].map(mark)).toEqual(["iv.", "ix.", "x.", "xi.", "xiv."]);
  });

  it("schreibt nach dem Einfügen dahinter weiter, auch vor der Antwort und über eine Auswahl", () => {
    const a = open(["Z"]);
    a.field.caret = 0;
    a.field.edit({ op: "paste", from: 0, to: 0, text: "A" });
    a.field.put("B", 0);
    a.field.settle();
    expect(kinds(a.store, a.pageID)).toEqual(["text:ABZ"]);
    const b = open(["alt Z"]);
    b.field.edit({ op: "paste", from: 0, to: 3, text: "A" });
    b.field.put("B", 0, 3);
    b.field.settle();
    expect(kinds(b.store, b.pageID)).toEqual(["text:AB Z"]);
  });

  it("fordert den Anfang ein paarmal neu an, wenn er nicht ankommt", () => {
    vi.useFakeTimers();
    try {
      const { store, pageID } = pageStore(["Eins"]);
      const sent: PagePatch[] = [];
      let takes = 2;
      const page: PageText = new PageText({ store, pageID, send: (p) => { sent.push(p); if (sent.length <= takes) page.missed(p.first === true); }, page: () => ({ title: "", lead: { symbol: "x" } }), slash: [], slashLead: () => ({ symbol: "x" }), mentions: async () => ({ items: [], failed: false }), mentionLead: () => ({ symbol: "x" }), open: () => undefined });
      page.start();
      vi.advanceTimersByTime(60_000);
      expect(sent.map((p) => p.first)).toEqual([true, true, true]);
      takes = Infinity;
      page.missed(true);
      vi.advanceTimersByTime(60_000);
      expect(sent.length).toBe(5);
    } finally { vi.useRealTimers(); }
  });

  it("hakt nichts ab und klappt nichts zu, was inzwischen auf einer anderen Seite steht", async () => {
    const { store, field } = open(["Eins", "Zwei"]);
    store.transact("Seed", (tx) => { tx.put(record("Q", "page", "w", "a1", "Other")); tx.put(record("t", "todo", "b:P", "a1", "Tun")); tx.put(shut("f", "a2")); });
    await Promise.resolve();
    field.take();
    store.transact("Move", (tx) => { for (const id of ["t", "f"]) tx.update(id, (b) => { b.parent = "b:Q"; }); });
    field.take();
    const before = JSON.stringify([store.blocks.get("t"), store.blocks.get("f")]);
    field.edit({ op: "check", id: "t" });
    field.edit({ op: "fold", id: "f" });
    field.settle();
    expect(JSON.stringify([store.blocks.get("t"), store.blocks.get("f")])).toBe(before);
  });

  const feedOf = (field: Field) => field["feed"] as string;

  it("trifft auch nach sehr vielen fremden Ständen den Absatz, der gemeint war", async () => {
    const { store, pageID, field } = open(["A"]);
    const rev = field.rev;
    store.transact("Davor", (tx) => tx.put(record("vor", "text", "b:P", "a0", "B")));
    await Promise.resolve();
    for (let i = 0; i < 300; i++) { foreign(store, "vor", 0, plainText(store.blocks.get("vor")!.text).length, "B" + i); await Promise.resolve(); }
    field.page.edit(feedOf(field), rev, 1, { op: "text", from: 0, to: 0, insert: "X" });
    expect(kinds(store, pageID)).toEqual(["text:B299", "text:XA"]);
  });

  it("lehnt eine Stelle ab, die zu keinem bekannten Stand gehört, wenn das Feld es selbst nachholt", async () => {
    const { store, pageID, field } = open(["A"]);
    field.page.edit(feedOf(field), field.rev + 7, 1, { op: "text", from: 0, to: 0, insert: "X" }, true);
    expect(field.inbox.at(-1)).toMatchObject({ first: true, refused: 1 });
    // Was dahinter noch unterwegs war, zählt auf dem Abgelehnten auf.
    field.page.edit(feedOf(field), field.rev, 2, { op: "text", from: 1, to: 1, insert: "Y" }, true);
    expect(field.inbox.at(-1)).toMatchObject({ first: true, refused: 2 });
    expect(kinds(store, pageID)).toEqual(["text:A"]);
    field.page.edit(feedOf(field), field.inbox.at(-1)!.rev, 3, { op: "text", from: 0, to: 0, insert: "XY" }, true);
    expect(field.inbox.at(-1)).toMatchObject({ ack: 3 });
    expect(kinds(store, pageID)).toEqual(["text:XYA"]);
  });

  it("schreibt nach einem Tipp unter die Seite dort weiter, auch vor der Antwort", () => {
    for (const last of ["CD", ""]) {
      const { store, pageID, field } = open(["AB", last]);
      field.caret = 1;
      field.edit({ op: "end", at: 1 });
      for (const c of "XY") field.put(c);
      field.settle();
      expect(kinds(store, pageID)).toEqual(last ? ["text:AB", "text:CD", "text:XY"] : ["text:AB", "text:XY"]);
      expect(field.text).toBe(shown(store, pageID));
    }
  });

  it("setzt Haken und Klappe so, wie sie dem Tipp nach stehen sollen", async () => {
    const { store, field } = open(["Eins"]);
    store.transact("Seed", (tx) => { tx.put(record("t", "todo", "b:P", "a1", "Tun")); tx.put(shut("f", "a2")); });
    await Promise.resolve();
    field.take();
    cmd.setChecked(store, "t", true);
    cmd.setBlockProps(store, ["f"], { isOpen: true });
    field.edit({ op: "check", id: "t", on: true });
    field.edit({ op: "fold", id: "f", on: true });
    field.settle();
    expect([store.blocks.get("t")!.props?.checked, store.blocks.get("f")!.props?.isOpen]).toEqual([true, true]);
    field.edit({ op: "check", id: "t", on: false });
    field.edit({ op: "fold", id: "f", on: false });
    field.settle();
    expect([store.blocks.get("t")!.props?.checked, store.blocks.get("f")!.props?.isOpen]).toEqual([undefined, undefined]);
  });

  it("schneidet eine Tabelle nicht aus, in der sich seit dem Kopieren etwas geändert hat", async () => {
    const { store, field } = open(["Eins"]);
    const table = cmd.insertTable(store, "b0", false)!.blockId;
    const id = cmd.flatPage(store, "P").find((l) => l.block.type === "table")!.id;
    await Promise.resolve();
    field.take();
    const at = field.text.indexOf(cmd.FLAT_OBJECT);
    const old = field.page.copy(at, at + 1, field.rev, feedOf(field))!;
    expect(old.stamp).toBeTypeOf("number");
    const cell = store.blocks.has(table) && table !== id ? table : id;
    store.transact("Zelle", (tx) => tx.update(cell, (b) => { b.props = { ...b.props, caption: "neuer" }; }));
    field.edit({ op: "text", from: at, to: at + 1, insert: "", only: cmd.FLAT_OBJECT, stamp: old.stamp! });
    field.settle();
    expect(cmd.flatPage(store, "P").some((l) => l.id === id)).toBe(true);
    const now = field.page.copy(at, at + 1, field.rev, feedOf(field))!;
    field.edit({ op: "text", from: at, to: at + 1, insert: "", only: cmd.FLAT_OBJECT, stamp: now.stamp! });
    field.settle();
    expect(cmd.flatPage(store, "P").some((l) => l.id === id)).toBe(false);
  });

  it("kopiert nichts aus einer Seite, die inzwischen von vorn begann", () => {
    const { field } = open(["Neu"]);
    expect(field.page.copy(0, 3, field.rev, "alt")).toBeUndefined();
    expect(field.page.copy(0, 3, field.rev, feedOf(field))).toEqual({ text: "Neu" });
  });

  it("findet „/he“ und „@An“ auch, wenn die Tastatur sie auf einmal liefert", async () => {
    const one = open([""]).field, all = open([""]).field;
    one.type("/head");
    all.put("/head");
    all.settle();
    expect(all.suggest.length).toBeGreaterThan(0);
    expect(all.suggest).toEqual(one.suggest);
    const at = open(["Mit "]);
    at.field.at("Mit ");
    at.field.put("@An");
    at.field.settle();
    await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
    at.field.take();
    expect(at.field.suggest.map((s) => s.title)).toEqual(["New page “An”"]);
    at.field.edit({ op: "pick", id: at.field.suggest[0]!.id });
    at.field.settle();
    expect(at.field.text).not.toContain("@An\n");
    for (const typed of ["/usr/bin", "a/b", "ann@example"]) { const { field } = open([""]); field.put(typed); field.settle(); expect(field.suggest).toEqual([]); }
  });

  it("nimmt keinen Treffer, der zu anderen Wörtern gehört", async () => {
    const { store, pageID } = pageStore([""]), field = new Field();
    const asks: ((title?: string) => void)[] = [];
    field.page = new PageText({ store, pageID, send: (p) => void field.inbox.push(structuredClone(p)), page: () => ({ title: "Other", lead: { symbol: "doc.text" } }), slash: [], slashLead: () => ({ symbol: "circle" }),
      mentions: () => new Promise((yes, no) => asks.push((title) => (title === undefined ? no(new Error("Offline")) : yes({ items: [{ kind: "new", title }], failed: false })))), mentionLead: () => ({ symbol: "plus" }), open: () => undefined });
    field.page.start(); field.take();
    const hear = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); field.take(); };
    field.type("@Ann");
    asks.at(-1)!("Ann"); await hear();
    const old = field.suggest[0]!;
    field.type("a");
    // Die alten bleiben zu sehen, bis neue da sind, gelten aber nicht mehr.
    expect(field.suggest).toEqual([old]);
    field.edit({ op: "pick", id: old.id }); field.settle();
    expect(field.text).toBe("@Anna\n");
    asks.at(-1)!("Anna"); await hear();
    expect(field.suggest.map((s) => s.title)).toEqual(["New page “Anna”"]);
    field.type("s");
    asks.at(-1)!(); await hear();
    expect(field.suggest).toEqual([]);
  });

  it("Seitensuche gescheitert: sagt es statt „New page“, und ein Tipp darauf sucht noch einmal", async () => {
    const { store, pageID } = pageStore([""]), field = new Field();
    let offline = true;
    field.page = new PageText({ store, pageID, send: (p) => void field.inbox.push(structuredClone(p)), page: () => ({ title: "Other", lead: { symbol: "doc.text" } }), slash: [], slashLead: () => ({ symbol: "circle" }),
      mentions: async (title) => (offline ? { items: [], failed: true } : { items: [{ kind: "new", title }], failed: false }), mentionLead: () => ({ symbol: "plus" }), open: () => undefined });
    field.page.start(); field.take();
    const hear = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); field.take(); };
    field.type("@Ann"); await hear();
    expect(field.suggest.map((s) => [s.title, s.detail])).toEqual([["Couldn’t search pages", "Tap to try again"]]);
    offline = false;
    field.edit({ op: "pick", id: field.suggest[0]!.id }); field.settle(); await hear();
    expect(field.text).toBe("@Ann\n");
    expect(field.suggest.map((s) => s.title)).toEqual(["New page “Ann”"]);
  });

  it("sagt, wenn der Anfang gar nicht ankommt, und beginnt auf Wunsch von vorn", () => {
    vi.useFakeTimers();
    try {
      const { store, pageID } = pageStore(["Eins"]);
      const stuck: boolean[] = [];
      let sent = 0, works = false;
      const page: PageText = new PageText({ store, pageID, send: (p) => { sent++; if (!works) page.missed(p.first === true); }, page: () => ({ title: "", lead: { symbol: "x" } }), slash: [], slashLead: () => ({ symbol: "x" }), mentions: async () => ({ items: [], failed: false }), mentionLead: () => ({ symbol: "x" }), open: () => undefined, stuck: (on) => void stuck.push(on) });
      page.start();
      vi.advanceTimersByTime(60_000);
      expect([sent, stuck]).toEqual([5, [true]]);
      works = true;
      page.retry();
      vi.advanceTimersByTime(60_000);
      expect([sent, stuck]).toEqual([6, [true, false]]);
    } finally { vi.useRealTimers(); }
  });

  it("verliert keinen Buchstaben, wenn zwei Geräte zugleich schreiben", async () => {
    let seed = 11, letter = 0x4e00;
    const roll = (n: number) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return (seed >> 8) % n; };
    for (let round = 0; round < 100; round++) {
      const { store, pageID, field } = open(["Alpha", "Beta", "", "Gamma"]);
      const made = new Set<string>(), gone = new Set<string>();
      const fresh = () => { const c = String.fromCharCode(letter++); made.add(c); return c; };
      for (let i = 0; i < 50; i++) {
        const what = roll(12), len = field.text.length;
        if (what < 4) field.put(fresh());
        else if (what === 4) field.put("\n");
        else if (what === 5) { if (field.caret) gone.add(field.text[field.caret - 1]!); field.back(); }
        else if (what === 6) field.caret = roll(len);
        else if (what === 7) { const a = roll(len + 1), b = Math.min(len, a + roll(6)); for (const c of field.text.slice(a, b)) gone.add(c); if (a < b) field.put("", a, b); }
        else if (what === 8) field.send();
        else if (what === 9) field.take();
        else {
          const lines = cmd.flatPage(store, pageID), l = lines[roll(lines.length)];
          if (l) { const at = roll(l.length + 1); foreign(store, l.id, at, at, fresh()); }
          if (roll(2)) await Promise.resolve();
        }
      }
      field.settle();
      await Promise.resolve();
      field.settle();
      const text = shown(store, pageID);
      expect(field.text).toBe(text);
      expect([...made].filter((c) => !gone.has(c) && text.split(c).length !== 2)).toEqual([]);
    }
  });
});

/** Astra N005 (28.12.2026): „Ende.⏎Neu“ ging in einem Stück hinaus, und der Umbruch am Rand davon fiel weg. */
describe("schnelle Eingabetaste", () => {
  it("behält jeden Umbruch, wie auch immer die Hülle das Getippte zusammenfasst", () => {
    const want = "AAA one.\nBBB two.\n/todo", bad: string[] = [];
    for (let run = 1; run <= 400; run++) {
      let seed = run * 7919;
      const roll = (n: number) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return (seed >> 8) % n; };
      const { store, pageID, field } = open([[], [""], ["Hello", ""]][roll(3)]!);
      field.caret = Math.max(0, field.text.length - 1);
      if (roll(2)) field.edit({ op: "end", at: field.caret });
      for (let i = 0; i < want.length;) {
        const what = roll(6), n = 1 + roll(roll(2) ? 1 : 8);
        if (what === 0) field.send(); else if (what === 1) field.take(); else { field.put(want.slice(i, i + n)); i += n; }
      }
      for (let k = 0; k < 5; k++) field.settle();
      if (!shown(store, pageID).includes(want) || !field.text.includes(want)) bad.push(`${run}: ${shown(store, pageID)}`);
    }
    expect(bad).toEqual([]);
  });
});
