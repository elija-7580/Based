// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expectComposerRows } from "./composer-rows.js";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { fillWorkspace, type FullWorkspace } from "./full-workspace.js";
import { overflows } from "./layout-checks.js";
import { classicHome } from "./classic-home.js";

// Die laufende App soll aussehen wie die Vorschau der Designsprache v13, auch mit vielen Einträgen (Elijá, 24. 12. 2026).
// Jeder Test hält eine Abweichung fest, die beim Vergleich Bild für Bild aufgefallen ist.

const SIZES = [{ width: 1280, height: 820 }, { width: 900, height: 600 }, { width: 1728, height: 1000 }];
const box = async (l: Locator) => (await l.boundingBox())!;

async function full(page: Page): Promise<FullWorkspace> {
  await page.goto("/");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await page.waitForFunction(() => "__based" in globalThis);
  return fillWorkspace(page);
}

async function shoot(page: Page, name: string, browserName: string) {
  if (!process.env.BASED_SCREENSHOTS || browserName !== "chromium") return;
  await page.mouse.move(0, 0);
  for (const theme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: theme });
    for (const size of SIZES) {
      await page.setViewportSize(size);
      await page.waitForTimeout(250);
      await page.screenshot({ path: `test-results/screens/v13-full-${name}-${theme}-${size.width}.png` });
    }
  }
  await page.emulateMedia({ colorScheme: "light" });
  await page.setViewportSize(SIZES[0]!);
}

test("Voller Workspace: Home, Eingabefeld auf einer Kante mit dem Inhalt und ohne Technik-Zeile", async ({ page, browserName }) => {
  await classicHome(page);
  // „Show agent details“ bringt keine zweite Zeile ins Feld. Vor dem Füllen gesetzt: WebKit behält Daten beim Neuladen nur mit festem Profil
  await page.addInitScript(() => localStorage.setItem("based.appearance", JSON.stringify({ agentDetails: true })));
  await full(page);
  const dock = page.locator(".home-dock .composer-field"), projects = page.locator(".home-section-head").last();
  await expect(projects).toBeVisible();
  await expect(page.locator(".home-dock .details")).toHaveCount(0);
  for (const size of SIZES) {
    await page.setViewportSize(size);
    await expect.poll(async () => { const d = await box(dock), p = await box(projects); return Math.max(Math.abs(d.x - p.x), Math.abs(d.x + d.width - p.x - p.width)); }, { message: `${size.width}` }).toBeLessThanOrEqual(2);
    expect(await overflows(page), `${size.width}`).toEqual([]);
  }
  // Auch im kleinen Fenster steht ganz da, was man erlaubt; Deny und Allow rücken dafür unter den Text
  await page.setViewportSize(SIZES[1]!);
  const asks = page.locator(".home-needs :is(.based-approval-title, .based-approval-detail)");
  await expect(asks.first()).toBeVisible();
  expect(await asks.evaluateAll((els) => els.filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent))).toEqual([]);
  await shoot(page, "home", browserName);
});

test("Eingabefeld auf Home mit verbundenem Modell: Modell über der Aktionszeile, kurzer Name, Denkstufe nur mit „Show agent details“", async ({ page, context, browserName }) => {
  await context.route("https://home.example/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    const json = path.endsWith("/providers") ? { providers: [{ id: "chatgpt", ready: true, summary: "Test" }], model: { ready: true, ref: "chatgpt/auto", source: "plan" } }
      : path.endsWith("/pull") ? { records: [], deletions: [], next: 0, more: false } : path.endsWith("/push") ? { newer: [], deleted: [], seq: 0 }
      : path.endsWith("/accounts") ? { accounts: [] } : { seq: 0, oldestSeq: 0 };
    await route.fulfill({ json, headers: { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*" } });
  });
  await page.goto("/#prefs-sync");
  await page.getByLabel("Server URL").fill("https://home.example");
  await page.getByLabel("Token", { exact: true }).fill("token-for-test");
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  await expect(page.getByTestId("sync-settings-status")).toContainText(/synced/i);
  await page.goto("/#home");
  const field = page.locator(".home-dock .composer-field");
  const model = field.getByRole("group", { name: "Message context" }).getByTestId("home-planner").getByRole("button");
  await expect(model).toHaveText("Auto");
  await model.click();
  await page.getByRole("option", { name: /^ChatGPT · Standard/ }).click();
  await expect(model).toHaveText("ChatGPT");
  await expectComposerRows(field);
  await shoot(page, "composer", browserName);
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("navigation", { name: "Settings pages" }).getByRole("button", { name: "Appearance" }).click();
  await page.getByRole("switch", { name: "Show agent details" }).click();
  await page.getByRole("navigation", { name: "Settings pages" }).getByRole("button", { name: "Back" }).click();
  await expect(model).toHaveText("ChatGPT · Standard");
});

test("Voller Workspace: Eingang, der Kreis zeigt den Stand und nur die Entscheidung ist blau", async ({ page, browserName }) => {
  await full(page);
  await page.goto("/#notifications");
  const list = page.getByTestId("notifications-list"), detail = page.getByTestId("notifications-detail");
  await expect(list.locator('[data-kind="needsYou"] .status-circle[data-state="needs"]').first()).toBeVisible();
  await expect(list.locator('[data-kind="runFailed"] .status-circle[data-state="failed"]').first()).toBeVisible();
  await expect(list.locator('[data-kind="runFinished"] .status-circle')).toHaveCount(0);

  // Gescheitert, alle aus demselben Grund: eine Zeile, der Grund einmal, darunter die Aufgaben und „Retry all“. Keine Meldung zweimal.
  await expect(list.locator('[data-kind="runFailed"]')).toHaveCount(1);
  await expect(list.locator('[data-kind="runFailed"]')).toContainText(/\d tasks failed/);
  await list.locator('[data-kind="runFailed"]').click();
  const actions = detail.locator(".inbox-detail-actions").getByRole("button");
  await expect(actions).toHaveText([/^Retry all/, /^Mark done/]);
  expect(new Set(await actions.evaluateAll((all) => all.map((b) => Math.round(b.getBoundingClientRect().top)))).size).toBe(1);
  await expect(detail.locator('[data-variant="primary"]')).toHaveCount(0);
  await expect(detail).not.toContainText("subagent");

  // Gewählt heißt getönt; ein zweiter Rahmen um die Zeile kommt auch mit Tasten nicht dazu
  await page.keyboard.press("j");
  const picked = list.locator('[aria-selected="true"]');
  expect(await picked.evaluate((el) => { const s = getComputedStyle(el); return [s.boxShadow, s.outlineStyle]; })).toEqual(["none", "none"]);
  // Der Titel passt seine Höhe erst im Bild nach der neuen Breite an (ResizeObserver).
  for (const size of SIZES) { await page.setViewportSize(size); await expect.poll(() => overflows(page), { message: `${size.width}` }).toEqual([]); }
  await shoot(page, "inbox", browserName);
});

test("Voller Workspace: Aufgaben öffnen ruhig, Rahmen und Werkzeuge kommen mit der ersten Taste", async ({ page, browserName }) => {
  await full(page);
  await page.goto("/#tasks");
  const grid = page.getByTestId("tasks-tracker").getByRole("grid");
  await expect(grid).toBeFocused();
  const cell = grid.locator(".dbui-cell.active"), tools = grid.locator(".dbui-vrow[data-active] .dbui-row-tools-in");
  await expect(cell).toHaveCount(1);
  await page.mouse.move(0, 0);
  await expect(cell).toHaveCSS("box-shadow", "none");
  await expect(tools).toHaveCSS("opacity", "0");
  // Die leise Tönung geht über die ganze Zeile, auch über die stehende Namensspalte
  const soft = await page.evaluate(() => { const p = document.createElement("i"); p.style.color = "var(--surface-soft)"; document.body.append(p); const c = getComputedStyle(p).color; p.remove(); return c; });
  await expect(cell).toHaveCSS("background-color", soft);
  // Der Pfeil vor einer Gruppe zeigt sich beim Überfahren
  const head = grid.locator(".dbui-group-head").first(), arrow = head.locator(".dbui-group-toggle");
  await expect(arrow).toHaveCSS("opacity", "0");
  await head.hover();
  await expect(arrow).toHaveCSS("opacity", "1");
  await page.mouse.move(0, 0);
  // Neben „New task“ im Kopf steht kein zweiter blauer Knopf
  await expect(page.getByRole("button", { name: "New page templates" })).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  await expect(page.getByRole("button", { name: "Group", exact: true })).toHaveText("Grouped by status");
  // Der Titel passt seine Höhe erst im Bild nach der neuen Breite an (ResizeObserver).
  for (const size of SIZES) { await page.setViewportSize(size); await expect.poll(() => overflows(page), { message: `${size.width}` }).toEqual([]); }
  // Der Name bekommt den Platz, den leere Spalten nicht brauchen; Datum und Kopfzeilen bleiben ganz lesbar
  await page.setViewportSize(SIZES[2]!);
  const column = (name: string) => grid.getByRole("columnheader", { name });
  await expect.poll(async () => (await box(column("Name"))).width).toBeGreaterThan(420);
  // Neben der Spalte des Bereichs (24.12.2026) ist bei 1280 kein Platz übrig: dann kürzt der Name, die anderen Spalten bleiben ganz sichtbar
  const cut = async (name: string) => { const col = await box(column(name)), around = await box(grid); return col.x + col.width - around.x - around.width; };
  await page.setViewportSize(SIZES[0]!);
  await expect.poll(async () => (await box(column("Name"))).width).toBeGreaterThanOrEqual(200);
  await expect.poll(() => cut("Project")).toBeLessThanOrEqual(0);
  await page.setViewportSize(SIZES[1]!);
  await expect.poll(() => cut("Due")).toBeLessThanOrEqual(0);
  // Kein Datum ist abgeschnitten; das Jahr steht nur da, wo es weiter weg ist.
  const dates = grid.locator(".dbui-cell .dbui-data").filter({ hasText: /^[A-Z][a-z]{2} \d/ });
  await expect(dates.first()).toBeVisible();
  expect(await dates.evaluateAll((all) => all.filter((d) => d.getBoundingClientRect().right > d.closest(".dbui-cell")!.getBoundingClientRect().right || / 20\d\d$/.test(d.textContent!)).map((d) => d.textContent))).toEqual([]);
  await page.setViewportSize(SIZES[0]!);
  await shoot(page, "tasks", browserName);

  await page.keyboard.press("j");
  await expect(cell).not.toHaveCSS("box-shadow", "none");
  await expect(tools).toHaveCSS("opacity", "1");
  // zugeklappt bleibt der Pfeil stehen, sonst fände man die Gruppe nicht wieder
  await head.hover();
  await arrow.click();
  await page.mouse.move(0, 0);
  await expect(grid.locator('.dbui-group-head[aria-expanded="false"] .dbui-group-toggle')).toHaveCSS("opacity", "1");
});

test("Voller Workspace: Datenbank als ganze Seite, „New“ ist die eine Haupthandlung", async ({ page, browserName }) => {
  const { database, page: text } = await full(page);
  await page.goto("/#page-" + database);
  const add = page.locator(".shell-database.full .dbui-split").getByRole("button", { name: "New", exact: true });
  await expect(add).toBeVisible();
  const button = await page.evaluate(() => { const p = document.createElement("i"); p.style.color = "var(--button)"; document.body.append(p); const c = getComputedStyle(p).color; p.remove(); return c; });
  await expect(add).toHaveCSS("background-color", button);
  // Der Titel passt seine Höhe erst im Bild nach der neuen Breite an (ResizeObserver).
  for (const size of SIZES) { await page.setViewportSize(size); await expect.poll(() => overflows(page), { message: `${size.width}` }).toEqual([]); }
  await shoot(page, "database", browserName);

  await page.goto("/#page-" + text);
  await expect(page.getByRole("heading", { name: "Overview" })).toBeVisible();
  // Der Titel passt seine Höhe erst im Bild nach der neuen Breite an (ResizeObserver).
  for (const size of SIZES) { await page.setViewportSize(size); await expect.poll(() => overflows(page), { message: `${size.width}` }).toEqual([]); }
  await shoot(page, "page", browserName);
});
