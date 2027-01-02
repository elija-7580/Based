// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test, type Page } from "@playwright/test";
import { classicHome } from "./classic-home.js";

// Ein Projekt (Elija 22.12.2026: „zu einer Sache machen“): das Agenten-Projekt auf Home und die Option „Project“ im
// Bereich Tasks sind dasselbe, sobald sie gleich heißen – ohne „Connect“ und ohne dass etwas umgeschrieben wird.
//   · eine Aufgabe mit der gleichnamigen Option steht auf der Projektseite, im Projektbaum und auf der Zeitachse von
//     Home, und die Option in Tasks → Projects führt zum Projekt;
//   · Roadmap: Meilensteine anlegen, Aufgaben stehen nach ihrer Fälligkeit unter dem richtigen, erledigt markieren,
//     nach dem Neuladen noch da.

type Hooks = { __based: { client: { agents(a: unknown): Promise<unknown> } } };
const agents = <T,>(page: Page, action: unknown) => page.evaluate((a) => (globalThis as unknown as Hooks).__based.client.agents(a), action) as Promise<T>;

// Über den Hash, nicht über „/“: ein Neuladen verliert in WebKit ohne dauerhaftes Profil die eben angelegten Daten.
async function openHome(page: Page) {
  await page.goto("/#home");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await expect(page.getByTestId("home")).toBeVisible();
}

async function openTasks(page: Page) {
  await page.goto("/#tasks");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await expect(page.getByTestId("tasks-tracker")).toBeVisible();
}

const tracker = (page: Page) => page.getByTestId("tasks-tracker");
const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const inDays = (n: number) => { const d = new Date(); d.setDate(d.getDate() + n); return d; };
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const shown = (d: Date) => `${MONTHS[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`;

async function addTask(page: Page, title: string) {
  await tracker(page).getByRole("button", { name: "New", exact: true }).last().click();
  await page.waitForFunction(() => { const a = document.activeElement as HTMLElement | null; return !!a && (a.tagName === "INPUT" || a.tagName === "TEXTAREA" || a.isContentEditable); });
  await page.keyboard.type(title);
  await page.keyboard.press("Enter");
  await expect(tracker(page).getByRole("row").filter({ hasText: title })).toBeVisible();
  await page.keyboard.press("Escape");
}

async function cell(page: Page, title: string, column: string) {
  const names = await tracker(page).getByRole("columnheader").allInnerTexts();
  const i = names.findIndex((n) => n.trim() === column);
  expect(i).toBeGreaterThanOrEqual(0);
  return tracker(page).getByRole("row").filter({ hasText: title }).getByRole("gridcell").nth(i);
}

/** Option „Project“ in der Zelle tippen und mit Enter übernehmen (legt sie an, wenn es sie noch nicht gibt). */
async function setProject(page: Page, title: string, project: string) {
  await (await cell(page, title, "Project")).click();
  await page.waitForFunction(() => document.activeElement?.tagName === "INPUT");
  await page.keyboard.type(project);
  await page.keyboard.press("Enter");
  await page.keyboard.press("Escape");
  await expect(await cell(page, title, "Project")).toHaveText(project);
}

/** Fälligkeit tippen wie in home-tasks-acceptance.spec.ts (Textfeld „Due start“ der Datumszelle). Das Feld wird
 *  ausdrücklich fokussiert, weil es in WebKit beim Öffnen nicht immer den Fokus bekommt (dort als eigener Befund gemeldet). */
async function setDue(page: Page, title: string, day: Date) {
  const due = await cell(page, title, "Due");
  await due.dblclick();
  const editor = page.locator(".dbui-date-editor");
  const field = editor.getByRole("textbox", { name: "Due start" });
  await field.focus();
  await expect(field).toBeFocused();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type(ymd(day), { delay: 20 });
  await expect(field).toHaveValue(ymd(day));
  await page.keyboard.press("Enter");
  if (await editor.count()) await page.keyboard.press("Escape");
  await expect(editor).toHaveCount(0);
  await expect(due).toContainText(day.toLocaleDateString("en-US", { month: "short", day: "numeric" }));
}

test("Ein Projekt: Aufgabe mit gleichnamiger Option steht ohne „Connect“ auf der Projektseite und auf Home, Tasks führt zum Projekt", async ({ page }) => {
  await classicHome(page);
  await openHome(page);
  const project = await agents<{ id: string }>(page, { op: "createProject", name: "Launch", goal: "Ship the new site" });
  await openTasks(page);
  await addTask(page, "Write the press release");
  await setProject(page, "Write the press release", "Launch");
  await setDue(page, "Write the press release", inDays(2));

  // Tasks → Projects: die Option ist das Projekt und führt dorthin
  const projects = page.getByTestId("area-sidebar").getByRole("region", { name: "Projects" });
  await projects.getByRole("button", { name: /^Launch/ }).click();
  await expect(page.getByTestId("tasks-count")).toHaveText("Launch");
  await page.getByRole("button", { name: "More", exact: true }).click();
  await page.getByRole("menuitem", { name: /Open project/ }).click();
  await expect(page.getByTestId("project-detail")).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`#project-${project.id}`));

  // Projektseite: die Aufgabe ist einfach da; nichts zu verbinden, und im Record steht keine Verbindung
  const tasks = page.getByTestId("project-tasks");
  await expect(tasks).toContainText("Write the press release");
  await expect(page.getByTestId("project-progress")).toContainText("0 of 1 tasks done");
  await expect(page.getByRole("button", { name: "Connect", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Choose…" })).toHaveCount(0);
  const stored = await agents<{ id: string; data: { trackerOptions?: unknown } }[]>(page, { op: "projects" });
  expect(stored.find((p) => p.id === project.id)!.data.trackerOptions).toBeUndefined();

  // No intermediate unfiltered Tasks entry. Both history directions retain the selected option.
  await tasks.getByRole("button", { name: "Open in Tasks", exact: true }).click();
  await expect(page).toHaveURL(/#tasks~project\/.+/);
  await expect(page.getByTestId("tasks-count")).toHaveText("Launch");
  const filtered = page.url();
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`#project-${project.id}`));
  await page.goForward();
  await expect(page).toHaveURL(filtered);
  await expect(page.getByTestId("tasks-count")).toHaveText("Launch");
  await page.goBack();
  await expect(tasks).toContainText("Write the press release");

  // Home: im Baum unter dem Projekt, mit Fortschritt; der Schritt öffnet die Aufgabe in der Vorschau
  await page.getByRole("navigation", { name: "Workspace" }).getByRole("button", { name: "Home" }).click();
  await expect(page.getByTestId("home")).toBeVisible();
  const row = page.getByTestId("home-flow").getByTestId("home-project").filter({ hasText: "Launch" });
  await expect(row).toContainText("0 of 1");
  await row.getByRole("button", { name: "Show steps of Launch" }).click();
  const step = row.getByTestId("map-step").filter({ hasText: "Write the press release" });
  await expect(step).toContainText("Not started");
  await step.getByRole("button").click();
  await expect(page.getByTestId("home-preview")).toContainText("Write the press release");
  await page.keyboard.press("Escape");

  // Zeitachse: die Aufgabe steht mit ihrer Fälligkeit unter dem Projekt
  await page.getByRole("radio", { name: "Timeline", exact: true }).click();
  const lane = page.getByTestId("home-flow").getByTestId("home-project").filter({ hasText: "Launch" });
  await expect(lane.getByTestId("axis-step").filter({ hasText: "Write the press release" })).toBeVisible();

  await lane.getByRole("button", { name: "Open project Launch", exact: true }).click();
  await expect(page.getByTestId("project-detail")).toBeVisible();
  await expect(page.getByTestId("project-tasks")).toContainText("Write the press release");

  // Projektliste: dieselben Zähler
  await page.goto("/#team-projects");
  await expect(page.getByTestId("projects").getByTestId("project-task-count")).toHaveText("0 of 1 done");
  await expect(page.getByTestId("projects").getByTestId("project-next").filter({ hasText: "Write the press release" })).toContainText("Due ");
});

test("Zwei gleichnamige Projekte: nichts wird zusammengeführt, „Choose…“ verbindet ausdrücklich", async ({ page }) => {
  await openHome(page);
  const first = await agents<{ id: string }>(page, { op: "createProject", name: "Website" });
  await agents(page, { op: "createProject", name: "website" });
  await openTasks(page);
  await addTask(page, "Draft the homepage");
  await setProject(page, "Draft the homepage", "Website");
  await page.goto(`/#project-${first.id}`);
  const tasks = page.getByTestId("project-tasks");
  await expect(tasks).toContainText("More than one project is named");
  await expect(tasks).not.toContainText("Draft the homepage");
  await tasks.getByRole("button", { name: "Choose…" }).click();
  await page.getByRole("menuitem", { name: /Website/ }).click();
  await expect(tasks).toContainText("Draft the homepage");
  await expect(tasks.getByRole("button", { name: "Choose…" })).toHaveCount(0);
});

test("Roadmap: Meilensteine anlegen, Aufgaben stehen unter dem richtigen, erledigt markieren, bleibt nach dem Neuladen", async ({ page, browserName }) => {
  await openHome(page);
  const project = await agents<{ id: string }>(page, { op: "createProject", name: "Launch", goal: "Ship the new site" });
  await openTasks(page);
  await addTask(page, "Write the press release");
  await setProject(page, "Write the press release", "Launch");
  // mit gewähltem Projekt gehören neue Aufgaben dazu
  await page.getByTestId("area-sidebar").getByRole("region", { name: "Projects" }).getByRole("button", { name: /^Launch/ }).click();
  await addTask(page, "Book the photographer");
  await addTask(page, "Decide the tagline");
  await setDue(page, "Write the press release", inDays(3));
  await setDue(page, "Book the photographer", inDays(10));

  await page.goto(`/#project-${project.id}`);
  const roadmap = page.getByTestId("project-roadmap");
  // leer: nur die Überschrift und die Aktion, kein erklärender Absatz (Elija 24.12.2026: Projekt als Seite)
  await expect(roadmap.getByRole("list", { name: "Milestones" })).toHaveCount(0);
  await expect(roadmap.locator("p")).toHaveCount(0);
  const add = async (name: string, day: Date) => {
    await roadmap.getByRole("button", { name: "Add milestone", exact: true }).click();
    const dialog = page.getByRole("form", { name: "Add milestone" });
    await expect(dialog.getByRole("textbox", { name: /Name/ })).toBeFocused();
    await page.keyboard.type(name);
    await page.keyboard.press("Tab");
    await page.keyboard.type(ymd(day));
    await page.keyboard.press("Enter");
    // Beim Zugehen ist er für Vorlesehilfen schon weg, sein Knopf gleichen Namens aber noch da.
    await expect(page.getByTestId("milestone-dialog")).toHaveCount(0);
  };
  // ungültiges Datum bleibt in den Feldern stehen
  await roadmap.getByRole("button", { name: "Add milestone", exact: true }).click();
  const dialog = page.getByRole("form", { name: "Add milestone" });
  await dialog.getByRole("textbox", { name: /Name/ }).fill("Nope");
  await dialog.getByRole("textbox", { name: /Date/ }).fill("next week");
  await dialog.getByRole("button", { name: /^Add milestone/ }).click();
  await expect(dialog).toContainText("Enter a date like 2027-01-31.");
  await page.keyboard.press("Escape");
  await expect(dialog).toContainText("Not saved yet. Press Esc again to discard.");
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);

  // in umgekehrter Reihenfolge angelegt: gezeigt wird nach Datum
  await add("Public launch", inDays(20));
  await add("Beta is out", inDays(5));
  const milestones = roadmap.getByTestId("roadmap-milestone");
  await expect(milestones).toHaveCount(2);
  await expect(milestones.nth(0)).toContainText("Beta is out");
  await expect(milestones.nth(0)).toContainText(`${shown(inDays(5))} · 0/1`);
  await expect(milestones.nth(1)).toContainText(`${shown(inDays(20))} · 0/1`);
  await expect(roadmap.getByTestId("roadmap-group")).toContainText("No date");

  // aufklappen mit der Tastatur: die Aufgaben stehen unter dem richtigen Meilenstein
  const beta = milestones.nth(0).getByRole("button", { name: /^Beta is out/ });
  await beta.focus();
  await page.keyboard.press("Enter");
  await expect(beta).toHaveAttribute("aria-expanded", "true");
  await expect(milestones.nth(0).getByTestId("roadmap-task")).toHaveText([/Write the press release/]);
  await milestones.nth(1).getByRole("button", { name: /^Public launch/ }).click();
  await expect(milestones.nth(1).getByTestId("roadmap-task")).toHaveText([/Book the photographer/]);
  await roadmap.getByTestId("roadmap-group").getByRole("button", { name: /No date/ }).click();
  await expect(roadmap.getByTestId("roadmap-group").getByTestId("roadmap-task")).toHaveText([/Decide the tagline/]);

  // Datum ändern: die Aufgabe wandert mit
  await milestones.nth(0).getByRole("button", { name: "More for Beta is out" }).click();
  await page.getByRole("menuitem", { name: "Change date…" }).click();
  const change = page.getByRole("form", { name: "Change date" });
  await expect(change.getByRole("textbox", { name: /Date/ })).toBeFocused();
  await change.getByRole("textbox", { name: /Date/ }).fill(ymd(inDays(12)));
  await page.keyboard.press("Enter");
  await expect(change).toHaveCount(0);
  await expect(milestones.nth(0)).toContainText(`${shown(inDays(12))} · 0/2`);
  await expect(milestones.nth(1)).toContainText(`${shown(inDays(20))}`);

  // umbenennen und erledigt markieren
  await milestones.nth(0).getByRole("button", { name: "More for Beta is out" }).click();
  await page.getByRole("menuitem", { name: "Rename…" }).click();
  const rename = page.getByRole("form", { name: "Rename milestone" });
  await rename.getByRole("textbox", { name: /Name/ }).fill("Private beta");
  await rename.getByRole("button", { name: /^Save/ }).click();
  await expect(milestones.nth(0)).toContainText("Private beta");
  await milestones.nth(0).getByRole("button", { name: "More for Private beta" }).click();
  await page.getByRole("menuitem", { name: "Mark done" }).click();
  await expect(milestones.nth(0)).toHaveAttribute("data-state", "done");
  await expect(milestones.nth(0)).toContainText("0/2 · Done");

  // eine Aufgabe aus der Roadmap öffnen führt zur Aufgabe; „Open timeline“ zum Gantt des Projekts
  await roadmap.getByRole("button", { name: "Open timeline" }).click();
  await expect(tracker(page)).toBeVisible();
  await expect(page.getByTestId("tasks-count")).toContainText("Launch");
  await expect(tracker(page).getByRole("tab", { name: "Gantt", exact: true })).toHaveAttribute("aria-selected", "true");

  // nach dem Neuladen noch da
  await page.goto(`/#project-${project.id}`);
  // WebKit hat OPFS nur im dauerhaften Profil (wie home.spec.ts)
  if (browserName !== "webkit") await page.reload();
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await expect(milestones).toHaveCount(2);
  await expect(milestones.nth(0)).toContainText("Private beta");
  await expect(milestones.nth(0)).toHaveAttribute("data-state", "done");

  // entfernen fragt nach und lässt die Aufgaben stehen
  await milestones.nth(1).getByRole("button", { name: "More for Public launch" }).click();
  await page.getByRole("menuitem", { name: "Remove…" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Remove" }).click();
  await expect(milestones).toHaveCount(1);
  await expect(page.getByTestId("project-progress")).toContainText("0 of 3 tasks done");
});

for (const width of [900, 1280]) test(`Project chat → lead → project keeps its draft at ${width}px`, async ({ page }) => {
  await page.setViewportSize({ width, height: width === 900 ? 600 : 820 });
  await openHome(page);
  const project = await agents<{ id: string; data: { lead: { agentID: string } } }>(page, {
    op: "createProject", name: "Atlas", goal: "Prepare a demo", createLead: true,
  });
  await page.goto("/#chat-project/" + project.id);
  const draft = page.getByRole("textbox", { name: "Message Atlas", exact: true });
  await draft.fill("Keep my question");
  await page.getByRole("button", { name: "Open project lead Atlas" }).click();
  await expect(page).toHaveURL(new RegExp("#team-agents/" + project.data.lead.agentID + "$"));
  const bar = page.getByTestId("team-agent-bar");
  await expect(bar.getByRole("heading")).toHaveText("Atlas");
  await expect(page.getByTestId("team-agents")).toContainText("Leads Atlas");
  await bar.getByRole("button", { name: "Project", exact: true }).click();
  await page.getByRole("menuitem", { name: /Atlas/ }).click();
  await expect(draft).toHaveValue("Keep my question");
  await page.goBack();
  await expect(bar.getByRole("heading")).toHaveText("Atlas");
});
