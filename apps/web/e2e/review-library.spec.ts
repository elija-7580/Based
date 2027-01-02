// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Durchsicht vom 25.12.2026, Teil Library, People, Drive, Papierkorb, Verbindungen und Einstellungen.
import { expect, test, type Page } from "@playwright/test";
import { areaMore } from "./area-more.js";

type Hooks = { __based: { client: { command(c: unknown): Promise<unknown>; customers(c: unknown): Promise<unknown> } } };
const command = <T,>(page: Page, c: unknown) => page.evaluate((q) => (globalThis as unknown as Hooks).__based.client.command(q), c) as Promise<T>;
const customers = (page: Page, c: unknown) => page.evaluate((q) => (globalThis as unknown as Hooks).__based.client.customers(q), c);
const library = async (page: Page) => {
  await page.goto("/#library");
  await expect(page.getByTestId("library")).toHaveAttribute("data-loaded", "", { timeout: 20_000 });
  return page.getByTestId("library");
};
const search = (page: Page) => page.getByRole("searchbox", { name: "Search the library" });
/** Woanders hin und zurück, ohne Neuladen. */
const leaveAndReturn = async (page: Page, hash: string) => {
  await page.evaluate(() => { location.hash = "#trash"; });
  await expect(page.getByTestId("area-topbar")).toContainText("Trash");
  await page.evaluate((h) => { location.hash = h; }, hash);
};

test("Library: Suche, Filter und Sortierung bleiben beim Öffnen und Zurück; gleiche Titel zählen in der Liste, die man sieht", async ({ page }) => {
  const lib = await library(page);
  for (const title of ["Bake bread", "Bake bread", "Bake a cake", "Water plants", "Water plants"]) await command(page, { op: "createPage", title });
  await search(page).fill("Bake");
  await expect(lib.getByRole("listitem")).toHaveCount(3);
  await lib.getByRole("button", { name: /^Sort:/ }).click();
  await page.getByRole("menuitem", { name: "Title", exact: true }).click();
  await areaMore(page, /^Find same titles/);
  await expect(lib.getByRole("listitem")).toHaveCount(2);

  await lib.getByRole("button", { name: "Bake bread", exact: true }).first().click();
  await expect(page.getByTestId("library")).toHaveCount(0);
  await page.goBack();
  await expect(search(page)).toHaveValue("Bake");
  await expect(lib.getByRole("listitem")).toHaveCount(2);
  await expect(lib.getByRole("button", { name: "Sort: Title" })).toBeVisible();
});

test("Library: die Meldung im Kopf verschwindet, wenn man den Schritt zurücknimmt", async ({ page }) => {
  const lib = await library(page);
  await command(page, { op: "createPage", title: "Old list" });
  const row = lib.getByRole("listitem", { name: "Old list" });
  await row.getByRole("checkbox").check({ force: true });
  await page.getByRole("button", { name: "Move to Trash" }).click();
  await expect(row).toHaveCount(0);
  const notice = page.getByTestId("area-topbar").getByText(/Moved 1 item to Trash/);
  await expect(notice.first()).toBeVisible();
  await page.keyboard.press("ControlOrMeta+z");
  await expect(row).toBeVisible();
  await expect(notice).toHaveCount(0);
});

test("Library: ohne Spalte „Location“ steht die Herkunft am Namen, und die Leiste braucht höchstens zwei Zeilen", async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 600 });
  const lib = await library(page);
  const parent = await command<string>(page, { op: "createPage", title: "Kitchen" });
  await command(page, { op: "createPage", title: "Bake bread", parent });
  const row = lib.getByRole("listitem", { name: "Bake bread" });
  await expect(row.locator(".lib-from")).toHaveText("Kitchen");
  await expect(row.locator(".lib-from")).toBeVisible();
  await expect(row.getByRole("button", { name: "Bake bread", exact: true })).toHaveAccessibleDescription("Bake bread (in Kitchen)");
  // Zeilen der Leiste: Mitten der Bedienelemente, die weiter als eine halbe Zeile auseinander liegen.
  const lines = () => lib.locator(".lib-switch").evaluate((el) => [...el.querySelectorAll<HTMLElement>("button, .lib-search")].filter((b) => b.offsetParent && b.offsetHeight > 20)
    .map((b) => { const r = b.getBoundingClientRect(); return r.top + r.height / 2; }).sort((a, b) => a - b).reduce((n, y, i, all) => n + (i === 0 || y - all[i - 1]! > 16 ? 1 : 0), 0));
  expect(await lines()).toBe(2);
  await page.setViewportSize({ width: 1280, height: 820 });
  expect(await lines()).toBeLessThanOrEqual(2);
});

test("People: der Zähler folgt dem Archiv, der Name wird nicht gekürzt, solange Platz ist", async ({ page }) => {
  await library(page);
  const name = "Mara Lindenbaum-Oberhausen";
  await customers(page, { op: "createContact", name, email: "mara.lindenbaum-oberhausen@hafenbetriebe.example" });
  const tom = await customers(page, { op: "createContact", name: "Tom Brook", email: "tom@brook.example" }) as { id: string };
  await page.goto("/#customers");
  const head = page.getByTestId("area-topbar");
  await expect(head).toContainText("2 people");
  for (const width of [1280, 900]) {
    await page.setViewportSize({ width, height: 820 });
    const el = page.locator(".cust-name strong", { hasText: name });
    await expect(el).toBeVisible();
    expect(await el.evaluate((e) => { const p = e.closest(".cust-name")!; return p.scrollWidth <= p.clientWidth && e.scrollWidth <= e.clientWidth; }), String(width)).toBe(true);
  }
  await customers(page, { op: "update", id: tom.id, patch: { archived: true } });
  await expect(head).toContainText("1 person");
  await areaMore(page, /^Show archived people/);
  await expect(head).toContainText("1 archived person");
  await leaveAndReturn(page, "#customers");
  await expect(page.getByRole("button", { name: "Show: Archived" })).toBeVisible();
});

test("Neue Seite: unberührt verlassen räumt sie weg, Zurück holt sie wieder; mit Titel bleibt sie", async ({ page }) => {
  const lib = await library(page);
  const before = await lib.getByRole("listitem").count();
  const make = async () => {
    await page.evaluate(() => { location.hash = "#library"; });
    await page.getByTestId("area-topbar").getByRole("button", { name: /^New page/ }).click();
    await expect(page.getByLabel("Page title")).toBeFocused();
  };
  await make();
  const url = page.url();
  await page.evaluate(() => { location.hash = "#library"; });
  await expect(lib.getByRole("listitem")).toHaveCount(before, { timeout: 8000 });
  await page.goBack();
  await expect(page).toHaveURL(url);
  await expect(page.getByLabel("Page title")).toBeVisible();
  // Zurückgeholt heißt wirklich zurück: sie liegt nicht mehr im Papierkorb, und wer sie zurückholt, behält sie.
  await page.evaluate(() => { location.hash = "#library"; });
  await expect(lib.getByRole("listitem")).toHaveCount(before + 1);

  await make();
  await page.keyboard.type("Plan");
  await page.evaluate(() => { location.hash = "#library"; });
  await page.waitForTimeout(3000);
  await expect(lib.getByRole("listitem", { name: "Plan" })).toBeVisible();
});

test("Papierkorb: „Empty Trash“ sieht aus wie in den Einstellungen", async ({ page }) => {
  await library(page);
  const id = await command<string>(page, { op: "createPage", title: "Old list" });
  await command(page, { op: "trash", ids: [id] });
  await page.goto("/#trash");
  const color = (name: string) => page.getByRole("button", { name, exact: true }).evaluate((e) => getComputedStyle(e).color);
  const here = await color("Empty Trash");
  await page.goto("/#prefs-workspace");
  expect(await color("Empty Trash…")).toBe(here);
});

test("Neu laden gilt nicht als unerwartetes Ende", async ({ page }) => {
  await page.goto("/#prefs-diagnostics");
  await expect(page.getByTestId("settings-section-diagnostics-details")).toBeVisible();
  for (let i = 0; i < 2; i++) {
    await page.reload();
    await expect(page.getByTestId("settings-section-diagnostics-details")).toBeVisible();
    await expect(page.getByTestId("diagnostics-last-session")).toHaveCount(0);
  }
});

test("Einstellungen: „Import“ landet auf dem Knopf, „MCP“ und „Language“ führen dorthin, wo sie versprechen", async ({ page }) => {
  await page.goto("/#prefs-appearance");
  const field = page.getByRole("searchbox", { name: "Search settings" });
  const results = page.getByTestId("settings-results").getByRole("button");
  await field.fill("import");
  await results.filter({ hasText: "Import" }).first().click();
  await expect(page.getByRole("button", { name: "Import…" })).toBeFocused();
  await field.fill("connected apps");
  await expect(results.first()).toBeVisible();
  await expect(page.getByTestId("settings-results")).toContainText("Based MCP");
  await field.fill("first day of");
  await expect(results.first()).toContainText("First day of week");
  await expect(results.first()).not.toContainText("Page");
});

test("Connections: das Formular bekommt den Fokus und gibt ihn zurück; die Einrichtung übersteht das Neuladen", async ({ page }) => {
  await page.goto("/#connections");
  const connect = page.getByRole("button", { name: "Connect Google Workspace tools" });
  await connect.scrollIntoViewIfNeeded();
  await connect.click();
  const form = page.getByTestId("connection-dialog");
  await expect.poll(() => form.evaluate((f) => f.contains(document.activeElement))).toBe(true);
  await form.getByRole("button", { name: "Cancel" }).click();
  await expect(connect).toBeFocused();

  await page.goto("/#connections/setup");
  const setup = page.getByTestId("connections-setup");
  await setup.getByRole("button", { name: /^(Skip|Next)$/ }).click();
  await expect(setup).toContainText("Calendar · 2 of");
  await page.reload();
  await expect(setup).toContainText("Calendar · 2 of");
});

test("Drive und Projekte: die Suche steht nach Weg und Zurück noch da", async ({ page }) => {
  await library(page);
  await page.evaluate(() => (globalThis as unknown as { __based: { client: { agents(a: unknown): Promise<unknown> } } }).__based.client.agents({ op: "createProject", name: "Garden" }));
  // Ohne Inhalt hat Drive keine Suche: es gäbe nichts zu finden.
  await page.evaluate(() => (globalThis as unknown as { __based: { client: { drive(a: unknown): Promise<unknown> } } }).__based.client.drive({ op: "createFolder", name: "Garden" }));
  for (const [hash, name] of [["#drive", "Search Drive"], ["#team-projects", "Find projects"]] as const) {
    await page.evaluate((h) => { location.hash = h; }, hash);
    const field = page.getByRole("searchbox", { name });
    await field.fill("gar");
    await leaveAndReturn(page, hash);
    await expect(field, hash).toHaveValue("gar");
  }
});

test("Ein leerer Bereich bietet das Anlegen einmal an: in der Mitte statt im Kopf, mit derselben Taste", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await library(page);
  const head = page.getByTestId("area-topbar").locator("[data-area-actions]");
  const areas = [
    { hash: "#customers-companies", empty: "customers-empty", label: "New company" },
    { hash: "#customers-pipelines", empty: "customers-empty", label: "New pipeline" },
    { hash: "#drive", empty: "drive-empty", label: "Upload files" },
  ];
  // Schon hier: Direkt vor dem Tastendruck hört der Browser noch nicht zu, und die Dateiauswahl ginge unbemerkt auf.
  const chooser = page.waitForEvent("filechooser");
  for (const { hash, empty, label } of areas) {
    await page.evaluate((h) => { location.hash = h; }, hash);
    await expect(page.getByTestId(empty).getByRole("button", { name: new RegExp("^" + label) }), hash).toBeVisible();
    await expect(head.getByRole("button", { name: new RegExp("^" + label) }), hash).toHaveCount(0);
  }
  await page.keyboard.press("n");
  await chooser;
  await page.evaluate(() => { location.hash = "#customers-companies"; });
  await expect(page.getByTestId("customers-empty")).toBeVisible();
  await page.keyboard.press("n");
  await expect(page.getByRole("textbox", { name: /^(Company|Name)/ }).first()).toBeVisible();
  await page.keyboard.press("Escape");
  // Mit dem ersten Eintrag zieht der Knopf in den Kopf.
  await customers(page, { op: "createCompany", name: "Northwind" });
  await expect(head.getByRole("button", { name: /^New company/ })).toBeVisible();
});

test("Ohne Spalte führen dieselben Reiter durch Pages, People und Drive", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await library(page);
  for (const [hash, label] of [["#customers", "People"], ["#drive", "Drive"]] as const) {
    await page.evaluate((h) => { location.hash = h; }, hash);
    const tabs = page.getByLabel("Library view");
    await expect(tabs, hash).toHaveCount(1);
    await expect(tabs.getByText(label, { exact: true }), hash).toBeVisible();
  }
});
