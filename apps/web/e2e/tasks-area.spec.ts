// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test, type Page } from "@playwright/test";
// WebKit hat OPFS nur in einem dauerhaften Profil: was ein Neuladen überstehen muss, läuft dort.
import { test as stored } from "./replay/fixture.js";
import { pickView, viewNames } from "./pick-view.js";

// Bereich „Tasks“ (Elija 11.12.2026, Stand wie Macro): der Aufgaben-Tracker des Workspaces mit Liste, Board, Gantt,
// Projekten und Kalender; ein Agent als Zuständiger übernimmt die Aufgabe (Scripted-Engine, ohne Netz), das Ergebnis
// steht danach in der Aufgabe und sie ist „In review“. Daneben „Requests“, die Auftragsliste an den Hauptagenten.
// Fotos (BASED_SCREENSHOTS=1): test-results/screens/web-tasks-<zustand>-<theme>-<breite>.png.

const SIZES = [{ width: 1280, height: 820 }, { width: 900, height: 600 }, { width: 1728, height: 1000 }];

async function shots(page: Page, name: string, theme: string, browserName: string) {
  if (process.env.BASED_SCREENSHOTS !== "1" || browserName !== "chromium") return;
  for (const size of SIZES) {
    await page.setViewportSize(size);
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    await page.mouse.move(0, 0);
    await page.screenshot({ path: `test-results/screens/web-tasks-${name}-${theme}-${size.width}.png` });
  }
  await page.setViewportSize(SIZES[0]!);
}

async function fits(page: Page) {
  for (const size of SIZES) {
    await page.setViewportSize(size);
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  }
  await page.setViewportSize(SIZES[0]!);
}

async function open(page: Page) {
  await page.goto("/#tasks");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await expect(page.getByTestId("tasks-tracker")).toBeVisible();
}

const hook = (page: Page, fn: string, ...args: unknown[]) =>
  page.evaluate(([f, a]) => ((globalThis as unknown as { __basedTasks: Record<string, (...x: unknown[]) => void> }).__basedTasks[f as string]!)(...(a as unknown[])), [fn, args] as const);

/** Neue Aufgabe über „New“ unter der Tabelle; der Titel wird direkt getippt. */
async function addTask(page: Page, title: string) {
  const tracker = page.getByTestId("tasks-tracker");
  await tracker.getByRole("button", { name: "New", exact: true }).last().click();
  await page.waitForFunction(() => { const a = document.activeElement as HTMLElement | null; return !!a && (a.tagName === "INPUT" || a.tagName === "TEXTAREA" || a.isContentEditable); });
  await page.keyboard.type(title);
  await page.keyboard.press("Enter");
  await expect(tracker.getByRole("row").filter({ hasText: title })).toBeVisible();
}

/** Zelle einer Aufgabe in der Spalte mit diesem Namen (Tabelle „All tasks“). */
async function cell(page: Page, title: string, column: string) {
  const tracker = page.getByTestId("tasks-tracker");
  const names = await tracker.getByRole("columnheader").allInnerTexts();
  const i = names.findIndex((n) => n.trim() === column);
  expect(i).toBeGreaterThanOrEqual(0);
  return tracker.getByRole("row").filter({ hasText: title }).getByRole("gridcell").nth(i);
}

/** Der Kreis vor dem Namen: seit 22.12.2026 (v13) ist „All tasks“ nach Status gruppiert und hat dafür keine Spalte. */
const stage = (page: Page, title: string) => page.getByTestId("tasks-tracker").getByRole("row").filter({ hasText: title }).locator(".dbui-row-status");

for (const theme of ["light", "dark"] as const) {
  test(`Tasks: Tracker mit fünf Ansichten, Agent übernimmt eine Aufgabe (${theme})`, async ({ page, browserName }) => {
    test.setTimeout(90_000);
    await page.addInitScript((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
    await page.setViewportSize(SIZES[0]!);
    await open(page);
    const screen = page.getByTestId("tasks-screen");
    const tracker = page.getByTestId("tasks-tracker");
    await expect(page.getByRole("heading", { name: "Tasks", level: 1 })).toBeVisible();
    expect((await viewNames(tracker)).sort()).toEqual(["All tasks", "Board", "By project", "Calendar", "Gantt"]);
    for (const column of ["Name", "Priority", "Due", "Project", "Assignee"]) await expect(tracker.getByRole("columnheader").getByRole("button", { name: column, exact: true })).toBeVisible();
    await expect(page.getByTestId("tasks-count")).toHaveCount(0);
    await shots(page, "empty", theme, browserName);

    // zwei Aufgaben: neu = „Not started“; Priorität setzen
    await addTask(page, "Compare three calendar APIs");
    await addTask(page, "Write the launch post for Based with a very long title that has to be cut off somewhere in the row");
    await expect(page.getByTestId("tasks-count")).toHaveText("2 open");
    await expect(stage(page, "Compare three")).toHaveAccessibleName("Status: " + "Not started");
    await (await cell(page, "Compare three", "Priority")).click();
    await page.getByRole("option", { name: "High" }).click();
    await page.keyboard.press("Escape");
    await expect(await cell(page, "Compare three", "Priority")).toHaveText("High");

    // Agent als Zuständiger: der Hauptagent übernimmt (Skript statt Modell), Ergebnis in der Aufgabe, „In review“
    await page.waitForFunction(() => "__basedTasks" in globalThis);
    await hook(page, "useAgentScript", [{ text: "Google Calendar, CalDAV and Microsoft Graph compared: CalDAV covers iCloud." }]);
    const assignee = await cell(page, "Compare three", "Assignee");
    await assignee.scrollIntoViewIfNeeded();
    await assignee.click();
    await page.getByTestId("person-agent").filter({ hasText: "Main agent" }).click();
    await page.keyboard.press("Escape");
    await expect(assignee).toHaveText(/Main agent/);
    await expect(stage(page, "Compare three")).toHaveAccessibleName("Status: " + "In review", { timeout: 15_000 });
    await expect(page.getByTestId("tasks-count")).toHaveText("2 open · 1 in review");
    await shots(page, "list", theme, browserName);
    await fits(page);

    // die Aufgabe ist ein Dokument: geöffnet zeigt sie das Ergebnis des Agenten
    await (await cell(page, "Compare three", "Name")).hover();
    await tracker.getByRole("button", { name: "Open Compare three calendar APIs" }).click();
    const peek = page.getByTestId("row-peek");
    await expect(peek).toContainText("Result from Main agent");
    await expect(peek).toContainText("CalDAV covers iCloud.");
    await shots(page, "task", theme, browserName);
    await page.keyboard.press("Escape");
    await expect(peek).toHaveCount(0);

    // Board: fünf Stufen wie bei Macro, die Aufgabe steht unter „In review“
    await pickView(tracker, "Board");
    for (const column of ["Not started", "In progress", "In review", "Completed", "Canceled"]) await expect(tracker.getByRole("region", { name: column, exact: true }).or(tracker.getByRole("group", { name: column, exact: true })).or(tracker.getByText(column, { exact: true })).first()).toBeVisible();
    await shots(page, "board", theme, browserName);
    await fits(page);

    // Gantt: Zeitachse von Start bis Due; Aufgaben ohne Datum warten in der Seitenleiste
    await pickView(tracker, "Gantt");
    await expect(tracker.getByText("Compare three calendar APIs").first()).toBeVisible();
    await shots(page, "gantt", theme, browserName);
    await fits(page);

    await pickView(tracker, "By project");
    await shots(page, "projects", theme, browserName);
    await fits(page);
    await pickView(tracker, "Calendar");
    await fits(page);

    // „Requests“: die Auftragsliste an den Hauptagenten; die Wahl bleibt beim Neuladen
    await page.getByTestId("tasks-nav-requests").click();
    await expect(screen.getByRole("heading", { name: "No requests yet" })).toBeVisible();
    await expect(page.getByTestId("tasks-tracker")).toHaveCount(0);
    await shots(page, "requests", theme, browserName);
    await fits(page);
    await page.getByTestId("tasks-nav-tasks").click();
    await expect(tracker.getByRole("tab", { selected: true })).toBeVisible();
    // Der Tracker ist auch eine gewöhnliche Seite im Seitenbaum (der steht außerhalb des Bereichs, hier: Home)
    await page.goto("/#home");
    await expect(page.getByRole("treeitem", { name: "Tasks", exact: true })).toBeVisible();
  });
}

// Elija 11.12.2026: alles tastaturbasiert. Im Bereich „Tasks“ ohne Maus: n legt an, j/k wandern, e schließt ab,
// Ziffern wechseln die Ansicht, Enter öffnet, Esc schließt.
test("Tasks nur mit der Tastatur: anlegen, wandern, öffnen, abschließen, Ansicht wechseln", async ({ page }) => {
  await page.setViewportSize(SIZES[0]!);
  await open(page);
  const tracker = page.getByTestId("tasks-tracker");
  const typing = () => page.waitForFunction(() => { const a = document.activeElement as HTMLElement | null; return !!a && (a.tagName === "INPUT" || a.tagName === "TEXTAREA" || a.isContentEditable); });
  // Der Fokus steht beim Öffnen in der Ansicht
  await expect(tracker.getByRole("grid")).toBeFocused();
  for (const title of ["First task", "Second task with j, k, e and n in it"]) {
    await page.keyboard.press("n");
    await typing();
    await page.keyboard.type(title);
    await page.keyboard.press("Enter");
    await expect(tracker.getByRole("row").filter({ hasText: title })).toBeVisible();
  }
  await expect(page.getByTestId("tasks-count")).toHaveText("2 open");
  const active = () => tracker.getByRole("grid").evaluate((g) => document.getElementById(g.getAttribute("aria-activedescendant") ?? "")?.closest("[role=row]")?.textContent ?? "");
  await expect(tracker.getByRole("grid")).toBeFocused();
  await expect.poll(active).toContain("Second task");
  await page.keyboard.press("k");
  await expect.poll(active).toContain("First task");
  await page.keyboard.press("j");
  await expect.poll(active).toContain("Second task");
  await page.keyboard.press("k");
  await page.keyboard.press("e");
  await expect(stage(page, "First task")).toHaveAccessibleName("Status: " + "Completed");
  await expect(page.getByTestId("tasks-count")).toHaveText("1 open");
  // Enter auf dem Namen öffnet die Aufgabe, Esc schließt sie
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("row-peek")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("row-peek")).toHaveCount(0);
  // 2 = Board, j setzt den Fokus auf eine Karte, e schließt sie ab; 1 = zurück zur Liste
  await page.keyboard.press("2");
  await expect(tracker.getByRole("tab", { name: "Board", exact: true })).toHaveAttribute("aria-selected", "true");
  await expect.poll(() => page.evaluate(() => !!document.activeElement?.closest("[data-row-id]"))).toBe(true);
  await page.keyboard.press("e");
  await page.keyboard.press("1");
  await expect(tracker.getByRole("tab", { name: "All tasks", exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByTestId("tasks-count")).toHaveCount(0);
});

// Eigene Leiste des Bereichs (wie Macro): Aufgaben oder Aufträge und die Projekte des Trackers. Die Ansichten (Liste,
// Board, Gantt …) stehen seit 13.12.2026 nur noch als Reiter über dem Tracker, nicht ein zweites Mal in der Leiste; der
// Umschalter Tasks/Requests im Kopf fehlt, solange die Leiste steht (eine Stelle je Ziel).
for (const theme of ["light", "dark"] as const) {
  test(`Tasks: eigene Leiste mit Orten, Ansichten nur als Reiter (${theme})`, async ({ page, browserName }) => {
    await page.addInitScript((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
    await page.setViewportSize(SIZES[0]!);
    await open(page);
    const side = page.getByTestId("area-sidebar");
    const tracker = page.getByTestId("tasks-tracker");
    await expect(side).toBeVisible();
    await expect(side.getByTestId("tasks-nav-tasks")).toHaveAttribute("aria-current", "page");
    // jedes Ziel nur einmal: keine Ansichten in der Leiste, kein Tasks/Requests-Umschalter im Kopf
    await expect(side.getByRole("region", { name: "Views" })).toHaveCount(0);
    await expect(page.getByTestId("tasks-screen").getByRole("radio", { name: /^Requests/ })).toHaveCount(0);
    await pickView(tracker, "Gantt");
    await expect(tracker.getByRole("tab", { name: "Gantt", exact: true })).toHaveAttribute("aria-selected", "true");
    await pickView(tracker, "All tasks");
    await addTask(page, "Plan the launch");
    await fits(page);
    await shots(page, "sidebar", theme, browserName);
    // Requests: die Leiste wechselt den Inhalt, Ansichten gehören nur zum Tracker
    await side.getByTestId("tasks-nav-requests").click();
    await expect(page.getByTestId("tasks-screen")).toHaveAttribute("data-tab", "requests");
    await expect(side.getByRole("region", { name: "Views" })).toHaveCount(0);
    await side.getByTestId("tasks-nav-tasks").click();
    await expect(tracker).toBeVisible();
  });
}

// Abhängigkeiten im Gantt (wie Macro): „Blocked by“ verbindet zwei Aufgaben; die Zeitleiste zeichnet den Pfeil vom
// Ende der einen zum Anfang der anderen. Beginnt die wartende Aufgabe zu früh, ist der Pfeil rot.
for (const theme of ["light", "dark"] as const) {
  test(`Tasks: Abhängigkeit im Gantt als Pfeil, zu früher Beginn fällt auf (${theme})`, async ({ page, browserName }) => {
    await page.addInitScript((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
    await page.setViewportSize(SIZES[0]!);
    await open(page);
    const tracker = page.getByTestId("tasks-tracker");
    await addTask(page, "Design the page");
    await addTask(page, "Build the page");
    await page.keyboard.press("Escape");
    await pickView(tracker, "Gantt");
    const scroll = page.getByTestId("timeline-scroll");
    await expect(scroll).toBeVisible();
    const box = (await scroll.boundingBox())!;
    // Aus „No date“ auf die Achse ziehen: erst Design, rechts davon Build
    const place = async (title: string, dx: number) => {
      const b = (await tracker.locator(".dbui-tl-side").getByText(title).first().boundingBox())!;
      await page.mouse.move(b.x + 10, b.y + 8);
      await page.mouse.down();
      await page.mouse.move(box.x + dx, box.y + 150, { steps: 8 });
      await page.mouse.up();
      await expect(tracker.locator(".dbui-tl-bar").filter({ hasText: title })).toBeVisible();
    };
    // Die Spalte des Bereichs steht seit 24.12.2026 neben der Leiste: Ziele im sichtbaren Teil der Achse wählen.
    await place("Design the page", Math.round(box.width * 0.4));
    await place("Build the page", Math.round(box.width * 0.8));
    await expect(page.getByTestId("timeline-links")).toHaveCount(0);
    // In der Aufgabe: Blocked by → Design
    await tracker.locator(".dbui-tl-bar").filter({ hasText: "Build the page" }).click();
    const peek = page.getByTestId("row-peek");
    await expect(peek.getByText("Blocked by")).toBeVisible();
    await peek.getByRole("listitem").filter({ hasText: "Blocked by" }).getByText("Empty").click();
    await page.getByRole("option", { name: "Design the page" }).click();
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await expect(peek).toHaveCount(0);
    const link = page.getByTestId("timeline-links").locator(".dbui-tl-link");
    await expect(link).toHaveCount(1);
    await expect(link).not.toHaveClass(/late/);
    await fits(page);
    // Der Weg liegt unter Balken und Titeln (25. 12. 2026): Ist die Zeichnung anklickbar, trifft man dort trotzdem den Balken.
    expect(await tracker.locator(".dbui-tl-bar").evaluateAll((bars) => {
      const svg = document.querySelector<SVGElement>(".dbui-tl-links")!;
      svg.style.pointerEvents = "all";
      const hit = bars.map((el) => { const r = el.getBoundingClientRect(); return !!document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest(".dbui-tl-bar"); });
      svg.style.pointerEvents = "";
      return hit;
    })).toEqual([true, true]);
    await shots(page, "dependency", theme, browserName);
    // Zweite Abhängigkeit durch Ziehen: vom Punkt unter dem Balkenende von „Build“ auf „Ship“ – Ship wartet auf Build
    await pickView(tracker, "All tasks");
    await addTask(page, "Ship the page");
    await page.keyboard.press("Escape");
    await pickView(tracker, "Gantt");
    await expect(tracker.locator(".dbui-tl-side").getByText("Ship the page")).toBeVisible();
    await place("Ship the page", 400);
    const from = tracker.locator(".dbui-tl-bar").filter({ hasText: "Build the page" });
    await from.hover();
    const dot = (await from.getByTestId("bar-connect").boundingBox())!;
    const ship = (await tracker.locator(".dbui-tl-bar").filter({ hasText: "Ship the page" }).boundingBox())!;
    await page.mouse.move(dot.x + dot.width / 2, dot.y + dot.height / 2);
    await page.mouse.down();
    await page.mouse.move(ship.x + ship.width / 2, ship.y + ship.height / 2, { steps: 8 });
    await expect(tracker.locator(".dbui-tl-bar.link-target")).toHaveCount(1);
    await expect(page.getByTestId("timeline-links").locator(".pending")).toHaveCount(1);
    // Foto mitten im Ziehen (nur 1280, der Zeiger bleibt auf Ship)
    if (process.env.BASED_SCREENSHOTS === "1" && browserName === "chromium") await page.screenshot({ path: `test-results/screens/web-tasks-dependency-drag-${theme}-1280.png` });
    await page.mouse.up();
    await expect(link).toHaveCount(2);
    await expect(page.getByTestId("row-peek")).toHaveCount(0);
    // Build vor das Ende von Design ziehen: der Pfeil wird rot
    const bar = (await tracker.locator(".dbui-tl-bar").filter({ hasText: "Build the page" }).boundingBox())!;
    const design = (await tracker.locator(".dbui-tl-bar").filter({ hasText: "Design the page" }).boundingBox())!;
    await page.mouse.move(bar.x + bar.width / 2, bar.y + bar.height / 2);
    await page.mouse.down();
    await page.mouse.move(design.x + design.width / 2, bar.y + bar.height / 2, { steps: 10 });
    await page.mouse.up();
    await expect(link.first()).toHaveClass(/late/);
    await shots(page, "dependency-late", theme, browserName);
  });
}

// Projekte in der Leiste (wie Macro): ein Klick zeigt in allen Ansichten nur dieses Projekt, neue Aufgaben gehören
// dazu; nochmal klicken oder „Task list“ zeigt wieder alles.
for (const theme of ["light", "dark"] as const) {
  test(`Tasks: Projekt in der Leiste filtert alle Ansichten (${theme})`, async ({ page, browserName }) => {
    await page.addInitScript((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
    await page.setViewportSize(SIZES[0]!);
    await open(page);
    const tracker = page.getByTestId("tasks-tracker");
    const side = page.getByTestId("area-sidebar");
    await addTask(page, "Write the press release");
    await addTask(page, "Fix the login bug");
    // Projekt anlegen: in der Zelle tippen und mit Enter als neue Option übernehmen
    for (const [title, project] of [["Write the press release", "Launch"], ["Fix the login bug", "App"]] as const) {
      await (await cell(page, title, "Project")).click();
      await page.waitForFunction(() => document.activeElement?.tagName === "INPUT");
      await page.keyboard.type(project);
      await page.keyboard.press("Enter");
      await page.keyboard.press("Escape");
      await expect(await cell(page, title, "Project")).toHaveText(project);
    }
    const projects = side.getByRole("region", { name: "Projects" });
    await expect(projects.getByRole("button")).toHaveText(["Launch1", "App1"]);
    await projects.getByRole("button", { name: /^Launch/ }).click();
    // Titel bleibt der Bereich, das Projekt steht im Kopf neben der Anzahl
    await expect(page.getByTestId("tasks-count")).toHaveText("Launch · 1 open");
    await expect(tracker.getByRole("row").filter({ hasText: "Write the press release" })).toBeVisible();
    await expect(tracker.getByRole("row").filter({ hasText: "Fix the login bug" })).toHaveCount(0);
    // Neue Aufgabe gehört zum gewählten Projekt
    await addTask(page, "Book the photographer");
    await expect(await cell(page, "Book the photographer", "Project")).toHaveText("Launch");
    await expect(projects.getByRole("button", { name: /^Launch/ })).toHaveText("Launch2");
    await expect(page.getByTestId("tasks-count")).toHaveText("Launch · 2 open");
    // Auch Board und Gantt sind gefiltert
    await pickView(tracker, "Board");
    await expect(tracker.getByText("Fix the login bug")).toHaveCount(0);
    await expect(tracker.getByText("Book the photographer")).toBeVisible();
    await fits(page);
    await shots(page, "project", theme, browserName);
    // Nochmal klicken: alles wieder da
    await projects.getByRole("button", { name: /^Launch/ }).click();
    await expect(tracker.getByText("Fix the login bug")).toBeVisible();
    await expect(page.getByTestId("tasks-count")).not.toContainText("Launch");
    await expect(page.getByRole("heading", { name: "Tasks", level: 1 })).toBeVisible();
  });
}

// Swimlanes im Board (wie Macro): Bahnen je Projekt übereinander, Spalten je Status; eine Karte in eine andere Bahn
// ziehen ändert Projekt und Status zugleich.
for (const theme of ["light", "dark"] as const) {
  test(`Tasks: Board mit Swimlanes je Projekt, Karte wechselt Bahn und Spalte (${theme})`, async ({ page, browserName }) => {
    await page.addInitScript((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
    await page.setViewportSize(SIZES[0]!);
    await open(page);
    const tracker = page.getByTestId("tasks-tracker");
    for (const [title, project] of [["Write the press release", "Launch"], ["Book the photographer", "Launch"], ["Fix the login bug", "App"]] as const) {
      await addTask(page, title);
      await (await cell(page, title, "Project")).click();
      await page.waitForFunction(() => document.activeElement?.tagName === "INPUT");
      await page.keyboard.type(project);
      await page.keyboard.press("Enter");
      await page.keyboard.press("Escape");
      await expect(await cell(page, title, "Project")).toHaveText(project);
    }
    await pickView(tracker, "Board");
    await tracker.getByRole("button", { name: "View settings" }).click();
    const dlg = page.getByRole("dialog");
    await dlg.getByRole("menuitem", { name: "Group" }).click();
    await dlg.getByLabel("Swimlanes").selectOption({ label: "Project" });
    await page.keyboard.press("Escape");
    await expect(dlg).toHaveCount(0);
    const board = tracker.getByTestId("board");
    await expect(board.locator(".dbui-lane")).toHaveCount(2);
    const launch = board.getByRole("region", { name: "Project: Launch" });
    const app = board.getByRole("region", { name: "Project: App" });
    await expect(launch.locator(".dbui-card")).toHaveCount(2);
    await expect(app.locator(".dbui-card")).toHaveCount(1);
    await fits(page);
    await shots(page, "swimlanes", theme, browserName);
    // „Book the photographer“ nach App / In progress ziehen
    const card = launch.locator(".dbui-card").filter({ hasText: "Book the photographer" });
    await card.dragTo(app.getByRole("region", { name: "In progress" }));
    await expect(app.locator(".dbui-card")).toHaveCount(2);
    await expect(app.getByRole("region", { name: "In progress" }).locator(".dbui-card")).toHaveText(/Book the photographer/);
    await pickView(tracker, "All tasks");
    await expect(await cell(page, "Book the photographer", "Project")).toHaveText("App");
    await expect(stage(page, "Book the photographer")).toHaveAccessibleName("Status: " + "In progress");
    // Ein Schritt zurück: beides wieder wie vorher
    await page.keyboard.press("ControlOrMeta+z");
    await expect(await cell(page, "Book the photographer", "Project")).toHaveText("Launch");
    await expect(stage(page, "Book the photographer")).toHaveAccessibleName("Status: " + "Not started");
  });
}

// Polish 12.12.: Wer nach „n“ sofort tippt, war schneller als das Namensfeld – aus „Angebot“ wurde „gebot“, und das „n“
// legte eine zweite, leere Aufgabe an. Jetzt gehen die ersten Zeichen in den Namen.
test("Tasks: n und sofort tippen – kein Zeichen geht verloren, keine leere Aufgabe", async ({ page }) => {
  await page.setViewportSize(SIZES[0]!);
  await open(page);
  const tracker = page.getByTestId("tasks-tracker");
  await expect(tracker.getByRole("grid")).toBeFocused();
  for (const title of ["Steuer abgeben", "Angebot an Kunde schicken"]) {
    await page.keyboard.press("n");
    await page.keyboard.type(title);
    await page.keyboard.press("Enter");
    await expect(tracker.getByRole("row").filter({ hasText: title })).toBeVisible();
    await page.keyboard.press("Escape");
  }
  await expect(page.getByTestId("tasks-count")).toHaveText("2 open");
});

test("Tasks: Abzeichen zeigt, welcher Agent an einer Aufgabe arbeitet", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await open(page);
  await addTask(page, "Draft the weekly update");
  await page.waitForFunction(() => "__basedTasks" in globalThis);
  await hook(page, "useAgentScript", [{ text: "Here is the draft." }], 1500);
  const assignee = await cell(page, "Draft the weekly", "Assignee");
  await assignee.scrollIntoViewIfNeeded();
  await assignee.click();
  await page.getByTestId("person-agent").filter({ hasText: "Main agent" }).click();
  await page.keyboard.press("Escape");
  const tracker = page.getByTestId("tasks-tracker");
  await pickView(tracker, "Board");
  const badge = tracker.locator(".dbui-card").filter({ hasText: "Draft the weekly" }).getByTestId("task-agent-badge");
  await expect(badge).toHaveAttribute("data-presence", "working", { timeout: 10_000 });
  await expect(badge).toContainText("Main agent");
  await expect(badge).toContainText(/Working · <1 min/);
  if (process.env.BASED_SCREENSHOTS === "1") await page.screenshot({ path: "test-results/screens/web-tasks-agent-badge-light-1280.png" });
  await badge.click();
  await expect(page).toHaveURL(/#page-/);
  await page.goBack();
  // fertig: kein Abzeichen mehr, die Aufgabe steht in „In review“
  await expect(tracker.getByTestId("task-agent-badge")).toHaveCount(0, { timeout: 40_000 });
});

test("Tasks: Kommentar mit @Agent startet einen Lauf, die Antwort steht im Verlauf", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await open(page);
  await addTask(page, "Plan the offsite");
  await page.waitForFunction(() => "__basedTasks" in globalThis);
  await hook(page, "useAgentScript", [{ text: "Book the **cabin** for Friday." }]);
  const tracker = page.getByTestId("tasks-tracker");
  await (await cell(page, "Plan the offsite", "Name")).hover();
  await tracker.getByRole("button", { name: "Open Plan the offsite" }).click();
  const activity = page.getByTestId("row-peek").getByTestId("task-activity");
  await expect(activity).toContainText("No comments yet");
  await activity.getByRole("textbox", { name: /^Comment/ }).fill("@Main agent what should we book first?");
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect(activity.getByTestId("task-comment").first()).toContainText("what should we book first?");
  await expect(activity.getByTestId("task-run")).toHaveCount(1);
  await expect(activity.getByTestId("task-comment").nth(1)).toContainText("Book the cabin for Friday.", { timeout: 20_000 });
  await expect(activity.getByTestId("task-run")).toHaveAttribute("data-status", "done");
  await expect(activity.getByTestId("task-comment").nth(1)).toHaveAttribute("data-author", "agent");
  await expect(activity.getByTestId("task-comment").nth(1).locator("strong", { hasText: "cabin" })).toBeVisible(); // Markdown formatiert (25.12.2026)
  if (process.env.BASED_SCREENSHOTS === "1") await page.screenshot({ path: "test-results/screens/web-tasks-activity-light-1280.png" });
  // Nur der eigene Kommentar lässt sich ändern; die Antwort gehört zum Lauf.
  await expect(activity.getByRole("button", { name: "Comment actions" })).toHaveCount(1);
  await activity.getByRole("button", { name: "Comment actions" }).click();
  await page.getByRole("menuitem", { name: "Edit" }).click();
  await activity.getByLabel("Edit comment").fill("@Main agent what comes first?");
  await activity.getByRole("button", { name: "Save" }).click();
  await expect(activity.getByTestId("task-comment").first()).toContainText("what comes first?");
  await expect(activity.getByTestId("task-comment").first()).toContainText("edited");
  await expect(activity.getByTestId("task-run")).toHaveCount(1);
  // Schnellaktion: ein Klick fragt den Hauptagenten, ohne das Feld zu leeren
  await activity.getByTestId("task-quick").getByRole("button", { name: "Next steps" }).click();
  await expect(activity.getByTestId("task-comment").nth(2)).toContainText("@Main agent suggest the next three concrete steps");
  await expect(activity.getByTestId("task-run")).toHaveCount(2);
  // die Aufgabe bleibt, wie sie war: kein Ergebnis im Text, nicht „In review“
  await expect(page.getByTestId("row-peek")).not.toContainText("Result from");
});

test("Tasks: Unteraufgaben in der Aufgabe anlegen und öffnen", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await open(page);
  await addTask(page, "Launch the site");
  const tracker = page.getByTestId("tasks-tracker");
  await (await cell(page, "Launch the site", "Name")).hover();
  await tracker.getByRole("button", { name: "Open Launch the site" }).click();
  const subs = page.getByTestId("row-peek").getByTestId("task-subtasks");
  const field = subs.getByRole("textbox", { name: "New sub-task" });
  await field.fill("Write the post");
  await field.press("Enter");
  await field.fill("Record a video");
  await field.press("Enter");
  await expect(subs.getByTestId("task-subtask")).toHaveCount(2);
  await expect(subs).toContainText("0/2");
  if (process.env.BASED_SCREENSHOTS === "1") await page.screenshot({ path: "test-results/screens/web-tasks-subtasks-light-1280.png" });
  // Nicht angelegt (Astra, E2-002): der Name steht mit „Retry“ da und verdrängt nicht, was als Nächstes getippt wird.
  await page.evaluate(() => {
    const c = (globalThis as unknown as { __based: { client: { agents(q: { op: string }): Promise<unknown> } } }).__based.client;
    const ask = c.agents.bind(c);
    let once = true;
    c.agents = (q) => { if (q.op !== "addSubtask" || !once) return ask(q); once = false; return Promise.reject(new Error("busy")); };
  });
  await field.fill("Send the newsletter");
  await field.press("Enter");
  await field.fill("Next one");
  await expect(subs.getByRole("alert")).toContainText("“Send the newsletter” was not added.");
  if (process.env.BASED_SCREENSHOTS === "1") for (const theme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: theme });
    await page.waitForTimeout(400);
    await page.screenshot({ path: `test-results/screens/web-tasks-subtask-lost-${theme}-1280.png` });
  }
  await subs.getByRole("button", { name: "Add “Send the newsletter” again" }).click();
  await expect(subs.getByTestId("task-subtask")).toHaveCount(3);
  await expect(subs.getByRole("alert")).toHaveCount(0);
  await expect(field).toHaveValue("Next one");
  await subs.getByRole("button", { name: "Open sub-task: Write the post" }).click();
  await expect(page.locator("main")).toContainText("Write the post");
});

test("Tasks: Workflow – Agent je Status übernimmt und schiebt weiter", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await open(page);
  await addTask(page, "Check the invoice");
  await page.waitForFunction(() => "__basedTasks" in globalThis);
  await hook(page, "useAgentScript", [{ text: "Invoice checked, all fine." }]);
  await page.locator("body").click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("w");
  const dialog = page.getByTestId("tasks-workflow-dialog");
  await expect(dialog).toBeVisible();
  await dialog.getByTestId("workflow-handler-In review").getByRole("button").click();
  await page.getByRole("menuitem", { name: "Main agent" }).click();
  await dialog.getByRole("textbox", { name: /^Instructions/ }).fill("Check the numbers.");
  await dialog.getByTestId("workflow-next-In review").getByRole("button").click();
  await page.getByRole("menuitem", { name: "Completed" }).click();
  if (process.env.BASED_SCREENSHOTS === "1") await page.screenshot({ path: "test-results/screens/web-tasks-workflow-light-1280.png" });
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toHaveCount(0);
  await stage(page, "Check the invoice").click();
  await page.getByRole("menu", { name: "Set Status" }).getByRole("menuitem", { name: "In review" }).click();
  await expect(stage(page, "Check the invoice")).toHaveAccessibleName("Status: " + "Completed", { timeout: 20_000 });
});

test("Tasks: mehrere Aufgaben mit X markieren, Status gemeinsam setzen, löschen und zurückholen", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await open(page);
  for (const t of ["Alpha task", "Beta task", "Gamma task"]) await addTask(page, t);
  const tracker = page.getByTestId("tasks-tracker");
  await (await cell(page, "Alpha task", "Name")).click();
  await page.keyboard.press("Escape");
  await page.keyboard.press("x");
  await page.keyboard.press("j");
  await page.keyboard.press("x");
  const bar = tracker.getByTestId("selection-bar");
  await expect(bar).toContainText("2 selected");
  if (process.env.BASED_SCREENSHOTS === "1") await page.screenshot({ path: "test-results/screens/web-tasks-bulk-light-1280.png" });
  await bar.getByRole("button", { name: "Status" }).click();
  await page.getByRole("menuitem", { name: "In progress" }).click();
  await expect(tracker.locator("[data-group-head]").filter({ hasText: "In progress" }).locator(".dbui-count")).toHaveText("2");
  await bar.getByRole("button", { name: "Delete" }).click();
  await expect(tracker.getByText("Alpha task")).toHaveCount(0);
  await tracker.getByTestId("deleted-bar").getByRole("button", { name: /Undo/ }).click();
  await expect(tracker.getByText("Alpha task")).toHaveCount(1);
  await expect(tracker.getByText("Beta task")).toHaveCount(1);
});

// Designsprache v13 (22.12.2026): „All tasks“ steht nach Status gruppiert, ohne dass der Workspace dafür umgeschrieben wird.
// Der Kreis vor dem Namen und S ändern den Status, das „+“ am Gruppenkopf legt dort an, „None“ bleibt nach dem Neuladen.
stored("Tasks: nach Status gruppiert, Kreis und S ändern ihn, Gruppen lassen sich abschalten", async ({ page }) => {
  await page.setViewportSize(SIZES[0]!);
  await open(page);
  const tracker = page.getByTestId("tasks-tracker");
  await expect(tracker.locator("[data-group-head]")).toHaveCount(0);
  for (const t of ["Alpha task", "Beta task", "Gamma task"]) await addTask(page, t);
  const heads = () => tracker.locator("[data-group-head]").evaluateAll((all) => all.map((h) => h.querySelector(".dbui-pill")?.textContent));
  await expect.poll(heads).toEqual(["Not started"]);

  await stage(page, "Beta task").click();
  await page.getByRole("menu", { name: "Set Status" }).getByRole("menuitem", { name: "In review" }).click();
  await expect.poll(heads).toEqual(["In review", "Not started"]);
  await expect(tracker.getByRole("grid")).toBeFocused();
  // S auf der aktiven Zeile, Auswahl mit den Pfeilen
  await page.keyboard.press("j");
  await page.keyboard.press("s");
  const menu = page.getByRole("menu", { name: "Set Status" });
  await expect(menu).toBeVisible();
  await menu.getByRole("menuitem", { name: "Completed" }).click();
  await expect.poll(heads).toEqual(["In review", "Not started", "Completed"]);
  await expect(tracker.locator(".dbui-cell.title.done")).toHaveCount(1);

  // „+“ am Kopf: die neue Aufgabe hat gleich den Status der Gruppe
  const review = tracker.locator("[data-group-head]").filter({ hasText: "In review" });
  await review.hover();
  await review.getByRole("button", { name: "New in In review" }).click();
  await page.waitForFunction(() => document.activeElement?.matches("input, textarea, [contenteditable=true]"));
  await page.keyboard.type("Delta task");
  await page.keyboard.press("Enter");
  await expect(stage(page, "Delta task")).toHaveAccessibleName("Status: In review");

  // Ohne Gruppen: der Status steht wieder als Spalte, auch nach dem Neuladen
  await tracker.getByRole("button", { name: "Group", exact: true }).click();
  const grouping = page.getByRole("dialog", { name: "Grouping" });
  await grouping.getByRole("menuitem", { name: /^Group by/ }).click();
  await grouping.getByText("None", { exact: true }).click();
  await page.keyboard.press("Escape");
  await expect(tracker.locator("[data-group-head]")).toHaveCount(0);
  await expect(tracker.getByRole("columnheader").filter({ hasText: "Status" })).toBeVisible();
  await page.reload();
  await expect(tracker.getByRole("row").filter({ hasText: "Delta task" })).toBeVisible();
  await expect(tracker.locator("[data-group-head]")).toHaveCount(0);
});
