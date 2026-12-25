// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test, type Locator, type Page } from "@playwright/test";
import { blockEditor, editorFields, pasteText } from "./editor-helpers.js";

async function keyboard(page: Page, open: boolean, height?: number) {
  await page.evaluate(({ on, available }) => {
    Object.defineProperties(visualViewport, {
      height: { configurable: true, value: on ? (available ?? (innerHeight === 320 ? 120 : Math.round(innerHeight * .52))) : innerHeight },
      offsetTop: { configurable: true, value: on ? 32 : 0 },
    });
    visualViewport!.dispatchEvent(new Event("resize"));
  }, { on: open, available: height });
}

// Check the actual touch point before Playwright can scroll a covered control into view.
async function touch(target: Locator) {
  // The writing bar is one row that rolls sideways.
  await target.evaluate(el => el.closest(".phone-writing-row") && el.scrollIntoView({ inline: "center", block: "nearest" }));
  await expect.poll(() => target.evaluate(el => {
    const r = el.getBoundingClientRect(), v = visualViewport!;
    return r.height >= 44 && r.width >= 44 && r.top >= v.offsetTop && r.bottom <= v.offsetTop + v.height &&
      r.left >= 0 && r.right <= innerWidth && el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
  })).toBe(true);
  await target.tap();
}

async function visibleCaret(page: Page) {
  await expect.poll(() => page.evaluate(() => {
    const s = getSelection();
    if (!s?.rangeCount || !s.isCollapsed || !document.activeElement?.contains(s.focusNode)) return false;
    const r = s.getRangeAt(0).getBoundingClientRect();
    const edge = document.querySelector(".bx2-slash") ?? document.querySelector("[data-testid=phone-writing]")!;
    const head = document.querySelector(".page-topbar")!.getBoundingClientRect();
    return r.height > 0 && r.top >= Math.max(visualViewport!.offsetTop, head.bottom) && r.bottom <= edge.getBoundingClientRect().top;
  })).toBe(true);
}

for (const [width, height] of [[320, 640], [640, 320], [390, 844], [430, 932], [844, 390], [932, 430]] as const) {
  for (const theme of ["light", "dark"] as const) {
    test.describe(`Writing ${width} × ${height} ${theme}`, () => {
      test.use({ viewport: { width, height }, isMobile: true, hasTouch: true, colorScheme: theme });
      test("touch editing keeps the selection above the keyboard on a long page", async ({ page }) => {
        await page.addInitScript(t => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
        await page.goto("/");
        await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
        const id = await page.evaluate(() => {
          const { client } = (window as unknown as { __based: { client: { command(c: unknown): Promise<string> } } }).__based;
          return client.command({ op: "createPage", title: "Reiseplanung" });
        });
        await page.goto("/#page-" + id);
        const tools = page.getByTestId("phone-writing");
        const button = (name: string) => tools.getByRole("button", { name, exact: true });
        const fields = editorFields(page);
        await blockEditor(page).getByTestId("block-editor-tail").tap({ position: { x: 32, y: 12 } });
        await expect(fields.first()).toBeFocused();
        await expect(tools).toBeHidden();
        await pasteText(page, Array.from({ length: 60 }, (_, i) => "Etappe " + i).join("\n\n"));
        await expect(fields.last()).toHaveText("Etappe 59");
        await fields.last().tap();
        await keyboard(page, true);
        await expect(tools).toBeVisible();
        await visibleCaret(page);
        if (height > width) {
          await expect.poll(() => page.locator(".page-topbar").evaluate(el => el.getBoundingClientRect().top)).toBeGreaterThanOrEqual(32);
        }
        await page.evaluate(() => {
          Object.defineProperty(visualViewport, "offsetTop", { configurable: true, value: 0 });
          visualViewport!.dispatchEvent(new Event("scroll"));
        });
        await expect.poll(() => tools.evaluate(el => Math.round(el.getBoundingClientRect().bottom) - visualViewport!.height)).toBe(0);
        await visibleCaret(page);
        await page.keyboard.press("End");
        await page.keyboard.insertText(" zum Hafen");
        await visibleCaret(page);
        await touch(button("Indent"));
        await expect(blockEditor(page).locator(".bx2-block").last()).toHaveAttribute("data-depth", "1");
        await touch(button("Outdent"));
        const last = blockEditor(page).locator(".bx2-block").last();
        await expect(last).toHaveAttribute("data-depth", "0");
        await touch(button("To-do"));
        await expect(last).toHaveAttribute("data-type", "todo");
        await touch(button("To-do"));
        await expect(fields.last()).toHaveClass(/bx2-done/);
        await touch(button("Undo"));
        await expect(fields.last()).not.toHaveClass(/bx2-done/);
        await expect(fields.last()).toHaveText("Etappe 59 zum Hafen");
        await button("Indent").focus();
        await expect(button("Indent")).toBeFocused();
        await page.keyboard.press("Enter");
        await expect(last).toHaveAttribute("data-depth", "1");
        await touch(button("Outdent"));
        await page.keyboard.press("Enter");
        if (width === 320) {
          await keyboard(page, true, 210);
          await expect(page.locator(".page-topbar")).toBeHidden();
        }
        await touch(button("Blocks"));
        const menu = page.getByTestId("slash-menu");
        await expect(menu).toBeVisible();
        await visibleCaret(page);
        if (height === 320) await expect(tools).toBeHidden();
        const quote = menu.getByRole("option", { name: "Quote", exact: true });
        await quote.evaluate(el => el.scrollIntoView({ block: "center" }));
        await touch(quote);
        await expect(last).toHaveAttribute("data-type", "quote");
        await expect(menu).toBeHidden();
        await expect(tools).toBeVisible();
        await page.keyboard.insertText("Ankunft ");
        await touch(button("Mention"));
        const mentions = page.getByTestId("mention-menu");
        await expect(mentions).toBeVisible();
        await visibleCaret(page);
        await touch(mentions.getByRole("option").first());
        await expect(fields.last().locator(".bx2-mention")).toHaveCount(1);
        for (let i = 0; i < 6; i++) {
          await page.keyboard.insertText(" am Kai".repeat(6));
          await visibleCaret(page);
        }
        await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
        await visibleCaret(page);
        await page.evaluate(() => { document.documentElement.style.fontSize = ""; });
        await visibleCaret(page);
        const scrolled = await fields.last().evaluate(async el => {
          const panel = el.closest(".panel")!;
          panel.dispatchEvent(new Event("touchmove", { bubbles: true }));
          panel.scrollTop = 25;
          Object.defineProperty(visualViewport, "offsetTop", { configurable: true, value: 32 });
          visualViewport!.dispatchEvent(new Event("scroll"));
          await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
          return panel.scrollTop;
        });
        expect(scrolled).toBe(25);
        await page.keyboard.insertText("!");
        await visibleCaret(page);
        const mark = await fields.last().evaluate(el => {
          const tail = el.lastChild!;
          getSelection()!.setBaseAndExtent(tail, 1, tail, 7);
          const panel = el.closest(".panel")!;
          panel.scrollTop = 25;
          return getSelection()!.toString();
        });
        expect(mark).toHaveLength(6);
        await keyboard(page, false);
        await expect(tools).toBeHidden();
        await expect(page.getByTestId("phone-tabs")).toBeVisible();
        await expect(fields.last()).toContainText("Ankunft");
        await keyboard(page, true);
        await expect(tools).toBeVisible();
        await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
        expect(await page.evaluate(() => getSelection()!.toString())).toBe(mark);
        expect(await page.locator(".panel").first().evaluate(el => el.scrollTop)).toBe(25);
      });
    });
  }
}
