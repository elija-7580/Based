// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Mac so stimmig wie das iPhone, aber für den Rechner gebaut (Elijá, 28.12.2026): die erste Freigabe zeigt ihre Angaben in der
// Zeile, mit den Knöpfen am Zeilenende; Knöpfe sind Kapseln; eine Seite trägt die Farbe ihrer Karte auf Home.
import { expect, test, type Page } from "@playwright/test";
import { goHash, ready } from "./crawl-tools.js";

type Client = { agents(a: unknown): Promise<unknown>; chatTool(n: string, i: unknown): Promise<{ text: string }> };
type Harness = { __based: { client: Client } };

const request = (page: Page, title: string, text: string) => page.evaluate(async ([title, text]) => {
  const client = (window as unknown as Harness).__based.client;
  await client.agents({ op: "createRun", data: { kind: "request", status: "needsYou", title, agentID: "test",
    approval: { name: "create_page", callID: "r-" + title, arguments: { title: text, markdown: "Soak the lentils overnight." } } } });
  await client.agents({ op: "inboxSync" });
}, [title, text] as const);
const pending = (page: Page) => page.evaluate(async () => (await (window as unknown as Harness).__based.client.agents({ op: "pendingReviews" }) as unknown[]).length);

test("Freigabe auf Home: Angaben in der Zeile, Knöpfe am Ende, Review holt die nächste, D und Y entscheiden", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/#home");
  await ready(page);
  await request(page, "Add the new recipe", "Lentil soup");
  await request(page, "Add the old recipe", "Bean stew");
  const open = page.getByTestId("home-approval-row"), rows = page.locator(".home-needs > ul > li");
  await expect(rows).toHaveCount(2);
  await expect(open).toHaveCount(1);
  await expect(open).toContainText("Soak the lentils overnight.");
  // Wie am Rechner: die Knöpfe stehen rechts neben dem Text, nicht darunter und nicht breit.
  const text = (await open.locator(".based-approval-text").boundingBox())!, allow = (await open.getByRole("button", { name: /^Allow/ }).boundingBox())!;
  expect(allow.x).toBeGreaterThanOrEqual(text.x + text.width);
  expect(Math.abs(allow.y - text.y)).toBeLessThan(12);
  expect(allow.width).toBeLessThan(90);
  const first = (await open.textContent())!.includes("Lentil soup") ? ["Lentil soup", "Bean stew"] : ["Bean stew", "Lentil soup"];
  await page.locator(".home-needs").getByRole("button", { name: /^Review: / }).click();
  await expect(open).toHaveCount(1);
  await expect(open).toContainText(first[1]!);
  await page.keyboard.press("d");
  await expect.poll(() => pending(page)).toBe(1);
  await expect(open).toContainText(first[0]!);
  // Ein zweiter Druck kurz danach gilt der nächsten Freigabe bewusst nicht.
  await page.waitForTimeout(1100);
  await page.keyboard.press("y");
  await expect.poll(() => pending(page)).toBe(0);
  await expect(page.locator(".home-needs-first")).toHaveCount(0);
});

test("Freigabe auf Home im kleinen Fenster: nichts ragt hinaus", async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 600 });
  await page.goto("/#home");
  await ready(page);
  await request(page, "Plan the garden party: guest list, music, chairs and what to do when it rains", "Donaudampfschifffahrtsgesellschaftskapitänskajüte neu ausmessen");
  const open = page.getByTestId("home-approval-row");
  await expect(open).toBeVisible();
  expect(await open.evaluate((el) => { const right = el.getBoundingClientRect().right + 1; return [...el.querySelectorAll("*")].filter((x) => x.getBoundingClientRect().right > right).length; })).toBe(0);
});

test("Eine Seite ohne Icon trägt die Farbe ihrer Karte auf Home; der Workspace hat sein gelbes Zeichen", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/#home");
  await ready(page);
  await page.evaluate(() => (window as unknown as Harness).__based.client.chatTool("create_page", { title: "Harbour walk" }));
  await page.locator(".sidebar").getByText("Harbour walk").first().click();
  const sign = page.locator(".page-sign");
  await expect(sign).toBeVisible();
  const tone = await sign.getAttribute("data-tone");
  await goHash(page, "#home");
  await expect(page.locator(".based-jump[data-tone]").filter({ hasText: "Harbour walk" }).first()).toHaveAttribute("data-tone", tone!);
  await expect(page.locator(".workspace-mark")).toBeVisible();
  const radius = await page.getByRole("button", { name: "New idea" }).evaluate((el) => Number.parseFloat(getComputedStyle(el).borderTopLeftRadius));
  expect(radius).toBeGreaterThan(15);
});
