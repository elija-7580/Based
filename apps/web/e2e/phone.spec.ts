// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test, type Page } from "@playwright/test";
import { fileURLToPath } from "node:url";

const screens = fileURLToPath(new URL("../../../docs/design/screens", import.meta.url));
const shots = process.env.BASED_SCREENSHOTS === "1";

// Handy (390 × 844, Touch): die Oberfläche läuft später in einer iPhone-Hülle. Geprüft wird, was mit dem Finger
// anders ist als mit der Maus: die schwebende Seitenleiste schließt nach der Wahl, die Einstellungen zeigen erst die
// Liste und dann die Seite, ein Tipp auf den Titel einer Zeile öffnet die Zeile, nichts ragt seitlich hinaus.
test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

async function fresh(page: Page) {
  await page.goto("/");
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
}

const noOverflow = (page: Page) =>
  expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);

test("Handy: Seitenleiste schwebt nur auf Wunsch und schließt nach der Wahl", async ({ page }) => {
  await fresh(page);
  const id = await page.evaluate(() =>
    (globalThis as unknown as { __based: { client: { command: (c: unknown) => Promise<string> } } }).__based.client.command({ op: "createDatabase", rows: 3, title: "Tasks" }));
  await page.goto(`/#page-${id}`);
  const sidebar = page.getByRole("navigation", { name: "Workspace" });
  await expect(sidebar).toBeHidden();
  await page.getByTestId("sidebar-show").tap();
  await expect(sidebar).toBeVisible();
  // Auch ein Tipp auf die schon offene Seite schließt die Leiste – sonst verdeckt sie am Handy den Inhalt.
  await sidebar.getByRole("treeitem", { name: "Tasks", exact: true }).tap();
  await expect(sidebar).toBeHidden();
  await noOverflow(page);
});

test("Handy: Einstellungen zeigen erst die Liste, dann die Seite mit Weg zurück", async ({ page }, testInfo) => {
  await fresh(page);
  await page.goto("/#appearance");
  const nav = page.getByRole("navigation", { name: "Settings pages" });
  await expect(nav).toBeVisible();
  await expect(page.getByTestId("settings-page")).toBeHidden();
  expect((await nav.boundingBox())!.width).toBeGreaterThan(300);
  if (shots && testInfo.project.name === "chromium") await page.screenshot({ path: `${screens}/web-phone-settings-list-light.png` });

  await nav.getByText("Sync & server").tap();
  const settingsPage = page.getByTestId("settings-page");
  await expect(settingsPage).toHaveAttribute("data-page", "sync");
  await expect(nav).toBeHidden();
  expect((await settingsPage.boundingBox())!.width).toBeGreaterThan(280);
  await noOverflow(page);
  if (shots && testInfo.project.name === "chromium") await page.screenshot({ path: `${screens}/web-phone-settings-page-light.png` });

  await page.locator(".settings-back").getByRole("button", { name: "Settings" }).tap();
  await expect(nav).toBeVisible();
  await expect(settingsPage).toBeHidden();
});

test("Handy: Tipp auf den Titel einer Zeile öffnet die Zeile", async ({ page }, testInfo) => {
  await fresh(page);
  test.skip(!(await page.evaluate(() => matchMedia("(hover: none)").matches)), "Browser meldet hier einen Zeiger mit Hover");
  const id = await page.evaluate(() =>
    (globalThis as unknown as { __based: { client: { command: (c: unknown) => Promise<string> } } }).__based.client.command({ op: "createDatabase", rows: 3, title: "Tasks" }));
  await page.goto(`/#page-${id}`);
  const db = page.locator(".shell-database.full");
  await db.locator(".dbui-list-title").first().tap();
  await expect(page.getByTestId("row-peek")).toBeVisible();
  await noOverflow(page);
  if (shots && testInfo.project.name === "chromium") await page.screenshot({ path: `${screens}/web-phone-row-light.png` });
});

test("Handy: ein Kopplungs-Link vom Mac füllt Adresse und Token", async ({ page }) => {
  await fresh(page);
  await page.goto("/#prefs-sync");
  const url = page.getByLabel("Server URL");
  await url.fill("based://pair?url=https%3A%2F%2Fmac.example.ts.net%3A8443&token=bdo_abc123");
  await expect(url).toHaveValue("https://mac.example.ts.net:8443");
  await expect(page.getByLabel("Token")).toHaveValue("bdo_abc123");
});

test("phone tabs, creation, workspace destinations and returning to a wide screen", async ({ page }) => {
  await page.goto("/#home");
  const shell = page.getByTestId("based-root");
  await expect(shell).toHaveAttribute("data-ready", "");
  const tabs = page.getByTestId("phone-tabs");
  await expect(tabs.getByRole("button")).toHaveCount(4);
  for (const width of [320, 390, 430]) {
    await page.setViewportSize({ width, height: 844 });
    const targets = await page.locator(".phone-bar button").evaluateAll(items => items.map(item => {
      const box = item.getBoundingClientRect();
      return box.height >= 44 && box.width >= 44 && box.left >= 0 && box.right <= innerWidth && box.bottom <= innerHeight
        && document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)?.closest("button") === item;
    }));
    expect(targets).toEqual([true, true, true, true, true, true]);
  }
  await page.getByTestId("phone-notifications").tap();
  await expect(page.getByTestId("phone-notifications")).toHaveAttribute("aria-current", "page");
  await page.getByTestId("phone-tasks").tap();
  await expect(page.getByTestId("phone-tasks")).toHaveAttribute("aria-current", "page");
  await page.getByTestId("phone-create").tap();
  await expect(page.getByRole("menu", { name: "New", exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByTestId("phone-more").tap();
  await expect(page.getByTestId("phone-menu").getByText("Search", { exact: true })).toHaveCount(1);
  for (const id of ["projects", "team", "chat", "mail", "calendar", "calls", "customers", "settings"]) {
    await expect(page.getByTestId("phone-" + id)).toBeVisible();
  }
  await page.getByTestId("phone-calendar").tap();
  await expect(page).toHaveURL(/#calendar/);
  const calendar = page.getByTestId("calendar-screen");
  const timeGrid = calendar.locator('[aria-label="Time grid"]');
  await expect(timeGrid).toBeVisible();
  await expect(timeGrid).toHaveAttribute("data-count", "1");
  await expect(page.getByTestId("area-topbar").getByRole("button", { name: /^New event/ })).toBeEnabled();
  await expect(page.getByTestId("phone-more")).toHaveAttribute("aria-current", "page");
  await page.getByTestId("phone-more").tap();
  await page.getByTestId("phone-projects").tap();
  await expect(page.getByTestId("projects")).toBeVisible();
  await expect(page.getByTestId("phone-more")).toHaveAttribute("aria-current", "page");
  await page.setViewportSize({ width: 1024, height: 768 });
  await expect(tabs).toHaveCount(0);
  await expect(shell).not.toHaveAttribute("data-phone", "");
  await expect(page.getByTestId("projects")).toBeVisible();
});

// Abnahme 22.12.2026 (I2): Seiten am Handy nachschlagen. Die Zeilen der Library waren 32 px hoch, und nur der 20 px
// hohe Name öffnete die Seite – daneben getippt wurde sie bloß ausgewählt. Das Zeichen des gewählten Tabs „Tasks“ war
// gefüllt ein schwarzer Fleck ohne Haken.
test("Handy: Library-Zeilen sind Daumenziele und öffnen die Seite; der gewählte Tab bleibt lesbar", async ({ page }) => {
  await fresh(page);
  const id = await page.evaluate(() =>
    (globalThis as unknown as { __based: { client: { command: (c: unknown) => Promise<string> } } }).__based.client.command({ op: "createPage", title: "Hofladen Preisliste" }));
  await page.goto("/#library");
  const title = page.locator(".lib-list .lib-row .lib-title", { hasText: "Hofladen Preisliste" });
  await expect(title).toBeVisible();
  const box = (await title.boundingBox())!;
  expect(box.height).toBeGreaterThanOrEqual(44);
  // Tipp an den unteren Rand der Zeile, weit weg von der Schrift: öffnet die Seite.
  await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height - 3);
  await expect(page).toHaveURL(new RegExp("#page-" + id));
  await noOverflow(page);
  const tasks = page.getByTestId("phone-tasks");
  await tasks.tap();
  await expect(tasks).toHaveAttribute("aria-current", "page");
  // Gefüllt hat das Zeichen einen ausgesparten Haken (eigener Pfad in Hintergrundfarbe), sonst wäre es eine Fläche.
  await expect(tasks.locator('svg path[stroke="var(--bg)"]')).toHaveCount(1);
  await expect(page.getByTestId("phone-home").locator('svg path[stroke="var(--bg)"]')).toHaveCount(0);
});

test("phone dialogs have thumb-sized controls and readable inputs before Safari focuses them", async ({ page }) => {
  await fresh(page);
  await page.goto("/#calendar");
  await page.getByTestId("area-topbar").getByRole("button", { name: "New event" }).tap();
  const editor = page.getByTestId("event-dialog");
  await expect(editor).toBeVisible();
  const field = editor.getByRole("textbox", { name: "Location" });
  await expect(field).not.toBeFocused();
  expect(await field.evaluate((el) => parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(16);
  for (const target of [editor.getByRole("button", { name: "Create", exact: true }),
    editor.getByRole("button", { name: /^Duration/ }), field.locator("xpath=ancestor::*[contains(@class,'astryx-text-input')][1]")]) {
    await expect(target).toBeVisible();
    // The dialog becomes visible before its opening scale transition finishes.
    await expect.poll(async () => {
      const bounds = await target.boundingBox();
      return bounds ? Math.min(bounds.width, bounds.height) : 0;
    }, { message: `Minimum touch size for ${target}` }).toBeGreaterThanOrEqual(44);
  }
  await noOverflow(page);
});

for (const [width, height] of [[390, 844], [430, 932]] as const) {
  for (const theme of ["light", "dark"] as const) {
    test(`Nachschlagen, Zeile ändern, zurück und Aufgabe abhaken - ${width} - ${theme}`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await page.addInitScript(t => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
      await page.goto("/#home");
      await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
      await page.evaluate(async () => {
        const c = (globalThis as unknown as { __based: { client: { command(c: unknown): Promise<unknown> } } }).__based.client;
        await c.command({ op: "seedDueTasks" });
        await c.command({ op: "seedDatabase", count: 20 });
      });
      await page.getByTestId("phone-sections").getByText("Agenda").tap();
      const task = page.getByTestId("home-row").filter({ hasText: "File the tax return" });
      await expect(task).toBeVisible();
      const search = page.getByTestId("phone-search");
      await expect(search).toBeInViewport();
      await search.tap();
      const field = page.getByRole("combobox", { name: "Search pages" });
      await expect(field).toBeFocused();
      await page.keyboard.type("Row 17");
      await page.getByRole("option").filter({ hasText: "Row 17" }).first().tap();
      await expect(page.getByLabel("Page title")).toHaveValue("Row 17");
      const back = page.getByRole("button", { name: "Back", exact: true }).first();
      await back.tap();
      await expect(task).toBeInViewport();
      await search.tap();
      await expect(field).toBeFocused();
      await page.keyboard.type("Big 20");
      await page.getByRole("option").filter({ hasText: "Big 20" }).first().tap();
      // Wie in database-click: die virtualisierte Liste an eine entfernte Stelle rollen.
      const scroll = page.getByTestId("list-scroll");
      await scroll.evaluate(el => { el.scrollTop = el.scrollHeight; });
      const anchor = page.locator(".dbui-list-title").getByText("Row 18", { exact: true });
      await expect(anchor).toBeInViewport();
      const position = await scroll.evaluate(el => el.scrollTop);
      expect(position).toBeGreaterThan(0);
      await anchor.tap();
      await expect(page.getByLabel("Row title")).toHaveValue("Row 18");
      await page.getByRole("button", { name: "Edit Tags" }).tap();
      const options = page.getByLabel("Search options");
      await expect(options).toBeFocused();
      await page.keyboard.type("Morgen");
      await page.getByText("Create", { exact: true }).filter({ visible: true }).first().tap();
      await page.getByLabel("Row title").tap();
      await expect(page.getByTestId("row-peek")).toContainText("Morgen");
      await noOverflow(page);
      await page.getByRole("button", { name: "Close", exact: true }).last().tap();
      await expect(page.getByTestId("row-peek")).toHaveCount(0);
      await expect(anchor).toBeInViewport();
      await expect.poll(() => scroll.evaluate(el => el.scrollTop)).toBe(position);
      // die Zeile zeigt nur zwei Felder; das geänderte steht auf ihrer Seite
      await anchor.tap();
      await expect(page.getByTestId("row-peek")).toContainText("Morgen");
      await page.getByRole("button", { name: "Close", exact: true }).last().tap();
      await back.tap();
      await expect(page).toHaveURL(/#home$/);
      await expect(task).toBeInViewport();
      await task.tap();
      await page.getByTestId("home-preview").getByRole("button", { name: /Mark done/ }).tap();
      await expect(task).toHaveCount(0);
      await expect(page.getByTestId("home-toast")).toContainText("Marked done");
      await noOverflow(page);
    });
  }
}
