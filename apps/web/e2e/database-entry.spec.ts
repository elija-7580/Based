// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test, type Page } from "@playwright/test";

async function createTable(page: Page) {
  await page.goto("/#home");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await page.keyboard.press("Meta+n");
  await expect(page.getByTestId("new-palette")).toBeVisible();
  await page.keyboard.type("datab");
  await page.keyboard.press("Enter");
  const title = page.getByLabel("Page title");
  await expect(title).toBeFocused();
  await expect.poll(() => title.evaluate((el: HTMLTextAreaElement) => el.selectionEnd - el.selectionStart)).toBe("Untitled database".length);
  await page.keyboard.type("Einkauf");
  await page.keyboard.press("Enter");
}

for (const [width, height] of [[1280, 820], [900, 600], [1728, 1000], [390, 844], [430, 932]] as const) {
  for (const theme of ["light", "dark"] as const) {
    test(`Serieneingabe ab dem Datenbanktitel, Suche und Neuladen - ${width} - ${theme}`, async ({ playwright, browserName, baseURL }, testInfo) => {
      test.setTimeout(90_000);
      // Auch WebKit braucht für den Neustart echten Speicher.
      const context = await playwright[browserName].launchPersistentContext(testInfo.outputPath("profile"), {
        baseURL: baseURL!, viewport: { width, height }, isMobile: width < 600, hasTouch: width < 600,
      });
      try {
        const page = context.pages()[0] ?? await context.newPage();
        await page.addInitScript(t => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
        await createTable(page);
        const entry = page.getByRole("textbox", { name: "New row name" });
        const names = Array.from({ length: 20 }, (_, i) => "Artikel " + String(i + 1).padStart(2, "0"));
        for (const name of names) {
          await page.keyboard.type(name);
          await page.keyboard.press("Enter");
        }
        await expect(page.getByLabel("Pages in view")).toHaveText("20");
        await expect(entry).toBeFocused();
        await expect(entry).toBeInViewport({ ratio: 0.95 });
        await expect.poll(() => entry.evaluate((el) => {
          const { x, y, width, height } = el.getBoundingClientRect();
          return [0.1, 0.5, 0.9].every(f => document.elementFromPoint(x + f * width, y + height / 2) === el);
        })).toBe(true);
        if (width < 600) await entry.tap();
        await page.keyboard.press("Escape");
        if (width < 600) {
          // Handy: dieselbe Eingabe in der Liste, danach steht der Fokus auf dem letzten Namen.
          const listed = page.locator(".dbui-list-title");
          await expect(listed.last()).toBeFocused();
          await expect(listed.last()).toHaveText("Artikel 20");
          await page.reload();
          await expect(page.getByLabel("Pages in view")).toHaveText("20");
          await expect(listed.first()).toHaveText("Artikel 01");
          await page.getByTestId("list-scroll").evaluate((el) => { el.scrollTop = el.scrollHeight; });
          await expect(listed.last()).toHaveText("Artikel 20");
          await listed.last().tap();
          await expect(page.getByTestId("row-peek")).toBeVisible();
          return;
        }
        const grid = page.getByRole("grid");
        await expect(grid).toBeFocused();
        await expect(grid.locator(".dbui-cell.active")).toContainText("Artikel 20");
        for (const name of [...names].reverse()) {
          await expect(grid.locator(".dbui-cell.active > span")).toHaveText(name);
          if (name !== names[0]) await page.keyboard.press("ArrowUp");
        }
        await page.keyboard.press("Meta+ArrowDown");
        await expect(grid.locator(".dbui-cell.active")).toContainText("Artikel 20");
        await page.keyboard.press("Space");
        await expect(page.getByTestId("row-peek")).toBeVisible();
        await page.keyboard.press("Escape");
        await expect(grid).toBeFocused();
        await page.reload();
        await expect(page.getByLabel("Pages in view")).toHaveText("20");
        // Nach dem Neustart beide Hälften aus dem virtualisierten Raster lesen.
        const scroller = page.getByTestId("table-scroll");
        for (const bottom of [false, true]) {
          await scroller.evaluate((el, end) => { el.scrollTop = end ? el.scrollHeight : 0; }, bottom);
          const titles = grid.locator(".dbui-cell.title > span");
          await expect.poll(async () => {
            const rendered = await titles.allTextContents();
            return bottom ? rendered.slice(-10) : rendered.slice(0, 10);
          }).toEqual(bottom ? names.slice(-10) : names.slice(0, 10));
        }
        await page.keyboard.press("Meta+k");
        await page.keyboard.type("Artikel 17");
        await expect(page.getByRole("option").filter({ hasText: "Artikel 17" }).first()).toBeVisible();
        await page.keyboard.press("Enter");
        await expect(page.getByLabel("Page title")).toHaveValue("Artikel 17");
      } finally { await context.close(); }
    });
  }
}

test("Zeileneingabe lässt Leerzeilen aus, schützt den letzten Titel und übernimmt beim Verlassen nur einmal", async ({ page }) => {
  await createTable(page);
  const entry = page.getByRole("textbox", { name: "New row name" });
  await expect(entry).toBeFocused();
  await page.keyboard.press("Enter");
  await page.keyboard.type("Kaffee");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Entwurf");
  await page.keyboard.press("Escape");
  const grid = page.getByRole("grid");
  await expect(grid).toBeFocused();
  await expect(grid.locator(".dbui-cell.active")).toContainText("Kaffee");
  await expect(page.getByLabel("Pages in view")).toHaveText("1");
  await page.keyboard.press("Enter");
  await expect(page.locator(".dbui-cell-editor input")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(entry).toBeFocused();
  await page.keyboard.type("Brot");
  await page.keyboard.press("Tab");
  await expect(page.getByLabel("Pages in view")).toHaveText("2");
  await expect(grid.locator(".dbui-cell.title")).toHaveText([/^Kaffee/, /^Brot/]);
  await expect(entry).toHaveCount(0);
  await grid.locator(".dbui-cell.title").last().dblclick();
  await expect(page.locator(".dbui-cell-editor input")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(entry).toBeFocused();
  await page.keyboard.type("Butter");
  await page.getByLabel("Page title").click();
  await expect(page.getByLabel("Page title")).toBeFocused();
  await expect(grid.locator(".dbui-cell.title")).toHaveText([/^Kaffee/, /^Brot/, /^Butter/]);
});

test("Wegscrollen aus einer langen Tabelle erhält den Entwurf", async ({ page }) => {
  await createTable(page);
  for (let i = 0; i < 40; i++) {
    await page.keyboard.type(String(i));
    await page.keyboard.press("Enter");
  }
  const entry = page.getByRole("textbox", { name: "New row name" });
  await expect(page.getByLabel("Pages in view")).toHaveText("40");
  await page.keyboard.type("Zimt");
  const scroll = page.getByTestId("table-scroll");
  await scroll.evaluate((el) => { el.scrollTop = 0; });
  await expect(scroll.locator(".dbui-cell.title > span").first()).toHaveText("0");
  await expect(entry).not.toBeInViewport();
  await expect(entry).toBeFocused();
  await scroll.evaluate((el) => { el.scrollTop = el.scrollHeight; });
  await expect(entry).toBeInViewport();
  await expect(entry).toHaveValue("Zimt");
  await page.keyboard.press("Enter");
  await expect(page.getByLabel("Pages in view")).toHaveText("41");
  await page.keyboard.press("Escape");
  await expect(scroll.locator(".dbui-cell.active > span")).toHaveText("Zimt");
});
