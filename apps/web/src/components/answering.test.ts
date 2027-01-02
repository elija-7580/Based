// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ANSWER_PAUSE_MS, answerOnce, isAnswering } from "./answering.js";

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
