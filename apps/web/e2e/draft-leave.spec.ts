// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test, type Page } from "@playwright/test";

// Audit 26.12.2026: Zurück des Browsers, eine Adresse von Hand und das Auflösen der geteilten Ansicht warfen einen
// ungespeicherten Entwurf ohne Frage weg. Geprüft an einer Textdatei in Drive (Entwurf bis „Save“).

const editor = (page: Page) => page.getByTestId("drive-text-editor").locator("textarea");
const ask = (page: Page) => page.getByRole("dialog", { name: "Unsaved changes" });

async function draft(page: Page) {
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/#drive");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await page.getByTestId("drive-file-input").setInputFiles({ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("First line.") });
  await page.locator("a.drive-open", { hasText: "notes.txt" }).click();
  await expect(page.getByTestId("drive-text")).toContainText("First line.");
  await page.getByRole("button", { name: "Edit" }).click();
  await editor(page).press("ControlOrMeta+End");
  await editor(page).pressSequentially(" Draft");
}

test("Zurück des Browsers und eine Adresse von Hand fragen; Keep editing behält Entwurf und Adresse", async ({ page }) => {
  await draft(page);
  const url = page.url();
  for (let n = 0; n < 2; n += 1) {
    await page.evaluate(() => history.back());
    await expect(ask(page)).toBeVisible();
    expect(page.url()).toBe(url);
    await ask(page).getByRole("button", { name: "Keep editing" }).click();
    await expect(ask(page)).toBeHidden();
    await expect(editor(page)).toHaveValue("First line. Draft");
    expect(page.url()).toBe(url);
  }
  await page.evaluate(() => { location.hash = "library"; });
  await expect(ask(page)).toBeVisible();
  await ask(page).getByRole("button", { name: "Keep editing" }).click();
  await expect(editor(page)).toHaveValue("First line. Draft");
  expect(page.url()).toBe(url);

  await page.evaluate(() => history.back());
  await ask(page).getByRole("button", { name: "Discard" }).click();
  await expect(page).toHaveURL(/#drive$/);
  await expect(page.locator("a.drive-open", { hasText: "notes.txt" })).toBeVisible();
});

test("Keep editing lässt Vor des Browsers stehen, auch nach zweimal schnell Zurück (E16-016)", async ({ page }) => {
  // Zwei Schritte davor in der App: WebKit ginge beim zweiten Zurück sonst ganz hinaus, bevor die App antworten kann.
  await page.goto("/#library");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await draft(page);
  await editor(page).press("ControlOrMeta+s");
  await page.getByTestId("rail").getByRole("button", { name: "Calendar" }).click();
  if (await ask(page).isVisible()) await ask(page).getByRole("button", { name: "Discard" }).click();
  await expect(page).toHaveURL(/#calendar$/);
  await page.evaluate(() => history.back());
  await expect(page.getByTestId("drive-text")).toBeVisible();
  const url = page.url();
  if (await page.getByRole("button", { name: "Edit" }).isVisible()) await page.getByRole("button", { name: "Edit" }).click();
  await editor(page).press("ControlOrMeta+End");
  await editor(page).pressSequentially(" More");
  await page.evaluate(() => { history.back(); setTimeout(() => history.back(), 0); });
  await expect(ask(page)).toBeVisible();
  await ask(page).getByRole("button", { name: "Keep editing" }).click();
  await expect(ask(page)).toBeHidden();
  await expect(editor(page)).toHaveValue(/ More$/);
  expect(page.url()).toBe(url);
  await page.evaluate(() => history.forward());
  await ask(page).getByRole("button", { name: "Discard" }).click();
  await expect(page).toHaveURL(/#calendar$/);
});

test("der Entwurf der nicht aktiven Hälfte: Auflösen der geteilten Ansicht und ein neuer Tab fragen", async ({ page }) => {
  await draft(page);
  await page.getByTestId("rail").getByRole("button", { name: "Calendar" }).click({ modifiers: ["Alt"] });
  await expect(page.getByTestId("split")).toBeVisible();
  await expect(editor(page)).toHaveValue("First line. Draft");
  await page.locator(".panel[data-pane=right]").click({ position: { x: 200, y: 300 } });
  await expect(page.locator(".panel[data-pane=right]")).toHaveAttribute("data-active", "");
  for (const way of [page.getByTestId("split-close"), page.locator(".tab-new")]) {
    await way.click();
    await expect(ask(page)).toBeVisible();
    await ask(page).getByRole("button", { name: "Keep editing" }).click();
    await expect(editor(page)).toHaveValue("First line. Draft");
    await expect(page.getByTestId("split")).toBeVisible();
    await expect(page.getByRole("tablist", { name: "Tabs" }).getByRole("tab")).toHaveCount(2);
  }
});
