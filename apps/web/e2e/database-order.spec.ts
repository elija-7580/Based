// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Funde der Abnahme vom 22.12.2026 in Datenbanken: Spalten im Kopf ziehen, Zeilenwerkzeuge verdecken keinen Wert, eine
// neue Zeile verschwindet nicht hinter dem Filter, Werkzeuge am Handy groß genug.
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test as base, type Page } from "@playwright/test";

/** WebKit behält Daten über ein Neuladen nur mit echtem Speicher (wie in database-entry). Eigener Ordner statt
 *  `outputPath`: der trägt den Titel des Tests, und mit Umlaut im Pfad öffnet Chromium den Speicher nicht. */
const test = base.extend({
  context: async ({ playwright, browserName, baseURL, viewport, hasTouch, isMobile }, use) => {
    const profile = await mkdtemp(join(tmpdir(), "based-order-"));
    const context = await playwright[browserName].launchPersistentContext(profile, {
      baseURL: baseURL!, viewport, hasTouch, isMobile,
    });
    await use(context);
    await context.close();
    await rm(profile, { recursive: true, force: true });
  },
});

async function open(page: Page) {
  await page.goto("/");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  const id = await page.evaluate("globalThis.__based.client.command({op:'seedDatabase',count:3})") as string;
  await page.goto("/#page-" + id);
  // am Handy steht dieselbe Ansicht als Liste
  await expect(page.getByRole("grid").or(page.getByTestId("list-scroll"))).toBeVisible();
}
const columns = (page: Page) => page.getByRole("grid").locator(".dbui-th-btn").allTextContents();
async function add(page: Page, type: string) {
  await page.getByRole("button", { name: "Add property" }).click();
  await page.getByTestId("type-" + type).click();
  await page.keyboard.press("Enter"); // der Name steht zum Tippen bereit, Enter übernimmt ihn
  await expect(page.getByLabel("Property name")).toHaveCount(0);
}

test("Spalten lassen sich im Kopf ziehen und per Menü verschieben, der Name bleibt vorn", async ({ page }) => {
  await open(page);
  await add(page, "number");
  await add(page, "date");
  const before = await columns(page);
  expect(before[0]).toBe("Name");
  const last = before.at(-1)!, first = before[1]!;
  const head = (name: string) => page.locator(".dbui-th").filter({ has: page.locator(".dbui-th-btn", { hasText: new RegExp(`^${name}$`) }) });

  await head(last).dragTo(head(first), { targetPosition: { x: 6, y: 10 } });
  const moved = [before[0], last, ...before.slice(1, -1)];
  await expect.poll(() => columns(page)).toEqual(moved);
  // vor den Namen geht nicht: die Spalte landet dahinter
  await head(first).dragTo(head("Name"), { targetPosition: { x: 6, y: 10 } });
  await expect.poll(async () => (await columns(page)).slice(0, 2)).toEqual(["Name", first]);
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => columns(page)).toEqual(moved);

  // ohne Maus: dasselbe im Menü der Spalte
  await page.locator(".dbui-th-btn", { hasText: new RegExp(`^${last}$`) }).click();
  await expect(page.getByTestId("property-left")).toHaveCount(0);
  await page.getByTestId("property-right").click();
  await expect.poll(async () => (await columns(page))[2]).toBe(last);
  await page.reload();
  await expect.poll(async () => (await columns(page))[2]).toBe(last);
});

test("Breite ziehen verschiebt keine Spalte", async ({ page }) => {
  await open(page);
  await add(page, "number");
  const before = await columns(page);
  const grip = (await page.getByRole("separator", { name: `Resize ${before[1]}` }).boundingBox())!;
  const width = () => page.locator(".dbui-th").nth(1).evaluate((el) => el.getBoundingClientRect().width);
  const was = await width();
  await page.mouse.move(grip.x + grip.width / 2, grip.y + 10);
  await page.mouse.down();
  await page.mouse.move(grip.x - 60, grip.y + 10, { steps: 5 });
  await page.mouse.up();
  await expect.poll(width).toBeLessThan(was - 30);
  expect(await columns(page)).toEqual(before);
});

test("Zeilenwerkzeuge liegen neben der letzten Spalte, nicht darüber", async ({ page }) => {
  await open(page);
  await add(page, "number");
  const row = page.locator(".dbui-vrow[data-row-id]").first();
  await row.hover();
  const cell = (await row.locator(".dbui-cell").last().boundingBox())!;
  const tools = (await row.locator(".dbui-row-tools-in").boundingBox())!;
  expect(tools.x).toBeGreaterThanOrEqual(cell.x + cell.width - 1);
});

test("Eine neue Zeile bleibt da, auch wenn der Filter sie nicht zeigt", async ({ page }) => {
  await open(page);
  await add(page, "number");
  await page.locator(".dbui-th-btn", { hasText: "Number" }).click();
  await page.getByRole("menuitem", { name: "Filter", exact: true }).click();
  // die neue Bedingung geht gleich auf: „Number is not empty“
  await page.getByLabel("Operator").selectOption("isNotEmpty");
  await page.keyboard.press("Escape");
  const rows = page.locator(".dbui-vrow[data-row-id]");
  await expect(rows).toHaveCount(0);
  await page.locator(".dbui-new-row").click();
  await page.keyboard.type("Fresh row");
  await page.keyboard.press("Enter");
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText("Fresh row");
  // nach dem Neuladen gilt wieder nur der Filter
  await page.reload();
  await expect(page.getByRole("grid")).toBeVisible();
  await expect(rows).toHaveCount(0);
});

test("Name und Enter, bevor das Feld den Fokus hat: der Name steht in der neuen Zeile", async ({ page }) => {
  await open(page);
  // Das Popover ist im ersten Bild noch unsichtbar, dann greift der Fokus später. Hier dauert das immer eine Weile.
  await page.evaluate(() => {
    const focus = HTMLElement.prototype.focus;
    HTMLElement.prototype.focus = function (options) {
      if (this.closest(".dbui-cell-editor")) setTimeout(() => focus.call(this, options), 400);
      else focus.call(this, options);
    };
  });
  await page.locator(".dbui-new-row").click();
  await expect(page.locator(".dbui-cell-editor")).toBeAttached();
  await page.keyboard.type("Fresh row");
  await page.keyboard.press("Enter");
  await expect(page.locator(".dbui-vrow[data-row-id]").last()).toContainText("Fresh row");
  await expect(page.locator(".dbui-cell-editor")).toHaveCount(0);
});

test("„+ New“ und sofort lostippen: kein Buchstabe geht verloren", async ({ page }) => {
  await open(page);
  // Klick und erste Zeichen in einem Zug, bevor ein Bild gezeichnet ist
  await page.locator(".dbui-new-row").evaluate((el: HTMLElement) => {
    el.focus(); el.click();
    for (const key of "Fr") document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
  });
  await expect(page.locator(".dbui-popover").locator("input, textarea").first()).toHaveValue("Fr");
  await page.keyboard.type("esh");
  await page.keyboard.press("Enter");
  await expect(page.locator(".dbui-vrow[data-row-id]")).toHaveCount(4);
  await expect(page.locator(".dbui-vrow[data-row-id]").last()).toContainText("Fresh");
});

test("Enter in dem Bild, in dem das Namensfeld bestellt, aber noch nicht gezeichnet ist: der Name steht in der Zeile", async ({ page }) => {
  await open(page);
  const row = page.locator(".dbui-vrow[data-row-id]").last();
  for (const wait of [0, 1, 2, 3]) {
    const name = `Name nach ${wait} Bildern`;
    // Name und Enter in einem Zug, so viele Bilder nach dem Klick. Die Pause davor reiht uns hinter die Tabelle ein:
    // Im ersten Bild hat sie das Feld dann gerade bestellt und noch nicht gezeichnet.
    await page.locator(".dbui-new-row").evaluate(async (el: HTMLElement, { wait, name }) => {
      el.focus(); el.click();
      if (wait) await new Promise((done) => setTimeout(done, 0));
      for (let i = 0; i < wait; i++) await new Promise((done) => requestAnimationFrame(done));
      for (const key of [...name, "Enter"]) {
        const at = document.activeElement!;
        if (at instanceof HTMLInputElement && key !== "Enter") document.execCommand("insertText", false, key);
        else at.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
      }
    }, { wait, name });
    await expect(row).toContainText(name);
    await expect(page.locator(".dbui-cell-editor")).toHaveCount(0);
    // Kam das Enter schon im Feld an, wartet darunter gleich die nächste Zeile auf ihren Namen.
    if (!(await page.locator(".dbui-new-row").count())) await page.keyboard.press("Escape");
  }
});

test.describe("Handy", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  test("Reiter und Werkzeuge der Datenbank sind mindestens 44 px hoch", async ({ page }) => {
    await open(page);
    const small = await page.locator(".dbui-head").first().evaluate((el) => [...el.querySelectorAll<HTMLElement>("button, input")]
      .filter((b) => b.checkVisibility() && b.getBoundingClientRect().height < 44).map((b) => `${b.ariaLabel ?? b.textContent} ${b.getBoundingClientRect().height}`));
    expect(small).toEqual([]);
    // ein Kopf ohne leere Zeile über dem Titel, Titel groß, Werkzeuge in einer Zeile
    const title = page.locator(".page-title textarea");
    expect(Number.parseFloat(await title.evaluate((el) => getComputedStyle(el).fontSize))).toBeGreaterThan(24);
    await expect(page.locator(".page-icon-row")).toBeHidden();
    expect((await page.locator(".dbui-actions").first().boundingBox())!.height).toBeLessThan(60);
    await page.getByRole("button", { name: "Page menu" }).click();
    await expect(page.getByRole("menuitem", { name: "Assign to agent…" })).toBeVisible();
    const over = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    expect(over).toBeLessThanOrEqual(0);
  });
});

// Elijá, 22. 12. 2026: „datenbanken wie bei notion“ – am Handy eine Liste statt der Tabelle, die Ansicht in einer Pille
test("Handy: Tabelle steht als Liste mit Feldern unter dem Namen, die Pille wechselt Ansicht und Darstellung", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await open(page);
  await add(page, "number");
  await page.locator(".dbui-vrow[data-row-id]").first().locator(".dbui-cell").last().click();
  await page.keyboard.type("42");
  await page.keyboard.press("Enter");
  await expect(page.locator(".dbui-vrow[data-row-id]").first()).toContainText("42");
  await page.setViewportSize({ width: 390, height: 844 });

  const rows = page.locator(".dbui-list-row");
  await expect(rows).toHaveCount(3);
  await expect(page.getByRole("grid")).toHaveCount(0);
  await expect(rows.first().locator(".dbui-list-prop")).toHaveText("42");
  const [name, field] = await Promise.all([rows.first().locator(".dbui-list-title").boundingBox(), rows.first().locator(".dbui-list-prop").boundingBox()]);
  expect(field!.y).toBeGreaterThanOrEqual(name!.y + name!.height - 1);
  expect((await rows.first().boundingBox())!.height).toBeGreaterThanOrEqual(44);
  // nichts angeschnitten: Icon und Pille beginnen auf der Kante des Titels
  const edge = (await page.locator(".page-title").first().boundingBox())!.x;
  for (const sel of [".dbui-list-icon", ".dbui-view-pill"]) expect((await page.locator(sel).first().boundingBox())!.x).toBeGreaterThanOrEqual(edge - 1);

  const pill = page.getByTestId("view-pill").getByRole("button", { name: /^View:/ });
  await pill.click();
  await page.getByRole("menuitem", { name: "Show as table" }).click();
  await expect(page.getByRole("grid")).toBeVisible();
  await page.reload();
  await expect(page.getByRole("grid")).toBeVisible();
  await pill.click();
  await page.getByRole("menuitem", { name: "Show as list" }).click();
  await expect(rows).toHaveCount(3);

  // „+ New“ schreibt unten in der Liste weiter
  await page.locator(".dbui-new-row").click();
  await page.keyboard.type("Milk");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Bread");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Escape");
  await expect(rows).toHaveCount(5);
  await expect(rows.last()).toContainText("Bread");

  // Tippen neben den Namen öffnet die Zeile
  await rows.nth(1).click({ position: { x: 200, y: 8 } });
  await expect(page.getByText("Row 2", { exact: true }).first()).toBeVisible();
  await expect(page.getByTestId("row-peek")).toBeVisible();
});

test("„+ New“, Name und Enter, bevor das Feld offen ist: die Zeile trägt den Namen", async ({ page }) => {
  await open(page);
  const rows = page.locator(".dbui-vrow[data-row-id]");
  await page.locator(".dbui-new-row").evaluate((el: HTMLElement) => {
    el.focus(); el.click();
    for (const key of [..."Fresh", "Enter"]) document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
  });
  await expect(rows).toHaveCount(4);
  await expect(rows.last()).toContainText("Fresh");
  await expect(page.locator(".dbui-popover")).toHaveCount(0);
});
