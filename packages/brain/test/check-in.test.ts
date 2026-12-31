// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Der Hauptagent meldet sich von selbst (agents/checkIn.ts).
import { MemoryPersistence, WorkspaceStore } from "@based/core";
import { describe, expect, it } from "vitest";
import {
  afterQuiet, AgentRunner, AgentStore, ChatStore, CHECK_IN_ID, checkInSettings, fromMs, hasRunRow, inHours, InboxStore, saysNothing, ScriptedEngine, toMs,
  type AgentRunBackend, type ChatRequest, type ScriptStep,
} from "../src/index.js";
import { WorkspaceTools } from "../src/tools.js";

const HOUR = 3_600_000;
const TZ = "Europe/Vienna";

function setup(script: (r: ChatRequest) => readonly ScriptStep[] = () => [{ text: "NOTHING" }]) {
  let ms = Date.UTC(2026, 11, 28, 8); // 09:00 in Wien
  const store = new WorkspaceStore({ node: "t", persistence: new MemoryPersistence(), now: () => fromMs((ms += 1)) });
  const agents = new AgentStore(store, () => ms), chats = new ChatStore(store), tools = new WorkspaceTools(store), inbox = new InboxStore(store, agents, () => ms);
  let mail = "1";
  agents.outside = () => mail;
  const a = async <T>(f: () => T) => f();
  const requests: ChatRequest[] = [];
  const backend: AgentRunBackend = {
    runs: () => a(() => agents.runs()), run: (id) => a(() => agents.run(id)), claimRun: (id, o) => a(() => agents.claimRun(id, o)), updateRun: (id, p) => a(() => agents.updateRun(id, p)),
    createRun: (d) => a(() => agents.createRun(d)), main: () => a(() => agents.main()), agents: () => a(() => agents.agents()), projects: () => a(() => agents.projects()),
    schedules: () => a(() => agents.schedules()), claimSchedule: () => a(() => false), fireDueSchedule: (id, n) => a(() => agents.fireDueSchedule(id, n)),
    chatCreate: (title) => a(() => chats.create({ title })), chatSave: (id, b, e) => a(() => chats.save(id, b, e)), chatLoad: (id) => a(() => chats.load(id)),
    contextPack: (id) => a(() => agents.contextPack(id)), conversation: () => a(() => agents.conversation()),
  };
  const runner = new AgentRunner({
    backend, now: () => ms, approvals: "wait",
    engine: ({ runID, policy }) => new ScriptedEngine({ script: (r) => { requests.push(r); return script(r); }, tools: tools.host(runID), policy }),
  });
  const cycle = async () => {
    await runner.tick();
    for (let i = 0; i < 200 && runner.activeRuns.length; i++) await new Promise((r) => setTimeout(r, 1));
  };
  return { store, agents, inbox, requests, cycle, pass: (d: number) => { ms += d; }, newMail: () => { mail += "x"; }, now: () => ms };
}

describe("Von selbst nachsehen", () => {
  it("aus, bis man es einschaltet; dann sieht er gleich nach", async () => {
    const t = setup();
    expect(checkInSettings(undefined)).toEqual({ enabled: false, everyHours: 3, from: 8, to: 20 });
    await t.cycle();
    expect(t.requests).toHaveLength(0);
    t.agents.setCheckIn({ enabled: true }, TZ);
    await t.cycle();
    expect(t.requests).toHaveLength(1);
    expect(t.agents.schedules()).toHaveLength(1);
    t.agents.setCheckIn({ enabled: false });
    t.newMail();
    t.pass(4 * HOUR);
    await t.cycle();
    expect(t.requests).toHaveLength(1);
  });

  it("andere Stunden gelten sofort, nicht erst am Morgen", async () => {
    const t = setup();
    t.pass(14 * HOUR); // 23:00
    t.agents.setCheckIn({ enabled: true }, TZ);
    await t.cycle();
    expect(t.requests).toHaveLength(0);
    t.agents.setCheckIn({ from: 0, to: 0 });
    await t.cycle();
    expect(t.requests).toHaveLength(1);
  });

  it("findet er nichts, steht nichts im Gespräch und nichts im Eingang", async () => {
    const t = setup();
    t.agents.setCheckIn({ enabled: true }, TZ);
    await t.cycle();
    expect(t.agents.runs()[0]!.data).toMatchObject({ status: "done", quiet: true, conversation: "main" });
    expect(t.agents.conversation()).toEqual([]);
    expect(t.inbox.sync().created).toEqual([]);
    // Er ist keine Routine unter den eigenen und legt keine Zeile unter „Runs“ an.
    expect(t.agents.snapshot()).toMatchObject({ schedules: [], checkIn: { id: CHECK_IN_ID } });
    expect(t.agents.runs().some(hasRunRow)).toBe(false);
  });

  it("braucht etwas den Nutzer, steht es im Gespräch und einmal im Eingang", async () => {
    const t = setup(() => [{ text: "Mara waits for your answer on the lease until 5 pm." }]);
    t.agents.setCheckIn({ enabled: true }, TZ);
    await t.cycle();
    expect(t.agents.conversation().map((e) => e.kind === "background" && e.run.data.result)).toEqual(["Mara waits for your answer on the lease until 5 pm."]);
    expect(t.inbox.sync().created.map((n) => n.data)).toMatchObject([{ kind: "ping", title: "Main agent", target: { type: "conversation", id: "main" } }]);
    expect(t.inbox.sync().created).toEqual([]);
  });

  it("ohne Neues fragt er kein Modell; Neues, ein neuer Tag und ein gescheiterter Blick zählen", async () => {
    let broken = false;
    const t = setup(() => broken ? [{ fail: "No network" }] : [{ text: "NOTHING" }]);
    t.agents.setCheckIn({ enabled: true }, TZ);
    await t.cycle();
    t.pass(3 * HOUR);
    await t.cycle();
    expect(t.requests).toHaveLength(1);
    t.newMail();
    broken = true;
    t.pass(3 * HOUR);
    await t.cycle();
    expect(t.requests).toHaveLength(2);
    broken = false;
    t.pass(3 * HOUR); // 18 Uhr: nichts Neues, aber der letzte Blick ist gescheitert
    await t.cycle();
    expect(t.requests).toHaveLength(3);
    t.pass(14 * HOUR);
    await t.cycle();
    expect(t.requests).toHaveLength(4);
  });

  it("nachts ist Ruhe", async () => {
    const t = setup();
    t.agents.setCheckIn({ enabled: true }, TZ);
    t.pass(12 * HOUR); // 21 Uhr
    t.newMail();
    await t.cycle();
    expect(t.requests).toHaveLength(0);
    const next = toMs(t.agents.schedules().find((s) => s.id === CHECK_IN_ID)!.data.nextAt!);
    expect(new Date(next).toISOString()).toBe("2026-12-29T07:00:00.000Z");
    expect(inHours({ from: 22, to: 6 }, Date.UTC(2026, 11, 28, 23), TZ)).toBe(true);
    expect(inHours({ from: 0, to: 0 }, t.now(), TZ)).toBe(true);
    expect(afterQuiet({ from: 8, to: 20 }, Date.UTC(2026, 11, 28, 9), TZ)).toBe(Date.UTC(2026, 11, 28, 9));
  });

  it("er ändert nichts und fragt nicht, auch wenn der Hauptagent frei arbeiten darf", async () => {
    const t = setup(() => [{ tool: "create_page", input: { title: "Made up" } }, { tool: "delete_forever", input: { id: "x" } }, { text: "NOTHING" }]);
    t.agents.saveMain((m) => { m.permissions.mode = "free"; });
    t.agents.setCheckIn({ enabled: true }, TZ);
    await t.cycle();
    expect(t.agents.runs()[0]!.data).toMatchObject({ status: "done", quiet: true });
    expect([...t.store.blocks.values()].some((b) => b.type === "page")).toBe(false);
  });

  it("er kennt das Gespräch, und die nächste Antwort weiß, was er geschrieben hat", async () => {
    const t = setup((r) => [{ text: r.prompt.startsWith("Nobody asked") ? "The lease is due today." : "Ok." }]);
    t.agents.say("I already answered Mara.");
    await t.cycle();
    t.agents.setCheckIn({ enabled: true }, TZ);
    await t.cycle();
    expect(JSON.stringify(t.requests[1]!.history)).toContain("already answered Mara");
    t.agents.say("Which lease?");
    await t.cycle();
    expect(JSON.stringify(t.requests[2]!.history)).toContain("You looked around on your own");
  });

  it("„NOTHING“ in jeder Schreibweise, aber kein Satz damit", () => {
    for (const s of ["NOTHING", "Nothing.", "**NOTHING**", " “nothing” ", ""]) expect(saysNothing(s)).toBe(true);
    expect(saysNothing("Nothing urgent, but Mara waits.")).toBe(false);
  });

  it("eine Routine kann ihr Ergebnis ins Gespräch schreiben", async () => {
    const t = setup(() => [{ text: "Two meetings today." }]);
    const s = t.agents.createSchedule("Morning briefing", "daily 07:00", "Brief me", { conversation: "main", timeZone: TZ });
    t.agents.fireRoutine(s.id, { kind: "manual" });
    await t.cycle();
    expect(t.agents.conversation().map((e) => e.kind === "background" && [e.run.data.title, e.run.data.result])).toEqual([["Morning briefing", "Two meetings today."]]);
    expect(t.inbox.sync().created.map((n) => n.data)).toMatchObject([{ kind: "routineFinished", target: { type: "conversation" } }]);
    t.agents.updateSchedule(s.id, { conversation: null });
    expect(t.agents.schedules()[0]!.data.conversation).toBeUndefined();
  });
});

it("checks a newly returned background result once, without reacting to its own silent checks", async () => {
  const t = setup();
  t.agents.setCheckIn({ enabled: true }, TZ);
  await t.cycle();
  t.agents.createRun({ kind: "subagent", agentID: "test", status: "done", title: "Check delivery", conversation: "main", result: "Waiting for a decision." });
  t.pass(3 * HOUR);
  await t.cycle();
  expect(t.requests).toHaveLength(2);
  t.pass(3 * HOUR);
  await t.cycle();
  expect(t.requests).toHaveLength(2);
});

it("keeps a team active after the lead finishes and checks its late result once", async () => {
  const t = setup();
  const lead = t.agents.createRun({ kind: "subagent", agentID: "lead", status: "done", title: "Check delivery", conversation: "main", squadID: "desk", result: "Delegated." });
  const handoff = { kind: "subagent", agentID: "reviewer", title: "Check date", squadID: "desk", squadPart: true, parentID: lead.id } as const;
  t.agents.setCheckIn({ enabled: true }, TZ);
  await t.cycle();
  expect(t.requests).toHaveLength(1);
  t.agents.createRun({ ...handoff, projectID: "other", status: "done", result: "Unrelated." });
  t.pass(3 * HOUR);
  await t.cycle();
  expect(t.requests).toHaveLength(1);
  const part = t.agents.createRun({ ...handoff, status: "needsYou" });
  const teamStatus = () => {
    const entry = t.agents.conversation().find(e => e.id === lead.id);
    return entry?.kind === "background" ? entry.team?.status : undefined;
  };
  expect(teamStatus()).toBe("needsYou");
  t.agents.updateRun(part.id, { status: "running" });
  expect(teamStatus()).toBe("running");
  t.agents.updateRun(part.id, { status: "done", result: "Delivery rescheduled." });
  expect(teamStatus()).toBe("done");
  t.pass(3 * HOUR);
  await t.cycle();
  expect(t.requests).toHaveLength(2);
  expect(JSON.stringify(t.requests[1]!.history)).toContain("Delivery rescheduled.");
  t.pass(3 * HOUR);
  await t.cycle();
  expect(t.requests).toHaveLength(2);
});

it("prevents a watcher from silently pinging the user or updating an external run in free mode", async () => {
  let id = "";
  const t = setup(() => [
    { tool: "notify_user", input: { body: "Wrong channel" } },
    { tool: "update_run", input: { id, status: "done", result: "Changed" } },
    { text: "NOTHING" },
  ]);
  t.agents.saveMain(m => { m.permissions.mode = "free"; m.permissions.rules = "allow based.*"; });
  id = t.agents.createRun({ kind: "subagent", external: true, agentID: "test", title: "Other", status: "running" }).id;
  t.agents.setCheckIn({ enabled: true }, TZ);
  await t.cycle();
  expect(t.requests).toHaveLength(1);
  expect(t.inbox.notifications()).toEqual([]);
  expect(t.agents.run(id)?.data.result).toBeUndefined();
});
