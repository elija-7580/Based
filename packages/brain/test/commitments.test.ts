// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { addRow, derivedID, ensureWorkspaceTasks, MemoryPersistence, pv, rowsOf, setValue, trashPages, WorkspaceStore } from "@based/core";
import { describe, expect, it } from "vitest";
import { AgentStore } from "../src/agents/store.js";
import { WorkspaceTools } from "../src/tools.js";
import { CHECK_IN_ID, CHECK_IN_ROLE } from "../src/agents/checkIn.js";
import { fromMs, MAIN_AGENT_ID, putRecord, RUN_TYPE } from "../src/agents/records.js";
import type { BriefingItem, BriefingSource } from "../src/home/sourceState.js";
import { changeCommitment, commitmentEvidence, commitmentLines, commitmentStates, followUpSince } from "../src/memory/commitments.js";

const hour = 3_600_000;
const start = +new Date(2026, 11, 30, 11);
const nextDay = start + 24 * hour;
const friday = +new Date(2027, 0, 1);
const monday = +new Date(2027, 0, 4);
function setup() {
  const persistence = new MemoryPersistence();
  const open = () => new WorkspaceStore({ node: "device", persistence, now: () => fromMs(start) });
  const store = open();
  const db = store.databases.get(ensureWorkspaceTasks(store)!.databaseID)!;
  const date = db.properties.find(p => p.type === "date" && /due/i.test(p.name))!;
  const taskRowID = addRow(store, db.id, { title: "Send proposal" })!;
  setValue(store, taskRowID, date.id, pv("date", { start: fromMs(friday), includeTime: false, remind: true }));
  const common = { taskRowID, contactID: "anna", projectID: "alpha" };
  const mail: BriefingItem = commitmentEvidence({ ...common, id: "m", title: "Angebot", detail: "Freitag ist bestätigt.", href: "based://mail/m", direction: "in", atMs: start - hour });
  const chat: BriefingItem = commitmentEvidence({ ...common, id: "c", title: "Wie wäre es mit Montag?", href: "based://chat/c", direction: "in", atMs: start - hour / 2 });
  const reply = (title: string) => commitmentEvidence({ ...common, id: "r", href: chat.href, direction: "in", title, atMs: start + hour });
  const source = (source: string, items: BriefingItem[]): BriefingSource => ({ source, account: "account", fromMs: start - 2 * hour, toMs: nextDay + 4 * hour, items });
  const sources = [source("mail", [mail]), source("chat", [chat])];
  const due = (s = store) => s.blocks.get(taskRowID)!.values![date.id];
  const question = () => commitmentStates(store, sources, start)[0]!.conflict!;
  const follow = () => changeCommitment(store, sources, start, { op: "follow", taskRowID, dueMs: nextDay });
  return { store, open, taskRowID, sources, mail, chat, source, reply, due, question, follow, db };
}

describe("one deadline, one follow-up per task", () => {
  it("shows a single question, accepts a correction and reloads the same task and evidence without stale suggestions", () => {
    const t = setup();
    t.sources[1]!.items.push(t.chat);
    const before = t.store.revision;
    const q = t.question();
    expect(t.store.revision).toBe(before);
    expect(q.evidence.map(i => i.id)).toEqual(["m", "c"]);
    expect(q.question).toMatch(/Friday.+Monday/);
    expect(q.proposedMs).toBe(monday);
    expect(commitmentLines(commitmentStates(t.store, t.sources, start))).toHaveLength(1);
    changeCommitment(t.store, t.sources, start, { op: "resolve", taskRowID: t.taskRowID, choice: "accept", key: q.key });
    t.follow();
    const restarted = t.open();
    expect(rowsOf(restarted, t.db.id)).toHaveLength(1);
    expect(t.due(restarted)).toMatchObject({ date: { _0: { day: "2027-01-04", remind: true } } });
    t.sources[0]!.items.push({ ...t.mail, id: "old", atMs: start - 10 });
    t.sources[1]!.items.push(t.reply("Ja, Montag passt."));
    expect(commitmentStates(restarted, t.sources, nextDay)).toMatchObject([{ followUp: { status: "answered" } }]);
    expect(commitmentLines(commitmentStates(restarted, t.sources, nextDay))).toEqual([]);
    changeCommitment(restarted, t.sources, nextDay, { op: "undo", taskRowID: t.taskRowID });
    expect(t.due(restarted)).toMatchObject({ date: { _0: { day: "2027-01-01" } } });
  });

  it("only asks once after a successful visible briefing, still allowing the same choice and an explicit later reminder", () => {
    const t = setup();
    const key = t.question().key;
    const record = (id: string, status: string, quiet: boolean) => t.store.transact("Briefing", tx => putRecord(t.store, tx, RUN_TYPE, id, "Check-in", {
      v: 1, kind: "schedule", status, quiet, agentID: MAIN_AGENT_ID, scheduleID: CHECK_IN_ID, role: CHECK_IN_ROLE,
      startedAt: fromMs(start), briefing: { atMs: start, attention: [key], cursors: [] },
    }));
    record("quiet", "done", true);
    record("failed", "failed", false);
    expect(t.question().question).toContain("?");
    record("visible", "done", false);
    const restarted = t.open();
    const states = commitmentStates(restarted, t.sources, start + hour);
    expect(states[0]?.conflict).toMatchObject({ key, asked: true });
    expect(commitmentLines(states).join()).not.toContain("?");
    changeCommitment(restarted, t.sources, start + hour, { op: "resolve", choice: "later", taskRowID: t.taskRowID, key });
    expect(commitmentStates(restarted, t.sources, nextDay)).toEqual([]);
    const later = commitmentStates(restarted, t.sources, nextDay + hour)[0]!.conflict!;
    expect(later.key).not.toBe(key);
    expect(later.question).toContain("?");
  });

  it("does not mistake quotes, another project, contact or period for this decision or accept a stale choice", () => {
    const t = setup();
    const key = t.question().key;
    for (const other of [{ projectID: "beta" }, { contactID: "other-anna" }, { periodID: "next" }, { quoted: true }]) {
      t.sources[0]!.items = [{ ...t.mail, periodID: "now" }];
      t.sources[1]!.items = [{ ...t.chat, ...other }];
      expect(commitmentStates(t.store, t.sources, start)).toEqual([]);
      expect(() => changeCommitment(t.store, t.sources, start, { op: "resolve", choice: "accept", taskRowID: t.taskRowID, key })).toThrow(/changed/);
    }
    expect(t.reply("> Montag ist bestätigt.")).toMatchObject({ quoted: true });
    expect(t.reply("Abwesenheitsnotiz")).toMatchObject({ reply: "auto" });
  });

  it.each(["keep", "separate", "later"] as const)("remembers %s through a restart without changing the date", choice => {
    const t = setup();
    const before = t.due();
    changeCommitment(t.store, t.sources, start, { op: "resolve", choice, taskRowID: t.taskRowID, key: t.question().key });
    expect(t.due()).toEqual(before);
    expect(commitmentStates(t.open(), t.sources, start + hour)).toEqual([]);
    expect(commitmentStates(t.open(), t.sources, nextDay)).toHaveLength(choice === "later" ? 1 : 0);
  });

  it("checks all channels with their account and interval, including replies in a partial read", () => {
    const t = setup();
    t.follow();
    expect(followUpSince(t.open())).toBe(start);
    const status = (sources: BriefingSource[]) => commitmentStates(t.store, sources, nextDay)[0]!.followUp!;
    const chat = t.sources[1]!, mail = t.sources[0]!;
    for (const missing of [[], [mail], [chat], [mail, { ...chat, account: "elsewhere" }], [chat, { ...mail, gap: "Missing" }],
      [mail, { ...chat, fromMs: start + 1 }], [chat, { ...mail, toMs: nextDay - 1 }]]) {
      expect(status(missing).status).toBe("unknown");
      expect(status(missing).draft).toBeUndefined();
    }
    const automatic = t.reply("Out of office");
    const other = { ...t.reply("Confirmed"), contactID: "other-anna" };
    expect(status([mail, { ...chat, items: [automatic, other] }])).toMatchObject({ status: "due", draft: expect.stringContaining("Send proposal") });
    expect(status([mail, { ...chat, items: [t.reply("Maybe")] }]).status).toBe("unknown");
    const comment = t.reply("Confirmed");
    delete comment.projectID;
    expect(status([mail, { ...chat, items: [comment] }]).status).toBe("answered");
    expect(status([{ ...chat, gap: "Incomplete archive", items: [t.reply("Confirmed")] }]).status).toBe("answered");
    expect(() => t.follow()).toThrow(/already/);
  });

  it("requires a verified answer in the same mail thread when the person is unknown", () => {
    const t = setup();
    delete t.mail.contactID;
    delete t.chat.contactID;
    t.follow();
    const restarted = t.open();
    const status = () => commitmentStates(restarted, t.sources, nextDay)[0]!.followUp!.status;
    t.sources[1]!.items.push(t.reply("Confirmed"));
    expect(status()).toBe("unknown");
    const mail = { ...t.reply("Confirmed"), href: t.mail.href };
    delete mail.contactID;
    t.sources[0]!.items.push(mail);
    expect(status()).toBe("answered");
  });

  it("respects quiet hours, pause, snooze, manual confirmation and task completion", () => {
    const t = setup();
    t.follow();
    const status = (at = nextDay) => commitmentStates(t.store, t.sources, at)[0]?.followUp?.status;
    expect(status(start)).toBe("waiting");
    expect(status(nextDay + 12 * hour)).toBe("waiting");
    changeCommitment(t.store, t.sources, start, { op: "pause", taskRowID: t.taskRowID });
    expect(status()).toBe("paused");
    changeCommitment(t.store, t.sources, start, { op: "snooze", taskRowID: t.taskRowID, dueMs: nextDay + hour });
    expect(status()).toBe("waiting");
    expect(status(nextDay + hour)).toBe("due");
    changeCommitment(t.store, t.sources, nextDay, { op: "answered", taskRowID: t.taskRowID });
    expect(status()).toBe("answered");
    expect(followUpSince(t.store)).toBeUndefined();
    const prop = t.db.properties.find(p => p.type === "status")!;
    setValue(t.store, t.taskRowID, prop.id, pv("status", prop.statusGroups!.at(-1)!.optionIDs[0]!));
    expect(status()).toBeUndefined();
  });

  it("a successful check-in receipt stops further drafts after a source disappears without retaining its contents", () => {
    const t = setup();
    t.follow();
    const receipt = derivedID("reply-received", t.taskRowID, String(nextDay));
    const record = (id: string, status: string) => t.store.transact("Check-in receipt", tx => putRecord(t.store, tx, RUN_TYPE, id, "Check-in", {
      v: 1, kind: "schedule", status, agentID: MAIN_AGENT_ID, scheduleID: CHECK_IN_ID, role: CHECK_IN_ROLE,
      startedAt: fromMs(start + hour), briefing: { atMs: start + hour, attention: [], cursors: [], answered: [receipt] },
    }));
    record("failed", "failed");
    expect(followUpSince(t.open(), nextDay)).toBe(start);
    record("ok", "done");
    const restarted = t.open();
    expect(followUpSince(restarted, start)).toBe(start);
    expect(followUpSince(restarted, nextDay)).toBeUndefined();
    const result = commitmentStates(restarted, [], nextDay);
    expect(result[0]?.followUp?.status).toBe("answered");
    expect(JSON.stringify(result)).not.toMatch(/Freitag|Montag|anna|draft":/);
    restarted.userID = "u-other";
    expect(commitmentStates(restarted, t.sources, nextDay)).toEqual([]);
    trashPages(t.store, [t.taskRowID]);
    expect(commitmentStates(t.store, t.sources, nextDay)).toEqual([]);
  });
});

it("invalidates a choice on a source edit or withdrawal even when the proposed date stays the same", () => {
  const t = setup();
  const key = t.question().key;
  t.chat.revision = "edited";
  expect(t.question().key).not.toBe(key);
  const accept = () => changeCommitment(t.store, t.sources, start, { op: "resolve", choice: "accept", key, taskRowID: t.taskRowID });
  expect(accept).toThrow(/changed/);
  t.sources.pop();
  expect(accept).toThrow(/changed/);
  expect(commitmentStates(t.store, t.sources, start)).toEqual([]);
});

it("deferring a second question does not bring back a rejected proposal or a late old mail", () => {
  const t = setup();
  const resolve = (at: number, choice: "later" | "keep") => changeCommitment(t.store, t.sources, at, {
    op: "resolve", taskRowID: t.taskRowID, choice, key: commitmentStates(t.store, t.sources, at)[0]!.conflict!.key,
  });
  resolve(start, "keep");
  t.sources[1]!.items.push(t.reply("Wie wäre es mit Dienstag?"));
  resolve(start + hour, "later");
  t.sources[0]!.items.push({ ...t.chat, id: "late", atMs: start - 1 });
  const result = commitmentStates(t.open(), t.sources, nextDay + hour);
  expect(result[0]?.conflict?.question).toContain("Tuesday");
  expect(result[0]?.conflict?.evidence.map(i => i.id)).toEqual(["m", "r"]);
});

it("only manual send confirmation advances one cycle, even after restart and duplicate delivery", () => {
  const t = setup();
  t.follow();
  const state = () => commitmentStates(t.store, t.sources, nextDay);
  const key = state()[0]!.followUp!.key!;
  expect(commitmentLines(state()).join()).toContain(key);
  expect(followUpSince(t.open())).toBe(start);
  const action = { op: "confirm_sent" as const, key, taskRowID: t.taskRowID, sentMs: nextDay, dueMs: nextDay + hour };
  const confirm = (changes = {}) => changeCommitment(t.store, t.sources, nextDay, { ...action, ...changes });
  expect(() => confirm({ sentMs: nextDay + 1 })).toThrow();
  expect(() => confirm({ sentMs: start })).toThrow();
  expect(() => confirm({ key: "stale" })).toThrow();
  expect(() => changeCommitment(t.store, [], nextDay, action)).toThrow();
  expect(followUpSince(t.open())).toBe(start);
  confirm();
  const reopened = t.open();
  expect(followUpSince(reopened, nextDay)).toBe(nextDay);
  expect(rowsOf(reopened, t.db.id)).toHaveLength(1);
  const next = commitmentStates(reopened, t.sources, nextDay + hour)[0]!.followUp!;
  expect(next.status).toBe("due");
  expect(next.key).not.toBe(key);
  expect(() => changeCommitment(reopened, t.sources, nextDay + hour, { ...action, dueMs: nextDay + 2 * hour })).toThrow();
  const reply = { ...t.reply("Passt."), atMs: nextDay + 1 };
  t.sources[1]!.items.push(reply, reply);
  const answered = commitmentStates(reopened, t.sources, nextDay + hour)[0]!.followUp!;
  expect(answered.status).toBe("answered");
  expect(answered.draft).toBeUndefined();
  expect(() => changeCommitment(reopened, t.sources, nextDay + hour, {
    ...action, key: next.key!, sentMs: nextDay + hour, dueMs: nextDay + 2 * hour,
  })).toThrow();
});

it("consumes approval for the exact send confirmation once through the main conversation tool", async () => {
  const t = setup();
  t.sources[1]!.account = "workspace";
  changeCommitment(t.store, t.sources, start - hour / 4, { op: "follow", taskRowID: t.taskRowID, dueMs: start });
  const key = commitmentStates(t.store, t.sources, start)[0]!.followUp!.key!;
  const agents = new AgentStore(t.store, () => start);
  const run = agents.say("Sent just now. Remind me tomorrow.");
  const name = "manage_commitment";
  const args = { id: t.taskRowID, op: "confirm_sent", sent: new Date(start).toISOString(), due: new Date(nextDay).toISOString(), key };
  agents.updateRun(run.id, { status: "running", lease: { owner: "demo", until: fromMs(start + hour) }, grantedCall: { name, arguments: args } });
  const tools = new WorkspaceTools(t.store, { commitmentApprovals: true });
  const call = (input = args) => tools.callForRun(run.id, name, input, undefined, [t.sources[0]!]);
  expect((await call({ ...args, key: "different" })).isError).toBe(true);
  expect(await call()).toMatchObject({ isError: false, text: expect.stringContaining("No message sent") });
  expect((await call()).isError).toBe(true);
  expect(followUpSince(t.open())).toBe(start);
});

it("binds a deadline choice to the account and direction without exposing the account", () => {
  const t = setup();
  const key = t.question().key;
  t.sources.reverse();
  expect(t.question().key).toBe(key);
  t.sources[0]!.account = "another-account";
  expect(t.question().key).not.toBe(key);
  expect(JSON.stringify(t.question())).not.toContain("another-account");
  t.sources[0]!.account = "account";
  t.chat.direction = "out";
  expect(t.question().key).not.toBe(key);
});

it("rechecks the channel set for a send confirmation and respects gaps in duplicate feeds", () => {
  const t = setup();
  t.follow();
  const current = () => commitmentStates(t.store, t.sources, nextDay)[0]!.followUp!;
  const key = current().key!;
  t.sources.push({ ...t.sources[1]!, gap: "Partial" });
  expect(current().status).toBe("unknown");
  t.sources.pop();
  t.sources.push({ ...t.sources[1]!, account: "new", items: [] });
  expect(current().key).not.toBe(key);
  expect(() => changeCommitment(t.store, t.sources, nextDay, {
    op: "confirm_sent", taskRowID: t.taskRowID, key, sentMs: nextDay, dueMs: nextDay + hour,
  })).toThrow(/current follow-up/);
});

it("distinguishes a proposed weekday from a sender confirmation and rejects choices after a task rename", () => {
  const t = setup();
  const key = t.question().key;
  const text = commitmentLines(commitmentStates(t.store, t.sources, start)).join();
  expect(text).toContain("confirmation by sender");
  expect(text).toContain("proposal only");
  t.store.setText(t.taskRowID, "Another agreement");
  expect(() => changeCommitment(t.store, t.sources, start, { op: "resolve", taskRowID: t.taskRowID, choice: "accept", key })).toThrow(/changed/);
  expect(t.due()).toMatchObject({ date: { _0: { day: "2027-01-01" } } });
});

it("does not accept an unrelated mailbox or a chat reusing the linked thread URL", () => {
  const t = setup();
  delete t.mail.contactID;
  delete t.chat.contactID;
  t.follow();
  const reply = { ...t.reply("Confirmed"), href: t.mail.href };
  delete reply.contactID;
  for (const outside of [{ ...t.sources[0]!, account: "other", items: [reply] }, { ...t.sources[1]!, items: [reply] }]) {
    expect(commitmentStates(t.store, [...t.sources, outside], nextDay)[0]!.followUp?.status).toBe("unknown");
  }
});

it("discards the suggested draft without sending, pausing, moving or duplicating the reminder", () => {
  const t = setup();
  t.follow();
  const key = commitmentStates(t.store, t.sources, nextDay)[0]!.followUp!.key!;
  const discard = { op: "discard" as const, taskRowID: t.taskRowID, key };
  expect(() => changeCommitment(t.store, t.sources, nextDay, { ...discard, key: "stale" })).toThrow(/draft/);
  changeCommitment(t.store, t.sources, nextDay, discard);
  const reopened = t.open();
  const state = commitmentStates(reopened, t.sources, nextDay);
  expect(state[0]?.followUp).toMatchObject({ status: "due", dueMs: nextDay, key });
  expect(state[0]?.followUp?.draft).toBeUndefined();
  expect(commitmentLines(state).join()).not.toContain("Unsent draft");
  expect(followUpSince(reopened, nextDay)).toBe(start);
  expect(() => changeCommitment(reopened, t.sources, nextDay, discard)).toThrow(/draft/);
  changeCommitment(reopened, t.sources, nextDay, { op: "snooze", taskRowID: t.taskRowID, dueMs: nextDay + hour });
  expect(commitmentStates(reopened, t.sources, nextDay + hour)[0]?.followUp?.draft).toContain("Send proposal");
  expect(rowsOf(reopened, t.db.id)).toHaveLength(1);
});

it("requires the specific discard approval in the main conversation without consuming a waiting period", async () => {
  const t = setup();
  t.sources[1]!.account = "workspace";
  const since = start - hour / 4;
  changeCommitment(t.store, t.sources, since, { op: "follow", taskRowID: t.taskRowID, dueMs: start });
  const key = commitmentStates(t.store, t.sources, start)[0]!.followUp!.key!;
  const agents = new AgentStore(t.store, () => start);
  const run = agents.say("Discard this draft but keep the reminder.");
  const name = "manage_commitment";
  const args = { id: t.taskRowID, op: "discard", key };
  agents.updateRun(run.id, { status: "running", lease: { owner: "demo", until: fromMs(start + hour) }, grantedCall: { name, arguments: args } });
  const tools = new WorkspaceTools(t.store, { commitmentApprovals: true });
  const call = (input = args) => tools.callForRun(run.id, name, input, undefined, [t.sources[0]!]);
  expect((await call({ ...args, op: "pause" })).isError).toBe(true);
  expect(await call()).toMatchObject({ isError: false, text: expect.stringContaining("No message sent") });
  expect((await call()).isError).toBe(true);
  const reopened = t.open();
  expect(followUpSince(reopened)).toBe(since);
  expect(commitmentStates(reopened, t.sources, start)[0]?.followUp?.draft).toBeUndefined();
});
