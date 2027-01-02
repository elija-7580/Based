// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test, type Page, type Locator } from "@playwright/test";

async function tabTo(page: Page, target: Locator, back = false) {
  await expect(target).toBeVisible();
  for (let step = 0; step < 45; step++) {
    if (await target.evaluate(e => e === document.activeElement)) return;
    await page.keyboard.press(back ? "Shift+Tab" : "Tab");
  }
  await expect(target).toBeFocused();
}
async function library(page: Page) {
  await page.goto("/#library");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "", { timeout: 25_000 });
  await expect(page.getByTestId("library")).toHaveAttribute("data-loaded", "");
}
async function seed(page: Page, n: number) {
  await page.evaluate(async count => {
    const { client } = (window as unknown as { __based: { client: { command(c: unknown): Promise<string> } } }).__based;
    for (let i = 1; i <= count; i++) await client.command({ op: "createPage", title: "Article " + i });
    await client.command({ op: "createDatabase", title: "Projects", rows: 35 });
  }, n);
  await expect(page.locator("button.lib-title").first()).toHaveText("Projects");
}
async function foot(page: Page, id: string, phone: boolean) {
  const area = page.locator(".panel > .area-keys");
  await expect(area.getByTestId(id)).toHaveCount(1);
  await expect(area).toHaveCount(1);
  await expect(area.locator(".based-hints")).toHaveCount(1);
  if (phone) await expect(area).toBeHidden();
  else {
    await expect(area).toBeInViewport({ ratio: 1 });
    await expect(area.getByTestId(id)).toBeInViewport({ ratio: 1 });
    if (id === "library-keys") {
      await expect.poll(() => area.evaluate(e => Math.ceil(e.parentElement!.querySelector(".lib-list")!.getBoundingClientRect().bottom - e.getBoundingClientRect().top))).toBeLessThanOrEqual(0);
    }
    await expect.poll(() => area.evaluate(e => Math.round(e.parentElement!.getBoundingClientRect().bottom - e.getBoundingClientRect().bottom))).toBe(0);
  }
}
for (const theme of ["light", "dark"] as const) {
  for (const phone of [false, true]) {
    test(`Library and database share the panel footer · ${theme} · ${phone ? "touch" : "desktop"}`, async ({ browser, baseURL }) => {
      test.setTimeout(90_000);
      const page = await browser.newPage({ baseURL, colorScheme: theme, isMobile: phone, hasTouch: phone });
      try {
        await page.addInitScript(() => localStorage.setItem("based.showAreaKeys", "true"));
        await page.addInitScript(t => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
        const sizes = phone ? [[390,844], [430,932]] as const : [[900,600], [1280,820], [1728,1000]] as const;
        for (const [width, height] of sizes) {
          await page.setViewportSize({ width, height });
          await library(page);
          if (width === sizes[0][0]) await seed(page, 3);
          await foot(page, "library-keys", phone);
          const name = page.locator("button.lib-title").first();
          await expect(name).toHaveText("Projects");
          if (phone) await name.tap();
          else {
            await expect(page.getByRole("heading", { name: width < 1120 ? "Library" : "Pages" })).toBeFocused();
            await page.keyboard.press("j");
            await expect(name).toBeFocused();
            await page.keyboard.press("x");
            await expect(page.getByTestId("library-selected")).toContainText("1 selected");
            await page.keyboard.press("Escape");
            await expect(page.getByTestId("library-selected")).toHaveCount(0);
            await expect(name).toBeFocused();
            await page.keyboard.press("Enter");
          }
          await expect(page.locator(".dbui-scroll").first()).toBeVisible();
          await foot(page, "database-keys", phone);
          if (!phone) {
            const footer = page.locator(".panel > .area-keys");
            await expect.poll(() => footer.evaluate(e => Math.ceil(e.parentElement!.querySelector(".dbui-scroll")!.getBoundingClientRect().bottom - e.getBoundingClientRect().top))).toBeLessThanOrEqual(0);
          }
        }
      } finally { await page.close(); }
    });
  }
}
test("Virtual rows, native text, context menu and focus after closing the sheet", async ({ playwright, browserName, baseURL }, info) => {
  test.setTimeout(60_000);
  // WebKit's ephemeral context loses its workspace on reload.
  const context = await playwright[browserName].launchPersistentContext(info.outputPath("profile"), {
    baseURL: baseURL!, viewport: { width: 900, height: 600 },
  });
  try {
    const page = context.pages()[0] ?? await context.newPage();
    await library(page);
    const last = page.locator("button.lib-title").last();
    await expect(last).toBeVisible();
    const lastName = (await last.innerText()).trim();
    await seed(page, 60);
    const key = (v: string) => page.keyboard.press(v);
    await key("End");
    const title = page.locator(".lib-title:focus");
    await expect(title).toBeInViewport();
    await expect(title).toHaveText(lastName);
    expect(await page.locator(".lib-list").evaluate(e => e.scrollTop)).toBeGreaterThan(0);
    await key("Home");
    await expect(title).toHaveText("Projects");
    await key("x");
    await key("j");
    await key("j");
    await key("Shift+x");
    await expect(page.getByTestId("library-selected")).toContainText("3 selected");
    await key("Escape");
    await key("k");
    await key("k");
    await expect(title).toHaveText("Projects");
    await key("ControlOrMeta+Shift+/");
    await page.keyboard.type("Whiteboard");
    await expect(page.locator('[data-key-id="whiteboard.pen"]')).toContainText("Pen");
    await key("Escape");
    await expect(title).toHaveText("Projects");
    await key("Shift+F10");
    await expect(page.getByRole("menu").first()).toBeVisible();
    await key("Escape");
    await expect(title).toHaveText("Projects");
    const search = page.getByRole("searchbox", { name: "Search the library" });
    await tabTo(page, search, true);
    await page.keyboard.type("jkx");
    await expect(search).toHaveValue("jkx");
    await expect(page.getByTestId("library-selected")).toHaveCount(0);
    await key("ControlOrMeta+Shift+/");
    await page.keyboard.type("Graph");
    await expect(page.locator('[data-key-id="graph.fit"]')).toBeVisible();
    await key("Escape");
    await expect(search).toBeFocused();
    // Die Suche bleibt in dieser Sitzung stehen, auch über ein Neuladen; hier geht es um die Liste danach.
    await search.fill("");
    await page.reload();
    await expect(page.getByRole("heading", { name: "Library" })).toBeFocused();
    await expect(page.getByTestId("library")).toHaveAttribute("data-loaded", "");
    await key("j");
    await expect(title).toHaveText("Projects");
    await expect(title).toBeInViewport();
    await key("Alt+Enter");
    await expect(page.getByTestId("split")).toBeVisible();
    await expect(page.locator(".panel[data-pane=left] > .area-keys .based-hints")).toHaveCount(1);
    await expect(page.locator(".panel[data-pane=right] > .area-keys .based-hints")).toHaveCount(1);
  } finally { await context.close(); }
});

test("Whiteboard tool keys match the shortcut sheet and the tool badges", async ({ page }) => {
  await library(page);
  await page.keyboard.press("ControlOrMeta+n");
  await page.keyboard.type("board");
  await expect(page.getByTestId("new-palette").getByRole("option", { name: "New board" })).toBeVisible();
  await page.keyboard.press("Enter");
  const board = page.getByTestId("board").and(page.getByRole("application"));
  await tabTo(page, board);
  const mod = await page.evaluate(() => /Mac|iPhone|iPad/.test(navigator.platform) || /Mac OS X|iPhone|iPad/.test(navigator.userAgent) ? "Meta" : "Control");
  await page.keyboard.down(mod);
  await expect(board.locator('[data-testid="board-tool-pen"] [data-key-target="whiteboard.pen"]')).toHaveText("P");
  await expect(board.locator('[data-testid="board-tool-page"] [data-key-target="whiteboard.page"]')).toHaveText("@");
  await page.keyboard.up(mod);
  const tools = ["select", "hand", "pen", "highlighter", "eraser", "lasso", "text", "note", "shape", "connector", "frame"];
  await page.keyboard.press("ControlOrMeta+Shift+/");
  const sheet = page.getByTestId("shortcut-sheet");
  await expect(sheet).toBeVisible();
  const keys = new Map<string, string>();
  for (const id of tools) {
    const entry = sheet.locator(`[data-key-id="whiteboard.${id}"]`);
    const label = await entry.locator(".keys-label").innerText();
    const tool = page.getByTestId("board-tool-" + id);
    await expect(tool).toHaveAccessibleName(label);
    keys.set(id, (await entry.innerText()).replace(label, "").trim().replace(/^(⇧|Shift\+?)/, "Shift+").replaceAll(/\s/g, ""));
  }
  await page.keyboard.press("Escape");
  await expect(board).toBeFocused();
  for (const [id, key] of keys) {
    await page.keyboard.press(key);
    await expect(board).toHaveAttribute("data-tool", id);
    await page.keyboard.press("Escape");
  }
});

test("Main areas, People, assignment, Back and reload without a pointer", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("based.showAreaKeys", "true"));
  await page.setViewportSize({ width: 1280, height: 820 });
  await library(page);
  const key = (k: string) => page.keyboard.press(k);
  for (const [k, name] of [["u", "customers"], ["i", "notifications"], ["h", "home"], ["l", "library"], ["a", "team"], ["m", "mail"], ["d", "calendar"], ["t", "tasks"]] as const) {
    await key("g");
    await key(k);
    await expect(page).toHaveURL(new RegExp("#" + name + "$"));
    await expect(page.locator(".panel .screen-loading")).toHaveCount(0);
    await expect.poll(() => page.evaluate(() => !!document.activeElement?.closest(".panel"))).toBe(true);
    if (name === "customers") await foot(page, "people-keys", false);
    if (name === "team") {
      await expect(page.getByTestId("team-keys")).toContainText("assign");
      await key("a");
      const field = page.getByTestId("team-assignment").getByRole("textbox", { name: /^Task/ });
      await expect(field).toBeFocused();
      await key("Escape");
      await expect(field).toBeHidden();
      await expect.poll(() => page.evaluate(() => !!document.activeElement?.closest(".panel"))).toBe(true);
    }
  }
  await key("ControlOrMeta+[");
  await expect(page).toHaveURL(/#calendar$/);
  await expect(page.getByTestId("calendar-screen")).toBeVisible();
  await expect.poll(() => page.evaluate(() => !!document.activeElement?.closest(".panel"))).toBe(true);
  await page.reload();
  await expect(page.getByTestId("calendar-screen")).toBeVisible();
  await expect.poll(() => page.evaluate(() => !!document.activeElement?.closest(".panel"))).toBe(true);
});
