// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { expect, it } from "vitest";
import { installNewTabIntent, wantsNewTab } from "./newTabIntent.js";

it.each(["ctrlKey", "metaKey"] as const)("keeps a fast follow-up in the current tab on %s+Enter", async (key) => {
  const uninstall = installNewTabIntent();
  const link = document.createElement("a");
  link.href = "#page-1";
  const field = document.createElement("textarea");
  document.body.append(link, field);
  const press = (target: HTMLElement) => target.dispatchEvent(new KeyboardEvent("keydown", {
    key: "Enter", [key]: true, bubbles: true, cancelable: true,
  }));
  try {
    press(link);
    expect(wantsNewTab()).toBe(true);
    press(field);
    // The worker can resolve before the timer that forgets the previous shortcut.
    await Promise.resolve();
    expect(wantsNewTab()).toBe(false);
  } finally {
    uninstall();
    link.remove();
    field.remove();
  }
});
