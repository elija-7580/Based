// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Gespräch mit dem Hauptagenten (28.12.2026): Ein Abo-Lauf ruft Based über MCP auf. Aufträge neben dem Gespräch darf nur
// er starten, und nur, solange er antwortet.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { AgentStore, CHECK_IN_ID, fromMs } from "@based/brain";
import { MemoryPersistence, WorkspaceStore } from "@based/core";
import { afterEach, expect, it } from "vitest";
import { Scheduler } from "../src/scheduler.js";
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
  const turn = agents.say("Which one is the cheapest?");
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
