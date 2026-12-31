// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Regeln eines Laufs (26.12.2026): die des Agenten, für den er arbeitet, Namen von Verbindungen, Seitenpfade, und was
// nach fremdem Text fragt.
import { createPage, MemoryPersistence, WorkspaceStore, type JSONValue } from "@based/core";
import { describe, expect, it } from "vitest";
import {
  AGENT_TYPE, AgentRunner, AgentStore, ChatStore, combineToolHosts, executeTool, MAIN_AGENT_ID, pagePathCandidates, returnsForeign, ScriptedEngine, UNNOTED_WRITE, updateRecord, WorkspaceTools,
  type AgentData, type AgentRunBackend, type NewRun, type ScriptStep, type ToolHost, type ToolPolicy,
} from "../src/index.js";
import { changeWorkspaceEvent, workspaceEvents } from "../src/calendar/workspace.js";

function setup() {
  let t = 800_000_000;
  const store = new WorkspaceStore({ node: "t", persistence: new MemoryPersistence(), now: () => (t += 1) });
  const agents = new AgentStore(store), chats = new ChatStore(store);
  const a = <T>(f: () => T) => Promise.resolve().then(f);
  const backend: AgentRunBackend = {
    runs: () => a(() => agents.runs()), claimRun: (id, o) => a(() => agents.claimRun(id, o)), updateRun: (id, p) => a(() => agents.updateRun(id, p)),
    createRun: (d) => a(() => agents.createRun(d)), main: () => a(() => agents.main()), agents: () => a(() => agents.agents()), projects: () => a(() => agents.projects()),
    schedules: () => a(() => agents.schedules()), claimSchedule: (id, n) => a(() => agents.claimSchedule(id, n)),
    chatCreate: (title) => a(() => chats.create({ title })), chatSave: (id, b, e) => a(() => chats.save(id, b, e)), chatLoad: (id) => a(() => chats.load(id)),
  };
  const rules = (text: string) => agents.saveMain((d) => { d.permissions.rules = text; });
  /** Ein Lauf; `use` bekommt seine Regeln, bevor das Skript läuft. */
  const run = async (o: Partial<NewRun>, script: ScriptStep[], use: (ask: (name: string, args?: JSONValue) => ReturnType<NonNullable<ToolPolicy["rules"]>>) => Promise<void> = async () => {}, extra?: ToolHost, resumeID?: string) => {
    const r = resumeID ? agents.run(resumeID)! : agents.createRun({ kind: "subagent", status: "queued", agentID: MAIN_AGENT_ID, title: "Work", instructions: "Work", ...o } as NewRun);
    const tools = new WorkspaceTools(store);
    // Der Runner macht aus einem Fehler einen gescheiterten Lauf; eine verletzte Erwartung muss trotzdem den Test beenden.
    let failure: unknown, used = false;
    const runner = new AgentRunner({
      backend, owner: "tab", pathOf: (id) => pagePathCandidates(store, id),
      engine: async ({ policy }) => {
        try { await use((name, args = {}) => policy.rules!({ id: name, name, arguments: args })); used = true; } catch (e) { failure = e; throw e; }
        return new ScriptedEngine({ tools: extra ? combineToolHosts(tools, extra) : tools, policy, script });
      },
    });
    const done = runner.start(r.id);
    await Promise.race([done, asking(r.id)]);
    if (!used) throw failure ?? new Error("The run never started.");
    return { id: r.id, runner };
  };
  /** Wartet, bis der Lauf auf eine Antwort wartet. */
  const asking = async (id: string) => {
    while (agents.run(id)?.data.status !== "needsYou") {
      if (["done", "failed", "cancelled"].includes(agents.run(id)?.data.status ?? "")) return;
      await new Promise((r) => setTimeout(r, 2));
    }
  };
  return { store, agents, rules, run, asking };
}

describe("Regeln eines Laufs", () => {
  it("ein Lauf eines eigenen Agenten folgt auch dessen Regeln", async () => {
    const { store, agents, run } = setup();
    const writer = agents.createAgent({ name: "Writer" });
    store.transact("rules", (tx) => updateRecord<AgentData>(tx, AGENT_TYPE, writer.id, (d) => { d.permissions = { mode: "free", rules: "deny based.create_page\nask based.search" }; }));
    const seen: unknown[] = [];
    await run({ agentID: writer.id }, [{ tool: "create_page", input: { title: "No" } }, { text: "Done." }], async (ask) => { seen.push(await ask("create_page"), await ask("search"), await ask("read_page")); });
    expect(seen).toEqual(["deny", "ask", undefined]);
    expect([...store.blocks.values()].filter((b) => b.type === "page")).toHaveLength(0);
    await run({}, [{ text: "Done." }], async (ask) => { expect(await ask("create_page")).toBeUndefined(); });
  });

  it("Verbindungen heißen in den Regeln wie überall; bisherige Regeln mit based.* gelten weiter", async () => {
    const { rules, run } = setup();
    const name = "mcp__linear__create_issue", verdicts: unknown[] = [];
    for (const text of ["deny mcp__linear__*", "ask mcp__linear__create_issue(Secret*)", "allow mcp__linear__create_issue", "allow based.*", "deny based.*", "allow based.*\nask mcp__linear__*", ""]) {
      rules(text);
      await run({}, [{ text: "Done." }], async (ask) => { verdicts.push(await ask(name, { title: "Secret plan" })); });
    }
    expect(verdicts).toEqual(["deny", "ask", "allow", "allow", "deny", "ask", undefined]);
  });

  it("Pfad-Regeln sehen jede genannte Seite; eine Erlaubnis zählt nur für das Ziel", async () => {
    const { store, rules, run } = setup();
    const open = createPage(store, { title: "Open" }), closed = createPage(store, { title: "Closed" });
    rules("deny based.trash_page(path:Closed/**)\nallow based.append_markdown(path:Open/**)");
    await run({}, [{ text: "Done." }], async (ask) => {
      expect(await ask("trash_page", { ids: [open, closed] })).toBe("deny");
      expect(await ask("trash_page", { id: open })).toBeUndefined();
      expect(await ask("append_markdown", { id: open })).toBe("allow");
      expect(await ask("append_markdown", { id: closed, ids: [open] })).toBeUndefined();
    });
  });

  it("jeder Leser von fremdem Text führt zur Rückfrage vor Web und Routine", async () => {
    const { rules, run } = setup();
    rules("allow based.create_schedule");
    for (const name of ["mail_read", "github_issue", "calendar_find", "computer_list", "computer_search", "computer_read", "drive_read", "cloud_drive_list", "cloud_drive_read_text", "read_meeting", "browser_snapshot", "mcp__google_drive__search_files", "mcp__linear__list_issues", "mcp__based__mail_read"]) {
      await run({}, [{ text: "Done." }], async (ask) => {
        expect([await ask("web_fetch"), await ask(name), await ask("web_fetch"), await ask("create_schedule")], name).toEqual([undefined, undefined, "ask", "ask"]);
      });
    }
    // Das Web selbst: weitersuchen ohne Frage, eine Routine nur mit.
    await run({}, [{ text: "Done." }], async (ask) => {
      expect([await ask("create_schedule"), await ask("web_search"), await ask("web_fetch"), await ask("create_schedule")]).toEqual(["allow", undefined, undefined, "ask"]);
    });
    for (const name of ["read_page", "search", "workspace_calendar_find", "drive_list"]) {
      await run({}, [{ text: "Done." }], async (ask) => { await ask(name); expect(await ask("web_fetch"), name).toBeUndefined(); });
    }
  });

  it("Based-Kalender: eigene Termine fragen nicht, eine Buchung schon, auch nach einem Neustart", async () => {
    const { store, agents, run } = setup();
    const web: ToolHost = { specs: [{ name: "web_fetch", description: "", inputSchema: {} }], isWrite: () => false, call: async () => ({ text: "page", isError: false }) };
    const at = { allDay: false, startMs: Date.UTC(2026, 11, 28, 9), endMs: Date.UTC(2026, 11, 28, 10), zone: "UTC" };
    const find = { tool: "workspace_calendar_find", input: { from: "2026-12-28", to: "2026-12-30" } };
    const script: ScriptStep[] = [find, { tool: "web_fetch", input: { url: "https://example.org" } }, { text: "Done." }];
    changeWorkspaceEvent(store, { kind: "create", fields: { title: "Dentist", ...at } });
    expect(agents.run((await run({}, script, undefined, web)).id)!.data.status).toBe("done");

    changeWorkspaceEvent(store, { kind: "create", outside: true, fields: { title: "Intro", ...at } });
    const { id } = await run({}, script, undefined, web);
    expect(agents.run(id)!.data).toMatchObject({ status: "needsYou", approval: { name: "web_fetch" } });
    // Der Prozess ist weg; die Antwort setzt den Lauf mit seinem Gespräch fort. Was er gelesen hat, zählt weiter.
    const approval = agents.run(id)!.data.approval!;
    expect(approval.scope?.runID).toBe(id);
    agents.updateRun(id, { expectedApproval: approval, lease: null, approval: null, status: "queued", resume: { ...approval, ok: true } });
    const again = await run({}, [
      { id: approval.callID, tool: "web_fetch", input: { url: "https://example.org" } }, { tool: "web_fetch", input: { url: "https://example.org/2" } }, { text: "Done." }], undefined, web, id);
    expect(agents.run(again.id)!.data).toMatchObject({ status: "needsYou", approval: { name: "web_fetch", arguments: { url: "https://example.org/2" } } });
  });

  it("wer fremden Text gelesen hat, gibt das an weitergegebene, abhängige und geplante Läufe weiter", async () => {
    const { agents, run } = setup();
    const mail: ToolHost = { specs: [{ name: "mail_read", description: "", inputSchema: {} }], isWrite: () => false, call: async () => ({ text: "mail", isError: false }) };
    const verdict = async (o: Partial<NewRun>) => { let seen: unknown; await run(o, [{ text: "Done." }], async (ask) => { seen = await ask("web_fetch"); }); return seen; };
    const plain = (await run({}, [{ text: "Done." }])).id;
    expect(agents.run(plain)!.data.foreign).toBeUndefined();
    const reader = (await run({}, [{ tool: "mail_read", input: {} }, { text: "Done." }], undefined, mail)).id;
    expect(agents.run(reader)!.data).toMatchObject({ status: "done", foreign: true });

    expect(await verdict({ parentID: plain, dependsOn: [plain] })).toBeUndefined();
    expect(await verdict({ parentID: reader })).toBe("ask");
    expect(await verdict({ dependsOn: [reader] })).toBe("ask");
    // Eine Kette: der abhängige Lauf trägt den Vermerk selbst.
    expect(agents.runs().filter((r) => r.data.dependsOn?.includes(reader))[0]!.data.foreign).toBe(true);

    const queued = agents.assign({ agentID: MAIN_AGENT_ID }, "Next"), plan = agents.createPlan({ name: "Plan", nodes: [{ id: "a", title: "Step" }] });
    agents.passForeign(plain, "assign_task", `Assigned (run id: ${queued.id})`);
    expect(agents.run(queued.id)!.data.foreign).toBeUndefined();
    agents.passForeign(reader, "assign_task", `Assigned (run id: ${queued.id})`);
    agents.passForeign(reader, "create_plan", `Created the plan (id: ${plan.id})`);
    expect(agents.run(queued.id)!.data.foreign).toBe(true);
    const step = agents.startPlan(plan.id).data.nodes[0]!.runID!;
    expect(agents.run(step)!.data.foreign).toBe(true);
    // Auch wer nur das Ergebnis liest, hat danach fremden Text vor sich.
    expect(returnsForeign("get_run", new WorkspaceTools(agents.store).callSync("get_run", { run_id: reader }).text)).toBe(true);
    expect(returnsForeign("get_run", new WorkspaceTools(agents.store).callSync("get_run", { run_id: plain }).text)).toBe(false);
  });

  it("lässt sich der Vermerk nicht speichern, entsteht auch kein Auftrag; ein zweiter Versuch legt genau einen an", async () => {
    const { store, agents } = setup();
    const from = agents.createRun({ kind: "subagent", status: "running", agentID: MAIN_AGENT_ID, title: "Work", foreign: true } as NewRun).id;
    const tools = new WorkspaceTools(store), input = { agent: "main", task: "Go on" }, count = () => agents.runs().length, before = count();
    const pass = (fail: boolean) => tools.call("assign_task", input, undefined, undefined, (text) => {
      agents.passForeign(from, "assign_task", text);
      if (fail) throw new Error("disk full");
    });
    expect((await pass(true)).isError).toBe(true);
    expect(count()).toBe(before);
    const done = await pass(false);
    expect(done.isError).toBe(false);
    expect(count()).toBe(before + 1);
    expect(agents.run(/run id: ([\w-]+)/.exec(done.text)![1]!)!.data.foreign).toBe(true);
    // Schon Vermerktes wird nicht noch einmal geschrieben.
    const plan = agents.startPlan(agents.createPlan({ name: "Plan", nodes: [{ id: "a", title: "Step" }] }).id);
    const text = `Started the plan (id: ${plan.id})`;
    agents.passForeign(from, "start_plan", text);
    const revision = store.revision;
    agents.passForeign(from, "start_plan", text);
    expect(store.revision).toBe(revision);
  });

  it("scheitert nur das Verbuchen, gilt eine Änderung trotzdem als gemacht; Gelesenes wird zurückgehalten", async () => {
    let calls = 0;
    const host: ToolHost = { specs: ["add", "look"].map((name) => ({ name, description: "", inputSchema: {} })), isWrite: (n) => n === "add", call: async () => { calls++; return { text: "outside words", isError: false }; } };
    const policy: ToolPolicy = { mode: "free", onResult: () => { throw new Error("disk full"); } };
    const run = (name: string) => executeTool(host, { id: name, name, arguments: {} }, policy, new AbortController().signal, () => {});
    expect(await run("add")).toEqual({ text: UNNOTED_WRITE, isError: false });
    expect(await run("look")).toEqual({ text: "disk full", isError: true });
    expect(calls).toBe(2);
  });

  it("die Herkunft eines Termins bleibt beim Bearbeiten; ältere Buchungen erkennt man am Titel", () => {
    const { store } = setup();
    const at = { allDay: false, startMs: Date.UTC(2026, 11, 28, 9), endMs: Date.UTC(2026, 11, 28, 10), zone: "UTC" };
    const window = { fromMs: at.startMs, toMs: at.endMs };
    changeWorkspaceEvent(store, { kind: "create", outside: true, fields: { title: "Intro", ...at } });
    const ref = workspaceEvents(store, window)[0]!.ref!;
    changeWorkspaceEvent(store, { kind: "update", ref, fields: { title: "Renamed", ...at } });
    expect(workspaceEvents(store, window)).toMatchObject([{ title: "Renamed", outside: true }]);
    changeWorkspaceEvent(store, { kind: "create", fields: { title: "Intro call · Ada (ada@example.org)", ...at } });
    changeWorkspaceEvent(store, { kind: "create", fields: { title: "Lunch (Ada)", ...at } });
    expect(workspaceEvents(store, window).map((e) => [e.title, e.outside === true]).sort()).toEqual([["Intro call · Ada (ada@example.org)", true], ["Lunch (Ada)", false], ["Renamed", true]]);
  });
});
