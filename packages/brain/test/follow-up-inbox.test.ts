// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// A due follow-up in "For you": once per task, without private details, gone with the reply. Invented data, nothing is sent.
import { derivedID, pv, setValue, trashPages, type WorkspaceStore } from "@based/core";
import { describe, expect, it } from "vitest";
import { CHECK_IN_ID, CHECK_IN_ROLE } from "../src/agents/checkIn.js";
import { fromMs, MAIN_AGENT_ID, putRecord, RUN_TYPE } from "../src/agents/records.js";
import { AgentStore } from "../src/agents/store.js";
import { dueItems } from "../src/home/due.js";
import { homeList } from "../src/home/list.js";
import { dueNotifyWindow, inboxRows } from "../src/inbox/notifications.js";
import { InboxStore } from "../src/inbox/store.js";
import { DAY, HOUR } from "./commitment-fixture.js";
import { OFFER, setup, START, THURSDAY } from "./follow-up-fixture.js";

/** Far enough away that the task itself never shows up as due here. */
const LATE_JANUARY = +new Date(2027, 0, 29);
const JANUARY_8 = +new Date(2027, 0, 8);

function inboxOf(store: WorkspaceStore) {
  let now = START;
  const inbox = new InboxStore(store, new AgentStore(store, () => now), () => now);
  const all = () => inbox.notifications().filter(n => n.data.kind === "due");
  const active = () => all().filter(n => n.data.state !== "done");
  const followUps = () => active().filter(n => n.data.followUpDueMs !== undefined);
  /** What the sync at this time added for due tasks and follow-ups. */
  const syncAt = (ms: number) => {
    now = ms;
    return inbox.sync().created.filter(n => n.data.kind === "due");
  };
  return { inbox, all, active, followUps, syncAt };
}

function started(deadlineMs = LATE_JANUARY) {
  const t = setup({}, deadlineMs);
  t.follow({ purpose: "the Q1 offer" });
  return { ...t, ...inboxOf(t.store) };
}
type Started = ReturnType<typeof started>;

/** The record a briefing leaves behind once it has read the reply. */
function readReply(t: Started, atMs: number): void {
  const answered = [derivedID("reply-received", t.taskRowID, String(THURSDAY))];
  t.store.transact("Check-in receipt", tx => putRecord(t.store, tx, RUN_TYPE, derivedID("receipt"), "Check-in", {
    v: 1, kind: "schedule", status: "done", agentID: MAIN_AGENT_ID, scheduleID: CHECK_IN_ID, role: CHECK_IN_ROLE, title: "Check-in",
    startedAt: fromMs(atMs), briefing: { atMs, attention: [], cursors: [], answered },
  }));
}

function finishTask(t: Started): void {
  const status = t.store.databases.get(t.dbID)!.properties.find(p => p.type === "status")!;
  setValue(t.store, t.taskRowID, status.id, pv("status", status.statusGroups!.at(-1)!.optionIDs[0]!));
}

describe("one entry per task", () => {
  it("appears once when the waiting period ends and has the same ID on another device", () => {
    const t = started();
    const other = inboxOf(t.open());
    expect(t.syncAt(START + HOUR)).toEqual([]);
    const created = t.syncAt(THURSDAY);
    expect(created.map(n => n.data)).toEqual([expect.objectContaining({
      kind: "due", state: "unseen", key: "row:" + t.taskRowID, title: "Follow-up due", subject: "Send proposal",
      followUpDueMs: THURSDAY, target: { type: "row", id: t.taskRowID, databaseID: t.dbID },
    })]);
    expect(t.syncAt(THURSDAY + HOUR)).toEqual([]);
    expect(other.syncAt(THURSDAY).map(n => n.id)).toEqual(created.map(n => n.id));
  });

  it("stores no person, purpose, message or draft", () => {
    const t = started();
    t.syncAt(THURSDAY);
    const record = JSON.stringify(t.store.blocks.get(t.followUps()[0]!.id));
    for (const hidden of ["Anna", t.anna, "Q1 offer", OFFER, "Offer 4711", t.state()!.key!, t.state()!.draft!]) expect(record).not.toContain(hidden);
  });

  it("leaves a task that is overdue anyway with its one entry", () => {
    const t = setup();
    t.follow();
    const box = inboxOf(t.store);
    box.syncAt(THURSDAY);
    expect(box.active().map(n => n.data.title)).toEqual(["Overdue"]);
    expect(inboxRows(box.active())).toHaveLength(1);
  });

  it("takes over when the overdue entry leaves the seven-day window", () => {
    const t = setup();
    t.follow();
    const box = inboxOf(t.store);
    box.syncAt(THURSDAY);
    box.syncAt(THURSDAY + 2 * DAY);
    expect(box.active().map(n => n.data.title)).toEqual(["Follow-up due"]);
  });

  it("comes back only if the overdue entry was checked off before the follow-up was due", () => {
    const shown = (doneAtMs: number): number => {
      const t = setup();
      t.follow();
      const box = inboxOf(t.store);
      box.syncAt(doneAtMs);
      box.inbox.done(box.active().map(n => n.id));
      box.syncAt(THURSDAY + 2 * HOUR);
      return box.followUps().length;
    };
    expect(shown(START + HOUR)).toBe(1);
    expect(shown(THURSDAY + HOUR)).toBe(0);
  });

  it("stays one row in For you and on Home when the task becomes due after the follow-up", () => {
    const t = started(JANUARY_8);
    t.syncAt(THURSDAY);
    const nowMs = JANUARY_8 + 10 * HOUR;
    t.syncAt(nowMs);
    expect(t.active().map(n => n.data.title).sort()).toEqual(["Due today", "Follow-up due"]);
    const rows = inboxRows(t.active());
    expect(rows).toHaveLength(1);
    const window = dueNotifyWindow(nowMs);
    const home = homeList({ nowMs, due: dueItems(t.store, window.fromMs, window.toMs), inbox: rows });
    expect(home.items.map(i => i.due?.rowID)).toEqual([t.taskRowID]);
    expect(home.items[0]!.inboxIDs).toHaveLength(2);
  });
});

describe("the entry goes away", () => {
  const ends: [string, (t: Started) => void][] = [
    ["the user pauses", t => t.change({ op: "pause" })],
    ["the user ends it", t => t.change({ op: "done" })],
    ["the user confirms a reply", t => t.change({ op: "answered" })],
    ["the user postpones it", t => t.change({ op: "snooze", dueMs: THURSDAY + 3 * DAY })],
    ["a briefing has read the reply", t => readReply(t, THURSDAY)],
    ["the task is done", finishTask],
    ["the task is in the Trash", t => { trashPages(t.store, [t.taskRowID]); }],
  ];

  it.each(ends)("when %s", (_name, end) => {
    const t = started();
    t.syncAt(THURSDAY);
    expect(t.followUps()).toHaveLength(1);
    end(t);
    expect(t.syncAt(THURSDAY + HOUR)).toEqual([]);
    expect(t.active()).toEqual([]);
    expect(t.all().map(n => n.data)).toEqual([expect.objectContaining({ state: "done", resolved: true })]);
  });

  it("is a new entry when it was postponed to later the same day", () => {
    const t = started();
    const [first] = t.syncAt(THURSDAY);
    t.change({ op: "snooze", dueMs: THURSDAY + 3 * HOUR });
    expect(t.syncAt(THURSDAY + HOUR)).toEqual([]);
    const [second] = t.syncAt(THURSDAY + 3 * HOUR);
    expect(second?.data.followUpDueMs).toBe(THURSDAY + 3 * HOUR);
    expect(second?.id).not.toBe(first?.id);
    expect(t.followUps()).toHaveLength(1);
  });

  it("does not come back after the user checked it off", () => {
    const t = started();
    t.syncAt(THURSDAY);
    t.inbox.done(t.followUps().map(n => n.id));
    expect(t.syncAt(THURSDAY + DAY)).toEqual([]);
    expect(t.followUps()).toEqual([]);
  });
});

describe("when nothing is added", () => {
  it("waits for the morning and then stays through the next night", () => {
    const t = setup({}, LATE_JANUARY);
    t.follow({ dueMs: THURSDAY + 11 * HOUR });
    const box = inboxOf(t.store);
    expect(box.syncAt(THURSDAY + 12 * HOUR)).toEqual([]);
    expect(box.syncAt(THURSDAY + DAY)).toHaveLength(1);
    box.syncAt(THURSDAY + DAY + 13 * HOUR);
    expect(box.followUps()).toHaveLength(1);
  });

  it("leaves entries alone for a member who does not own the workspace", () => {
    const t = started();
    t.store.userID = "u-other";
    expect(t.syncAt(THURSDAY)).toEqual([]);
    t.store.userID = "me";
    t.syncAt(THURSDAY);
    t.store.userID = "u-other";
    t.syncAt(THURSDAY + HOUR);
    expect(t.followUps()).toHaveLength(1);
  });

  it("respects muted due tasks", () => {
    const t = started();
    t.inbox.setMuted(["tasks"]);
    expect(t.syncAt(THURSDAY)).toEqual([]);
  });

  it("does not bring up a follow-up that ended its waiting period more than a week ago", () => {
    const t = started();
    expect(t.syncAt(THURSDAY + 9 * DAY)).toEqual([]);
    expect(t.followUps()).toEqual([]);
  });
});
