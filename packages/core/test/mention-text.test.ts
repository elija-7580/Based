// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Abnahme G-3: Erwähnungen in Textfeldern (Kommentar, Textzelle) – eine Form, ein Leser, Rückverweis am Ziel.
import { describe, expect, it } from "vitest";
import {
  addProperty, addRow, backlinksTo, createDatabase, createPage, insertMention, linkedPages, LinkIndex, MemoryPersistence, mentionParts, mentionPlain,
  mentionRefs, mentionSource, mentionValue, plainText, pv, setValue, WorkspaceStore,
} from "../src/index.js";

const page = "based://page/P1", task = "based://task/T%2F1";

describe("Klartextform ↔ Textwert", () => {
  it("keeps live Notion mentions out of the imported copy's backlinks", () => {
    const id = "11111111-2222-4333-8444-555555555555";
    const text = mentionValue("[Diary](based://notion/" + id + ")");
    expect([...linkedPages({ id: "sample", type:"text", parent:"w", sk:"0", createdAt:0, updatedAt:0, text })]).toEqual(["notion:" + id]);
  });
  it("ohne Erwähnung bleibt der Wert der String", () => {
    expect(mentionValue("just text [x](https://example.com)")).toBe("just text [x](https://example.com)");
    expect(mentionSource("plain")).toBe("plain");
    expect(mentionSource(undefined)).toBe("");
  });
  it("mit Erwähnung: Läufe mit Link, für ältere Leser nur der Titel", () => {
    const { text } = insertMention("see @ and", [4, 5], { type: "page", id: "P1", title: "Trip [Plan]" });
    const v = mentionValue(text + ` [Fix](${task})`);
    expect(v).toEqual([{ t: "see " }, { t: "Trip [Plan]", m: { link: page } }, { t: " and " }, { t: "Fix", m: { link: task } }]);
    expect(plainText(v)).toBe("see Trip [Plan] and Fix");
    // zurück ins Textfeld und wieder gespeichert: derselbe Wert
    expect(mentionSource(v)).toBe(`see [Trip \\[Plan\\]](${page}) and [Fix](${task})`);
    expect(mentionValue(mentionSource(v))).toEqual(v);
  });
  it("liest beide gespeicherten Formen, andere Links bleiben Text", () => {
    const runs = [{ t: "a " }, { t: "Lena", mention: { link: { _0: "based://person/c1" } } }, { t: " b ", m: { b: true } }, { t: "web", m: { link: "https://x.y" } }];
    expect(mentionParts(runs)).toEqual([{ text: "a " }, { text: "Lena", link: "based://person/c1", ref: { type: "person", id: "c1" } }, { text: " b web" }]);
    expect(mentionRefs(`x [A](${page}) [B](based://pair/tok) [C](${task})`)).toEqual([{ type: "page", id: "P1" }, { type: "task", id: "T/1" }]);
    expect(mentionPlain(`x [A](${page}) y`)).toBe("x A y");
    expect(mentionParts(undefined)).toEqual([]);
  });
});

describe("Rückverweis aus einer Textzelle", () => {
  it("die Zeile steht bei allem, was ihre Textzelle nennt – als Läufe und als Klartext; nach dem Leeren nicht mehr", () => {
    const s = new WorkspaceStore({ node: "t", persistence: new MemoryPersistence() });
    const target = createPage(s, { title: "Target" });
    const other = createPage(s, { title: "Other" });
    const db = createDatabase(s, { parent: "w", title: "Notes" });
    const prop = addProperty(s, db.databaseID, "Text", "text")!;
    const a = addRow(s, db.databaseID)!, b = addRow(s, db.databaseID)!;
    s.setText(a, "Row A"); s.setText(b, "Row B");
    setValue(s, a, prop, pv("text", mentionValue(`see [Target](based://page/${target})`)));
    setValue(s, b, prop, pv("text", `raw [Other](based://page/${other}) and [Call](based://call/k1)`));
    // Eigene Seiten tragen die UUID groß, Notion-Seiten klein: beide Schreibweisen zählen.
    expect(target).toBe(target.toUpperCase());
    expect([...linkedPages(s.blocks.get(a)!)]).toEqual([target.toLowerCase(), target]);
    expect([...linkedPages(s.blocks.get(b)!)]).toEqual([other.toLowerCase(), other, "k1"]);
    expect(backlinksTo(s, target)).toEqual([a]);
    expect(backlinksTo(s, other)).toEqual([b]);
    const ix = LinkIndex.fromStore(s);
    setValue(s, a, prop, null);
    ix.reindex(a, s.blocks.get(a));
    expect(ix.backlinks(s, target)).toEqual([]);
  });
});
