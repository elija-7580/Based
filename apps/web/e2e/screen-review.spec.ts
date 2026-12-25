// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test, type Page } from "@playwright/test";
import { ready } from "./crawl-tools.js";
import { fillWorkspace } from "./full-workspace.js";
import { test as stored } from "./replay/fixture.js";

// Befunde aus dem Bild-Durchgang (Elijá, 25. 12. 2026): Freigaben nennen Agent und Seite, Zähler stimmen, eine leere
// Suche sagt, warum nichts da ist, Analytics steht auf einer Linie, nichts rollt doppelt.
// Laufleisten sichtbar wie in der Mac-App; Playwright blendet sie in Chromium sonst aus.
test.use({ launchOptions: async ({ browserName }, use) => use(browserName === "chromium" ? { ignoreDefaultArgs: ["--hide-scrollbars"] } : {}) });

const SIZES = [[1280, 820], [900, 600], [1728, 1000]] as const;
type Client = { chatTool(name: string, args: unknown): Promise<{ text: string }> };

async function open(page: Page, theme: "light" | "dark") {
  await page.emulateMedia({ colorScheme: theme });
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/#home");
  await ready(page);
  return fillWorkspace(page);
}
const go = (page: Page, hash: string) => page.evaluate((h) => { location.hash = h; }, hash);

// Mit festem Profil: WebKit verliert den gefüllten Workspace sonst beim Neuladen.
stored("Freigaben: wer fragt und um welche Seite es geht, auf Home und unter Agents", async ({ page }) => {
  await open(page, "light");
  // Erst nach einem Neustart hängen die gefüllten Freigaben am Läufer und lassen sich beantworten.
  await page.reload();
  await ready(page);
  const row = page.getByTestId("home-group").getByTestId("home-row").filter({ hasText: "to the Trash" }).first();
  // Das Ende des Satzes sagt, was passiert: es darf neben „Allow“ nie abgeschnitten sein.
  for (const [width, height] of SIZES) {
    await page.setViewportSize({ width, height });
    const line = row.getByText(/^Main agent wants to move “Plan the garden party: gue.*…” to the Trash$/);
    await expect(line).toBeVisible();
    expect(await line.evaluate((el) => el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1)).toBe(true);
  }
  await page.setViewportSize({ width: 1280, height: 820 });
  await go(page, "team");
  await expect(page.getByTestId("team-all")).toContainText("4 need you");
  await page.getByTestId("team-work").getByRole("option").first().click();
  await expect(page.getByTestId("run-approval")).toContainText("Main agent wants to move “Plan the garden party: gue");
  await expect(page.getByTestId("approval-details")).toContainText("Plan the garden party: guest list, music, chairs and what to do when it rains");
});

test("Tasks: Suche ohne Treffer nennt den Suchtext, der Hinweis am Feld bleibt weg", async ({ page }) => {
  await open(page, "light");
  await go(page, "tasks");
  const tracker = page.getByTestId("tasks-tracker");
  await tracker.getByRole("button", { name: "Search", exact: true }).click();
  const field = tracker.getByRole("searchbox", { name: "Search this view" });
  await field.fill("zzqq");
  await expect(tracker).toContainText("No tasks match “zzqq”.");
  await expect(tracker).not.toContainText("No tasks yet.");
  await field.hover();
  await page.waitForTimeout(900);
  await expect(page.getByRole("tooltip")).toHaveCount(0);
});

for (const theme of ["light", "dark"] as const) test(`Analytics: Balken auf einer Linie, Kacheln in vollen Reihen, Reiter ohne Laufleiste · ${theme}`, async ({ page }) => {
  await open(page, theme);
  await go(page, "team-analytics");
  const chart = page.getByTestId("team-chart");
  await expect(chart).toBeVisible();
  await expect(page.locator(".team-tile").first()).toContainText(/16 · \d+ open/);
  for (const [width, height] of SIZES) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(150);
    const feet = await chart.locator(".team-chart-track").evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().bottom)));
    expect(new Set(feet).size).toBe(1);
    const rows = await page.locator(".team-tile").evaluateAll((els) => {
      const n = new Map<number, number>();
      for (const el of els) { const y = Math.round(el.getBoundingClientRect().top); n.set(y, (n.get(y) ?? 0) + 1); }
      return [...n.values()];
    });
    expect(new Set(rows).size).toBe(1);
    // Auch im breitesten Reiterstreifen: kein senkrechtes Rollen um einen Bildpunkt.
    for (const strip of await page.locator(".area-strip").all()) expect(await strip.evaluate((el) => getComputedStyle(el).overflowY)).toBe("hidden");
  }
});

test("Graph: alle Linkarten aus sagt, was zu tun ist", async ({ page }) => {
  await open(page, "light");
  await go(page, "graph");
  await page.getByRole("switch", { name: /Only connected pages/ }).click();
  for (const kind of ["Sub-pages", "Mentions and links", "Relations"]) await page.getByRole("checkbox", { name: kind }).click();
  await expect(page.locator(".gx-empty")).toHaveText("All link types are off. Turn one on to see connected pages.");
});

test("Seite: Elternseite behält ihren Namen im Kopf, Erwähnungen beginnen an der Textkante", async ({ page }) => {
  const { page: first } = await open(page, "light");
  const child = await page.evaluate(async (parent) => {
    const c = (globalThis as unknown as { __based: { client: Client } }).__based.client;
    return /[0-9A-Fa-f]{8}-[0-9A-Fa-f-]{27}/.exec((await c.chatTool("create_page", { title: "Seating plan", markdown: "Keep two chairs.", parent })).text)![0];
  }, first);
  await go(page, "page-" + child);
  await expect(page.locator(".crumb-current")).toHaveText("Seating plan");
  const name = page.locator(".crumb-icon + .crumb-label");
  await expect(name).toBeVisible();
  expect(await name.evaluate((el) => el.clientWidth)).toBeGreaterThan(60);
  await go(page, "page-" + first);
  await expect(page.getByTestId("backlinks")).toBeVisible();
  for (const [width, height] of SIZES) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(150);
    const x = (sel: string) => page.locator(sel).first().evaluate((el) => el.getBoundingClientRect().x);
    expect(Math.abs(await x(".backlinks") - await x(".bx2-editor"))).toBeLessThanOrEqual(2);
  }
});

test("Home: die Vorschau einer Aufgabe hat höchstens eine Laufleiste", async ({ page }) => {
  await open(page, "light");
  await go(page, "home");
  await page.setViewportSize({ width: 900, height: 600 });
  await page.locator('.home-list [data-kind="due"]').first().click();
  await expect(page.getByTestId("home-preview-page")).toBeVisible();
  const inner = await page.getByTestId("home-preview-page").evaluate((el) => getComputedStyle(el).overflowY);
  expect(inner).toBe("visible");
});
