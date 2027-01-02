// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
//
// „Edit steps“ mit Abnahmekriterien und unabhängiger Prüfung (ADR 0020, #918): Hin- und Rückweg der Angaben,
// Zusammenführen zweier Stände und was das Formular vor dem Speichern ablehnt.
import type { PlanNode } from "@based/brain";
import { flushSync } from "react-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mountView } from "../test/dom.js";
import { reviewedPlan, reviewNodes, type ReviewTeam } from "../test/reviewedPlan.js";
import { isUnnamed, mergeSteps, nodesFromSteps, PlanStepsForm, stepsFromNodes, type StepDraft } from "./PlanForms.js";

const open: (() => void)[] = [];
beforeEach(() => { vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} }); });
afterEach(() => {
  for (const close of open.splice(0)) close();
  vi.unstubAllGlobals();
});

const step = (id: string, over: Partial<StepDraft> = {}): StepDraft => ({ id, title: id, instructions: "", agentID: "main", dependsOn: [], ...over });
const TEAM = { researcher: "a1", writer: "a2", reviewer: "a3" };

describe("Angaben der Prüfung", () => {
  it("überstehen den Weg durch das Formular", () => {
    const nodes = reviewNodes(TEAM);
    const drafts = stepsFromNodes(nodes);
    expect(drafts.map((s) => [s.acceptance, s.review])).toEqual([
      ["Every figure names its source", undefined], ["The report covers all three regions", undefined], ["Figures and report agree", true], [undefined, undefined],
    ]);
    expect(nodesFromSteps(drafts, nodes)).toEqual(nodes);
  });

  it("zeigen die Sperreinträge nicht als Schritte, auf die gewartet wird", () => {
    const nodes: PlanNode[] = [{ id: "a", title: "A" }, { id: "r", title: "R", review: true, dependsOn: ["a", "review:r"] }, { id: "b", title: "B", dependsOn: ["r", "review:r"] }];
    const drafts = stepsFromNodes(nodes);
    expect(drafts.map((s) => s.dependsOn)).toEqual([[], ["a"], ["r"]]);
    expect(nodesFromSteps(drafts, nodes).map((n) => n.dependsOn)).toEqual([undefined, ["a"], ["r"]]);
  });

  it("nehmen je Zeile ein Kriterium, ohne Leerzeilen und Doppeltes", () => {
    const [node] = nodesFromSteps([step("a", { acceptance: " First \n\nSecond\nFirst\n" })]);
    expect(node?.acceptance).toEqual(["First", "Second"]);
  });

  it("geben mit der Prüfung auch die Prüferrolle ab, andere Rollen bleiben", () => {
    const before: PlanNode[] = [{ id: "r", title: "R", review: true, role: "reviewer" }, { id: "w", title: "W", role: "researcher" }];
    const drafts = stepsFromNodes(before);
    expect(nodesFromSteps(drafts, before)).toEqual(before);
    expect(nodesFromSteps(drafts.map((s) => ({ ...s, review: false })), before)).toEqual([{ id: "r", title: "R" }, { id: "w", title: "W", role: "researcher" }]);
  });

  it("fallen ohne Titel nicht still weg", () => {
    expect(isUnnamed(step("a", { title: " ", acceptance: "Names its source" }))).toBe(true);
    expect(isUnnamed(step("a", { title: "", review: true }))).toBe(true);
    expect(isUnnamed(step("a", { title: "", acceptance: " \n", review: false }))).toBe(false);
  });
});

describe("zwei Stände desselben Plans", () => {
  it("behalten woanders gesetzte Kriterien und Prüfungen", () => {
    const start = [step("a"), step("b")];
    const latest = [step("a", { acceptance: "Names its source" }), step("b", { review: true })];
    expect(mergeSteps(start, latest, [step("a", { title: "Mine" }), step("b")])).toEqual({
      steps: [step("a", { title: "Mine", acceptance: "Names its source" }), step("b", { review: true })], clashes: [],
    });
  });

  it("melden ein Kriterium, das beide verschieden geändert haben", () => {
    const merged = mergeSteps([step("a", { acceptance: "One" })], [step("a", { acceptance: "Two" })], [step("a", { acceptance: "Three" })]);
    expect(merged).toEqual({ steps: [step("a", { acceptance: "Three" })], clashes: ["Step 1"] });
  });
});

describe("Formular", () => {
  function form(reviewer?: (ids: ReviewTeam) => string) {
    const p = reviewedPlan();
    if (reviewer) p.store.updatePlan(p.planID, { nodes: reviewNodes({ ...p.ids, reviewer: reviewer(p.ids) }) });
    const onClose = vi.fn();
    const view = mountView(<PlanStepsForm client={p.client} snap={p.store.snapshot()} plan={p.store.plan(p.planID)!} onClose={onClose} />);
    let closed = false;
    const close = (): void => { if (!closed) view.close(); closed = true; };
    open.push(p.dispose, close);
    return { p, view: { ...view, close }, onClose };
  }

  const fieldset = (n: number): HTMLElement => document.querySelectorAll<HTMLElement>("[data-testid=team-plan-step]")[n - 1]!;
  const control = <T extends HTMLElement>(n: number, label: string): T => {
    const found = [...fieldset(n).querySelectorAll("label")].find((l) => l.textContent?.trim().startsWith(label));
    if (!found) throw new Error(`No field “${label}” in step ${n}`);
    return document.getElementById(found.htmlFor) as T;
  };
  const write = (n: number, label: string, value: string): void => {
    const field = control<HTMLTextAreaElement>(n, label);
    flushSync(() => {
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")!.set!.call(field, value);
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
  };
  const tick = (n: number, label: string): void => flushSync(() => control<HTMLInputElement>(n, label).click());
  const alert = (): string => document.querySelector("[role=alert]")?.textContent ?? "";

  it("speichert geänderte Kriterien, die Sperre der Folgeschritte bleibt", async () => {
    const { p, view, onClose } = form();
    expect(control<HTMLInputElement>(3, "Independent review").checked).toBe(true);
    expect(control<HTMLInputElement>(1, "Independent review").checked).toBe(false);
    write(2, "Acceptance criteria", "The report covers all three regions\nIt fits on one page");
    view.press(/^Save steps/);
    await vi.waitFor(() => expect(onClose).toHaveBeenCalledOnce());
    const nodes = p.store.plan(p.planID)!.data.nodes;
    expect(nodes[1]?.acceptance).toEqual(["The report covers all three regions", "It fits on one page"]);
    expect(nodes[2]).toMatchObject({ review: true, role: "reviewer", agentID: p.ids.reviewer });
    expect(nodes[3]?.dependsOn).toContain("review:check");
  });

  it("nimmt mit der Prüfung auch die Sperre zurück", async () => {
    const { p, view, onClose } = form();
    tick(3, "Independent review");
    view.press(/^Save steps/);
    await vi.waitFor(() => expect(onClose).toHaveBeenCalledOnce());
    const nodes = p.store.plan(p.planID)!.data.nodes;
    expect(nodes[2]?.review).toBeUndefined();
    expect(nodes[2]?.role).toBeUndefined();
    expect(nodes.map((n) => n.dependsOn)).toEqual([undefined, undefined, ["data", "text"], ["check"]]);
  });

  it("lehnt eine Prüfung ab, die nichts prüft, und speichert nicht", () => {
    const { p, view, onClose } = form();
    tick(3, "Collect figures");
    tick(3, "Write the report");
    view.press(/^Save steps/);
    expect(alert()).toBe("The review “Final review” has no steps to check.");
    tick(3, "Collect figures");
    expect(alert()).toBe("");
    expect(p.sent).toEqual([]);
    expect(onClose).not.toHaveBeenCalled();
  });

  it("lehnt Autoren und fehlende Agenten als Prüfer ab, statt still den Hauptagenten zu nehmen", () => {
    const own = form((ids) => ids.writer);
    own.view.press(/^Save steps/);
    expect(alert()).toBe("The reviewer worked on a step it would have to check.");
    expect(own.p.sent).toEqual([]);
    own.view.close();
    const none = form(() => "gone");
    none.view.press(/^Save steps/);
    expect(alert()).toBe("Choose an agent for the review “Final review”.");
    expect(none.p.sent).toEqual([]);
  });
});
