// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Projekt löschen (26.12.2026): im Projektchat genügt „delete the project“, es kommt genau eine Rückfrage mit dem Knopf;
// von Hand geht es auf Home, in der Projektliste und auf der Projektseite; aus dem Papierkorb kommt alles zurück.
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { classicHome } from "./classic-home.js";

// The project rows on Home belong to the classic Home.
test.beforeEach(({ context }) => classicHome(context));

const screens = fileURLToPath(new URL("../test-results/screens", import.meta.url));
type Hooks = { __based: { client: { agents(a: unknown): Promise<unknown>; command(c: unknown): Promise<unknown> } }; __basedTasks: { useRules(ms?: number): void } };
const agents = <T,>(page: Page, action: unknown) => page.evaluate((a) => (globalThis as unknown as Hooks).__based.client.agents(a), action) as Promise<T>;
const names = async (page: Page) => (await agents<{ name: string }[]>(page, { op: "projects" })).map((p) => p.name).sort();

/** Zwei Projekte; „Garden“ hat eine Seite und eine Routine. */
async function seed(page: Page): Promise<string> {
  await page.goto("/#home");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await page.waitForFunction(() => "__basedTasks" in globalThis);
  await page.evaluate(() => (globalThis as unknown as Hooks).__basedTasks.useRules(0));
  const { id } = await agents<{ id: string }>(page, { op: "createProject", name: "Garden", goal: "Plant the beds by spring" });
  await agents(page, { op: "createProject", name: "Kitchen" });
  await agents(page, { op: "ensureProjectPage", id });
  await agents(page, { op: "createSchedule", name: "Water the beds", when: "daily 08:00", prompt: "Check the weather", projectID: id });
  return id;
}

/** Wechselt den Bereich ohne Neuladen: `goto` auf dieselbe Adresse lädt in WebKit neu, und dort hält ein Testprofil nichts. */
const go = (page: Page, hash: string) => page.evaluate((h) => { location.hash = h; }, hash);

const confirm = (page: Page) => page.getByRole("alertdialog", { name: "Delete the project “Garden”?" });

test("Projektchat: „delete the project“ fragt einmal, auch beim zweiten Mal, löscht und holt zurück", async ({ page }) => {
  const id = await seed(page);
  await go(page, "chat-project/" + id);
  const input = page.getByLabel("Ask the main agent", { exact: true }), thread = page.getByTestId("project-thread");
  await input.fill("delete the project");
  await input.press("Enter");
  await expect(thread).toContainText("Delete the project “Garden”?");
  await expect(thread).toContainText("It moves to the Trash with its page. You can restore it from there.");
  await expect(thread).toContainText("1 routine pauses and stays paused after a restore.");
  await expect(thread.getByRole("button", { name: "File as note" })).toHaveCount(0);

  await input.fill("Delete the project.");
  await input.press("Enter");
  await expect(input).toHaveValue("");
  await expect(thread.getByRole("article")).toHaveCount(1);

  await thread.getByRole("button", { name: "Keep project" }).click();
  await expect(thread).toContainText("Kept “Garden”");
  expect(await names(page)).toEqual(["Garden", "Kitchen"]);

  await input.fill("delete the project");
  await input.press("Enter");
  await thread.getByRole("button", { name: "Delete project" }).click();
  await expect(thread).toContainText("“Garden” is in the Trash.");
  expect(await names(page)).toEqual(["Kitchen"]);
  await thread.getByRole("button", { name: "Restore project" }).click();
  await expect(thread).toContainText("Moved “Garden” to the Trash");
  await expect(input).toBeEnabled();
  expect(await names(page)).toEqual(["Garden", "Kitchen"]);
});

test("Von Hand: Home, Projektliste und Projektseite; Undo, Papierkorb, endgültig", async ({ page }) => {
  const id = await seed(page);
  // Home: Menü der Zeile; Abbrechen lässt alles stehen
  const row = page.getByTestId("home-project").filter({ hasText: "Garden" });
  await row.hover();
  await row.getByRole("button", { name: "More for Garden" }).click();
  await page.getByRole("menuitem", { name: "Delete project…" }).click();
  await expect(confirm(page)).toContainText("Finished runs stay in Runs.");
  await confirm(page).getByRole("button", { name: "Cancel" }).click();
  await expect(row).toBeVisible();
  await row.hover();
  await row.getByRole("button", { name: "More for Garden" }).click();
  await page.getByRole("menuitem", { name: "Delete project…" }).click();
  await confirm(page).getByRole("button", { name: "Delete project" }).click();
  await expect(row).toHaveCount(0);
  // „Undo“ im Hinweis holt es samt laufender Routine zurück
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(row).toBeVisible();
  expect((await agents<{ data: { enabled: boolean } }[]>(page, { op: "schedules" }))[0]!.data.enabled).toBe(true);

  // Projektliste
  await go(page, "team-projects");
  await page.getByTestId("project-row").filter({ hasText: "Garden" }).getByRole("button", { name: "More for Garden" }).click();
  await expect(page.getByRole("menuitem", { name: "Delete project…" })).toBeVisible();
  await page.keyboard.press("Escape");

  // Projektseite: danach steht dort, wo es ist
  await go(page, "project-" + id);
  await expect(page.getByTestId("project-detail")).toBeVisible();
  await page.locator("[data-area-more] button, button[data-area-more]").first().click();
  await page.getByRole("menuitem", { name: "Delete project…" }).click();
  await confirm(page).getByRole("button", { name: "Delete project" }).click();
  await expect(page.getByRole("heading", { name: "“Garden” is in the Trash" })).toBeVisible();

  // Papierkorb: ein Eintrag für das Projekt, keiner extra für seine Seite
  await page.getByRole("button", { name: "Open Trash" }).click();
  const entry = page.getByRole("listitem", { name: "Garden", exact: true });
  await expect(entry).toHaveCount(1);
  await expect(entry.getByRole("img", { name: "Project", exact: true })).toBeVisible();
  await expect(entry).toContainText(/Deleted (just now|\d+ min)/);
  await entry.getByRole("button", { name: "Restore" }).click();
  await expect(entry).toHaveCount(0);
  expect(await names(page)).toEqual(["Garden", "Kitchen"]);
  await page.getByRole("main").getByRole("button", { name: "Undo", exact: true }).click();
  await expect(entry).toHaveCount(1);
  await entry.getByRole("button", { name: "Delete forever" }).click();
  await entry.getByRole("button", { name: "Delete “Garden” forever" }).click();
  await expect(page.getByTestId("trash-empty")).toBeVisible();
  expect(await names(page)).toEqual(["Kitchen"]);
});

for (const theme of ["light", "dark"] as const) {
  test(`Löschen passt in jedes Fenster (${theme})`, async ({ page, browserName }) => {
    await page.emulateMedia({ colorScheme: theme });
    const id = await seed(page);
    const shot = async (name: string, width: number) => {
      if (process.env.BASED_SCREENSHOTS !== "1" || browserName !== "chromium") return;
      await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
      await page.waitForTimeout(250);
      await page.screenshot({ path: `${screens}/web-project-delete-${name}-${width}-${theme}.png` });
    };
    for (const [width, height] of [[1280, 820], [900, 600], [1728, 1000]] as const) {
      await page.setViewportSize({ width, height });
      await go(page, "home");
      const row = page.getByTestId("home-project").filter({ hasText: "Garden" });
      await row.hover();
      await row.getByRole("button", { name: "More for Garden" }).click();
      const item = page.getByRole("menuitem", { name: "Delete project…" });
      await expect(item).toBeInViewport({ ratio: 0.99 });
      await shot("menu", width);
      await item.click();
      await expect(confirm(page).getByRole("button", { name: "Delete project" })).toBeInViewport({ ratio: 0.99 });
      await shot("confirm", width);
      await confirm(page).getByRole("button", { name: "Cancel" }).click();

      await go(page, "chat-project/" + id);
      const input = page.getByLabel("Ask the main agent", { exact: true });
      await input.fill("delete the project");
      await input.press("Enter");
      // Measure after the request picker replaces the shorter confirmation hint.
      await expect(input).toHaveValue("");
      await expect(page.getByTestId("project-delivery")).toBeVisible();
      const button = page.getByTestId("project-thread").getByRole("button", { name: "Delete project" });
      await expect(button).toBeInViewport({ ratio: 0.99 });
      await shot("chat", width);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    }
    await agents(page, { op: "trashProject", id });
    await expect(page.getByTestId("project-thread")).toContainText("is in the Trash");
    await shot("chat-gone", 1728);
    await page.setViewportSize({ width: 1280, height: 820 });
    await go(page, "trash");
    await expect(page.getByRole("listitem", { name: "Garden", exact: true })).toBeVisible();
    await shot("trash", 1280);
  });
}
