// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Gespräch mit dem Hauptagenten (28.12.2026): Ein Abo-Lauf ruft Based über MCP auf. Aufträge neben dem Gespräch darf nur
// er starten, und nur, solange er antwortet.
import { said } from "@based/brain";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { AgentBrain, AgentRunner, AgentStore, CHECK_IN_ID, ChatStore, fromMs, MEMORY_EXTRACTOR_SYSTEM, memorySuggestionsOf, ScriptedEngine } from "@based/brain";
import { MemoryPersistence, WorkspaceStore } from "@based/core";
import { afterEach, expect, it, vi } from "vitest";
import { Scheduler, storeRunBackend } from "../src/scheduler.js";
import { mcpToolHandlers } from "../src/mcp.js";
import { Pages } from "../src/pages.js";
import { startApp, TOKEN } from "./helpers.js";

const cleanup: (() => unknown)[] = [];
afterEach(async () => { for (const f of cleanup.splice(0).reverse()) await f(); });

async function client(url: string) {
  const c = new Client({ name: "claude-code", version: "1" });
  await c.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers: { Authorization: `Bearer ${TOKEN}` } } }));
  cleanup.push(() => c.close());
  return {
    names: async () => (await c.listTools()).tools.map((t) => t.name),
    start: async () => (await c.callTool({ name: "start_background_task", arguments: { task: "Compare prices", title: "Prices" } })) as { isError?: boolean; content: { text: string }[] },
  };
}

it("eine Antwort startet einen Auftrag daneben; andere Läufe und Apps können es nicht", async () => {
  const app = await startApp({ scheduleEvery: false });
  cleanup.push(() => app.close());
  const agents = new AgentStore(app.sync.store);
  const question = agents.say("Which one is the cheapest?");
  agents.updateRun(question.id, { status: "running" });
  expect((await (await client(`${app.url}/mcp?tools=all&run=${question.id}`)).start()).isError).toBe(true);
  expect(agents.runs().some(r => r.data.parentID === question.id)).toBe(false);
  agents.updateRun(question.id, { status: "done", result: "Offer A." });
  const turn = agents.say("Compare prices in the background.");
  agents.updateRun(turn.id, { status: "running" });
  const inTurn = await client(`${app.url}/mcp?tools=all&run=${turn.id}`);
  expect(await inTurn.names()).toContain("start_background_task");
  expect((await inTurn.start()).isError).toBeFalsy();
  const task = agents.runs().find((r) => r.data.parentID === turn.id)!;
  expect(task.data).toMatchObject({ kind: "subagent", status: "queued", conversation: "main", title: "Prices", instructions: "Compare prices" });

  const routine = agents.createRun({ kind: "schedule", status: "running", title: "Routine", agentID: turn.data.agentID } as Parameters<AgentStore["createRun"]>[0]);
  expect((await (await client(`${app.url}/mcp?tools=all&run=${routine.id}`)).start()).isError).toBe(true);
  const other = await client(`${app.url}/mcp?tools=all`);
  expect(await other.names()).not.toContain("start_background_task");
  expect((await other.start()).isError).toBe(true);
  agents.updateRun(turn.id, { status: "done" });
  expect((await inTurn.start().catch(() => ({ isError: true }))).isError).toBe(true);
  expect(agents.runs().filter((r) => r.data.conversation && r.data.kind === "subagent")).toHaveLength(1);
});

it("sieht er von selbst nach, liest er nur, auch über ein Abo", async () => {
  const app = await startApp({ scheduleEvery: false });
  cleanup.push(() => app.close());
  const agents = new AgentStore(app.sync.store);
  agents.setCheckIn({ enabled: true, from: 0, to: 0 });
  const run = agents.fireDueSchedule(CHECK_IN_ID)!;
  expect(run.data).toMatchObject({ kind: "schedule", conversation: "main", role: "watcher" });
  agents.updateRun(run.id, { status: "running" });
  const c = new Client({ name: "claude-code", version: "1" });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${app.url}/mcp?tools=all&run=${run.id}`), { requestInit: { headers: { Authorization: `Bearer ${TOKEN}` } } }));
  cleanup.push(() => c.close());
  const call = async (name: string, args: Record<string, unknown>) => (await c.callTool({ name, arguments: args })) as { isError?: boolean; content: { text: string }[] };
  expect((await call("overview", {})).isError).toBeFalsy();
  for (const [name, args] of [["create_page", { title: "Made up" }], ["run_tool", { name: "create_page", arguments: { title: "Made up" } }], ["remember", { fact: "Made up" }]] as const) {
    const r = await call(name, args);
    expect(r.isError, name).toBe(true);
  }
  expect([...app.sync.store.blocks.values()].some((b) => b.type === "page")).toBe(false);
});

it("der Server sieht nur nach, wenn etwas dazukam", () => {
  let now = Date.UTC(2026, 11, 28, 10), mail = "1";
  const store = new WorkspaceStore({ node: "t", persistence: new MemoryPersistence(), now: () => fromMs(now) });
  const scheduler = new Scheduler(store, { now: () => now, outside: () => mail });
  const agents = new AgentStore(store, () => now);
  agents.setCheckIn({ enabled: true, everyHours: 1, from: 0, to: 0 }, "Europe/Vienna");
  const step = () => { now += 3_600_000; return scheduler.tick(); };
  expect(scheduler.tick()).toBe(1);
  expect(step()).toBe(0);
  mail = "2";
  expect(step()).toBe(1);
  expect(step()).toBe(0);
});

it("eine Entscheidung im Gespräch landet am Server im Gedächtnis und in der Mitschrift", async () => {
  const app = await startApp({ scheduleEvery: false });
  cleanup.push(() => app.close());
  const { store } = app.sync, agents = new AgentStore(store), chats = new ChatStore(store);
  const memories = [{ title: "Server provider", type: "Decision", body: "Servers run at Hetzner.", quote: "from now on we use Hetzner", clear: true }];
  const runner = new AgentRunner({
    backend: storeRunBackend(agents, chats), approvals: "defer",
    engine: () => new ScriptedEngine({ script: (r) => [{ text: r.system === MEMORY_EXTRACTOR_SYSTEM ? JSON.stringify({ memories }) : "Noted." }] }),
  });
  const run = agents.say("Servers: from now on we use Hetzner.", { keepDecisions: true });
  await runner.tick(false);
  await vi.waitFor(() => expect(memorySuggestionsOf(chats.load(agents.run(run.id)!.data.chatID!))).toMatchObject([{ state: "saved", auto: true }]), { timeout: 5000 });
  expect(new AgentBrain(store).memories()).toMatchObject([{ title: "Server provider", kind: "Decision", own: true }]);
});

it("binds a subscription handoff to the actual project lead and never to a supplied parent", async () => {
  const store = new WorkspaceStore({ node: "team", persistence: new MemoryPersistence() });
  const pages = new Pages(store);
  cleanup.push(() => pages.dispose());
  const agents = new AgentStore(store);
  const project = agents.createProject("Workshop", { createLead: true });
  const other = agents.createProject("Workshop", { createLead: true });
  const member = agents.createAgent({ name: "Analyst" });
  const team = agents.createSquad({ name: "Studio", leaderID: project.data.lead!.agentID, memberIDs: [member.id] });
  const target = { ...project.data.lead!, squadID: team.id };
  agents.updateProject(project.id, { lead: target });
  const wrong = agents.messageProject(other.id, "Review", other.data.lead!);
  const call = (text: string) => {
    const run = agents.messageProject(project.id, said(text), target);
    expect(agents.claimRun(run.id, "server")).toBe(true);
    const api = mcpToolHandlers(pages, { runID: run.id, toolList: "all" });
    return { run, response: api.call("delegate_task", { agent: member.id, parent_run: wrong.id, task: "Count seats" }) };
  };
  const ask = call("What changed?");
  expect((await ask.response).isError).toBe(true);
  expect(agents.runs().filter(r => r.data.squadPart)).toHaveLength(0);
  const job = call("Check the venue");
  expect((await job.response).isError).toBeFalsy();
  const parts = agents.runs().filter(r => r.data.squadPart);
  expect(parts).toHaveLength(1);
  expect(parts[0]!.data).toMatchObject({ parentID: job.run.id, projectID: project.id, agentID: member.id });
});
