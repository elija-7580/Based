// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test, type Page } from "@playwright/test";

// Elijá, 28.12.2026: „favorite stern reagiert hier nicht“ – auf der Seite eines Laufs, also einer Datenbankzeile.

type Store = { blocks: Map<string, { props?: { databaseID?: string } }>; children(p: string): string[] };
type Win = { __based: { client: { command(c: unknown): Promise<string>; openPage(id: string): Promise<{ store: Store; close(): void }> } } };
const command = (page: Page, c: unknown) => page.evaluate((q) => (globalThis as unknown as Win).__based.client.command(q), c);

/** Eine Datenbank mit einer Zeile, die Zeile als ganze Seite offen. */
async function openRow(page: Page, title: string) {
  await page.goto("/#home");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  const db = await command(page, { op: "createDatabase", rows: 1, title: "Check-ins" });
  const row = await page.evaluate(async (id) => {
    const r = await (globalThis as unknown as Win).__based.client.openPage(id);
    try { return r.store.children("d:" + r.store.blocks.get(id)!.props!.databaseID!)[0]!; } finally { r.close(); }
  }, db);
  await command(page, { op: "rename", id: row, title });
  await page.evaluate((id) => { location.hash = "#page-" + id; }, row);
  await expect(page.getByLabel("Page title")).toHaveValue(title);
  return row;
}

test("Stern auf einer Datenbankzeile: gefüllt, in der Leiste, von dort zu öffnen, wieder abwählbar", async ({ page }) => {
  await openRow(page, "Weekly check");
  const star = page.getByTestId("page-favorite"), entry = page.getByRole("treeitem", { name: "Weekly check" });
  await expect(star).toHaveAttribute("aria-pressed", "false");
  await star.click();
  await expect(star).toHaveAttribute("aria-pressed", "true");
  await expect(entry).toHaveCount(1);
  // Nur als Favorit in der Leiste: weder Home noch ein Abschnitt kann sie werden, und aufzuklappen gibt es nichts.
  await expect(entry.getByRole("button", { name: /Expand|Add a page inside/ })).toHaveCount(0);
  await entry.click({ button: "right" });
  const menu = page.getByRole("menu", { name: "Page actions" });
  await expect(menu.getByRole("menuitem", { name: "Remove from Favorites" })).toBeVisible();
  await expect(menu.getByRole("menuitem", { name: /Home|Move to (Private|Teamspace)/ })).toHaveCount(0);
  await page.keyboard.press("Escape");

  await page.getByRole("button", { name: "Home", exact: true }).first().click();
  await entry.click();
  await expect(page.getByLabel("Page title")).toHaveValue("Weekly check");
  // Der Pfad nennt weiter die Datenbank, nicht „Private“.
  await expect(page.locator(".crumb-label", { hasText: "Check-ins" })).toBeVisible();

  await star.click();
  await expect(star).toHaveAttribute("aria-pressed", "false");
  await expect(entry).toHaveCount(0);
});

for (const theme of ["light", "dark"] as const) {
  test(`Stern auf einer Datenbankzeile in drei Fenstergrößen (${theme})`, async ({ page }, info) => {
    await page.addInitScript((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
    await openRow(page, "Weekly check");
    const star = page.getByTestId("page-favorite");
    await star.click();
    for (const [width, height] of [[1280, 820], [900, 600], [1728, 1000]] as const) {
      await page.setViewportSize({ width, height });
      await expect(star).toBeInViewport({ ratio: 1 });
      await expect(star).toHaveAttribute("aria-pressed", "true");
      const row = page.getByRole("treeitem", { name: "Weekly check" });
      await row.hover();
      await expect(row.locator(".tree-icon")).toHaveCSS("opacity", "1");
      if (info.project.name === "chromium") await page.screenshot({ path: `test-results/screens/favorite-row-${theme}-${width}.png` });
    }
  });
}
