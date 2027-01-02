// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Unabhängige Prüfung am Server (ADR 0020): Startzusagen halten die Sperre auch für ältere Apps ein, und ein Gerät
// kann um Nacharbeit bitten, aber kein Ergebnis und kein Urteil des Servers überschreiben.
import { AgentStore, reviewDecision, runsByID, runStep, type ReviewVerdict, type RunData } from "@based/brain";
import { MemoryPersistence, WorkspaceStore } from "@based/core";
import { openNodeDatabase } from "@based/sync/node";
import { describe, expect, it } from "vitest";
import { RunClaims } from "../src/run-claims.js";
import { SyncService } from "../src/sync.js";

type StepID = "data" | "text" | "side" | "check" | "publish";

const verdicts = (second: ReviewVerdict): string => JSON.stringify({ criteria: [
  { id: "c1", verdict: "met", reason: "The counter log is cited.", evidence: ["s1"] },
  { id: "c2", verdict: second, reason: "Compared with all three regions.", evidence: ["s2"] },
] });

function startedPlan(agents: AgentStore) {
  const author = agents.createAgent({ name: "Author" }).id;
  const reviewer = agents.createAgent({ name: "Reviewer" }).id;
  const draft = agents.createPlan({ name: "Report", goal: "A report on three regions", nodes: [
    { id: "data", title: "Collect figures", agentID: author, acceptance: ["Every figure names its source"] },
    { id: "text", title: "Write the report", agentID: author, acceptance: ["The report covers all regions"] },
    { id: "side", title: "Archive sources", agentID: author, dependsOn: ["data"] },
    { id: "check", title: "Final review", agentID: reviewer, review: true, dependsOn: ["data", "text"] },
    { id: "publish", title: "Prepare the handout", agentID: author, dependsOn: ["check"] },
  ] });
  const plan = agents.startPlan(draft.id);
  const run = (id: StepID): string => plan.data.nodes.find((n) => n.id === id)!.runID!;
  const data = (id: StepID): RunData => agents.run(run(id))!.data;
  const finish = (id: StepID, result: string): void => { agents.updateRun(run(id), { status: "done", lease: null, result }); };
  const work = (): void => {
    finish("data", "41, 17 and 23 visitors. Source: counter log.");
    finish("text", "The report names the south and the west.");
  };
  const review = (second: ReviewVerdict): void => {
    expect(agents.claimRun(run("check"), "server")).toBe(true);
    agents.updateRun(run("check"), { status: "done", lease: null, result: "Reviewed.", reviewAnswer: verdicts(second) });
  };
  const decision = () => reviewDecision(agents.run(run("check"))!, runsByID(agents.runs()));
  return { run, data, finish, work, review, decision };
}

describe("Startzusage", () => {
  function claims() {
    const agents = new AgentStore(new WorkspaceStore({ node: "server", persistence: new MemoryPersistence() }));
    const plan = startedPlan(agents);
    const central = new RunClaims((id) => agents.run(id)?.data, () => Date.now(), () => false);
    const ask = (id: StepID, owner = "old-app") => central.claim({ run: plan.run(id), attempt: runStep(plan.data(id)), owner });
    return { ...plan, ask };
  }

  it("gibt die Prüfung erst nach allen geprüften Schritten und den Folgeschritt erst nach ihrem Urteil frei", () => {
    const s = claims();
    expect(s.ask("check")).toBe(false);
    expect(s.ask("publish")).toBe(false);

    s.work();
    expect(s.ask("check")).toBe(true);
    expect(s.ask("publish")).toBe(false);

    s.review("met");
    expect(s.decision().state).toBe("released");
    expect(s.ask("publish")).toBe(true);
  });

  it.each(["rework", "unclear"] as const)("hält den Folgeschritt bei „%s“ zurück, obwohl der Prüflauf fertig ist", (verdict) => {
    const s = claims();
    s.work();
    s.review(verdict);

    expect(s.data("check").status).toBe("done");
    expect(s.ask("publish")).toBe(false);
  });

  it("zieht die Freigabe zurück, wenn sich ein geprüftes Ergebnis danach ändert", () => {
    const s = claims();
    s.work();
    s.review("met");
    s.finish("text", "The report names only the south.");

    expect(s.decision().state).toBe("stale");
    expect(s.ask("publish")).toBe(false);
  });

  it("beurteilt gewöhnliche Abhängigkeiten weiterhin nicht: der Vorgänger kann erst auf dem Gerät fertig sein", () => {
    const s = claims();

    expect(s.ask("side")).toBe(true);
  });
});

describe("Abgleich mit einem Gerät", () => {
  function open() {
    const db = openNodeDatabase(":memory:");
    const sync = new SyncService(db, { executesTasks: true });
    const plan = startedPlan(new AgentStore(sync.store));
    /** Ein Gerät mit dem jetzigen Stand. Zurück kommen die Läufe, die `change` dort geändert hat. */
    const onDevice = (change: (agents: AgentStore) => void) => {
      const store = new WorkspaceStore({ node: "phone", persistence: new MemoryPersistence() });
      store.applyRemote(sync.store.allRecords());
      const agents = new AgentStore(store);
      const before = new Map(agents.runs().map((r) => [r.id, JSON.stringify(r.data)]));
      change(agents);
      const changed = new Set(agents.runs().filter((r) => JSON.stringify(r.data) !== before.get(r.id)).map((r) => r.id));
      return store.allRecords().filter((r) => r.kind === "block" && changed.has(r.data.id));
    };
    const push = (records: ReturnType<typeof onDevice>): void => { sync.push({ records }); };
    return { ...plan, agents: new AgentStore(sync.store), onDevice, push, close: () => { sync.close(); db.close(); } };
  }

  it("eine Bitte um Nacharbeit öffnet nur den bemängelten Zweig, doppelt gesendet nur einmal", () => {
    const s = open();
    try {
      s.work();
      s.review("rework");
      const request = s.onDevice((agents) => agents.reopenReview(s.run("check")));
      expect(request.length).toBeGreaterThan(0);

      s.push(request);

      expect(s.data("text")).toMatchObject({ status: "queued", retryCount: 1 });
      expect(s.data("text").rework?.notes[0]?.reason).toBe("Compared with all three regions.");
      expect(s.data("check")).toMatchObject({ status: "queued", retryCount: 1 });
      expect(s.data("check").review?.outcome).toBeUndefined();
      expect(s.data("data")).toMatchObject({ status: "done" });
      expect(s.data("data").retryCount ?? 0).toBe(0);
      expect(s.agents.claimRun(s.run("publish"), "server")).toBe(false);

      // Der Server arbeitet schon, als dieselbe Bitte noch einmal ankommt.
      expect(s.agents.claimRun(s.run("text"), "server")).toBe(true);
      s.push(request);
      expect(s.data("text")).toMatchObject({ status: "running", retryCount: 1 });
      expect(s.data("check")).toMatchObject({ status: "queued", retryCount: 1 });
    } finally { s.close(); }
  });

  it("ein Gerät überschreibt weder ein geprüftes Ergebnis noch das Urteil", () => {
    const s = open();
    try {
      s.work();
      s.review("rework");
      const text = s.data("text");
      const check = s.data("check");
      const forged = s.onDevice((agents) => {
        agents.updateRun(s.run("check"), { status: "done", result: "All fine.", reviewAnswer: verdicts("met") });
        agents.updateRun(s.run("text"), { result: "Something else." });
      });
      expect(forged).toHaveLength(2);

      s.push(forged);

      expect(s.data("text")).toEqual(text);
      expect(s.data("check")).toEqual(check);
      expect(s.decision().state).toBe("rework");
      expect(s.agents.claimRun(s.run("publish"), "server")).toBe(false);
    } finally { s.close(); }
  });

  it("eine Bitte zu einem inzwischen bestätigten Stand ändert nichts", () => {
    const s = open();
    try {
      s.work();
      s.review("rework");
      const late = s.onDevice((agents) => agents.reopenReview(s.run("check")));
      s.push(late);
      s.finish("text", "The report names the south, the west and the north.");
      s.review("met");

      s.push(late);

      expect(s.decision().state).toBe("released");
      expect(s.data("text").status).toBe("done");
    } finally { s.close(); }
  });
});
