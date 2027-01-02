// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
//
// Auftragskarte eines vorgeschlagenen Plans: Ein Prüfschritt nennt seine Kriterien, bevor jemand zustimmt (ADR 0020, #918).
import { expect, it } from "vitest";
import { mount } from "../shell/testDom.js";
import { PlanGraphSteps } from "./PlanGraphSteps.js";

it("nennt den Prüfschritt und seine Kriterien, andere Schritte behalten ihre Rolle", () => {
  const view = mount(<PlanGraphSteps waves={[
    { wave: 1, steps: [{ id: "a", title: "Collect figures", role: "researcher", agent: "Ada", after: [] }] },
    { wave: 2, steps: [{ id: "r", title: "Final review", role: "reviewer", agent: "Ben", after: ["Collect figures"], review: ["Every figure names its source", "Totals match"] }] },
  ]} />);
  try {
    const subs = [...view.host.querySelectorAll(".plan-graph-sub")].map((e) => e.textContent);
    expect(subs).toEqual(["researcher · Ada", "Independent review · Ben · after Collect figures"]);
    const lists = view.host.querySelectorAll("[data-testid=plan-graph-review]");
    expect(lists).toHaveLength(1);
    expect(lists[0]!.getAttribute("aria-label")).toBe("Acceptance criteria for Final review");
    expect([...lists[0]!.querySelectorAll("li")].map((e) => e.textContent)).toEqual(["Every figure names its source", "Totals match"]);
  } finally {
    view.unmount();
  }
});
