// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import {
  AgentRunner, AgentStore, APPROVED_UNCONFIRMED, ChatStore, ModelEngine, RUN_TYPE, ScriptedEngine, updateRecord,
  type RunApproval, type RunData, type ToolHost,
} from "@based/brain";
import { openNodeDatabase } from "@based/sync/node";
import { expect, it, onTestFinished, vi } from "vitest";
import { OwnerDevices } from "../src/devices.js";
import { EffectLedger } from "../src/effect-ledger.js";
import { Scheduler, storeRunBackend } from "../src/scheduler.js";
import { SyncService } from "../src/sync.js";

const notice = { to: "team@example.invalid", subject: "Workshop", text: "Room 1" };

function fixture(tool = "mail_send") {
  let time = Date.now();
  const now = () => time;
  const db = openNodeDatabase(":memory:");
  new OwnerDevices(db);
  const sync = new SyncService(db, { executesTasks: true, nowMillis: now });
  const agents = new AgentStore(sync.store, now);
  agents.saveMain(d => { d.permissions = { mode: "free", rules: "allow based.*" }; });
  const project = agents.createProject("Studio", { createLead: true });
  const id = agents.messageProject(project.id, "Notify team", project.data.lead!).id;
  const data = () => agents.run(id)!.data;
  const action = { callID: "call", input: notice, write: true, lost: false, admin: true, connection: "team-1" };
  const host: ToolHost = {
    specs: [{ name: tool, description: "Simulation", inputSchema: { type: "object" } }],
    isWrite: () => action.write,
    preapproved: () => true,
    call: vi.fn(async () => {
      if (action.lost) throw new Error("Network request failed");
      return { isError: false, text: "Receipt 1" };
    }),
  };
  const scheduler = new Scheduler(sync.store, {
    now, ledger: new EffectLedger(db, now),
    effectInput: (_, input) => ({ input, connection: action.connection }),
    approverValid: runID => runID === id && action.admin,
    engine: ({ policy }) => new ScriptedEngine({ policy, tools: host, script: [
      { id: action.callID, tool, input: action.input }, { text: "Done." },
    ] }),
  });
  const runner = scheduler.runner!;
  const client = () => {
    const other = new AgentRunner({ now, backend: storeRunBackend(agents, new ChatStore(sync.store)), engine: () => undefined });
    other.syncStored(agents.runs());
    return other;
  };
  const ask = async () => {
    await runner.start(id);
    expect(data().status).toBe("needsYou");
    const approval = data().approval!;
    expect(approval.scope).toMatchObject({ runID: id, projectID: project.id, effect: "external" });
    return approval;
  };
  const approve = async (q: RunApproval) => expect(await client().approve(id, q.callID, true, q)).toBe(true);
  onTestFinished(async () => { await scheduler.stop(); sync.close(); db.close(); });
  return { action, agents, ask, approve, client, data, host, id, project, runner, sync, expire: () => { time += 86_400_001; } };
}

it.each(["content", "effect"])("asks again for changed %s even with the same call ID and an allow rule", async change => {
  const f = fixture();
  const q = await f.ask();
  await f.approve(q);
  if (change === "content") f.action.input = { ...notice, text: "Room 2" };
  else f.action.write = false;
  await f.runner.start(f.id);
  const next = f.data().approval!;
  expect(next).toMatchObject({
    callID: q.callID, arguments: f.action.input,
    scope: { effect: change === "content" ? "external" : "read" },
  });
  expect(next.server).not.toBe(q.server);
  await expect(f.client().approve(f.id, q.callID, true, q)).rejects.toThrow(/changed/);
  expect(f.host.call).not.toHaveBeenCalled();
  await f.approve(next);
  await f.runner.start(f.id);
  expect(f.host.call).toHaveBeenCalledTimes(1);
  expect(f.data().status).toBe("done");
});

it.each(["expiry", "permission", "project", "role", "connection"])("checks %s again before executing the approved action", async change => {
  const f = fixture();
  await f.approve(await f.ask());
  if (change === "expiry") f.expire();
  if (change === "role") f.action.admin = false;
  if (change === "connection") f.action.connection = "team-2";
  if (change === "permission") f.agents.updateProject(f.project.id, { permissions: "deny based.mail_send" });
  if (change === "project") {
    const second = f.agents.createProject(f.project.name);
    f.sync.store.transact("Reassign", tx => updateRecord<RunData>(tx, RUN_TYPE, f.id, d => { d.projectID = second.id; }));
  }
  await f.runner.start(f.id);
  expect(f.host.call).not.toHaveBeenCalled();
  expect(f.data().status).toBe("failed");
});

it("keeps a winning decline when two clients answer the same question", async () => {
  const f = fixture();
  const q = await f.ask();
  const a = f.client(), b = f.client();
  expect(await Promise.all([a.approve(f.id, q.callID, false, q), b.approve(f.id, q.callID, true, q)])).toEqual([true, false]);
  await f.runner.start(f.id);
  expect(f.data()).toMatchObject({ status: "failed", declinedApprovalID: q.server });
  expect(f.host.call).not.toHaveBeenCalled();
});

it("rejects a copied approval on a different run in the same project", async () => {
  const f = fixture();
  const approval = await f.ask();
  const copy = f.agents.messageProject(f.project.id, "Notify team", f.project.data.lead!);
  f.agents.updateRun(copy.id, { resume: { ...approval, ok: true }, chatID: f.data().chatID! });
  await f.runner.start(copy.id);
  expect(f.agents.run(copy.id)?.data.status).toBe("failed");
  expect(f.host.call).not.toHaveBeenCalled();
  await f.approve(approval);
  await f.runner.start(f.id);
  expect(f.host.call).toHaveBeenCalledTimes(1);
});

it.each(["revoke", "decline", "effect"])("respects a decision in an open engine · %s", async change => {
  const f = fixture();
  const live = new AgentRunner({
    backend: storeRunBackend(f.agents, new ChatStore(f.sync.store)),
    engine: ({ policy }) => new ScriptedEngine({ policy, tools: f.host, script: [
      { id: "original", tool: "mail_send", input: notice },
      { id: "repeat", tool: "mail_send", input: notice },
      { text: "Done." },
    ] }),
  });
  const work = live.start(f.id);
  try {
    await vi.waitFor(() => expect(live.pendingApprovals).toHaveLength(1));
    const approval = f.data().approval!;
    if (change === "revoke") f.agents.updateProject(f.project.id, { permissions: "deny based.mail_send" });
    if (change === "effect") f.action.write = false;
    expect(await live.approve(f.id, approval.callID, change !== "decline", approval)).toBe(true);
    await work;
    expect(f.data().status).toBe("failed");
    expect(f.host.call).not.toHaveBeenCalled();
    expect(live.pendingApprovals).toHaveLength(0);
  } finally { await live.shutdown(); }
});

it("does not accept an altered offline answer that retains both IDs", async () => {
  const f = fixture();
  const q = await f.ask();
  const block = f.sync.store.blocks.get(f.id)!;
  const next = { ...f.data(), status: "queued", resume: { ...q, ok: true, arguments: { ...notice, text: "Room 2" } } };
  delete next.approval;
  f.sync.push({ records: [{ kind: "block", data: { ...block, props: { run: next } } }] });
  expect(f.data()).toMatchObject({ status: "needsYou", approval: q });
  expect(f.host.call).not.toHaveBeenCalled();
});

it("keeps an unconfirmed external effect blocked after a lost response and a misleading success message", async () => {
  const f = fixture("mcp__studio__post");
  f.action.lost = true;
  await f.approve(await f.ask());
  await f.runner.start(f.id);
  expect(f.data()).toMatchObject({ status: "failed", result: APPROVED_UNCONFIRMED, pendingEffect: expect.any(String) });
  expect(f.agents.retryRun(f.id)?.data.status).toBe("failed");
  await f.runner.tick();
  await vi.waitFor(() => expect(f.runner.activeRuns).toEqual([]));
  expect(f.host.call).toHaveBeenCalledTimes(1);
});

it("requires a fresh decision for a distinct call with identical content", async () => {
  const f = fixture();
  const original = await f.ask();
  await f.approve(original);
  f.action.callID = "another-call";
  await f.runner.start(f.id);
  expect(f.host.call).not.toHaveBeenCalled();
  expect(f.data().approval?.callID).toBe("another-call");
  expect(f.data().approval?.scope?.id).not.toBe(original.scope?.id);
});

it("resumes the stored call ID exactly once before asking the API model to summarize its receipt", async () => {
  const f = fixture();
  const original = await f.ask();
  await f.approve(original);
  const receipts: string[] = [];
  const scheduler = new Scheduler(f.sync.store, {
    ledger: new EffectLedger(f.sync.db),
    effectInput: (_, input) => ({ input, connection: f.action.connection }),
    engine: ({ policy }) => new ModelEngine({ policy, tools: f.host, model: "test", provider: {
      id: "local", displayName: "Local", models: ["test"],
      stream: async messages => {
        for (const msg of messages) if (msg.role === "tool" && msg.content === "Receipt 1") receipts.push(msg.toolCallID!);
        return { message: { role: "assistant", content: "Confirmed with receipt 1" }, thinking: "", usage: { inputTokens: 2, outputTokens: 1 } };
      },
    } }),
  });
  try {
    await scheduler.runner!.start(f.id);
    expect(f.host.call).toHaveBeenCalledTimes(1);
    expect(receipts).toEqual([original.callID]);
    expect(f.data().status).toBe("done");
  } finally { await scheduler.stop(); }
});
