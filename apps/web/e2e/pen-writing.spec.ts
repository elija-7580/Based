// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// BSD-268: mit dem Stift in Textblöcke schreiben. Playwright kennt keinen Stift, deshalb nachgestellte Zeigerereignisse.
import { expect, test, type Page } from "@playwright/test";

test.use({ hasTouch: true });

const PHOTOS = process.env.BASED_SCREENSHOTS === "1";
const shot = (page: Page, name: string) => (PHOTOS ? page.screenshot({ path: `test-results/screens/${name}.png` }) : Promise.resolve());
const pictures = (page: Page) => page.evaluate(() => (globalThis as unknown as { __basedPictures?: unknown[] }).__basedPictures?.length ?? 0);

/** Striche mit dem Stift, versetzt zu (x, y). */
async function write(page: Page, x: number, y: number, strokes: number[][][] = [[[0, 0], [20, 0]], [[10, 0], [9, 22]], [[26, 14], [36, 12], [30, 8], [24, 16], [36, 21]]]) {
  await page.evaluate(({ x, y, strokes }) => {
    const fire = (type: string, [dx, dy]: number[]) => {
      const at = { clientX: x + dx!, clientY: y + dy! }, to = document.elementFromPoint(at.clientX, at.clientY) ?? document.body;
      to.dispatchEvent(new PointerEvent(type, { ...at, pointerId: 77, pointerType: "pen", button: type === "pointermove" ? -1 : 0, buttons: type === "pointerup" ? 0 : 1, pressure: type === "pointerup" ? 0 : 0.6, bubbles: true, cancelable: true }));
    };
    for (const s of strokes) { fire("pointerdown", s[0]!); for (const p of s.slice(1)) fire("pointermove", p); fire("pointerup", s.at(-1)!); }
  }, { x, y, strokes });
}

async function notes(page: Page, pen: boolean) {
  // Safari auf dem iPad meldet fünf Berührungspunkte, Playwrights WebKit trotz hasTouch keinen.
  await page.addInitScript(() => Object.defineProperty(Navigator.prototype, "maxTouchPoints", { get: () => 5, configurable: true }));
  await page.goto("/");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  if (pen) {
    await page.evaluate(() => { location.hash = "#prefs-editor"; });
    const toggle = page.getByRole("switch", { name: "Write with a pen" });
    await expect(toggle).not.toBeChecked(); // Standard aus
    await toggle.click();
    await expect(toggle).toBeChecked();
  }
  const id = await page.evaluate(() => (globalThis as unknown as { __based: { client: { command(c: unknown): Promise<string> } } }).__based.client.command({ op: "createPage", title: "Shopping" }));
  await page.goto(`/#page-${id}`);
  await page.getByTestId("block-editor-tail").click();
  await page.keyboard.type("Today");
  const line = page.locator("[data-editable-id]", { hasText: "Today" });
  await expect(line).toBeVisible();
  const box = (await line.boundingBox())!;
  return { line, x: box.x + 90, y: box.y + 4 };
}
const answer = async (page: Page, script: unknown) => {
  await page.waitForFunction(() => "__basedChat" in globalThis);
  await page.evaluate((s) => (globalThis as unknown as { __basedChat: { useScript(s: unknown, d: number, images: boolean): void } }).__basedChat.useScript(s, 0, true), script);
};

test("Ausgeschaltet schreibt der Stift keine Tinte und sendet nichts", async ({ page }) => {
  const { x, y } = await notes(page, false);
  await write(page, x, y);
  await expect(page.getByTestId("pen-ink")).toHaveCount(0);
  expect(await pictures(page)).toBe(0);
});

test("Eingeschaltet: erst fragt das Modell, dann wird Geschriebenes beim Absetzen Text; Unleserliches und Fehler lassen die Tinte stehen", async ({ page }) => {
  const { line, x, y } = await notes(page, true);
  await answer(page, [[{ text: "<transcript>buy tea</transcript>" }], [{ text: "<transcript>call [?]</transcript>" }], [{ fail: "HTTP 529" }], [{ text: "<transcript>- milk\n- bread</transcript>" }]]);
  const panel = page.getByTestId("pen-panel"), ink = page.getByTestId("pen-ink");

  await write(page, x, y);
  await expect(ink).toHaveAttribute("data-strokes", "3");
  await expect(panel).toContainText("Each time you pause, Based sends a picture of what you wrote with the pen to Test model.");
  expect(await pictures(page)).toBe(0);
  await shot(page, "pen-ask-light");
  await panel.getByRole("button", { name: "Allow" }).click();
  await expect(line).toHaveText("Today buy tea");
  await expect(ink).toHaveAttribute("data-strokes", "0");

  // Ab jetzt ohne Frage, aber Unleserliches steht erst zur Prüfung da.
  await write(page, x + 120, y);
  await expect(panel.getByRole("document")).toHaveText("call [?]");
  await expect(line).toHaveText("Today buy tea");
  await shot(page, "pen-unclear-light");
  await panel.getByRole("button", { name: "Discard" }).click();
  await expect(ink).toHaveAttribute("data-strokes", "0");

  await write(page, x, y + 60);
  await expect(panel.getByRole("button", { name: "Try again" })).toBeVisible();
  await expect(ink).toHaveAttribute("data-strokes", "3");
  await panel.getByRole("button", { name: "Try again" }).click();
  await expect(page.locator('.bx2-block[data-type="bulletedList"]')).toHaveText([/milk/, /bread/]);
  // Vier verschiedene Antworten der Reihe nach, also vier Anfragen; sichtbar bleibt davon nur die letzte.
  expect(await pictures(page)).toBe(1);
});

for (const [width, height] of [[375, 812], [820, 1100]] as const) test(`Die Frage steht bei ${width} px unter der Schrift und ganz im Bild`, async ({ page }) => {
  await page.setViewportSize({ width, height });
  const { x, y } = await notes(page, true);
  await answer(page, [[{ text: "<transcript>call [?]</transcript>" }]]);
  const panel = page.getByTestId("pen-panel");
  for (const at of [x, width - 70]) {
    await write(page, at, y);
    await expect(panel).toBeVisible();
    const box = (await panel.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(width);
    expect(box.y).toBeGreaterThan(y + 22);
    expect(box.x).toBeLessThan(at + 36);
    expect(box.x + box.width).toBeGreaterThan(at);
    await panel.getByRole("button", { name: "Discard" }).click();
  }
});

test("Ein Tipp mit dem Stift setzt die Schreibmarke, Knöpfe bleiben bedienbar", async ({ page }) => {
  const { line, y } = await notes(page, true);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  const box = (await line.boundingBox())!;
  await write(page, box.x + 1, y + 8, [[[0, 0], [1, 0]]]);
  await expect(line).toBeFocused();
  await page.keyboard.type("X");
  await expect(line).toHaveText("XToday");
  await expect(page.getByTestId("pen-ink")).toHaveAttribute("data-strokes", "0");
});
