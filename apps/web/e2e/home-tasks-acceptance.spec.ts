// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { pickView } from "./pick-view.js";
import { classicHome } from "./classic-home.js";

// This spec is about the classic Home; Daily Home has its own (daily-home.spec.ts).
test.beforeEach(({ context }) => classicHome(context));

// Abnahme Home und Tasks (22.12.2026): die Abläufe, die beim Durchspielen mit echtem Server gefehlt haben oder
// falsch liefen. Jeder Test hält eine Behebung fest:
//   · eine Aufgabe vom Hauptagenten ist eine Zeile im Bereich Tasks (vorher ein Kästchen in der Inbox-Seite) und
//     lässt sich von der Karte aus öffnen;
//   · im Datumsfeld lässt sich ein zweistelliger Tag tippen (aus dem 21. wurde der 2.);
//   · der Gantt zeigt Aufgaben, die nur eine Fälligkeit haben, und eine Abhängigkeit lässt sich dort wieder lösen;
//   · von Home aus einem fertigen Lauf nachfassen und seine Aufgabe öffnen;
//   · offene Kästchen aus Seiten stehen auf Home, abhakbar und als Aufgabe (BSD-686) – auch mit „Fast start“,
//     ohne dass Home dafür den ganzen Workspace lädt;
//   · die Projektseite zeigt die Aufgaben des Projekts und führt zur Roadmap.
//   · eine Aufgabe wiederholt sich: „Repeat“ im Zeilenmenü, beim Erledigen entsteht die nächste (auch zurücknehmbar).
// Scripted-Planer und -Agent (`__basedTasks`), ohne Netz.

type Hooks = { __basedTasks: Record<string, (...x: unknown[]) => unknown>; __based: { client: { agents(a: unknown): Promise<unknown>; command(c: unknown): Promise<unknown>; createPage(o?: unknown): Promise<string> } } };
const hook = (page: Page, fn: string, ...args: unknown[]) =>
  page.evaluate(([f, a]) => ((globalThis as unknown as Hooks).__basedTasks[f as string]!)(...(a as unknown[])), [fn, args] as const);
const agents = <T,>(page: Page, action: unknown) => page.evaluate((a) => (globalThis as unknown as Hooks).__based.client.agents(a), action) as Promise<T>;

async function openHome(page: Page) {
  await page.goto("/");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await expect(page.getByTestId("home")).toBeVisible();
  await page.waitForFunction(() => "__basedTasks" in globalThis);
}

async function openTasks(page: Page) {
  await page.goto("/#tasks");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await expect(page.getByTestId("tasks-tracker")).toBeVisible();
}

const field = (page: Page) => page.getByLabel("Tell Based", { exact: true });
const group = (page: Page, id: string) => page.locator(`[data-testid=home-group][data-group=${id}]`);
const tracker = (page: Page) => page.getByTestId("tasks-tracker");

async function addTask(page: Page, title: string) {
  await tracker(page).getByRole("button", { name: "New", exact: true }).last().click();
  await page.waitForFunction(() => { const a = document.activeElement as HTMLElement | null; return !!a && (a.tagName === "INPUT" || a.tagName === "TEXTAREA" || a.isContentEditable); });
  await page.keyboard.type(title);
  await page.keyboard.press("Enter");
  await expect(tracker(page).getByRole("row").filter({ hasText: title })).toBeVisible();
}

/** Zelle einer Aufgabe in der Spalte mit diesem Namen (Tabelle „All tasks“). */
async function cell(page: Page, title: string, column: string) {
  const names = await tracker(page).getByRole("columnheader").allInnerTexts();
  const i = names.findIndex((n) => n.trim() === column);
  expect(i).toBeGreaterThanOrEqual(0);
  return tracker(page).getByRole("row").filter({ hasText: title }).getByRole("gridcell").nth(i);
}

/** Fälligkeit in eine Datumszelle tippen, Taste für Taste. Benutzt das Textfeld der Zelle („Due start“): das gibt es
 *  heute allein und mit dem Monatsblatt darunter (22.12.2026) weiter. Der Wert gilt, sobald der getippte Tag gültig
 *  ist. Enter schließt die Zelle, wo das Monatsblatt steht (es nimmt den markierten, also den getippten Tag); ohne
 *  Monatsblatt lässt Enter sie offen, dann schließt Escape. */
async function typeDue(page: Page, due: Locator, ymd: string) {
  await due.dblclick();
  const editor = page.locator(".dbui-date-editor");
  const day = editor.getByRole("textbox", { name: "Due start" });
  await expect(day).toBeFocused();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type(ymd, { delay: 20 });
  await expect(day).toHaveValue(ymd);
  await page.keyboard.press("Enter");
  if (await editor.count()) await page.keyboard.press("Escape");
  await expect(editor).toHaveCount(0);
}

test("Home: „Buy milk tomorrow“ wird eine Aufgabe im Bereich Tasks, die Karte öffnet sie", async ({ page }) => {
  await openHome(page);
  await hook(page, "useRules", 0);
  await field(page).fill("Buy milk tomorrow");
  await field(page).press("Enter");
  const card = page.getByTestId("home-task-card");
  await expect(card).toHaveAttribute("data-phase", "done", { timeout: 10_000 });
  await expect(card).toContainText("Task “Buy milk tomorrow”");
  // Die Aufgabe steht auf Home unter „Tomorrow“ – als Zeile aus Tasks, nicht als Kästchen einer Seite
  await expect(group(page, "tomorrow").getByTestId("home-row").filter({ hasText: "Buy milk tomorrow" })).toBeVisible();
  await expect(group(page, "open")).toHaveCount(0);
  await card.getByRole("button", { name: "Open task" }).click();
  await expect(page.getByLabel("Page title")).toHaveValue("Buy milk tomorrow");
  // … und im Bereich Tasks, mit Status und Fälligkeit
  await openTasks(page);
  const line = tracker(page).getByRole("row").filter({ hasText: "Buy milk tomorrow" });
  await expect(line).toBeVisible();
  await expect(line.getByRole("button", { name: "Status: Not started" })).toBeVisible();
  expect((await (await cell(page, "Buy milk tomorrow", "Due")).innerText()).trim()).not.toBe("");
  // Undo an der Karte nimmt die Aufgabe wieder weg
  await page.goto("/#home");
  await expect(page.getByTestId("home")).toBeVisible();
  await group(page, "finished").getByTestId("home-row").filter({ hasText: "Buy milk tomorrow" }).click();
  await page.getByTestId("home-preview").getByRole("button", { name: "Undo" }).click();
  await openTasks(page);
  await expect(tracker(page).getByRole("row").filter({ hasText: "Buy milk tomorrow" })).toHaveCount(0);
});

test("Tasks: Fälligkeit mit zweistelligem Tag tippen; der Gantt zeigt die Aufgabe ohne Beginn", async ({ page }) => {
  await openTasks(page);
  await addTask(page, "Prepare launch post");
  await page.keyboard.press("Escape");
  const due = await cell(page, "Prepare launch post", "Due");
  const day = new Date();
  day.setDate(day.getDate() + 3);
  // ein Tag ≥ 10 im laufenden oder nächsten Monat: genau daran scheiterte das Feld
  while (day.getDate() < 10) day.setDate(day.getDate() + 1);
  const ymd = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}-${String(day.getDate()).padStart(2, "0")}`;
  await typeDue(page, due, ymd);
  const label = day.toLocaleDateString("en-US", { month: "short", day: "numeric" });
  await expect(due).toContainText(label);

  await pickView(tracker(page), "Gantt");
  const bar = tracker(page).locator(".dbui-tl-bar").filter({ hasText: "Prepare launch post" });
  await expect(bar).toBeVisible();
  await expect(tracker(page).getByRole("button", { name: /^No date/ })).toContainText("0");
  // verschieben (Alt →): die Fälligkeit wandert einen Tag, ein Beginn entsteht nicht
  await bar.focus();
  await page.keyboard.press("Alt+ArrowRight");
  await pickView(tracker(page), "All tasks");
  const next = new Date(day);
  next.setDate(next.getDate() + 1);
  await expect(await cell(page, "Prepare launch post", "Due")).toContainText(next.toLocaleDateString("en-US", { month: "short", day: "numeric" }));
});

test("Tasks: Abhängigkeit im Gantt ziehen und über das Menü der wartenden Aufgabe wieder lösen", async ({ page }) => {
  // Breit genug, dass neben Leiste und Spalte des Bereichs beide Balken auf der Zeitachse Platz haben.
  await page.setViewportSize({ width: 1440, height: 900 });
  await openTasks(page);
  await addTask(page, "Design the page");
  await addTask(page, "Build the page");
  await page.keyboard.press("Escape");
  await pickView(tracker(page), "Gantt");
  const scroll = tracker(page).locator(".dbui-tl-scroll");
  await expect(scroll).toBeVisible();
  const box = (await scroll.boundingBox())!;
  const place = async (title: string, dx: number) => {
    const b = (await tracker(page).locator(".dbui-tl-side").getByText(title).first().boundingBox())!;
    await page.mouse.move(b.x + 10, b.y + 8);
    await page.mouse.down();
    await page.mouse.move(box.x + dx, box.y + 150, { steps: 8 });
    await page.mouse.up();
    await expect(tracker(page).locator(".dbui-tl-bar").filter({ hasText: title })).toBeVisible();
  };
  await place("Design the page", 260);
  await place("Build the page", 520);
  const from = tracker(page).locator(".dbui-tl-bar").filter({ hasText: "Design the page" });
  const to = tracker(page).locator(".dbui-tl-bar").filter({ hasText: "Build the page" });
  await from.hover();
  const dot = (await from.getByTestId("bar-connect").boundingBox())!;
  const target = (await to.boundingBox())!;
  await page.mouse.move(dot.x + dot.width / 2, dot.y + dot.height / 2);
  await page.mouse.down();
  await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2, { steps: 8 });
  await page.mouse.up();
  const link = page.getByTestId("timeline-links").locator(".dbui-tl-link");
  await expect(link).toHaveCount(1);
  // lösen: Rechtsklick auf die wartende Aufgabe
  await to.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Stop waiting for “Design the page”" }).click();
  await expect(link).toHaveCount(0);
  // die Aufgabe, auf die niemand wartet, bietet nichts zum Lösen an
  await from.click({ button: "right" });
  await expect(page.getByRole("menu", { name: "Row actions" })).toBeVisible();
  await expect(page.getByTestId("row-unblock")).toHaveCount(0);
});

test("Home: einem fertigen Lauf nachfassen und seine Aufgabe öffnen, ohne Home zu verlassen", async ({ page }) => {
  await openTasks(page);
  await addTask(page, "Call tax advisor");
  await page.keyboard.press("Escape");
  const rowID = await tracker(page).getByRole("row").filter({ hasText: "Call tax advisor" }).getAttribute("data-row-id");
  expect(rowID).toBeTruthy();
  await page.waitForFunction(() => "__basedTasks" in globalThis);
  await hook(page, "useAgentScript", [{ text: "Appointment on 12 January, 10:00." }]);
  await agents(page, { op: "delegate", to: { agentID: "00000000-0000-4000-8000-0000000a6e17" }, text: "Call tax advisor", rowID });
  await page.goto("/#home");
  await expect(page.getByTestId("home")).toBeVisible();
  const finished = group(page, "finished").getByTestId("home-row");
  await expect(finished.filter({ hasText: "Call tax advisor" })).toBeVisible({ timeout: 15_000 });
  await finished.filter({ hasText: "Call tax advisor" }).click();
  const preview = page.getByTestId("home-preview");
  await expect(preview).toContainText("Appointment on 12 January");
  await expect(preview.getByRole("button", { name: "Open task" })).toBeVisible();
  // F richtet das Eingabefeld auf diesen Lauf
  await hook(page, "useAgentScript", [{ text: "Sent the statements." }]);
  await page.getByTestId("home-list").focus();
  await page.keyboard.press("f");
  await expect(field(page)).toBeFocused();
  await expect(field(page)).toHaveAttribute("placeholder", "Follow up on “Call tax advisor”…");
  await field(page).fill("Send them last year's statements");
  await field(page).press("Enter");
  // der Folgeauftrag läuft beim selben Agenten, steht danach unter „Finished“ und ist gewählt
  await expect(finished.filter({ hasText: "Send them last year's statements" })).toBeVisible({ timeout: 15_000 });
  await expect(preview).toContainText("Sent the statements.");
  await expect(field(page)).toHaveAttribute("placeholder", /^Ask Based|next step/);
  // „Open task“ führt zur Aufgabe, an der beide Läufe hängen
  await preview.getByRole("button", { name: "Open task" }).click();
  await expect(page.getByLabel("Page title")).toHaveValue("Call tax advisor");
});

test("Home: offene Kästchen aus Seiten stehen in der Liste, abhakbar und als Aufgabe (BSD-686)", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("based.newEditor", "true"));
  await openHome(page);
  // eine Seite mit zwei offenen und einem abgehakten Kästchen, im Editor getippt
  const id = await page.evaluate(() => (globalThis as unknown as Hooks).__based.client.command({ op: "createPage", title: "Trip to Vienna" }) as Promise<string>);
  await page.goto(`/#page-${id}`);
  const editor = page.getByTestId("block-editor");
  await editor.getByTestId("block-editor-tail").click();
  await page.keyboard.type("[] Book the train");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Print tickets");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Pack");
  await expect(editor.locator('.bx2-block[data-type="todo"]')).toHaveCount(3);
  await editor.locator('.bx2-block[data-type="todo"]').filter({ hasText: "Pack" }).getByRole("checkbox").click();
  const todos = group(page, "open");
  await page.goto("/#home");
  await expect(page.getByTestId("home")).toBeVisible();
  await expect(todos.getByTestId("home-row")).toHaveCount(2);
  await expect(todos).toContainText("Book the train");
  await expect(todos).not.toContainText("Pack");
  // abhaken mit „e“: weg aus der Liste, in der Seite abgehakt
  await todos.getByTestId("home-row").filter({ hasText: "Book the train" }).click();
  await expect(page.getByTestId("home-preview")).toContainText("To-do in Trip to Vienna");
  await page.getByTestId("home-preview").getByRole("button", { name: /^Mark done/ }).click();
  await expect(todos.getByTestId("home-row")).toHaveCount(1);
  // als Aufgabe: steht danach unter „No date“ und im Bereich Tasks, das Kästchen ist erledigt
  await todos.getByTestId("home-row").filter({ hasText: "Print tickets" }).click();
  await page.getByTestId("home-preview").getByRole("button", { name: "Turn into task" }).click();
  await expect(todos.getByTestId("home-row")).toHaveCount(1);
  await expect(group(page, "open").getByTestId("home-row").filter({ hasText: "Print tickets" })).toBeVisible();
  await openTasks(page);
  await expect(tracker(page).getByRole("row").filter({ hasText: "Print tickets" })).toBeVisible();
});

// ADR 0017 Stufe B: Home fragt die Kästchen beim Start. Mit „Fast start“ darf das nicht den ganzen Workspace in den
// Speicher holen (scale-perf.spec.ts misst es mit 100 000 Records ohne Kästchen; hier der Ablauf mit Inhalt): die
// Kästchen kommen aus der Datei, Abhaken und neu Getipptes führt der Index des Workers nach.
test("Home mit Fast start: offene Kästchen stehen in der Liste, abhakbar, neue kommen dazu – ohne alles zu laden", async ({ page, browserName }) => {
  test.skip(browserName === "webkit", "WebKit hat im flüchtigen Testprofil kein OPFS (kein Workspace im Browser)");
  await page.addInitScript(() => { localStorage.setItem("based.newEditor", "true"); localStorage.setItem("based.lazyStore", "true"); });
  await openHome(page);
  const id = await page.evaluate(() => (globalThis as unknown as Hooks).__based.client.command({ op: "createPage", title: "Trip to Vienna" }) as Promise<string>);
  await page.goto(`/#page-${id}`);
  const editor = page.getByTestId("block-editor");
  await editor.getByTestId("block-editor-tail").click();
  await page.keyboard.type("[] Book the train");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Print tickets");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Pack");
  await expect(editor.locator('.bx2-block[data-type="todo"]')).toHaveCount(3);
  await editor.locator('.bx2-block[data-type="todo"]').filter({ hasText: "Pack" }).getByRole("checkbox").click();
  await page.evaluate(() => (globalThis as unknown as { __based: { client: { settled(): Promise<void> } } }).__based.client.settled());
  // Neustart auf Home: jetzt liegt nur das Gerüst im Speicher, die Kästchen stehen in der Datei
  await page.goto("/#home");
  await page.reload();
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  const info = () => page.evaluate(() => (globalThis as unknown as { __based: { client: { command(c: unknown): Promise<{ partial: boolean; loadedBlocks: number; totalBlocks: number; fullLoads: string[] }> } } }).__based.client.command({ op: "storeInfo" }));
  const todos = group(page, "open");
  await expect(todos.getByTestId("home-row")).toHaveCount(2);
  await expect(todos).toContainText("Book the train");
  await expect(todos).toContainText("Print tickets");
  await expect(todos).not.toContainText("Pack");
  const booted = await info();
  expect(booted.partial).toBe(true);
  expect(booted.fullLoads, "Home lädt für die Kästchen nicht alles").toEqual([]);
  expect(booted.loadedBlocks, "die Kästchen selbst bleiben in der Datei").toBeLessThan(booted.totalBlocks);
  // abhaken: weg aus der Liste
  await todos.getByTestId("home-row").filter({ hasText: "Book the train" }).click();
  await page.getByTestId("home-preview").getByRole("button", { name: /^Mark done/ }).click();
  await expect(todos.getByTestId("home-row")).toHaveCount(1);
  // ein neues Kästchen in der Seite steht danach auf Home
  await page.goto(`/#page-${id}`);
  await expect(editor.locator('.bx2-block[data-type="todo"]')).toHaveCount(3);
  await editor.getByTestId("block-editor-tail").click();
  await page.keyboard.type("[] Buy a map");
  await expect(editor.locator('.bx2-block[data-type="todo"]')).toHaveCount(4);
  await page.goto("/#home");
  await expect(todos.getByTestId("home-row")).toHaveCount(2);
  await expect(todos).toContainText("Buy a map");
  await expect(todos).not.toContainText("Book the train");
  const used = await info();
  expect(used.partial).toBe(true);
  expect(used.fullLoads, "Abhaken und neue Kästchen laden nicht alles").toEqual([]);
});

test("Projektseite: Aufgaben des Projekts, zur Zeitachse im Bereich Tasks", async ({ page }) => {
  await openHome(page);
  await hook(page, "useRules", 0);
  const project = await agents<{ id: string }>(page, { op: "createProject", name: "Publit launch", goal: "Launch post and pricing page" });
  // eine Aufgabe für das Projekt vom Hauptagenten: die Option „Project“ entsteht und ist mit dem Projekt verbunden
  const made = await page.evaluate(async (projectID) => {
    const c = (globalThis as unknown as { __based: { client: { command(c: unknown): Promise<unknown>; agents(a: unknown): Promise<unknown> } } }).__based.client;
    await c.command({ op: "ensureTasks" });
    return c.agents({ op: "delegate", to: { agentID: "00000000-0000-4000-8000-0000000a6e17" }, text: "Write the launch post", projectID });
  }, project.id);
  expect(made).toBeTruthy();
  await page.goto(`/#project-${project.id}`);
  const tasks = page.getByTestId("project-tasks");
  await expect(tasks).toContainText("Write the launch post");
  await expect(page.getByTestId("project-progress")).toContainText("0 of 1 tasks done");
  // „Open timeline“ (Abschnitt Roadmap) öffnet Tasks, gefiltert auf das Projekt, im Gantt
  await page.getByTestId("project-roadmap").getByRole("button", { name: "Open timeline" }).click();
  await expect(tracker(page)).toBeVisible();
  await expect(page.getByTestId("tasks-count")).toContainText("Publit launch");
  await expect(tracker(page).getByRole("tab", { name: "Gantt", exact: true })).toHaveAttribute("aria-selected", "true");
});

test("Tasks: eine Aufgabe wiederholt sich – beim Erledigen entsteht die nächste, beim Wiederöffnen verschwindet sie", async ({ playwright, browserName, baseURL }) => {
  // Der Test lädt neu: WebKit hat OPFS nur in einem dauerhaften Profil, sonst wäre der Workspace danach leer.
  const dir = mkdtempSync(join(tmpdir(), "based-repeat-"));
  const ctx = await playwright[browserName].launchPersistentContext(dir, { baseURL: baseURL! });
  const page = ctx.pages()[0] ?? (await ctx.newPage());
  try {
  await openTasks(page);
  await addTask(page, "Water the plants");
  await page.keyboard.press("Escape");
  const due = await cell(page, "Water the plants", "Due");
  const day = new Date();
  day.setDate(day.getDate() + 3);
  const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const label = (d: Date) => d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
  await typeDue(page, due, ymd(day));
  await expect(due).toContainText(label(day));

  const rows = tracker(page).getByRole("row").filter({ hasText: "Water the plants" });
  // „Repeat“ steht im Zeilenmenü, auch bevor es das Feld gibt
  await rows.first().click({ button: "right" });
  await expect(page.getByTestId("row-repeat")).toContainText("Never");
  await page.getByTestId("row-repeat").click();
  await page.getByTestId("row-repeat-weekly").click();
  await rows.first().click({ button: "right" });
  await expect(page.getByTestId("row-repeat")).toContainText("Weekly");
  await page.keyboard.press("Escape");
  await expect(rows).toHaveCount(1);

  const setStatus = async (row: ReturnType<typeof rows.first>, name: string) => {
    await row.click({ button: "right" });
    await page.getByRole("menuitem", { name: /^Status/ }).click();
    await page.getByRole("menuitem", { name, exact: true }).click();
  };
  // der Status steht als Kreis vor dem Namen (elements.md, Punkt 8)
  const withStatus = (name: string) => rows.filter({ has: page.getByRole("button", { name: `Status: ${name}` }) });
  await setStatus(rows.first(), "Completed");
  // die nächste Aufgabe: gleicher Titel, eine Woche später, noch nicht begonnen
  await expect(rows).toHaveCount(2);
  const next = new Date(day);
  next.setDate(next.getDate() + 7);
  const follow = rows.filter({ hasText: label(next) });
  await expect(follow).toHaveCount(1);
  await expect(withStatus("Not started").filter({ hasText: label(next) })).toHaveCount(1);
  await expect(withStatus("Completed")).toHaveCount(1);
  // nach dem Neuladen steht beides noch da, nichts doppelt
  await openTasks(page);
  await expect(rows).toHaveCount(2);

  // versehentlich erledigt: wieder öffnen nimmt die unberührte Nachfolgerin zurück
  await setStatus(withStatus("Completed"), "In progress");
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText(label(day));
  } finally {
    await ctx.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
