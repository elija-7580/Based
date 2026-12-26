// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Arabisch und Hebräisch: Die Zeile beginnt rechts, mit Punkt, Nummer, Haken und Pfeil, und gemischter Text steht in
// der richtigen Reihenfolge. Zeilen auf Deutsch oder Englisch bleiben, wo sie sind.
import { expect, test, type Page } from "@playwright/test";

const editor = (page: Page) => page.getByTestId("block-editor");
const rows = (page: Page) => editor(page).locator(".bx2-row");

async function open(page: Page) {
  await page.goto("/");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  const id = await page.evaluate(() => (globalThis as unknown as { __based: { client: { command: (c: unknown) => Promise<string> } } }).__based.client.command({ op: "createPage", title: "خطة السفر 2026" }));
  await page.goto(`/#page-${id}`);
  await editor(page).getByTestId("block-editor-tail").click();
}

/** Abstand des Texts zum linken und rechten Rand seiner Zeile. */
const gaps = (page: Page, i: number) => rows(page).nth(i).evaluate((row) => {
  const range = document.createRange();
  range.selectNodeContents(row.querySelector("[data-editable-id]")!);
  const text = range.getBoundingClientRect(), box = row.getBoundingClientRect(), mark = row.querySelector(".bx2-marker")?.getBoundingClientRect();
  return { left: text.left - box.left, right: box.right - text.right, mark: mark ? (mark.left > text.right - 1 ? "right" : "left") : undefined };
});

for (const size of [{ width: 1280, height: 820 }, { width: 390, height: 844 }]) {
  test(`Arabisch beginnt rechts, Punkt und Haken stehen davor (${size.width})`, async ({ page }) => {
    await page.setViewportSize(size);
    await open(page);
    const type = async (text: string) => { await page.keyboard.type(text); await page.keyboard.press("Enter"); };
    await type("مرحبا بالعالم");
    await type("Hello مرحبا");
    await type("- شراء خبز");
    await page.keyboard.press("Tab");
    await type("حليب");
    await page.keyboard.press("Enter");
    await page.keyboard.press("Enter");
    await type("[] שלום Based 2026");
    await page.keyboard.press("Backspace");
    await page.keyboard.type("Plain line");

    await expect(rows(page).first()).toHaveAttribute("dir", "rtl");
    const arabic = await gaps(page, 0);
    expect(arabic.right).toBeLessThan(8);
    expect(arabic.left).toBeGreaterThan(100);
    // Der erste Buchstabe entscheidet: lateinisch begonnen bleibt links
    await expect(rows(page).nth(1)).toHaveAttribute("dir", "ltr");
    expect((await gaps(page, 1)).left).toBeLessThan(8);
    const bullet = await gaps(page, 2), nested = await gaps(page, 3), todo = await gaps(page, 4), last = await gaps(page, 5);
    expect(bullet.mark).toBe("right");
    expect(nested.mark).toBe("right");
    // Eingerückt wird von rechts
    const edge = (i: number) => rows(page).nth(i).evaluate((e) => e.getBoundingClientRect().right);
    expect(await edge(3)).toBeLessThan((await edge(2)) - 10);
    expect(todo.mark).toBe("right");
    expect(last.left).toBeLessThan(8);
    expect(await page.getByRole("textbox", { name: "Page title" }).evaluate((e) => getComputedStyle(e).direction)).toBe("rtl");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });
}

test("Pfeiltasten: links führt in arabischem Text weiter, rechts zurück", async ({ page }) => {
  await open(page);
  await page.keyboard.type("مرحبا");
  await page.keyboard.press("Enter");
  await page.keyboard.type("شكرا");
  const at = () => page.evaluate(() => {
    const s = getSelection()!, el = (s.anchorNode instanceof Element ? s.anchorNode : s.anchorNode!.parentElement!).closest("[data-editable-id]")!;
    const range = document.createRange();
    range.selectNodeContents(el);
    range.setEnd(s.anchorNode!, s.anchorOffset);
    return [[...document.querySelectorAll("[data-editable-id]")].indexOf(el), range.toString().length];
  });
  expect(await at()).toEqual([1, 4]);
  for (let i = 0; i < 4; i++) await page.keyboard.press("ArrowRight");
  expect(await at()).toEqual([1, 0]);
  await page.keyboard.press("ArrowRight");
  expect(await at()).toEqual([0, 5]);
  await page.keyboard.press("ArrowLeft");
  expect(await at()).toEqual([1, 0]);
});
