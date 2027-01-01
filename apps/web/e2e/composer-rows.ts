// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { expect, type Locator } from "@playwright/test";

/** Desktop: Modell und Berechtigungen über den Aktionen. Innerhalb jeder Zeile darf kein Knopf umbrechen. */
export async function expectComposerRows(field: Locator) {
  const bar = field.getByRole("group", { name: "Message controls", exact: true });
  const context = bar.getByRole("group", { name: "Message context", exact: true });
  const send = bar.getByRole("button", { name: "Send", exact: true });
  await expect(context).toBeVisible();
  await expect(send).toBeInViewport({ ratio: 1 });
  await expect(bar.getByRole("button", { name: "Mention", exact: true })).toBeVisible();
  await expect.poll(() => bar.evaluate(el => {
    const strip = el.querySelector(".composer-context")!;
    const buttons = [...el.querySelectorAll("button")].filter(b => b.getClientRects().length);
    const spread = (row: HTMLButtonElement[]) => {
      const centers = row.map(b => { const r = b.getBoundingClientRect(); return r.top + r.height / 2; });
      return centers.length > 0 ? Math.max(...centers) - Math.min(...centers) : Infinity;
    };
    const actions = buttons.filter(b => !strip.contains(b));
    return {
      contextAligned: spread(buttons.filter(b => strip.contains(b))) <= 2,
      actionsAligned: spread(actions) <= 2,
      below: actions.every(b => b.getBoundingClientRect().top >= strip.getBoundingClientRect().bottom - 1),
      fits: el.scrollWidth <= el.clientWidth + 1 && strip.scrollWidth <= strip.clientWidth + 1,
    };
  })).toEqual({ contextAligned: true, actionsAligned: true, below: true, fits: true });
}
