// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Belege der unabhängigen Prüfung (ADR 0020, #793/#918): Eine bloße Erfolgsaussage belegt keinen Test und keinen Code.
// Ein gespeichertes Urteil wird so streng gelesen wie die Antwort des Prüfers.
import { describe, expect, it } from "vitest";
import {
  briefText, recordedCalls, reviewPrompt, runsByID, type ReviewItem, type RunReceipt, type StoredChatEvent,
} from "../src/index.js";
import { answer, changeItems, changeRun, MET, startedPlan, type GivenVerdict } from "./planReviewSetup.js";

type Plan = ReturnType<typeof startedPlan>;

const COMMIT = "4f2a9c1d".repeat(5);
const NO_VERDICT = "The review ended without a verdict per criterion.";

const receipt = (patch: Partial<RunReceipt> = {}): RunReceipt => ({ id: "r1", command: "pnpm test", output: "Tests 12 passed", ok: true, ...patch });

/** Fertige Arbeit, deren erster Schritt Erfolg meldet. `calls` hat Based dabei beobachtet. */
function worked(calls: readonly RunReceipt[] = [receipt()]): Plan {
  const s = startedPlan();
  s.work();
  s.end("data", { status: "done", result: "All tests pass.", receipts: { v: 1, calls: [...calls] } });
  return s;
}

/** Nur das erste Kriterium unterscheidet sich, die anderen belegt der Text. */
function judged(s: Plan, first: GivenVerdict): Plan {
  s.review(answer([first, {}, {}]));
  return s;
}

describe("Beleg eines Urteils", () => {
  const TEST: GivenVerdict = { basis: "test", evidence: ["s1", "s1.r1"] };
  const CODE: GivenVerdict = { basis: "code", evidence: ["s1", "s1.r1"], commit: COMMIT };

  const unproven: { name: string; calls?: RunReceipt[]; given: GivenVerdict; reason: string }[] = [
    { name: "ein Test ohne genannten Befehl", given: { basis: "test" }, reason: "No command that Based recorded was cited." },
    { name: "ein Test, den der Schritt nur behauptet", calls: [], given: TEST, reason: "The cited evidence is not part of this review." },
    { name: "ein gescheiterter oder stummer Befehl", calls: [receipt({ ok: false })], given: TEST, reason: "The cited command failed or printed nothing." },
    { name: "ein Befehl vor der letzten Änderung", calls: [receipt({ changed: true })], given: TEST, reason: "Files changed after the cited command ran." },
    { name: "Code ohne Commit", given: { basis: "code", evidence: ["s1.r1"] }, reason: "No commit was cited." },
    { name: "ein Commit, den kein Befehl zeigt", given: CODE, reason: "The commit doesn't appear in the output" },
    { name: "ein gekürzter Commit", calls: [receipt({ output: COMMIT })], given: { ...CODE, commit: COMMIT.slice(0, 10) }, reason: "The commit doesn't appear in the output" },
    { name: "eine Seite, deren Fassung Based nicht kennt", given: { basis: "page" }, reason: "Based doesn't record which version of the page was reviewed." },
    { name: "ein Urteil ohne Art des Belegs", given: { basis: null }, reason: "The review doesn't say what kind of evidence it used." },
    { name: "ein Urteil ohne Beleg", given: { evidence: [] }, reason: "No usable evidence was cited." },
  ];

  it.each(unproven)("$name bleibt unklar und hält den Folgeschritt auf", ({ calls, given, reason }) => {
    const s = judged(worked(calls), given);

    const { state, items } = s.decision();
    expect(state).toBe("unclear");
    expect(items[0]).toMatchObject({ verdict: "unclear", reason: expect.stringContaining(reason) });
    expect(items.slice(1).map((i) => i.verdict)).toEqual(["met", "met"]);
    expect(s.claim("publish")).toBe(false);
  });

  it("ein aufgezeichneter Befehl belegt einen Test und steht im Bericht", () => {
    const s = judged(worked(), TEST);

    expect(s.decision().state).toBe("released");
    expect(s.data("check").result).toContain("ran “pnpm test”");
    expect(s.claim("publish")).toBe(true);
  });

  it("ein Befehl, dessen Ausgabe den vollständigen Commit zeigt, belegt Code", () => {
    const s = judged(worked([receipt({ command: "git rev-parse HEAD", output: COMMIT })]), CODE);

    expect(s.decision().state).toBe("released");
    expect(s.data("check").result).toContain(`commit ${COMMIT}`);
  });

  it("ein Text, den man selbst lesen kann, braucht keinen Befehl", () => {
    const s = startedPlan();
    s.work();
    s.review(MET);

    expect(s.decision().state).toBe("released");
  });
});

describe("Gespeichertes Urteil", () => {
  function released(): Plan {
    const s = startedPlan();
    s.work();
    s.end("data", { status: "done", receipts: { v: 1, calls: [receipt()] } });
    s.review(MET);
    expect(s.decision().state).toBe("released");
    return s;
  }

  const invalid: { name: string; change: (items: readonly ReviewItem[], s: Plan) => unknown[] }[] = [
    { name: "ein zweites, widersprechendes Urteil zum selben Kriterium", change: (items) => [...items, { ...items[0]!, verdict: "rework" }] },
    { name: "ein doppeltes statt eines fehlenden Kriteriums", change: (items) => [items[0]!, items[0]!, items[2]!] },
    { name: "ein zusätzliches unbekanntes Kriterium", change: (items) => [...items, { ...items[0]!, id: "unknown" }] },
    { name: "ein unbekanntes statt eines bekannten Kriteriums", change: (items) => [{ ...items[0]!, id: "unknown" }, ...items.slice(1)] },
    { name: "ein fehlendes Kriterium", change: (items) => items.slice(1) },
    { name: "ein leerer Grund", change: (items) => [{ ...items[0]!, reason: " " }, ...items.slice(1)] },
    { name: "ein unbekanntes Urteil", change: (items) => [{ ...items[0]!, verdict: "passed" }, ...items.slice(1)] },
    { name: "ein Beleg von außerhalb der Prüfung", change: (items, s) => [{ ...items[0]!, evidence: [s.run("side")] }, ...items.slice(1)] },
    { name: "ein Befehl aus einem nicht genannten Schritt", change: (items, s) => [{ ...items[0]!, calls: [{ runID: s.run("text"), id: "r1" }] }, ...items.slice(1)] },
  ];

  it.each(invalid)("$name ergibt kein Urteil", ({ change }) => {
    const s = released();

    changeItems(s.store, s.run("check"), (items) => change(items, s));

    expect(s.decision()).toMatchObject({ state: "manual", reason: NO_VERDICT, items: [] });
    expect(s.claim("publish")).toBe(false);
  });

  it("„erfüllt“ ohne Beleg oder mit einem Befehl, den es nicht gibt, gibt nichts frei", () => {
    const first: Partial<ReviewItem>[] = [{ evidence: [] }, { basis: "test" }];
    for (const patch of first) {
      const s = released();
      changeItems(s.store, s.run("check"), (items) => [{ ...items[0]!, ...patch }, ...items.slice(1)]);
      expect(s.decision().state).toBe("unclear");
      expect(s.claim("publish")).toBe(false);
    }
    const invented = released();
    changeItems(invented.store, invented.run("check"), (items) => [{ ...items[0]!, basis: "test", calls: [{ runID: invented.run("data"), id: "r9" }] }, ...items.slice(1)]);
    expect(invented.decision().items[0]?.reason).toContain("A cited command isn't on record.");
    expect(invented.claim("publish")).toBe(false);
  });

  it("gilt nicht mehr, wenn sich ein Nachweis oder der Prüfer ändert", () => {
    const proof = released();
    changeRun(proof.store, proof.run("data"), (d) => { d.receipts = { v: 1, calls: [receipt({ output: "Tests 11 passed, 1 failed" })] }; });
    expect(proof.decision().state).toBe("stale");
    expect(proof.claim("publish")).toBe(false);

    const reviewer = released();
    const other = reviewer.agents.createAgent({ name: "Second reviewer" }).id;
    changeRun(reviewer.store, reviewer.run("check"), (d) => { d.agentID = other; });
    expect(reviewer.decision().state).toBe("stale");
    expect(reviewer.claim("publish")).toBe(false);
  });

  it("gilt nicht als unabhängig, wenn der Prüfer später an einem geprüften Schritt mitarbeitet", () => {
    const s = released();

    s.agents.assign({ agentID: s.ids.reviewer }, "Recount the visitors", { parentID: s.run("data") });

    expect(s.decision()).toMatchObject({ state: "manual", reason: "The reviewer worked on a step it would have to check." });
    expect(s.claim("publish")).toBe(false);
  });
});

describe("Aufgezeichnete Befehle", () => {
  const use = (id: string, name: string, input: Record<string, unknown>): StoredChatEvent => ({ type: "toolUse", id, name, input }) as StoredChatEvent;
  const result = (id: string, output = "Done: 12 passed", isError = false): StoredChatEvent => ({ type: "toolResult", id, output, isError });
  const bash = (id: string, command: string, output?: string, isError?: boolean): StoredChatEvent[] => [use(id, "Bash", { command }), result(id, output, isError)];
  const edit = (id: string, isError = false): StoredChatEvent[] => [use(id, "Edit", { file_path: "a.ts" }), result(id, "Edited", isError)];

  it("stehen gleich da, egal welcher Agent sie ausgeführt hat", () => {
    const calls: [string, Record<string, unknown>][] = [
      ["Bash", { command: "pnpm test" }],
      ["Run the tests", { kind: "execute", rawInput: { command: "pnpm test" } }],
      ["Run the tests", { kind: "execute", rawInput: { command: ["pnpm", "test"] } }],
      ["mcp__based__device_run", { command: "pnpm test" }],
    ];
    for (const [name, input] of calls) {
      expect(recordedCalls([use("a", name, input), result("a")])).toEqual({ v: 1, calls: [{ id: "r1", command: "pnpm test", output: "Done: 12 passed", ok: true }] });
    }
  });

  it("entstehen nicht aus Text, offenen Aufrufen oder Werkzeugen, die keinen Befehl ausführen", () => {
    expect(recordedCalls([{ type: "text", text: "I ran pnpm test: 12 passed." }])).toBeUndefined();
    expect(recordedCalls([use("a", "Bash", { command: "pnpm test" })])).toBeUndefined();
    expect(recordedCalls([use("a", "mcp__based__search", { command: "pnpm test" }), result("a")])).toBeUndefined();
    expect(recordedCalls([use("a", "Bash", { description: "pnpm test" }), result("a")])).toBeUndefined();
  });

  it("mit Fehler oder ohne Ausgabe belegen nichts", () => {
    const calls = recordedCalls([...bash("a", "pnpm test", "1 failed", true), ...bash("b", "true", "  ")])?.calls;

    expect(calls?.map((c) => c.ok)).toEqual([false, false]);
  });

  it("vermerken eine spätere Dateiänderung, aber keine frühere und keine gescheiterte", () => {
    const changed = (events: StoredChatEvent[]) => recordedCalls(events)?.calls.map((c) => c.changed === true);

    expect(changed([...bash("a", "pnpm test"), ...edit("b")])).toEqual([true]);
    expect(changed([...edit("a"), ...bash("b", "pnpm test")])).toEqual([false]);
    expect(changed([...bash("a", "pnpm test"), ...edit("b", true)])).toEqual([false]);
    expect(changed([...bash("a", "pnpm test"), ...edit("b"), ...bash("c", "pnpm test")])).toEqual([true, false]);
    // Der Test begann vor dem Ende der Änderung: Er kann den alten Stand gesehen haben.
    expect(changed([use("a", "Edit", { file_path: "a.ts" }), use("b", "Bash", { command: "pnpm test" }), result("a"), result("b")])).toEqual([true]);
  });

  it("behalten die letzten acht und das Ende langer Ausgaben", () => {
    const long = `start ${"x".repeat(2000)} 12 passed`;
    const calls = recordedCalls(Array.from({ length: 10 }, (_, i) => bash(`c${i}`, `step ${i}`, long)).flat())?.calls;

    expect(calls?.map((c) => c.command)).toEqual(Array.from({ length: 8 }, (_, i) => `step ${i + 2}`));
    expect(calls?.map((c) => c.id)).toEqual(Array.from({ length: 8 }, (_, i) => `r${i + 1}`));
    expect(calls?.[0]?.cut).toBe(true);
    expect(calls?.[0]?.output).toHaveLength(1200);
    expect(calls?.[0]?.output.endsWith("12 passed")).toBe(true);
  });
});

describe("Auftrag des Prüfers", () => {
  const promptOf = (s: Plan): string => {
    const prompt = reviewPrompt(s.agents.run(s.run("check"))!, runsByID(s.agents.runs()));
    if ("problem" in prompt) throw new Error(prompt.problem);
    return briefText(prompt.brief);
  };

  it("zeigt Befehl, Ausgabe und Ausgang und sagt, was daran fehlt", () => {
    const prompt = promptOf(worked([receipt(), receipt({ id: "r2", command: "pnpm build", ok: false, cut: true, changed: true })]));

    expect(prompt).toContain(`{"id":"s1.r1","command":"pnpm test","ok":true,"output":"Tests 12 passed"}`);
    expect(prompt).toContain(`{"id":"s1.r2","command":"pnpm build","ok":false,"output":"Tests 12 passed","outputStartMissing":true,"filesChangedLater":true}`);
  });

  it("lässt bei langen Ergebnissen zuerst ältere Befehle weg, nie Ergebnistext", () => {
    const calls = Array.from({ length: 8 }, (_, i) => receipt({ id: `r${i + 1}`, command: "c".repeat(400), output: "o".repeat(1200) }));
    const s = startedPlan();
    for (const id of ["data", "text"] as const) s.end(id, { status: "done", result: "x".repeat(19_900), receipts: { v: 1, calls } });

    const prompt = promptOf(s);

    expect(prompt.split("x".repeat(19_900))).toHaveLength(3);
    for (const id of ["s1.r7", "s1.r8", "s2.r7", "s2.r8"]) expect(prompt).toContain(`"id":"${id}"`);
    expect(prompt).not.toContain(`"id":"s1.r1"`);
  });
});
