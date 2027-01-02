// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Unabhängige Prüfung am Server (ADR 0020): Startzusagen halten die Sperre auch für ältere Apps ein, und ein Gerät
// kann um Nacharbeit bitten, aber kein Ergebnis und kein Urteil des Servers überschreiben.
import { AgentStore, reviewDecision, RUN_TYPE, runsByID, runStep, updateRecord, type ReviewVerdict, type RunData } from "@based/brain";
import { MemoryPersistence, WorkspaceStore } from "@based/core";
import { openNodeDatabase } from "@based/sync/node";
import { describe, expect, it } from "vitest";
import { RunClaims } from "../src/run-claims.js";
import { SyncService } from "../src/sync.js";

type StepID = "data" | "text" | "side" | "check" | "publish";

const verdicts = (second: ReviewVerdict): string => JSON.stringify({ criteria: [
  { id: "c1", verdict: "met", reason: "The counter log is cited.", evidence: ["s1"], basis: "text" },
  { id: "c2", verdict: second, reason: "Compared with all three regions.", evidence: ["s2"], basis: "text" },
] });

function startedPlan(agents: AgentStore, review = true) {
  const author = agents.createAgent({ name: "Author" }).id;
  const reviewer = agents.createAgent({ name: "Reviewer" }).id;
  const draft = agents.createPlan({ name: "Report", goal: "A report on three regions", nodes: [
    { id: "data", title: "Collect figures", agentID: author, acceptance: ["Every figure names its source"] },
    { id: "text", title: "Write the report", agentID: author, acceptance: ["The report covers all regions"] },
    { id: "side", title: "Archive sources", agentID: author, dependsOn: ["data"] },
    { id: "check", title: "Final review", agentID: reviewer, ...(review ? { review } : {}), dependsOn: ["data", "text"] },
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
  const judge = (second: ReviewVerdict): void => {
    expect(agents.claimRun(run("check"), "server")).toBe(true);
    agents.updateRun(run("check"), { status: "done", lease: null, result: "Reviewed.", reviewAnswer: verdicts(second) });
  };
  const decision = () => reviewDecision(agents.run(run("check"))!, runsByID(agents.runs()));
  return { run, data, finish, work, review: judge, decision };
}

const central = (agents: AgentStore) => new RunClaims((id) => agents.run(id)?.data, () => Date.now(), () => false, undefined, agents);

describe("Startzusage", () => {
  function claims() {
    const agents = new AgentStore(new WorkspaceStore({ node: "server", persistence: new MemoryPersistence() }));
    const plan = startedPlan(agents);
    const shared = central(agents);
    const ask = (id: StepID, owner = "old-app") => shared.claim({ run: plan.run(id), attempt: runStep(plan.data(id)), owner });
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

describe("Startzusage für Läufe einer älteren App", () => {
  /**
   * So startet eine ältere App denselben Plan: Läufe mit denselben Kennungen, aber ohne Prüfauftrag, Vermerk und
   * Sperreinträge. Der Server kennt nur, was sie in `steps` schon abgeglichen hat.
   */
  function oldApp(steps: readonly StepID[], review = true) {
    const source = new AgentStore(new WorkspaceStore({ node: "app", persistence: new MemoryPersistence() }));
    const plan = startedPlan(source, review);
    const gates = new Set(source.runs().flatMap((r) => r.data.dependsOn ?? []).filter((id) => !source.run(id)));
    const store = new WorkspaceStore({ node: "server", persistence: new MemoryPersistence() });
    const keep = new Set(steps.map(plan.run));
    store.applyRemote(source.store.allRecords().filter((r) => r.kind !== "block" || !source.run(r.data.id) || keep.has(r.data.id)));
    store.transact("Old app", (tx) => {
      for (const id of keep) updateRecord<RunData>(tx, RUN_TYPE, id, (d) => {
        delete d.review;
        delete d.reviewed;
        if (d.dependsOn) d.dependsOn = d.dependsOn.filter((dep) => !gates.has(dep));
      });
    });
    const agents = new AgentStore(store);
    const shared = central(agents);
    const ask = (id: StepID) => shared.claim({ run: plan.run(id), attempt: "0.0", owner: "old-app" });
    const finish = (...ids: StepID[]): void => { for (const id of ids) agents.updateRun(plan.run(id), { status: "done", lease: null, result: "41, 17 and 23 visitors." }); };
    return { agents, run: plan.run, ask, finish };
  }

  it("verweigert Prüfung und Folgeschritt, auch wenn alle Vorgänger fertig sind", () => {
    const s = oldApp(["data", "text", "side", "check", "publish"]);
    s.finish("data", "text");

    expect(s.ask("check")).toBe(false);
    s.finish("check");
    expect(s.ask("publish")).toBe(false);
    // Dieselbe Entscheidung wie im Store des Servers.
    expect(s.agents.claimRun(s.run("publish"), "server")).toBe(false);
  });

  it("verweigert den Folgeschritt, solange der Prüflauf fehlt", () => {
    const s = oldApp(["data", "text", "side", "publish"]);
    s.finish("data", "text");

    expect(s.agents.run(s.run("check"))).toBeUndefined();
    expect(s.ask("publish")).toBe(false);
  });

  it("verweigert einen Schritt mit Prüfpflicht, dessen Lauf der Server noch gar nicht kennt", () => {
    const s = oldApp([]);

    expect(s.ask("check")).toBe(false);
    expect(s.ask("publish")).toBe(false);
  });

  it("lässt Schritte ohne Prüfpflicht beginnen, bekannt oder noch nicht abgeglichen", () => {
    const known = oldApp(["data", "text", "side", "check", "publish"]);
    const unknown = oldApp([]);

    for (const s of [known, unknown]) for (const id of ["data", "text", "side"] as const) expect(s.ask(id)).toBe(true);
  });

  it("lässt einen Plan ohne Prüfung unverändert beginnen", () => {
    const s = oldApp(["data", "text", "side", "check", "publish"], false);

    // Der Vorgänger ist vielleicht erst auf dem fragenden Gerät fertig.
    for (const id of ["data", "check", "publish"] as const) expect(s.ask(id)).toBe(true);
  });

  it("hält einen Folgeschritt auf, der seine Prüfung verschweigt, selbst nach bestandener Prüfung", () => {
    const agents = new AgentStore(new WorkspaceStore({ node: "server", persistence: new MemoryPersistence() }));
    const plan = startedPlan(agents);
    plan.work();
    plan.review("met");
    agents.store.transact("Old app", (tx) => updateRecord<RunData>(tx, RUN_TYPE, plan.run("publish"), (d) => { d.dependsOn = []; }));

    expect(central(agents).claim({ run: plan.run("publish"), attempt: "0.0", owner: "old-app" })).toBe(false);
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

  const untouched = (s: ReturnType<typeof open>, ...ids: StepID[]): void => {
    for (const id of ids) expect([id, s.data(id).status, s.data(id).retryCount ?? 0]).toEqual([id, "done", 0]);
  };
  const reopen = (s: ReturnType<typeof open>) => s.onDevice((agents) => agents.reopenReview(s.run("check")));

  it("eine Bitte zu einem inzwischen geänderten Beleg startet nichts, eine neue Bitte schon", () => {
    const s = open();
    try {
      s.work();
      s.review("rework");
      const late = reopen(s);
      s.finish("text", "The report names the south, the west and the north.");
      expect(s.decision().state).toBe("stale");

      s.push(late);
      untouched(s, "data", "text", "check");
      expect(s.agents.claimRun(s.run("publish"), "server")).toBe(false);

      s.push(reopen(s));
      untouched(s, "data", "text");
      expect(s.data("check")).toMatchObject({ status: "queued", retryCount: 1 });
    } finally { s.close(); }
  });

  it("eine Bitte zu einem Zweig startet keinen anderen, den das Urteil inzwischen bemängelt", () => {
    const s = open();
    try {
      s.work();
      s.review("rework");
      const late = reopen(s);
      s.agents.store.transact("Other verdict", (tx) => updateRecord<RunData>(tx, RUN_TYPE, s.run("check"), (d) => {
        const [first, second] = d.review?.outcome?.items ?? [];
        if (first && second) [first.verdict, second.verdict] = [second.verdict, first.verdict];
      }));
      expect(s.decision()).toMatchObject({ state: "rework", steps: [s.run("data")] });

      s.push(late);

      untouched(s, "data", "text", "check");
    } finally { s.close(); }
  });

  it("ohne Angabe, welchen Stand der Mensch gesehen hat, beginnt nichts neu", () => {
    const s = open();
    try {
      s.work();
      s.review("rework");

      s.push(s.onDevice((agents) => {
        agents.reopenReview(s.run("check"));
        agents.store.transact("Old app", (tx) => {
          for (const id of ["text", "check"] as const) updateRecord<RunData>(tx, RUN_TYPE, s.run(id), (d) => { delete d.reopened; });
        });
      }));

      untouched(s, "data", "text", "check");
      expect(s.decision().state).toBe("rework");
    } finally { s.close(); }
  });

  it("eine veraltete Bitte wiederholt auch keinen gescheiterten Folgeschritt", () => {
    const s = open();
    try {
      s.work();
      s.review("met");
      expect(s.agents.claimRun(s.run("publish"), "server")).toBe(true);
      s.agents.updateRun(s.run("publish"), { status: "failed", lease: null, result: "The printer is offline." });
      s.finish("text", "The report names the south only.");
      const late = reopen(s);
      expect(late).toHaveLength(2);
      s.finish("text", "The report names the south and the north.");

      s.push(late);
      untouched(s, "data", "text", "check");
      expect(s.data("publish")).toMatchObject({ status: "failed", result: "The printer is offline." });
      expect(s.data("publish").retryCount ?? 0).toBe(0);

      s.push(reopen(s));
      for (const id of ["check", "publish"] as const) expect(s.data(id)).toMatchObject({ status: "queued", retryCount: 1 });
      untouched(s, "data", "text");
    } finally { s.close(); }
  });

  it("eine gescheiterte Prüfung lässt sich vom Gerät aus noch einmal starten", () => {
    const s = open();
    try {
      s.work();
      expect(s.agents.claimRun(s.run("check"), "server")).toBe(true);
      s.agents.updateRun(s.run("check"), { status: "failed", lease: null, result: "The provider is offline." });

      s.push(s.onDevice((agents) => { agents.restartRun(s.run("check")); }));

      expect(s.data("check")).toMatchObject({ status: "queued", retryCount: 1 });
      untouched(s, "data", "text");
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
