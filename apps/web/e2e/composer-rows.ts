// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { expect, type Locator } from "@playwright/test";

/** Desktop: eine Zeile Knöpfe. Links, was hineinkommt, rechts Modell und Rechte neben Diktat und Senden.
 *  Nur wo die Knöpfe mit der Schrift des Rechners nicht nebeneinander passen, stehen die Wahlen in einer zweiten. */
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
    const centers = buttons.map(b => { const r = b.getBoundingClientRect(); return r.top + r.height / 2; });
    const gap = parseFloat(getComputedStyle(el).columnGap) || 0;
    const needed = buttons.reduce((sum, b) => sum + b.getBoundingClientRect().width + gap, -gap);
    const rows = new Set(centers.map(Math.round)).size;
    return {
      oneRow: centers.length > 0 && (Math.max(...centers) - Math.min(...centers) <= 2 || needed > el.clientWidth && rows === 2),
      fits: el.scrollWidth <= el.clientWidth + 1 && strip.scrollWidth <= strip.clientWidth + 1,
    };
  })).toEqual({ oneRow: true, fits: true });
}
