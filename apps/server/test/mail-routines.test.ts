// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { AgentStore, fromMs, ScriptedEngine, WorkspaceTools } from "@based/brain";
import { plainText } from "@based/core";
import { FakeMailTransport, MAIL_EVENTS_PER_SYNC } from "../src/mail/index.js";
import { startApp } from "./helpers.js";
import { accountInput, ME, until } from "./mail-helpers.js";

const apps = new Set<Awaited<ReturnType<typeof startApp>>>();
afterEach(async () => { for (const app of apps) await app.close(); apps.clear(); });
const result = { draft: "Bis morgen!", summary: "Anna fragt nach einem Termin.", task: "Termin abstimmen" };

function setup() {
  const db = join(mkdtempSync(join(tmpdir(), "mail-routines-")), "workspace.sqlite");
  const transport = new FakeMailTransport();
  const box = transport.mailbox(ME);
  let now = Date.now();
  const start = async (answer: object | null = result) => {
    const model = Object.assign(new ScriptedEngine({ script: [{ text: JSON.stringify(answer) }] }), { modelRef: "chatgpt/auto" });
    const app = await startApp({
      db, nowMillis: () => now, mail: { transport, now: () => now, pollMs: 25, retryMs: 10, inboxLimit: 10 }, scheduleEvery: 75,
      ...(answer ? { agentEngine: () => () => model } : {}),
    });
    apps.add(app);
    const agents = new AgentStore(app.sync.store, () => now);
    let [account] = await app.mail.accounts();
    if (!account) {
      agents.saveMain(d => { d.permissions.mode = "free"; });
      agents.createSchedule("Reply", "", "[mail:triage] Summarise, create one task and prepare a reply.", {
        trigger: { kind: "event", event: "mail.received", titleContains: "Plan" },
      });
      account = await app.mail.addAccount(accountInput());
    }
    await until(async () => (await app.mail.accounts())[0]?.state === "connected");
    const stop = async () => { apps.delete(app); await app.close(); now += 310000; };
    const verify = async () => {
      const run = await until(() => agents.runs().find(r => ["done", "failed", "needsYou"].includes(r.data.status)));
      expect(run.data.result).toContain(result.summary);
      expect(run.data.status).toBe("done");
      expect(agents.runs()).toHaveLength(1);
      const task = app.sync.store.blocks.get(String(run.data.mailTaskID))!;
      expect(plainText(task.text)).toBe(result.task);
      expect(app.sync.store.children(task.parent!)).toHaveLength(1);
      expect((await new WorkspaceTools(app.sync.store).call("get_run", { run_id: run.id })).text).toContain(result.summary);
      expect((await app.mail.reviewBatch(account.id)).rows.map(r => r.text)).toEqual([result.draft]);
      expect(box.sent).toHaveLength(0);
      return run.id;
    };
    return { agents, account, app, model, stop, verify };
  };
  const deliver = (id = "one", subject = "Plan") => box.deliver({ from: "anna@example.org", messageId: "<" + id + "@example.org>", subject, text: "Meeting?", date: now - 1000 });
  return { start, deliver, transport, box };
}

it("handles overlapping IDLE, poll, different UIDs and reconnect with one draft and one task", async () => {
  const { start, deliver, transport } = setup();
  const { app, account, verify, model } = await start();
  await Promise.all([deliver(), deliver(), app.mail.syncAccount(account.id)]);
  await verify();
  transport.dropAll();
  await deliver();
  await until(async () => (await app.mail.folders()).some(f => f.role === "inbox" && f.total === 3));
  await verify();
  expect(model.requests).toHaveLength(1);
});

it("replays an interrupted handoff even after more than the notification and cache windows", async () => {
  const { start, deliver } = setup();
  const before = await start();
  const fail = vi.spyOn(before.app.scheduler, "deliverMail").mockImplementation(() => { throw new Error("Fixture"); });
  await deliver();
  await until(() => fail.mock.calls.length);
  await before.stop();
  for (let i = 0; i <= MAIL_EVENTS_PER_SYNC; i++) await deliver("extra" + i, "Other");
  const after = await start();
  await after.verify();
  expect(after.model.requests).toHaveLength(1);
});

it("resumes the same interrupted run between draft and task without repeating inference", async () => {
  const { start, deliver } = setup();
  const before = await start();
  const prepare = before.app.mail.prepareReply.bind(before.app.mail);
  let entered = false;
  vi.spyOn(before.app.mail, "prepareReply").mockImplementation(async (...args) => {
    await prepare(...args);
    entered = true;
    await new Promise<void>(() => {});
  });
  await deliver();
  await until(() => entered);
  const run = before.agents.runs()[0]!;
  expect(run.data.status).toBe("running");
  // A different process died with its lease still persisted. Graceful shutdown cannot release that lease.
  before.agents.updateRun(run.id, { lease: { owner: "server:crashed", until: fromMs(Date.now()) + 300 } });
  await before.stop();
  const after = await start();
  expect(await after.verify()).toBe(run.id);
  expect(after.model.requests).toHaveLength(0);
});

it("does not turn a send instruction into an action", async () => {
  const { start, deliver, box } = setup();
  const { agents, app, account } = await start({ ...result, action: "send" });
  await deliver();
  await until(() => agents.runs().some(r => r.data.status === "failed"));
  expect((await app.mail.reviewBatch(account.id)).rows).toEqual([]);
  expect(box.sent).toHaveLength(0);
});

it("filters a whole offline batch before trimming the cache or the notification buffer", async () => {
  const { start, deliver } = setup();
  await (await start()).stop();
  await deliver();
  for (let i = 0; i <= MAIL_EVENTS_PER_SYNC; i++) await deliver("bulk" + i, "Other");
  const after = await start();
  await after.verify();
  expect(after.model.requests).toHaveLength(1);
});

it("resumes after inference when the provider replaced the UID while offline", async () => {
  const { start, deliver, box } = setup();
  const before = await start();
  const draft = vi.spyOn(before.app.mail, "prepareReply").mockImplementation(() => new Promise<void>(() => {}));
  await deliver();
  await until(() => draft.mock.calls.length);
  const run = before.agents.runs()[0]!;
  await before.stop();
  box.expunge("INBOX", 1);
  await deliver();
  for (let i = 0; i < 15; i++) await deliver("bulk" + i, "Other");
  const after = await start();
  expect(await after.verify()).toBe(run.id);
  expect(after.model.requests).toHaveLength(0);
});

it("leaves a visible reason until a server engine is available", async () => {
  const { start, deliver } = setup();
  const before = await start(null);
  await deliver();
  await until(() => before.agents.runs()[0]?.data.result?.includes("Abo-Engine"));
  await before.stop();
  const after = await start();
  await after.verify();
});

it("does not fan one reply out to multiple matching triage rules", async () => {
  const { start, deliver } = setup();
  const before = await start();
  before.agents.createSchedule("Also matches", "", "[mail:triage] Reply.", {
    trigger: { kind: "event", event: "mail.received" },
  });
  await deliver();
  await before.verify();
});

it("recognizes a new arrival during a UIDVALIDITY reset without processing old mail", async () => {
  const { start, deliver, box } = setup();
  await deliver("old");
  await (await start()).stop();
  box.resetValidity("INBOX");
  await deliver("new");
  const after = await start();
  await after.verify();
});
