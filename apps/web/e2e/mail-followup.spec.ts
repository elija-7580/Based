// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { areaMore } from "./area-more.js";
import { installMailFake, type MailFakeControl, type MailFakeOptions } from "./mail-fake.js";

// Mail: Nachfassen (23.12.2026). Den Server dazu prüft apps/server/test/mail-followup.test.ts. Fotos
// (BASED_SCREENSHOTS=1, Chromium): docs/design/screens/web-mail-follow-up-<theme>-<breite>.png.

const SIZES = [{ width: 1280, height: 820 }, { width: 900, height: 600 }, { width: 1728, height: 1000 }] as const;
const SUBJECT = "Offer for the summer party", TEXT = "Hi Eva, could you send me the offer by Friday?";

async function start(page: Page, theme: "light" | "dark" = "light") {
  await page.addInitScript((t) => { try { localStorage.setItem("based.appearance", JSON.stringify({ theme: t })); } catch { /* Rahmen */ } }, theme);
  await page.addInitScript(installMailFake, { accounts: 2, marks: true } satisfies MailFakeOptions);
  await page.goto("/#mail");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await expect(page.getByTestId("mail-row").first()).toBeVisible();
}
const suggest = (page: Page) => page.evaluate(([s, t]) => (globalThis as unknown as { __mailFake: MailFakeControl }).__mailFake.followUp(s!, t!), [SUBJECT, TEXT]);
const calls = (page: Page, method: string) => page.evaluate((m) => (globalThis as unknown as { __mailFake: MailFakeControl }).__mailFake.calls.filter((c) => c.method === m).map((c) => c.args), method);
const row = (page: Page) => page.getByTestId("mail-row").filter({ hasText: SUBJECT });
const note = (page: Page) => page.getByTestId("mail-reminder-note");

test("Mail: eine Frage ohne Antwort steht wieder oben, „Follow up“ schreibt noch einmal", async ({ page }) => {
  await page.setViewportSize(SIZES[0]);
  await start(page);
  const id = await suggest(page);
  await expect(page.getByTestId("mail-row").first()).toHaveAttribute("data-thread", id);
  await expect(row(page)).toContainText("To: Eva Brandt");
  await expect(row(page)).toContainText("No reply yet");
  await row(page).click();
  await expect(note(page)).toContainText("no one has replied yet");
  await note(page).getByRole("button", { name: "Follow up" }).click();
  // Die Antwort geht an die, die gefragt wurden, nicht an einen selbst
  await expect(page.getByTestId("mail-composer")).toContainText("Eva Brandt");
  await page.getByLabel("Message", { exact: true }).fill("Any news on this?");
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect.poll(async () => (await calls(page, "send")).concat(await calls(page, "enqueue")).length).toBeGreaterThan(0);
});

test("Mail: einen Vorschlag wegnehmen, zurückholen und Vorschläge ausschalten", async ({ page }) => {
  await page.setViewportSize(SIZES[0]);
  await start(page);
  const id = await suggest(page);
  await row(page).click();
  await note(page).getByRole("button", { name: "Dismiss" }).click();
  await expect(page.getByTestId("mail-toast")).toContainText("Suggestion dismissed");
  await expect(row(page)).toHaveCount(0);
  expect((await calls(page, "mark")).at(-1)).toEqual([[id], { remind: null }]);

  await suggest(page);
  await expect(row(page)).toHaveCount(1);
  await page.keyboard.press("Escape");
  await areaMore(page, /^Turn off follow-up suggestions/);
  await expect(page.getByTestId("mail-toast")).toContainText("Follow-up suggestions are off");
  await expect(row(page)).toHaveCount(0);
  expect((await calls(page, "updateAccount")).map((c) => c[1])).toEqual([{ followUps: false }, { followUps: false }]);
  await areaMore(page, /^Suggest follow-ups/);
  await expect(page.getByTestId("mail-toast")).toContainText("suggests follow-ups again");
});

test("Mail: Nachfassen in drei Größen, hell und dunkel", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium", "Fotos nur in Chromium");
  test.setTimeout(120_000);
  for (const theme of ["light", "dark"] as const) {
    await page.setViewportSize(SIZES[0]);
    await start(page, theme);
    await suggest(page);
    await row(page).click();
    for (const size of SIZES) {
      await page.setViewportSize(size);
      await expect(note(page)).toBeInViewport();
      const wide = await note(page).evaluate((el) => el.scrollWidth > el.clientWidth);
      expect(wide, `${size.width}: Zeile läuft über`).toBe(false);
      if (process.env.BASED_SCREENSHOTS) await page.screenshot({ path: `../../docs/design/screens/web-mail-follow-up-${theme}-${size.width}.png`, animations: "disabled" });
    }
    expect((await new AxeBuilder({ page }).include("[data-testid=mail-reminder-note]").analyze()).violations).toEqual([]);
    await page.goto("about:blank");
  }
});
