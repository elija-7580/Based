// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Unabhängige Prüfung in Projektplänen (ADR 0020): Was gibt einen Folgeschritt frei, und was hält ihn auf?
import { describe, expect, it } from "vitest";
import { MAIN_AGENT_ID, planDependencies, planProgress, validatePlan, type PlanNode } from "../src/index.js";
import { answer, device, planNodes, REWORK_TEXT, startedPlan, team } from "./planReviewSetup.js";

const held = (s: ReturnType<typeof startedPlan>) => {
  expect(s.startable()).not.toContain("publish");
  expect(s.claim("publish")).toBe(false);
  expect(s.data("publish").status).toBe("queued");
};

describe("Prüfpflicht im Plan", () => {
  const ids = { researcher: "r", writer: "w", reviewer: "v" };
  const nodes = planNodes(ids);
  const without = (patch: Partial<PlanNode>) => nodes.map((n) => n.id === "check" ? { ...n, ...patch } : n);

  it("ein Entwurf bekommt die Sperreinträge, Menschen und Modelle sehen nur die Schritte", () => {
    const { agents, ids: agentIDs, project } = team();
    const plan = agents.createPlan({ name: "Report", projectID: project.id, nodes: planNodes(agentIDs) }).data;
    const node = (id: string) => plan.nodes.find((n) => n.id === id)!;
    expect(validatePlan(plan.nodes)).toEqual([]);
    expect(node("check")).toMatchObject({ review: true, role: "reviewer", dependsOn: ["data", "text", "review:check"] });
    expect(node("publish").dependsOn).toEqual(["check", "review:check"]);
    expect(planDependencies(node("publish"))).toEqual(["check"]);
    expect(node("side").dependsOn).toEqual(["data"]);
  });

  it("eine Prüfung ohne Schritte, ohne Kriterien oder mit fremdem Sperreintrag wird abgelehnt", () => {
    expect(validatePlan(without({ dependsOn: [] })).join()).toContain("has no steps to check");
    expect(validatePlan(without({ acceptance: [] }).map(({ acceptance: _a, ...n }) => n)).join()).toContain("needs at least one acceptance criterion");
    expect(validatePlan(nodes.map((n) => n.id === "side" ? { ...n, dependsOn: ["data", "review:gone"] } : n)).join()).toContain("waits for a review that is not in the plan");
  });

  it.each([
    ["ohne Prüfer", () => "", "Choose an agent"],
    ["mit gelöschtem Prüfer", () => "gone", "Choose an agent"],
    ["mit dem Hauptagenten", () => MAIN_AGENT_ID, "main agent"],
    ["mit einem Autor", (t: ReturnType<typeof team>) => t.ids.researcher, "worked on a step"],
    ["mit der Projektleitung", (t: ReturnType<typeof team>) => t.project.data.lead!.agentID, "project lead"],
  ] as const)("startet nicht %s", (_name, reviewer, message) => {
    const t = team();
    const agentID = reviewer(t);
    const plan = t.agents.createPlan({ name: "Report", projectID: t.project.id,
      nodes: planNodes(t.ids).map((n) => n.id === "check" ? { ...n, agentID } : n) });
    expect(() => t.agents.startPlan(plan.id)).toThrow(message);
    expect(t.agents.runs()).toEqual([]);
    expect(t.agents.plan(plan.id)!.data.status).toBe("draft");
  });
});

describe("Freigabe durch das Urteil", () => {
  it("der Folgeschritt beginnt erst, wenn jedes Kriterium am aktuellen Stand erfüllt ist", () => {
    const s = startedPlan();
    expect(s.claim("check")).toBe(false);
    held(s);
    s.work();
    held(s);
    expect(s.startable()).toContain("check");
    s.review();
    expect(s.decision()).toMatchObject({ state: "released", reason: "3 of 3 criteria met." });
    expect(s.data("check").result).toContain("Independent review: 3 of 3 criteria met.");
    expect(s.data("check").result).toContain("- Met: Every figure names its source");
    expect(s.startable()).toContain("publish");
    expect(s.claim("publish")).toBe(true);
  });

  it("ein fertiger Prüflauf mit Nacharbeit gibt nichts frei, auch nicht beim direkten Start", () => {
    const s = startedPlan();
    s.work();
    s.review(REWORK_TEXT);
    expect(s.data("check").status).toBe("done");
    expect(s.decision()).toMatchObject({ state: "rework", steps: [s.run("text")], reason: "2 of 3 criteria met, 1 needs rework." });
    held(s);
    const plan = s.agents.plan(s.planID)!.data;
    expect(planProgress(plan, s.agents.runs()).status).not.toBe("done");
  });

  it.each([
    ["ein bloßes „erfolgreich“", "Everything looks good. Approved.", "manual"],
    ["Text um das JSON herum", `Here you go: ${answer()}`, "manual"],
    ["ein fehlendes Kriterium", answer([{}, {}]), "manual"],
    ["ein unklares Kriterium", answer([{}, {}, { verdict: "unclear", reason: "The device check is open." }]), "unclear"],
    ["„erfüllt“ ohne Beleg", answer([{}, { evidence: [] }, {}]), "unclear"],
    ["ein Beleg von außerhalb", answer([{}, { evidence: ["s2", "s9"] }, {}]), "unclear"],
    ["Nacharbeit am Ganzen ohne Schritt", answer([{}, {}, { verdict: "rework", evidence: [] }]), "unclear"],
  ])("%s ist keine Freigabe", (_name, text, state) => {
    const s = startedPlan();
    s.work();
    s.review(text);
    expect(s.decision().state).toBe(state);
    held(s);
  });

  it("ein Schritt ohne berichtetes Ergebnis belegt nichts", () => {
    const s = startedPlan();
    s.finish("data", "Done");
    s.finish("text", "The report names the south, the west and the north.");
    s.review();
    expect(s.decision()).toMatchObject({ state: "unclear" });
    held(s);
  });

  it("ein Prüflauf einer älteren App ohne strukturiertes Urteil gibt nichts frei", () => {
    const s = startedPlan();
    s.work();
    s.claim("check");
    s.finish("check", "Looks good");
    expect(s.decision()).toMatchObject({ state: "manual", reason: "The review ended without a verdict per criterion." });
    held(s);
  });
});

describe("Gebunden an den geprüften Stand", () => {
  const long = (end: string) => "The report names the south, the west and the north. ".repeat(8) + end;

  it("eine Änderung weit hinten im Ergebnis hebt die Freigabe auf", () => {
    const s = startedPlan();
    s.finish("data", "41, 17 and 23 visitors. Source: counter log.");
    s.finish("text", long("Total 81."));
    s.review();
    expect(s.startable()).toContain("publish");
    s.finish("text", long("Total 90."));
    expect(s.decision()).toMatchObject({ state: "stale", reason: "The work changed after the review." });
    held(s);
  });

  it("ein Urteil, das nach einer Änderung eintrifft, zählt nicht", () => {
    const s = startedPlan();
    s.work();
    expect(s.claim("check")).toBe(true);
    s.finish("data", "42, 17 and 23 visitors. Source: counter log.");
    s.end("check", { status: "done", result: "x", reviewAnswer: answer() });
    expect(s.decision()).toMatchObject({ state: "manual", reason: "The work changed while it was being reviewed." });
    held(s);
  });
});

describe("Keine stille Selbstprüfung und keine zweite Prüfung", () => {
  it("wer über einen Teilauftrag mitgearbeitet hat, prüft nicht", () => {
    const s = startedPlan();
    s.agents.assign({ agentID: s.ids.reviewer }, "Count the northern region", { parentID: s.run("data") });
    s.work();
    expect(s.claim("check")).toBe(false);
    expect(s.data("check")).toMatchObject({ status: "cancelled", result: "The reviewer worked on a step it would have to check." });
    expect(s.decision().state).toBe("manual");
    held(s);
  });

  it("nach einem Absturz beginnt dieselbe Prüfung nicht noch einmal von selbst", () => {
    const s = startedPlan();
    s.work();
    expect(s.claim("check", "mac")).toBe(true);
    s.clock.ms += 3_600_000;
    expect(s.claim("check", "ipad")).toBe(false);
    s.end("check", { status: "failed", result: "Interrupted." });
    expect(s.decision()).toMatchObject({ state: "manual", reason: "Interrupted." });
    held(s);
  });

  it("zu lange Ergebnisse werden nicht gekürzt geprüft", () => {
    const s = startedPlan();
    s.finish("data", "Source: counter log.");
    s.finish("text", "x".repeat(20_000));
    expect(s.claim("check")).toBe(false);
    expect(s.data("check").result).toContain("too long to be reviewed in full");
    held(s);
  });

  it("ein pausiertes Projekt und ein abgebrochener Plan halten auch freigegebene Schritte an", () => {
    const s = startedPlan();
    s.work();
    s.agents.updateProject(s.project.id, { status: "paused" });
    expect(s.claim("check")).toBe(false);
    s.agents.updateProject(s.project.id, { status: "active" });
    s.review();
    s.agents.cancelPlan(s.planID);
    expect(s.claim("publish")).toBe(false);
  });
});

describe("Ältere Apps und ältere Pläne", () => {
  it("eine ältere App findet für den Sperreintrag keinen fertigen Lauf und beginnt nicht", () => {
    const s = startedPlan();
    s.work();
    // Die Regel vor dieser Änderung: Jeder Vorgänger muss ein fertiger Lauf sein.
    const before = (id: "check" | "publish") => s.data(id).dependsOn!.every((d) => s.agents.run(d)?.data.status === "done");
    expect(before("check")).toBe(false);
    s.review(REWORK_TEXT);
    expect(before("publish")).toBe(false);
  });

  it("Läufe, die eine ältere App ohne Prüfpflicht angelegt hat, beginnen nicht", () => {
    const s = startedPlan();
    s.work();
    const old = s.agents.createRun({ kind: "subagent", status: "queued", agentID: s.ids.reviewer, title: "Final review", instructions: "Check",
      projectID: s.project.id, planID: s.planID, planNodeID: "check", role: "reviewer", dependsOn: [s.run("data"), s.run("text")] });
    expect(s.agents.claimRun(old.id, "mac")).toBe(false);
    expect(s.agents.run(old.id)!.data).toMatchObject({ status: "cancelled", result: "This step was started without the review its plan requires." });
  });

  it("ein Plan ohne Prüfpflicht verhält sich wie bisher, auch mit der Rolle „reviewer“", () => {
    const { agents } = device();
    const plan = agents.startPlan(agents.createPlan({ name: "Old", nodes: [
      { id: "a", title: "Write" }, { id: "b", title: "Check", role: "reviewer", dependsOn: ["a"] }, { id: "c", title: "Send", dependsOn: ["b"] },
    ] }).id);
    const run = (i: number) => plan.data.nodes[i]!.runID!;
    agents.updateRun(run(0), { status: "done", result: "Text" });
    expect(agents.claimRun(run(1), "mac")).toBe(true);
    agents.updateRun(run(1), { status: "done", result: "Fine", lease: null });
    expect(agents.claimRun(run(2), "mac")).toBe(true);
    for (const r of agents.runs()) for (const field of ["review", "reviewed", "rework", "reopened", "receipts"] as const) expect(r.data[field]).toBeUndefined();
  });
});
