// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { afterEach, expect, test, vi } from "vitest";
import { guestMayEdit, setGuestAccess } from "./guest.js";
import { guestLeftText, leaveChangedAccess, offerUnsent } from "./guestUnsent.js";
import { prompts } from "./prompts.js";
import { settle } from "./testDom.js";

const question = async () => { await vi.waitFor(() => expect(prompts.current()).toBeDefined()); return prompts.current()!; };
const root = (role: string) => [{ id: "root", title: "Offer", role }];
const mayEdit = () => guestMayEdit("root", () => undefined);
afterEach(async () => {
  while (prompts.current()) prompts.settle(prompts.current()!.id, false);
  await settle();
  guestLeftText._reset();
});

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

test("after Cancel the text stays within reach, and the page can only be read (#978)", async () => {
  setGuestAccess({ pages: root("edit") }, "root");
  const go = vi.fn();
  const copy = vi.fn(async () => false);
  // Der Server-Abgleich wirft den abgelehnten Text nach einer Weile weg: danach kennt ihn nur noch dieser Tab.
  let unsent = "half a sentence";
  const changed = vi.fn();
  const stop = guestLeftText.subscribe(changed);
  const done = leaveChangedAccess({ pages: root("view"), unsent: async () => unsent, go, copy });
  prompts.settle((await question()).id, true);
  await vi.waitFor(() => expect(copy).toHaveBeenCalledOnce());
  // Solange gefragt wird, bleibt der Editor, wie er war.
  expect(mayEdit()).toBe(true);
  prompts.settle((await question()).id, false);
  await done;
  expect(go).not.toHaveBeenCalled();
  expect(mayEdit()).toBe(false);
  expect(guestLeftText.get()?.text).toBe("half a sentence");
  expect(changed).toHaveBeenCalledOnce();

  unsent = "";
  copy.mockImplementation(async () => true);
  guestLeftText.get()!.leave();
  prompts.settle((await question()).id, true);
  await vi.waitFor(() => expect(go).toHaveBeenCalledOnce());
  expect(copy).toHaveBeenLastCalledWith("half a sentence");
  expect(guestLeftText.get()).toBeUndefined();
  stop();
});

test("a second change keeps what the first one left, and adds what came since", async () => {
  setGuestAccess({ pages: root("view") }, "root");
  const go = vi.fn();
  const change = async (role: string, unsent: string, answer: false | "alt") => {
    const done = leaveChangedAccess({ pages: root(role), unsent: async () => unsent, go });
    prompts.settle((await question()).id, answer);
    await done;
  };
  await change("edit", "first", false);
  expect(mayEdit()).toBe(true);
  await change("view", "second", false);
  expect(guestLeftText.get()?.text).toBe("first\n\nsecond");
  // Derselbe Text noch einmal, jetzt länger: nicht doppelt.
  await change("edit", "first\n\nsecond and more", false);
  expect(guestLeftText.get()?.text).toBe("first\n\nsecond and more");
  expect(go).not.toHaveBeenCalled();
  await change("view", "", "alt");
  expect(go).toHaveBeenCalledOnce();
  expect(guestLeftText.get()).toBeUndefined();
});

test("what changes while the question is open counts when it is answered, without a second question", async () => {
  setGuestAccess({ pages: root("edit") }, "root");
  const go = vi.fn();
  const first = leaveChangedAccess({ pages: root("comment"), unsent: async () => "text", go });
  const open = await question();
  await leaveChangedAccess({ pages: [], unsent: async () => "text", go });
  expect(prompts.current()).toBe(open);
  prompts.settle(open.id, false);
  await first;
  await settle();
  expect(prompts.current()).toBeUndefined();
  expect(guestMayEdit("elsewhere", () => undefined)).toBe(false);
  expect(guestLeftText.get()?.text).toBe("text");
});

test("nothing unsent: the page reloads at once", async () => {
  setGuestAccess({ pages: root("edit") }, "root");
  const go = vi.fn();
  await leaveChangedAccess({ pages: root("view"), unsent: async () => "", go });
  expect(go).toHaveBeenCalledOnce();
  expect(guestLeftText.get()).toBeUndefined();
});
