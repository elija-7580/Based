// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test, type Locator, type Page } from "@playwright/test";
import { installMailFake, type MailFakeControl } from "./mail-fake.js";

// Freigabe einer Mail außerhalb des Chats (25.12.2026): Home, Lauf-Seite, Squad und Eingang zeigen die geprüften
// Empfänger, und Allow wartet auf diese Prüfung. Der Chat steht in chat-mail-approval.spec.ts.

type Global = {
  __mailFake: MailFakeControl; down?: boolean;
  __basedTasks: { useRunScript(s: unknown): void };
  __based: { client: { agents(a: unknown): Promise<{ id: string }> } };
};
const shots = process.env.BASED_SCREENSHOTS === "1";
const MAIN = "00000000-0000-4000-8000-0000000a6e17";
const REPLY = { reply_to: "t-numbers", to: "lena@northwind.example, kim@outside.example", text: "Hi Lena,\n\npage 3 looks good to me.\n\nAnn" };
const agents = (page: Page, action: unknown) => page.evaluate((a) => (globalThis as unknown as Global).__based.client.agents(a), action);
const sent = (page: Page) => page.evaluate(() => ((globalThis as unknown as Global).__mailFake.sent as { to: { address: string }[] }[]).map((m) => m.to.map((x) => x.address)));
const allow = (at: Locator) => at.getByRole("button", { name: /^Allow( A| once)?$/ });

async function open(page: Page, hash = "home", theme = "light") {
  await page.addInitScript(installMailFake, { accounts: 1 as const });
  await page.addInitScript((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
  await page.goto("/#" + hash);
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await page.waitForFunction(() => "__basedTasks" in globalThis && "__based" in globalThis);
}

/** Die Mail ist nicht erreichbar, bis `down` wieder `false` ist. */
const cut = (page: Page, down: boolean) => page.evaluate((d) => {
  const g = globalThis as unknown as Global;
  g.down = d;
  Object.defineProperty(g.__mailFake.fail, "accounts", { configurable: true, get: () => (g.down ? { message: "offline" } : undefined) });
}, down);

async function waiting(page: Page) {
  await page.evaluate((input) => {
    const t = (globalThis as unknown as Global).__basedTasks;
    t.useRunScript([{ wait: 200 }, { tool: "mail_send", input }, { text: "Sent." }]);
  }, REPLY);
  await agents(page, { op: "assign", to: { agentID: MAIN }, task: "Answer the sync engines mail" });
  const row = page.locator("[data-testid=home-group][data-group=needs]").getByTestId("home-row").filter({ hasText: "sync engines" });
  await expect(row).toHaveAttribute("data-kind", "approval", { timeout: 15_000 });
  return row;
}

for (const theme of ["light", "dark"]) for (const [width, height] of [[1280, 820], [900, 600], [1728, 1000]] as const) {
  test(`Home: eine Mail wird in der Vorschau freigegeben, mit Empfängern (${width}, ${theme})`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await open(page, "home", theme);
    const row = await waiting(page);
    // Die Zeile zeigt keine Empfänger, also steht dort kein Allow.
    await expect(allow(row)).toHaveCount(0);
    await row.getByRole("button", { name: /^Review/ }).click();
    const preview = page.getByTestId("home-preview");
    await expect(preview).toContainText("kim@outside.example did not get the quoted mail");
    await expect(preview.getByTestId("approval-details")).toContainText("page 3 looks good to me.");
    await expect(allow(preview)).toBeEnabled();
    if (shots) await page.screenshot({ path: `../../docs/design/screens/web-home-mail-approval-${theme}-${width}.png` });
    expect(await sent(page)).toEqual([]);
    await allow(preview).click();
    await expect.poll(() => sent(page)).toEqual([["lena@northwind.example", "kim@outside.example"]]);
  });
}

test("Lauf-Seite und Vorschau: ohne Prüfung wartet Allow, auch per Taste, und wird von selbst frei", async ({ page }) => {
  await open(page);
  const row = await waiting(page);
  await cut(page, true);
  await row.getByRole("button", { name: /^Review/ }).click();
  const preview = page.getByTestId("home-preview");
  await expect(preview.getByRole("alert")).toContainText("Could not check who gets this mail");
  await expect(allow(preview)).toBeDisabled();
  await page.keyboard.press("y");
  expect(await sent(page)).toEqual([]);
  await preview.getByRole("button", { name: "Details" }).click();
  const main = page.locator("main");
  await expect(main.getByRole("alert")).toContainText("Could not check who gets this mail");
  const card = main.getByTestId("run-approval");
  await expect(allow(card)).toBeDisabled();
  await expect(card.getByRole("button", { name: /^Deny/ })).toBeEnabled();
  await cut(page, false);
  await expect(allow(card)).toBeEnabled({ timeout: 10_000 });
  await expect(main).toContainText("kim@outside.example did not get the quoted mail");
  await allow(card).click();
  await expect.poll(() => sent(page)).toEqual([["lena@northwind.example", "kim@outside.example"]]);
});

const request = { kind: "request", status: "needsYou", title: "Send reply", approval: { name: "mail_send", callID: "request", arguments: REPLY } };

test("Squad-Bild: Allow wartet auf die Empfänger", async ({ page }) => {
  await open(page, "team-squads");
  const lead = await agents(page, { op: "createAgent", input: { name: "Lead" } });
  const writer = await agents(page, { op: "createAgent", input: { name: "Writer" } });
  const squad = await agents(page, { op: "createSquad", input: { name: "Launch", leaderID: lead.id, memberIDs: [writer.id] } });
  await cut(page, true);
  await agents(page, { op: "createRun", data: { ...request, squadID: squad.id, agentID: writer.id } });
  const card = page.getByTestId("squad-member").getByRole("region", { name: "Approval needed" });
  await expect(card.getByRole("alert")).toContainText("Could not check who gets this mail");
  await expect(allow(card)).toBeDisabled();
  await cut(page, false);
  await expect(allow(card)).toBeEnabled({ timeout: 10_000 });
  await expect(card).toContainText("kim@outside.example did not get the quoted mail");
  if (shots) await page.screenshot({ path: "../../docs/design/screens/web-squad-mail-approval-light-1280.png" });
});

test("Eingang: „Allow once“ wartet auf die Empfänger", async ({ page }) => {
  await open(page, "notifications");
  await cut(page, true);
  const run = await agents(page, { op: "createRun", data: { ...request, agentID: "test" } });
  await page.evaluate((id) => { location.hash = "notifications/" + id; }, run.id);
  const dialog = page.getByTestId("inbox-requests");
  await expect(dialog.getByRole("alert")).toContainText("Could not check who gets this mail");
  await expect(allow(dialog)).toBeDisabled();
  await cut(page, false);
  await expect(allow(dialog)).toBeEnabled({ timeout: 10_000 });
  await expect(dialog).toContainText("kim@outside.example did not get the quoted mail");
  if (shots) await page.screenshot({ path: "../../docs/design/screens/web-inbox-mail-approval-light-1280.png" });
});
