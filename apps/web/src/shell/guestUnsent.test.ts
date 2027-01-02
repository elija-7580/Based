// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { afterEach, expect, test, vi } from "vitest";
import { offerUnsent } from "./guestUnsent.js";
import { prompts } from "./prompts.js";

const question = async () => { await vi.waitFor(() => expect(prompts.current()).toBeDefined()); return prompts.current()!; };
afterEach(() => { while (prompts.current()) prompts.settle(prompts.current()!.id, false); });

test("a copy that fails does not end the tab: it says so and can be tried again", async () => {
  const copy = vi.fn(async () => copy.mock.calls.length > 2);
  const left = vi.fn();
  void offerUnsent("half a sentence", copy).then(left);
  const first = await question();
  expect(first.okLabel).toBe("Copy text");
  prompts.settle(first.id, true);
  for (const n of [1, 2]) {
    await vi.waitFor(() => expect(copy).toHaveBeenCalledTimes(n));
    const again = await question();
    expect(left).not.toHaveBeenCalled();
    expect(again.text).toContain("Couldn’t copy");
    expect(again.okLabel).toBe("Try again");
    prompts.settle(again.id, true);
  }
  await vi.waitFor(() => expect(left).toHaveBeenCalledOnce());
  expect(copy).toHaveBeenLastCalledWith("half a sentence");
  expect(prompts.current()).toBeUndefined();
});

test("nothing unsent asks nothing, and Don’t copy goes on without copying", async () => {
  const copy = vi.fn(async () => true);
  expect(await offerUnsent("", copy)).toBe(true);
  const done = offerUnsent("half a sentence", copy);
  prompts.settle((await question()).id, "alt");
  expect(await done).toBe(true);
  expect(copy).not.toHaveBeenCalled();
});

test("Cancel keeps the page, in both questions", async () => {
  const copy = vi.fn(async () => false);
  const first = offerUnsent("half a sentence", copy);
  prompts.settle((await question()).id, false);
  expect(await first).toBe(false);
  expect(copy).not.toHaveBeenCalled();

  const second = offerUnsent("half a sentence", copy);
  prompts.settle((await question()).id, true);
  await vi.waitFor(() => expect(copy).toHaveBeenCalledOnce());
  const again = await question();
  expect([again.cancelLabel, again.altLabel, again.okLabel]).toEqual(["Cancel", "Don’t copy", "Try again"]);
  prompts.settle(again.id, false);
  expect(await second).toBe(false);
  expect(copy).toHaveBeenCalledOnce();
});
