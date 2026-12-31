// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AgentRunner, AgentStore, ChatStore, MAIN_AGENT_ID, ScriptedEngine, WorkspaceTools, TaskRowAgents, taskResultBlockID, runActivity, scheduleActivity } from "@based/brain";
import { homeModel } from "@based/brain/home";
import { changeWorkspaceEvent, workspaceEvents } from "@based/brain/calendar";
import { addRow, addProperty, agentPerson, createDatabase, createPage, createTaskTracker, MemoryPersistence, plainText, pv, setRelationTarget, setValue, WorkspaceStore } from "@based/core";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { afterEach, expect, it, vi } from "vitest";
import { storeRunBackend } from "../src/scheduler.js";
import { auth, post, startApp } from "./helpers.js";

const apps: { close(): Promise<void> }[] = [];
afterEach(async () => { for (const app of apps.splice(0)) await app.close(); });

async function mcp(url: string) {
  const client = new Client({ name: "activity", version: "1" });
  await client.connect(new StreamableHTTPClientTransport(new URL(url + "/mcp?tools=all"), { requestInit: { headers: auth } }));
  apps.unshift(client);
  return async (name: string, args: Record<string, unknown> = {}) => {
    const reply = await client.callTool({ name, arguments: args });
    expect(reply.isError).not.toBe(true);
    return JSON.stringify(reply.content);
  };
}

it("keeps an attempted outside effect blocked after restart, including a stale offline retry", async () => {
  const db = join(mkdtempSync(join(tmpdir(), "based-effect-")), "day.sqlite");
  let writes = 0;
  const open = () => startApp({ db, scheduleEvery: 60000, agentEngine: store => ({ policy, runID }) => new ScriptedEngine({
    label: "local/fixture", policy,
    tools: {
      specs: [{ name: "test_write", description: "Local fixture", inputSchema: {} }],
      isWrite: () => true,
      call: async () => {
        if (new AgentStore(store).run(runID!)?.data.writeAttempt === "test_write") writes++;
        throw new Error("Lost acknowledgement");
      },
    },
    script: [{ tool: "test_write", input: {} }, { fail: "Lost acknowledgement" }],
  }) });
  const first = await open();
  const agents = new AgentStore(first.sync.store);
  agents.saveMain(a => { a.permissions.mode = "free"; });
  const schedule = agents.createSchedule("Weekly", "hourly", "Review");
  const run = agents.fireRoutine(schedule.id, { kind: "manual" })!;
  const initial = first.sync.store.blocks.get(run.id)!;
  await vi.waitFor(() => expect(agents.run(run.id)?.data.status).toBe("failed"));
  await first.close();
  const after = await open();
  apps.push(after);
  const current = new AgentStore(after.sync.store);
  const activity = runActivity(current.run(run.id)!);
  expect(activity).toMatchObject({ retry: false, model: "local/fixture", trigger: "manual", reason: "Lost acknowledgement" });
  expect(activity.blocked).toContain("test_write");
  expect(current.retryRun(run.id)?.data.status).toBe("failed");
  const stale = { ...initial, props: { run: { ...run.data, retryCount: 1, status: "queued" } } };
  expect((await post(after.url + "/sync/v2/push", { records: [{ kind: "block", data: stale }] })).status).toBe(200);
  await after.scheduler.cycle();
  expect(current.run(run.id)?.data.status).toBe("failed");
  expect(writes).toBe(1);
  const read = await mcp(after.url);
  expect(await read("inbox")).toContain("Lost acknowledgement");
  expect(await read("get_run", { run_id: run.id })).toContain("Retry blocked:");
  expect(await read("list_schedules")).toContain("last failed");
});

it("retries a failure before dispatch once and follows the same record through Home and MCP", async () => {
  let calls = 0;
  const app = await startApp({ scheduleEvery: 60000, agentEngine: () => () => new ScriptedEngine({
    label: "local/fixture", script: () => ++calls === 1 ? [{ fail: "Provider unavailable" }] : [{ text: "Finished" }],
  }) });
  apps.push(app);
  const agents = new AgentStore(app.sync.store);
  const job = agents.assign({ agentID: MAIN_AGENT_ID }, "Prepare");
  await vi.waitFor(() => expect(agents.run(job.id)?.data.status).toBe("failed"));
  expect(runActivity(agents.run(job.id)!).retry).toBe(true);
  expect(homeModel({ snapshot: agents.snapshot(), frame: "today", nowMs: Date.now(), approvals: [] }).done)
    .toContainEqual(expect.objectContaining({ runID: job.id, state: "failed", detail: "Provider unavailable" }));
  const read = await mcp(app.url);
  expect(await read("inbox")).toContain("Provider unavailable");
  agents.retryRun(job.id);
  agents.retryRun(job.id);
  await vi.waitFor(() => expect(agents.run(job.id)?.data.status).toBe("done"));
  expect(calls).toBe(2);
  const receipt = await read("get_run", { run_id: job.id });
  for (const part of ["Finished", "Trigger:", "Duration:", "Model: local/fixture", "Result link: get_run " + job.id]) expect(receipt).toContain(part);
});

it("reports future calendar matches and row events without assigning arbitrary dates to a database", async () => {
  const app = await startApp({ scheduleEvery: false });
  apps.push(app);
  const store = app.sync.store, agents = new AgentStore(store);
  const db = createTaskTracker(store, { parent: "w" }).databaseID;
  agents.createSchedule("Rows", "", "Check", { trigger: { kind: "event", event: "row.created", databaseID: db } });
  const cal = agents.createSchedule("Daily", "", "Prepare", { trigger: { kind: "event", event: "calendar.event", serverCalendar: true, leadMinutes: 10, titleContains: "team" } });
  const startMs = Date.now() + 3600000;
  for (const title of ["Lunch", "Team day"]) changeWorkspaceEvent(store, { kind: "create", fields: {
    title, startMs: title === "Lunch" ? startMs - 60000 : startMs, endMs: startMs + 3600000, allDay: false,
  } });
  expect(scheduleActivity(cal, [], workspaceEvents(store)).nextMs).toBe(startMs - 600000);
  const list = await (await mcp(app.url))("list_schedules");
  expect(list).toContain("next matching row.created in " + db);
  expect(list).toContain(new Date(startMs - 600000).toISOString().slice(0,16).replace("T", " "));
});

it("answers a granted non-tracker row with relation context, attribution and only the empty result property", async () => {
  const model = new ScriptedEngine({ script: [{ text: "Call Ada" }], label: "local/fixture" });
  const app = await startApp({ scheduleEvery: 60000, agentEngine: () => () => model });
  apps.push(app);
  const store = app.sync.store, agents = new AgentStore(store);
  const db = createDatabase(store, { parent: "w", title: "Clients" }).databaseID;
  const owner = addProperty(store, db, "Owner", "person")!;
  const output = addProperty(store, db, "Answer", "text")!;
  const notes = addProperty(store, db, "Notes", "text")!;
  const ref = addProperty(store, db, "Project", "relation")!;
  const projects = createDatabase(store, { parent: "w", title: "Projects" }).databaseID;
  setRelationTarget(store, db, ref, projects);
  const related = addRow(store, projects, { title: "Gallery" })!;
  const ada = agents.createAgent({ name: "Scout", writeScope: { pages: [], databases: [{ id: db, resultPropertyID: output }] } });
  const other = agents.createAgent({ name: "Other" });
  const row = addRow(store, db, { title: "Follow up" })!;
  setValue(store, row, notes, pv("text", "Only on Fridays"));
  setValue(store, row, ref, pv("relation", [related]));
  setValue(store, row, owner, pv("person", [agentPerson(ada.id), agentPerson(other.id)]));
  await vi.waitFor(() => expect(store.blocks.get(row)?.values?.[output]).toEqual(pv("text", "Call Ada")));
  expect(agents.runs()).toHaveLength(1);
  const run = agents.runs()[0]!;
  expect(model.requests[0]?.prompt).toContain("Only on Fridays");
  expect(model.requests[0]?.prompt).toContain("Gallery (" + related + ")");
  expect(store.blocks.get(row)?.values?.[notes]).toEqual(pv("text", "Only on Fridays"));
  const block = taskResultBlockID(run.id);
  for (const id of [row, block]) {
    const author = store.blocks.get(id)?.author;
    expect(store.workspace.authors?.[author!]).toMatchObject({ kind: "agent", name: "Scout", model: "local/fixture" });
  }
  const read = await mcp(app.url);
  expect(await read("get_run", { run_id: run.id })).toContain("based://page/" + row);
  expect(await read("read_page", { id: row })).toContain("Call Ada");
  const next = addRow(store, db, { title: "Check" })!;
  setValue(store, next, output, pv("text", "My own answer"));
  setValue(store, next, owner, pv("person", [agentPerson(ada.id)]));
  await vi.waitFor(() => expect(store.children("b:" + next).length).toBeGreaterThan(0));
  expect(store.blocks.get(next)?.values?.[output]).toEqual(pv("text", "My own answer"));
  expect(store.children("b:" + related)).toHaveLength(0);
});

it("defaults to assigned tracker results and checks grants again at dispatch and delivery", async () => {
  const app = await startApp({ scheduleEvery: false });
  apps.push(app);
  const store = app.sync.store, agents = new AgentStore(store);
  const agent = agents.createAgent({ name: "Scoped" });
  const tracker = createTaskTracker(store, { parent: "w" });
  const page = createPage(store, { title: "Allowed" });
  const outside = createPage(store, { title: "Private" });
  const row = addRow(store, tracker.databaseID, { title: "Work" })!;
  setValue(store, row, tracker.properties.assignee, pv("person", [agentPerson(agent.id)]));
  const rows = new TaskRowAgents(store, agents);
  const [run] = rows.assignRow(row);
  expect(agents.claimRun(run!.id, "server:test")).toBe(true);
  const tools = new WorkspaceTools(store).host(run!.id);
  expect((await tools.call("append_markdown", { id: page, markdown: "No" })).isError).toBe(true);
  agents.updateAgent(agent.id, { writeScope: { pages: [page], databases: [{ id: tracker.databaseID }] } });
  expect((await tools.call("append_markdown", { page_id: page, markdown: "Preview", dry_run: true })).isError).toBe(false);
  expect(agents.run(run!.id)?.data.writeAttempt).toBeUndefined();
  expect((await tools.call("append_markdown", { page_id: page, markdown: "Allowed" })).isError).toBe(false);
  expect(agents.run(run!.id)?.data.writeAttempt).toBe("append_markdown");
  expect((await tools.call("append_markdown", { id: outside, page_id: page, markdown: "No" })).isError).toBe(true);
  expect((await tools.call("update_row", { id: row, title: "No" })).isError).toBe(true);
  expect((await tools.call("trash_page", { id: page })).isError).toBe(true);
  expect((await tools.call("run_tool", { name: "append_markdown", args: { id: outside, markdown: "No" } })).isError).toBe(true);
  agents.updateAgent(agent.id, { writeScope: { pages: [], databases: [] } });
  expect((await tools.call("append_markdown", { id: page, markdown: "No" })).isError).toBe(true);
  agents.updateRun(run!.id, { status: "done", result: "No" });
  expect(rows.report(run!.id)).toBe(false);
  expect(agents.activity(agents.run(run!.id)!).target).toEqual({ type: "run", id: run!.id });
  expect(store.children("b:" + row)).toHaveLength(0);
  expect(store.children("b:" + outside)).toHaveLength(0);
  expect(store.children("b:" + page)).toHaveLength(1);
});

it.each(["Three options", "Reworded"])("schreibt außerhalb der Schreibziele nur den genehmigten Text, einmal (Wiederholung: %s)", async markdown => {
  let turn = 0;
  const app = await startApp({ scheduleEvery: false, agentEngine: store => ({ runID, policy }) => new ScriptedEngine({
    tools: new WorkspaceTools(store).host(runID), policy,
    script: ++turn === 1
      ? [{ tool: "create_page", input: { title: "Offer", markdown: "Three options" } }, { text: "Done" }]
      : [{ tool: "create_page", input: { title: "Offer", markdown } }, { tool: "create_page", input: { title: "Second offer" } }, { text: "Done" }],
  }) });
  apps.push(app);
  const store = app.sync.store, agents = new AgentStore(store);
  const run = agents.createRun({ kind: "subagent", title: "Offer", instructions: "Write an offer", agentID: MAIN_AGENT_ID, status: "queued" });
  const client = new AgentRunner({ backend: storeRunBackend(agents, new ChatStore(store)), engine: () => undefined });
  await app.scheduler.runner!.start(run.id);
  expect(app.pages.searchPages("Offer")).toEqual([]);
  await client.tick();
  const original = agents.run(run.id)!.data.approval!;
  expect(await client.approve(run.id, original.callID, true)).toBe(true);
  await vi.waitFor(() => expect(agents.run(run.id)?.data.status).toBe("queued"));
  await app.scheduler.runner!.start(run.id);
  const pages = app.pages.searchPages("offer");
  const next = agents.run(run.id)!.data.approval!;
  expect(next.server).not.toBe(original.server);
  if (markdown === "Reworded") {
    expect(pages).toEqual([]);
    expect(next).toMatchObject({ callID: original.callID, arguments: { title: "Offer", markdown } });
    expect(agents.run(run.id)?.data.status).toBe("needsYou");
    return;
  }
  expect(next.callID).not.toBe(original.callID);
  expect(pages.map(p => p.title)).toEqual(["Offer"]);
  const paragraphs = [...store.blocks.values()].filter(b => b.type === "text").map(b => plainText(b.text));
  expect(paragraphs).toContain("Three options");
  expect(paragraphs).not.toContain("Reworded");
  // der zweite Aufruf braucht eine eigene Erlaubnis
  expect(agents.run(run.id)?.data).toMatchObject({ status: "needsYou", approval: { arguments: { title: "Second offer" } } });
  expect(agents.run(run.id)?.data.grantedCall).toBeUndefined();
});

it("eine Erlaubnis im laufenden Lauf gilt ebenso; ohne Rückfrage bleiben die Schreibziele zu", async () => {
  const store = new WorkspaceStore({ node: "mac", persistence: new MemoryPersistence() });
  const agents = new AgentStore(store);
  const titles = () => [...store.blocks.values()].filter(b => b.type === "page").map(b => plainText(b.text));
  const runner = new AgentRunner({ backend: storeRunBackend(agents, new ChatStore(store)), engine: ({ runID, policy }) => new ScriptedEngine({
    tools: new WorkspaceTools(store).host(runID), policy, script: [{ tool: "create_page", input: { title: "Plan" } }, { text: "Done" }],
  }) });
  const start = () => agents.createRun({ kind: "subagent", title: "Plan", instructions: "Plan", agentID: MAIN_AGENT_ID, status: "queued" }).id;
  const no = start(), denied = runner.start(no);
  await vi.waitFor(() => expect(runner.pendingApprovals).toHaveLength(1));
  runner.approve(no, runner.pendingApprovals[0]!.call.id, false);
  await denied;
  expect(titles()).toEqual([]);
  const yes = start(), allowed = runner.start(yes);
  await vi.waitFor(() => expect(runner.pendingApprovals).toHaveLength(1));
  runner.approve(yes, runner.pendingApprovals[0]!.call.id, true);
  await allowed;
  expect(titles()).toEqual(["Plan"]);
  agents.saveMain(d => { d.permissions = { mode: "free", rules: "" }; });
  await runner.start(start());
  expect(titles()).toEqual(["Plan"]);
});

it("a denied target and a dry run leave a row retryable, with one successful result alongside the failure", async () => {
  let pass = 0, page = "", denied = "";
  const app = await startApp({ scheduleEvery: 60000, agentEngine: store => ({ runID, policy }) => new ScriptedEngine({
    tools: new WorkspaceTools(store).host(runID), policy, script: () => ++pass === 1 ? [
      { tool: "append_markdown", input: { id: denied, markdown: "Denied" } },
      { tool: "append_markdown", input: { id: page, markdown: "Preview", dry_run: true } },
      { fail: "Interrupted" },
    ] : [{ text: "New answer" }],
  }) });
  apps.push(app);
  const store = app.sync.store, agents = new AgentStore(store);
  agents.saveMain(d => { d.permissions.mode = "free"; });
  page = createPage(store, { title: "Allowed" });
  denied = createPage(store, { title: "Outside" });
  const tracker = createTaskTracker(store, { parent: "w" });
  const output = addProperty(store, tracker.databaseID, "Result", "text")!;
  const agent = agents.createAgent({ name: "Reviewer", writeScope: { pages: [page], databases: [{ id: tracker.databaseID, resultPropertyID: output }] } });
  const row = addRow(store, tracker.databaseID, { title: "Review" })!;
  setValue(store, row, tracker.properties.assignee, pv("person", [agentPerson(agent.id)]));
  await vi.waitFor(() => expect(agents.runs()[0]?.data.status).toBe("failed"));
  const run = agents.runs()[0]!;
  expect(agents.activity(run).retry).toBe(true);
  expect(store.children("b:" + denied)).toEqual([]);
  expect(store.children("b:" + page)).toEqual([]);
  expect(store.blocks.get(row)?.values?.[output]).toBeUndefined();
  const before = store.children("b:" + row);
  expect(before.length).toBeGreaterThan(0);
  agents.retryRun(run.id);
  await vi.waitFor(() => expect(store.blocks.get(row)?.values?.[output]).toEqual(pv("text", "New answer")));
  expect(store.children("b:" + row)).toEqual(expect.arrayContaining([...before, taskResultBlockID(run.id)]));
  expect(agents.runs()).toHaveLength(1);
  expect(pass).toBe(2);
});
