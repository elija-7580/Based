// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test, type Page } from "@playwright/test";

async function openList(page: Page, locked = false) {
  await page.goto("/#home");
  await page.locator("[data-testid=based-root][data-ready]").waitFor();
  await page.evaluate(async locked => {
    interface Store {
      blocks: Map<string, { props: { databaseID: string } }>;
      databases: Map<string, { id: string }>;
      transact(name: string, f: (tx: { put(data: unknown): void }) => void): void;
    }
    const { client, history } = (globalThis as unknown as { __based: {
      client: { command(c: unknown): Promise<string>; openPage(id: string): Promise<{ store: Store }> };
      history: { navigate(r: unknown): void };
    } }).__based;
    const id = await client.command({ op: "createDatabase", rows: 1001, title: "Reading" });
    const { store } = await client.openPage(id);
    const db = store.databases.get(store.blocks.get(id)!.props.databaseID)!;
    store.transact("Reading", tx => tx.put({ kind: "database", data: { ...db, locked, properties: [
      { id: "title", name: "Name", type: "title" },
      { id: "note", name: "Note", type: "text" },
    ] } }));
    history.navigate({ name: "page", id });
  }, locked);
  await expect(page.getByRole("columnheader").filter({ hasText: "Note" })).toBeVisible();
}

for (const density of ["compact", "comfortable"]) {
  test("Arbeitsfläche, Dichte und Zeilendetail · " + density, async ({ page }) => {
    await page.setViewportSize({ width: 900, height: 600 });
    await page.addInitScript(density => localStorage.setItem("based.appearance", JSON.stringify({
      density, theme: density === "compact" ? "dark" : "light", style: density === "compact" ? "bold" : "default",
    })), density);
    await openList(page);
    const grid = page.getByRole("grid");
    const rows = grid.locator(".dbui-vrow[data-row-id]");
    const height = density === "compact" ? 28 : 32;
    await expect(rows.first()).toHaveCSS("height", height + "px");
    await expect.poll(() => rows.evaluateAll(els => {
      const boxes = els.map(el => el.getBoundingClientRect());
      return boxes.filter(r => r.top >= document.querySelector(".dbui-thead")!.getBoundingClientRect().bottom &&
        r.bottom <= document.querySelector(".dbui-tfoot")!.getBoundingClientRect().top).length;
    })).toBeGreaterThanOrEqual(6);
    await grid.focus();
    await page.keyboard.press("Meta+ArrowDown");
    await expect(grid.locator("[data-active]")).toHaveAttribute("aria-rowindex", "1002");
    await expect(grid.locator(".active")).toBeInViewport();
    await expect.poll(() => rows.evaluateAll(els => {
      const last = els.at(-1)!.getBoundingClientRect();
      return Math.round(last.top - els.at(-2)!.getBoundingClientRect().top);
    })).toBe(height);
    await page.keyboard.press("Space");
    const peek = page.getByTestId("row-peek");
    await expect(peek.getByTestId("row-properties").getByText("Note")).toBeVisible();
    await expect(peek.getByRole("button", { name: "Edit Note Empty" })).toBeVisible();
    await page.getByRole("button", { name: "Open as full page" }).click();
    await expect(peek).toHaveCount(0);
    const field = page.getByRole("button", { name: "Edit Note" });
    await expect(field).toBeInViewport();
    await page.getByLabel("Page title").focus();
    await page.keyboard.press("Tab");
    await expect(field).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("dialog", { name: "Edit Note" })).toBeVisible();
    await page.keyboard.type("Read again");
    await page.keyboard.press("Enter");
    await expect(field).toHaveText("Read again");
    await expect(page.getByRole("navigation", { name: "Breadcrumb" }).locator("[aria-current=page]")).toHaveCount(1);
  });
}

test("Geschützte Felder bleiben auf der ganzen Seite geschützt", async ({ page }) => {
  await openList(page, true);
  await page.getByRole("grid").focus();
  await page.keyboard.press("Space");
  await page.getByRole("button", { name: "Open as full page" }).click();
  await expect(page.getByTestId("row-peek")).toHaveCount(0);
  await expect(page.getByTestId("row-properties")).toContainText("Note");
  await expect(page.getByRole("button", { name: "Edit Note" })).toHaveCount(0);
});

test("Design-Kit · Aktionen im Fokus, eine Leeraktion und Dialogfuß", async ({ page, browserName }) => {
  await page.goto("/#prefs-kit");
  const kit = page.getByTestId("kit-work");
  const row = kit.locator(".based-row");
  await expect(page.getByTestId("kit-empty").getByRole("button")).toHaveCount(1);
  await expect(row).toContainText("Ada");
  await expect(row).toContainText("In review");
  await kit.getByRole("button", { name: "History" }).focus();
  await page.keyboard.press("Tab");
  await expect(row.getByRole("button")).toBeFocused();
  await expect(row.locator(".based-row-actions")).toHaveCSS("opacity", "1");
  await expect(row.locator(".keycap")).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("kit-sheet")).toBeVisible();
  await page.keyboard.press("Escape");
  await kit.getByRole("button", { name: "Rename" }).click();
  const footer = page.locator("dialog .based-dialog-footer");
  await expect(footer.locator(".keycap")).toBeInViewport();
  const input = page.getByRole("dialog", { name: "Rename page" }).getByLabel("Page name");
  await expect(input).toHaveValue("Lecture notes");
  await input.fill("Discard");
  await footer.getByRole("button", { name: "Cancel" }).click();
  await expect(row).toContainText("Lecture notes");
  await kit.getByRole("button", { name: "Rename" }).click();
  await expect(input).toHaveValue("Lecture notes");
  await input.fill("Keep");
  await page.keyboard.press(browserName === "webkit" ? "Meta+Enter" : "Control+Enter");
  await expect(row).toContainText("Keep");
  await expect(kit.locator("[aria-current=page]")).toHaveText("Keep");
  await expect(footer).toBeHidden();
  await expect(kit.getByRole("button", { name: "Rename" })).toBeFocused();
  await page.setViewportSize({ width: 900, height: 600 });
  await page.getByTestId("astryx-kit").getByLabel("Page name").first().fill("D".repeat(200));
  await row.getByRole("button").focus();
  expect(await row.evaluate(el => {
    const box = (s: string) => el.querySelector(s)!.getBoundingClientRect();
    return box(".based-row-title").right <= box(".based-row-info").left &&
      box(".based-row-info + .based-row-info").right <= box(".based-row-actions").left &&
      el.scrollWidth <= el.clientWidth;
  })).toBe(true);
});
