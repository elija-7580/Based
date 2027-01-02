// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { said } from "@based/brain";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { AgentBrain, AgentStore, attributeMemories, ScriptedEngine, WorkspaceTools } from "@based/brain";
import { expect, it, vi } from "vitest";
import { auth, startApp } from "./helpers.js";

it("remembers in one run, recalls on the same agent after restart and forgets only the selected row", async () => {
  const db = join(mkdtempSync(join(tmpdir(), "based-memory-")), "server.sqlite");
  const fact = "Linden reviews are on Tuesdays.";
  let now = Date.UTC(2026, 11, 17, 5);
  const contexts: string[] = [];
  const start = () => startApp({ db, scheduleEvery: 3_600_000, nowMillis: () => now,
    agentEngine: store => ({ runID, agentID, policy }) => new ScriptedEngine({
      policy, tools: attributeMemories(new WorkspaceTools(store).host(), {
        id: agentID!, name: new AgentStore(store).agentName(agentID!), runID,
      }),
      script: request => {
        const context = request.system ?? "";
        contexts.push(context);
        if (request.prompt === "Learn") return [
          { tool: "run_tool", input: { name: "remember", args: { fact, saved_by: { id: "forged" } } } },
          { text: "Saved." },
        ];
        return [{ text: context.includes(fact) ? "Tuesday" : "Unknown" }];
      },
    }),
  });
  let app = await start();
  const client = new Client({ name: "memory", version: "1" });
  const run = async (id: string, task: string) => {
    now += 1000;
    const agents = new AgentStore(app.sync.store, () => now);
    const r = agents.assign({ agentID: id }, said(task));
    await vi.waitFor(() => expect(agents.run(r.id)?.data.status).toBe("done"), { timeout: 4000 });
    return agents.run(r.id)!;
  };
  try {
    const agents = new AgentStore(app.sync.store, () => now);
    agents.saveMain(d => { d.permissions.rules = "allow based.remember"; });
    const a = agents.createAgent({ name: "Ada" }), b = agents.createAgent({ name: "Bea" });
    const first = await run(a.id, "Learn");
    const saved = new AgentBrain(app.sync.store).memories()[0]!;
    expect(saved).toMatchObject({ by: a.id, title: fact });
    expect(saved.body).toContain(first.id);
    await app.close();
    app = await start();
    expect((await run(a.id, "Review day?")).data.result).toBe("Tuesday");
    expect((await run(b.id, "Review day?")).data.result).toBe("Unknown");
    await run(b.id, "Learn");
    await client.connect(new StreamableHTTPClientTransport(new URL(app.url + "/mcp"), { requestInit: { headers: auth } }));
    const list = async (agent_id: string) => {
      const out = await client.callTool({ name: "about_me", arguments: { view: "memories", agent_id } });
      expect(out.isError).not.toBe(true);
      return JSON.parse((out.content as { text: string }[])[0]!.text);
    };
    expect(await list(a.id)).toMatchObject({ total: 1, memories: [{ id: saved.id, agent_id: a.id, fact }] });
    expect(await list(b.id)).toMatchObject({ total: 1, memories: [{ agent_id: b.id, fact }] });
    const fake = await client.callTool({ name: "remember", arguments: { fact: "Fake", saved_by: { id: a.id, name: a.name } } });
    expect(fake.isError).toBe(true);
    const forget = async (agent: string, headers: Record<string, string>) =>
      (await fetch(app.url + "/agents/v1/" + agent + "/memories/" + saved.id, { method: "DELETE", headers })).status;
    expect(await forget(a.id, {})).toBe(401);
    expect(await forget(b.id, auth)).toBe(404);
    expect(await forget(a.id, auth)).toBe(200);
    expect(await forget(a.id, auth)).toBe(404);
    expect(await list(a.id)).toMatchObject({ total: 0 });
    expect((await run(a.id, "Review day?")).data.result).toBe("Unknown");
    expect((await run(b.id, "Review day?")).data.result).toBe("Tuesday");
    new AgentStore(app.sync.store).saveMain(d => { d.permissions.rules = "deny based.recall"; });
    expect((await run(b.id, "Review day?")).data.result).toBe("Unknown");
    expect(contexts).toHaveLength(7);
  } finally { await client.close(); await app.close(); }
});
