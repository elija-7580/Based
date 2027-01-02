// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { readdirSync, readFileSync } from "node:fs";
import { join, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import {
  applyPatch, briefLine, briefRows, DISMISSED, importPage, packThread, patchOf, refreshRange, suggestions, unpackThread,
  type Chat, type KeptThread, type LinkedTask, type Message, type Thread,
} from "../src/messenger/index.js";

const now = Date.parse("2026-12-30T18:00:00Z");
const chat: Chat = { accountID: "work", network: "Example", id: "c", title: "Sam", type: "single" };
const message = (minute: number, text: string, isSender = false): Message => ({
  id: String(minute), accountID: "work", chatID: "c", senderID: isSender ? "me" : "sam", isSender, text,
  timestamp: `2026-12-30T12:${String(minute).padStart(2, "0")}:00Z`,
});
const page = (messages: Message[], cursor: string | null = null) => ({ at: now, cursor, messages });
const task = (state: string, title = "Lieferung bis Freitag prüfen"): LinkedTask => ({ id: "t", title, data: { state, source: "mail:opaque" } });
const linked = (thread: Thread, id: string): Thread => ({ ...thread, notes: new Map([[id, { task: "t" }]]) });

describe("briefing", () => {
  const moved = message(1, "Die Lieferung kommt am Montag statt Freitag.");
  const confirmed = message(2, "Bestätigt", true);
  const progress = message(3, "Projekt Atlas: Der Entwurf ist fertig.");

  test("the mail task, the moved date and the own confirmation become one line, project progress stays separate", () => {
    const thread = linked(importPage(chat, page([progress, confirmed, moved])), "1");
    const rows = briefRows([thread], now, [task("open")]);
    expect(rows.map(r => r.evidence.map(e => e.message.id))).toEqual([["3"], ["2", "1"]]);
    expect(rows[1]).toMatchObject({ message: moved, change: { from: "Freitag", to: "Montag", confirmed: true }, next: "Update the linked task" });
    const line = briefLine(rows[1]!);
    for (const part of ["Freitag → Montag, you confirmed", "Lieferung bis Freitag prüfen (from mail)", "2 messages", "Next: Update the linked task"]) {
      expect(line).toContain(part);
    }
    expect(rows[0]).toMatchObject({ change: undefined, task: undefined, next: "Read the update" });
  });

  test("a second fetch without changes brings no second notice", () => {
    const first = linked(importPage(chat, page([progress, confirmed, moved])), "1");
    expect(briefRows([importPage(chat, page([progress, confirmed, moved]), first)], now, [task("open")])).toEqual([]);
  });

  test("an unconfirmed date asks, and nobody else's confirmation counts", () => {
    const open = briefRows([linked(importPage(chat, page([moved])), "1")], now, [task("open")]);
    expect(open[0]).toMatchObject({ change: { confirmed: false }, next: "Confirm the new date" });
    const group = briefRows([linked(importPage({ ...chat, type: "group" }, page([confirmed, moved])), "1")], now, [task("open")]);
    expect(group.find(r => r.task)?.change?.confirmed).toBe(false);
    const theirs = briefRows([linked(importPage(chat, page([message(2, "Bestätigt"), moved])), "1")], now, [task("open")]);
    expect(theirs.find(r => r.task)?.change?.confirmed).toBe(false);
  });

  test("two days in unlinked messages are no moved date", () => {
    const rows = briefRows([importPage(chat, page([message(2, "Freitag passt"), moved]))], now, [task("open")]);
    expect(rows.every(r => r.change === undefined)).toBe(true);
  });

  test("read, snoozed and dismissed news stay away, an open question does not", () => {
    const thread = importPage(chat, page([message(4, "Passt dir Dienstag?"), progress, moved]));
    const handled: Thread = { ...thread, notes: new Map([["3", { read: true }], ["4", { read: true }]]), decisions: new Map([["1", now + 1]]) };
    expect(briefRows([handled], now).map(r => [r.message.id, r.reason])).toEqual([["4", "Question for you"]]);
  });
});

describe("open needs", () => {
  const question = importPage(chat, page([message(1, "Passt dir Dienstag?")]));

  test("the live task decides, the copy from linking only while the task is not loaded", () => {
    const thread: Thread = { ...question, notes: new Map([["1", { task: "t", completedTask: true }]]) };
    expect(suggestions(thread, now, [task("open")])).toHaveLength(1);
    expect(suggestions(thread, now, [task("done")])).toEqual([]);
    expect(suggestions(thread, now, [])).toEqual([]);
  });

  test("a dismissal survives storage on the host", () => {
    const dismissed: Thread = { ...question, decisions: new Map([["1", DISMISSED]]) };
    const stored = JSON.parse(JSON.stringify(packThread(dismissed, "me"))) as KeptThread;
    expect(suggestions(unpackThread(stored), now + 10 * 365 * 86400000)).toEqual([]);
  });
});

describe("history", () => {
  test("older messages that were never loaded are no news, a late message in a complete history is", () => {
    const [early, second, third] = [message(1, "Alt"), message(2, "Zwei"), message(3, "Drei")];
    const partial = importPage(chat, page([third, second], "older"));
    expect(importPage(chat, page([third, second, early], null), partial).changes).toEqual([]);
    const complete = importPage(chat, page([third, second]));
    expect(importPage(chat, page([third, second, early]), complete).changes).toEqual(["1"]);
  });

  test("a limited refresh stops reading instead of walking the whole history", async () => {
    const reads: string[] = [];
    const next = await refreshRange({ chat, cursor: null, messages: [message(1, "Alt")] }, page([message(9, "Neu"), message(8, "Acht")], "a"), async cursor => {
      reads.push(cursor);
      return page([message(7, "Sieben"), message(6, "Sechs")], "b");
    }, 4);
    expect(reads).toEqual(["a"]);
    expect(next).toMatchObject({ cursor: "b" });
    expect(next.messages.map(m => m.id)).toEqual(["9", "8", "7", "6"]);
  });
});

describe("two devices", () => {
  const base = importPage(chat, page([message(2, "Zwei"), message(1, "Eins")]));

  test("changes to different messages both stay, an unchanged chat sends nothing", () => {
    const here: Thread = { ...base, notes: new Map([["1", { person: "Sam" }]]), draft: { body: "Entwurf", original: "1" } };
    const there: Thread = { ...base, notes: new Map([["2", { project: "atlas" }]]), localAccess: true };
    const merged = applyPatch(there, patchOf(base, here));
    expect(merged).toMatchObject({ draft: { body: "Entwurf", original: "1" }, localAccess: true });
    expect([...merged.notes!].sort()).toEqual([["1", { person: "Sam" }], ["2", { project: "atlas" }]]);
    expect(patchOf(merged, unpackThread(packThread(merged, "me")))).toBeUndefined();
  });

  test("removing a label or a draft is a change, and nothing attaches to a message that is gone", () => {
    const here: Thread = { ...base, notes: new Map([["1", { person: "Sam" }]]), draft: { body: "Entwurf", original: "1" } };
    expect(applyPatch(here, patchOf(here, base))).toMatchObject({ draft: undefined, notes: new Map() });
    const withdrawn = importPage(chat, page([message(2, "Zwei")]), base);
    const late = applyPatch(withdrawn, patchOf(base, here));
    expect(late.draft).toEqual({ body: "Entwurf" });
    expect(late.notes).toEqual(new Map());
  });
});

test("nothing that builds model context, tools or the workspace reads messenger content", () => {
  const src = fileURLToPath(new URL("../src", import.meta.url));
  const readers = readdirSync(src, { recursive: true, encoding: "utf8" })
    .filter(file => /\.tsx?$/.test(file) && !file.startsWith("messenger" + sep))
    .filter(file => /["'][^"']*(?:\/messenger\/|brain\/messenger)[^"']*["']/.test(readFileSync(join(src, file), "utf8")));
  expect(readers).toEqual([]);
});
