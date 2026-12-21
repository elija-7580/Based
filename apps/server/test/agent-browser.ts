// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { AgentStore, ScriptedEngine } from "@based/brain";
import { addProperty, addRow, agentPerson, createDatabase, pv, setValue } from "@based/core";
import { setTimeout as sleep } from "node:timers/promises";
import { createHmac } from "node:crypto";
import { post, startApp } from "./helpers.js";

let attempts = 0;
const repo = "fixture/site", secret = "test-only", projectID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const issue = { number: 42, title: "Review the calendar", body: "Test", state: "open", updated_at: "2026-12-01T10:05:07Z" };
const app = await startApp({
  github: { projects: { [repo]: projectID }, closeOnDone: [repo], secret, token: "fake", fetch: async (url, init) => {
    if (String(url).includes("?")) return Response.json([]);
    if (init?.method === "PATCH") {
      issue.state = "closed";
      issue.updated_at = "2026-12-01T10:05:10Z";
      process.send?.({ action: "close" });
    }
    return Response.json(issue);
  } },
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
      script: job.data.taskRowID || job.data.taskID ? [{ text: "Proposal ready" }] :
        job.data.scheduleID ? (++attempts === 1 ? [{ fail: "Fixture temporarily unavailable" }] : [{ text: "Recovered on server " + attempts }]) :
          [{ tool: "test_write", input: {} }, { fail: "Acknowledgement lost" }],
    });
  },
});
process.once("SIGTERM", () => { void app.close().finally(() => process.exit()); });
const store = app.sync.store, agents = new AgentStore(store);
agents.saveMain(d => { d.permissions.mode = "free"; });
agents.createProject("Fixture", { id: projectID });
const body = JSON.stringify({ action: "opened", repository: { full_name: repo }, issue });
await post(app.url + "/github/v1/webhook", body, {
  "x-github-event": "issues", "x-hub-signature-256": "sha256=" + createHmac("sha256", secret).update(body).digest("hex"),
});
const schedule = agents.createSchedule("Monday", "hourly", "Check reports");
const retry = agents.fireRoutine(schedule.id, { kind: "manual" })!.id;
const db = createDatabase(store, { parent: "w", title: "Clients" }).databaseID;
const owner = addProperty(store, db, "Owner", "person")!;
const output = addProperty(store, db, "Result", "text")!;
const agent = agents.createAgent({ name: "Scout", writeScope: { pages: [], databases: [{ id: db, resultPropertyID: output }] } });
const review = agents.assignIssue(agents.tasks().find(t => t.data.githubIssue)!.id, { agentID: agent.id }, "Review").run.id;
const blocked = agents.assign({ agentID: agent.id }, "Check delivery").id;
const row = addRow(store, db, { title: "Prepare proposal" })!;
setValue(store, row, owner, pv("person", [agentPerson(agent.id)]));
for (let n = 0; n < 200; n++) {
  const result = agents.runs().find(r => r.data.taskRowID === row);
  if (agents.run(retry)?.data.status === "failed" && agents.run(blocked)?.data.writeAttempt && result?.data.status === "done") {
    process.send?.({ url: app.url, row, review, run: result.id, blocked, retry, schedule: schedule.id });
    break;
  }
  if (n === 199) throw new Error("Incomplete server fixture");
  await sleep(50);
}
