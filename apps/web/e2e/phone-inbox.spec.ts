// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { test, expect, type Locator } from "@playwright/test";

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

// DOM touches, because Playwright's tap cannot hold a finger down and move it.
async function swipe(row: Locator, moves: [number, number][], cancel = false) {
  return row.evaluate((node, { moves, cancel }) => {
    const rect = node.getBoundingClientRect(), x = rect.x + rect.width / 2, y = rect.y + rect.height / 2;
    let p = { clientX: x, clientY: y, identifier: 7 };
    const send = (type: string, end = false) => node.dispatchEvent(Object.assign(new Event(type, { bubbles: true, cancelable: true }),
      { touches: end ? [] : [p], changedTouches: [p] }));
    send("touchstart");
    const states = moves.map(([dx, dy]) => {
      p = { ...p, clientX: x + dx, clientY: y + dy };
      send("touchmove");
      return node.getAttribute("data-swipe");
    });
    send(cancel ? "touchcancel" : "touchend", true);
    return states;
  }, { moves, cancel });
}

test("Inbox on a phone: the list is one card and a swipe to the left marks a row done", async ({ page }) => {
  await page.goto("/#home");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "", { timeout: 30000 });
  // A request from an agent gives the Inbox a row without relying on persistent storage (WebKit in CI has none).
  await page.evaluate(async () => {
    const client = (window as unknown as { __based: { client: { agents(command: unknown): Promise<unknown> } } }).__based.client;
    await client.agents({ op: "createRun", data: {
      kind: "request", status: "needsYou", title: "Review the editorial email", agentID: "test",
      approval: { name: "mail_send", callID: "request", arguments: { to: "sample@example.invalid" } },
    } });
    await client.agents({ op: "inboxSync" });
  });
  await page.goto("/#notifications");
  const list = page.getByTestId("notifications-list");
  const row = list.locator(".inbox-row").first();
  await expect(row).toBeVisible();
  // one card inside the screen, rows a thumb high with a strong title
  const shape = await list.evaluate((el) => {
    const r = el.getBoundingClientRect(), s = getComputedStyle(el), t = el.querySelector(".inbox-row")!;
    return { inside: r.left >= 0 && r.right <= innerWidth, radius: parseFloat(s.borderTopLeftRadius), shadow: s.boxShadow !== "none",
      row: t.getBoundingClientRect().height, weight: Number(getComputedStyle(t.querySelector(".based-row-title")!).fontWeight) };
  });
  expect(shape.inside).toBe(true);
  expect(shape.radius).toBeGreaterThanOrEqual(16);
  expect(shape.shadow).toBe(true);
  expect(shape.row).toBeGreaterThanOrEqual(56);
  expect(shape.weight).toBeGreaterThanOrEqual(600);

  // scrolling, a short swipe and a cancelled swipe leave the row alone
  expect(await swipe(row, [[-4, 40], [-8, 90]])).toEqual([null, null]);
  expect(await swipe(row, [[-30, 0], [-60, 2]])).toEqual(["", ""]);
  expect(await swipe(row, [[-60, 0], [-140, 0]], true)).toEqual(["", "ready"]);
  await expect(list.locator(".inbox-row")).toHaveCount(1);
  await expect(row).not.toHaveAttribute("data-swipe");

  // past the threshold the release does what the button does
  expect(await swipe(row, [[-60, 0], [-140, 0]])).toEqual(["", "ready"]);
  await expect(list.locator(".inbox-row")).toHaveCount(0);
});
