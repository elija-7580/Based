// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { describe, expect, it } from "vitest";
import { mergeBlockEdit, mergeText, type WireRecord } from "../src/index.js";

describe("Zwei Änderungen am selben Text", () => {
  it("an verschiedenen Stellen bleiben beide", () => {
    expect(mergeText("mitte", "vorn mitte", "mitte hinten")).toBe("vorn mitte hinten");
    expect(mergeText("mitte", "mitte hinten", "vorn mitte")).toBe("vorn mitte hinten");
    expect(mergeText("eins zwei drei", "eins drei", "eins zwei drei vier")).toBe("eins drei vier");
  });
  it("an derselben Stelle eingefügt: nichts geht verloren", () => {
    expect(mergeText("a", "aX", "aY")).toBe("aYX");
    expect(mergeText(undefined, "X", "Y")).toBe("YX");
  });
  it("dieselbe Stelle verschieden ersetzt: kein Ergebnis", () => {
    expect(mergeText("older", "mine!", "other")).toBeUndefined();
  });
  it("Formatierung, Erwähnungen und Emoji bleiben ganz", () => {
    const mention = { t: "Plan", mention: { page: { _0: "P" } } };
    expect(mergeText([{ t: "siehe " }, mention], [{ t: "siehe " }, mention, { t: " heute" }], [{ t: "siehe", m: { b: true } }, { t: " " }, mention]))
      .toEqual([{ t: "siehe", m: { b: true } }, { t: " " }, mention, { t: " heute" }]);
    expect(mergeText("👍", "👍!", "a👍")).toBe("a👍!");
  });
});

describe("Zwei Änderungen am selben Block", () => {
  const block = (data: Record<string, unknown>) => ({ kind: "block", data: { id: "x", type: "todo", parent: "b:p", sk: "a", text: "Milch", ...data } }) as unknown as WireRecord;
  it("Häkchen hier, Text und Platz dort", () => {
    const r = mergeBlockEdit(block({}), block({ props: { checked: true }, updatedAt: 5 }), block({ text: "Milch holen", sk: "b", updatedAt: 4 }));
    expect(r?.data).toMatchObject({ text: "Milch holen", sk: "b", props: { checked: true }, updatedAt: 5 });
  });
  it("im Papierkorb bleibt im Papierkorb, ein entferntes Feld bleibt entfernt", () => {
    expect(mergeBlockEdit(block({}), block({ text: "Milch 2" }), block({ trashedAt: 9 }))?.data).toMatchObject({ text: "Milch 2", trashedAt: 9 });
    const r = mergeBlockEdit(block({ props: { checked: true } }), block({ props: {} }), block({ props: { checked: true }, text: "Milch 3" }));
    expect(r?.data).toMatchObject({ text: "Milch 3", props: {} });
    expect((r?.data as { props: object }).props).not.toHaveProperty("checked");
  });
  it("zwei Orte zugleich sind ein Widerspruch", () => {
    expect(mergeBlockEdit(block({}), block({ sk: "b" }), block({ sk: "c" }))).toBeUndefined();
  });
});
