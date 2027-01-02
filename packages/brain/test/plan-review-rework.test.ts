// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Gezielte Nacharbeit nach einer unabhängigen Prüfung (ADR 0020): Nur der bemängelte Zweig beginnt neu, und nur auf Bitte.
import { describe, expect, it } from "vitest";
import { localBackend, parsePlan, planProgress, reviewNextStep, reviewStamp, runsByID, TaskRunner, type ReviewNextStep } from "../src/index.js";
import { actions, answer, changeItems, device, MET, REWORK_TEXT, startedPlan, team, type StepID } from "./planReviewSetup.js";

const stampOf = (s: ReturnType<typeof startedPlan>) => reviewStamp(s.agents.run(s.run("check"))!, runsByID(s.agents.runs()));

/** Was die Oberfläche zu dieser Prüfung anbietet, mit den Schritten statt der Läufe. */
function offered(s: ReturnType<typeof startedPlan>): (Omit<ReviewNextStep, "runs"> & { steps: string[] }) | undefined {
  const next = reviewNextStep(s.agents.run(s.run("check"))!, s.agents.runs());
  if (!next) return undefined;
  const { runs, ...rest } = next;
  return { ...rest, steps: runs.map((r) => r.data.planNodeID ?? "").sort() };
}

/** Zwei Zweige sind fertig, die Prüfung schickt den Bericht zurück. */
function reworkNeeded() {
  const s = startedPlan();
  s.work();
  s.finish("side", "Archived two files.");
  s.review(REWORK_TEXT);
  return s;
}

describe("Nacharbeit", () => {
  it("nur der bemängelte Schritt und was auf ihm aufbaut beginnt neu, mit Schritt und Grund", () => {
    const s = reworkNeeded();
    expect(s.decision()).toMatchObject({ state: "rework", steps: [s.run("text")] });
    const before = { data: s.data("data"), side: s.data("side") };
    const stamp = stampOf(s);

    s.agents.reopenReview(s.run("check"), stamp);

    expect(s.data("data")).toEqual(before.data);
    expect(s.data("side")).toEqual(before.side);
    expect(s.data("text")).toMatchObject({ status: "queued", result: "", retryCount: 1, rework: { reviewID: s.run("check"),
      notes: [{ title: "The report covers all three regions", reason: "The northern region is missing." }],
      previous: "The report names the south, the west and the north." } });
    expect(s.data("check")).toMatchObject({ status: "queued", retryCount: 1 });
    expect(s.data("check").review).not.toHaveProperty("outcome");
    expect(s.data("check").review).not.toHaveProperty("key");
    // Der Server folgt der Bitte nur, wenn er denselben Stand vor sich hat.
    for (const id of ["text", "check"] as const) expect(s.data(id).reopened).toEqual({ v: 1, reviewID: s.run("check"), seen: stamp });
    expect(s.startable()).toEqual(["text"]);
    expect(s.agents.runs()).toHaveLength(5);
  });

  it("erst eine neue Prüfung des nachgebesserten Stands gibt den Folgeschritt frei", () => {
    const s = reworkNeeded();
    s.agents.reopenReview(s.run("check"));
    expect(s.claim("publish")).toBe(false);
    s.finish("text", "The report now names all three regions with figures.");
    expect(s.claim("publish")).toBe(false);
    s.review(MET);
    expect(s.decision().state).toBe("released");
    expect(s.claim("publish")).toBe(true);
  });

  it("ein Doppelklick oder eine veraltete Anzeige löst nichts ein zweites Mal aus", () => {
    const s = reworkNeeded();
    const stamp = stampOf(s);
    s.agents.reopenReview(s.run("check"), stamp);
    expect(() => s.agents.reopenReview(s.run("check"), stamp)).toThrow("The review has changed");
    expect(() => s.agents.reopenReview(s.run("check"))).toThrow("still open");
    expect(s.data("text").retryCount).toBe(1);
  });

  const elsewhere: { name: string; change: (s: ReturnType<typeof startedPlan>) => void }[] = [
    { name: "ein anderer Schritt bemängelt ist", change: (s) => changeItems(s.store, s.run("check"), ([first, second, ...rest]) =>
      [{ ...first!, verdict: second!.verdict }, { ...second!, verdict: first!.verdict }, ...rest]) },
    { name: "der Grund ein anderer ist", change: (s) => changeItems(s.store, s.run("check"), ([first, second, ...rest]) =>
      [first, { ...second!, reason: "The western region is missing." }, ...rest]) },
    { name: "sich das geprüfte Ergebnis geändert hat", change: (s) => s.finish("text", "The report names the south only.") },
  ];
  it.each(elsewhere)("eine Bitte gilt nicht mehr, wenn im selben Versuch $name", ({ change }) => {
    const s = reworkNeeded();
    const stamp = stampOf(s);

    change(s);

    expect(stampOf(s)).not.toBe(stamp);
    expect(() => s.agents.reopenReview(s.run("check"), stamp)).toThrow("The review has changed");
    for (const id of ["data", "text", "check"] as const) {
      expect(s.data(id).status).toBe("done");
      expect(s.data(id).retryCount).toBeUndefined();
    }
  });

  it("ohne Bitte beginnt nichts von selbst", () => {
    const s = reworkNeeded();
    for (const id of ["data", "text", "side", "check", "publish"] as const) expect(s.claim(id)).toBe(false);
    expect(s.startable()).toEqual([]);
    expect(s.data("text").retryCount).toBeUndefined();
  });

  it("ein begonnener Schreibschritt wird nie wiederholt", () => {
    const s = reworkNeeded();
    s.end("text", { writeAttempt: "mail_send" });
    expect(() => s.agents.reopenReview(s.run("check"))).toThrow("mail_send");
    expect(s.data("text")).toMatchObject({ status: "done", writeAttempt: "mail_send" });
    expect(s.data("check").review?.outcome).toBeDefined();
  });

  it("solange ein betroffener Schritt arbeitet, beginnt keiner der anderen neu", () => {
    const s = startedPlan();
    s.work();
    s.review(MET);
    expect(s.claim("publish")).toBe(true);
    s.end("text", { result: "The report names the south only." });
    expect(s.decision().state).toBe("stale");
    expect(() => s.agents.reopenReview(s.run("check"))).toThrow("is still running");
    expect(s.data("check").status).toBe("done");
    expect(s.data("publish").status).toBe("running");
  });

  it("nach Abbruch des Plans oder nach der Freigabe gibt es keine Nacharbeit", () => {
    const cancelled = reworkNeeded();
    cancelled.agents.cancelPlan(cancelled.planID);
    expect(() => cancelled.agents.reopenReview(cancelled.run("check"))).toThrow("not running anymore");

    const released = startedPlan();
    released.work();
    released.review(MET);
    expect(() => released.agents.reopenReview(released.run("check"))).toThrow("already confirmed");
    expect(() => released.agents.reopenReview(released.run("data"))).toThrow("not an independent review");
  });

  it("ein unklares Urteil prüft neu, ohne die Arbeit zu wiederholen", () => {
    const s = startedPlan();
    s.work();
    s.review(answer([{}, {}, { verdict: "unclear", reason: "The device check is still open." }]));
    s.agents.reopenReview(s.run("check"));
    expect(s.data("data").status).toBe("done");
    expect(s.data("text").status).toBe("done");
    expect(s.data("text").rework).toBeUndefined();
    expect(s.startable()).toContain("check");
    expect(s.startable()).not.toContain("publish");
  });

  it("zwei Geräte kommen nach dem Abgleich zum selben Stand", () => {
    const s = reworkNeeded();
    const other = device("b");
    other.store.applyRemote(s.store.allRecords());
    const there = actions(other.agents, s.run);
    expect(there.decision()).toEqual(s.decision());

    s.agents.reopenReview(s.run("check"));
    expect(there.claim("publish")).toBe(false);
    other.store.applyRemote(s.store.allRecords());
    for (const id of ["data", "text", "side", "check", "publish"] as StepID[]) expect(there.data(id)).toEqual(s.data(id));
    expect(there.startable()).toEqual(["text"]);
    expect(planProgress(other.agents.plan(s.planID)!.data, other.agents.runs()).status).toBe("running");
  });

  it("ein pausiertes Projekt hält auch die Nacharbeit an", () => {
    const s = reworkNeeded();
    s.agents.reopenReview(s.run("check"));
    s.agents.updateProject(s.project.id, { status: "paused" });
    expect(s.claim("text")).toBe(false);
    s.agents.updateProject(s.project.id, { status: "active" });
    expect(s.claim("text")).toBe(true);
  });
});

describe("Angebot an den Menschen", () => {
  it("nennt genau die Läufe, die danach neu beginnen", () => {
    const s = reworkNeeded();
    expect(offered(s)).toEqual({ kind: "rework", steps: ["check", "text"] });
    s.agents.reopenReview(s.run("check"), stampOf(s));
    for (const id of ["text", "check"] as const) expect(s.data(id)).toMatchObject({ status: "queued", retryCount: 1 });
    for (const id of ["data", "side", "publish"] as const) expect(s.data(id).retryCount).toBeUndefined();
    expect(offered(s)).toBeUndefined();
  });

  it("bei unklarem oder fehlendem Urteil beginnt nur die Prüfung neu", () => {
    const unclear = startedPlan();
    unclear.work();
    unclear.review(answer([{}, {}, { verdict: "unclear", reason: "The device check is still open." }]));
    expect(offered(unclear)).toEqual({ kind: "again", steps: ["check"] });

    const bare = startedPlan();
    bare.work();
    bare.review("Everything looks good!");
    expect(bare.decision().state).toBe("manual");
    expect(offered(bare)).toEqual({ kind: "again", steps: ["check"] });
  });

  it("nennt den Grund, wenn ein Schritt nicht wiederholt werden darf, und bietet nach der Freigabe nichts an", () => {
    const wrote = reworkNeeded();
    wrote.end("text", { writeAttempt: "mail_send" });
    expect(offered(wrote)).toMatchObject({ kind: "rework", block: expect.stringContaining("mail_send") });

    const open = startedPlan();
    expect(offered(open)).toBeUndefined();
    open.work();
    open.review(MET);
    expect(offered(open)).toBeUndefined();
  });
});

/** Derselbe Plan, diesmal aus einem Auftrag an den Hauptagenten. */
function request(autoReview = false) {
  const t = team();
  const { agents, project } = t;
  if (autoReview) agents.updateProject(project.id, { autoReview, goal: "A report on three regions" });
  const runner = new TaskRunner({ backend: localBackend(agents), engine: () => { throw new Error("Unexpected model call."); } });
  const id = agents.createTask("Report on three regions", { projectID: project.id }).id;
  const parsed = parsePlan(JSON.stringify({ actions: [{ type: "plan_graph", title: "Report", nodes: [
    { id: "data", title: "Collect figures", agent: "Researcher", acceptance: ["Every figure names its source"] },
    { id: "text", title: "Write the report", agent: "Writer", acceptance: ["The report covers all three regions"] },
    { id: "check", title: "Final review", agent: "Reviewer", review: true, depends_on: ["data", "text"], acceptance: ["Figures and report agree"] },
  ] }] }));
  if (!parsed.ok) throw new Error(parsed.error);
  agents.apply(id, { type: "understand" });
  agents.apply(id, { type: "planned", plan: parsed.plan, decisions: Object.fromEntries(parsed.plan.actions.map((a) => [a.id, "propose" as const])), next: "proposal" });
  agents.apply(id, { type: "confirm" });
  const ids = agents.execute(id).data.delegatedRunIDs ?? [];
  const run = (step: StepID): string => ids.find((r) => agents.run(r)?.data.planNodeID === step) ?? "";
  return { ...t, id, run, runner, task: () => agents.task(id).data, ...actions(agents, run) };
}

describe("Nacharbeit am ursprünglichen Auftrag", () => {
  it("der Auftrag bleibt offen, nennt Schritt und Grund und endet erst nach einer neuen Prüfung", async () => {
    const s = request(true);
    s.work();
    s.review(REWORK_TEXT);
    expect(s.task()).toMatchObject({ state: "question", question: { text: expect.stringContaining("Write the report") } });
    expect(s.task().question?.text).toContain("The northern region is missing.");
    expect(s.task().question?.options).toContain("Request rework");
    expect(s.task().question?.options).not.toContain("Mark complete");
    await expect(s.runner.answer(s.id, "Mark complete")).rejects.toThrow("changed");

    await s.runner.answer(s.id, "Request rework");
    expect(s.task().state).toBe("delegated");
    expect(s.data("data").status).toBe("done");
    expect(s.data("text")).toMatchObject({ status: "queued", retryCount: 1 });

    s.finish("text", "The report now names all three regions.");
    s.review(MET);
    expect(s.task().question?.options).toContain("Mark complete");
    expect(s.task().question?.text).toContain("3 of 3 criteria met");
    await s.runner.answer(s.id, "Mark complete");
    expect(s.task().state).toBe("done");
    // Die Prüfung im Plan ersetzt die freiwillige Zielprüfung.
    expect(s.task().goalReview).toBeUndefined();
  });

  it("eine Antwort auf ein inzwischen geändertes Urteil löst keine Nacharbeit aus", async () => {
    const s = request();
    s.work();
    s.review(REWORK_TEXT);
    changeItems(s.store, s.run("check"), ([first, ...rest]) => [{ ...first!, reason: "Two figures still lack a source." }, ...rest]);

    await expect(s.runner.answer(s.id, "Request rework")).rejects.toThrow("changed");

    expect(s.data("text").status).toBe("done");
    expect(s.data("text").retryCount).toBeUndefined();
  });

  it("ohne Urteil entscheidet der Mensch und sieht, dass die unabhängige Bestätigung fehlt", () => {
    const s = request();
    s.work();
    s.review("Looks good to me.");
    expect(s.task().question?.text).toContain("Not independently confirmed");
    expect(s.task().question?.text).toContain("Does this meet the goal");
    expect(s.task().question?.options).toContain("Mark complete");
  });

  it("nach einem Schreibschritt nennt der Auftrag den Grund statt Nacharbeit anzubieten", () => {
    const s = request();
    s.end("text", { writeAttempt: "mail_send" });
    s.work();
    s.review(REWORK_TEXT);
    expect(s.task().question?.text).toContain("mail_send");
    expect(s.task().question?.options).not.toContain("Request rework");
    expect(s.task().question?.options).not.toContain("Mark complete");
  });
});
