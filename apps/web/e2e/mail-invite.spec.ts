// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { installMailFake, type MailFakeControl, type MailFakeOptions } from "./mail-fake.js";

// Termineinladungen in Mails (22.12.2026): zusagen, in den Based-Kalender, ändern, absagen. Den Server dazu prüft
// apps/server/test/mail-invite.test.ts. Fotos (BASED_SCREENSHOTS=1, Chromium): docs/design/screens/web-mail-invite-*.png.

const SIZES = [{ width: 1280, height: 820 }, { width: 900, height: 600 }, { width: 1728, height: 1000 }] as const;

async function start(page: Page, theme?: "light" | "dark") {
  if (theme) await page.addInitScript((t) => { try { localStorage.setItem("based.appearance", JSON.stringify({ theme: t })); } catch { /* Rahmen */ } }, theme);
  await page.addInitScript(installMailFake, { accounts: 2, marks: true, invites: true } satisfies MailFakeOptions);
  await page.goto("/#mail");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
}
const row = (page: Page, text: string) => page.getByTestId("mail-row").filter({ hasText: text }).first();
const calls = (page: Page, method: string) => page.evaluate((m) => (globalThis as unknown as { __mailFake: MailFakeControl }).__mailFake.calls.filter((c) => c.method === m).map((c) => c.args), method);
/** Termine mit diesem Titel im Kalender (Wochenansicht). */
const planned = async (page: Page) => {
  await page.evaluate(() => { location.hash = "#calendar"; });
  await expect(page.getByTestId("calendar-screen")).toBeVisible();
  await expect(page.getByTestId("calendar-count")).not.toContainText("Loading");
  return page.getByTestId("calendar-screen").getByText("Kick-off house project");
};
const button = (page: Page, name: string) => page.getByTestId("mail-invite").getByRole("button", { name, exact: true });

test("Mail: Einladung annehmen trägt den Termin ein, absagen nimmt ihn heraus", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await start(page);
  await row(page, "Invitation: Kick-off").click();
  const card = page.getByTestId("mail-invite"), state = page.getByTestId("mail-invite-state");
  await expect(card).toContainText("09:00 – 10:00");
  await expect(card).toContainText("Atelier Weber, Vienna · Invited by Jonas Weber with 2 people");
  await expect(state).toContainText("Nothing else is planned then.");
  // Nichts geht hinaus, bevor man antwortet
  expect(await calls(page, "answerInvite")).toEqual([]);
  await button(page, "Accept").click();
  await expect(state).toHaveText("You accepted. It is in your Based calendar.");
  expect((await calls(page, "answerInvite"))[0]![1]).toBe("accepted");

  // Der Termin steht wirklich im Kalender
  await button(page, "Show in calendar").click();
  await expect(page).toHaveURL(/#calendar/);
  await expect(page.getByText("Kick-off house project").first()).toBeVisible();
  await page.goBack();

  if (!(await card.count())) await row(page, "Invitation: Kick-off").click();
  await button(page, "Change answer").click();
  await button(page, "Decline").click();
  await expect(state).toHaveText("You declined.");
  expect((await calls(page, "linkInvite")).map((a) => a[1] === null)).toEqual([false, true]);
  await expect(button(page, "Show in calendar")).toHaveCount(0);
  await expect(await planned(page)).toHaveCount(0);
});

test("Mail: abgesagter Termin lässt sich aus dem Kalender nehmen, die Antwort eines Gasts ist eine Zeile", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await start(page);
  await row(page, "Accepted: Budget review").click();
  await expect(page.getByTestId("mail-invite")).toContainText("Tom Becker accepted “Budget review”");
  await expect(page.getByTestId("mail-invite").getByRole("button")).toHaveCount(0);
  await row(page, "Invitation: Kick-off").click();
  await button(page, "Maybe").click();
  await expect(page.getByTestId("mail-invite-state")).toHaveText("You answered maybe. It is in your Based calendar.");
  await page.evaluate(() => (globalThis as unknown as { __mailFake: MailFakeControl }).__mailFake.cancelInvite!());
  await row(page, "Cancelled: Kick-off").click();
  await expect(page.getByTestId("mail-invite-state")).toHaveText("Jonas Weber cancelled this event.");
  await button(page, "Remove from calendar").click();
  await expect(button(page, "Remove from calendar")).toHaveCount(0);
  await expect(page.getByTestId("mail-invite-state")).toHaveText("Jonas Weber cancelled this event.");
  await expect(await planned(page)).toHaveCount(0);
  await expect(page.getByTestId("mail-toast")).toHaveCount(0);
});

test("Mail: Einladung in allen Größen, hell und dunkel", async ({ page }, info) => {
  test.skip(info.project.name !== "chromium", "Fotos nur in Chromium");
  test.setTimeout(120_000);
  for (const theme of ["light", "dark"] as const) {
    await page.setViewportSize(SIZES[0]);
    await page.goto("about:blank");
    await start(page, theme);
    const shot = async (what: string, width: number) => {
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
      await page.mouse.move(0, 0);
      if (process.env.BASED_SCREENSHOTS) await page.screenshot({ path: `../../docs/design/screens/web-mail-invite-${what}-${theme}-${width}.png`, animations: "disabled" });
    };
    await row(page, "Invitation: Kick-off").click();
    await expect(page.getByTestId("mail-invite-state")).toBeVisible();
    for (const size of SIZES) { await page.setViewportSize(size); await shot("open", size.width); }
    expect((await new AxeBuilder({ page }).include("[data-testid=mail-invite]").analyze()).violations).toEqual([]);
    await button(page, "Accept").click();
    await expect(page.getByTestId("mail-invite-state")).toContainText("You accepted.");
    for (const size of SIZES) { await page.setViewportSize(size); await shot("accepted", size.width); }
    // Der Workspace überlebt das Neuladen: ohne das stünde der Termin im zweiten Durchgang schon da.
    await button(page, "Change answer").click();
    await button(page, "Decline").click();
    await expect(page.getByTestId("mail-invite-state")).toHaveText("You declined.");
  }
});
