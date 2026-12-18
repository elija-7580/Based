// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { AgentStore, ScriptedEngine } from "@based/brain";
import { addProperty, addRow, agentPerson, createDatabase, pv, setValue } from "@based/core";
import { setTimeout as sleep } from "node:timers/promises";
import { startApp } from "./helpers.js";

let attempts = 0;
const app = await startApp({
  allowedOrigin: process.argv[2], scheduleEvery: 500,
  agentProviders: () => async () => [{ id: "chatgpt", name: "Fixture", kind: "plan", ready: true, summary: "Test", isDefault: true, fix: undefined }],
  agentEngine: store => ({ runID, policy }) => {
    const job = new AgentStore(store).run(runID!)!;
    return new ScriptedEngine({
      label: "local/fixture", policy,
      tools: {
        specs: [{ name: "test_write", description: "Fixture", inputSchema: {} }],
        isWrite: () => true, call: async () => ({ text: "Acknowledgement lost", isError: true }),
      },
      script: job.data.taskRowID ? [{ text: "Proposal ready" }] :
        job.data.scheduleID ? (++attempts === 1 ? [{ fail: "Fixture temporarily unavailable" }] : [{ text: "Recovered on server " + attempts }]) :
          [{ tool: "test_write", input: {} }, { fail: "Acknowledgement lost" }],
    });
  },
});
process.once("SIGTERM", () => { void app.close().finally(() => process.exit()); });
const store = app.sync.store, agents = new AgentStore(store);
agents.saveMain(d => { d.permissions.mode = "free"; });
const schedule = agents.createSchedule("Monday", "hourly", "Check reports");
const retry = agents.fireRoutine(schedule.id, { kind: "manual" })!.id;
const db = createDatabase(store, { parent: "w", title: "Clients" }).databaseID;
const owner = addProperty(store, db, "Owner", "person")!;
const output = addProperty(store, db, "Result", "text")!;
const agent = agents.createAgent({ name: "Scout", writeScope: { pages: [], databases: [{ id: db, resultPropertyID: output }] } });
const blocked = agents.assign({ agentID: agent.id }, "Check delivery").id;
const row = addRow(store, db, { title: "Prepare proposal" })!;
setValue(store, row, owner, pv("person", [agentPerson(agent.id)]));
for (let n = 0; n < 200; n++) {
  const result = agents.runs().find(r => r.data.taskRowID === row);
  if (agents.run(retry)?.data.status === "failed" && agents.run(blocked)?.data.writeAttempt && result?.data.status === "done") {
    process.send?.({ url: app.url, row, run: result.id, blocked, retry, schedule: schedule.id });
    break;
  }
  if (n === 199) throw new Error("Incomplete server fixture");
  await sleep(50);
}
