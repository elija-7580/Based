// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Real elapsed time, real SQLite and HTTP. Run in an isolated container with scripts/automation-day.sh.
// The five-minute pilot and the accelerated vitest suite do not count towards the day.
import assert from "node:assert/strict";
import { createHash, createHmac } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { AgentStore, routineRunID, saveQuickCapture, scheduleRunID, ScriptedEngine, toMs } from "@based/brain";
import { changeWorkspaceEvent } from "@based/brain/calendar";
import { addRow, createPage, createTaskTracker } from "@based/core";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { FakeMailTransport } from "../src/mail/fake-transport.js";
import { auth, post, startApp } from "./helpers.js";
import { accountInput, ME, until } from "./mail-helpers.js";

const mode = process.argv[2];
if (process.argv.length > 3 || (mode !== undefined && mode !== "--pilot" && mode !== "--simulate")) throw Error("Choose --pilot, --simulate or no flag.");
const pilot = mode === "--pilot";
const simulated = mode === "--simulate";
// Virtual clock only in this standalone process. Deadlines, elapsed time and evidence
// continue to use monotonic real time. Never combine these results with a real day.
const realNow = Date.now;
let virtualNow = Date.UTC(2026, 11, 15, 9);
if (simulated) Date.now = () => virtualNow;
const rounds = pilot ? 1 : 24;
const interval = pilot ? 300_000 : 3_600_000;
const log = (data: object) => console.log(JSON.stringify({ at: new Date().toISOString(), pilot, simulated, ...data }));
const transport = new FakeMailTransport();
const inbox = transport.mailbox(ME);
const repo = "fixture/ideas";
const secret = "soak-local-only";
const projectID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const calls: string[] = [];
const dir = mkdtempSync(join(tmpdir(), "based-day-"));
const app = await startApp({
  db: join(dir, "workspace.sqlite"), scheduleEvery: 5000, mail: { transport, pollMs: 60000 },
  github: { secret, projects: { [repo]: projectID } },
  agentEngine: () => ({ runID }) => new ScriptedEngine({ script: () => {
    assert(runID);
    calls.push(runID);
    return [{ text: "Completed " + runID }];
  } }),
});
const store = app.sync.store;
const agents = new AgentStore(store);
const client = new Client({ name: "based-local-soak", version: "1" });
const expected = new Map<string, string>();
const schedules = new Map<string, string>();
function input(event: string, subject: string) {
  const id = routineRunID(schedules.get(event)!, event + ":" + subject);
  assert(!expected.has(id));
  expected.set(id, event);
}
async function mcp(name: string, args: Record<string, unknown>) {
  const reply = await client.callTool({ name, arguments: args });
  const text = JSON.stringify(reply.content);
  assert(!reply.isError, text);
  return text;
}
const verified = new Set<string>();
async function verify(all = false) {
  const until = performance.now() + (simulated ? 12000 : 90000);
  while (agents.runs().filter(r => r.data.status === "done").length < expected.size && performance.now() < until) await sleep(simulated ? 25 : 1000);
  const runs = agents.runs();
  assert.deepEqual(runs.map(r => r.id).sort(), [...expected.keys()].sort(), "Missing or unexpected runs");
  assert.deepEqual([...calls].sort(), [...expected.keys()].sort(), "Missing or repeated inference");
  for (const { id, data } of runs) {
    assert.equal(data.status, "done");
    assert.equal(data.result, "Completed " + id);
    if (!all && verified.has(id)) continue;
    const text = await mcp("get_run", { run_id: id });
    assert(text.includes("[Done]") && text.includes("(id: " + id + ")") && text.includes("Completed " + id), text);
    verified.add(id);
  }
  for (const status of ["Queued", "Running"]) assert((await mcp("list_runs", { status })).includes("No runs with status " + status));
  return { expected: expected.size, done: runs.length, calls: calls.length, mcp: verified.size, sent: inbox.sent.length };
}

try {
  await client.connect(new StreamableHTTPClientTransport(new URL(app.url + "/mcp?tools=all"), { requestInit: { headers: auth } }));
  const account = await app.mail.addAccount(accountInput());
  await until(async () => (await app.mail.accounts())[0]?.state === "connected");
  agents.createProject("Fixture", { id: projectID });
  const reviewer = agents.createAgent({ name: "Issue reviewer" });
  const db = createTaskTracker(store, { parent: "w" }).databaseID;
  for (const trigger of [
    { event: "page.created", titleContains: "Soak page" }, { event: "row.created", databaseID: db },
    { event: "calendar.event", leadMinutes: 15, serverCalendar: true },
    { event: "mail.received", fromContains: "anna" }, { event: "capture.received" },
  ] as const) schedules.set(trigger.event, agents.createSchedule(trigger.event, "", "Review", { trigger: { kind: "event", ...trigger } }).id);
  const begin = Date.now(), start = performance.now();
  const clock = agents.createSchedule("Time", pilot ? "every 5m" : "hourly", "Review");
  assert(clock.data.nextAt);
  const firstDue = toMs(clock.data.nextAt);
  log({ phase: "start", rounds, interval, begin, revision: process.env.BASED_SOAK_REVISION });
  for (let i = 0; i < rounds; i++) {
    const number = i + 1;
    input("page.created", createPage(store, { title: "Soak page " + number }));
    const row = addRow(store, db)!;
    store.setText(row, "Soak row " + number);
    input("row.created", row);
    const capture = { source: "inbox" as const, id: "idea-" + number, at: Date.now(), text: "Idea " + number };
    const page = saveQuickCapture(store, capture);
    assert.equal(saveQuickCapture(store, capture), page);
    input("capture.received", page);
    const startMs = Date.now() + 600000;
    const event = changeWorkspaceEvent(store, { kind: "create", fields: {
      title: "Soak appointment " + number, startMs, endMs: startMs + 1800000, zone: "UTC", allDay: false,
    } });
    input("calendar.event", "workspace:" + event + ":" + startMs);
    const messageId = "<input-" + number + "@example.org>";
    const sender = "anna@example.org";
    for (let retry = 0; retry < 2; retry++) await inbox.deliver({
      messageId, from: { address: sender }, subject: "Mail " + number, text: "Review", date: Date.now(),
    });
    await app.mail.syncAccount(account.id);
    // Delivery identity includes the sender. A redelivery must still trigger exactly one run.
    input("mail.received", createHash("sha256").update(JSON.stringify([account.id, messageId, sender])).digest("hex"));

    // An untrusted issue alone must not launch a model. Simulate the authorized assignment separately.
    const body = JSON.stringify({ action: "opened", repository: { full_name: repo }, issue: {
      number, title: "Review " + number, body: "Local fixture", state: "open", updated_at: new Date().toISOString(),
    } });
    const signature = "sha256=" + createHmac("sha256", secret).update(body).digest("hex");
    for (const accepted of [true, false]) {
      const reply = await post(app.url + "/github/v1/webhook", body, { "x-github-event": "issues", "x-hub-signature-256": signature });
      assert.equal(reply.body?.accepted, accepted);
    }
    const tasks = agents.tasks().filter(t => t.data.githubIssue?.number === number);
    assert.equal(tasks.length, 1);
    const task = tasks[0]!.id;
    assert(!agents.runs().some(r => r.data.taskID === task), "Webhook started an unassigned run");
    assert(calls.every(id => expected.has(id)), "Unexpected model call before assignment");
    const args = { agent: reviewer.id, task: "Review", issue_task_id: task };
    assert((await mcp("assign_task", args)).includes("Assigned"));
    const run = agents.runs().find(r => r.data.taskID === task);
    assert(run);
    assert.equal(run.data.agentID, reviewer.id);
    expected.set(run.id, "github.issue");
    assert((await mcp("assign_task", args)).includes(run.id));
    if (simulated) {
      virtualNow += 90_000;
      await app.scheduler.cycle();
    }
    log({ phase: "events", number, ...await verify() });

    const due = agents.schedules().find(s => s.id === clock.id)!.data.nextAt!;
    assert(Math.abs(toMs(due) - (firstDue + interval * i)) < 5);
    expected.set(scheduleRunID(clock.id, due), "time");
    if (simulated) {
      assert(virtualNow < toMs(due));
      virtualNow = toMs(due);
      await app.scheduler.cycle();
      await app.scheduler.cycle();
    } else await sleep(Math.max(1, toMs(due) - Date.now()));
    log({ phase: "hour", number, ...await verify() });
  }
  if (!simulated) {
    while (performance.now() - start < rounds * interval) await sleep(Math.max(1, rounds * interval - (performance.now() - start)));
  }
  const totals = await verify(true);
  assert.equal(totals.sent, 0);
  assert.equal(totals.done, rounds * 7);
  const counts = Object.fromEntries([...new Set(expected.values())].map(k => [k, [...expected.values()].filter(v => v === k).length]));
  assert.equal(Object.keys(counts).length, 7);
  assert(Object.values(counts).every(n => n === rounds));
  log({ phase: simulated ? "simulation-complete" : "complete", counts, elapsedMs: Math.floor(performance.now() - start), ...totals });
} finally {
  await client.close();
  await app.close();
  if (simulated) Date.now = realNow;
  rmSync(dir, { recursive: true, force: true });
}
