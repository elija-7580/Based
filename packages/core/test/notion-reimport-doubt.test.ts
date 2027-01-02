// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// GitHub #622, Nachprüfung: im Zweifel nie zusammenführen. Ähnliche Titel sind verschiedene Zeilen, gleichnamige
// Datenbanken unterscheidet ihr Inhalt, und der Bericht zählt, was zugeordnet oder neu angelegt wurde. Alles erfunden.
import { describe, expect, it } from "vitest";
import { commitImport, derivedID, ImportBuilder, makeBlock, MemoryPersistence, plainText, WorkspaceStore, type Database, type DatabaseView, type PropertyValue } from "../src/index.js";
import { importedBlockFingerprint } from "../src/interop/reimport-merge.js";
import { hex, kids, reachable, row, titles, uuid } from "./fixtures/earlier-import.js";
import { loadMarkdown as load } from "./fixtures/notion-zip.js";
import { cpuTime, expectWithinBudget } from "./perf-budget.js";

const text = (t: string) => ({ text: { _0: t } }) as unknown as PropertyValue;
const edit = (s: WorkspaceStore, id: string, f: Partial<{ text: string; values: Record<string, PropertyValue> }>) => s.transact("t", (tx) => tx.update(id, (b) => { if (f.text !== undefined) b.text = f.text; if (f.values) b.values = { ...b.values, ...f.values }; }));
const csv = (rows: string) => ({ [`Plants ${hex(2)}_all.csv`]: `Name,Bed\n${rows}` });
const first = (s: WorkspaceStore) => { const d = [...s.databases.values()][0]!; return { db: d.id, bed: d.properties[1]!.id }; };
const beds = (s: WorkspaceStore, db: string, bed: string) => kids(s, "d:" + db).map((b) => `${plainText(b.text)}=${(b.values?.[bed] as unknown as { text?: { _0: string } } | undefined)?.text?._0 ?? ""}`).sort();
const PAIRS: [string, string][] = [["C", "C++"], ["1.1", "11"], ["schon", "schön"], ["🔥 Idee", "💡 Idee"], ["C", "c"], ["a-b", "ab"]];

describe("Ähnliche Titel sind verschiedene Zeilen", () => {
  it.each(PAIRS)("„%s“ geändert, „%s“ kommt dazu: beide stehen da, auch nach einem weiteren Import", (a, b) => {
    const { s } = load(csv(`${a},Open\n`)), { db, bed } = first(s);
    edit(s, row(s, db, a).id, { values: { [bed]: text("Done") } });
    for (let n = 0; n < 2; n++) {
      load(csv(`${b},Done\n${a},Open\n`), s);
      expect(beds(s, db, bed)).toEqual([`${a}=Done`, `${b}=Done`].sort());
    }
  });

  it.each(PAIRS)("„%s“ geändert und in Notion gelöscht, „%s“ neu mit Seite: der Text steht nur bei ihr", (a, b) => {
    const { s } = load(csv(`${a},Open\n`)), { db, bed } = first(s), old = row(s, db, a).id;
    edit(s, old, { values: { [bed]: text("Done") } });
    for (let n = 0; n < 2; n++) {
      load({ ...csv(`${b},Done\n`), [`Plants/Row ${hex(6)}.md`]: `# ${b}\n\nBed: Done\n\nNew text\n` }, s);
      expect(titles(s, "d:" + db).sort()).toEqual([a, b].sort());
      expect(titles(s, "b:" + old)).toEqual([]);
      expect(titles(s, "b:" + row(s, db, b).id)).toEqual(["New text"]);
    }
  });

  it.each(PAIRS)("Erstimport: „%s“ hat eine Seite, „%s“ steht davor in der CSV", (a, b) => {
    const { s } = load({ ...csv(`${b},Open\n${a},Open\n`), [`Plants/${a === "1.1" ? "1 1" : a} ${hex(6)}.md`]: `# ${a}\n\nBed: Open\n\nText of a\n` }), { db } = first(s);
    expect(titles(s, "d:" + db).sort()).toEqual([a, b].sort());
    expect(row(s, db, a).id).toBe(uuid(6));
    expect(titles(s, "b:" + uuid(6))).toEqual(["Text of a"]);
  });

  it("an demselben Platz steht jetzt eine andere Zeile: sie schreibt nicht über die frühere, auch nicht über eine im Papierkorb", () => {
    const { s } = load(csv("Ivy,South\nReed,West\n")), { db, bed } = first(s), ivy = row(s, db, "Ivy").id;
    s.transact("t", (tx) => tx.update(ivy, (b) => { b.trashedAt = 9000; }));
    load(csv("Moss,North\nReed,West\n"), s);
    expect(beds(s, db, bed)).toEqual(["Moss=North", "Reed=West"]);
    expect([plainText(s.blocks.get(ivy)!.text), s.blocks.get(ivy)!.trashedAt]).toEqual(["Ivy", 9000]);
  });

  it("in Based in den Titel einer neuen Zeile umbenannt: beide bleiben eigene Zeilen", () => {
    const { s } = load(csv("Ivy,South\nReed,West\n")), { db, bed } = first(s), ivy = row(s, db, "Ivy").id;
    edit(s, ivy, { text: "Moss" });
    for (let n = 0; n < 2; n++) {
      load(csv("Moss,North\nIvy,South\nReed,West\n"), s);
      expect(beds(s, db, bed)).toEqual(["Moss=North", "Moss=South", "Reed=West"]);
      expect(s.blocks.get(ivy)!.values![bed]).toEqual(text("South"));
    }
  });
});

describe("Gleiche Titel", () => {
  it("geändert, und in der Quelle sind beide Zeilen anders: nichts wird geraten, der Bericht zählt es", () => {
    const { s } = load(csv("Ivy,South\nIvy,North\n")), { db, bed } = first(s), mine = kids(s, "d:" + db)[0]!.id;
    edit(s, mine, { values: { [bed]: text("Mine") } });
    const { r } = load(csv("Ivy,East\nIvy,West\n"), s);
    expect(beds(s, db, bed)).toEqual(["Ivy=East", "Ivy=Mine", "Ivy=West"]);
    expect(s.blocks.get(mine)!.trashedAt).toBeUndefined();
    expect(r.warnings.filter((w) => w.includes("nothing proves it is the same one: nothing was merged"))).toEqual([expect.stringMatching(/^1 row in Based/)]);
  });

  it("3000 gleiche Titel: der zweite Import rechnet nicht jede Zeile gegen jede", () => {
    const many = csv(Array.from({ length: 3000 }, (_, i) => `Ivy,${i}\n`).join("")), { s } = load(many), { db, bed } = first(s);
    edit(s, kids(s, "d:" + db)[7]!.id, { values: { [bed]: text("Mine") } });
    expectWithinBudget("zweiter Import mit 3000 gleichen Titeln", { import: 1000 }, () => ({ import: cpuTime(() => load(many, s)) }));
    expect(kids(s, "d:" + db)).toHaveLength(3000);
  });

  it("geändert, und die einzige gleichnamige Zeile der Quelle hat andere Werte: beide bleiben, keine fehlt", () => {
    const { s } = load(csv("Ivy,South\nReed,West\n")), { db, bed } = first(s);
    edit(s, row(s, db, "Ivy").id, { values: { [bed]: text("Mine") } });
    for (let n = 0; n < 2; n++) {
      const { r } = load({ ...csv("Reed,West\nIvy,North\n"), [`Plants/Ivy ${hex(6)}.md`]: "# Ivy\n\nBed: North\n\nNew text\n" }, s);
      expect(beds(s, db, bed)).toEqual(["Ivy=Mine", "Ivy=North", "Reed=West"]);
      expect(titles(s, "b:" + uuid(6))).toEqual(["New text"]);
      expect(r.warnings.filter((w) => w.startsWith("1 row in Based has the same title"))).toHaveLength(1);
    }
  });

  it("die Zeile mit Seite ist weg, eine gleichnamige ohne Seite neu: sie bekommt deren Text nicht, auch nicht aus dem Papierkorb", () => {
    for (const trash of [false, true]) {
      const page = { [`Plants/Ivy ${hex(6)}.md`]: "# Ivy\n\nBed: South\n\nOld text\n" }, { s } = load(csv("Ivy,South\n")), { db, bed } = first(s);
      load({ ...csv("Ivy,South\n"), ...page }, s);
      const old = row(s, db, "Ivy").id;
      expect(titles(s, "b:" + old)).toEqual(["Old text"]);
      if (trash) s.transact("t", (tx) => tx.update(old, (b) => { b.trashedAt = 9000; }));
      for (let n = 0; n < 2; n++) {
        load(csv("Ivy,North\nIvy,West\n"), s);
        expect(beds(s, db, bed)).toEqual(["Ivy=North", ...(trash ? [] : ["Ivy=South"]), "Ivy=West"]);
        expect(kids(s, "d:" + db).flatMap((b) => titles(s, "b:" + b.id))).toEqual(trash ? [] : ["Old text"]);
      }
    }
  });
});

describe("Mehrere Tabellen teilen sich einen Ordner", () => {
  const table = (page: number, rows: string) => ({ [`Aufgaben ${hex(page)}.md`]: `# Aufgaben\n\n[Aufgaben](Aufgaben%20${hex(page)}_all.csv)\n`, [`Aufgaben ${hex(page)}_all.csv`]: `Name,Bed\n${rows}` });
  const pageOf = (n: number, bed: string) => ({ [`Aufgaben/Ivy ${hex(n)}.md`]: `# Ivy\n\nBed: ${bed}\n\nText ${bed}\n` });

  it("gleicher Titel, gleiche Spalten: die Werte sagen, welcher Tabelle die Seite gehört", () => {
    const { s } = load({ ...table(2, "Ivy,South\n"), ...table(3, "Ivy,North\n"), ...pageOf(6, "North"), ...pageOf(7, "South") });
    const shown = [...s.databases.values()].map((d) => kids(s, "d:" + d.id).map((b) => [b.id, titles(s, "b:" + b.id)]));
    expect(shown).toHaveLength(2);
    expect(shown).toEqual(expect.arrayContaining([[[uuid(7), ["Text South"]]], [[uuid(6), ["Text North"]]]]));
  });

  it("auch die Werte sind gleich: der Bericht nennt die Seite", () => {
    const { r } = load({ ...table(2, "Ivy,South\n"), ...table(3, "Ivy,South\n"), ...pageOf(7, "South") });
    expect(r.warnings).toEqual(expect.arrayContaining([expect.stringMatching(/1 row page could belong to more than one of the tables that share its folder; it was kept as a page of its own/)]));
  });
});

describe("Notion schreibt den Titel in Seite und CSV verschieden", () => {
  const page = { [`Plants/Ivy ${hex(6)}.md`]: "# Ivypot\n\nBed: South\n\nText\n" };

  it("nur eine Zeile kommt in Frage: Seite und Zeile sind dieselbe, und der Bericht zählt es beim zweiten Import", () => {
    expect(titles(load({ ...csv('"Ivy\npot",South\nReed,West\n'), ...page }).s, "b:" + uuid(6))).toEqual(["Text"]);
    const { s } = load(csv('"Ivy\npot",South\nReed,West\n')), { db } = first(s), old = kids(s, "d:" + db)[0]!.id;
    const { r } = load({ ...csv("Ivypot,South\nReed,West\n"), ...page }, s);
    expect(kids(s, "d:" + db).map((b) => b.id)).toContain(old);
    expect(kids(s, "d:" + db)).toHaveLength(2);
    expect(r.warnings).toEqual(expect.arrayContaining([expect.stringMatching(/1 by a title that the page and the CSV file write differently/)]));
  });

  it("zwei kommen in Frage: keine bekommt die Seite, alle stehen da", () => {
    const { s } = load({ ...csv('"Ivy\npot",South\n"Ivyp\not",South\n'), ...page }), { db } = first(s);
    expect(kids(s, "d:" + db)).toHaveLength(3);
    expect(titles(s, "b:" + uuid(6))).toEqual(["Text"]);
  });

  it("eine heißt genau so: sie bekommt die Seite, die ähnliche nicht", () => {
    const { s } = load({ ...csv('"Ivy\npot",South\nIvypot,South\n'), ...page }), { db } = first(s);
    expect(kids(s, "d:" + db)).toHaveLength(2);
    expect(plainText(s.blocks.get(uuid(6))!.text)).toBe("Ivypot");
  });
});

const ZERO = { counter: 0, millis: 0, node: "" };
interface Spec { page: number; title?: string; rows: string[] }
/** Datenbanken, wie `main` sie aus „Markdown & CSV“ las: zufällige Kennungen neben der Seite gleichen Namens. */
function earlier(list: Spec[]) {
  const s = new WorkspaceStore({ persistence: new MemoryPersistence(), node: "t" }), b = new ImportBuilder({ now: () => 1000 });
  const id = (n: number, k: number) => `0f3c6b1e-5d2a-4c77-${(0x9000 + n).toString(16)}-${k.toString(16).padStart(12, "0")}`;
  for (const { page, title = "Aufgaben", rows } of list) {
    b.add(makeBlock({ id: uuid(page), type: "page", parent: "w", text: title }, 1000), true);
    b.add(makeBlock({ id: id(page, 1), type: "databasePage", parent: "w", props: { databaseID: id(page, 2), viewIDs: [id(page, 4)] } }, 1000), true);
    b.addDatabase({ id: id(page, 2), blockID: id(page, 1), title, createdAt: 1000, updatedAt: 1000, stamp: ZERO, properties: [{ id: "title", name: "Name", type: "title" }, { id: id(page, 3), name: "Bed", type: "text" }] } as unknown as Database);
    b.addView({ id: id(page, 4), databaseID: id(page, 2), blockID: id(page, 1), name: "Table", type: "table", sortKey: "a0", createdAt: 1000, updatedAt: 1000, stamp: ZERO } as unknown as DatabaseView);
    rows.forEach((t, i) => b.append("page", "d:" + id(page, 2), { id: id(page, 10 + i), text: t, values: { [id(page, 3)]: text("x") } }));
    b.markComplete("d:" + id(page, 2));
  }
  commitImport(s, b);
  return { s, db: (page: number) => id(page, 2), block: (page: number) => id(page, 1) };
}
const exported = (list: Spec[]) => Object.fromEntries(list.flatMap(({ page, title = "Aufgaben", rows }) => [
  [`${title} ${hex(page)}.md`, `# ${title}\n\n[${title}](${title}%20${hex(page)}_all.csv)\n`], [`${title} ${hex(page)}_all.csv`, `Name,Bed\n${rows.map((r) => `${r},x\n`).join("")}`]]));
const A: Spec = { page: 2, rows: ["Milch", "Brot"] }, B: Spec = { page: 3, rows: ["Steuer", "Miete"] };
/** Jede Datenbank als Liste ihrer sichtbaren Zeilen. */
const contents = (s: WorkspaceStore) => [...s.databases.values()].map((d) => titles(s, "d:" + d.id).sort().join("+")).sort();
const trashed = (s: WorkspaceStore) => [...s.blocks.values()].filter((b) => b.trashedAt !== undefined).length;

describe("Gleichnamige Datenbanken ohne bekannte Notion-ID", () => {
  const both = (s: WorkspaceStore) => { expect(contents(s)).toEqual(["Brot+Milch", "Miete+Steuer"]); expect(trashed(s)).toBe(0); };
  const C: Spec = { ...B, title: "Ideen" };

  it("jeder Name einmal: jede behält ihre Kennung, ihre Zeilen und ihren Platz", () => {
    const { s, db, block } = earlier([A, C]);
    s.transact("t", (tx) => { tx.put({ kind: "block", data: makeBlock({ id: "own-page", type: "page", parent: "w", sk: "zz", text: "Own" }, 5000) }); tx.update(block(2), (b) => { b.parent = "b:own-page"; }); tx.update(block(3), (b) => { b.sk = "Zz"; }); });
    for (let n = 0; n < 2; n++) {
      load(exported([A, C]), s);
      both(s);
      expect([...s.databases.keys()].sort()).toEqual([db(2), db(3)].sort());
      expect(titles(s, "d:" + db(3)).sort()).toEqual(["Miete", "Steuer"]);
      expect(s.blocks.get(block(2))!.parent).toBe("b:own-page");
    }
  });

  it("zwei gleichen Namens: nichts wird geraten, die bisherigen bleiben, die der Quelle kommen dazu, und der Bericht sagt es", () => {
    const { s, db } = earlier([A, B]);
    for (let n = 0; n < 2; n++) {
      const { r } = load(exported([A, B]), s);
      expect(contents(s)).toEqual(["Brot+Milch", "Brot+Milch", "Miete+Steuer", "Miete+Steuer"]);
      expect([titles(s, "d:" + db(2)).sort(), titles(s, "d:" + db(3)).sort(), trashed(s)]).toEqual([["Brot", "Milch"], ["Miete", "Steuer"], 0]);
      expect(r.warnings.filter((w) => w.startsWith("2 databases were added as new"))).toHaveLength(n === 0 ? 1 : 0);
    }
  });

  it("kein gemeinsamer Inhalt oder Gleichstand: neu anlegen und nennen, nichts kommt in den Papierkorb", () => {
    for (const rows of [["Auto", "Haus"], ["Milch", "Steuer"]]) {
      const { s } = earlier([A, B]), { r } = load(exported([{ page: 4, rows }]), s);
      expect(contents(s)).toEqual(["Brot+Milch", "Miete+Steuer", rows.join("+")].sort());
      expect(trashed(s)).toBe(0);
      expect(r.warnings.some((w) => w.startsWith("1 database was added as new"))).toBe(true);
    }
  });

  describe("als Tabelle in einer Seite", () => {
    const HOME = uuid(9);
    /** Seite „Werk“ mit der Tabelle darin, wie `main` sie las. */
    const inPage = (rows: string[]) => {
      const e = earlier([{ page: 2, rows }]), s = e.s;
      const b = new ImportBuilder({ now: () => 1000 });
      b.add(makeBlock({ id: HOME, type: "page", parent: "w", text: "Werk" }, 1000), true);
      b.markComplete("b:" + HOME);
      commitImport(s, b);
      s.transact("t", (tx) => { tx.remove(`block:${uuid(2)}` as never); tx.update(e.block(2), (x) => { x.type = "databaseInline"; x.parent = "b:" + HOME; (x as unknown as Record<string, unknown>).importFingerprint = importedBlockFingerprint(x); }); });
      return e;
    };
    const page = (body: string, files: Record<string, string> = {}) => ({ [`Werk ${hex(9)}.md`]: `# Werk\n\n${body}\n`, ...files });
    const table = (rows: string[]) => page(`[Aufgaben](Werk/Aufgaben%20${hex(2)}_all.csv)`, { [`Werk/Aufgaben ${hex(2)}_all.csv`]: `Name,Bed\n${rows.map((r) => `${r},x\n`).join("")}` });
    const orphans = (s: WorkspaceStore) => [...s.blocks.values()].filter((b) => b.parent !== "w" && !(b.parent.startsWith("d:") ? s.databases.has(b.parent.slice(2)) : s.blocks.has(b.parent.slice(2)))).length;

    it("nicht erkannt: die bisherige bleibt mit ihren Zeilen in der Seite stehen", () => {
      const { s, db } = inPage(["Milch", "Brot"]);
      for (let n = 0; n < 2; n++) {
        const { r } = load(table(["Auto", "Haus"]), s);
        expect(r.warnings.some((w) => w.startsWith("1 database was added as new"))).toBe(n === 0);
        expect(r.warnings).toContain("Not in this export, kept: 1 page, row or database: “Aufgaben”.");
        expect([contents(s), trashed(s), orphans(s)]).toEqual([["Auto+Haus", "Brot+Milch"], 0, 0]);
        expect(reachable(s).databases).toContain(db(2));
      }
    });

    it("nicht erkannt, und ihre Seite fehlt in der Quelle: auch die Seite bleibt", () => {
      const { s, db } = inPage(["Milch", "Brot"]);
      const body = { [`Haus ${hex(8)}.md`]: `# Haus\n\n[Aufgaben](Haus/Aufgaben%20${hex(5)}_all.csv)\n`, [`Haus/Aufgaben ${hex(5)}_all.csv`]: "Name,Bed\nAuto,x\n" };
      // Die Seite liegt in „Haus“, dessen Inhalt der Import vollständig kennt.
      s.transact("t", (tx) => { tx.put({ kind: "block", data: makeBlock({ id: uuid(8), type: "page", parent: "w", sk: "zz", text: "Haus" }, 1000) }); tx.update(HOME, (b) => { b.parent = "b:" + uuid(8); (b as unknown as Record<string, unknown>).importFingerprint = importedBlockFingerprint(b); }); });
      for (let n = 0; n < 2; n++) {
        load(body, s);
        expect([trashed(s), orphans(s)]).toEqual([0, 0]);
        expect(reachable(s).databases).toContain(db(2));
      }
      // Steht die Seite wieder in der Quelle, folgt sie ihr wie jede unveränderte.
      load({ ...body, [`Haus/Werk ${hex(9)}.md`]: "# Werk neu\n" }, s);
      expect(plainText(s.blocks.get(HOME)!.text)).toBe("Werk neu");
    });

    it("dieselben Zeilen stehen unter anderem Namen auf einer anderen Seite: die bisherige bleibt, der Bericht nennt es", () => {
      const { s, db } = inPage(["Milch", "Brot", "Eier"]);
      const moved = { ...page("Nur Text"), [`Haus ${hex(8)}.md`]: `# Haus\n\n[Einkauf](Haus/Einkauf%20${hex(5)}_all.csv)\n`, [`Haus/Einkauf ${hex(5)}_all.csv`]: "Name,Bed\nMilch,x\nBrot,x\nKäse,x\n" };
      for (let n = 0; n < 2; n++) {
        const { r } = load(moved, s);
        expect([contents(s), trashed(s), orphans(s)]).toEqual([["Brot+Eier+Milch", "Brot+Käse+Milch"], 0, 0]);
        expect(reachable(s).databases).toContain(db(2));
        expect(r.warnings).toContain("Not in this export, kept: 1 page, row or database: “Aufgaben”.");
      }
    });

    it("fehlt im Export: sie bleibt mit ihren Zeilen, und der Bericht nennt sie", () => {
      const { s, db, block } = inPage(["Milch", "Brot"]);
      const { r } = load(page("Nur Text"), s);
      expect([trashed(s), orphans(s)]).toEqual([0, 0]);
      expect(s.blocks.get(block(2))?.trashedAt).toBeUndefined();
      expect(r.warnings).toContain("Not in this export, kept: 1 page, row or database: “Aufgaben”.");
      expect(titles(s, "d:" + db(2)).sort()).toEqual(["Brot", "Milch"]);
      expect(reachable(s).databases).toEqual([db(2)]);
    });
  });

  it("einmal erkannt, bleibt es dieselbe Datenbank, auch wenn sich danach alle Zeilen ändern; geräumt wird dort nichts", () => {
    const { s, db } = earlier([A, C]);
    load(exported([A, C]), s);
    load(exported([{ ...A, rows: ["Käse"] }, { ...C, rows: ["Strom"] }]), s);
    expect([titles(s, "d:" + db(2)), titles(s, "d:" + db(3))]).toEqual([["Milch", "Käse", "Brot"], expect.arrayContaining(["Strom"])]);
    expect([...s.blocks.values()].filter((b) => b.trashedAt !== undefined)).toEqual([]);
  });

  it("der Bericht zählt erkannte Datenbanken und Zeilen", () => {
    const { s } = earlier([A, C]), { r } = load(exported([A, C]), s);
    expect(r.warnings).toEqual(expect.arrayContaining([expect.stringMatching(/^Recognized 2 databases without a Notion ID by their columns and rows/), expect.stringMatching(/^Recognized 4 rows without a Notion ID: 4 by title and values/)]));
  });
});

it("die Kennung einer Zeile bleibt, wie `main` sie vergibt", () => {
  const { s } = load(csv("Ivy,South\n")), { db } = first(s);
  expect(row(s, db, "Ivy").id).toBe(derivedID(derivedID(uuid(2), "database"), "row", "0"));
});
