// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { expect, test } from "@playwright/test";

test("Die Suche sitzt rechts neben den Filtern und bleibt mit Tab erreichbar", async ({ page }) => {
  const positions = new Map<number, { right: number; top: number }>();
  for (const hash of ["library", "customers", "meetings", "drive"]) {
    await page.goto("/#" + hash);
    const search = page.getByRole("searchbox", { name: /^Search / });
    await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
    // People, Meetings und Drive zeigen die Suche, sobald es etwas zu suchen gibt
    if (hash === "customers") await page.evaluate(() => (globalThis as unknown as { __based: { client: { customers(q: object): Promise<unknown> } } }).__based.client.customers({ op: "createContact", name: "Anna Berger" }));
    if (hash === "meetings") await page.evaluate(() => (globalThis as unknown as { __based: { client: { command(c: object): Promise<unknown> } } }).__based.client.command({ op: "createMeetingPage" }));
    if (hash === "drive") await page.getByTestId("drive-file-input").setInputFiles({ name: "note.txt", mimeType: "text/plain", buffer: Buffer.from("x") });
    await expect(search).toBeVisible();
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    const tools = page.getByRole("group", { name: / tools$/ }).filter({ has: search });
    for (const width of [1280, 1728, 900]) {
      await page.setViewportSize({ width, height: 820 });
      // Die Spalte des Bereichs kommt und geht mit der Breite, in WebKit erst ein Bild später. Dann ordnet sich die Leiste neu.
      await page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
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
      await tools.getByRole("button", { name: /^Type:/ }).focus();
      await page.keyboard.press("ArrowRight");
      await expect(star).toBeFocused();
      await page.keyboard.press("Space");
      await expect(star).toHaveAttribute("aria-pressed", "true");
      await page.keyboard.press("Space");
      await expect(star).toHaveAttribute("aria-pressed", "false");
    }
    if (hash === "drive") {
      // Externe Ablagen stehen einmal: in der Spalte, im schmalen Fenster in der Auswahl; der Zugriff der AI im Menü
      await page.setViewportSize({ width: 1280, height: 820 });
      await expect(page.getByText("Google Drive", { exact: true })).toHaveCount(1);
      await page.getByTestId("area-topbar").getByRole("button", { name: "More", exact: true }).click();
      await page.getByRole("menuitem", { name: /^iCloud Drive access/ }).click();
      await expect(page.getByRole("region", { name: "Storage access" })).toBeInViewport();
    }
  }
});

test("Wird das Fenster beim Suchen in der Library schmaler oder breiter, geht das Tippen weiter", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/#library");
  const search = page.getByRole("searchbox", { name: "Search the library" }), one = page.locator(".lib-with-tabs");
  await search.click();
  await page.keyboard.type("no");
  await page.setViewportSize({ width: 900, height: 820 });
  await expect(one).toBeVisible();
  await page.keyboard.type("te");
  await page.setViewportSize({ width: 1280, height: 820 });
  await expect(one).toHaveCount(0);
  await page.keyboard.type("s");
  await expect(search).toHaveValue("notes");
  await expect(search).toBeFocused();
});

test("Library und Drive zeigen nur den Filterwert und behalten den vollständigen Namen", async ({ page }) => {
  for (const [hash, type, sort, nextType, nextSort] of [
    ["library", "Pages and databases", "Last edited", "Pages", "Title"],
    ["drive", "All types", "Name", "Images", "Size"],
  ] as const) {
    await page.goto("/#" + hash);
    if (hash === "drive") {
      // Im breiten Fenster sortieren die Spaltenköpfe, der Knopf kommt erst ohne Platz für sie
      await page.setViewportSize({ width: 900, height: 820 });
      await page.getByTestId("drive-file-input").setInputFiles({ name: "note.txt", mimeType: "text/plain", buffer: Buffer.from("x") });
    }
    const tools = page.getByRole("group", { name: / tools$/ }).filter({ has: page.getByRole("searchbox") });
    // Nur ein Ort: Es gibt nichts zu wählen.
    if (hash === "library") { await expect(tools.getByRole("button", { name: /^Type:/ })).toBeVisible(); await expect(tools.getByRole("button", { name: /^In:/ })).toHaveCount(0); }
    for (const [label, value, next] of [["Type", type, nextType], ["Sort", sort, nextSort]] as const) {
      const picker = tools.getByRole("button", { name: label + ": " + value, exact: true });
      await expect(picker).toHaveText(value);
      await picker.click();
      await page.getByRole("menuitem", { name: next, exact: true }).click();
      await expect(tools.getByRole("button", { name: label + ": " + next, exact: true })).toHaveText(next);
    }
  }
});
