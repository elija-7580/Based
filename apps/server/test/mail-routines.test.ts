// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { AgentStore, causeOf, WorkspaceTools, mailRevision, ScriptedEngine } from "@based/brain";
import { mailToolHost } from "@based/brain/mail";
import { FakeMailTransport, MAIL_EVENTS_PER_SYNC } from "../src/mail/index.js";
import { mailPlan } from "../src/mail/plan.js";
import { startApp } from "./helpers.js";
import { accountInput, ME, until } from "./mail-helpers.js";

const apps = new Set<Awaited<ReturnType<typeof startApp>>>();
afterEach(async () => { for (const app of apps) await app.close(); apps.clear(); });

const setup = () => {
  const db = join(mkdtempSync(join(tmpdir(), "mail-routines-")), "workspace.sqlite");
  const transport = new FakeMailTransport();
  const box = transport.mailbox(ME);
  const now = Date.now();
  const start = async (answer: object, mailAutoSend?: string) => {
    const model = new ScriptedEngine({ script: [{ text: JSON.stringify(answer) }] });
    const app = await startApp({
      db, nowMillis: () => now, mail: { transport, now: () => now, pollMs: 3_600_000 }, scheduleEvery: 3_600_000, mailAutoSend,
      agentEngine: (store, ctx) => ({ policy, runID }) => mailPlan(model, new AgentStore(store).run(runID!)!.data, mailToolHost(ctx.mail!), policy),
    });
    apps.add(app);
    const agents = new AgentStore(app.sync.store, () => now);
    let [account] = await app.mail.accounts();
    account ??= await app.mail.addAccount(accountInput());
    await until(async () => (await app.mail.accounts())[0]?.state === "connected");
    return { agents, account, app, model, stop: async () => { apps.delete(app); await app.close(); } };
  };
  const deliver = (id: string, subject = "Plan") => box.deliver({ from: "anna@example.org", messageId: "<" + id + "@example.org>", subject, text: "Meeting?" });
  return { start, deliver, box };
};

const trigger = { kind: "event" as const, event: "mail.received", titleContains: "Plan" };
const send = { action: "send", to: "team@example.org", subject: "Review", text: "Today" };

it("recovers unacknowledged deliveries after restart and never drafts again for the same Message-ID", async () => {
  const { start, deliver } = setup();
  const before = await start({});
  before.agents.saveMain((d) => { d.permissions.mode = "free"; });
  const rule = before.agents.createSchedule("Reply", "", "Draft a response", { trigger });
  const fail = vi.spyOn(before.app.scheduler, "deliverMail").mockImplementation(() => { throw new Error("Fixture"); });
  await deliver("one");
  await until(() => fail.mock.calls.length);
  expect(before.model.requests).toHaveLength(0);
  await before.stop();
  const after = await start({ action: "draft", text: "Let's talk." });
  const run = await until(() => after.agents.runs().find((r) => r.data.status === "done"));
  expect(run.data.scheduleID).toBe(rule.id);
  expect(causeOf(run.data)?.subjectID).toBeTruthy();
  expect((await new WorkspaceTools(after.agents.store).call("get_run", { run_id: run.id })).text).toContain("Saved a draft in Drafts");
  await deliver("one");
  await after.app.mail.syncAccount(after.account.id);
  expect(after.agents.runs()).toHaveLength(1);
  expect(after.model.requests).toHaveLength(1);
  expect((await after.app.mail.threads({ folder: "drafts" })).threads).toHaveLength(1);
});

it("persists a human approval and never asks the model to repeat approved arguments", async () => {
  const { start, deliver, box } = setup();
  const before = await start(send);
  before.agents.saveMain((d) => { d.permissions = { mode: "free", rules: "allow based.*" }; });
  before.agents.createSchedule("Reply", "", "Send", { trigger });
  await deliver("one");
  const run = await until(() => before.agents.runs().find((r) => r.data.approval));
  expect(box.sent).toHaveLength(0);
  await before.stop();
  const after = await start({ ...send, to: "changed@example.org" });
  await after.app.scheduler.cycle();
  const approve = () => after.app.scheduler.runner!.approve(run.id, run.data.approval!.callID, true);
  approve(); approve();
  await until(() => after.agents.run(run.id)?.data.status === "done");
  expect(box.sent).toHaveLength(1);
  expect(box.sent[0]?.to).toEqual([send.to]);
  expect(after.model.requests).toHaveLength(0);
});

it("auto-sends only once to the exact account, destination and routine revision explicitly authorized", async () => {
  const { start, deliver, box } = setup();
  const before = await start({});
  before.agents.saveMain((d) => { d.permissions = { mode: "free", rules: "allow based.*" }; });
  const rule = before.agents.createSchedule("Reply", "", "Send", { trigger });
  const grant = JSON.stringify([{ routine: rule.id, revision: mailRevision(rule), account: before.account.id, to: send.to }]);
  await before.stop();
  const first = await start(send, grant);
  expect(mailRevision(first.agents.schedules()[0]!)).toBe(mailRevision(rule));
  await deliver("one");
  await until(() => first.agents.runs().find((r) => r.data.status === "done"));
  expect(box.sent).toHaveLength(1);
  await deliver("one");
  await first.app.mail.syncAccount(first.account.id);
  await first.stop();
  const second = await start({ ...send, to: "other@example.org" }, grant);
  await deliver("two");
  await until(() => second.agents.runs().find((r) => r.data.status === "needsYou"));
  await second.stop();
  const third = await start(send, grant);
  third.agents.updateSchedule(rule.id, { prompt: "Changed" });
  await deliver("three");
  await until(() => third.agents.runs().filter((r) => r.data.status === "needsYou").length === 2);
  expect(box.sent).toHaveLength(1);
});

it("matches messages older than the notification buffer after downtime, without a model for nonmatches", async () => {
  const { start, deliver } = setup();
  const before = await start({});
  before.agents.saveMain((d) => { d.permissions.mode = "free"; });
  before.agents.createSchedule("Sort", "", "Archive", { trigger });
  await before.stop();
  await deliver("first");
  for (let i = 0; i <= MAIL_EVENTS_PER_SYNC; i++) await deliver("extra" + i, "Other");
  const after = await start({ action: "archive" });
  await until(() => after.agents.runs().find((r) => r.data.status === "done"));
  expect(after.model.requests).toHaveLength(1);
  expect((await after.app.mail.threads({ folder: "archive" })).threads[0]?.subject).toBe("Plan");
});
