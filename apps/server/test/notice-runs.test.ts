// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { AGENT_TYPE, AgentStore, MAIN_AGENT_ID, putRecord, removeRecord, RUN_TYPE, updateRecord, type AgentData, type RunData } from "@based/brain";
import { MemoryPersistence, WorkspaceStore } from "@based/core";
import { afterEach, describe, expect, it } from "vitest";
import { AuditLog, type AuditEntry } from "../src/audit.js";
import { noticeRuns } from "../src/notice-runs.js";
import { securityNotices, type SecurityNotice } from "../src/security-notifications.js";
import { auth, get, startApp } from "./helpers.js";

// Nur erfundene Läufe und Einträge. Kein Modell, kein Gerät, keine Freigabe wird ausgeführt.
const MINUTE = 60_000;
const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => { for (const close of cleanup.splice(0)) await close(); });

function put(store: WorkspaceStore, id: string, data: Partial<RunData> = {}): string {
  const run: RunData = {
    v: 1, kind: "subagent", status: "done", agentID: MAIN_AGENT_ID, title: id, startedAt: 1,
    usage: { inputTokens: 0, outputTokens: 0, costUSD: 0 }, costEUR: 0, ...data,
  };
  store.transact("Run", tx => putRecord(store, tx, RUN_TYPE, id, id, run), { undoable: false });
  return id;
}

function workspace() {
  let time = 1_000;
  const store = new WorkspaceStore({ node: "t", persistence: new MemoryPersistence(), now: () => ++time });
  const revoked = new Set<string>(), askers = new Map<string, string[]>(), sources = new Map<string, string[]>();
  const askedBy = (id: string) => askers.get(id) ?? [];
  const runs = () => noticeRuns(store, {
    allowed: id => !revoked.has(id), askers: askedBy,
    accounts: id => [...new Set([...askedBy(id), ...sources.get(id) ?? []])].sort(),
  });
  return {
    store, revoked, askers, sources, runs, agents: new AgentStore(store),
    add: (id: string, data: Partial<RunData> = {}) => put(store, id, data),
    root: (id: string) => runs().rootRun(id),
  };
}

const request = (n: number): string => n.toString(16).padStart(64, "0");
const entry = (seq: number, run: string, detail: Partial<{ tool: string; request: string }> = {}, action = "agent_request_denied"): AuditEntry => ({
  seq, at: seq * MINUTE, action, actor: { kind: "admin", id: "m1", label: "synthetic@example.invalid" },
  target: { kind: "run", id: run }, detail: { tool: "create_page", request: request(seq), ...detail },
});
const notices = (ws: ReturnType<typeof workspace>, ...entries: AuditEntry[]): SecurityNotice[] => securityNotices(
  { list: () => ({ entries: [...entries].reverse(), more: false }) },
  { scope: "server/a", manage: () => true, failedAccount: () => undefined, ...ws.runs() }, 14 * MINUTE,
).notices;

describe("proven link between a run and its task", () => {
  it("follows sub-runs of one handed-over task up to the first run", () => {
    const ws = workspace();
    ws.add("lead", { taskID: "task" });
    ws.add("part", { taskID: "task", parentID: "lead" });
    ws.add("nested", { taskID: "task", parentID: "part" });
    expect([ws.root("lead"), ws.root("part"), ws.root("nested")]).toEqual([undefined, "lead", "lead"]);
  });

  it("follows a second run for the same task row", () => {
    const ws = workspace();
    ws.add("first", { taskRowID: "row" });
    ws.add("again", { taskRowID: "row", parentID: "first" });
    ws.add("other-row", { taskRowID: "row-2", parentID: "first" });
    expect([ws.root("again"), ws.root("other-row")]).toEqual(["first", undefined]);
  });

  it("accepts a squad part only while its agent has the same permissions as the lead", () => {
    const ws = workspace(), { agents } = ws;
    const helper = agents.createAgent({ name: "Helper" }).id;
    const lead = agents.createRun({ kind: "subagent", status: "running", agentID: MAIN_AGENT_ID, title: "Lead", squadID: "squad", conversation: "main" }).id;
    const part = agents.createRun({ kind: "subagent", status: "queued", agentID: helper, title: "Part", squadID: "squad", squadPart: true, parentID: lead }).id;
    expect(agents.run(lead)?.data.squadPartIDs).toEqual([part]);
    expect(ws.root(part)).toBe(lead);
    agents.updateAgent(helper, { connections: [] });
    expect(ws.root(part)).toBeUndefined();
    agents.updateAgent(helper, { connections: null });
    expect(ws.root(part)).toBe(lead);
    agents.deleteAgent(helper);
    expect(ws.root(part)).toBeUndefined();
  });

  it.each<[string, Partial<RunData>, Partial<RunData>]>([
    ["only claims a parent", {}, { parentID: "lead" }],
    ["belongs to another task", { taskID: "task" }, { parentID: "lead", taskID: "task-2" }],
    ["belongs to another project", { taskID: "task", projectID: "a" }, { parentID: "lead", taskID: "task", projectID: "b" }],
    ["runs on another device", { taskID: "task", deviceID: "mac-a" }, { parentID: "lead", taskID: "task", deviceID: "mac-b" }],
    ["uses another account", { taskID: "task", account: "a" }, { parentID: "lead", taskID: "task", account: "b" }],
    ["was started by another chat message", { taskID: "task", conversation: "main" }, { parentID: "lead", taskID: "task", conversation: "main" }],
    ["answers in a project chat", { taskID: "task" }, { parentID: "lead", taskID: "task", via: "project-reply" }],
    ["comes from outside", { taskID: "task" }, { parentID: "lead", taskID: "task", external: true }],
    ["has lost its parent", { taskID: "task" }, { parentID: "gone", taskID: "task" }],
  ])("keeps a run separate that %s", (_, lead, child) => {
    const ws = workspace();
    ws.add("lead", lead);
    ws.add("child", child);
    expect(ws.root("child")).toBeUndefined();
    expect(notices(ws, entry(1, "lead"), entry(2, "child"))).toEqual([]);
  });

  it("separates runs once the account behind one of them is revoked", () => {
    const ws = workspace();
    ws.add("lead", { taskID: "task" });
    ws.add("part", { taskID: "task", parentID: "lead" });
    expect(ws.root("part")).toBe("lead");
    ws.revoked.add("part");
    expect(ws.root("part")).toBeUndefined();
  });

  it("does not take two blocked runs for the same permissions, but still lets them be read", () => {
    const ws = workspace();
    ws.add("lead", { taskID: "task" });
    ws.add("part", { taskID: "task", parentID: "lead" });
    ws.revoked.add("part").add("lead");
    expect(ws.root("part")).toBeUndefined();
    expect(notices(ws, entry(1, "lead"), entry(2, "part"))).toEqual([]);
    // Execution and reading are separate questions: each blocked run still shows its own repeated refusals.
    expect([ws.runs().canReadRun("lead"), ws.runs().canReadRun("part")]).toEqual([true, true]);
    expect(notices(ws, entry(1, "part"), entry(2, "part"))).toMatchObject([{ count: 2, runID: "part" }]);
  });

  it.each<[string, string[], string[], string | undefined]>([
    ["the same account", ["a"], ["a"], "lead"],
    ["two different accounts", ["a"], ["b"], undefined],
    ["the owner and an account", [], ["a"], undefined],
    ["one account and then another one as well", ["a"], ["a", "b"], undefined],
  ])("compares who asked for two allowed runs: %s", (_, lead, part, root) => {
    const ws = workspace();
    ws.add("lead", { taskID: "task" });
    ws.add("part", { taskID: "task", parentID: "lead" });
    ws.askers.set("lead", lead).set("part", part);
    expect(ws.root("part")).toBe(root);
    expect(notices(ws, entry(1, "lead"), entry(2, "part"))).toHaveLength(root ? 1 : 0);
  });

  it.each<[string, string[], string[], string | undefined]>([
    ["the same account", ["b"], ["b"], "lead"],
    ["an account in only one of them", [], ["b"], undefined],
    ["nobody in particular in only one of them", [], ["unknown"], undefined],
    ["the account that asked anyway", [], ["a"], "lead"],
  ])("compares whose text two runs for the same account work from: %s", (_, lead, part, root) => {
    const ws = workspace();
    ws.add("lead", { taskID: "task" });
    ws.add("part", { taskID: "task", parentID: "lead" });
    ws.askers.set("lead", ["a"]).set("part", ["a"]);
    ws.sources.set("lead", lead).set("part", part);
    expect(ws.root("part")).toBe(root);
  });

  it("does not take the request of an account for a text of that account", () => {
    const ws = workspace();
    ws.add("lead", { taskID: "task" });
    ws.add("part", { taskID: "task", parentID: "lead" });
    ws.askers.set("lead", ["a"]);
    ws.sources.set("part", ["a"]);
    expect(ws.root("part")).toBeUndefined();
  });

  it("names no start for a loop and ends on a very long chain", () => {
    const ws = workspace();
    ws.add("a", { taskID: "task", parentID: "b" });
    ws.add("b", { taskID: "task", parentID: "a" });
    ws.add("self", { taskID: "task", parentID: "self" });
    for (let i = 0; i < 40; i++) ws.add(`deep-${i}`, { taskID: "deep", ...(i ? { parentID: `deep-${i - 1}` } : {}) });
    expect([ws.root("a"), ws.root("b"), ws.root("self"), ws.root("deep-39")]).toEqual([undefined, undefined, undefined, undefined]);
    expect(ws.root("deep-20")).toBe("deep-0");
  });

  it("ignores a run record that is not at the top level of the workspace", () => {
    const ws = workspace();
    ws.add("lead", { taskID: "task" });
    ws.add("part", { taskID: "task", parentID: "lead" });
    ws.store.transact("Move", tx => tx.update("lead", block => { block.parent = "b:page"; }));
    expect(ws.root("part")).toBeUndefined();
    expect([ws.runs().canReadRun("lead"), ws.runs().canReadRun("part")]).toEqual([false, true]);
  });
});

describe("repeated agent requests", () => {
  const task = () => {
    const ws = workspace();
    ws.add("lead", { taskID: "task" });
    ws.add("part", { taskID: "task", parentID: "lead" });
    ws.add("independent", { taskID: "task-2" });
    return ws;
  };

  it("counts main and sub-run together and leaves an independent task with the same tool out", () => {
    const found = notices(task(), entry(1, "lead"), entry(2, "part"), entry(3, "independent"));
    expect(found).toMatchObject([{ rule: "repeated_denial", tool: "create_page", count: 2, first: MINUTE, last: 2 * MINUTE, runID: "lead" }]);
    expect(Object.keys(found[0]!).sort()).toEqual(["accuracy", "count", "first", "id", "last", "rule", "runID", "source", "tool", "triggered", "urgency"]);
  });

  it("raises nothing for redelivery, closed or allowed requests and a single refusal", () => {
    const ws = task(), once = entry(1, "lead");
    expect(notices(ws, once, { ...once, seq: 2, at: 2 * MINUTE }, entry(3, "part", {}, "agent_request_closed"),
      entry(4, "part", {}, "agent_request_allowed"), entry(5, "part", { tool: "remember" }))).toEqual([]);
  });

  it("keeps a person's refusal apart from a block by a rule", () => {
    const ws = task(), blocked = (seq: number, run: string) => entry(seq, run, {}, "agent_policy_blocked");
    expect(notices(ws, entry(1, "lead"), blocked(2, "part"))).toEqual([]);
    expect(notices(ws, entry(1, "lead"), blocked(2, "part"), entry(3, "part"), blocked(4, "lead")).map(n => [n.rule, n.count]).sort())
      .toEqual([["repeated_denial", 2], ["repeated_policy_block", 2]]);
  });

  it("knows only the runs of its own workspace", () => {
    const own = task(), other = workspace();
    expect(other.root("part")).toBeUndefined();
    expect(notices(other, entry(1, "lead"), entry(2, "part"))).toEqual([]);
    expect(notices(own, entry(1, "lead"), entry(2, "part"))).toHaveLength(1);
  });

  it("drops the link with the run, splits the group and keeps a stopped run stopped", () => {
    const ws = task(), rows = [entry(1, "lead"), entry(2, "part"), entry(3, "part")];
    ws.store.transact("Stop", tx => updateRecord<RunData>(tx, RUN_TYPE, "lead", run => { run.status = "cancelled"; }), { undoable: false });
    const before = ws.store.revision;
    expect(notices(ws, ...rows)).toMatchObject([{ count: 3, runID: "lead" }]);
    expect(ws.store.revision).toBe(before);
    expect(ws.agents.run("lead")?.data.status).toBe("cancelled");
    ws.store.transact("Delete", tx => removeRecord(tx, "lead"), { undoable: false });
    expect(notices(ws, ...rows)).toMatchObject([{ count: 2, runID: "part" }]);
    ws.store.transact("Delete", tx => removeRecord(tx, "part"), { undoable: false });
    const [left] = notices(ws, ...rows);
    expect(left).toMatchObject({ count: 2 });
    expect(left).not.toHaveProperty("runID");
  });

  it("splits the group after the permissions of one agent were narrowed", () => {
    const ws = workspace(), helper = ws.agents.createAgent({ name: "Helper" }).id;
    ws.add("lead", { taskID: "task" });
    ws.add("part", { taskID: "task", parentID: "lead", agentID: helper });
    const rows = [entry(1, "lead"), entry(2, "part")];
    expect(notices(ws, ...rows)).toHaveLength(1);
    ws.store.transact("Agent", tx => updateRecord<AgentData>(tx, AGENT_TYPE, helper, agent => { agent.permissions = { ...agent.permissions, rules: "create_page: deny" }; }), { undoable: false });
    expect(notices(ws, ...rows)).toEqual([]);
  });
});

it("names the run over the route only while it exists, and only for the owner", async () => {
  const now = 1_800_000_000_000;
  const app = await startApp({ scheduleEvery: false, nowMillis: () => now });
  cleanup.push(() => app.close());
  const { store, persistence } = app.sync;
  put(store, "lead", { taskID: "task", result: "never sent" });
  put(store, "part", { taskID: "task", parentID: "lead" });
  const audit = new AuditLog(persistence.db, () => now);
  ["lead", "part"].forEach((id, i) => audit.add("agent_request_denied", { target: { kind: "run", id }, detail: { tool: "create_page", request: request(i) } }));

  const url = `${app.url}/audit/v1/notices`;
  const first = await get(url, auth);
  expect(first.body).toMatchObject({ status: "ok", notices: [{ rule: "repeated_denial", count: 2, runID: "lead" }] });
  expect(JSON.stringify(first.body)).not.toContain("never sent");
  expect([401, 403]).toContain((await get(url, { Authorization: "Bearer wrong" })).status);

  store.transact("Delete", tx => { removeRecord(tx, "lead"); removeRecord(tx, "part"); }, { undoable: false });
  expect((await get(url, auth)).body).toMatchObject({ status: "ok", notices: [] });
});

it("reads over the route who asked for a run and whether that account is still allowed", async () => {
  const now = 1_800_000_000_000;
  const app = await startApp({ scheduleEvery: false, nowMillis: () => now });
  cleanup.push(() => app.close());
  const { store, persistence: { db } } = app.sync;
  put(store, "lead", { taskID: "task" });
  put(store, "part", { taskID: "task", parentID: "lead" });
  const audit = new AuditLog(db, () => now);
  ["lead", "part"].forEach((id, i) => audit.add("agent_request_denied", { target: { kind: "run", id }, detail: { tool: "create_page", request: request(i) } }));
  for (const id of ["one", "two"]) db.run("INSERT INTO member_accounts(id, login, name, role, salt, hash, params, created, updated) VALUES(?, ?, ?, 'admin', '', '', '{}', ?, ?)",
    [id, `${id}@example.invalid`, id, now, now]);
  const ask = (run: string, account: string) => db.run("INSERT INTO server_run_access(id, account) VALUES(?, ?)", [run, account]);
  const wrote = (run: string, account: string) => db.run("INSERT INTO server_run_source(id, account) VALUES(?, ?)", [run, account]);
  const found = async () => (await get(`${app.url}/audit/v1/notices`, auth)).body as { status: string; notices: SecurityNotice[] };

  ask("lead", "two");
  ask("lead", "one");
  expect(await found()).toMatchObject({ status: "ok", notices: [] });

  ask("part", "one");
  ask("part", "two");
  expect(await found()).toMatchObject({ status: "ok", notices: [{ rule: "repeated_denial", count: 2, runID: "lead" }] });

  // The same accounts asked, but one run now also works from a guest's text.
  wrote("part", "guest:g1");
  expect(await found()).toMatchObject({ status: "ok", notices: [] });
  wrote("lead", "guest:g1");
  expect(await found()).toMatchObject({ status: "ok", notices: [{ count: 2, runID: "lead" }] });

  // Both are blocked now. That ends their shared context, not the right of the owner to read them.
  db.run("UPDATE member_accounts SET role = 'member' WHERE id = 'one'");
  expect(await found()).toMatchObject({ status: "ok", notices: [] });
  audit.add("agent_request_denied", { target: { kind: "run", id: "part" }, detail: { tool: "create_page", request: request(2) } });
  expect(await found()).toMatchObject({ status: "ok", notices: [{ rule: "repeated_denial", count: 2, runID: "part" }] });
});
