// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Gespräch mit dem Hauptagenten (28.12.2026): Ein Abo-Lauf ruft Based über MCP auf. Aufträge neben dem Gespräch darf nur
// er starten, und nur, solange er antwortet.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { AgentStore } from "@based/brain";
import { afterEach, expect, it } from "vitest";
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
