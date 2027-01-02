// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Squads (Elija 11.12.2026): eigene Agenten, Squads, Aufgaben zuweisen, Weitergabe durch die Leitung, Werkzeuge.
import { briefText, EMPTY } from "../src/index.js";
import { MemoryPersistence, WorkspaceStore } from "@based/core";
import { describe, expect, it } from "vitest";
import {
  AGENT_TYPE, AgentRunner, AgentStore, agentSystem, assignmentTitle, findAgent, fromMs, getRecord, MAIN_AGENT_ID, ScriptedEngine, SQUAD_TYPE, squadLeadSystem, SUBAGENT_SYSTEM,
  type AgentRunBackend, type SquadData,
} from "../src/index.js";
import { SQUAD_HANDOFFS_MAX, WorkspaceTools } from "../src/tools.js";

async function setup() {
  let t = fromMs(Date.UTC(2026, 11, 11, 8));
  const store = new WorkspaceStore({ node: "t", persistence: new MemoryPersistence(), now: () => (t += 1) });
  return { store, agents: new AgentStore(store) };
}

describe("eigene Agenten", () => {
  it("anlegen, ändern, entfernen; der Hauptagent bleibt außen vor", async () => {
    const { agents } = await setup();
    const a = agents.createAgent({ name: "  Researcher ", role: "finds and checks sources", instructions: "Cite every source.", model: "anthropic:claude-sonnet-5-5" });
    expect(a.name).toBe("Researcher");
    expect(a.data).toMatchObject({ v: 1, kind: "agent", role: "finds and checks sources", instructions: "Cite every source.", model: "anthropic:claude-sonnet-5-5" });
    agents.saveMain((d) => { d.monthlyBudgetEUR = 5; });
    expect(agents.agents().map((x) => x.name)).toEqual(["Researcher"]);
    expect(agents.updateAgent(a.id, { role: "", name: "Scout" })).toMatchObject({ name: "Scout" });
    expect(agents.agents()[0]!.data.role).toBeUndefined();
    expect(agents.agents()[0]!.data.instructions).toBe("Cite every source.");
    expect(() => agents.createAgent({ name: "  " })).toThrow("Give the agent a name.");
    expect(() => agents.updateAgent(MAIN_AGENT_ID, { name: "x" })).toThrow();
    expect(() => agents.deleteAgent(MAIN_AGENT_ID)).toThrow();
    agents.deleteAgent(a.id);
    expect(agents.agents()).toEqual([]);
    expect(agents.snapshot().agents).toEqual([]);
  });

  it("unbekannte Felder eines Agenten bleiben beim Ändern erhalten (ADR 0002)", async () => {
    const { store, agents } = await setup();
    const a = agents.createAgent({ name: "Writer" });
    store.transact("fremd", (tx) => tx.update(a.id, (b) => { (b.props as Record<string, Record<string, unknown>>).agent!.future = { x: 1 }; }), { undoable: false });
    agents.updateAgent(a.id, { role: "writes" });
    expect(getRecord<Record<string, unknown>>(store, AGENT_TYPE, a.id)!.data.future).toEqual({ x: 1 });
  });
});

describe("Squads", () => {
  it("anlegen mit Leitung und Mitgliedern; Leitung steht nie doppelt, Unbekannte fallen weg", async () => {
    const { agents } = await setup();
    const r = agents.createAgent({ name: "Researcher", role: "finds sources" }), w = agents.createAgent({ name: "Writer" });
    const q = agents.createSquad({ name: "Launch", leaderID: r.id, memberIDs: [r.id, w.id, w.id, "gone"], instructions: "Short updates." });
    expect(q.data).toMatchObject({ v: 1, leaderID: r.id, memberIDs: [w.id], instructions: "Short updates." });
    expect(agents.updateSquad(q.id, { leaderID: w.id }).data).toMatchObject({ leaderID: w.id, memberIDs: [] });
    expect(() => agents.updateSquad(q.id, { leaderID: "gone" })).toThrow("Pick a lead that still exists.");
    expect(() => agents.createSquad({ name: "", leaderID: MAIN_AGENT_ID, memberIDs: [] })).toThrow("Give the squad a name.");
    expect(agents.snapshot().squads!.map((x) => x.name)).toEqual(["Launch"]);
  });

  it("saveTeam: neue Agenten und Squad in einem Schritt, ⌘Z nimmt beides zurück; Fehler schreiben nichts", async () => {
    const { store, agents } = await setup();
    const w = agents.createAgent({ name: "Writer" });
    const out = agents.saveTeam({ newAgents: [{ key: "new:1", input: { name: " Scout ", role: "finds sources" } }],
      squads: [{ patch: { name: "Launch", leaderID: "new:1", memberIDs: [w.id, "new:1", "gone"], instructions: "Short." } }] });
    expect(agents.agents().map((a) => a.name)).toEqual(["Scout", "Writer"]);
    expect(agents.squads()[0]).toMatchObject({ id: out.squadIDs[0], name: "Launch", data: { leaderID: out.agentIDs[0], memberIDs: [w.id], instructions: "Short." } });
    store.undo();
    expect(agents.squads()).toEqual([]);
    expect(agents.agents().map((a) => a.name)).toEqual(["Writer"]);
    expect(() => agents.saveTeam({ newAgents: [{ key: "k", input: { name: "Extra" } }], squads: [{ patch: { name: " " } }] })).toThrow("Give the squad a name.");
    expect(() => agents.saveTeam({ newAgents: [{ key: "k", input: { name: "" } }], squads: [] })).toThrow("Give the agent a name.");
    expect(() => agents.saveTeam({ squads: [{ id: "gone", patch: {} }] })).toThrow("no longer exists");
    expect(agents.agents()).toHaveLength(1);
    const a = agents.createSquad({ name: "A", leaderID: MAIN_AGENT_ID, memberIDs: [w.id] }), b = agents.createSquad({ name: "B", leaderID: MAIN_AGENT_ID, memberIDs: [] });
    agents.saveTeam({ squads: [{ id: a.id, patch: { memberIDs: [] } }, { id: b.id, patch: { memberIDs: [w.id] } }] });
    expect(agents.squads().map((q) => [q.name, q.data.memberIDs])).toEqual([["A", []], ["B", [w.id]]]);
    store.undo();
    expect(agents.squads().map((q) => [q.name, q.data.memberIDs])).toEqual([["A", [w.id]], ["B", []]]);
  });

  it("entfernter Agent: fällt aus dem Squad, geleitete Squads übernimmt der Hauptagent", async () => {
    const { store, agents } = await setup();
    const r = agents.createAgent({ name: "Researcher" }), w = agents.createAgent({ name: "Writer" });
    const q = agents.createSquad({ name: "Launch", leaderID: r.id, memberIDs: [w.id] });
    agents.deleteAgent(r.id);
    expect(getRecord<SquadData>(store, SQUAD_TYPE, q.id)!.data).toMatchObject({ leaderID: MAIN_AGENT_ID, memberIDs: [w.id] });
    agents.deleteAgent(w.id);
    expect(agents.squads()[0]!.data.memberIDs).toEqual([]);
    agents.deleteSquad(q.id);
    expect(agents.squads()).toEqual([]);
  });
});

describe("Aufgaben zuweisen", () => {
  it("an einen Agenten: wartender Lauf mit Rolle, Modell und Projekt", async () => {
    const { agents } = await setup();
    const a = agents.createAgent({ name: "Researcher", role: "finds and checks sources", instructions: "Cite every source.", model: "m1" });
    const p = agents.createProject("Publit");
    const run = agents.assign({ agentID: a.id }, "Compare three note apps\nwith prices", { projectID: p.id });
    expect(run.data).toMatchObject({ kind: "subagent", status: "queued", agentID: a.id, title: "Compare three note apps", instructions: "Compare three note apps\nwith prices", model: "m1", projectID: p.id });
    expect(run.data.system).toBe("You are Researcher, finds and checks sources.\nCite every source.");
    // Hauptagent ohne Angaben: kein System-Text
    expect(agents.assign({ agentID: MAIN_AGENT_ID }, "Tidy the inbox").data.system).toBeUndefined();
    expect(() => agents.assign({ agentID: a.id }, "  ")).toThrow("Say what should be done.");
    expect(() => agents.assign({ agentID: "gone" }, "x")).toThrow("This agent no longer exists.");
    expect(() => agents.assign({ agentID: a.id }, "x", { projectID: "gone" })).toThrow("This project no longer exists.");
  });

  it("an einen Squad: Lauf der Leitung mit Mitgliederliste und eigener Lauf-ID für die Weitergabe", async () => {
    const { agents } = await setup();
    const r = agents.createAgent({ name: "Researcher", role: "finds sources" }), w = agents.createAgent({ name: "Writer", role: "writes the page" });
    const q = agents.createSquad({ name: "Launch", leaderID: r.id, memberIDs: [w.id, MAIN_AGENT_ID], instructions: "Short updates." });
    const run = agents.assign({ squadID: q.id }, "Write a launch post");
    expect(run.data).toMatchObject({ agentID: r.id, squadID: q.id, status: "queued" });
    const sys = run.data.system!;
    expect(sys).toContain("You are Researcher, finds sources.");
    expect(sys).toContain("You lead the squad “Launch”");
    expect(sys).toContain(`parent_run: ${run.id}`);
    expect(sys).toContain("- Writer — writes the page");
    expect(sys).toContain("- Main agent");
    expect(sys).not.toContain("- Researcher");
    expect(sys).toContain("How this squad works:\nShort updates.");
    expect(() => agents.assign({ squadID: "gone" }, "x")).toThrow("This squad no longer exists.");
  });

  it("Texte: leerer Squad, lange Titel, Agent nach Name", async () => {
    expect(briefText(squadLeadSystem({ squadID: "s1", squad: "Solo", lead: EMPTY, members: [], runID: "r1" }))).toContain("no other members yet");
    expect(briefText(agentSystem("main", "Main agent", undefined))).toBe("");
    expect(briefText(agentSystem("a1", "Scout", {}))).toBe("You are Scout.");
    expect(assignmentTitle("x".repeat(200))).toHaveLength(80);
    const { agents } = await setup();
    const a = agents.createAgent({ name: "Researcher" });
    expect(findAgent(agents.agents(), "researcher")?.id).toBe(a.id);
    expect(findAgent(agents.agents(), a.id)?.id).toBe(a.id);
    expect(findAgent(agents.agents(), "nobody")).toBeUndefined();
  });
});

describe("Werkzeuge list_team, assign_task, delegate_task", () => {
  it("Leitung gibt weiter: der neue Lauf hängt am Lauf der Leitung und trägt Squad und Projekt", async () => {
    const { store, agents } = await setup();
    const w = agents.createAgent({ name: "Writer", role: "writes the page" });
    const q = agents.createSquad({ name: "Launch", leaderID: MAIN_AGENT_ID, memberIDs: [w.id] });
    const p = agents.createProject("Publit");
    const lead = agents.assign({ squadID: q.id }, "Write a launch post", { projectID: p.id });
    const tools = new WorkspaceTools(store, { groups: ["team"] });
    for (const n of ["assign_task", "delegate_task", "list_team"]) expect(tools.host().specs.map((s) => s.name)).toContain(n);
    const list = tools.callSync("list_team", {} as never);
    expect(list.text).toContain("- Writer — writes the page");
    expect(list.text).toContain("- Launch");
    expect(list.text).toContain("lead: Main agent · members: Writer");
    const res = tools.callSync("delegate_task", { agent: "writer", task: "Draft the post from the notes on page X", parent_run: lead.id } as never);
    expect(res.isError).toBeFalsy();
    const sub = agents.runs().find((r) => r.data.parentID === lead.id)!;
    expect(sub.data).toMatchObject({ agentID: w.id, squadID: q.id, projectID: p.id, status: "queued", system: "You are Writer, writes the page." });
    // ohne parent_run: läuft genau eine Leitung, hängt die Weitergabe an ihr
    agents.updateRun(lead.id, { status: "running" });
    tools.callSync("delegate_task", { agent: "Writer", task: "Second part" } as never);
    expect(agents.runs().find((r) => r.data.title === "Second part")!.data).toMatchObject({ parentID: lead.id, squadID: q.id });
    agents.updateRun(lead.id, { status: "done" });
    tools.callSync("delegate_task", { agent: "Writer", task: "Third part" } as never);
    expect(agents.runs().find((r) => r.data.title === "Third part")!.data.parentID).toBeUndefined();
    expect((tools.callSync("delegate_task", { agent: "nobody", task: "x" } as never)).text).toContain("No agent named “nobody”. Agents: Main agent, Writer");
    expect((tools.callSync("delegate_task", { agent: "Writer", task: "x", parent_run: "nope" } as never)).isError).toBe(true);
    expect(tools.isWrite("delegate_task")).toBe(false);
    expect(tools.isWrite("assign_task")).toBe(true);
    expect(tools.isWrite("list_team")).toBe(false);
  });

  // Abnahme 22. 12. 2026: Auf dem Server fehlte die Gruppe „team“; die Leitung bekam „Unknown tool delegate_task“,
  // meldete aber „done“. Im Lauf (host(runID)) verteilt nur die Leitung, und immer an ihrem eigenen Lauf.
  it("im Lauf: nur die laufende Leitung verteilt, parent_run ist immer ihr eigener Lauf, mit Obergrenze", async () => {
    const { store, agents } = await setup();
    const w = agents.createAgent({ name: "Writer" });
    const q = agents.createSquad({ name: "Launch", leaderID: MAIN_AGENT_ID, memberIDs: [w.id] });
    const lead = agents.assign({ squadID: q.id }, "Write a launch post");
    const other = agents.assign({ squadID: q.id }, "Another squad task");
    const solo = agents.assign({ agentID: w.id }, "Just a single task");
    const tools = new WorkspaceTools(store, { groups: ["pages", "team"] });
    for (const r of [lead, other, solo]) agents.updateRun(r.id, { status: "running" });
    const asLead = tools.host(lead.id);
    expect(asLead.specs.map((x) => x.name)).toContain("delegate_task");
    // Das Modell nennt einen fremden Lauf oder keinen: die Weitergabe hängt trotzdem an der eigenen Leitung.
    expect((await asLead.call("delegate_task", { agent: "Writer", task: "Part one", parent_run: other.id })).isError).toBeFalsy();
    expect((await asLead.call("delegate_task", { agent: "Writer", task: "Part two" })).isError).toBeFalsy();
    const parts = agents.runs().filter((r) => r.data.parentID === lead.id);
    expect(parts.map((r) => r.data.title).sort()).toEqual(["Part one", "Part two"]);
    expect(agents.runs().filter((r) => r.data.parentID === other.id)).toEqual([]);
    // Ein einzelner Lauf und ein weitergegebener Lauf verteilen nicht weiter.
    const denied = await tools.host(solo.id).call("delegate_task", { agent: "Writer", task: "Sneaky", parent_run: lead.id });
    expect(denied).toMatchObject({ isError: true, text: expect.stringContaining("Only the lead of a squad") });
    agents.updateRun(parts[0]!.id, { status: "running" });
    expect((await tools.host(parts[0]!.id).call("delegate_task", { agent: "Writer", task: "Deeper" })).isError).toBe(true);
    // Eine beendete Leitung verteilt nichts mehr (verspäteter Aufruf nach Abbruch).
    agents.updateRun(other.id, { status: "cancelled" });
    expect((await tools.host(other.id).call("delegate_task", { agent: "Writer", task: "Late" })).isError).toBe(true);
    expect(agents.runs().some((r) => ["Sneaky", "Deeper", "Late"].includes(r.data.title ?? ""))).toBe(false);
    // Obergrenze je Lauf der Leitung.
    for (let i = parts.length; i < SQUAD_HANDOFFS_MAX; i++) expect((await asLead.call("delegate_task", { agent: "Writer", task: `Part ${i}` })).isError).toBeFalsy();
    expect(await asLead.call("delegate_task", { agent: "Writer", task: "One too many" })).toMatchObject({ isError: true, text: expect.stringContaining("already handed out") });
    // assign_task bleibt im Lauf eine Änderung und damit außerhalb der Schreibziele.
    expect((await asLead.call("assign_task", { agent: "Writer", task: "Not this way" })).isError).toBe(true);
  });

  it("binds each part to the current squad, project and lead, and reuses a repeated handoff", async () => {
    const { store, agents } = await setup();
    const writer = agents.createAgent({ name: "Writer" }), other = agents.createAgent({ name: "Review" });
    const squad = agents.createSquad({ name: "Launch", leaderID: MAIN_AGENT_ID, memberIDs: [writer.id] });
    const project = agents.createProject("Site");
    const lead = agents.assign({ squadID: squad.id }, "Prepare", { projectID: project.id });
    agents.updateRun(lead.id, { status: "running" });
    const host = new WorkspaceTools(store, { groups: ["team"] }).host(lead.id);
    const hand = (agent: string, task = "First") => host.call("delegate_task", { agent, task });
    const first = await hand(writer.id);
    expect(first.isError).toBeFalsy();
    expect((await hand(writer.name)).text).toBe(first.text);
    expect(agents.runs().filter(r => r.data.parentID === lead.id)).toHaveLength(1);
    expect((await hand(other.id)).isError).toBe(true);
    agents.updateSquad(squad.id, { memberIDs: [other.id] });
    expect((await hand(writer.id, "Second")).isError).toBe(true);
    agents.updateProject(project.id, { status: "paused" });
    expect((await hand(other.id)).isError).toBe(true);
    agents.updateProject(project.id, { status: "active" });
    agents.updateSquad(squad.id, { leaderID: writer.id, memberIDs: [other.id] });
    expect((await hand(other.id)).isError).toBe(true);
    expect(agents.runs().filter(r => r.data.parentID === lead.id)).toHaveLength(1);
  });

  it("assign_task: Agent oder Squad, nie beides", async () => {
    const { store, agents } = await setup();
    const w = agents.createAgent({ name: "Writer" });
    agents.createSquad({ name: "Launch", leaderID: w.id, memberIDs: [] });
    const tools = new WorkspaceTools(store, { groups: ["team"] });
    expect((tools.callSync("assign_task", { agent: "Writer", task: "Write it" } as never)).text).toMatch(/^Assigned to Writer \(run id: /);
    expect((tools.callSync("assign_task", { squad: "launch", task: "Ship it" } as never)).text).toContain("its lead Writer hands out the parts");
    expect((tools.callSync("assign_task", { agent: "main", task: "Tidy" } as never)).text).toContain("Assigned to Main agent");
    expect((tools.callSync("assign_task", { task: "x" } as never)).isError).toBe(true);
    expect((tools.callSync("assign_task", { agent: "Writer", squad: "Launch", task: "x" } as never)).isError).toBe(true);
    expect((tools.callSync("assign_task", { squad: "none", task: "x" } as never)).text).toContain("No squad named");
    expect(agents.runs()).toHaveLength(3);
  });
});

describe("AgentRunner: Rolle des Agenten geht als System-Text in den Lauf", () => {
  it("system = Unteragenten-Text + Rolle", async () => {
    const { store, agents } = await setup();
    const a = agents.createAgent({ name: "Researcher", role: "finds sources" });
    const run = agents.assign({ agentID: a.id }, "Find three sources");
    const engine = new ScriptedEngine({ script: [{ text: "Found three." }] });
    const wrap = <T,>(f: () => T) => Promise.resolve().then(f);
    let chat = 0;
    const backend: AgentRunBackend = {
      runs: () => wrap(() => agents.runs()), claimRun: (id, o) => wrap(() => agents.claimRun(id, o)), updateRun: (id, p) => wrap(() => agents.updateRun(id, p)),
      createRun: (d) => wrap(() => agents.createRun(d)), main: () => wrap(() => agents.main()), projects: () => wrap(() => agents.projects()), schedules: () => wrap(() => agents.schedules()),
      claimSchedule: (id, now) => wrap(() => agents.claimSchedule(id, now)), chatCreate: async () => ({ id: `c${++chat}` }), chatSave: async () => undefined,
    };
    const runner = new AgentRunner({ backend, engine: () => engine });
    await runner.tick();
    for (let i = 0; i < 50 && agents.run(run.id)!.data.status !== "done"; i++) await new Promise((r) => setTimeout(r, 10));
    expect(agents.run(run.id)!.data).toMatchObject({ status: "done", result: "Found three." });
    expect(engine.requests[0]!.system).toBe(`${SUBAGENT_SYSTEM}\nYou are Researcher, finds sources.`);
    void store;
  });
});

it("keeps the subscription separate when assigning and editing an agent", async () => {
  const { agents } = await setup();
  const account = "11111111-2222-4333-8444-555555555555";
  const model = "claude/opus@high";
  const a = agents.createAgent({ name: "Writer", account, model });
  const first = agents.assign({ agentID: a.id }, "First");
  expect(first.data).toMatchObject({ account, model });
  agents.updateAgent(a.id, { instructions: "Changed by an older client" });
  expect(agents.agents()[0]?.data).toMatchObject({ account, model });
  agents.updateAgent(a.id, { account: null });
  expect(agents.assign({ agentID: a.id }, "Next").data.account).toBeUndefined();
  expect(agents.run(first.id)?.data.account).toBe(account);
  agents.updateAgent(a.id, { account });
  expect(agents.updateAgent(a.id, { model: "chatgpt/auto" }).data.account).toBeUndefined();
});
