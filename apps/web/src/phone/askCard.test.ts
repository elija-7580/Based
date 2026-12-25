// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { describe, expect, it } from "vitest";
import type { TaskCardView } from "@based/brain/home";
import { answerBlocks } from "./answerBlocks.js";
import { askButtons, askLines, mentionAt } from "./askCard.js";

const card = (over: Partial<TaskCardView>): TaskCardView => ({ id: "t", input: "?", phase: "received", head: "", plan: [], reasons: [], ...over }) as TaskCardView;
const ids = (over: Partial<TaskCardView>, name?: string) => askButtons(card(over), () => name).map((b) => b.id);

describe("Antwort in Stücken", () => {
  it("trennt Absätze, Überschriften, Listen und Zitate", () => {
    expect(answerBlocks("The lease ends on **31 March**.\nStill the same line.\n\n## Next\n- Write\n  - before January\n- [x] Read\n2. Call\n> Quoted")).toEqual([
      { kind: "text", text: "The lease ends on **31 March**.\nStill the same line." },
      { kind: "heading", text: "Next", level: 2 },
      { kind: "item", text: "Write", mark: "•", depth: 0 }, { kind: "item", text: "before January", mark: "•", depth: 1 },
      { kind: "item", text: "Read", mark: "☑", depth: 0 }, { kind: "item", text: "Call", mark: "2.", depth: 0 }, { kind: "quote", text: "Quoted" },
    ]);
  });
  it("lässt Code unberührt, auch ohne Ende", () => {
    expect(answerBlocks("```ts\n# no heading\n- no item\n```\nAfter")).toEqual([{ kind: "code", text: "# no heading\n- no item" }, { kind: "text", text: "After" }]);
    expect(answerBlocks("```\nopen")).toEqual([{ kind: "code", text: "open" }]);
  });
  it("macht aus einer Tabelle Zeilen, aus einem Strich im Text nicht", () => {
    expect(answerBlocks("| Name | Due |\n|---|:-:|\n| Rent | 1 May |\n\nDone")).toEqual([
      { kind: "row", cells: ["Name", "Due"], head: true }, { kind: "row", cells: ["Rent", "1 May"] }, { kind: "text", text: "Done" }]);
    expect(answerBlocks("either | or")).toEqual([{ kind: "text", text: "either | or" }]);
  });
  it("verlinkt nackte Adressen von Based genau einmal", () => {
    expect(answerBlocks("See based://page/a1.")).toEqual([{ kind: "text", text: "See [based://page/a1](based://page/a1)." }]);
    expect(answerBlocks("See [Plan](based://page/a1).")).toEqual([{ kind: "text", text: "See [Plan](based://page/a1)." }]);
  });
});

describe("Knöpfe je Stand", () => {
  it("fragt mit den Vorschlägen und bietet die Notiz einmal an", () =>
    expect(ids({ phase: "question", question: { text: "Which?", options: ["A", "File as note"] } as TaskCardView["question"] })).toEqual(["option:A", "file"]));
  it("bestätigt nur, was bestätigt werden darf", () => {
    expect(ids({ phase: "proposal", canConfirm: true })).toEqual(["confirm", "file"]);
    expect(ids({ phase: "proposal", canConfirm: false, aboutBudget: true })).toEqual(["budget", "file"]);
  });
  it("führt zum Ergebnis und nimmt zurück", () => {
    expect(ids({ phase: "done", pageID: "p", projectID: "x", canUndo: true }, "Newsletter")).toEqual(["page", "project", "undo"]);
    expect(ids({ phase: "undone", pageID: "p" })).toEqual([]);
    expect(ids({ phase: "fallback" })).toEqual(["retry"]);
  });
  it("nennt nach einem Fehler den Grund", () =>
    expect(askLines(card({ phase: "fallback", result: "Saved as a note.", error: "No model" }))).toEqual(["Saved as a note.", "Reason: No model"]));
});

describe("Wo eine Erwähnung beginnt", () => {
  it("am Wortanfang, auch mit Leerzeichen im Titel", () => {
    expect(mentionAt("What about @Lau", 15)).toBe(11);
    expect(mentionAt("@Launch pl", 10)).toBe(0);
    expect(mentionAt("Ask @", 5)).toBe(4);
  });
  it("nicht in einer Adresse und nicht nach einem ganzen Satz", () => {
    expect(mentionAt("mail@example", 12)).toBeUndefined();
    expect(mentionAt("@Anna please send the file", 26)).toBeUndefined();
    expect(mentionAt("@Lau", 0)).toBeUndefined();
  });
});
