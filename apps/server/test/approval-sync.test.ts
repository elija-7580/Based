// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { expect, it } from "vitest";
import { AgentRunner, AgentStore, ChatStore, ScriptedEngine, WorkspaceTools } from "@based/brain";
import { plainText } from "@based/core";
import { openWorkspace, SyncClient } from "@based/sync";
import { openNodeDatabase } from "@based/sync/node";
import { storeRunBackend } from "../src/scheduler.js";
import { startApp, TOKEN } from "./helpers.js";

const cases = [];
for (const project of [false, true]) {
  for (const propertyRecords of [false, true]) {
    for (const first of [false, true]) {
      for (const late of [false, true]) cases.push({ project, propertyRecords, first, late });
    }
  }
}

it.each(cases)("keeps the first server decision after offline sync %j", async ({ project, first, late, propertyRecords }) => {
  const app = await startApp({ propertyRecords, scheduleEvery: false, mail: false,
    agentEngine: store => ({ policy }) => new ScriptedEngine({ policy, tools: new WorkspaceTools(store),
      script: [{ tool: "create_page", input: { title: "Test draft" } }, { text: "Draft filed." }] }),
  });
  const device = (node: string) => {
    const db = openNodeDatabase(":memory:");
    const { store, persistence } = openWorkspace(db, { node, propertyRecords });
    const agents = new AgentStore(store);
    const runner = new AgentRunner({ backend: storeRunBackend(agents, new ChatStore(store)), engine: () => undefined });
    const client = new SyncClient(store, persistence, { baseURL: app.url, token: TOKEN });
    return { db, store, agents, runner, sync: () => client.syncOnce() };
  };
  const mac = device("mac"), phone = device("phone");
  try {
    expect(app.sync.store.propertyRecords).toBe(propertyRecords);
    expect(mac.store.propertyRecords).toBe(propertyRecords);
    expect(phone.store.propertyRecords).toBe(propertyRecords);
    const agents = new AgentStore(app.sync.store);
    const turn = agents.say("Prepare a draft");
    let id = turn.id;
    if (project) {
      const p = agents.createProject("Atlas", { createLead: true });
      agents.updateRun(turn.id, { status: "running" });
      id = agents.startBackground(turn.id, { agentID: p.data.lead!.agentID }, "Prepare a draft", "Draft", p.id).id;
      agents.updateRun(turn.id, { status: "done", result: "Delegated." });
    }
    await app.scheduler.runner!.start(id);
    const approval = agents.run(id)!.data.approval!;
    expect(approval.server).toBeTruthy();
    for (const d of [mac, phone]) {
      await d.sync();
      d.runner.syncStored(d.agents.runs());
    }

    expect(await phone.runner.approve(id, approval.callID, first)).toBe(true);
    await phone.sync();
    if (first) await app.scheduler.runner!.start(id);
    const settled = agents.run(id)!.data;
    expect(settled).toMatchObject(first
      ? { status: "done", result: "Draft filed." }
      : { status: "failed", result: "Stopped: you declined create_page.", declinedApprovalID: approval.server });

    // The Mac has not seen the result. Its newer timestamp must not reopen or undo the decision.
    mac.store.clock.wallClock = () => Date.now() + 1000;
    expect(await mac.runner.approve(id, approval.callID, late)).toBe(true);
    await mac.sync();
    await phone.sync();
    for (const replica of [agents, phone.agents, mac.agents]) expect(replica.run(id)!.data).toEqual(settled);
    expect([...app.sync.store.blocks.values()].filter(b => b.type === "page" && plainText(b.text) === "Test draft")).toHaveLength(first ? 1 : 0);
  } finally {
    await app.close();
    for (const d of [mac, phone]) { await d.runner.shutdown(); d.db.close(); }
  }
});
