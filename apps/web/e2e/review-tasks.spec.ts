// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Durchsicht vom 26.12.2026, Teil Aufgaben, Projekte, Läufe und Pläne (Astra). Die Nummern sind die der Befunde.
import { expect, test, type Page } from "@playwright/test";
import { ready } from "./crawl-tools.js";
import { fillWorkspace } from "./full-workspace.js";
import { pickView } from "./pick-view.js";
import { seedTasks } from "./seed-tasks.js";

interface Client { agents(q: unknown): Promise<unknown>; command(c: unknown): Promise<unknown> }
const agents = <T>(page: Page, q: unknown) => page.evaluate((x) => (globalThis as unknown as { __based: { client: Client } }).__based.client.agents(x), q) as Promise<T>;
const go = (page: Page, hash: string) => page.evaluate((h) => { location.hash = h; }, hash);
const start = async (page: Page, hash = "#tasks") => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/" + hash);
  await ready(page);
};
const taskID = async (page: Page, title: string) => (await agents<{ id: string; label: string }[]>(page, { op: "calendarTasks" })).find((t) => t.label === title)!.id;

test("9: Eine neue Aufgabe ohne Eingabe bleibt nicht zurück", async ({ page }) => {
  await start(page);
  await seedTasks(page);
  const rows = page.getByTestId("tasks-tracker").locator(".dbui-vrow[data-row-id]");
  await expect(rows).toHaveCount(4);
  const add = page.getByTestId("area-topbar").getByRole("button", { name: /^New task/ });
  await add.click();
  await expect(rows).toHaveCount(5);
  await page.waitForFunction(() => document.activeElement?.matches("input,textarea,[contenteditable=true]"));
  await page.keyboard.press("Escape");
  await expect(rows).toHaveCount(4);
  // Mit Namen bleibt sie, auch wenn danach Escape kommt
  await add.click();
  await page.waitForFunction(() => document.activeElement?.matches("input,textarea,[contenteditable=true]"));
  await page.keyboard.type("Call the venue");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Escape");
  await expect(rows.filter({ hasText: "Call the venue" })).toHaveCount(1);
  await expect(rows).toHaveCount(5);
});

test("9: Eine neue Karte im Board, die niemand anfasst, geht mit dem Schließen", async ({ page }) => {
  await start(page);
  await seedTasks(page);
  const tracker = page.getByTestId("tasks-tracker"), cards = tracker.locator(".dbui-card");
  await pickView(tracker, "Board");
  await expect(cards).toHaveCount(4);
  await page.getByTestId("area-topbar").getByRole("button", { name: /^New task/ }).click();
  await expect(cards).toHaveCount(5);
  await page.keyboard.press("Escape");
  await expect(async () => {
    if (await cards.count() !== 4) await page.keyboard.press("Escape");
    await expect(cards).toHaveCount(4, { timeout: 700 });
  }).toPass({ timeout: 8000 });
});

test("14: Eine geplante Aufgabe nennt ihren Termin, und der Termin führt zurück", async ({ page }) => {
  await start(page);
  await seedTasks(page);
  const id = await taskID(page, "Alpha"), startMs = new Date().setHours(9, 0, 0, 0) + 86_400_000;
  await agents(page, { op: "calendarChange", change: { kind: "create", fields: { title: "Write in the garden", startMs, endMs: startMs + 3_600_000, allDay: false, taskID: id } } });
  await go(page, "#page-" + id);
  const connected = page.getByTestId("connected");
  await expect(connected.getByRole("group", { name: "Calendar" })).toContainText("Write in the garden");
  await expect(connected).toContainText("09:00");
  await expect(connected).not.toContainText("Nothing linked yet");
  await connected.getByRole("button", { name: /Write in the garden/ }).click();
  await expect(page).toHaveURL(/#calendar/);
  const event = page.getByTestId("agenda-editable").filter({ hasText: "Write in the garden" }).first();
  await event.dblclick();
  await page.getByTestId("event-dialog").getByRole("button", { name: "Open task" }).click();
  await expect(page).toHaveURL(new RegExp("#page-" + id));
});

test("21: Board und Gantt bleiben nach dem Neuladen", async ({ page }) => {
  await start(page);
  await seedTasks(page);
  const tracker = page.getByTestId("tasks-tracker");
  for (const name of ["Board", "Gantt"]) {
    await pickView(tracker, name);
    await page.waitForTimeout(400); // der Worker schreibt gebündelt
    await page.reload();
    await ready(page);
    await expect(tracker.getByRole("tab", { name, exact: true })).toHaveAttribute("aria-selected", "true");
  }
});

test("48, 52: Der Name behält Platz neben leeren Spalten, „Open“ liegt nicht auf ihm", async ({ page }) => {
  await start(page);
  await fillWorkspace(page);
  const tracker = page.getByTestId("tasks-tracker"), row = tracker.locator(".dbui-vrow").filter({ hasText: "Paint the kitchen shelf" }).first();
  for (const [width, height, least] of [[1280, 820, 280], [900, 600, 190]] as const) {
    await page.setViewportSize({ width, height });
    await expect.poll(async () => (await row.locator(".dbui-cell.title").boundingBox())!.width, { message: `${width}` }).toBeGreaterThanOrEqual(least);
    for (const name of ["Assignee", "Priority", "Due", "Project"]) await expect(tracker.getByRole("columnheader", { name }).first()).toBeInViewport({ ratio: 1 });
    await row.locator(".dbui-cell.title").hover();
    const open = row.getByRole("button", { name: /^Open Paint/ });
    await expect(open).toBeVisible();
    const gap = await row.evaluate((el) => el.querySelector(".dbui-open-btn")!.getBoundingClientRect().left - el.querySelector(".dbui-cell.title .dbui-clip, .dbui-cell.title .dbui-title-text")!.getBoundingClientRect().right);
    expect(gap, `${width}`).toBeGreaterThanOrEqual(0);
    await page.mouse.move(0, 0);
  }
});

test("56, 60, 61: Läufe – schmal heißt die Liste Liste, Karten zeigen den Grund, nur „Assign task“ legt an", async ({ page }) => {
  await start(page, "#home");
  await fillWorkspace(page);
  await go(page, "#team-runs");
  const cards = page.locator(".dbui-card");
  const reason = cards.first().locator(".dbui-card-field[data-text] > .dbui-wrap");
  await expect(reason).toBeVisible();
  expect(await reason.evaluate((el) => Math.round(el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight)))).toBeLessThanOrEqual(2);
  expect(await reason.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  await expect(page.getByRole("button", { name: "Assign task" })).toHaveCount(1);
  await expect(page.locator(".based-database, .shell-database").getByRole("button", { name: /^New/ })).toHaveCount(0);
  await expect(page.getByRole("tab", { name: "Board", exact: true })).toBeVisible();
  await page.setViewportSize({ width: 900, height: 600 });
  await expect(page.locator(".shell-database").getByRole("tab", { name: "List", exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(page.locator(".shell-database").getByRole("tab", { name: "Board", exact: true })).toHaveCount(0);
});

test("13, 58: Am Projekt öffnet „Assign task“ das Formular mit dem Projekt, und das Budget sieht änderbar aus", async ({ page }) => {
  await start(page, "#home");
  const made = await agents<{ id: string }>(page, { op: "createProject", name: "Garden party", goal: "Forty guests in May" });
  await agents(page, { op: "updateProject", id: made.id, patch: { budgetEUR: 20 } });
  await go(page, "#project-" + made.id);
  await expect(page.getByTestId("project-budget-text").locator("svg")).toBeVisible();
  await page.getByRole("button", { name: "Assign task" }).click();
  const form = page.getByTestId("team-assignment");
  await expect(form).toBeVisible();
  await expect(form.getByTestId("team-assign-project")).toContainText("Garden party");
  await expect(form.locator("textarea").first()).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(form).toHaveCount(0);
  await expect(page.locator("#project-ask")).toHaveCount(0);
  await page.getByRole("button", { name: "Assign task" }).click();
  await form.locator("textarea").first().fill("Order forty chairs");
  await page.keyboard.press("Enter");
  await expect(form).toHaveCount(0);
  await expect.poll(async () => (await agents<{ runs: { data: { projectID?: string } }[] }>(page, { op: "snapshot" })).runs.filter((r) => r.data.projectID === made.id).length).toBe(1);
});

test("59: Projekte – gleich hohe Zeilen mit einer Zeile Name und einer Zeile Ziel", async ({ page }) => {
  await start(page, "#home");
  const goal = "Everything stands before the first frost, costs less than a new one and needs no weekly care from anybody";
  const long = await agents<{ id: string }>(page, { op: "createProject", name: "Rebuild the greenhouse with recycled windows and an automatic watering system", goal });
  await agents(page, { op: "updateProject", id: long.id, patch: { status: "paused" } });
  await agents(page, { op: "createProject", name: "Kitchen" });
  await agents(page, { op: "createProject", name: "Garden", goal: "Green" });
  await go(page, "#team-projects");
  const rows = page.getByTestId("project-row");
  await expect(rows).toHaveCount(3);
  const heights = await rows.evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().height)));
  expect(Math.max(...heights) - Math.min(...heights)).toBeLessThanOrEqual(1);
  // Name und Stand stehen auf einer Linie
  const off = await rows.filter({ hasText: "Rebuild the greenhouse" }).evaluate((el) => {
    const mid = (s: string) => { const r = el.querySelector(s)!.getBoundingClientRect(); return r.top + r.height / 2; };
    return Math.abs(mid(".portfolio-name .backlink-title") - mid(".portfolio-progress > :first-child"));
  });
  expect(off).toBeLessThanOrEqual(1);
});

test("62: Drei Wellen passen bei 900, bei mehr führen Knöpfe hindurch", async ({ page }) => {
  await start(page, "#home");
  const chain = (n: number) => Array.from({ length: n }, (_, i) => ({ id: "s" + i, title: "Step " + (i + 1), ...(i ? { dependsOn: ["s" + (i - 1)] } : {}) }));
  await agents(page, { op: "createPlan", input: { name: "Launch post", goal: "Announce the party", nodes: chain(3) } });
  await page.setViewportSize({ width: 900, height: 600 });
  await go(page, "#team-plans");
  const pane = page.locator(".plan-graph-scroll"), waves = page.getByTestId("team-plan-waves");
  await expect(page.getByTestId("team-plan-wave")).toHaveCount(3);
  await expect.poll(() => pane.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  await expect(waves).toHaveCount(0);
  const long = await agents<{ id: string }>(page, { op: "createPlan", input: { name: "Long plan", goal: "Six steps", nodes: chain(6) } });
  await go(page, "#team-plan-" + long.id);
  await expect(page.getByTestId("team-plan-wave")).toHaveCount(6);
  await expect(waves).toContainText("Waves 1–2 of 6");
  await expect(waves.getByRole("button", { name: "Previous wave" })).toBeDisabled();
  await waves.getByRole("button", { name: "Next wave" }).click();
  await expect(waves).toContainText("Waves 2–3 of 6");
  for (let i = 0; i < 3; i++) await waves.getByRole("button", { name: "Next wave" }).click();
  await expect(waves).toContainText("of 6");
  await expect(waves.getByRole("button", { name: "Next wave" })).toBeDisabled();
});
