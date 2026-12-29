// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { inboxRows } from "@based/brain/inbox";
import { describe, expect, it } from "vitest";
import { decisionRows, forYouCount, forYouRows, hasDecision } from "./forYouRows.js";

type Notice = Parameters<typeof inboxRows>[0][number];
function note(kind: string, at: number, key = kind + at): Notice {
  return { id: String(at), name: key, createdAt: at, updatedAt: at,
    data: { v: 1, kind, state: "unseen", key, at, title: kind } };
}

describe("For you without a model", () => {
  it("keeps two decisions and the result in front of 30 routine updates", () => {
    const list = [note("needsYou", 1), note("taskQuestion", 2), note("runFinished", 3),
      ...Array.from({ length: 30 }, (_, i) => note("routineFinished", i + 4))];
    expect(forYouRows(list).map(r => r.head.id)).toEqual(["3", "2", "1"]);
    expect(forYouCount(list)).toBe(3);
    expect(inboxRows(list)).toHaveLength(33);
    list[0]!.data.state = "seen";
    expect(forYouCount(list)).toBe(3);
    list[0]!.data.state = "done";
    expect(forYouCount(list)).toBe(2);
    list[0]!.data.state = "seen";
    expect(forYouCount(list)).toBe(3);
  });

  it("keeps one open decision and its history together, using the source key", () => {
    const list = [note("needsYou", 1, "task:a"), note("runFinished", 2, "task:a"), note("needsYou", 3, "task:b")];
    expect(forYouRows(list).map(r => r.head.id)).toEqual(["3", "1"]);
    expect(forYouRows(list)[1]?.items.map(item => item.id)).toEqual(["1", "2"]);
    expect(inboxRows(list)[1]?.head.id).toBe("2");
    list[0]!.data.state = "done";
    expect(forYouRows(list)[1]?.head.id).toBe("2");
  });

  it("includes blocked routines, deadlines and recordings, suppressing a recovered routine", () => {
    const list = [note("routineFailed", 1, "routine:a"), note("due", 2), note("capture", 3), note("technical", 4)];
    expect(forYouCount(list)).toBe(3);
    list.push(note("routineFinished", 5, "routine:a"));
    expect(forYouCount(list)).toBe(2);
    expect(inboxRows(list)[0]?.items).toHaveLength(2);
  });
});

it("keeps the same question and approval in Agents and Needs you after newer updates", () => {
  const list = [note("taskQuestion", 1, "task:a"), note("needsYou", 2, "run:b"),
    note("runFinished", 3, "task:a"), note("routineFinished", 4), note("mention", 5)];
  list[0]!.data.state = "seen";
  expect(decisionRows(list).map(r => r.head.id)).toEqual(["1", "2"]);
  expect(decisionRows(list)[0]?.items.map(i => i.id)).toEqual(["1", "3"]);
  expect(inboxRows(list).filter(hasDecision).map(r => r.key)).toEqual(["task:a", "run:b"]);
  list[0]!.data.state = "done";
  expect(decisionRows(list).map(r => r.head.id)).toEqual(["2"]);
  list[1]!.data.state = "done";
  expect(decisionRows(list)).toEqual([]);
});
