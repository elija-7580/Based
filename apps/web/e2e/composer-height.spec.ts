// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Das Chatfeld wächst und schrumpft mit dem Text, stellt seine Höhe aber nur dann neu, wenn sich die Zeilen ändern können.
import { expect, test } from "@playwright/test";

test("das Chatfeld hat nach jeder Eingabe die Höhe seines Textes und lässt sie beim Tippen in einer Zeile in Ruhe", async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 700 });
  await page.goto("/#chat");
  const field = page.locator("[data-testid=chat-page] .composer-input");
  await field.click();
  /** Höhe jetzt und so, wie sie frisch gemessen wäre. */
  const heights = () => field.evaluate((el: HTMLTextAreaElement) => {
    const now = el.style.height;
    el.style.height = "auto";
    const fresh = `${el.scrollHeight}px`;
    el.style.height = now;
    return { now, fresh };
  });
  const fits = async (step: string) => { const h = await heights(); expect(h.now, step).toBe(h.fresh); };

  await page.keyboard.type("A");
  await field.evaluate((el) => {
    const w = window as unknown as { __writes: number };
    w.__writes = 0;
    new MutationObserver((l) => { w.__writes += l.length; }).observe(el, { attributes: true, attributeFilter: ["style"] });
  });
  await page.keyboard.type(" short line");
  await page.keyboard.press("Backspace");
  expect(await page.evaluate(() => (window as unknown as { __writes: number }).__writes)).toBe(0);
  await fits("eine Zeile");

  const one = (await heights()).now;
  await page.keyboard.type(" that keeps growing until it needs a second row and then a third one,".repeat(3));
  await fits("mehrere Zeilen");
  expect((await heights()).now).not.toBe(one);
  await page.keyboard.press("Shift+Enter");
  await fits("neue Zeile am Ende");
  await page.keyboard.press("Backspace");
  await fits("neue Zeile wieder weg");
  // In der Mitte einfügen und löschen: Zeilen können dabei auch weniger werden
  await field.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(20, 60));
  await page.keyboard.type("x");
  await fits("in der Mitte ersetzt");
  await page.setViewportSize({ width: 780, height: 700 });
  await expect.poll(async () => { const h = await heights(); return h.now === h.fresh; }).toBe(true);
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.press("Backspace");
  await fits("leer");
  await page.keyboard.type("b");
  await fits("wieder eine Zeile");
  expect((await heights()).now).toBe(one);
});
