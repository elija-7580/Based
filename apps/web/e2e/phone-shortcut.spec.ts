// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test } from "@playwright/test";
import { keyboard, openAgenda, openAsk } from "./phone-helpers.js";

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

test("Phone shortcut survives reload, opens Settings and leaves every button reachable", async ({ page }) => {
  await page.goto("/#prefs-appearance");
  const button = (id: string) => page.getByTestId("phone-" + id);
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await button("shortcut").getByRole("button").tap();
  await page.getByRole("menuitem", { name: "Settings", exact: true }).tap();
  await expect(button("tabs").getByTestId("phone-settings")).toBeVisible();
  await expect(button("tabs").getByTestId("phone-tasks")).toHaveCount(0);
  await page.goto("/#home");
  await page.reload();
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await button("search").tap();
  await expect(page.getByTestId("qf-command").filter({ hasText: /^Tasks$/ })).toBeVisible();
  await page.getByRole("button", { name: "Close search" }).tap();
  await button("tabs").getByTestId("phone-settings").tap();
  await expect(page.getByRole("navigation", { name: "Settings pages" })).toBeVisible();
  await expect(button("settings")).toHaveAttribute("aria-current", "page");
  // Four places and the microphone. On Home the field for a question comes on top.
  for (const [hash, count] of [["#appearance", 5], ["#home", 6]] as const) {
    await page.goto("/" + hash);
    for (const [width, height] of [[320, 640], [369, 740], [390, 844], [430, 932], [844, 390]] as const) {
      await page.setViewportSize({ width, height });
      await expect.poll(() => page.locator(".phone-bar button").evaluateAll(nodes => nodes.filter(node => {
        const { width, height, left, top } = node.getBoundingClientRect();
        return width >= 44 && height >= 44 && left >= 0 && left + width <= innerWidth
          && document.elementFromPoint(left + width / 2, top + height / 2)?.closest("button") === node;
      }).length), { message: `${hash} ${width}x${height}` }).toBe(count);
    }
  }
});

test("The bar keeps its place on every screen and the microphone stands beside it, inside the screen", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.addInitScript(() => localStorage.setItem("based.phone.shortcut", "calendar"));
  await page.goto("/#home");
  const tabs = page.getByTestId("phone-tabs");
  await expect(tabs.getByTestId("phone-calendar")).toBeVisible();
  await expect(tabs.getByRole("button")).toHaveCount(4);
  const row = () => page.locator(".phone-tabs button, .phone-speak button").evaluateAll(items => items.map(item => {
    const box = item.getBoundingClientRect();
    return [Math.round(box.left), Math.round(box.top)];
  }));
  // name and date fit beside the buttons on the smallest iPhone
  expect(await page.locator(".phone-home-head small").evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  const home = await row();
  for (const id of ["phone-calendar", "phone-notifications"]) {
    await page.getByTestId(id).tap();
    await expect(page.getByTestId(id)).toHaveAttribute("aria-current", "page");
    await expect.poll(row).toEqual(home);
    await expect(page.getByTestId("phone-ask")).toHaveCount(0);
  }
  const mic = (await page.getByTestId("phone-speak").boundingBox())!;
  const bar = (await tabs.boundingBox())!;
  expect(mic.x).toBeGreaterThan(bar.x + bar.width);
  expect(mic.x + mic.width).toBeLessThanOrEqual(320);
  expect(Math.abs(mic.y + mic.height / 2 - (bar.y + bar.height / 2))).toBeLessThan(2);
  expect(Math.min(mic.width, mic.height)).toBeGreaterThanOrEqual(44);
});

test("Agenda keeps all seven dates tappable and respects customization", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto("/#home");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await openAgenda(page);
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
  await page.getByTestId("phone-sections").getByRole("radio", { name: "Home" }).tap();
  await page.getByTestId("phone-today").getByRole("button", { name: "More", exact: true }).tap();
  await page.getByRole("menuitem", { name: "Customize Home…" }).tap();
  await page.getByText("Calendar and events", { exact: true }).tap();
  await page.getByRole("button", { name: "Done", exact: true }).tap();
  await openAgenda(page);
  await expect(page.getByTestId("phone-sections").getByRole("radio", { name: /^Agenda/ })).toBeChecked();
  await expect(days).toHaveCount(0);
});

for (const [width, height, open] of [[320, 640, 320], [390, 844, 480]] as const) {
  test(`A question is typed right above the keyboard and answered in the same sheet - ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto("/#home");
    await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
    await page.waitForFunction(() => "__basedTasks" in globalThis);
    await page.evaluate(() => (globalThis as unknown as { __basedTasks: { useRules(delay: number): void } }).__basedTasks.useRules(0));
    const { sheet, ask } = await openAsk(page);
    await expect(ask).toBeFocused();
    await expect(sheet.getByRole("region", { name: "Suggestions" }).getByRole("button")).toHaveCount(3);
    await keyboard(page, open);
    const gap = () => sheet.evaluate(el => Math.round(visualViewport!.height - el.getBoundingClientRect().bottom));
    await expect.poll(gap).toBeGreaterThanOrEqual(0);
    await expect.poll(gap).toBeLessThanOrEqual(24);
    await expect(page.getByTestId("phone-tabs")).toBeHidden();
    const text = "Plan my day";
    await page.keyboard.insertText(text);
    const send = sheet.getByRole("button", { name: "Send", exact: true });
    await expect.poll(() => send.evaluate(el => {
      const box = el.getBoundingClientRect();
      return box.top >= 0 && box.bottom <= visualViewport!.height && Math.min(box.width, box.height) >= 44;
    })).toBe(true);
    await send.tap();
    await expect(sheet.getByTestId("home-task-card")).toContainText(text);
    await keyboard(page);
    await sheet.getByRole("button", { name: "Close", exact: true }).tap();
    await expect(sheet).toHaveCount(0);
    await expect(page.getByTestId("phone-tabs")).toBeInViewport();
  });
}

test("A populated Home scrolls clear of the console", async ({ page }) => {
  await page.goto("/#home");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await page.evaluate(() => (globalThis as unknown as { __based: { client: { command(cmd: unknown): Promise<string> } } }).__based.client.command({ op: "seedDueTasks" }));
  await expect(page.getByTestId("phone-agenda")).toBeVisible();
  const last = page.getByTestId("home-recent").getByRole("button").last();
  await last.scrollIntoViewIfNeeded();
  await page.locator(".panel").first().evaluate(el => { el.scrollTop = el.scrollHeight; });
  await expect.poll(() => last.evaluate(el => el.getBoundingClientRect().bottom <= document.querySelector(".phone-dock")!.getBoundingClientRect().top)).toBe(true);
});
