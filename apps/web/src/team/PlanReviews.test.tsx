// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
//
// Unabhängige Prüfung in Plan, Lauf und Projektchat (ADR 0020, #793, #918, #919): was vor „Los“ und danach zu sehen ist
// und was ein Klick auslöst. Die Regeln selbst prüft packages/brain/test/plan-review*.test.ts.
import { flushSync } from "react-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { mount, settle } from "../shell/testDom.js";
import { NORTH_MISSING, reviewAnswer, reviewedPlan } from "../test/reviewedPlan.js";
import { AcceptanceChecks } from "./AcceptanceChecks.js";
import { planReviews } from "./planReviewModel.js";
import { PlanReviews } from "./PlanReviews.js";

const guest = vi.hoisted(() => ({ value: false }));
vi.mock("../shell/guest.js", () => ({ isGuest: () => guest.value }));

const open: (() => void)[] = [];
afterEach(() => {
  guest.value = false;
  for (const close of open.splice(0)) close();
});

function plan() {
  const p = reviewedPlan();
  open.push(p.dispose);
  return p;
}

type Plan = ReturnType<typeof plan>;

function show(p: Plan, runID?: string) {
  const view = mount(<PlanReviews client={p.client} planID={p.planID} {...(runID ? { runID } : {})} />);
  open.push(() => view.unmount());
  return view;
}

const rows = (host: Element): HTMLButtonElement[] => [...host.querySelectorAll<HTMLButtonElement>("button.backlink")];
const title = (row: Element): string => row.querySelector(".backlink-title")?.textContent ?? "";
const meta = (row: Element): string => row.querySelector(".connected-label")?.textContent ?? "";
/** Kriterien mit ihrem Stand, ohne die Kopfzeile. */
const criteria = (host: Element): string[][] => rows(host).slice(1).map((row) => [title(row), meta(row)]);

function press(host: Element, label: string): void {
  const row = rows(host).find((r) => title(r) === label);
  if (!row) throw new Error(`No row “${label}”`);
  flushSync(() => row.click());
}

const notice = (): string => document.querySelector("[data-testid=plan-review-notice]")?.textContent ?? "";

describe("vor dem Start", () => {
  it("stehen Kriterien, Autoren und Prüfer da", () => {
    const view = show(plan());
    expect(view.text()).toContain("Reviewer checks the work of Researcher and Writer.");
    expect(criteria(view.host)).toEqual([
      ["Every figure names its source", "Unchecked"], ["The report covers all three regions", "Unchecked"], ["Figures and report agree", "Unchecked"],
    ]);
    expect(notice()).toBe("");
    press(view.host, "The report covers all three regions");
    expect(view.text()).toContain("Reviewer checks this after the step is done.");
  });

  it("nennt der Entwurf, warum er so nicht starten kann", () => {
    const p = plan();
    const snap = p.client.getState().agents!;
    expect(planReviews(snap, p.planID)[0]).not.toHaveProperty("problem");
    const gone = { ...snap, agents: snap.agents!.filter((a) => a.id !== p.ids.reviewer) };
    expect(planReviews(gone, p.planID)[0]).toMatchObject({ problem: "Choose an agent for the review “Final review”.", reviewer: "Removed agent" });
    const view = show(p);
    p.show({ agents: gone });
    expect(document.querySelector("[data-testid=plan-review] [role=alert]")?.textContent).toBe("Choose an agent for the review “Final review”.");
    expect(view.button("Request rework")).toBeUndefined();
  });
});

describe("nach dem Urteil", () => {
  it("steht je Kriterium Urteil, Grund, Prüfer und Beleg, ohne Knopf zur Nacharbeit", () => {
    const p = plan();
    const view = show(p);
    p.start();
    expect(meta(rows(view.host)[0]!)).toBe("Waiting");
    p.work();
    p.review();
    expect(meta(rows(view.host)[0]!)).toBe("All criteria met");
    expect(notice()).toBe("");
    expect(criteria(view.host).map(([, state]) => state)).toEqual(["Met", "Met", "Met"]);
    press(view.host, "Every figure names its source");
    const verdict = document.querySelector("[data-testid=agent-verdict]")!.textContent;
    expect(verdict).toContain("Reviewer");
    expect(verdict).toContain("The cited result shows it.");
    expect(verdict).toContain("Evidence · Collect figures");
    expect(verdict).toContain("Source: counter log.");
    expect(view.text()).toContain("It grants no approval.");
  });

  it("sagt ein Erfolg ohne Urteil je Kriterium nichts über die Kriterien", () => {
    const p = plan();
    p.start();
    p.work();
    p.review("All checks passed!");
    const view = show(p);
    expect(meta(rows(view.host)[0]!)).toBe("Check it yourself");
    expect(view.button("Review again")).toBeDefined();
    press(view.host, "Independent review");
    expect(criteria(view.host).map(([, state]) => state)).toEqual(["Unchecked", "Unchecked", "Unchecked"]);
  });

  it("gilt ein Urteil nach einer Änderung nur noch für den früheren Stand", () => {
    const p = plan();
    p.start();
    p.work();
    p.review();
    const view = show(p);
    press(view.host, "Independent review");
    p.end("data", { result: "40, 17 and 23 visitors." });
    expect(meta(rows(view.host)[0]!)).toBe("Outdated");
    expect(notice()).toContain("The work changed after the review.");
    expect(criteria(view.host).map(([, state]) => state)).toEqual(["Outdated · Met", "Outdated · Met", "Outdated · Met"]);
    press(view.host, "Every figure names its source");
    const verdict = document.querySelector("[data-testid=agent-verdict]")!.textContent;
    expect(verdict).toContain("Previous version · Met");
    expect(verdict).toContain("The checked output has changed since.");
    expect(verdict).not.toContain("40, 17 and 23");
  });
});

describe("Nacharbeit", () => {
  function sentBack() {
    const p = plan();
    p.start();
    p.work();
    p.review(NORTH_MISSING);
    return p;
  }

  it("beginnt erst auf Klick und nur für den gezeigten Stand", async () => {
    const p = sentBack();
    const view = show(p);
    expect(notice()).toContain("Needs rework – 2 of 3 criteria met, 1 needs rework. This runs “Write the report” and “Final review” again.");
    expect(p.sent).toEqual([]);
    const stamp = planReviews(p.client.getState().agents!, p.planID)[0]!.progress!.stamp;
    view.press("Request rework");
    await vi.waitFor(() => expect(p.store.run(p.run("text"))!.data.status).toBe("queued"));
    await settle();
    expect(p.sent).toEqual([{ op: "reopenReview", id: p.run("check"), stamp }]);
    expect(p.store.run(p.run("data"))!.data.status).toBe("done");
    expect(notice()).toBe("");
    expect(view.button("Request rework")).toBeUndefined();
    expect(meta(rows(view.host)[0]!)).toBe("Waiting");
    // Der Knopf ist weg, die Tastatur bleibt an der Prüfung.
    expect(document.activeElement).toBe(rows(view.host)[0]);
  });

  it("nennt den Grund, wenn der Stand inzwischen ein anderer ist", async () => {
    const p = sentBack();
    const view = show(p);
    // Ein anderes Gerät war schneller; diese Anzeige weiß davon noch nichts.
    p.store.reopenReview(p.run("check"));
    view.press("Request rework");
    await vi.waitFor(() => expect(view.host.querySelector("[role=alert]")?.textContent).toContain("The review has changed"));
    expect(p.store.run(p.run("text"))!.data.retryCount).toBe(1);
  });

  it("bietet nach einem begonnenen Schreibschritt keinen Knopf an", () => {
    const p = sentBack();
    p.end("text", { writeAttempt: "mail_send" });
    const view = show(p);
    expect(notice()).toContain("“Write the report” can't run again.");
    expect(view.button("Request rework")).toBeUndefined();
  });

  it("prüft nach einem unklaren Urteil nur neu", () => {
    const p = plan();
    p.start();
    p.work();
    p.review(reviewAnswer([{}, {}, { verdict: "unclear", reason: "The device check is still open." }]));
    const view = show(p);
    expect(notice()).toContain("This runs “Final review” again.");
    expect(view.button("Review again")).toBeDefined();
    expect(view.button("Request rework")).toBeUndefined();
  });

  it("bietet nach dem Abbruch des Plans nichts mehr an", () => {
    const p = sentBack();
    const view = show(p);
    p.store.cancelPlan(p.planID);
    p.show();
    expect(view.button("Request rework")).toBeUndefined();
  });
});

describe("Zugriff und Ort", () => {
  it("zeigt Gästen, schreibgeschützten Geräten und pausierten Projekten keine Prüfung", () => {
    const p = plan();
    const view = show(p);
    const shown = (): number => view.host.querySelectorAll("[data-testid=plan-review]").length;
    expect(shown()).toBe(1);
    p.show({ status: { state: "readonly", persistent: true, canUndo: false, canRedo: false } });
    expect(shown()).toBe(0);
    guest.value = true;
    p.show();
    expect(shown()).toBe(0);
    guest.value = false;
    p.show();
    expect(shown()).toBe(1);
    p.store.updateProject(p.project.id, { status: "paused" });
    p.show();
    expect(shown()).toBe(0);
  });

  it("steht im Lauf nur die Prüfung, die dort stattfindet", () => {
    const p = plan();
    p.start();
    const shown = (runID?: string): number => planReviews(p.client.getState().agents!, p.planID, runID).length;
    expect(shown()).toBe(1);
    expect(shown(p.run("check"))).toBe(1);
    expect(shown(p.run("text"))).toBe(0);
  });
});

describe("neben der eigenen Prüfung", () => {
  it("steht das Urteil des Agenten und zählt nie als eigene Abnahme", () => {
    const p = plan();
    p.start();
    p.work();
    p.review(NORTH_MISSING);
    const view = mount(<AcceptanceChecks client={p.client} planID={p.planID} />);
    open.push(() => view.unmount());
    const manual = view.host.querySelector("[data-testid=manual-checks]")!;
    expect(meta(rows(manual)[0]!)).toBe("3 unchecked");
    press(manual, "Manual checks");
    expect(Object.fromEntries(criteria(manual))).toEqual({
      "Every figure names its source": "Review: met · Unchecked",
      "The report covers all three regions": "Review: needs rework · Unchecked",
      "Figures and report agree": "Review: met · Unchecked",
    });
    press(manual, "The report covers all three regions");
    const verdict = document.querySelector("[data-testid=agent-verdict]")!.textContent;
    expect(verdict).toContain("Needs rework");
    expect(verdict).toContain("The northern region is missing.");
    expect(view.button("Confirm manually")?.disabled).toBe(true);
  });
});
