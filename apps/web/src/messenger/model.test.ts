// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test } from "vitest";
import { followUp, importPage, participantKey, threadKey, type Message } from "./model.js";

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
