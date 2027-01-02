// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test, type Locator, type Page } from "@playwright/test";
import { ready } from "./crawl-tools.js";
import { fillWorkspace } from "./full-workspace.js";
import { test as stored } from "./replay/fixture.js";
import { classicHome } from "./classic-home.js";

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
  await expect(page.locator(".team-tile").first()).toContainText(/16\s*\d+ open/);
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

// Zweiter Durchgang (Elijá, 25. 12. 2026, 20 Befunde). Die Nummern sind die der Liste.
stored("1, 3, 10: Freigabe zeigt Seite, Ort und Anfang; Home und Eingang zählen gleich", async ({ page }) => {
  await classicHome(page);
  await open(page, "dark");
  await page.reload();
  await ready(page);
  await expect(page.getByTestId("home-summary")).toContainText("4 need you");
  await go(page, "notifications");
  await expect(page.getByRole("radio", { name: /Needs you/ })).toHaveText(/4/);
  await expect(page.getByTestId("notifications-list").getByRole("option").filter({ hasText: "to the Trash" }).first()).toContainText("Plan the garden party");
  await go(page, "team");
  await page.getByTestId("team-work").getByRole("option").first().click();
  const asked = page.getByTestId("approval-page").first();
  await expect(asked).toContainText("Plan the garden party: guest list, music, chairs and what to do when it rains");
  await expect(asked).toContainText("Top level");
  await expect(asked).toContainText("The garden opens in May.");
  const preview = await page.locator(".agents-preview").evaluate((el) => el.getBoundingClientRect().width);
  expect(preview).toBeGreaterThanOrEqual(360);
  // Die Titel der Aufgaben bleiben daneben lesbar.
  expect(await page.locator(".agents-tasks").evaluate((el) => el.getBoundingClientRect().width)).toBeGreaterThanOrEqual(360);
});

test("4, 13: leere Suche lässt sich leeren, was nicht passt, steht unter „More views“", async ({ page }) => {
  await open(page, "light");
  await page.setViewportSize({ width: 900, height: 600 });
  await go(page, "tasks");
  const tracker = page.getByTestId("tasks-tracker");
  const more = tracker.getByRole("button", { name: /^More views/ });
  await expect(more).toBeVisible();
  const tabs = tracker.getByRole("tab");
  const shown = await tabs.count();
  await more.click();
  const items = page.getByRole("menu", { name: "More views" }).getByRole("menuitem");
  expect(shown + await items.count()).toBe(5);
  const name = (await items.last().innerText()).trim();
  await items.last().click();
  await expect(tracker.getByRole("tab", { name, exact: true })).toHaveAttribute("aria-selected", "true");
  await tabs.first().click();
  await tracker.getByRole("button", { name: "Search", exact: true }).click();
  const field = tracker.getByRole("searchbox", { name: "Search this view" });
  await field.fill("zzqq");
  await tracker.getByRole("button", { name: "Clear search" }).last().click();
  await expect(field).toHaveValue("");
  await expect(field).toBeFocused();
  await expect(tracker).not.toContainText("No tasks match");
});

test("6, 7: Sprachnotiz ist die Hauptaktion, Benachrichtigungen haben eine eigene Seite", async ({ page }) => {
  await open(page, "light");
  await go(page, "voice-notes");
  // Ohne Aufnahme im Browser (WebKit der CI) ist das Importieren die Hauptaktion.
  await expect(page.getByRole("button", { name: /^(Record a voice note|Import a recording)$/ }).first()).toBeVisible();
  await expect(page.getByRole("button", { name: "New meeting" })).toHaveCount(0);
  await go(page, "prefs-notifications");
  await expect(page.getByRole("checkbox", { name: "Approvals and questions" })).toBeChecked();
  await expect(page.getByRole("checkbox", { name: "Desktop notifications" })).toBeVisible();
});

stored("8, 9: das ruhige Eingabefeld verdeckt keine Entscheidung, Knöpfe stehen bei ihrer Bitte", async ({ page }) => {
  await open(page, "light");
  await page.reload();
  await ready(page);
  await page.setViewportSize({ width: 900, height: 600 });
  const allow = page.getByTestId("home-group").getByRole("button", { name: /^Allow/ }).first();
  await expect(allow).toBeInViewport({ ratio: 1 });
  const dock = page.locator(".home-dock");
  expect((await allow.boundingBox())!.y + (await allow.boundingBox())!.height).toBeLessThanOrEqual((await dock.boundingBox())!.y);
  expect((await dock.boundingBox())!.height).toBeLessThanOrEqual(64);
  await page.setViewportSize({ width: 1728, height: 1000 });
  // Daily Home: Zeile, Trennlinie und Knöpfe enden gemeinsam an der Kante der Spalte, nur der Text behält seine Lesebreite.
  const request = page.getByTestId("home-group").locator(".based-approval").first();
  const right = async (of: Locator) => { const box = (await of.boundingBox())!; return box.x + box.width; };
  const needs = page.locator(".home-needs");
  await expect.poll(async () => Math.abs(await right(request) - await right(needs))).toBeLessThanOrEqual(1);
  await expect.poll(async () => await right(needs) - await right(request.locator(".based-approval-actions button").last())).toBeLessThanOrEqual(16);
  await expect.poll(async () => (await request.locator(".based-approval-details").boundingBox())!.width).toBeLessThanOrEqual(46 * 16);
});

test("11, 12: Woche schneidet keinen Tag ab, Runs rollt im schmalen Fenster nur nach unten", async ({ page }) => {
  await open(page, "light");
  await page.setViewportSize({ width: 900, height: 600 });
  await go(page, "calendar");
  // Seit 26.12.2026 (Astra, Befund 44 der Mac-App): schmal stehen drei lesbare Tage da statt sieben mit je einem Buchstaben.
  await expect(page.locator(".cal-day")).toHaveCount(3);
  await expect(page.getByRole("button", { name: "Next 3 days" })).toBeVisible();
  await expect(page.locator(".cal-day").last()).toBeInViewport({ ratio: 1 });
  // Wochentag und Tag stehen ganz da; den Monat nennt die Überschrift.
  expect(await page.locator(".cal-day button, .cal-day button *").evaluateAll((els) => els.filter((el) => el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflowX !== "visible").length)).toBe(0);
  await go(page, "team-runs");
  const runs = page.getByTestId("team-runs-database").or(page.locator(".shell-database")).first();
  await expect(runs.getByRole("listitem").first()).toBeVisible();
  const wide = await page.locator(".content[data-fill=runs]").evaluate((root) => [root, ...root.querySelectorAll<HTMLElement>("*")]
    .filter((el) => /auto|scroll/.test(getComputedStyle(el).overflowX) && el.scrollWidth > el.clientWidth + 1 && !el.matches(".dbui-contents, .area-strip, .area-strip *")).map((el) => el.className));
  expect(wide).toEqual([]);
});

test("14, 17, 18: nächste Schritte ganz, Prozent mit Nenner, ein Umschalter bei People", async ({ page }) => {
  await open(page, "dark");
  await go(page, "team-analytics");
  await expect(page.locator(".team-tile").nth(1)).toContainText(/4 of \d+\s*\d+ %/);
  for (const [width, height] of SIZES) {
    await page.setViewportSize({ width, height });
    expect(await page.locator(".team-tile dd").evaluateAll((els) => els.filter((el) => el.scrollWidth > el.clientWidth + 1).length)).toBe(0);
  }
  await page.setViewportSize({ width: 900, height: 600 });
  await go(page, "customers");
  await expect(page.getByTestId("customers-screen")).toBeVisible();
  await expect(page.locator("main").getByRole("radio", { name: "People", exact: true }).or(page.locator("main").getByRole("tab", { name: "People", exact: true }))).toHaveCount(1);
});

test("15: Eingang ohne Auswahl breit, mit Auswahl teilbar und gemerkt", async ({ page }) => {
  await open(page, "light");
  await page.setViewportSize({ width: 1728, height: 1000 });
  await go(page, "notifications");
  const list = page.getByTestId("notifications-list");
  await expect(list.getByRole("option").first()).toBeVisible();
  await expect(page.getByTestId("notifications-preview")).toBeHidden();
  expect((await list.boundingBox())!.width).toBeGreaterThan(900);
  await list.getByRole("option").first().click();
  const divider = page.getByRole("separator", { name: "Resize list and preview" });
  await expect(divider).toBeVisible();
  const [l, d, p] = [(await list.boundingBox())!, (await divider.boundingBox())!, (await page.getByTestId("notifications-preview").boundingBox())!];
  expect(d.x).toBeGreaterThanOrEqual(l.x + l.width - 1);
  expect(p.x).toBeGreaterThanOrEqual(d.x + d.width - 1);
  await divider.focus();
  await page.keyboard.press("ArrowRight");
  await expect(divider).toHaveAttribute("aria-valuenow", "45");
  await go(page, "tasks");
  await expect(list).toHaveCount(0);
  await go(page, "notifications");
  await list.getByRole("option").first().click();
  await expect(divider).toHaveAttribute("aria-valuenow", "45");
});

stored("15: Doppelklick öffnet die Meldung, auch wenn die Vorschau unter dem Zeiger aufgeht", async ({ page }) => {
  await open(page, "light");
  await page.reload();
  await ready(page);
  await page.setViewportSize({ width: 1728, height: 1000 });
  await go(page, "notifications");
  const row = page.getByTestId("notifications-list").getByRole("option").filter({ hasText: "to the Trash" }).first();
  const box = (await row.boundingBox())!;
  await page.mouse.dblclick(box.x + box.width * 0.75, box.y + box.height / 2);
  await expect(page).not.toHaveURL(/#notifications$/);
});

test("19: ohne Modell steht die Einrichtung einmal, am Eingabefeld", async ({ page }) => {
  await open(page, "dark");
  await page.setViewportSize({ width: 900, height: 600 });
  await go(page, "chat");
  await expect(page.getByRole("button", { name: "Set up a model" })).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Set up a model" })).toBeInViewport({ ratio: 1 });
});
