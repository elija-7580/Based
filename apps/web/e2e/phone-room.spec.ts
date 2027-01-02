// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Was am Telefon nicht passt, bleibt erreichbar und lesbar: große Schrift, Querformat, lange Titel, volle Tage.
import { expect, test, type Page } from "@playwright/test";

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });
const command = <T,>(page: Page, c: object) => page.evaluate((m) => (globalThis as unknown as { __based: { client: { command(c: unknown): Promise<unknown> } } }).__based.client.command(m), c) as Promise<T>;
const ready = (page: Page) => expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "", { timeout: 30_000 });

test("Doppelt so große Schrift: Der letzte Reiter im Kalender lässt sich erreichen", async ({ page }) => {
  await page.addInitScript(() => { const s = new CSSStyleSheet(); s.replaceSync("html { font-size: 32px !important; }"); document.adoptedStyleSheets = [...document.adoptedStyleSheets, s]; });
  await page.goto("/#calendar");
  await ready(page);
  const last = page.locator(".time-navigation [role=radio]").last();
  await last.scrollIntoViewIfNeeded();
  const box = (await last.boundingBox())!;
  expect(box.x + box.width / 2).toBeGreaterThan(0);
  expect(box.x + box.width / 2).toBeLessThan(390);
  await last.tap();
  await expect(last).toHaveAttribute("aria-checked", "true");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(391);
});

test("Agents im Querformat: Die Aufgaben bekommen die ganze Höhe", async ({ page }) => {
  await page.setViewportSize({ width: 852, height: 393 });
  await page.goto("/#team");
  await ready(page);
  const tasks = page.locator(".agents-tasks"), grid = page.locator(".agents-grid");
  await expect(tasks).toBeVisible();
  const [a, b] = [(await tasks.boundingBox())!, (await grid.boundingBox())!];
  expect(a.height).toBeGreaterThan(b.height * 0.9);
});

test("Ein sehr voller Tag: Home zeigt fünf und sagt 45+, der Kalender zeigt alle in Portionen", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/#home");
  await ready(page);
  await command(page, { op: "seedDueTasks", overdue: 250 });
  await expect(page.getByTestId("home")).toContainText("45+ more");
  await page.goto("/#calendar");
  await expect(page.getByTestId("area-topbar").getByRole("button", { name: "New event" })).toBeEnabled();
  await page.keyboard.press("l");
  const tasks = page.getByTestId("calendar-agenda").getByTestId("calendar-due-task");
  await expect(tasks).toHaveCount(101); // 100 von heute, dazu eine von morgen
  await page.getByRole("button", { name: /^Show 100 of \d+ more$/ }).click();
  await expect(tasks).toHaveCount(201);
  await page.getByRole("button", { name: /^Show \d+ more$/ }).click();
  await expect(tasks).toHaveCount(254);
});

test("Runs ohne Läufe erklärt sich", async ({ page }) => {
  await page.goto("/#team-runs");
  await ready(page);
  await expect(page.getByTestId("runs-empty")).toContainText("No runs yet");
  await expect(page.getByText("Hidden groups")).toHaveCount(0);
});

test("Schmales Telefon: Namen in „For you“ stehen ganz da, Leerzustände halten Abstand, Code liegt frei", async ({ page }) => {
  await page.setViewportSize({ width: 312, height: 640 });
  await page.goto("/#home");
  await ready(page);
  await command(page, { op: "seedDueTasks", overdue: 2 });
  await page.evaluate(() => { location.hash = "foryou"; });
  await expect(page.getByTestId("notifications-screen")).toBeVisible();
  await expect(page.getByTestId("notifications-views").getByRole("radio", { name: "For you" })).toBeChecked();
  await page.evaluate(() => { location.hash = "foryou~today"; });
  const name = page.locator(".foryou-row strong").filter({ hasText: "File the tax return" });
  await expect(name).toBeVisible();
  // Jede gezeichnete Zeile liegt ganz im Feld des Namens; bei Rot stehen die Maße da.
  expect(await name.evaluate((el) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    const box = el.getBoundingClientRect(), css = getComputedStyle(el);
    const out = [...range.getClientRects()].filter((r) => r.right > box.right + 1 || r.bottom > box.bottom + 2);
    return out.length ? { out, box, scroll: [el.scrollWidth, el.clientWidth, el.scrollHeight, el.clientHeight], css: [css.display, css.whiteSpace, css.webkitLineClamp, css.fontSize, css.lineHeight, css.fontFamily] } : null;
  })).toBeNull();

  await page.evaluate(() => { location.hash = "team-squads"; });
  const words = page.getByTestId("team-squads-empty").getByText(/^A lead splits/);
  await expect(words).toBeVisible();
  const edge = await words.evaluate((el) => { const r = document.createRange(); r.selectNodeContents(el); const b = r.getBoundingClientRect(); return Math.min(b.left, innerWidth - b.right); });
  expect(edge).toBeGreaterThanOrEqual(12);

  const id = await command<string>(page, { op: "createPage", title: "Snippets" });
  await page.evaluate((x) => { location.hash = "page-" + x; }, id);
  await page.getByTestId("block-editor-tail").first().click({ position: { x: 40, y: 12 } });
  await page.keyboard.type("``` ");
  await page.keyboard.type("const aVeryLongName = await fetchEverything();");
  const [label, line] = await page.locator(".bx2-codewrap").evaluate((el) => {
    const r = document.createRange(); r.selectNodeContents(el.querySelector(".bx2-t-code")!);
    return [el.querySelector(".bx2-code-tools")!.getBoundingClientRect().bottom, r.getBoundingClientRect().top];
  });
  expect(line).toBeGreaterThanOrEqual(label! - 2);
});

test("Doppelt so große Schrift: Reiter und Knöpfe im Kopf passen zu ihrem Text", async ({ page }) => {
  await page.addInitScript(() => { const s = new CSSStyleSheet(); s.replaceSync("html { font-size: 32px !important; }"); document.adoptedStyleSheets = [...document.adoptedStyleSheets, s]; });
  await page.goto("/#calendar");
  await ready(page);
  const tab = page.locator(".time-navigation [role=radio][aria-checked=true]");
  // Die weiße Fläche hinter dem gewählten Reiter ist mindestens so hoch wie seine Zeile.
  const [pill, line] = await tab.evaluate((el) => {
    const s = getComputedStyle(el, "::before");
    return [parseFloat(s.height), parseFloat(getComputedStyle(el).fontSize)];
  });
  expect(pill).toBeGreaterThan(line! * 1.2);
  expect((await page.locator(".area-topbar .area-actions .astryx-button").first().boundingBox())!.height).toBeLessThanOrEqual(48);
});

test("Ohne Mikrofon: Das Blatt nennt den Grund und führt zur getippten Notiz", async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, "mediaDevices", { value: { getUserMedia: async () => { throw new DOMException("denied", "NotAllowedError"); } } }));
  await page.goto("/#home");
  await ready(page);
  await page.getByTestId("phone-speak").tap();
  const sheet = page.getByTestId("phone-note");
  // Ohne dauerhaften Speicher (WebKit in Playwright) steht daneben noch „Temporary storage“.
  await expect(sheet.getByRole("alert").filter({ hasText: "Microphone unavailable" })).toBeVisible();
  await expect(sheet.getByRole("heading", { name: "No recording" })).toBeVisible();
  await sheet.getByRole("button", { name: "Write a note" }).tap();
  await expect(sheet.getByLabel("Note")).toBeFocused();
});

test("Drei Knöpfe in einem Blatt: Jeder ist ganz zu lesen", async ({ page }) => {
  await page.goto("/#calendar");
  await ready(page);
  await page.evaluate(() => {
    const footer = document.createElement("dialog");
    footer.className = "astryx-dialog";
    footer.innerHTML = `<div class="based-dialog-footer" style="display:flex;flex-wrap:wrap;gap:8px;width:300px">${["Keep editing", "Discard", "Save"].map((t) => `<button class="astryx-button" style="padding-inline:12px;overflow:hidden;white-space:nowrap">${t}</button>`).join("")}</div>`;
    document.body.append(footer);
    footer.showModal();
  });
  for (const b of await page.locator(".based-dialog-footer button").all()) expect(await b.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
});
