// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test } from "vitest";
import { entries, suggestions, searchText, followUp, importPage, participantKey, threadKey, type Message } from "./model.js";

const chat = { accountID: "work", network: "Example", id: "c", title: "Sam", type: "single" };
const message = (id: string, text: string, isSender = false): Message => ({
  id, accountID: "work", chatID: "c", senderID: isSender ? "me" : "sam", isSender, text, timestamp: "2026-12-30T12:0" + id + ":00Z",
});
const page = (...messages: Message[]) => ({ at: 1, cursor: null, messages });

test("equal names, IDs, pagination, late arrival and replay stay scoped to the selected source", () => {
  const other = { ...chat, accountID: "private" };
  const question = message("1", "Monday instead?");
  const progress = message("3", "Project is ready");
  const answer = message("2", "Confirmed", true);
  expect(threadKey(chat)).not.toBe(threadKey(other));
  expect(participantKey(chat, question)).not.toBe(participantKey(other, question));
  const first = importPage(chat, page(progress, question, { ...question, accountID: "private", text: "Excluded" }));
  expect(first.messages).toEqual([progress, question]);
  expect(followUp(first)?.reason).toBe("Question for you");
  const next = importPage(chat, page(progress, answer, question), first);
  expect(next.changes).toEqual(["2"]);
  expect(followUp(next)).toBeUndefined();
  const older = importPage(chat, page(question, message("0", "Friday")), next, true);
  expect(older.messages.map(m => m.id)).toEqual(["3", "2", "1", "0"]);
  expect(older.changes).toEqual(["2"]);
  expect(importPage(chat, page(progress, answer, question), older).changes).toEqual([]);
  expect(importPage(chat, page(progress), older).messages).toEqual([progress]);
  expect(importPage(other, page(), older).messages).toEqual([]);
});

test("promises retain direction after thanks, group posts never become assignments", () => {
  for (const own of [true, false]) {
    const offer = message("1", "Ich schicke dir morgen das Angebot", own);
    const messages = page(offer, message("2", "Danke", !own));
    expect(followUp(importPage(chat, messages))?.reason).toBe(own ? "Your promise" : "Waiting for them");
    expect(followUp(importPage({ ...chat, type: "group" }, messages))).toBeUndefined();
  }
});

test("an acknowledgment does not resolve a promise, a matching delivery by its sender does", () => {
  const promise = message("1", "Ich schicke dir morgen das Angebot");
  const thanks = message("2", "Danke", true);
  const own = message("3", "I will send the invoice", true);
  const first = importPage(chat, page(promise, thanks, own, own));
  expect(suggestions(first).map(s => s.reason)).toEqual(["Your promise", "Waiting for them"]);
  expect(entries([first], "forYou")).toHaveLength(1);
  first.decisions!.set("3", 100);
  expect(followUp(first, 90)?.message).toBe(promise);
  expect(followUp(first, 100)?.message).toBe(own);
  const delivery = message("4", "Hier ist das Angebot");
  const next = importPage(chat, page(promise, thanks, own, delivery), first);
  expect(suggestions(next)).toEqual([{ message: own, reason: "Your promise" }]);
  expect(entries([next], "brief").map(e => e.message.id)).toEqual(["4", "3"]);
  expect(suggestions(importPage(chat, page(message("5", "Ich schicke vielleicht das Angebot"))))).toEqual([]);
});

test("private labels and draft references do not transfer between group members, accounts or edited evidence", () => {
  const group = { ...chat, type: "group" };
  const a = message("1", "Monday instead?");
  const b = { ...message("2", "Private"), senderID: "another" };
  const first = importPage(group, page(a, b));
  first.notes!.set(a.id, { person: "Sam A", project: "P1" });
  first.draft = { body: "Confirmed", original: a.id };
  const links = { tasks: [], projects: [{ id: "P1", name: "Alpha" }, { id: "P2", name: "Beta" }] };
  expect(searchText(first, a, links)).toContain("Alpha");
  expect(searchText(first, a, links)).not.toContain("Beta");
  expect(searchText(first, b, links)).not.toContain("Alpha");
  expect(searchText(first, a)).not.toContain("Alpha");
  expect(entries([first], "forYou")).toEqual([]);
  const replay = importPage(group, page(a, b), first);
  expect(entries([replay], "brief")).toEqual([]);
  expect(replay.draft).toEqual(first.draft);
  for (const result of [importPage(group, page(b), replay), importPage(group, page({ ...a, senderID: "another" }), replay)]) {
    expect(result.notes?.size).toBe(0);
    // The own words stay, only without the message they no longer answer.
    expect(result.draft).toEqual({ body: "Confirmed" });
  }
  const elsewhere = importPage({ ...group, accountID: "private" }, page(a), replay);
  expect(elsewhere.notes?.size).toBe(0);
  expect(elsewhere.draft).toBeUndefined();
});

test("refresh rechecks all loaded pages atomically including late arrivals, deletions and repeated cursors", async () => {
  const { refreshRange } = await import("./model.js");
  const promise = message("1", "Ich schicke dir morgen das Angebot", true);
  const old = message("2", "Removed");
  const top = message("4", "Project is ready");
  const late = message("3", "Moved to Monday");
  const previous = importPage(chat, page(old, promise, top));
  const result = await refreshRange(previous, { ...page(top), cursor: "older" as string | null }, async cursor => {
    expect(cursor).toBe("older");
    return page(top, late, promise);
  });
  const next = importPage(chat, result, previous);
  expect(next.changes).toEqual(["3"]);
  expect(entries([next], "brief").map(r => r.message.id)).toEqual(["3", "1"]);
  expect(importPage(chat, result, next).changes).toEqual([]);
  expect(next.messages).not.toContain(old);
  const loop = { ...page(top), cursor: "loop" };
  await expect(refreshRange(previous, loop, async () => loop)).rejects.toThrow("incomplete");
  expect(previous.messages).toContain(old);
});

test("relative days use the send instant in the selected zone and avoid ambiguous dates", async () => {
  const { dueDay, dateConflict } = await import("./model.js");
  const promise = { ...message("1", "I will send the offer tomorrow"), timestamp: "2026-03-28T23:30:00Z" };
  expect(dueDay(promise, "Europe/Vienna")).toBe("2026-03-30");
  expect(dueDay(promise, "America/New_York")).toBe("2026-03-29");
  expect(dueDay({ ...promise, text: "Maybe today or tomorrow" }, "Europe/Vienna")).toBeUndefined();
  expect(dateConflict([message("1", "Friday"), message("2", "Monday instead")])).toBe(true);
  expect(dateConflict([message("1", "Monday"), message("2", "Confirmed")])).toBe(false);
});

test("an explicitly linked completed mail task stays complete across refresh without mutating its source", async () => {
  const { taskLink } = await import("./model.js");
  const task = { id: "original", data: { state: "done", source: "mail:example" } };
  const offer = message("1", "Ich schicke dir morgen das Angebot", true);
  const first = importPage(chat, page(offer));
  first.notes!.set("1", taskLink(task));
  const next = importPage(chat, page(offer), first);
  expect(entries([next], "forYou")).toEqual([]);
  expect(entries([next], "brief")).toEqual([]);
  expect(next.notes?.get("1")?.task).toBe("original");
  expect(task.data).toEqual({ state: "done", source: "mail:example" });
  next.notes!.set("1", taskLink());
  expect(followUp(next)?.reason).toBe("Your promise");
});

test("an unrelated update or thanks cannot settle an earlier question", () => {
  const question = message("1", "Can you send the offer?");
  const update = message("2", "I will send the invoice", true);
  const thanks = message("3", "Thanks!", true);
  const reply = message("4", "Here is the offer", true);
  const before = importPage(chat, page(question, update, thanks));
  expect(suggestions(before).map(s => s.reason)).toEqual(["Your promise", "Question for you"]);
  const after = importPage(chat, page(question, update, thanks, reply), before);
  expect(suggestions(after).map(s => s.reason)).toEqual(["Your promise"]);
});
