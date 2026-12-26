// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { blockCommands as cmd, MemoryPersistence, plainText, WorkspaceStore, type Block, type WireRecord } from "@based/core";
import { slashItemsFor } from "@based/editor";
import { describe, expect, it } from "vitest";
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
  private ack = 0;
  private feed = "";
  inbox: PagePatch[] = [];
  outbox: (() => void)[] = [];
  page!: PageText;

  take() {
    for (const p of this.inbox.splice(0)) {
      if (p.first) { this.lines = []; this.feed = p.feed; }
      this.lines.splice(p.at, p.gone, ...p.lines);
      if (p.suggest) this.suggest = p.suggest;
      this.ack = p.ack;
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
    mentions: async (q) => [{ kind: "new", title: q || "x" }], mentionLead: () => ({ symbol: "plus" }), open: (id) => void opened.push(id),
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
    field.edit({ op: "pick", id: "0" });
    field.settle();
    expect(kinds(store, pageID)).toEqual(["text:Los ", "heading1:"]);
    expect(field.suggest).toEqual([]);
    expect(field.caret).toBe(5);
    field.type("Titel @Anna");
    await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
    field.take();
    expect(field.suggest.at(-1)!.title).toBe("New page “Anna”");
    field.edit({ op: "pick", id: "0" });
    field.settle();
    expect(field.lines[1]!.runs).toMatchObject([{ t: "Titel " }, { t: "Anna", atom: true }, { t: " " }]);
    field.type("\n/page");
    field.edit({ op: "pick", id: String(field.suggest.findIndex((s) => s.title === "Page")) });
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
    const copy = field.page.copy(0, 9);
    expect(copy.text).toContain("- Eins");
    expect(field.page.copy(1, 3)).toEqual({ text: "in" });
    field.edit({ op: "paste", from: 10, to: 14, ...copy });
    field.settle();
    expect(kinds(store, pageID)).toEqual(["bulletedList:Eins", "bulletedList:Zwei", "bulletedList:Eins", "bulletedList:Zwei"]);
  });

  it("schneidet ein Diagramm oder einen Trenner allein aus und fügt es wieder ein", () => {
    for (const [type, props] of [["code", { language: "mermaid" }], ["divider", {}]] as const) {
      const { store, pageID, field } = open(["Eins", "graph TD", "Drei"]);
      store.transact("Art", (tx) => tx.update("b1", (b) => { b.type = type; b.props = { ...props }; if (type === "divider") delete b.text; }));
      field.page.later();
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
});
