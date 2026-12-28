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
  it("stellt Bilder für sich; fremde nennen ihren Ort, damit sie erst auf Wunsch laden", () => {
    expect(answerBlocks("Here it is:\n![Floor plan](based-asset:abc) as **asked**.")).toEqual([
      { kind: "text", text: "Here it is:" }, { kind: "image", src: "based-asset:abc", text: "Floor plan" }, { kind: "text", text: "as **asked**." }]);
    expect(answerBlocks("- Before ![Cat](https://www.example.com/a_(1).png \"A cat\")\n- ![](data:image/png;base64,AAAA)")).toEqual([
      { kind: "item", text: "Before", mark: "•", depth: 0 }, { kind: "image", src: "https://www.example.com/a_(1).png", text: "Cat", host: "example.com" }, { kind: "image", src: "data:image/png;base64,AAAA", text: "" }]);
    expect(answerBlocks("[![Badge](https://b.example/x.svg)](https://ci.example/run) passed")).toEqual([{ kind: "image", src: "https://b.example/x.svg", text: "Badge", host: "b.example" }, { kind: "text", text: "[Badge](https://ci.example/run)" }, { kind: "text", text: "passed" }]);
    expect(answerBlocks("[![](https://b.example/x_(1).png)](https://b.example/wiki_(a))")).toEqual([{ kind: "image", src: "https://b.example/x_(1).png", text: "", host: "b.example" }, { kind: "text", text: "[Open link](https://b.example/wiki_(a))" }]);
  });
  it("ein Bild in der Zeile unter einem Punkt und eines an seinem Anfang", () => {
    expect(answerBlocks("- Plan\n  ![Floor](based-asset:a) as asked")).toEqual([
      { kind: "item", text: "Plan", mark: "•", depth: 0 }, { kind: "image", src: "based-asset:a", text: "Floor" }, { kind: "item", text: "as asked", mark: "•", depth: 0, rest: true }]);
    // Der Strich steht vor den Wörtern, wenn der Punkt mit dem Bild beginnt.
    expect(answerBlocks("- ![Floor](based-asset:a) as asked")).toEqual([{ kind: "image", src: "based-asset:a", text: "Floor" }, { kind: "item", text: "as asked", mark: "•", depth: 0 }]);
  });
  it("setzt vor einen Punkt mit einem Bild darin nur ein Zeichen", () => {
    expect(answerBlocks("3. Before ![Cat](based-asset:a) after")).toEqual([
      { kind: "item", text: "Before", mark: "3.", depth: 0 }, { kind: "image", src: "based-asset:a", text: "Cat" }, { kind: "item", text: "after", mark: "3.", depth: 0, rest: true }]);
  });
  it("behält Häkchen und Nummer, wenn ein Punkt mit einem Bild beginnt (R4-012)", () => {
    const cat = { kind: "image", src: "based-asset:a", text: "Cat" };
    expect(answerBlocks("- [x] ![Cat](based-asset:a)")).toEqual([{ kind: "item", text: "", mark: "☑", depth: 0 }, cat]);
    expect(answerBlocks("2. ![Cat](based-asset:a) after")).toEqual([{ kind: "item", text: "", mark: "2.", depth: 0 }, cat, { kind: "item", text: "after", mark: "2.", depth: 0, rest: true }]);
  });
  it("nimmt einer Überschrift nur die Rauten, die abgesetzt am Ende stehen", () => {
    expect(answerBlocks("## C#\n## C# ###\n## Plain ##")).toEqual(["C#", "C#", "Plain"].map((text) => ({ kind: "heading", text, level: 2 })));
  });
  it("lässt Bilder in Code, Überschriften und Tabellen Text sein, und andere Adressen auch", () => {
    expect(answerBlocks("Write `![a](https://x.example/a.png)`.")).toEqual([{ kind: "text", text: "Write `![a](https://x.example/a.png)`." }]);
    expect(answerBlocks("# ![Logo](https://x.example/a.png) Based\n![Evil](javascript:alert(1)) and ![File](file:///etc/x)")).toEqual([{ kind: "heading", text: "Logo Based", level: 1 }, { kind: "text", text: "Evil and File" }]);
    expect(answerBlocks("| A |\n|---|\n| ![Cat](https://x.example/a.png) |")).toMatchObject([{ kind: "row" }, { kind: "row", cells: ["Cat"] }]);
  });
  it("verlinkt nackte Adressen von Based genau einmal", () => {
    expect(answerBlocks("See based://page/a1.")).toEqual([{ kind: "text", text: "See [based://page/a1](based://page/a1)." }]);
    expect(answerBlocks("See [Plan](based://page/a1).")).toEqual([{ kind: "text", text: "See [Plan](based://page/a1)." }]);
    expect(answerBlocks("Type `open based://page/abc now` or based://page/x")).toEqual([{ kind: "text", text: "Type `open based://page/abc now` or [based://page/x](based://page/x)" }]);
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
