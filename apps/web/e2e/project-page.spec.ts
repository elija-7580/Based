// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expectAgentClear } from "./agent-geometry.js";
import { expect, test, type Page } from "@playwright/test";

// Projekt als Seite (Elija 24.12.2026: „eher auch wieder wie so 'ne Seite … die man bearbeiten kann“, das Eingabefeld
// „wie bei Overview“):
//   · Name, Ziel, Stand und Budget ändert man an ihrer Stelle, nicht in einem Fenster;
//   · der Text der Projektseite lässt sich direkt schreiben; die Seite entsteht erst mit dem ersten Schreiben;
//   · das Eingabefeld an den Hauptagenten steht unten fest, in der Spalte der Seite;
//   · leere Abschnitte erklären sich nicht in Absätzen.

type Hooks = { __based: { client: { agents(a: unknown): Promise<unknown> } } };
const agents = <T,>(page: Page, action: unknown) => page.evaluate((a) => (globalThis as unknown as Hooks).__based.client.agents(a), action) as Promise<T>;
type Stored = { id: string; name: string; data: { goal?: string; status: string; budgetEUR?: number; pageID?: string } };
const stored = async (page: Page, id: string) => (await agents<Stored[]>(page, { op: "projects" })).find((p) => p.id === id)!;

async function openProject(page: Page, name: string, goal?: string) {
  await page.goto("/#home");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  const project = await agents<{ id: string }>(page, { op: "createProject", name, ...(goal ? { goal } : {}) });
  await page.goto(`/#project-${project.id}`);
  await expect(page.getByTestId("project-detail")).toBeVisible();
  return project.id;
}

test("Projektseite: Name, Ziel, Stand und Budget ändert man an ihrer Stelle", async ({ page }) => {
  const id = await openProject(page, "Dine");
  const d = page.getByTestId("project-detail");

  // Name: anklicken, schreiben, Enter
  await d.getByTestId("project-name-text").click();
  const name = d.getByTestId("project-name").getByRole("textbox");
  await expect(name).toBeFocused();
  await name.fill("Reservations");
  await page.keyboard.press("Enter");
  await expect(d.getByRole("heading", { level: 1 })).toHaveText("Reservations");

  // Ziel: leer steht nur „Add a goal“; Escape verwirft, Enter speichert
  const goal = d.getByTestId("project-goal-text");
  await expect(goal).toHaveText("Add a goal");
  await goal.click();
  await page.keyboard.type("nope");
  await page.keyboard.press("Escape");
  await expect(d.getByTestId("project-goal-text")).toHaveText("Add a goal");
  await d.getByTestId("project-goal-text").press("Enter");
  await page.keyboard.type("Take reservations online");
  await page.keyboard.press("Enter");
  await expect(d.getByTestId("project-goal-text")).toHaveText("Take reservations online");

  // Budget: falsche Eingabe bleibt im Feld und sagt, was fehlt
  await expect(d.getByTestId("project-budget-text")).toHaveCount(0);
  await d.getByRole("button", { name: "Add property" }).click();
  await page.getByRole("menuitem", { name: "Monthly budget" }).click();
  await expect(d.getByTestId("project-budget").getByRole("textbox")).toBeFocused();
  await page.keyboard.type("viel");
  await page.keyboard.press("Enter");
  await expect(d.getByTestId("project-budget")).toContainText("Enter an amount like 20 or 12.50.");
  await d.getByTestId("project-budget").getByRole("textbox").fill("20");
  await page.keyboard.press("Enter");
  await expect(d.getByTestId("project-budget-text")).toContainText("of 20.00 €");

  // Stand: pausiert bietet „Reopen“ an; ein eigenes Eingabefeld hat die Seite am Rechner nicht (der Hauptagent unten rechts)
  const props = d.getByRole("region", { name: "Properties" });
  await props.getByRole("button", { name: "Active" }).click();
  await page.getByRole("menuitem", { name: "Paused" }).click();
  await expect(props.getByRole("button", { name: "Paused" })).toBeVisible();
  await expect(d.getByRole("textbox", { name: /Tell Based about/ })).toHaveCount(0);
  await d.getByRole("button", { name: "Reopen" }).click();
  await expect(d.getByRole("button", { name: "Reopen" })).toHaveCount(0);

  const p = await stored(page, id);
  expect(p.name).toBe("Reservations");
  expect(p.data.goal).toBe("Take reservations online");
  expect(p.data.budgetEUR).toBe(20);
  expect(p.data.status).toBe("active");
});

test("Projektseite: ein leeres Projekt zeigt nur den Stand, den Rest holt „Add property“", async ({ page }) => {
  await openProject(page, "Dine");
  const d = page.getByTestId("project-detail"), props = d.getByRole("region", { name: "Properties" });
  await expect(props.locator(".based-property")).toHaveCount(1);
  await expect(props.locator(".based-property")).toContainText("Active");
  await expect(d.getByRole("heading", { level: 2 })).toHaveCount(0);
  await expect(d.getByRole("button", { name: "Add milestone" })).toBeVisible();
  await expect(d.getByRole("button", { name: "Link…" })).toBeVisible();

  await props.getByRole("button", { name: "Add property" }).click();
  await page.getByRole("menuitem", { name: /^Automatic review/ }).click();
  await expect(props.locator(".based-property").filter({ hasText: "Review" })).toContainText("Automatic");
  // „Project agent“ öffnet gleich die Auswahl
  await props.getByRole("button", { name: "Add property" }).click();
  await page.getByRole("menuitem", { name: "Project agent" }).click();
  await expect(props.getByTestId("project-lead")).toContainText("Main agent");
  await expect(page.getByRole("menuitem", { name: "Manage agents" })).toBeVisible();
  await page.keyboard.press("Escape");
  await props.getByRole("button", { name: "Add property" }).click();
  await expect(page.getByRole("menuitem")).toHaveText([/Monthly budget/]);
});

test("Projektseite: der Text lässt sich direkt schreiben, die Seite entsteht erst mit dem Schreiben", async ({ page }) => {
  const id = await openProject(page, "Launch", "Ship the new site");
  const d = page.getByTestId("project-detail");
  // Ansehen legt nichts an
  await expect(d.getByTestId("project-write")).toHaveText("Write something…");
  expect((await stored(page, id)).data.pageID).toBeUndefined();

  await d.getByTestId("project-write").click();
  const body = d.getByTestId("project-body");
  await expect(body.locator("[contenteditable=true]").first()).toBeFocused();
  await page.keyboard.type("Where we are");
  await expect(body).toContainText("Where we are");
  expect((await stored(page, id)).data.pageID).toBeTruthy();

  // weg und zurück: der Text steht da und bleibt zum Schreiben offen
  await page.goto("/#home");
  await expect(page.getByTestId("home")).toBeVisible();
  await page.goto(`/#project-${id}`);
  await expect(page.getByTestId("project-body")).toContainText("Where we are");
  await expect(page.getByTestId("project-write")).toHaveCount(0);
});

test("Projektseite: ein Auftrag steht ohne „For …:“ unter „Now“", async ({ page }) => {
  const id = await openProject(page, "Launch");
  const d = page.getByTestId("project-detail");
  await expect(d.getByTestId("project-now")).toHaveCount(0);
  // Die Taste des Kopfs öffnet das Formular zum Vergeben (Befund 13), Escape schließt es
  await page.keyboard.press("n");
  await expect(d.getByTestId("team-assignment")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(d.getByTestId("team-assignment")).toHaveCount(0);
  await page.evaluate((projectID) => (globalThis as unknown as { __basedTasks: { runtime: { submit(text: string, at: { projectID: string }): Promise<unknown> } } }).__basedTasks.runtime.submit("Draft the press release", { projectID }), id);
  await expect(d.getByTestId("project-now")).toContainText("Draft the press release");
  await expect(d.getByTestId("project-now")).not.toContainText("For Launch:");
});

test("Projektseite: Escape schließt das Formular zum Vergeben auch, bevor sein Feld den Fokus hat", async ({ page }) => {
  await openProject(page, "Launch");
  const d = page.getByTestId("project-detail");
  // Das nächste Bild kommt erst nach einer Weile, wie in Safari unter Last.
  await page.evaluate(() => {
    const frame = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = (callback) => window.setTimeout(() => frame(callback), 600);
  });
  await page.keyboard.press("n");
  await expect(d.getByTestId("team-assignment")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(d.getByTestId("team-assignment")).toHaveCount(0);
});

for (const theme of ["light", "dark"] as const) {
  for (const [width, height] of [[1280, 820], [900, 600], [1728, 1000]] as const) {
    test(`Projektseite: eine Spalte, nichts läuft heraus (${width} × ${height}, ${theme})`, async ({ page, browserName }) => {
      await page.addInitScript((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
      await page.setViewportSize({ width, height });
      const id = await openProject(page, "Reservations", "Take reservations for the restaurant online, with a confirmation by mail");
      const day = (n: number) => { const x = new Date(); x.setDate(x.getDate() + n); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`; };
      await agents(page, { op: "addMilestone", id, name: "Beta is out", day: day(19) });
      await agents(page, { op: "addMilestone", id, name: "Public launch", day: day(50) });
      await agents(page, { op: "updateProject", id, patch: { budgetEUR: 20 } });
      const d = page.getByTestId("project-detail");
      await d.getByTestId("project-write").click();
      await expect(d.getByTestId("project-body").locator("[contenteditable=true]").first()).toBeFocused();
      await page.keyboard.type("The booking page is up. The confirmation mail is still missing.");
      await expect(d.getByTestId("project-roadmap").getByTestId("roadmap-milestone")).toHaveCount(2);
      await expect(d.getByTestId("project-progress")).toHaveCount(0); // ohne Aufgaben kein Fortschritt

      // kein waagrechter Rollbalken, keine erklärenden Absätze, keine Seitenspalte
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
      expect(await d.locator(".project-page-scroll").evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
      await expect(d.locator("p.t-desc")).toHaveCount(0);
      await expect(d.locator("aside")).toHaveCount(0);

      if (browserName === "chromium") {
        await page.mouse.move(0, 0);
        await d.getByRole("heading", { level: 1 }).click({ position: { x: 1, y: 1 }, trial: true });
        await page.waitForTimeout(250);
        await page.screenshot({ path: `test-results/screens/project-page-${width}-${theme}.png` });
      }
    });
  }
}

test("Projektseite: der Hauptagent lässt „Set up a model“ beim Fensterwechsel frei", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await openProject(page, "Spring garden");
  await page.getByRole("button", { name: /^Assign task/ }).first().click();
  const setup = page.getByTestId("team-assignment").getByRole("button", { name: "Set up a model" });
  await expect(setup).toBeVisible();
  for (const [width, height] of [[900, 600], [1280, 820]] as const) {
    await page.setViewportSize({ width, height });
    await expect(setup).toBeInViewport({ ratio: 1 });
    await expectAgentClear(setup);
    await setup.click({ trial: true });
  }
  await setup.click();
  await expect(page.getByTestId("assignment-settings")).toBeVisible();
});
