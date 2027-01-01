// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { createHash } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { AgentStore, fromMs, ScriptedEngine, ModelEngine, WorkspaceTools } from "@based/brain";
import { workspaceEvents, changeWorkspaceEvent } from "@based/brain/calendar";
import { plainText } from "@based/core";
import { FakeMailTransport, MAIL_EVENTS_PER_SYNC } from "../src/mail/index.js";
import { get, startApp } from "./helpers.js";
import { accountInput, ME, until } from "./mail-helpers.js";

const apps = new Set<Awaited<ReturnType<typeof startApp>>>();
afterEach(async () => { for (const app of apps) await app.close(); apps.clear(); });
const result = { draft: "Bis morgen!", summary: "Anna fragt nach einem Termin.", task: "Termin abstimmen" };

function setup(flags = "") {
  const db = join(mkdtempSync(join(tmpdir(), "mail-routines-")), "workspace.sqlite");
  const transport = new FakeMailTransport();
  const box = transport.mailbox(ME);
  let now = Date.now();
  const start = async (answer: object | null = result, local?: ModelEngine) => {
    const model = Object.assign(new ScriptedEngine({ script: [{ text: JSON.stringify(answer) }] }), { modelRef: "chatgpt/auto" });
    const app = await startApp({
      db, nowMillis: () => now, mail: { transport, now: () => now, pollMs: 25, retryMs: 10, inboxLimit: 10 }, scheduleEvery: 75,
      ...(answer ? { agentEngine: () => () => local ?? model } : {}),
    });
    apps.add(app);
    const agents = new AgentStore(app.sync.store, () => now);
    let [account] = await app.mail.accounts();
    if (!account) {
      agents.saveMain(d => { d.permissions.mode = "free"; });
      agents.createSchedule("Reply", "", "[mail:triage] " + flags + " Summarise, create one task and prepare a reply.", {
        trigger: { kind: "event", event: "mail.received", titleContains: "Plan" },
      });
      account = await app.mail.addAccount(accountInput());
    }
    await until(async () => (await app.mail.accounts())[0]?.state === "connected");
    const stop = async () => { apps.delete(app); await app.close(); now += 310000; };
    const verify = async (expectedDraft = result.draft) => {
      const run = await until(() => agents.runs().find(r => ["done", "failed", "needsYou"].includes(r.data.status)));
      expect(run.data.result).toContain(result.summary);
      expect(run.data.status).toBe("done");
      expect(agents.runs()).toHaveLength(1);
      const task = app.sync.store.blocks.get(String(run.data.mailTaskID))!;
      expect(plainText(task.text)).toBe(result.task);
      expect(app.sync.store.children(task.parent!)).toHaveLength(1);
      expect((await new WorkspaceTools(app.sync.store).call("get_run", { run_id: run.id })).text).toContain(result.summary);
      expect((await app.mail.reviewBatch(account.id)).rows.map(r => r.text)).toEqual([expectedDraft]);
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
  await until(() => before.agents.runs()[0]?.data.result?.includes("Waiting for a subscription"));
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

const startMs = Date.now() + 86400000;
const endMs = startMs + 3600000;
const appointment = { title: "Planning", start: new Date(startMs).toISOString(), end: new Date(endMs).toISOString() };
const proposal = { ...result, appointment };

it("links the mail, task and run, resumes approval after a restart and books once without sending anything", async () => {
  const { start, deliver } = setup("[calendar:review]");
  const before = await start(proposal);
  await deliver();
  const pending = await until(() => before.agents.runs().find(r => r.data.status === "needsYou"));
  const taskID = pending.data.mailTaskID;
  expect(pending.data.approval).toMatchObject({ name: "workspace_calendar_create_event", arguments: { ...appointment, taskID } });
  const links = await get(before.app.url + "/mail/v1/task-links?runID=" + pending.id);
  expect(links.body?.links).toEqual([expect.objectContaining({ rowID: taskID, runID: pending.id, accountID: before.account.id })]);
  expect(workspaceEvents(before.app.sync.store)).toHaveLength(0);
  await before.stop();
  const after = await start();
  const runner = after.app.scheduler.runner!;
  await until(() => runner.pendingApprovals.length);
  runner.approve(pending.id, pending.data.approval!.callID, true);
  runner.approve(pending.id, pending.data.approval!.callID, true);
  await until(() => ["failed", "done"].includes(after.agents.run(pending.id)!.data.status));
  expect(after.agents.run(pending.id)?.data.result).toContain("saved in the Based calendar");
  expect(await after.verify("Vielen Dank für den Terminvorschlag. Ich prüfe meine Verfügbarkeit und melde mich dazu.")).toBe(pending.id);
  expect(after.model.requests).toHaveLength(0);
  expect(workspaceEvents(after.app.sync.store)).toMatchObject([{ taskID, startMs, endMs, title: "Planning" }]);
});

it.each(["conflict", "refusal", "modified"] as const)("doesn't book after a %s decision", async reason => {
  const { start, deliver, box } = setup("[calendar:review]");
  const { app, agents } = await start(proposal);
  await deliver();
  const runner = app.scheduler.runner!;
  const pending = await until(() => runner.pendingApprovals[0]);
  if (reason === "conflict") changeWorkspaceEvent(app.sync.store, {
    kind: "create", fields: { title: "Busy", startMs, endMs, allDay: false },
  });
  if (reason === "modified") {
    const approval = agents.run(pending.runID)!.data.approval!;
    agents.updateRun(pending.runID, { approval: { ...approval, arguments: { ...appointment, title: "Changed" } } });
    runner.syncStored(agents.runs());
  }
  runner.approve(pending.runID, pending.call.id, reason !== "refusal");
  await until(() => agents.run(pending.runID)?.data.status === "failed");
  expect(workspaceEvents(app.sync.store).map(e => e.title)).toEqual(reason === "conflict" ? ["Busy"] : []);
  expect(box.sent).toHaveLength(0);
});

it("rejects an offset-free suggestion and unrequested appointments", async () => {
  for (const [flags, slot] of [["[calendar:review]", { ...appointment, start: appointment.start.slice(0, -1) }], ["", appointment]] as const) {
    const { start, deliver } = setup(flags);
    const { app, agents, stop } = await start({ ...result, appointment: slot });
    await deliver();
    await until(() => agents.runs().some(r => r.data.status === "failed"));
    expect(workspaceEvents(app.sync.store)).toEqual([]);
    await stop();
  }
});

it("only uses an explicitly opted-in Ollama model without any tools or provider fallback", async () => {
  const { start, deliver } = setup("[model:ollama]");
  const stream = vi.fn(async () => ({
    message: { role: "assistant" as const, content: JSON.stringify(result) },
    usage: { inputTokens: 20, outputTokens: 12 }, thinking: "",
  }));
  const local = Object.assign(new ModelEngine({
    provider: { id: "ollama", displayName: "Ollama", models: ["model"], stream }, model: "model",
  }), { modelRef: "ollama/model" });
  const before = await start(result, local);
  await deliver();
  await before.verify();
  expect(stream).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tools: [] }));
  expect(stream).toHaveBeenCalledTimes(1);
  await before.stop();
  const after = await start();
  await deliver("second");
  await until(() => after.agents.runs().find(r => r.data.status === "failed" && r.data.result?.includes("Ollama")));
  expect(after.model.requests).toHaveLength(0);
});

it("never stages a model commitment for an unconfirmed appointment", async () => {
  const { start, deliver, box } = setup("[calendar:review]");
  const day = appointment.start.slice(0, 10);
  const slot = { title: "Planning", start: day + "T10:00+01:00", end: day + "T10:30+01:00" };
  const { app, agents, account } = await start({ ...result, appointment: slot, language: "en", draft: "I will attend!" });
  await deliver();
  const pending = await until(() => agents.runs().find(r => r.data.status === "needsYou"));
  expect(pending.data.approval?.arguments).toMatchObject(slot);
  const drafts = (await app.mail.reviewBatch(account.id)).rows;
  expect(drafts.map(d => d.text)).toEqual(["Thank you for suggesting a time. I’ll check my availability and get back to you."]);
  expect(box.sent).toHaveLength(0);
  expect(workspaceEvents(app.sync.store)).toEqual([]);
});

it("distinguishes a missing calendar decision from a deliberate null", async () => {
  const { start, deliver, box } = setup("[calendar:review]");
  const first = await start({ ...result, draft: "I will attend!" });
  await deliver();
  await until(() => first.agents.runs().find(r => r.data.status === "failed"));
  expect((await first.app.mail.reviewBatch(first.account.id)).rows).toEqual([]);
  await first.stop();
  const second = await start({ ...result, appointment: null });
  await deliver("two");
  await until(() => second.agents.runs().some(r => r.data.status === "done"));
  expect((await second.app.mail.reviewBatch(second.account.id)).rows.map(d => d.text)).toEqual([result.draft]);
  expect(box.sent).toHaveLength(0);
  expect(workspaceEvents(second.app.sync.store)).toEqual([]);
});

// 25.12.2026 (zweite Meinung zu PR 370, Befund 6): zwischen Ankunft und Zustellung kann die Routine eine andere sein.
it("drops a delayed delivery when the routine no longer matches the mail, and keeps it otherwise", async () => {
  const s = setup();
  const one = await s.start(null);
  const reply = one.agents.schedules()[0]!;
  const add = (name: string, prompt = "Old instructions.") => one.agents.createSchedule(name, "", prompt, { trigger: { kind: "event", event: "mail.received", titleContains: "Plan" } });
  const clock = add("Clock"), filter = add("Filter"), stays = add("Stays");
  const broken = vi.spyOn(one.app.scheduler, "deliverMail").mockImplementation(() => { throw new Error("busy"); });
  s.deliver();
  await until(() => broken.mock.calls.length >= 4);
  one.agents.updateSchedule(reply.id, { trigger: { kind: "event", event: "mail.received", titleContains: "Invoice" } });
  one.agents.updateSchedule(clock.id, { trigger: null, when: "daily 07:00", prompt: "New instructions." });
  one.agents.updateSchedule(filter.id, { trigger: { kind: "event", event: "mail.received", titleContains: "Invoice" } });
  await one.stop();
  const two = await s.start(null);
  await until(() => two.agents.runs().some((r) => r.data.scheduleID === stays.id));
  expect(two.agents.runs().filter((r) => (r.data.trigger as { event?: string }).event === "mail.received").map((r) => r.data.scheduleID)).toEqual([stays.id]);
  const db = (two.app.mail as unknown as { store: { db: { all(q: string): Record<string, unknown>[] } } }).store.db;
  expect(db.all("SELECT * FROM mail_routine_pending")).toHaveLength(0);
  expect(db.all("SELECT * FROM mail_triage WHERE active=1")).toHaveLength(0);
});

const triageRows = (app: Awaited<ReturnType<typeof startApp>>) => (app.mail as unknown as { store: { db: { all(q: string): Record<string, unknown>[] } } }).store.db.all("SELECT * FROM mail_triage");

it("keeps a prepared answer for the mail it was written for", async () => {
  const { start, deliver, box } = setup();
  const before = await start();
  const draft = vi.spyOn(before.app.mail, "prepareReply").mockImplementation(() => new Promise<void>(() => {}));
  await deliver();
  await until(() => draft.mock.calls.length);
  await before.stop();
  box.expunge("INBOX", 1);
  await box.deliver({ from: "anna@example.org", messageId: "<one@example.org>", subject: "Plan", text: "A different question.", date: Date.now() });
  const after = await start();
  const run = await until(() => after.agents.runs().find(r => ["done", "failed"].includes(r.data.status)));
  expect([run.data.status, run.data.mailTaskID]).toEqual(["failed", undefined]);
  expect((await after.app.mail.reviewBatch(after.account.id)).rows).toEqual([]);
});

it.each(["routine", "rights", "lease"] as const)("checks the %s again after the model answered", async (what) => {
  const { start, deliver } = setup();
  const { agents, app, account, model } = await start();
  const answer = model.run.bind(model);
  const inference = vi.spyOn(model, "run").mockImplementation(async function* (...args) {
    yield* answer(...args);
    if (what === "routine") agents.updateSchedule(agents.schedules()[0]!.id, { enabled: false });
    else if (what === "rights") agents.saveMain(d => { d.permissions.mode = "askEdits"; });
    else agents.updateRun(agents.runs()[0]!.id, { lease: { owner: "server:other", until: fromMs(Date.now()) + 300 } });
  });
  const prepare = vi.spyOn(app.mail, "prepareReply");
  await deliver();
  await until(() => model.requests.length);
  if (what === "lease") await new Promise(r => setTimeout(r, 300));
  else if (what === "rights") {
    // The server cancels on revocation before triage can report its own permission failure.
    await until(() => agents.runs()[0]?.data.status === "cancelled");
    expect(inference).toHaveBeenCalledOnce();
    expect(inference.mock.calls[0]![1].aborted).toBe(true);
  } else await until(() => agents.runs()[0]?.data.status === "failed");
  expect(prepare).not.toHaveBeenCalled();
  expect(triageRows(app).map(r => r.answer)).toEqual([null]);
  expect(agents.runs()[0]!.data.mailTaskID).toBeUndefined();
  expect((await app.mail.reviewBatch(account.id)).rows).toEqual([]);
});

it("handles two senders with the same Message-ID as two mails", async () => {
  const { start, deliver, box } = setup();
  const { agents, app } = await start();
  await deliver();
  await until(() => agents.runs().some(r => r.data.status === "done"));
  await box.deliver({ from: "bob@example.org", messageId: "<one@example.org>", subject: "Plan B", text: "Lunch?", date: Date.now() });
  await until(() => agents.runs().length === 2);
  await deliver();
  await until(async () => (await app.mail.folders()).some(f => f.role === "inbox" && f.total === 3));
  await new Promise(r => setTimeout(r, 200));
  expect(agents.runs()).toHaveLength(2);
});

it("does not repeat a mail that an earlier version already handed to the routine", async () => {
  const { start, deliver, box } = setup();
  const { agents, app, account } = await start(null);
  const key = createHash("sha256").update(JSON.stringify([account.id, "<one@example.org>"])).digest("hex");
  const event = { messageId: "old", key, accountID: account.id, account: account.email, subject: "Plan", from: { address: "anna@example.org" } };
  expect(app.scheduler.mailReceived(event)).toBe(1);
  await deliver();
  await box.deliver({ from: "anna@example.org", messageId: "<two@example.org>", subject: "Plan", text: "Next", date: Date.now() });
  await until(() => agents.runs().length === 2);
  await new Promise(r => setTimeout(r, 200));
  expect(agents.runs()).toHaveLength(2);
});
