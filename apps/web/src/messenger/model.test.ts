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
  for (const result of [importPage(group, page(b), replay), importPage(group, page({ ...a, senderID: "another" }), replay),
    importPage({ ...group, accountID: "private" }, page(a), replay)]) {
    expect(result.notes?.size).toBe(0);
    expect(result.draft).toBeUndefined();
  }
});
