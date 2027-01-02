// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { describe, expect, test } from "vitest";
import {
  briefLine, briefRows, entries, importPage, localAnswer, queryWords,
  type BriefRow, type Chat, type LinkedTask, type Message, type Thread,
} from "../src/messenger/index.js";

const now = Date.parse("2026-12-30T18:00:00Z");
const chat: Chat = { accountID: "work", network: "Example", id: "c", title: "Sam", type: "single" };
const sam = (minute: number, text: string): Message => ({
  id: String(minute), accountID: "work", chatID: "c", senderID: "sam", isSender: false, text,
  timestamp: `2026-12-30T12:${String(minute).padStart(2, "0")}:00Z`,
});
const me = (minute: number, text: string): Message => ({ ...sam(minute, text), senderID: "me", isSender: true });
const load = (messages: Message[], links: string[] = [], previous?: Thread): Thread => ({
  ...importPage(chat, { at: now, cursor: null, messages }, previous), notes: new Map(links.map(id => [id, { task: "t" }])),
});
const row = (messages: Message[], links = ["1"], title = "Lieferung bis Freitag prüfen"): BriefRow => {
  const tasks: LinkedTask[] = [{ id: "t", title, data: { state: "open" } }];
  return briefRows([load(messages, links)], now, tasks).find(r => r.task)!;
};
const moved = sam(1, "Die Lieferung kommt am Montag statt Freitag.");

describe("a date counts as confirmed only after a plain yes to that date", () => {
  test.each([
    ["a bare yes", [me(2, "Ja"), moved]],
    ["a yes that names the day", [me(2, "Ja, Montag passt."), moved]],
    ["a yes to the question whether the day suits", [me(2, "Einverstanden, danke!"), sam(1, "Können wir auf Montag verschieben? Passt das?")]],
    ["news about something else afterwards", [sam(3, "Der Entwurf ist fertig."), me(2, "Bestätigt"), moved]],
  ])("%s confirms", (_, messages) => {
    expect(row(messages).change).toMatchObject({ from: "Freitag", to: "Montag", confirmed: true });
  });

  test("the same in English", () => {
    const found = row([me(2, "Yes, Monday works"), sam(1, "Can we move it to Monday instead of Friday?")], ["1"], "Check delivery by Friday");
    expect(found.change).toMatchObject({ from: "Friday", to: "Monday", confirmed: true });
    expect(found.next).toBe("Update the linked task");
  });

  test.each([
    ["asking back", [me(2, "Montag?"), moved]],
    ["ruling the day out", [me(2, "Nicht Montag."), moved]],
    ["only mentioning the day", [me(2, "Montag bin ich im Büro"), moved]],
    ["a yes to a later question", [me(4, "Ja"), sam(3, "Hast du die Rechnung?"), moved]],
    ["a yes to one of two questions", [me(2, "Ja"), sam(1, "Montag statt Freitag. Hast du die Rechnung?")]],
    ["a yes after an own question", [me(3, "Ja"), me(2, "Kommt Kim auch?"), moved]],
    ["a yes with a condition", [me(2, "Ja, wenn es nicht regnet"), moved]],
    ["a yes to another day", [me(2, "Ja, Dienstag"), moved]],
    ["a yes that was taken back", [me(3, "Klappt doch nicht"), me(2, "Ja"), moved]],
    ["a yes before a new proposal", [sam(3, "Oder lieber Dienstag?"), me(2, "Ja"), moved]],
  ])("%s does not", (_, messages) => {
    const found = row(messages);
    expect(found.change?.confirmed).toBe(false);
    expect(briefLine(found)).not.toContain("you confirmed");
  });

  test("an own linked question or refusal is no confirmation either", () => {
    for (const text of ["Montag?", "Nicht Montag", "Vielleicht Montag"]) {
      expect(row([me(1, text)]).change?.confirmed ?? false).toBe(false);
    }
  });
});

describe("unclear dates ask instead of guessing", () => {
  test("two days in one message", () => {
    const found = row([sam(1, "Die Lieferung kommt Montag oder Dienstag.")]);
    expect(found).toMatchObject({ change: { from: "Freitag", to: "Montag or Dienstag", confirmed: false, unclear: true }, next: "Ask which date applies" });
    expect(briefLine(found)).toContain("Freitag → Montag or Dienstag, unclear");
  });

  test("two people who name different days", () => {
    expect(row([me(2, "Dienstag"), moved], ["1", "2"]).change).toMatchObject({ to: "Dienstag or Montag", unclear: true });
  });

  test("the same person corrects the own date, the newer one stands", () => {
    const { change } = row([sam(2, "Lieferung am Dienstag"), moved], ["1", "2"]);
    expect(change).toMatchObject({ to: "Dienstag", confirmed: false });
    expect(change?.unclear).toBeFalsy();
  });

  test("a newer message that is not linked raises doubt and is one of the sources", () => {
    const found = row([sam(3, "Dienstag passt mir besser"), moved]);
    expect(found.change).toMatchObject({ to: "Montag or Dienstag", unclear: true });
    expect(found.evidence.map(e => e.message.id)).toEqual(["3", "1"]);
  });

  test("the old day falls away without a new one", () => {
    expect(row([sam(1, "Freitag geht leider nicht.")]).change).toMatchObject({ to: "no new date", unclear: true });
  });
});

test("a yes that arrives later brings the message it answers along as a source", () => {
  const tasks: LinkedTask[] = [{ id: "t", title: "Lieferung bis Freitag prüfen", data: { state: "open" } }];
  const before = load([moved], ["1"]);
  const rows = briefRows([load([me(2, "Ja"), moved], ["1"], before)], now, tasks);
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({ change: { confirmed: true } });
  expect(rows[0]!.evidence.map(e => e.message.id)).toEqual(["2", "1"]);
});

describe("a local answer", () => {
  const answer = (thread: Thread) => localAnswer(entries([thread], "all", now));

  test("a question looks for its telling words, a search without any for all of them", () => {
    expect(queryWords("Wann kommt die Lieferung?")).toEqual(["lieferung"]);
    expect(queryWords("When will Sam deliver the offer?")).toEqual(["sam", "deliver", "offer"]);
    expect(queryWords("was ist")).toEqual(["was", "ist"]);
    expect(queryWords("  ")).toEqual([]);
  });

  test("consists of original messages, names contradictions and a history that is not complete", () => {
    const thread = { ...load([sam(3, "Die Lieferung ist unterwegs."), moved, sam(0, "Die Lieferung kommt am Freitag.")]), cursor: "older" };
    const found = answer(thread);
    expect(found.facts.map(f => [f.message.id, f.says])).toEqual([["3", ["Latest"]], ["1", ["Names Montag"]], ["0", ["Names Freitag"]]]);
    expect(found.facts.every(f => thread.messages.includes(f.message))).toBe(true);
    expect(found).toMatchObject({ conflict: true, incomplete: true });
  });

  test("one date in a complete history is neither", () => {
    expect(answer(load([me(2, "Bestätigt"), sam(1, "Die Lieferung kommt am Montag.")]))).toMatchObject({ conflict: false, incomplete: false });
  });

  test("messages cut off at the limit count as missing, and the answer stays short", () => {
    const days = Array.from({ length: 9 }, (_, i) => sam(i, `Lieferung am 2027-01-0${i + 1}`));
    const found = answer({ ...load(days), trimmed: true });
    expect(found.facts).toHaveLength(6);
    expect(found.incomplete).toBe(true);
  });
});
