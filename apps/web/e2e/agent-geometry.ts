// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, type Locator } from "@playwright/test";

/** Read both rectangles in the same frame, after the agent has reached its new position. */
export async function expectAgentClear(target: Locator) {
  await expect(target.page().locator(".agent-tab")).toBeVisible();
  await expect.poll(() => target.evaluate(el => {
    const node = document.querySelector(".agent-tab");
    if (!node || node.getAnimations().some(a => a.playState === "running")) return false;
    const r = el.getBoundingClientRect(), a = node.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && (a.right <= r.left || a.left >= r.right || a.bottom <= r.top || a.top >= r.bottom);
  }), { message: `Agent leaves ${target} clear` }).toBe(true);
}
