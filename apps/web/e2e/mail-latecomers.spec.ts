// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test, type Page } from "@playwright/test";
import { installMailFake, type MailFakeControl, type MailFakeOptions } from "./mail-fake.js";

// Mail nach Astras Runde 2 (28.12.2026), im echten Browser: Eingefügtes aus der Zwischenablage, der verdeckte Empfänger
// und Einzelbefehle bei mehreren gewählten Zeilen. Die Zeitfälle prüft src/mail/latecomers.test.tsx.
// Fotos (BASED_SCREENSHOTS=1, Chromium): test-results/screens/web-mail-late-*.png.

const SIZES = [{ width: 1280, height: 820 }, { width: 900, height: 600 }, { width: 1728, height: 1000 }] as const;
const shots = process.env.BASED_SCREENSHOTS === "1";

async function start(page: Page, theme: "light" | "dark" = "light") {
  await page.addInitScript((t) => { try { localStorage.setItem("based.appearance", JSON.stringify({ theme: t })); } catch { /* Rahmen */ } }, theme);
  await page.addInitScript(installMailFake, { accounts: 2, marks: true, invites: true } satisfies MailFakeOptions);
  await page.goto("/#mail");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await expect(page.getByTestId("mail-row").first()).toBeVisible();
}
const control = <T,>(page: Page, read: (c: MailFakeControl) => T) => page.evaluate(`(${read.toString()})(globalThis.__mailFake)`) as Promise<T>;
const paste = (page: Page, html: string) => page.getByRole("textbox", { name: "Message" }).evaluate((el, h) => {
  (el as HTMLElement).focus();
  const data = new DataTransfer();
  data.setData("text/html", h);
  el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
}, html);

test("Mail: eine eingefügte Tabelle bleibt Zeile für Zeile lesbar, auch als reiner Text", async ({ page }) => {
  await page.setViewportSize(SIZES[0]);
  await start(page);
  await page.keyboard.press("c");
  const form = page.getByTestId("mail-compose-dialog");
  await form.getByRole("combobox", { name: "To", exact: true }).fill("jonas@studio.example");
  await form.getByLabel("Subject").fill("Prices");
  await page.getByTestId("mail-format-toggle").click();
  await paste(page, "<table>\n<tr>\n<td>Chair</td>\n<td>12</td></tr>\n<tr><td>Table</td><td>34</td></tr></table>");
  const box = page.getByRole("textbox", { name: "Message" });
  await expect(box).toContainText("Chair");
  if (shots) await page.screenshot({ path: "test-results/screens/web-mail-late-table-light-1280.png", animations: "disabled" });
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect(form).toBeHidden();
  await expect.poll(async () => (await control(page, (c) => c.sent)).length, { timeout: 20_000 }).toBe(1);
  expect((await control(page, (c) => c.sent))[0]).toMatchObject({ text: expect.stringContaining("Chair\t12\nTable\t34") });
});

for (const theme of ["light", "dark"] as const) {
  test(`Mail: verdeckter falscher Empfänger klappt mit Hinweis auf, mehrere gewählte Zeilen sagen es (${theme})`, async ({ page }) => {
    for (const size of SIZES) {
      await page.setViewportSize(size);
      await start(page, theme);
      await page.keyboard.press("c");
      const form = page.getByTestId("mail-compose-dialog");
      await form.getByRole("combobox", { name: "To", exact: true }).fill("jonas@studio.example");
      await form.getByRole("button", { name: "Add Cc/Bcc" }).click();
      await form.getByRole("combobox", { name: "Cc", exact: true }).fill("tim");
      await form.getByLabel("Subject").fill("Plan");
      await form.getByRole("button", { name: "Save draft" }).click();
      await expect(form.getByText("Not an email address: tim")).toBeVisible();
      expect(await control(page, (c) => c.drafts)).toEqual([]);
      if (shots) await page.screenshot({ path: `test-results/screens/web-mail-late-save-${theme}-${size.width}.png`, animations: "disabled" });
      await form.getByRole("combobox", { name: "Cc", exact: true }).fill("");
      await form.getByRole("button", { name: "Save draft" }).click();
      await expect(form).toBeHidden();
      const rows = page.getByTestId("mail-row");
      await rows.nth(1).click({ modifiers: ["ControlOrMeta"] });
      await rows.nth(2).click({ modifiers: ["ControlOrMeta"] });
      await page.keyboard.press("r");
      await expect(page.getByTestId("mail-toast")).toContainText("Select a single conversation to reply");
      if (shots) await page.screenshot({ path: `test-results/screens/web-mail-late-picked-${theme}-${size.width}.png`, animations: "disabled" });
      await page.goto("about:blank");
    }
  });
}
