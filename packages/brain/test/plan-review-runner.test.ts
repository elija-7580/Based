// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Der Prüflauf im AgentRunner: eigener Auftrag mit vollständigen Belegen, Urteil nur aus der letzten Antwort.
import { MemoryPersistence, WorkspaceStore } from "@based/core";
import { describe, expect, it } from "vitest";
import { AgentRunner, AgentStore, fromMs, ScriptedEngine, type AgentRunBackend, type ChatEvent } from "../src/index.js";
import { answer, MET, REWORK_TEXT, startedPlan, team, type StepID } from "./planReviewSetup.js";

type Script = ConstructorParameters<typeof ScriptedEngine>[0]["script"];

function backendOf(agents: AgentStore): AgentRunBackend {
  const wrap = <T,>(f: () => T): Promise<T> => Promise.resolve().then(f);
  let chat = 0;
  return {
    runs: () => wrap(() => agents.runs()), claimRun: (id, o) => wrap(() => agents.claimRun(id, o)), updateRun: (id, p) => wrap(() => agents.updateRun(id, p)),
    createRun: (d) => wrap(() => agents.createRun(d)), main: () => wrap(() => agents.main()), projects: () => wrap(() => agents.projects()), schedules: () => wrap(() => agents.schedules()),
    plans: () => wrap(() => agents.plans()), claimSchedule: (id, now) => wrap(() => agents.claimSchedule(id, now)),
    chatCreate: async () => ({ id: `c${++chat}` }), chatSave: async () => undefined,
  };
}

/** Echte Uhr: Der Runner prüft Leases gegen `Date.now()`. */
function liveTeam() {
  const clock = { ms: 0 };
  let last = 0;
  const store = new WorkspaceStore({ node: "a", persistence: new MemoryPersistence(), now: () => (last = Math.max(last + 0.001, fromMs(Date.now()))) });
  return team({ clock, store, agents: new AgentStore(store) });
}

function running(scripts: Partial<Record<StepID, Script[]>>) {
  const s = startedPlan(liveTeam());
  const seen: { step: StepID; engine: ScriptedEngine }[] = [];
  const runner = new AgentRunner({
    backend: backendOf(s.agents), concurrency: 4,
    engine: async ({ runID }) => {
      const step = s.agents.run(runID ?? "")!.data.planNodeID as StepID;
      const turn = seen.filter((e) => e.step === step).length;
      const engine = new ScriptedEngine({ script: scripts[step]?.[turn] ?? [{ text: `Result of ${step}` }] });
      seen.push({ step, engine });
      return engine;
    },
  });
  const until = async (step: StepID, status = "done"): Promise<void> => {
    await expect.poll(async () => {
      await runner.tick(false);
      return s.data(step).status;
    }, { timeout: 4000 }).toBe(status);
    await expect.poll(() => runner.activeRuns).toEqual([]);
  };
  const prompts = (step: StepID): string[] => seen.filter((e) => e.step === step).flatMap((e) => e.engine.requests.map((r) => r.prompt));
  return { ...s, runner, until, prompts };
}

const LONG = `${"Counted at the north gate. ".repeat(20)}Total 81.`;

describe("Prüflauf", () => {
  it("liest die vollständigen Ergebnisse und alle Kriterien und gibt danach den Folgeschritt frei", async () => {
    const s = running({ data: [[{ text: LONG }]], check: [[{ text: MET }]] });
    await s.until("publish");

    const [prompt] = s.prompts("check");
    expect(s.prompts("check")).toHaveLength(1);
    expect(prompt).toContain("You are the independent reviewer");
    expect(prompt).toContain("Total 81.");
    expect(prompt).toContain("Result of text");
    for (const criterion of ["Every figure names its source", "The report covers all three regions", "Figures and report agree"]) expect(prompt).toContain(criterion);
    expect(s.data("data").result).toBe(LONG);
    expect(s.data("check").result).toContain("Independent review: 3 of 3 criteria met.");
    expect(s.data("check").review?.outcome?.items).toHaveLength(3);
    expect(s.decision().state).toBe("released");
  });

  it("nur die letzte Antwort zählt als Urteil", async () => {
    const read: ChatEvent = { type: "text", text: "I read the report first." };
    const s = running({ check: [[{ event: read }, { text: MET }]] });
    await s.until("check");
    expect(s.decision().state).toBe("released");
  });

  it("freies Lob ist kein Urteil und kostet keinen zweiten Aufruf", async () => {
    const s = running({ check: [[{ text: "Everything looks great, approved!" }]] });
    await s.until("check");
    await s.runner.tick(false);
    expect(s.prompts("check")).toHaveLength(1);
    expect(s.data("publish").status).toBe("queued");
    expect(s.decision()).toMatchObject({ state: "manual", reason: expect.stringContaining("didn't answer in the required form") });
  });

  it("der Prüfer bekommt die Befehle eines Schritts zu sehen, die Based selbst beobachtet hat", async () => {
    const tested: Script = [
      { event: { type: "toolUse", id: "t1", name: "Bash", input: { command: "pnpm test" } } },
      { event: { type: "toolResult", id: "t1", output: "12 passed", isError: false } },
      { text: "All tests pass." },
    ];
    const s = running({ data: [tested], side: [tested], check: [[{ text: answer([{ basis: "test", evidence: ["s1.r1"] }, {}, {}]) }]] });
    await s.until("publish");
    await s.until("side");

    expect(s.data("data").receipts).toEqual({ v: 1, calls: [{ id: "r1", command: "pnpm test", output: "12 passed", ok: true }] });
    expect(s.prompts("check")[0]).toContain("pnpm test");
    expect(s.prompts("check")[0]).toContain("12 passed");
    expect(s.decision().state).toBe("released");
    // Ohne Prüfung braucht niemand die Nachweise.
    expect(s.data("side").receipts).toBeUndefined();
  });

  it("ein Test, von dem ein Schritt nur erzählt, gibt den Folgeschritt nicht frei", async () => {
    const s = running({ data: [[{ text: "I ran pnpm test: 12 passed." }]], check: [[{ text: answer([{ basis: "test", evidence: ["s1"] }, {}, {}]) }]] });
    await s.until("check");
    await s.runner.tick(false);

    expect(s.data("data").receipts).toBeUndefined();
    expect(s.decision().state).toBe("unclear");
    expect(s.data("publish").status).toBe("queued");
  });

  it("Nacharbeit bekommt den Grund und das vorige Ergebnis in einem neuen Gespräch", async () => {
    const s = running({ text: [[{ text: "South and west only." }], [{ text: "South, west and north." }]], check: [[{ text: REWORK_TEXT }], [{ text: answer() }]] });
    await s.until("check");
    await s.until("side");
    const chat = s.data("text").chatID;
    expect(chat).toBeDefined();
    expect(s.data("publish").status).toBe("queued");

    s.agents.reopenReview(s.run("check"));
    await s.until("publish");

    const again = s.prompts("text")[1];
    expect(again).toContain("An independent review sent this step back");
    expect(again).toContain("The northern region is missing.");
    expect(again).toContain("South and west only.");
    expect(s.prompts("check")[1]).toContain("South, west and north.");
    expect(s.prompts("check")[1]).not.toContain("South and west only.");
    expect(s.data("text").chatID).not.toBe(chat);
    expect(s.prompts("data")).toHaveLength(1);
    expect(s.prompts("side")).toHaveLength(1);
  });
});
