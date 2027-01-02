// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test, type Page } from "@playwright/test";
import { areaMore } from "./area-more.js";
import { classicHome } from "./classic-home.js";

// This spec is about the classic Home; Daily Home has its own (daily-home.spec.ts).
test.beforeEach(({ context }) => classicHome(context));

// Elija 24.12.2026 (Test der Mac-App): (1) Die Antwort auf eine kurze Frage stand als dritter Reiter unter „Projects“.
// (2) „Home“ öffnete eine Seite, die er nie gewählt hatte. (3) Im Menü oben rechts ließ sich Home nicht wählen.
// (4) Die Zeitachse zeigte einzelne Läufe und Fragen ohne Projekt.

type Client = { command: (c: Record<string, unknown>) => Promise<unknown> };
const command = <T,>(page: Page, c: Record<string, unknown>) => page.evaluate((cmd) => (globalThis as unknown as { __based: { client: Client } }).__based.client.command(cmd), c) as Promise<T>;
const call = (page: Page, fn: "useRules", ...args: unknown[]) =>
  page.evaluate(([f, a]) => ((globalThis as unknown as { __basedTasks: Record<string, (...x: unknown[]) => void> }).__basedTasks[f as string]!)(...(a as unknown[])), [fn, args] as const);
const nav = (page: Page) => page.getByRole("navigation", { name: "Workspace" });
const stored = (page: Page, key: string) => page.evaluate((k) => JSON.parse(localStorage.getItem(k) ?? "null") as unknown, key);
const SIZES = [[1280, 820], [900, 600], [1728, 1000]] as const;

async function ready(page: Page) {
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
}

async function shots(page: Page, name: string) {
  await page.waitForTimeout(300); // Einblendungen zu Ende
  for (const theme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: theme });
    for (const [width, height] of SIZES) {
      await page.setViewportSize({ width, height });
      await page.screenshot({ path: `test-results/screens/${name}-${theme}-${width}.png` });
    }
  }
  await page.emulateMedia({ colorScheme: "light" });
  await page.setViewportSize({ width: 1280, height: 820 });
}

test("Home: die Anfrage steht als eigener Abschnitt über den Projekten, nicht als dritter Reiter", async ({ page }) => {
  await ready(page);
  await expect(page.getByTestId("home")).toBeVisible();
  await page.waitForFunction(() => "__basedTasks" in globalThis);
  const views = page.getByRole("radiogroup", { name: "Home view" }).getByRole("radio");
  await expect(views).toHaveText(["Overview", "Timeline"]);
  const field = page.getByLabel("Tell Based", { exact: true });
  await field.fill("Write a page about green tea");
  await field.press("Enter");
  const request = page.getByTestId("home-request-section");
  await expect(request.getByRole("heading", { name: "Your request" })).toBeVisible();
  await expect(request.getByTestId("home-task-card")).toContainText("Write a page about green tea");
  // Die Anfrage steht nicht noch einmal als Schritt unter „No project“.
  await expect(page.getByTestId("map-step")).toHaveCount(0);
  // Die Projekte bleiben darunter stehen, ihr Umschalter kennt weiter nur seine zwei Ansichten.
  await expect(views).toHaveText(["Overview", "Timeline"]);
  const top = (await request.boundingBox())!, projects = (await page.getByRole("heading", { name: "Projects", exact: true }).boundingBox())!;
  expect(top.y + top.height).toBeLessThanOrEqual(projects.y);
  for (const [width, height] of SIZES) {
    await page.setViewportSize({ width, height });
    const side = (await page.locator(".home-side").boundingBox())!, box = (await request.boundingBox())!;
    expect(box.x, `${width}×${height}`).toBeGreaterThanOrEqual(side.x - 1);
    expect(box.x + box.width, `${width}×${height}`).toBeLessThanOrEqual(side.x + side.width + 1);
  }
  await shots(page, "home-request-section");
  // Beantwortet und weggelegt: der Abschnitt verschwindet.
  await call(page, "useRules", 0);
  await expect(request.getByTestId("home-task-card")).toHaveAttribute("data-phase", "done", { timeout: 10_000 });
  await request.getByRole("button", { name: "Put card away" }).click();
  await expect(request).toHaveCount(0);
});

test("Zeitachse auf Home zeigt Projekte, keine einzelnen Anfragen ohne Projekt", async ({ page }) => {
  await ready(page);
  await page.waitForFunction(() => "__basedTasks" in globalThis);
  await call(page, "useRules", 0);
  const field = page.getByLabel("Tell Based", { exact: true });
  await field.fill("Write a page about green tea");
  await field.press("Enter");
  await expect(page.getByTestId("home-task-card")).toHaveAttribute("data-phase", "done", { timeout: 10_000 });
  await page.getByTestId("home-task-card").getByRole("button", { name: "Put card away" }).click();
  // Im Baum steht die Anfrage unter „No project“ …
  await expect(page.getByTestId("home-project").filter({ hasText: "No project" })).toBeVisible();
  // … auf der Zeitachse nicht.
  await page.getByRole("radio", { name: "Timeline" }).click();
  await expect(page.locator(".axis")).toBeVisible();
  await expect(page.getByTestId("axis-step")).toHaveCount(0);
  await expect(page.locator(".axis")).not.toContainText("No project");
  await expect(page.locator(".axis-none")).toBeVisible();
});

test("Home wählen im Menü oben rechts: auf der Seite und in der Übersicht", async ({ page }) => {
  await ready(page);
  const id = await command<string>(page, { op: "createPage", title: "My start" });
  await command<string>(page, { op: "createPage", title: "Other notes" });
  await nav(page).getByRole("button", { name: "Library" }).click();
  await nav(page).getByRole("treeitem", { name: "My start" }).click();
  await page.getByRole("button", { name: "Page menu" }).click();
  await page.getByRole("menuitem", { name: "Set as Home" }).click();
  expect(await stored(page, "based.startPage")).toBe(id);
  await nav(page).getByRole("button", { name: "Home" }).click();
  await expect(page).toHaveURL(new RegExp(`#page-${id}`));
  await page.getByRole("button", { name: "Page menu" }).click();
  await expect(page.getByRole("menuitem", { name: "Set as Home" })).toHaveCount(0);
  await page.getByRole("menuitem", { name: "Use Today as Home" }).click();
  expect(await stored(page, "based.startPage")).toBeNull();

  // In der Übersicht: „More“ → „Choose Home page…“ sucht über alle Seiten.
  await nav(page).getByRole("button", { name: "Home" }).click();
  await expect(page.getByTestId("home")).toBeVisible();
  await areaMore(page);
  await expect(page.getByRole("menuitem", { name: /Choose Home page/ })).toBeVisible();
  await shots(page, "home-choose-menu");
  await page.getByRole("menuitem", { name: /Choose Home page/ }).click();
  const picker = page.getByTestId("page-picker");
  await expect(picker.getByText("My start", { exact: true })).toBeVisible();
  await expect(picker.getByText("Other notes", { exact: true })).toBeVisible();
  await picker.getByRole("searchbox").fill("my st");
  await expect(picker.getByText("Other notes", { exact: true })).toHaveCount(0);
  await shots(page, "home-choose-dialog");
  await picker.getByText("My start", { exact: true }).click();
  expect(await stored(page, "based.startPage")).toBe(id);
  await expect(page.getByTestId("home-toast")).toContainText("Home opens “My start”");
  await page.getByTestId("home-toast").getByRole("button", { name: "Undo" }).click();
  await expect.poll(() => stored(page, "based.startPage")).toBeNull();
  // Wie überall: ⇧⌘Z wählt sie wieder, ⌘Z nimmt die Wahl zurück, auch ohne den Hinweis.
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect.poll(() => stored(page, "based.startPage")).toBe(id);
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => stored(page, "based.startPage")).toBeNull();
});

test("ohne AI: die automatisch besetzte Home-Seite überschreibt die gewählte nicht", async ({ page }) => {
  // Die gewählte Seite fehlt in diesem Workspace (noch nicht geladen, anderer Workspace).
  await page.addInitScript(() => {
    if (localStorage.getItem("based.ai") !== null) return;
    localStorage.setItem("based.ai", "false");
    localStorage.setItem("based.startPage", JSON.stringify("missing-page"));
    localStorage.setItem("based.startPage.decided", "true");
  });
  await ready(page);
  await nav(page).getByRole("button", { name: "Home" }).click();
  await expect(page.getByLabel("Page title")).toHaveValue("Welcome to Based");
  expect(await stored(page, "based.startPage")).toBe("missing-page");
  expect(await stored(page, "based.startPage.auto")).not.toBeNull();
  // Mit AI gilt die automatische Seite nicht als Wahl: Home ist die Übersicht.
  await page.evaluate(() => localStorage.setItem("based.ai.enabled", "true"));
  await page.goto("/#home");
  await page.reload();
  await expect(page.getByTestId("home")).toBeVisible();
  await expect(page.getByTestId("sidebar-dashboard")).toHaveCount(0);
});

test("Zeitachse blättert wochenweise und findet mit „Today“ zurück", async ({ page }) => {
  await ready(page);
  await page.waitForFunction(() => "__basedTasks" in globalThis);
  // Ohne Arbeit gibt es keine Achse: eine erledigte Anfrage genügt.
  await call(page, "useRules", 0);
  const field = page.getByLabel("Tell Based", { exact: true });
  await field.fill("Write a page about green tea");
  await field.press("Enter");
  await expect(page.getByTestId("home-task-card")).toHaveAttribute("data-phase", "done", { timeout: 10_000 });
  await page.getByTestId("home-task-card").getByRole("button", { name: "Put card away" }).click();
  await page.getByRole("radio", { name: "Timeline" }).click();
  const axis = page.getByTestId("home-axis"), range = page.getByTestId("axis-range");
  const first = await range.textContent();
  await expect(axis.locator(".axis-now")).toHaveCount(1);
  await expect(axis.getByRole("button", { name: "Today" })).toHaveCount(0);
  await axis.getByRole("button", { name: "Later" }).click();
  await expect(range).not.toHaveText(first!);
  await expect(axis.locator(".axis-now")).toHaveCount(0);
  await shots(page, "home-timeline-later");
  await axis.getByRole("button", { name: "Earlier" }).click();
  await expect(range).toHaveText(first!);
  await axis.getByRole("button", { name: "Earlier" }).click();
  await axis.getByRole("button", { name: "Today" }).click();
  await expect(range).toHaveText(first!);
  await expect(axis.locator(".axis-now")).toHaveCount(1);
});

test("Overview mit „Jump back in“: keine Bildlaufleiste, Schnellstart-Knöpfe nur im leeren Workspace", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("based.layout.v1", JSON.stringify({ recent: true, lastMeeting: false })));
  await ready(page);
  const notes = page.getByTestId("home-notes");
  await expect(notes.getByRole("button", { name: "New page", exact: true })).toBeVisible();
  for (let i = 0; i < 6; i++) {
    const id = await command<string>(page, { op: "createPage", title: `Sample page number ${i} with a long name` });
    await page.goto("/#page-" + id);
    await expect(page.getByTestId("block-editor")).toBeVisible();
  }
  await page.goto("/#home");
  const recent = page.getByTestId("home-recent");
  // Fünf Karten, im schmalen Fenster weniger; keine wird zum Schieben
  await expect(recent.locator("button")).toHaveCount(5);
  await expect(notes.getByRole("heading", { name: "Jump back in" })).toBeVisible();
  await expect(notes.getByRole("button", { name: "New page", exact: true })).toHaveCount(0);
  await expect(notes.getByRole("button", { name: "Import from Notion" })).toHaveCount(0);
  for (const [width, height] of SIZES) {
    await page.setViewportSize({ width, height });
    expect(await recent.evaluate((el) => el.scrollWidth - el.clientWidth), `${width}×${height}`).toBeLessThanOrEqual(1);
  }
  await shots(page, "home-recent-pages");
});
