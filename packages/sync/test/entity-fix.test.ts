import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createDatabase, type Block, type WireRecord } from "@based/core";
import { run } from "../entity-fix/run.js";
import { decodeRich, decodeText } from "../entity-fix/decode.js";
import { FakeServer } from "./fake-server.js";

const rec = (id: string, over: Partial<Block>): WireRecord => ({ kind: "block", data: { id, type: "paragraph", parent: "b:p1", sk: "a" + id, createdAt: 5, updatedAt: 7, updatedBy: "me", ...over } } as WireRecord);

function setup(propertyRecords = true) {
  const s = new FakeServer({ propertyRecords });
  s.store.transact("x", (tx) => {
    tx.put(rec("p1", { type: "page", parent: "w", text: "T&uuml;r &raquo; Haus" }));
    tx.put(rec("p2", { type: "page", parent: "w", text: "Plain" }));
    tx.put(rec("b1", { text: [{ t: "a &auml; " }, { t: "&auml;", m: { c: true } }, { t: "link &ouml;", m: { link: "https://x.test/?a=1&uuml;=2" } }] }));
    tx.put(rec("b2", { type: "code", text: "&uuml;" }));
    tx.put(rec("b3", { type: "tableRow", props: { cells: ["&szlig;", [{ t: "&nbsp;x", m: { b: true } }]] } }));
    tx.put(rec("b4", { text: "&#57344; &amp;uuml; &lt;b&gt;" }));
    tx.put(rec("b5", { type: "image", props: { url: "https://x.test/a", caption: "Caf&eacute;" }, extraField: 1 } as Partial<Block>));
    tx.put(rec("b6", { text: "Gr&ouml;&szlig;e", parent: "b:p2" }));
  });
  return s;
}

describe("HTML-Zeichen im Bestand", () => {
  it("lässt Code, Adressen, private Codes und &amp; stehen", () => {
    expect(decodeText("&uuml; &quot;x&quot; &#8211; &#x2013; &bogus; AT&T; &amp; &lt; &#60; &#57344; &#0; &#7;")).toBe("ü \"x\" – – &bogus; AT&T; &amp; &lt; &#60; &#57344; &#0; &#7;");
    expect(decodeText("A &#038; B &#x0026; &AMP; &uuml;")).toBe("A &#038; B &#x0026; &AMP; ü");
    expect(decodeText('<a href="x">weiter &rarr;</a>')).toBe('<a href="x">weiter &rarr;</a>');
    expect(decodeRich([{ t: "<a href=x>" }, { t: "&rarr;", m: { b: true } }])).toEqual([{ t: "<a href=x>" }, { t: "&rarr;", m: { b: true } }]);
    expect(decodeText("a < b &sup2; > c")).toBe("a < b ² > c");
    expect(decodeText("https://x.test/?a&uuml;b &uuml;")).toBe("https://x.test/?a&uuml;b ü");
  });

  it("plant, schreibt erst wenige Seiten, dann den Rest, und nimmt alles zurück", async () => {
    const s = setup(), dir = mkdtempSync(join(tmpdir(), "ef-")), log = () => {};
    const o = { dir, url: "https://b.test", token: s.token, fetch: s.fetch, log };
    const get = (id: string) => s.store.blocks.get(id)!;
    const clean = (id: string) => { const { stamp: _s, ...r } = get(id); return r; };
    const all = ["p1", "p2", "b1", "b2", "b3", "b4", "b5", "b6"], before = new Map(all.map((i) => [i, clean(i)])), seq = s.persistence.maxSeq();
    expect(await run({ ...o, mode: "plan" })).toMatchObject({ planned: 5, pages: 2 });
    expect(s.persistence.maxSeq()).toBe(seq);
    expect(JSON.parse(readFileSync(join(dir, "plan.json"), "utf8"))).toHaveLength(5);
    expect(await run({ ...o, mode: "apply", pages: 1 })).toMatchObject({ changed: 4, skipped: 0 });
    expect(get("b6").text).toBe("Gr&ouml;&szlig;e");
    // Jemand schreibt inzwischen: gewinnt.
    s.store.transact("y", (tx) => tx.update("b6", (b) => { b.text = "Neu &ouml;"; }));
    expect(await run({ ...o, mode: "apply" })).toMatchObject({ changed: 0, already: 4, skipped: 1 });
    expect(get("p1")).toMatchObject({ text: "Tür » Haus", updatedAt: before.get("p1")!.updatedAt });
    expect(get("b1").text).toEqual([{ t: "a ä " }, { t: "&auml;", m: { c: true } }, { t: "link ö", m: { link: "https://x.test/?a=1&uuml;=2" } }]);
    expect(get("b3").props!.cells).toEqual(["ß", [{ t: "\u00a0x", m: { b: true } }]]);
    expect(get("b5")).toMatchObject({ extraField: 1, props: { url: "https://x.test/a", caption: "Café" } });
    for (const i of ["b2", "b4", "p2"]) expect(clean(i)).toEqual(before.get(i));
    expect(await run({ ...o, mode: "undo" })).toMatchObject({ changed: 4, skipped: 1 });
    for (const i of all.filter((x) => x !== "b6")) expect(clean(i)).toEqual(before.get(i));
  });

  it("löst den Titel einer Datenbank auf und sendet nie etwas außerhalb des Plans", async () => {
    const s = setup(), dir = mkdtempSync(join(tmpdir(), "ef-"));
    const { databaseID: id } = createDatabase(s.store, { parent: "w", title: "B&uuml;cher" });
    // Ein verwaister Block: ein frisches Gerät würde ihn in den Papierkorb räumen und das senden.
    s.store.transact("z", (tx) => tx.put(rec("lost", { parent: "b:gone", text: "x" })));
    // Im neuen Format sind Spalten eigene Records, die der Titel nicht berühren darf.
    const columns = () => JSON.stringify([s.store.databases.get(id)!.properties, s.store.propertyRecordsOf(id)]), had = columns();
    expect(had).toContain("Name");
    const lost = JSON.stringify(s.store.blocks.get("lost"));
    const o = { dir, url: "https://b.test", token: s.token, fetch: s.fetch, log: () => {} };
    await run({ ...o, mode: "plan" });
    await run({ ...o, mode: "apply" });
    expect(JSON.stringify(s.store.blocks.get("lost"))).toBe(lost);
    expect(s.store.blocks.get("p1")!.text).toBe("Tür » Haus");
    expect(s.store.databases.get(id)).toMatchObject({ title: "Bücher" });
    expect(columns()).toBe(had);
  });

  it("bricht am alten Format ab, bevor es etwas schreibt", async () => {
    const s = setup(false), dir = mkdtempSync(join(tmpdir(), "ef-"));
    createDatabase(s.store, { parent: "w", title: "B&uuml;cher" });
    await expect(run({ dir, url: "https://b.test", token: s.token, fetch: s.fetch, log: () => {}, mode: "plan" })).rejects.toThrow("protocol 2");
  });
});
