// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { expect, test, type Page } from "@playwright/test";
import { ready, resized } from "./crawl-tools.js";

const draft = "Review the garden plan with the project lead.\n".repeat(12);

async function inspect(page: Page, name: string, width: number, height: number) {
  const field = page.locator("form.composer-field").filter({ has: page.locator("textarea") });
  const bar = field.getByRole("group", { name: "Message controls" });
  await expect(bar.getByRole("button", { name: /^Attach$/ })).toHaveCount(1);
  await expect(bar.getByRole("button", { name: "Dictate", exact: true })).toHaveCount(1);
  const send = bar.getByRole("button", { name: "Send", exact: true });
  await expect(send).toBeInViewport({ ratio: 1 });
  await expect(field.getByRole("textbox")).toHaveValue(draft);
  await resized(page);
  await expect.poll(() => field.evaluate((form) => {
    const input = form.querySelector("textarea")!;
    const box = form.getBoundingClientRect();
    const action = form.querySelector(".send")!.getBoundingClientRect();
    const lines = input.clientHeight / parseFloat(getComputedStyle(input).lineHeight);
    return {
      overflow: document.documentElement.scrollWidth > innerWidth || form.scrollWidth > form.clientWidth + 1,
      clipped: action.right > box.right || action.bottom > box.bottom || action.left < box.left,
      tooTall: innerWidth >= 900 && box.height > innerHeight * 0.45,
      partial: innerWidth >= 900 && (lines < 2.9 || Math.abs(lines - Math.round(lines)) > 0.1),
      touch: innerWidth > 375 || (action.width >= 44 && action.height >= 44),
    };
  }), { message: name + " " + width + " × " + height }).toEqual({
    overflow: false, clipped: false, tooTall: false, partial: false, touch: true,
  });
  if (process.env.BASED_SCREENSHOTS === "1")
    await page.screenshot({ animations: "disabled", path: test.info().outputPath(name + "-" + width + ".png") });
}

for (const theme of ["light", "dark"] as const) {
  test("Composer controls, keyboard and compact layout · " + theme, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.addInitScript(theme => {
      localStorage.setItem("based.ai.enabled", "true");
      localStorage.setItem("based.appearance", JSON.stringify({ theme, density: "compact", style: "bold" }));
    }, theme);
    await page.goto("/#chat");
    await ready(page);
    const context = page.getByRole("group", { name: "Message context" });
    await expect(context.getByTestId("chat-permission")).toBeVisible();
    await expect(context).not.toContainText("General chat");
    await expect(page.getByRole("button", { name: "Dictation settings" })).toHaveCount(0);
    // Am Rechner liegt der Weg zu Sprache, Ziel und „Forget choice“ auf dem Mikrofon selbst, auch ohne Maus.
    await page.getByTestId("dictate").press("Shift+Enter");
    await expect(page.getByTestId("dictation-status")).toBeVisible();
    await page.getByTestId("dictation-status").getByRole("button", { name: /^(Cancel|Dismiss)$/ }).click();
    await expect(page.getByTestId("dictation-status")).toHaveCount(0);
    await page.locator("textarea.composer-input").fill(draft);
    for (const [width, height] of [[900, 600], [1280, 820], [1728, 1000]] as const) {
      await page.setViewportSize({ width, height });
      await inspect(page, "general", width, height);
    }
    await page.goto("/#chat/main");
    const main = page.getByRole("textbox", { name: "Message the main agent" });
    await expect(main).toHaveValue("");
    await main.fill(draft);
    await page.setViewportSize({ width: 900, height: 600 });
    await inspect(page, "main", 900, 600);
    const attach = page.getByRole("group", { name: "Message controls" }).getByRole("button", { name: "Attach", exact: true });
    const pending = page.waitForEvent("filechooser");
    await attach.press("Enter");
    const chooser = await pending;
    expect(chooser.isMultiple()).toBe(true);
    const accept = await chooser.element().getAttribute("accept");
    expect(accept).toContain("image/png");
    expect(accept).toContain(".pdf");
    await chooser.setFiles([]);
    await expect(attach).toBeFocused();
    await expect(main).toHaveValue(draft);
    await expect(page.getByTestId("main-conversation").getByTestId("user-message")).toHaveCount(0);
  });
}

test.describe("Touch", () => {
  test.use({ hasTouch: true, viewport: { width: 375, height: 812 } });
  test("Only one attachment entry at 375px", async ({ page }) => {
    await page.goto("/#chat/main");
    await ready(page);
    const main = page.getByRole("textbox", { name: "Message the main agent" });
    await main.fill(draft);
    await inspect(page, "phone", 375, 812);
    const attach = page.getByRole("button", { name: "Attach", exact: true });
    await expect(attach).toBeInViewport();
    const pending = page.waitForEvent("filechooser");
    await attach.tap();
    const chooser = await pending;
    expect(chooser.isMultiple()).toBe(true);
    expect(await chooser.element().getAttribute("accept")).toContain(".pdf");
    await chooser.setFiles([]);
    await expect(main).toHaveValue(draft);
  });
});
