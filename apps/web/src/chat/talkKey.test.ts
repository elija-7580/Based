// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { askToTalk, isTalkKey, listenForTalk } from "./talkKey.js";

const press = (init: KeyboardEventInit = {}) => new KeyboardEvent("keydown", {
  key: " ", code: "Space", metaKey: true, shiftKey: true, bubbles: true, cancelable: true, ...init,
});

afterEach(() => { vi.useRealTimers(); });

it("leaves other shortcuts, composition and consumed keys alone", () => {
  expect(isTalkKey(press())).toBe(true);
  expect(isTalkKey(press({ metaKey: false, ctrlKey: true }))).toBe(true);
  for (const extra of [{ altKey: true }, { ctrlKey: true }, { isComposing: true }, { shiftKey: false }, { code: "Enter" }]) {
    expect(isTalkKey(press(extra))).toBe(false);
  }
  const consumed = press();
  consumed.preventDefault();
  expect(isTalkKey(consumed)).toBe(false);
});

it("hands a held shortcut only to the same workspace and only once, including a Strict Mode remount", async () => {
  const client = {}, open = vi.fn(), other = vi.fn(), talk = vi.fn();
  askToTalk(client, open);
  document.dispatchEvent(press({ repeat: true }));
  listenForTalk({}, other);
  listenForTalk(client, other)();
  const close = listenForTalk(client, talk);
  await Promise.resolve();
  expect(open).toHaveBeenCalledOnce();
  expect(talk).toHaveBeenCalledOnce();
  expect(other).not.toHaveBeenCalled();
  askToTalk(client, open);
  expect(talk).toHaveBeenCalledTimes(2);
  close();
});

it.each(["second press", "typing", "pointer", "timeout", "blur", "pagehide"])("withdraws a pending request on %s", async why => {
  vi.useFakeTimers();
  const client = {}, open = vi.fn(), talk = vi.fn();
  askToTalk(client, open);
  if (why === "second press") {
    document.dispatchEvent(press({ key: "Shift", code: "ShiftLeft" }));
    document.dispatchEvent(press());
    askToTalk(client, open);
  } else if (why === "typing") document.dispatchEvent(press({ key: "x", code: "KeyX" }));
  else if (why === "pointer") document.dispatchEvent(new Event("pointerdown"));
  else if (why === "timeout") vi.advanceTimersByTime(3501);
  else window.dispatchEvent(new Event(why));
  const close = listenForTalk(client, talk);
  await Promise.resolve();
  expect(talk).not.toHaveBeenCalled();
  expect(open).toHaveBeenCalledOnce();
  close();
});
