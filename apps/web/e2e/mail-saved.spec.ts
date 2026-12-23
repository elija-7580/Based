// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { installMailFake, type MailFakeControl, type MailFakeOptions } from "./mail-fake.js";

// Mail: gespeicherte Suchen (Maßstab Apple Mail: „Intelligente Postfächer“ und „Regeln“). Ohne Server (Attrappe); was mit
// neuer Mail geschieht, prüft apps/server/test/mail-saved.test.ts. Fotos (BASED_SCREENSHOTS=1): web-mail-saved-*.png.

const SIZES = [{ width: 1280, height: 820 }, { width: 900, height: 600 }, { width: 1728, height: 1000 }] as const;

async function start(page: Page, theme?: "light" | "dark") {
  if (theme) await page.addInitScript((t) => { try { localStorage.setItem("based.appearance", JSON.stringify({ theme: t })); } catch { /* Rahmen */ } }, theme);
  await page.addInitScript(installMailFake, { accounts: 2, marks: true } satisfies MailFakeOptions);
  await page.goto("/#mail");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
}
const calls = (page: Page, method: string) => page.evaluate((m) => (globalThis as unknown as { __mailFake: MailFakeControl }).__mailFake.calls.filter((c) => c.method === m).map((c) => c.args), method);
const form = (page: Page) => page.getByTestId("mail-saved-form");
const side = (page: Page) => page.getByTestId("area-sidebar").getByTestId("mail-saved");
const row = (page: Page, text: string) => page.getByTestId("mail-row").filter({ hasText: text }).first();
const search = async (page: Page, q: string) => {
  await page.getByRole("searchbox", { name: "Search mail" }).fill(q);
  await page.getByRole("button", { name: "Save search" }).click();
};

test("Mail: eine Suche speichern, mit ihr aufräumen, ändern und löschen", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await start(page);
  await search(page, "from:jonas");
  // Esc schließt nur die Felder, die Suche bleibt stehen
  await expect(form(page).getByRole("textbox", { name: "Name" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(form(page)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Save search" })).toBeFocused();
  await expect(page.getByRole("searchbox", { name: "Search mail" })).toHaveValue("from:jonas");
  await page.getByRole("button", { name: "Save search" }).click();
  await form(page).getByRole("textbox", { name: "Name" }).fill("Jonas");
  await form(page).getByTestId("mail-saved-to").getByRole("button").click();
  await page.getByRole("menuitem", { name: "Archive" }).click();
  await form(page).getByRole("checkbox", { name: "Mark as read" }).click();
  await form(page).getByRole("button", { name: "Save", exact: true }).click();
  expect((await calls(page, "saveSearch"))[0]).toEqual([{ name: "Jonas", q: "from:jonas", apply: { to: "archive", read: true } }]);

  await expect(side(page)).toHaveText(/Jonas/);
  await expect(page.getByTestId("mail-saved-note")).toContainText("Searches all mail for from:jonas. New mail is archived and marked as read.");
  await expect(row(page, "Contract draft v3")).toBeVisible();
  await expect(row(page, "Quarterly numbers")).toHaveCount(0);

  // Von hier archivieren verschiebt aus dem Posteingang, „Undo“ legt dorthin zurück
  await row(page, "Contract draft v3").focus();
  await page.keyboard.press("e");
  await page.getByTestId("mail-toast").getByRole("button", { name: "Undo" }).click();
  await expect.poll(async () => (await calls(page, "move")).map((a) => a[1])).toEqual(["archive", "inbox"]);

  await page.getByRole("button", { name: "Edit Jonas" }).click();
  await form(page).getByRole("textbox", { name: "Search for" }).fill("");
  await form(page).getByRole("button", { name: "Save", exact: true }).click();
  await expect(form(page)).toContainText("Enter something to search for.");
  await form(page).getByRole("textbox", { name: "Search for" }).fill("from:lena");
  await form(page).getByRole("textbox", { name: "Name" }).fill("Lena");
  await page.keyboard.press("Enter");
  await expect(side(page)).toHaveText(/Lena/);
  await expect(row(page, "Quarterly numbers")).toBeVisible();

  await page.getByRole("button", { name: "Edit Lena" }).click();
  await form(page).getByRole("button", { name: "Delete" }).click();
  await expect(side(page)).toHaveCount(0);
  await expect(page.getByTestId("mail-list").getByRole("heading", { name: "Inbox" })).toBeVisible();
  await page.getByTestId("mail-toast").getByRole("button", { name: "Undo" }).click();
  await expect(side(page)).toHaveText(/Lena/);
});

test("Mail: gespeicherte Suche – Fotos, Kanten und Zugänglichkeit", async ({ page }) => {
  for (const theme of ["light", "dark"] as const) {
    await page.setViewportSize(SIZES[0]);
    await start(page, theme);
    if (theme === "dark") await page.reload();
    const shot = async (what: string) => {
      for (const size of SIZES) {
        await page.setViewportSize(size);
        const box = page.getByTestId("mail-list");
        await expect.poll(() => box.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
        if (process.env.BASED_SCREENSHOTS) await page.screenshot({ path: `../../docs/design/screens/web-mail-saved-${what}-${theme}-${size.width}.png`, animations: "disabled" });
      }
      await page.setViewportSize(SIZES[0]);
    };
    await search(page, "from:jonas");
    await form(page).getByRole("textbox", { name: "Name" }).fill("Jonas");
    // Alle drei Knöpfe stehen in einer Zeile
    const tops = await form(page).locator(".mail-saved-actions button").evaluateAll((all) => all.map((b) => Math.round(b.getBoundingClientRect().top)));
    expect(new Set(tops).size).toBe(1);
    expect((await new AxeBuilder({ page }).include("[data-testid=mail-saved-form]").analyze()).violations).toEqual([]);
    await shot("form");
    await form(page).getByRole("checkbox", { name: "Flag" }).click();
    await form(page).getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByTestId("mail-saved-note")).toBeVisible();
    await shot("open");
  }
});
