// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { test, expect, type Locator } from "@playwright/test";
import { editorFields, focusEditorEnd } from "./editor-helpers.js";

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
test.beforeEach(async ({ page }) => {
  await page.goto("/#home");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "", { timeout: 30000 });
  await expect(page.getByTestId("phone-today")).toBeVisible();
});

// DOM touches also cover cancellation paths that Playwright's tap API cannot generate.
async function drag(target: Locator, moves: [number, number][], startX?: number, cancel = false) {
  return target.evaluate((node, { moves, startX, cancel }) => {
    const rect = node.getBoundingClientRect(), x = startX ?? rect.x + rect.width / 2, y = rect.y + rect.height / 2;
    let p = { clientX: x, clientY: y, identifier: 14 };
    function send(type: string, end = false) {
      node.dispatchEvent(Object.assign(new Event(type, { bubbles: true, cancelable: true }),
        { touches: end ? [] : [p], changedTouches: [p] }));
    }
    send("touchstart");
    const previews = moves.map(([dx, dy]) => {
      p = { ...p, clientX: x + dx, clientY: y + dy };
      send("touchmove");
      return document.querySelector(".phone-pull[data-ready] span")?.textContent ?? "";
    });
    send(cancel ? "touchcancel" : "touchend", true);
    return previews;
  }, { moves, startX, cancel });
}

test("Home swipes to the agenda and back and gives up on scroll, reversal or cancel", async ({ page }) => {
  const home = page.getByTestId("home");
  expect(await drag(home, [[-12, 14], [-110, 15]])).toEqual(["", ""]);
  expect(await drag(home, [[-110, 0], [-10, 0]])).toEqual(["Agenda", ""]);
  await drag(home, [[-110, 0]], undefined, true);
  await expect(page.getByTestId("phone-today")).toBeVisible();
  await drag(home, [[-105, 2]]);
  await expect(page.getByTestId("home-agenda")).toBeVisible();
  await drag(home, [[-100, 1]]);
  await expect(page.getByTestId("home-agenda")).toBeVisible();
  await drag(home, [[100, 3]]);
  await expect(page.getByTestId("phone-today")).toBeVisible();
});

test("dock previews the destination, switches only on release and supports both history edges", async ({ page }) => {
  const home = page.getByTestId("phone-home"), inbox = page.getByTestId("phone-notifications");
  const from = (await home.boundingBox())!.x;
  const near = (await inbox.boundingBox())!.x - from, far = (await page.getByTestId("phone-tasks").boundingBox())!.x - from;
  expect(await drag(home, [[near, 0], [far, 0], [0, 0]])).toEqual(["Inbox", "Tasks", ""]);
  await expect(home).toHaveAttribute("aria-current", "page");
  await drag(home, [[far, 0], [near, 0]]);
  await expect(inbox).toHaveAttribute("aria-current", "page");
  await drag(page.locator(".panel"), [[120, 0]], 8);
  await expect(home).toHaveAttribute("aria-current", "page");
  await drag(page.locator(".panel"), [[-120, 0]], 382);
  await expect(inbox).toHaveAttribute("aria-current", "page");
});

test("bottom search and quick note respect the switch, overlays and cancelled releases", async ({ page }) => {
  const search = page.getByRole("combobox", { name: "Search pages" });
  const note = page.getByTestId("phone-note");
  const up = (id: string) => drag(page.getByTestId(id), [[0, -15], [4, -100]]);
  await drag(page.getByTestId("phone-speak"), [[0, -110], [1, -7]]);
  await expect(note).toHaveCount(0);
  await up("phone-speak");
  await expect(note.getByRole("textbox")).toBeFocused();
  await up("phone-tasks");
  await expect(search).toHaveCount(0);
  await note.getByRole("button", { name: "Close" }).tap();
  await up("phone-search");
  await expect(search).toBeFocused();
  await page.getByRole("button", { name: "Close search" }).tap();
  await page.goto("/#prefs-appearance");
  await page.getByRole("radiogroup", { name: "Swipe gestures" }).getByRole("radio", { name: "Off" }).tap();
  await page.goto("/#home");
  await page.reload();
  await expect(page.getByTestId("phone-today")).toBeVisible();
  await up("phone-speak");
  await up("phone-tasks");
  await expect(search).toHaveCount(0);
  await expect(note).toHaveCount(0);
  await page.getByTestId("phone-search").tap();
  await expect(search).toBeFocused();
});

test("holding the plus, sliding to an entry and letting go creates it", async ({ page }) => {
  const slide = (to: string | undefined) => page.getByTestId("phone-head-create").evaluate(async (node, to) => {
    const box = node.getBoundingClientRect();
    let p = { clientX: box.x + box.width / 2, clientY: box.y + box.height / 2, identifier: 7 };
    const send = (type: string, end = false) => node.dispatchEvent(Object.assign(new Event(type, { bubbles: true, cancelable: true }),
      { touches: end ? [] : [p], changedTouches: [p] }));
    send("touchstart");
    await new Promise(done => setTimeout(done, 400));
    const items = [...document.querySelectorAll(".nf-menu [role=menuitem]")];
    const target = items.find(item => to && item.textContent?.startsWith(to))?.getBoundingClientRect();
    p = { ...p, clientX: target ? target.x + 40 : 8, clientY: target ? target.y + target.height / 2 : 8 };
    send("touchmove");
    send("touchend", true);
    return items.length;
  }, to);
  const menu = page.getByRole("menu", { name: "New", exact: true });
  // Letting go beside the menu leaves it open for a tap.
  expect(await slide(undefined)).toBe(5);
  await expect(menu).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await slide("Quick note");
  await expect(page.getByTestId("phone-note").getByRole("textbox")).toBeFocused();
  await expect(menu).toBeHidden();
  await page.getByTestId("phone-note").getByRole("button", { name: "Close" }).tap();
  await slide("New page");
  await expect(page).toHaveURL(/#page-/);
});

test("holding the microphone opens the typed note, a tap records", async ({ page }) => {
  await page.getByTestId("phone-speak").evaluate(async (node) => {
    const box = node.getBoundingClientRect(), p = { clientX: box.x + box.width / 2, clientY: box.y + box.height / 2, identifier: 9 };
    const send = (type: string, end = false) => node.dispatchEvent(Object.assign(new Event(type, { bubbles: true, cancelable: true }),
      { touches: end ? [] : [p], changedTouches: [p] }));
    send("touchstart");
    await new Promise(done => setTimeout(done, 700));
    send("touchend", true);
  });
  await expect(page.getByTestId("phone-note").getByRole("textbox")).toBeFocused();
  await expect(page.getByTestId("phone-recording")).toHaveCount(0);
});

test("toolbar swipes keep the insertion point and never type a command", async ({ page }) => {
  await page.getByTestId("phone-today").getByRole("button", { name: "Start writing" }).tap();
  await focusEditorEnd(page);
  await page.keyboard.insertText("One");
  await page.evaluate(() => {
    Object.defineProperty(visualViewport, "height", { configurable: true, value: 410 });
    visualViewport!.dispatchEvent(new Event("resize"));
  });
  const tools = page.getByTestId("phone-writing");
  await expect(tools).toBeVisible();
  // Sideways the row rolls by itself; the gesture never switches or types anything.
  await drag(tools, [[-99, 0]]);
  await drag(tools, [[99, 0]]);
  await page.keyboard.insertText(" two");
  await expect(editorFields(page).last()).toHaveText("One two");
  await drag(tools, [[0, 15], [2, 90]]);
  await expect(editorFields(page).last()).not.toBeFocused();
});

test("browser touch arbitration keeps a released drag from triggering the button under it", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium", "Only Chromium exposes the CDP touch driver");
  const session = await page.context().newCDPSession(page);
  async function slide(id: string, dy: number) {
    const box = (await page.getByTestId(id).boundingBox())!;
    for (let i = 0; i <= 6; i++) {
      await session.send("Input.dispatchTouchEvent", {
        type: i ? "touchMove" : "touchStart",
        touchPoints: [{ x: box.x + box.width / 2, y: box.y + box.height / 2 + dy * i / 6, id: 1 }],
      });
    }
    await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  }
  for (const [width, height] of [[320, 640], [430, 932], [844, 390]] as const) {
    await page.setViewportSize({ width, height });
    await slide("phone-notifications", -100);
    await expect(page.getByRole("combobox", { name: "Search pages" })).toBeFocused();
    await page.getByRole("button", { name: "Close search" }).tap();
    await expect(page.getByTestId("phone-today")).toBeVisible();
    await slide("phone-speak", -105);
    await expect(page.getByTestId("phone-note").getByRole("textbox")).toBeFocused();
    await expect(page.getByRole("menu", { name: "New", exact: true })).toBeHidden();
    await page.getByTestId("phone-note").getByRole("button", { name: "Close" }).tap();
  }
});
