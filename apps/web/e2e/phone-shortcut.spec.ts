// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test } from "@playwright/test";

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

test("Phone shortcut survives reload, opens Settings and leaves all actions reachable", async ({ page }) => {
  await page.goto("/#home");
  const button = (id: string) => page.getByTestId("phone-" + id);
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await button("more").tap();
  await expect(button("settings")).toBeInViewport();
  await expect(button("connections")).toBeInViewport();
  await button("shortcut").getByRole("button").tap();
  await page.getByRole("menuitem", { name: "Settings", exact: true }).tap();
  await expect(button("menu").getByTestId("phone-tasks")).toBeVisible();
  await expect(button("menu").getByTestId("phone-settings")).toHaveCount(0);
  await page.reload();
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await button("tabs").getByTestId("phone-settings").tap();
  await expect(page.getByRole("navigation", { name: "Settings pages" })).toBeVisible();
  await expect(button("settings")).toHaveAttribute("aria-current", "page");
  for (const [width, height] of [[320, 640], [369, 740], [390, 844], [430, 932], [844, 390]] as const) {
    await page.setViewportSize({ width, height });
    await expect.poll(() => page.locator(".phone-bar button, .phone-capture button").evaluateAll(nodes => nodes.filter(node => {
      const { width, height, left, top } = node.getBoundingClientRect();
      return width >= 44 && height >= 44 && left >= 0 && left + width <= innerWidth
        && document.elementFromPoint(left + width / 2, top + height / 2)?.closest("button") === node;
    }).length)).toBe(6);
    await button("more").tap();
    await expect(button("connections")).toBeInViewport();
    await expect(button("menu")).toBeVisible();
    await page.keyboard.press("Escape");
  }
});

test("Pinning Calendar leaves four full-width destinations with More at the right edge", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.addInitScript(() => localStorage.setItem("based.phone.shortcut", "calendar"));
  await page.goto("/#home");
  const tabs = page.getByTestId("phone-tabs");
  await expect(tabs.getByTestId("phone-calendar")).toBeVisible();
  await expect(tabs.getByRole("button")).toHaveCount(4);
  await expect.poll(() => tabs.evaluate(nav => {
    const more = nav.querySelector('[data-testid="phone-more"]')!.getBoundingClientRect();
    return more.width >= 44 && Math.abs(nav.getBoundingClientRect().right - more.right) < 1;
  })).toBe(true);
});

test("Phone overview keeps all seven dates tappable, respects customization and makes room for typing", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.addInitScript(() => localStorage.setItem("based.ai", "true"));
  await page.goto("/#home");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  const sections = page.getByTestId("phone-sections");
  await sections.getByText(/^Agenda/).tap();
  const days = page.locator(".agenda-strip button");
  await expect(days).toHaveCount(7);
  const boxes = await days.evaluateAll(items => items.map(item => {
    const { left, right, width, height } = item.getBoundingClientRect();
    return { left, right, width, height, viewport: innerWidth };
  }));
  for (const [i, box] of boxes.entries()) {
    const detail = "Day " + (i + 1) + " " + JSON.stringify(box);
    expect(box.width, detail).toBeGreaterThanOrEqual(44);
    expect(box.height, detail).toBeGreaterThanOrEqual(44);
    expect(box.right, detail).toBeLessThanOrEqual(box.viewport);
    expect(box.left, detail).toBeGreaterThanOrEqual(boxes[i - 1]?.right ?? 0);
  }
  await sections.getByText("Ask").tap();
  await expect(page.getByTestId("home-sentence")).toBeVisible();
  const keyboard = (shown: boolean) => page.evaluate(open => {
    Object.defineProperty(visualViewport, "height", { configurable: true, value: open ? 320 : innerHeight });
    visualViewport!.dispatchEvent(new Event("resize"));
  }, shown);
  await page.locator("#home-ask").focus();
  await page.getByTestId("home-planner").getByRole("button").tap();
  const picker = page.getByRole("dialog", { name: "Planner selection" });
  await expect(picker.getByRole("combobox")).toBeFocused();
  await keyboard(true);
  await expect.poll(() => picker.evaluate(el => el.getBoundingClientRect().bottom <= visualViewport!.height)).toBe(true);
  await keyboard(false);
  await page.keyboard.press("Escape");
  await sections.getByText(/^Agenda/).tap();
  await page.getByRole("button", { name: "Customize this page" }).tap();
  await page.getByText("Calendar and events", { exact: true }).tap();
  await page.getByRole("button", { name: "Done", exact: true }).tap();
  await expect(days).toHaveCount(0);
  await sections.getByText("Ask").tap();
  const ask = page.locator("#home-ask");
  await ask.tap();
  await page.keyboard.insertText("Plan my day");
  await keyboard(true);
  await expect(page.getByTestId("phone-tabs")).toBeHidden();
  await expect.poll(() => ask.evaluate(el => el.getBoundingClientRect().bottom <= visualViewport!.height)).toBe(true);
  await keyboard(false);
  await expect(page.getByTestId("phone-tabs")).toBeInViewport();
});

test("A populated phone overview leaves the composer above navigation", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("based.ai", "true"));
  await page.goto("/#home");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await page.evaluate(() => (globalThis as unknown as { __based: { client: { command(cmd: unknown): Promise<string> } } }).__based.client.command({ op: "seedDueTasks" }));
  await page.getByTestId("phone-sections").getByText(/^Agenda/).tap();
  await expect(page.getByTestId("home-row").first()).toBeVisible();
  await page.getByTestId("phone-sections").getByText("Ask").tap();
  await expect(page.locator(".home-dock .composer")).toBeInViewport({ ratio: 0.99 });
  await expect.poll(() => page.evaluate(() => document.querySelector(".home-dock .composer")!.getBoundingClientRect().bottom
    <= document.querySelector(".phone-dock")!.getBoundingClientRect().top)).toBe(true);
});
