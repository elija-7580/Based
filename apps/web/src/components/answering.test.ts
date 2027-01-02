// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ANSWER_LIMIT_MS, ANSWER_PAUSE_MS, answerOnce, answerTurn, isAnswering } from "./answering.js";

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.runAllTimers(); vi.useRealTimers(); });

it("eine abgewiesene Antwort macht den Auftrag erst frei, wenn ein Doppelklick vorbei ist", async () => {
  const again = vi.fn();
  await expect(answerOnce("a", () => Promise.reject(new Error("The result changed.")))).rejects.toThrow("The result changed.");
  await answerOnce("a", again);
  vi.advanceTimersByTime(ANSWER_PAUSE_MS - 1);
  await answerOnce("a", again);
  expect(again).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  await answerOnce("a", again);
  expect(again).toHaveBeenCalledOnce();
});

it("hält nur den Auftrag an, der gerade eine Antwort bekommt", async () => {
  let end = () => {};
  const first = answerOnce("a", () => new Promise<void>((done) => { end = done; }));
  const other = vi.fn();
  await answerOnce("a", other);
  expect(other).not.toHaveBeenCalled();
  await answerOnce("b", other);
  expect(other).toHaveBeenCalledOnce();
  end();
  await first;
  vi.runAllTimers();
  expect([isAnswering("a"), isAnswering("b")]).toEqual([false, false]);
});

it("eine Antwort, die nie ankommt, hält den Auftrag nicht für immer an", async () => {
  void answerOnce("a", () => new Promise<void>(() => {}));
  await vi.advanceTimersByTimeAsync(ANSWER_LIMIT_MS - 1);
  expect(isAnswering("a")).toBe(true);
  await vi.advanceTimersByTimeAsync(1);
  expect(isAnswering("a")).toBe(false);
  const again = vi.fn();
  await answerOnce("a", again);
  expect(again).toHaveBeenCalledOnce();
});

it("eine späte erste Antwort gibt die zweite nicht vorzeitig frei", async () => {
  let end = () => {};
  void answerOnce("a", () => new Promise<void>((done) => { end = done; }));
  await vi.advanceTimersByTimeAsync(ANSWER_LIMIT_MS);
  void answerOnce("a", () => new Promise<void>(() => {}));
  end();
  await vi.advanceTimersByTimeAsync(ANSWER_PAUSE_MS);
  expect(isAnswering("a")).toBe(true);
});

it.each(["läuft noch", "ist schon durch"])("scheitert eine alte Antwort erst, wenn die nächste unterwegs war (%s), meldet sie nichts mehr", async (state) => {
  let fail = (_: Error) => {};
  const old = answerOnce("a", () => new Promise<void>((_, reject) => { fail = reject; }));
  const told = answerTurn("a");
  await vi.advanceTimersByTimeAsync(ANSWER_LIMIT_MS);
  expect(told()).toBe(true);
  const next = answerOnce("a", () => state === "läuft noch" ? new Promise<void>(() => {}) : undefined);
  if (state !== "läuft noch") await next;
  expect(told()).toBe(false);
  fail(new Error("The result changed."));
  await expect(old).resolves.toBeUndefined();
});
