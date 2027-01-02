// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Herkunft der Texte einer unabhängigen Prüfung: Jedes Ergebnis nennt seinen Schritt, jede Bemängelung ihre Prüfung.
// Daran hängt, welche Rechte der Server dem Lauf lässt (apps/server/src/run-access.ts).
import { describe, expect, it } from "vitest";
import { briefText, dependencyContext, runsByID, surroundingsOf, UNKNOWN, type Brief, type Origin } from "../src/index.js";
import { addedOrder, reviewPrompt } from "../src/agents/planReviewVerdict.js";
import { REWORK_TEXT, startedPlan, type StepID } from "./planReviewSetup.js";

const origins = (brief: Brief): Origin[] => [...new Set(brief.pieces.flatMap((piece) => piece.from))];
/** Herkunft des Stücks, in dem dieser Text steht. */
const originOf = (brief: Brief, text: string): readonly Origin[] | undefined => brief.pieces.find((piece) => piece.text.includes(text))?.from;

function reviewed() {
  const s = startedPlan();
  s.work();
  const rec = (id: StepID) => s.agents.run(s.run(id))!;
  const order = (id: StepID) => addedOrder(rec(id), runsByID(s.agents.runs()));
  return { ...s, rec, order };
}

describe("Prüfauftrag", () => {
  it("nennt zu jedem Ergebnis den Schritt und zu Ziel und Kriterien den Plan", () => {
    const s = reviewed();

    const order = s.order("check");

    expect(originOf(order, "counter log")).toEqual([`b:${s.run("data")}`]);
    expect(originOf(order, "the west and the north")).toEqual([`b:${s.run("text")}`]);
    expect(originOf(order, "A report on three regions")).toEqual([`b:${s.run("check")}`, `b:${s.planID}`]);
    expect(originOf(order, "Figures and report agree")).toEqual([`b:${s.run("check")}`, `b:${s.planID}`]);
    expect(origins(order)).not.toContain(UNKNOWN);
  });

  it("steht vollständig in dem, was der Server vor dem Start prüft", async () => {
    const s = reviewed();

    const around = await surroundingsOf(s.agents, s.run("check"), s.clock.ms);

    expect(briefText(around)).toContain(briefText(s.order("check")));
    expect(origins(around)).toEqual(expect.arrayContaining([`b:${s.run("data")}`, `b:${s.run("text")}`]));
  });

  it("zeigt die Ergebnisse nur als Beleg im Auftrag, nicht noch einmal als Vorarbeit", () => {
    const s = reviewed();

    const context = dependencyContext(s.rec("check").data, runsByID(s.agents.runs()));

    expect(briefText(context)).not.toContain("counter log");
  });

  it("ergibt ohne fertige Schritte einen Grund statt eines lückenhaften Auftrags", () => {
    const s = startedPlan();
    s.finish("data", "41, 17 and 23 visitors. Source: counter log.");

    expect(reviewPrompt(s.agents.run(s.run("check"))!, runsByID(s.agents.runs()))).toEqual({ problem: "A step that should be reviewed isn't finished." });
  });
});

describe("Nacharbeit", () => {
  it("nennt zu den Bemängelungen den Prüflauf und zum vorigen Ergebnis den eigenen Lauf", async () => {
    const s = reviewed();
    s.review(REWORK_TEXT);
    s.agents.reopenReview(s.run("check"));

    const notes = s.order("text");

    expect(originOf(notes, "The northern region is missing.")).toEqual([`b:${s.run("text")}`, `b:${s.run("check")}`]);
    expect(originOf(notes, "the west and the north")).toEqual([`b:${s.run("text")}`]);
    expect(briefText(await surroundingsOf(s.agents, s.run("text"), s.clock.ms))).toContain("The northern region is missing.");
  });

  it("fügt einem gewöhnlichen Schritt nichts hinzu", () => {
    const s = reviewed();

    expect(briefText(s.order("side"))).toBe("");
  });
});
