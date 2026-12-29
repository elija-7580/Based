// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { afterEach, expect, it, vi } from "vitest";
import { VersionSchedule } from "../src/version-schedule.js";

const day = 86_400_000;
afterEach(() => { vi.useRealTimers(); });

it("schedules only on explicit opt-in, resumes after restart and respects opt-out", async () => {
  vi.useFakeTimers();
  const save = vi.fn();
  const check = vi.fn(async () => ({ checkedAt: Date.now(), programs: [] }));
  const first = new VersionSchedule(null, save, check);
  await vi.advanceTimersByTimeAsync(day);
  expect(check).not.toHaveBeenCalled();
  first.configure(true);
  const due = first.state().next;
  expect(save).toHaveBeenCalledWith(Date.now() + day);
  await vi.advanceTimersByTimeAsync(day / 2);
  first.dispose();
  const second = new VersionSchedule(due, save, check);
  await vi.advanceTimersByTimeAsync(day / 2);
  expect(check).toHaveBeenCalledTimes(1);
  expect(second.state().report?.checkedAt).toBe(Date.now());
  second.configure(false);
  expect(save).toHaveBeenLastCalledWith(null);
  await vi.advanceTimersByTimeAsync(2 * day);
  expect(check).toHaveBeenCalledTimes(1);
  second.dispose();
});

it("delays overdue checks, joins a manual request and stops on disposal", async () => {
  vi.useFakeTimers();
  let finish!: () => void;
  const check = vi.fn(() => new Promise<{ checkedAt: number; programs: [] }>(resolve => {
    finish = () => resolve({ checkedAt: Date.now(), programs: [] });
  }));
  const schedule = new VersionSchedule(Date.now() - day, vi.fn(), check);
  await vi.advanceTimersByTimeAsync(29_999);
  expect(check).not.toHaveBeenCalled();
  const result = schedule.check();
  await vi.advanceTimersByTimeAsync(1);
  expect(check).toHaveBeenCalledTimes(1);
  finish();
  await result;
  schedule.dispose();
  await vi.advanceTimersByTimeAsync(day);
  expect(check).toHaveBeenCalledTimes(1);
});

it("never starts if saving consent fails and skips a probe if the account is unavailable", async () => {
  vi.useFakeTimers();
  const save = () => { throw Error("read-only"); };
  const probe = vi.fn(async () => ({ checkedAt: 0, programs: [] }));
  const off = new VersionSchedule(null, save, probe);
  expect(() => off.configure(true)).toThrow("read-only");
  expect(off.state().enabled).toBe(false);
  const on = new VersionSchedule(Date.now() + day, save, probe);
  await vi.advanceTimersByTimeAsync(day);
  expect(on.state().failed).toBe(true);
  expect(probe).not.toHaveBeenCalled();
  on.dispose();
  off.dispose();
});
