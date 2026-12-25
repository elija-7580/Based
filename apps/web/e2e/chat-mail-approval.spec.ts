// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test, type Page } from "@playwright/test";
import { installMailFake, type MailFakeControl } from "./mail-fake.js";

// Freigabe einer Mail im Chat (25.12.2026): Empfänger und Text stehen da, bevor jemand Allow drückt; wer die zitierte
// Mail nicht hatte, wird genannt; lässt sich das nicht prüfen, wartet Allow.

type Global = { __mailFake: MailFakeControl; __basedChat: { useScript(s: unknown): void }; down?: boolean };
const mod = process.platform === "darwin" ? "Meta" : "Control";
const shots = process.env.BASED_SCREENSHOTS === "1";
const panel = (page: Page) => page.getByTestId("chat-panel");
const approval = (page: Page) => panel(page).getByTestId("chat-approval");
const allow = (page: Page) => approval(page).getByRole("button", { name: /^Allow/ });
const sent = (page: Page) => page.evaluate(() => (globalThis as unknown as Global).__mailFake.sent as { to: { address: string }[]; text: string }[]);

const REPLY = { reply_to: "t-numbers", to: "lena@northwind.example, kim@outside.example", text: "Hi Lena,\n\npage 3 looks good to me.\n\nAnn" };

async function open(page: Page, theme = "light") {
  await page.addInitScript(installMailFake, { accounts: 1 as const });
  await page.goto("/");
  await page.evaluate((t) => { localStorage.clear(); localStorage.setItem("based.appearance", JSON.stringify({ theme: t })); }, theme);
  await page.goto("/#mail/t-numbers");
  await page.reload();
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await page.keyboard.press(`${mod}+j`);
  await expect(panel(page)).toBeVisible();
  await page.waitForFunction(() => "__basedChat" in globalThis);
}

async function ask(page: Page, input: unknown) {
  await page.evaluate((i) => (globalThis as unknown as Global).__basedChat.useScript([{ tool: "mail_send", input: i }, { text: "Done." }]), input);
  await panel(page).getByLabel("Ask Based").fill("answer this mail");
  await panel(page).getByLabel("Ask Based").press("Enter");
}

for (const theme of ["light", "dark"]) for (const [width, height] of [[1280, 820], [900, 600], [1728, 1000]] as const) {
  test(`Empfänger, Text und neue Empfänger stehen auf der Karte (${width}, ${theme})`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await open(page, theme);
    await ask(page, REPLY);
    const details = panel(page).getByTestId("approval-details");
    await expect(details).toContainText("lena@northwind.example, kim@outside.example");
    await expect(details).toContainText("New here");
    await expect(details).toContainText("kim@outside.example did not get the quoted mail");
    await expect(details).toContainText("page 3 looks good to me.");
    // Auch die zitierte Mail geht mit hinaus.
    await expect(details).toContainText("Revenue is up 12 %");
    // Der Anfang des Textes ist ohne Rollen zu sehen, und der Satz nennt die Mail, nicht ihre Kennung.
    expect(await details.evaluate((el) => el.getBoundingClientRect().bottom - el.querySelector('[data-field="text"] dd')!.getBoundingClientRect().top)).toBeGreaterThan(60);
    await expect(approval(page)).toContainText("Based wants to send mail “Re: Quarterly numbers are in”.");
    await expect(allow(page)).toBeEnabled();
    // Die Karte wächst nach der Prüfung noch, die Knöpfe bleiben trotzdem ganz im Bild.
    await expect(allow(page)).toBeInViewport({ ratio: 1 });
    const card = panel(page).getByTestId("tool-card");
    expect(await card.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
    if (shots) await page.screenshot({ path: `../../docs/design/screens/web-chat-mail-approval-${theme}-${width}.png` });
    expect(await sent(page)).toEqual([]);
    await allow(page).click();
    await expect.poll(async () => (await sent(page))[0]?.to.map((x) => x.address)).toEqual(["lena@northwind.example", "kim@outside.example"]);
  });
}

test("Wächst der Verlauf genau beim eigenen Rollen, bleibt sein Ende im Bild; wer hochrollt, bleibt dort", async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 600 });
  await open(page);
  await ask(page, REPLY);
  await expect(allow(page)).toBeEnabled();
  const log = panel(page).getByTestId("chat-messages");
  const rest = () => log.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight);
  const grow = () => log.evaluate((el) => { const line = document.createElement("div"); line.style.height = "60px"; el.append(line); });
  await expect.poll(rest).toBeLessThanOrEqual(1);
  // Das Ereignis zum eigenen Rollen kommt erst, wenn der Verlauf schon höher ist.
  await log.evaluate((el) => { const line = document.createElement("div"); line.style.height = "60px"; el.append(line); el.dispatchEvent(new Event("scroll")); });
  await expect.poll(rest).toBeLessThanOrEqual(1);
  await log.evaluate((el) => { el.scrollTop -= 80; });
  await expect.poll(rest).toBeGreaterThan(60);
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  await grow();
  expect(await rest()).toBeGreaterThan(120);
});

test("ohne geprüfte Empfänger wartet Allow, auch per Taste; Deny geht", async ({ page }) => {
  await open(page);
  // Der Server fällt aus, gleich nachdem die Mail festgelegt wurde.
  await page.evaluate(() => {
    const g = globalThis as unknown as Global, reads = () => g.__mailFake.calls.filter((c) => c.method === "thread").length, before = reads();
    g.down = true;
    Object.defineProperty(g.__mailFake.fail, "accounts", { get: () => (g.down && reads() > before ? { message: "offline" } : undefined) });
  });
  await ask(page, REPLY);
  await expect(approval(page)).toBeVisible();
  await expect(panel(page).getByRole("alert")).toContainText("Could not check who gets this mail");
  await expect(allow(page)).toBeDisabled();
  await expect(approval(page).getByRole("button", { name: /^Deny/ })).toBeEnabled();
  if (shots) await page.screenshot({ path: "../../docs/design/screens/web-chat-mail-approval-unchecked-light-1280.png" });
  await panel(page).getByLabel("Ask Based").evaluate((el) => (el as HTMLElement).blur());
  await page.keyboard.press("y");
  expect(await sent(page)).toEqual([]);
  // Wieder da: Based prüft von selbst noch einmal.
  await page.evaluate(() => { (globalThis as unknown as Global).down = false; });
  await expect(allow(page)).toBeEnabled({ timeout: 10_000 });
  await expect(panel(page).getByRole("alert")).toHaveCount(0);
  await approval(page).getByRole("button", { name: /^Deny/ }).click();
  await expect(panel(page).getByTestId("assistant-message").last()).toHaveAttribute("data-done", "");
  expect(await sent(page)).toEqual([]);
});
