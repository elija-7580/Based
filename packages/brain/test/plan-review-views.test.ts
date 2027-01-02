// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Unabhängige Prüfung außerhalb der Planung: Startseite, Beziehungen, Werkzeuge der Agenten, Plan-Karte und
// gespeicherte Abläufe zeigen dieselbe Entscheidung und nie den internen Sperreintrag.
import { describe, expect, it } from "vitest";
import { RelationIndex, relationsOf } from "../src/domain/relations.js";
import { homeModel } from "../src/home/index.js";
import { graphWaves, parsePlan, previewProjectWorkflow, REVIEW_GATE } from "../src/index.js";
import { WorkspaceTools } from "../src/tools.js";
import { MET, REWORK_TEXT, startedPlan, team } from "./planReviewSetup.js";

const waitingFor = (s: ReturnType<typeof startedPlan>): string | undefined =>
  homeModel({ snapshot: s.agents.snapshot(), approvals: [], nowMs: s.clock.ms, frame: "today" })
    .queued?.find((card) => card.runID === s.run("publish"))?.waitingFor;

describe("Startseite", () => {
  it("nennt Prüfung und Grund, solange der Folgeschritt gesperrt ist", () => {
    const s = startedPlan();
    s.work();
    expect(waitingFor(s)).toContain("Waiting for Final review");

    s.review(REWORK_TEXT);

    // Ab hier geht es ohne den Menschen nicht weiter: gesperrt statt wartend.
    expect(waitingFor(s)).toContain("Blocked by Final review");
    expect(waitingFor(s)).toContain("needs rework");
  });

  it("zeigt nach bestätigter Prüfung keinen Grund mehr", () => {
    const s = startedPlan();
    s.work();
    s.review(MET);

    expect(waitingFor(s)).toBeUndefined();
  });
});

describe("Beziehungen", () => {
  it("führt den Folgeschritt zur Prüfung und legt für den Sperreintrag keine Kante an", () => {
    const s = startedPlan();
    const publish = s.agents.run(s.run("publish"))!;
    // Der Lauf trägt den Sperreintrag wirklich, sonst prüft dieser Test nichts.
    expect(publish.data.dependsOn?.length).toBe(2);

    const index = new RelationIndex(s.store);
    const edges = index.outgoing({ type: "run", id: publish.id }).filter((r) => r.label === "depends on");

    expect(edges.map((r) => r.to.id)).toEqual([s.run("check")]);
    const visible = relationsOf(index, { type: "run", id: publish.id }).outgoing.filter((r) => r.label === "depends on");
    expect(visible.map((r) => r.to.id)).toEqual([s.run("check")]);
  });
});

describe("Werkzeuge der Agenten", () => {
  const nodes = [
    { id: "data", title: "Collect figures", agent: "Researcher", acceptance: ["Every figure names its source"] },
    { id: "check", title: "Final review", agent: "Reviewer", depends_on: ["data"], review: true },
    { id: "publish", title: "Prepare the handout", agent: "Writer", depends_on: ["check"] },
  ];
  const open = () => {
    const s = team();
    const tools = new WorkspaceTools(s.store, { groups: ["team"] });
    return { ...s, call: (name: string, args: Record<string, unknown>) => tools.callSync(name, args as never) };
  };

  it("create_plan legt die Prüfpflicht an, read_plan zeigt Abhängigkeiten ohne Sperreintrag", () => {
    const s = open();

    const created = s.call("create_plan", { name: "Report", goal: "A short report", nodes });

    expect(created.isError, created.text).toBe(false);
    const plan = s.agents.plans()[0]!;
    expect(plan.data.nodes.find((n) => n.id === "check")?.review).toBe(true);
    const text = s.call("read_plan", { id: plan.id }).text;
    expect(text).toContain("Final review");
    expect(text).not.toContain(REVIEW_GATE);
  });

  it("create_plan lehnt eine Prüfung durch einen beteiligten Autor ab", () => {
    const s = open();

    const created = s.call("create_plan", { name: "Report", nodes: nodes.map((n) => n.id === "check" ? { ...n, agent: "Researcher" } : n) });

    expect(created.isError).toBe(true);
    expect(created.text).toContain("The reviewer worked on a step");
    expect(s.agents.plans()).toEqual([]);
  });

  it("read_plan nennt das Ergebnis der Prüfung, retry_run startet sie nicht erneut", () => {
    const s = startedPlan();
    const tools = new WorkspaceTools(s.store, { groups: ["team"] });
    s.work();
    s.review(REWORK_TEXT);

    expect(tools.callSync("read_plan", { id: s.planID }).text).toMatch(/Review: .*needs rework/);
    const retry = tools.callSync("retry_run", { id: s.run("check") });

    expect(retry).toMatchObject({ isError: true });
    expect(retry.text).toContain("Only the user can start it again");
    expect(s.data("check").status).toBe("done");
  });
});

describe("Plan-Karte und gespeicherte Abläufe", () => {
  it("die Karte zeigt vor dem Start die Kriterien der Prüfung", () => {
    const parsed = parsePlan(JSON.stringify({ actions: [{ type: "plan_graph", title: "Report", nodes: [
      { id: "data", title: "Collect figures", acceptance: ["Every figure names its source"] },
      { id: "check", title: "Final review", agent: "Reviewer", depends_on: ["data"], review: true, acceptance: ["The report is complete"] },
      { id: "publish", title: "Prepare the handout", depends_on: ["check"] },
    ] }] }));
    const action = parsed.ok ? parsed.plan.actions[0] : undefined;
    if (action?.type !== "plan_graph") throw new Error("The plan card is missing.");

    const steps = graphWaves(action).flatMap((w) => w.steps);

    expect(steps.find((s) => s.id === "check")?.review).toEqual(["Every figure names its source", "The report is complete"]);
    expect(steps.find((s) => s.id === "data")?.review).toBeUndefined();
    expect(steps.find((s) => s.id === "publish")?.after).toEqual(["Final review"]);
  });

  it("ein Plan mit Prüfung wird nicht stillschweigend ohne sie als Ablauf gespeichert", () => {
    const s = startedPlan();
    const source = s.agents.projects().find((p) => p.id === s.project.id)!;

    expect(() => previewProjectWorkflow(source, s.agents.plan(s.planID)!.data, s.agents.agents(), "Report"))
      .toThrow("can't be saved as a workflow yet");
  });
});
