// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { expect, test } from "@playwright/test";

test("Die Suche sitzt rechts neben den Filtern und bleibt mit Tab erreichbar", async ({ page }) => {
  const positions = new Map<number, { right: number; top: number }>();
  for (const hash of ["library", "customers", "meetings", "drive"]) {
    await page.goto("/#" + hash);
    const search = page.getByRole("searchbox", { name: /^Search / });
    await expect(search).toBeVisible();
    const tools = page.getByRole("group", { name: / tools$/ }).filter({ has: search });
    for (const width of [1280, 1728, 900]) {
      await page.setViewportSize({ width, height: 820 });
      await expect(tools).toBeVisible();
      const bounds = await tools.evaluate(el => {
        const bar = el.getBoundingClientRect();
        const field = el.querySelector("input[type=search]")!.parentElement!.getBoundingClientRect();
        const input = el.querySelector("input[type=search]")!.getBoundingClientRect();
        return { inset: bar.right - field.right, top: field.top - bar.top, overflow: el.scrollWidth - el.clientWidth, position: { right: Math.round(input.right), top: Math.round(input.top) } };
      });
      expect(bounds.overflow, hash).toBeLessThanOrEqual(1);
      expect(bounds.inset, hash).toBeLessThan(20);
      if (width >= 1280) expect(bounds.top, hash).toBeLessThan(12);
      const { position } = bounds;
      if (!positions.has(width)) positions.set(width, position);
      expect(position.right, hash).toBe(positions.get(width)!.right);
      if (width >= 1280) expect(position.top, hash).toBe(positions.get(width)!.top);
      await search.focus();
      await page.keyboard.press("Shift+Tab");
      await page.keyboard.press("Tab");
      await expect(search).toBeFocused();
    }
    if (hash === "library") {
      const star = tools.getByRole("button", { name: "Favorites", exact: true });
      await tools.getByRole("button", { name: /^In:/ }).focus();
      await page.keyboard.press("ArrowRight");
      await expect(star).toBeFocused();
      await page.keyboard.press("Space");
      await expect(star).toHaveAttribute("aria-pressed", "true");
      await page.keyboard.press("Space");
      await expect(star).toHaveAttribute("aria-pressed", "false");
    }
    if (hash === "drive") {
      const first = page.getByTestId("source-icloud");
      const next = page.getByTestId("source-google");
      await expect(first).toHaveCSS("border-top-width", "0px");
      expect((await first.boundingBox())!.y).toBeGreaterThan((await search.boundingBox())!.y);
      expect((await next.boundingBox())!.y).toBeGreaterThan((await first.boundingBox())!.y);
      await page.setViewportSize({ width: 760, height: 600 });
      const name = first.locator(".backlink-title"), detail = first.locator(".unlinked-snippet");
      expect((await detail.boundingBox())!.y).toBeGreaterThan((await name.boundingBox())!.y);
      await expect(first).toBeInViewport();
    }
  }
});

test("Library und Drive zeigen nur den Filterwert und behalten den vollständigen Namen", async ({ page }) => {
  for (const [hash, type, sort, nextType, nextSort] of [
    ["library", "Pages and databases", "Last edited", "Pages", "Title"],
    ["drive", "All types", "Name", "Images", "Size"],
  ] as const) {
    await page.goto("/#" + hash);
    const tools = page.getByRole("group", { name: / tools$/ }).filter({ has: page.getByRole("searchbox") });
    if (hash === "library") await expect(tools.getByRole("button", { name: "In: Anywhere" })).toHaveText("Anywhere");
    for (const [label, value, next] of [["Type", type, nextType], ["Sort", sort, nextSort]] as const) {
      const picker = tools.getByRole("button", { name: label + ": " + value, exact: true });
      await expect(picker).toHaveText(value);
      await picker.click();
      await page.getByRole("menuitem", { name: next, exact: true }).click();
      await expect(tools.getByRole("button", { name: label + ": " + next, exact: true })).toHaveText(next);
    }
  }
});
