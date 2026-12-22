// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { areaMore } from "./area-more.js";
import { expect, test } from "@playwright/test";

test("Library types: assign an existing database, filter, pin and create a second source", async ({ page }) => {
  await page.goto("/#library");
  const library = page.getByTestId("library");
  await expect(library).toHaveAttribute("data-loaded", "");
  await page.evaluate(() => {
    type Client = { command: (q: unknown) => Promise<unknown> };
    return (globalThis as unknown as { __based: { client: Client } }).__based.client.command({ op: "createDatabase", title: "Pflanzen", rows: 0 });
  });
  await areaMore(page, /^Manage types/);
  const panel = page.getByTestId("library-types");
  await panel.getByRole("button", { name: "Edit type for Pflanzen" }).click();
  await panel.getByLabel("Type name").fill("Pflanze");
  await panel.getByRole("button", { name: "Save type" }).click();
  const type = panel.getByText("Pflanze", { exact: true });
  await expect(type).toBeVisible();
  await panel.getByRole("button", { name: "Pin Pflanzen", exact: true }).click();
  await expect(panel.getByRole("button", { name: "Unpin Pflanzen" })).toBeVisible();
  await type.click();
  await expect(library.getByRole("listitem", { name: "Pflanzen" })).toBeVisible();
  await expect(library.getByRole("button", { name: "Type: Pflanze" })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await areaMore(page, /^Manage types/);
  await panel.getByRole("button", { name: "New database" }).click();
  await panel.getByLabel("Database name").fill("Erde");
  await panel.getByLabel("Type name").fill("Boden");
  await panel.getByRole("button", { name: "Create database" }).click();
  await expect(panel.getByText("Boden", { exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  // Abnahme 22.12.2026 (am Handy nachschlagen): mit Arten bekam die Spalte „Type“ fest 29 % der Zeile, auch für
  // „Page“ – vom Namen blieb „Idee für den Hofladen: A…“. Jetzt nimmt die Art nur, was ihr Text braucht.
  // Die Liste hinter dem Blatt ansehen, ohne neu zu laden: WebKit hat im flüchtigen Testprofil kein OPFS, nach einem
  // Neuladen gibt es dort keinen Workspace mehr – also keine Arten, und die Spalte „Type“ bleibt schmal ausgeblendet.
  // Erst wenn die neue Datenbank in der Liste des Blatts steht, ist das Anlegen fertig (vorher zeigt schon die
  // Vorschau im Formular „Boden“, und das Blatt lässt sich während des Anlegens nicht schließen).
  await expect(panel.getByRole("button", { name: "Open Erde" })).toBeVisible();
  await panel.getByRole("button", { name: "Close", exact: true }).click();
  await expect(panel).toHaveCount(0);
  await library.getByRole("button", { name: "Type: Pflanze" }).click();
  await page.getByRole("menuitem", { name: "Pages and databases" }).click();
  await expect(library.getByRole("listitem", { name: "Erde" })).toBeVisible();
  // Beide Formen der Art: der bloße Text („Page“) und die Marke einer zugewiesenen Art („Boden“).
  for (const kind of [".lib-kind:not([data-typed])", ".lib-kind[data-typed]"]) {
    const row = library.locator(".lib-list .lib-row", { has: page.locator(kind) }).first();
    await expect(row.locator(".lib-kind"), kind).toBeVisible();
    const widths = await row.evaluate((el) => {
      const kind = el.querySelector(".lib-kind")!;
      const text = document.createRange();
      text.selectNodeContents(kind);
      return { row: el.getBoundingClientRect().width, kind: kind.getBoundingClientRect().width, text: text.getBoundingClientRect().width, title: el.querySelector(".lib-title")!.getBoundingClientRect().width };
    });
    expect(widths.text, kind).toBeGreaterThan(0);
    expect(widths.kind - widths.text, kind).toBeLessThan(4);
    expect(widths.kind, kind).toBeLessThanOrEqual(widths.row * 0.29 + 1);
    expect(widths.title, kind).toBeGreaterThan(widths.row * 0.55);
  }
});
