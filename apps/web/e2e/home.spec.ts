import { expect, test, type Locator, type Page } from "@playwright/test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { areaMore } from "./area-more.js";
import { classicHome } from "./classic-home.js";

// This spec is about the classic Home; Daily Home has its own (daily-home.spec.ts).
test.beforeEach(({ context }) => classicHome(context));

// Startseite als eine Liste (Elija 11.12.2026; vorher Zeitbogen, BSD-162/197/133) mit Auftragskarte am Composer, mit dem
// Scripted-Planer (`__basedTasks.useRules()`, ohne Netz): frischer Workspace → Leerzustand; Senden → Karte durchläuft
// ihre Zustände und landet in der Liste unter „Finished“; Rückfrage-Knopf; Undo; reine Frage; Freigabe unter „Needs
// you“ in der Vorschau; Agent- und Projekt-Detail; fällige Zeilen mit j/k, Enter und „e“; Neuladen. Screenshots
// hell/dunkel für Startseite, Kartenzustände und Details.

const call = (page: Page, fn: "useRules" | "setOnline" | "useAgentScript", ...args: unknown[]) =>
  page.evaluate(([f, a]) => ((globalThis as unknown as { __basedTasks: Record<string, (...x: unknown[]) => void> }).__basedTasks[f as string]!)(...(a as unknown[])), [fn, args] as const);

async function open(page: Page) {
  await page.goto("/");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await expect(page.getByTestId("home")).toBeVisible();
  await page.waitForFunction(() => "__basedTasks" in globalThis);
}

const field = (page: Page) => page.getByLabel("Tell Based", { exact: true });
const card = (page: Page) => page.getByTestId("home-task-card");

async function send(page: Page, text: string) {
  await field(page).fill(text);
  await field(page).press("Enter");
}

const row = (page: Page, text: string) => page.getByTestId("home-row").filter({ hasText: text });
const group = (page: Page, id: string) => page.locator(`[data-testid=home-group][data-group=${id}]`);
const goHome = (page: Page) => page.getByRole("navigation", { name: "Workspace" }).getByRole("button", { name: "Home" }).click();
const seedDue = (page: Page) => page.evaluate(() => (globalThis as unknown as { __based: { client: { command(c: unknown): Promise<string> } } }).__based.client.command({ op: "seedDueTasks" }));
test("Leerzustand → Senden → Karte durchläuft Zustände → landet; Undo; Rückfrage; Frage; Neuladen", { tag: "@smoke" }, async ({ playwright, browserName, baseURL }) => {
  // eigenes Profil: WebKit hat OPFS nur in einem dauerhaften Kontext
  const dir = mkdtempSync(join(tmpdir(), "based-home-"));
  const ctx = await playwright[browserName].launchPersistentContext(dir, { baseURL: baseURL! });
  await classicHome(ctx);
  try {
    const page = ctx.pages()[0] ?? (await ctx.newPage());
    await open(page);
    // frischer Workspace: ehrlicher Leerzustand
    await expect(page.getByTestId("home-empty")).toBeVisible();
    await expect(page.getByTestId("home-sentence")).toContainText("Nothing is running yet");
    // BSD-278: Kosten nur, wenn etwas angefallen ist (oder Agent-Details an)
    await expect(page.getByTestId("home-summary")).toHaveText("You are all caught up");
    await expect(page.getByTestId("home-row")).toHaveCount(0);

    // ohne Modell: Karte „Received“, wartet
    await send(page, "Write a page about green tea");
    await expect(card(page)).toHaveAttribute("data-phase", "received");
    await expect(page.getByTestId("home-task-head")).toHaveText("Saved · waiting: no model set up");
    await expect(field(page)).toHaveValue("");

    // Planer an (mit Pause): versteht → erledigt (Undo, Open page)
    await call(page, "useRules", 700);
    await expect(card(page)).toHaveAttribute("data-phase", "understanding");
    await expect(card(page).getByRole("status", { name: "Understanding" })).toBeVisible();
    await expect(card(page)).toHaveAttribute("data-phase", "done", { timeout: 10_000 });
    await expect(page.getByTestId("home-task-result")).toHaveText("Page “Write a page about green tea”");
    await expect(page.getByRole("navigation").getByText("Write a page about green tea")).toBeVisible();
    await card(page).getByRole("button", { name: "Undo" }).click();
    await expect(card(page)).toHaveAttribute("data-phase", "undone");
    await expect(page.getByRole("navigation").getByText("Write a page about green tea")).toHaveCount(0);
    await card(page).getByRole("button", { name: "Put card away" }).click();
    await expect(card(page)).toHaveCount(0);

    // Rückfrage-Knopf an der Karte
    await call(page, "useRules", 0);
    await send(page, "Add this to the project: swipe view for tasks");
    await expect(card(page)).toHaveAttribute("data-phase", "question", { timeout: 10_000 });
    await expect(card(page)).toContainText("Which project?");
    await card(page).getByRole("button", { name: "New project" }).click();
    await expect(card(page)).toHaveAttribute("data-phase", /proposal|done/, { timeout: 10_000 });
    if ((await card(page).getAttribute("data-phase")) === "proposal") await card(page).getByRole("button", { name: "Go ahead" }).click();
    await expect(card(page)).toHaveAttribute("data-phase", "done", { timeout: 10_000 });
    await expect(page.getByTestId("home-task-result")).toContainText("Filed into");

    // nächste Eingabe: die erledigte Karte steht in der Liste unter „Finished“, die neue am Composer
    await send(page, "Buy milk tomorrow");
    await expect(group(page, "finished").getByTestId("home-row").filter({ hasText: "swipe view for tasks" })).toBeVisible({ timeout: 10_000 });
    await expect(card(page)).toContainText("Buy milk tomorrow");
    await expect(card(page)).toHaveAttribute("data-phase", "done", { timeout: 10_000 });
    // Die Aufgabe selbst ist eine Zeile im Bereich Tasks und steht sofort unter „Tomorrow“ (Abnahme 22.12.2026);
    // nach der Haltezeit landet die Karte von selbst unter „Finished“
    await expect(group(page, "tomorrow").getByTestId("home-row").filter({ hasText: "Buy milk tomorrow" })).toBeVisible();
    await expect(group(page, "finished").getByTestId("home-row").filter({ hasText: "Buy milk tomorrow" })).toBeVisible({ timeout: 15_000 });
    await expect(card(page)).toHaveCount(0);
    await expect(page.getByTestId("home-empty")).toHaveCount(0);
    await expect(page.getByTestId("home-sentence")).toContainText("Based finished");

    // reine Frage: Antwort auf der Karte, „Save as page“ legt eine Seite an
    await send(page, "What is the capital of Portugal?");
    await expect(card(page)).toHaveAttribute("data-phase", "answered", { timeout: 10_000 });
    await expect(page.getByTestId("home-task-answer")).toContainText("You asked");
    await card(page).getByRole("button", { name: "Save as page" }).click();
    await expect(page.getByLabel("Page title")).toHaveValue("What is the capital of Portugal?");
    await page.getByRole("navigation", { name: "Workspace" }).getByRole("button", { name: "Home" }).click();
    await expect(card(page)).toHaveCount(0);

    // Fallback: ungültiger Plan → als Notiz abgelegt, Try again
    await send(page, "Some thought #invalid");
    await expect(card(page)).toHaveAttribute("data-phase", "fallback", { timeout: 10_000 });
    await expect(card(page).getByRole("button", { name: "Try again" })).toBeVisible();

    // Neuladen: Liste und Karte sind noch da
    await page.reload();
    await expect(page.getByTestId("home")).toBeVisible();
    await expect(group(page, "finished").getByTestId("home-row").filter({ hasText: "Buy milk tomorrow" })).toBeVisible();
    await expect(group(page, "tomorrow").getByTestId("home-row").filter({ hasText: "Buy milk tomorrow" })).toBeVisible();
    // Home beginnt mit dem Überblick; die offene Anfrage steht als eigener Abschnitt über den Projekten (24.12.2026)
    await expect(page.getByTestId("home-request-section")).toContainText("Some thought #invalid");
    await expect(card(page)).toHaveAttribute("data-phase", "fallback");
  } finally {
    await ctx.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Needs you in der Liste: Freigabe in der Vorschau → Agent-Detail → Allow; Ergebnis unter Finished", async ({ page }) => {
  await open(page);
  await call(page, "useRules", 0);
  // Unteragent will eine Seite anlegen → „Ask before edits“ fragt
  await call(page, "useAgentScript", [{ wait: 300 }, { tool: "create_page", input: { title: "Sync engines compared", markdown: "Automerge, Yjs, Loro." } }, { text: "Compared three sync engines." }]);
  await send(page, "Research open-source sync engines for Publit project");
  const asking = group(page, "needs").getByTestId("home-row").filter({ hasText: "sync engines" });
  await expect(asking).toContainText("Main agent wants to create a page", { timeout: 10_000 });
  await expect(asking).toHaveAttribute("data-kind", "approval");
  // was auf einen wartet, steht nicht zusätzlich unter „Running“
  await expect(group(page, "running")).toHaveCount(0);
  await expect(card(page)).toHaveCount(0);
  await expect(page.getByTestId("home-summary")).toContainText("1 needs you");
  await expect(page.getByTestId("home-sentence")).toContainText(/one thing needs you/i);

  // Auswahl → Vorschau rechts statt Composer; „Details“ → Agent-Detail
  await asking.click();
  const preview = page.getByTestId("home-preview");
  await expect(preview).toHaveAttribute("data-kind", "approval");
  await expect(page.getByTestId("home-keys")).toContainText(/Y\s*allow.*D\s*deny/);
  await expect(preview.getByTestId("approval-details")).toContainText("Sync engines compared");
  await page.setViewportSize({ width: 900, height: 600 });
  await expect(preview.getByTestId("approval-details").getByText("markdown", { exact: true })).toBeInViewport();
  await page.setViewportSize({ width: 1280, height: 820 });
  await expect(field(page)).toBeInViewport();
  // „Details“ öffnet die Seite des Laufs (Datenbank „Runs“); Zeitachse und Herkunft stehen im ganzen Protokoll
  await preview.getByRole("button", { name: "Details" }).click();
  await expect(page.getByTestId("run-row").getByRole("region", { name: "Needs you" })).toBeVisible();
  await page.getByTestId("run-row").getByRole("button", { name: "Open the full log of this run" }).click();
  const detail = page.getByTestId("agent-detail");
  await expect(detail).toBeVisible();
  await expect(detail.getByRole("heading", { level: 1 })).toContainText("sync engines");
  await expect(detail.getByTestId("timeline")).toBeVisible();
  // Die Enden der Achse stehen in einer Zeile (24.12.2026: „1 Jan“ stand unter „10 Dec“)
  const ends = await detail.getByTestId("timeline").locator(".axis > span").evaluateAll((els) => [els[0]!, els[els.length - 1]!].map((e) => Math.round(e.getBoundingClientRect().top)));
  expect(ends[0]).toBe(ends[1]);
  await expect(detail.getByTestId("agent-started-from")).toContainText("Research open-source sync engines");
  await expect(detail.getByRole("region", { name: "Needs you" })).toBeVisible();
  await page.goBack();
  await page.goBack();

  await page.getByTestId("home-list").focus();
  await page.keyboard.press("Home");
  await expect(asking).toHaveAttribute("data-open", "");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("run-row").getByRole("region", { name: "Needs you" })).toBeVisible();
  await page.goBack();
  await expect(asking).toBeVisible();

  // Allow in der Vorschau → Lauf endet, der Eintrag wandert nach „Finished“, der Composer ist zurück
  await asking.click();
  await page.getByTestId("home-approval").getByRole("button", { name: /^Allow( A)?$/ }).click();
  await expect(group(page, "needs")).toHaveCount(0);
  const finished = group(page, "finished").getByTestId("home-row").filter({ hasText: "sync engines" });
  await expect(finished).toBeVisible({ timeout: 10_000 });
  await expect(field(page)).toBeVisible();
  await expect(page.getByRole("navigation").getByText("Sync engines compared")).toBeVisible();
  // Enter öffnet das Ergebnis; „e“ nimmt es danach aus der Liste, Undo holt es zurück
  await finished.click();
  await page.keyboard.press("Enter");
  await expect(page.locator("article.page")).toContainText("Compared three sync engines.");
  await page.getByTestId("run-row").getByRole("button", { name: "Open the full log of this run" }).click();
  // Lauf als Zeitachse (Multica-Abgleich): Bahnen Modell und Werkzeuge, Schritte mit Uhrzeit und Dauer
  const lanes = page.getByTestId("run-lanes");
  await expect(lanes.getByTestId("run-lanes-chart")).toBeVisible();
  await expect(lanes.locator('.run-lane-bar[data-lane="tool"]')).toHaveCount(1);
  await expect(lanes.getByTestId("run-steps").locator(".run-step").first()).toContainText("create page");
  await expect(lanes.getByTestId("run-steps").locator(".run-step").first()).toContainText("Sync engines compared");
  await expect(lanes.getByTestId("run-steps").locator(".run-step").last()).toContainText("Wrote");
  if (process.env.BASED_SCREENSHOTS === "1") await lanes.screenshot({ path: "test-results/screens/web-run-lanes-light.png" });
  await lanes.locator('.run-lane-bar[data-lane="tool"]').press("Enter");
  await expect(lanes.getByTestId("run-steps").locator(".run-step").first()).toBeFocused();
  await page.goBack();
  await page.goBack();
  await finished.click();
  await page.keyboard.press("e");
  await expect(finished).toHaveCount(0);
  await page.getByTestId("home-toast").getByRole("button", { name: "Undo" }).click();
  await expect(finished).toBeVisible();
});

test("Projekt-Detail aus echten Records", async ({ page }) => {
  await open(page);
  await call(page, "useRules", 0);
  await send(page, "Add this to the project: offline maps");
  await expect(card(page)).toHaveAttribute("data-phase", "question", { timeout: 10_000 });
  await card(page).getByRole("button", { name: "New project" }).click();
  await expect(card(page)).toHaveAttribute("data-phase", /proposal|done/, { timeout: 10_000 });
  if ((await card(page).getAttribute("data-phase")) === "proposal") await card(page).getByRole("button", { name: "Go ahead" }).click();
  await expect(card(page)).toHaveAttribute("data-phase", "done", { timeout: 10_000 });
  const projectButton = card(page).getByRole("button", { name: /^Open / });
  await projectButton.click();
  const d = page.getByTestId("project-detail");
  await expect(d).toBeVisible();
  await expect(d.getByTestId("project-landed")).toContainText("offline maps");
  // Was der Hauptagent ablegt, steht im Text der Projektseite, der hier zum Schreiben offen ist
  await expect(d.getByTestId("project-body")).toContainText("offline maps");
  await expect(d.getByRole("region", { name: "Properties" })).toContainText("Active");
});

test("Work progress opens the matching row and respects the current view", async ({ page }) => {
  // abgeschaltet im Standard (steht schon im Satz oben), über „Customize this page“ wählbar
  await page.addInitScript(() => localStorage.setItem("based.layout.v1", JSON.stringify({ progress: true })));
  await open(page);
  await seedDue(page);
  const progress = page.getByTestId("work-progress");
  const first = progress.getByRole("button", { name: /Overdue/ });
  await first.click();
  await expect(page.getByTestId("home-row").filter({ hasText: "File the tax return" })).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Escape");
  // Was die Liste zeigt, steht in „Customize this page“
  const show = async (name: string) => {
    await areaMore(page, /^Customize this page/);
    const dialog = page.getByRole("form", { name: "Customize this page" });
    await dialog.getByRole("radio", { name, exact: true }).click();
    await dialog.getByRole("button", { name: "Done", exact: true }).click();
  };
  await show("Agents");
  // Nichts, was zählt: dann steht dort auch keine Null.
  await expect(progress).toHaveCount(0);
  await show("All");
  await expect(first).toBeVisible();
});

test("Fällige Zeilen in der Liste: Gruppen nach Zeit, j/k, Vorschau, Enter öffnet, „e“ hakt ab, Undo", async ({ page, browserName }) => {
  await open(page);
  await seedDue(page);
  await goHome(page);
  await expect(row(page, "Pay rent")).toBeVisible({ timeout: 10_000 });
  await expect(group(page, "overdue").getByTestId("home-row")).toHaveText(/File the tax return/);
  await expect(group(page, "today").getByTestId("home-row").filter({ hasText: "Pay rent" })).toContainText("Due tasks");
  await expect(group(page, "week").getByTestId("home-row")).toHaveText(/Plan the offsite/);
  // erledigte Zeile („Call the dentist“) steht nirgends
  await expect(row(page, "Call the dentist")).toHaveCount(0);
  await expect(page.getByTestId("home-row")).toHaveCount(4);
  await expect(page.getByTestId("home-empty")).toHaveCount(0);
  await expect(page.getByTestId("home-summary")).toHaveText("1 overdue · 4 in your list");
  await expect(page.getByTestId("home-sentence")).toContainText("Due today: Pay rent");

  // j/k wandern (auch ohne Fokus in der Liste), an den Enden bleibt die Auswahl stehen; Esc hebt sie auf
  const list = page.getByTestId("home-list");
  await list.focus();
  const selected = page.locator("[data-testid=home-row][aria-selected=true]");
  await page.keyboard.press("j");
  await expect(selected).toHaveText(/File the tax return/);
  await page.keyboard.press("k");
  await expect(selected).toHaveText(/File the tax return/);
  await page.keyboard.press("ArrowDown");
  await expect(selected).toHaveText(/Pay rent/);
  await expect(list).toHaveAttribute("aria-activedescendant", (await selected.getAttribute("id"))!);
  // Vorschau rechts: Datenbank, Datum, Inhalt der Zeile; der Composer bleibt erreichbar
  const preview = page.getByTestId("home-preview");
  await expect(preview.getByRole("heading", { name: "Pay rent" })).toBeVisible();
  await expect(preview).toContainText("Due tasks · due");
  await expect(page.getByTestId("home-preview-page")).toBeVisible();
  await expect(field(page)).toBeInViewport();
  // ein Rahmen zur Zeit: die gewählte Zeile trägt ihn, die Liste nicht
  expect(await list.evaluate((el) => getComputedStyle(el).outlineStyle)).toBe("none");
  expect(await selected.evaluate((el) => getComputedStyle(el).outlineStyle)).toBe("solid");
  await page.keyboard.press("Escape");
  await expect(selected).toHaveCount(0);
  await expect(field(page)).toBeVisible();

  // „e“ hakt die Zeile in ihrer Datenbank ab; die Auswahl rückt nach; Undo holt sie zurück
  await page.keyboard.press("j");
  await page.keyboard.press("e");
  await expect(row(page, "File the tax return")).toHaveCount(0);
  await expect(selected).toHaveText(/Pay rent/);
  const toast = page.getByTestId("home-toast");
  await expect(toast).toContainText("Marked done");
  await toast.getByRole("button", { name: "Undo" }).click();
  await expect(row(page, "File the tax return")).toBeVisible();
  await row(page, "File the tax return").click();
  await page.getByTestId("home-preview").getByRole("button", { name: "Mark done" }).click();
  await expect(row(page, "File the tax return")).toHaveCount(0);
  // der Haken steht in der Datenbank und überlebt ein Neuladen (WebKit behält den Workspace nur in einem dauerhaften Profil)
  if (browserName !== "webkit") await page.reload();
  await expect(row(page, "Pay rent")).toBeVisible({ timeout: 10_000 });
  await expect(row(page, "File the tax return")).toHaveCount(0);
  await expect(page.getByTestId("home-row")).toHaveCount(3);

  // Tippen im Composer wählt nichts aus; Enter auf der Auswahl öffnet die Zeile
  // ohne Neuladen (WebKit) steht noch die Auswahl mit ihrer Vorschau: Esc holt den Composer zurück
  await page.keyboard.press("Escape");
  await field(page).fill("jke");
  await expect(selected).toHaveCount(0);
  await field(page).fill("");
  await row(page, "Pay rent").click();
  await page.keyboard.press("Enter");
  await expect(page.getByLabel("Page title")).toHaveValue("Pay rent");
});

// Elija 11.12.2026: alles ohne Maus. „i“ springt in den Composer, Esc zurück in die Liste, Home/End zur ersten und
// letzten Zeile, „z“ nimmt „e“ zurück, „a“/„d“ beantworten eine Freigabe.
test("Home ganz mit der Tastatur: i zum Composer, Esc zurück, Home/End, e und z, Freigabe mit a", async ({ page }) => {
  await open(page);
  await seedDue(page);
  await goHome(page);
  await expect(row(page, "Pay rent")).toBeVisible({ timeout: 10_000 });
  const list = page.getByTestId("home-list");
  const selected = page.locator("[data-testid=home-row][aria-selected=true]");
  await list.focus();
  await page.keyboard.press("i");
  await expect(field(page)).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(list).toBeFocused();
  await page.keyboard.press("End");
  await expect(selected).toHaveText(/Plan the offsite/);
  await page.keyboard.press("Home");
  await expect(selected).toHaveText(/File the tax return/);
  await page.keyboard.press("e");
  await expect(row(page, "File the tax return")).toHaveCount(0);
  await expect(page.getByTestId("home-toast")).toContainText("Marked done");
  await page.keyboard.press("z");
  await expect(row(page, "File the tax return")).toBeVisible();
  await expect(page.getByTestId("home-toast")).toHaveCount(0);
  // mit Auswahl: „i“ schließt die Vorschau und steht im Composer
  await page.keyboard.press("j");
  await expect(page.getByTestId("home-preview")).toBeVisible();
  await page.keyboard.press("i");
  await expect(field(page)).toBeFocused();
  await expect(selected).toHaveCount(0);

  // Freigabe: Auftrag tippen, Esc, zur Zeile, „a“ erlaubt
  await call(page, "useRules", 0);
  await call(page, "useAgentScript", [{ wait: 300 }, { tool: "create_page", input: { title: "Sync engines compared", markdown: "Automerge, Yjs, Loro." } }, { text: "Compared three sync engines." }]);
  await page.keyboard.type("Research open-source sync engines for Publit project");
  await page.keyboard.press("Enter");
  const asking = group(page, "needs").getByTestId("home-row").filter({ hasText: "sync engines" });
  await expect(asking).toBeVisible({ timeout: 10_000 });
  await page.keyboard.press("Escape");
  await page.keyboard.press("Home");
  await expect(asking).toHaveAttribute("data-open", "");
  await expect(page.getByTestId("home-approval")).toBeVisible();
  // Abnahme A9 (22.12.2026): Y gilt für die gezeigte Freigabe, egal wo der Fokus steht (hier auf einem Knopf der
  // Vorschau; vorher nur mit Fokus in der Liste). Alle Fokus-Zustände: home-assign-approve.spec.ts.
  await page.getByTestId("home-approval").getByRole("button", { name: /^Deny/ }).focus();
  await page.keyboard.press("y");
  await expect(group(page, "needs")).toHaveCount(0, { timeout: 10_000 });
  await expect(group(page, "finished").getByTestId("home-row").filter({ hasText: "sync engines" })).toBeVisible({ timeout: 10_000 });
});


test("selected agenda dates stay legible with a direct path to Calendar", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("based.layout.v1", JSON.stringify({ calendar: true })));
  await page.setViewportSize({ width: 1280, height: 900 });
  await open(page);
  const agenda = page.getByTestId("home-agenda");
  await agenda.locator(".agenda-strip button").nth(1).click();
  for (const width of [1280, 900]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(agenda.getByRole("button", { name: "Calendar", exact: true })).toBeVisible();
    await expect(agenda.getByRole("button", { name: "All days", exact: true })).toBeVisible();
    await expect(agenda.locator(".agenda-strip li[data-active]")).toHaveCount(1);
    await expect.poll(() => agenda.locator(".agenda-strip li .t-meta").evaluateAll(nodes => {
      const boxes = nodes.map(node => node.getBoundingClientRect());
      return boxes.length === 7 && boxes.every((box, i) => box.width > 0 && (!i || box.left >= boxes[i - 1]!.right));
    })).toBe(true);
  }
});

// „Good morning“ (Elija 11.12.2026) in der einen Liste: Datum unter der Begrüßung, rechts die Woche als Grafik, Suche
// neben „New page“ und der Composer. Liste und rechte Spalte in drei Fenstergrößen, hell und dunkel.
// Fotos: test-results/screens/web-home-list-<theme>-<breite>.png und web-home-preview-<theme>-<breite>.png.
for (const theme of ["light", "dark"] as const) {
  test(`Good morning: Liste, Woche und Vorschau in drei Größen (${theme})`, async ({ page, browserName }) => {
    // Mit Kalender zeigt die Agenda die Woche; ohne ihn steht hier der Überblick „fällig je Tag“
    await page.addInitScript(() => localStorage.setItem("based.layout.v1", JSON.stringify({ recent: true, lastMeeting: false, calendar: false })));
    await page.addInitScript((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
    await page.setViewportSize({ width: 1280, height: 820 });
    await open(page);
    // frischer Workspace: Datum ja, Überblick nein, Leerzustand mit dem nächsten Schritt
    await expect(page.getByTestId("home-date")).toHaveText(new Date().toLocaleDateString("en-US", { weekday: "long", day: "numeric", month: "long" }));
    await expect(page.getByTestId("home-brief")).toHaveCount(0);
    await expect(page.getByTestId("home-empty")).toBeVisible();
    await expect(field(page)).toBeInViewport();
    // Suche auf Home öffnet Quick Find
    await page.getByTestId("home-notes").getByRole("button", { name: "Search" }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);

    await seedDue(page);
    await goHome(page);
    const brief = page.getByTestId("home-brief");
    await expect(brief).toBeVisible({ timeout: 10_000 });
    // „Ship the release“ (jetzt + 2 h) liegt kurz vor Mitternacht schon auf morgen
    await expect(page.getByTestId("brief-summary")).toHaveText(/^1 overdue · [12] due today · [12] in the next 6 days$/);
    // erledigte Zeile („Call the dentist“) zählt nirgends
    const chart = brief.getByTestId("brief-week");
    const label = (await chart.getAttribute("aria-label"))!;
    expect(label).toMatch(/^Due per day: today [12], /);
    expect([...label.matchAll(/ (\d+)(,|$)/g)].reduce((n, m) => n + Number(m[1]), 0)).toBe(3);
    await expect(chart.locator(".home-brief-day")).toHaveCount(7);
    // der höchste Balken füllt die Spur, leere Tage haben keinen
    const heights = await chart.locator(".home-brief-bar").evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().height)));
    const track = await chart.locator(".home-brief-track").first().evaluate((el) => Math.round(el.getBoundingClientRect().height));
    expect(Math.max(...heights)).toBe(track);
    expect(heights.filter((h) => h === 0).length).toBeGreaterThanOrEqual(4);

    const main = page.locator(".home-main"), side = page.locator(".home-side");
    const check = async (what: string) => {
      const m = (await main.boundingBox())!, s = (await side.boundingBox())!;
      const vp = page.viewportSize()!;
      // Bühne (links) und Liste (rechts) überdecken sich nicht (nebeneinander, schmal untereinander) und bleiben im Fenster
      expect(s.x + s.width <= m.x + 1 || s.y + s.height <= m.y + 1, `${what}: Spalten überdecken sich`).toBe(true);
      // eine Spalte (schmal, nichts gewählt): Agenda und Seiten folgen unter der Liste, alles rollt zusammen
      if (m.x > s.x + 1 || what.startsWith("Vorschau")) expect(s.y + s.height, `${what}: Bühne im Fenster`).toBeLessThanOrEqual(vp.height + 1);
      else expect(await page.locator(".home-inner").evaluate((el) => getComputedStyle(el).overflowY)).toBe("auto");
      expect(s.x + s.width, `${what}: Bühne im Fenster`).toBeLessThanOrEqual(vp.width + 1);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
      // die Fläche rollt nicht als Ganzes: nur die Liste und die rechte Spalte rollen
      expect(await page.locator(".panel").evaluate((el) => el.scrollHeight <= el.clientHeight + 1), `${what}: Fläche rollt nicht`).toBe(true);
      // jede Zeile ist Standardhöhe und ihr Titel mindestens 14 px
      for (const r of await page.getByTestId("home-row").evaluateAll((els) => els.map((el) => ({ h: el.getBoundingClientRect().height, f: parseFloat(getComputedStyle(el.querySelector(".based-row-title")!).fontSize), right: el.getBoundingClientRect().right })))) {
        expect(r.h).toBeGreaterThanOrEqual(28);
        expect(r.f).toBeGreaterThanOrEqual(14);
        expect(r.right).toBeLessThanOrEqual(m.x + m.width + 1);
      }
    };
    for (const size of [{ width: 1280, height: 820 }, { width: 900, height: 600 }, { width: 1728, height: 1000 }]) {
      await page.setViewportSize(size);
      await page.waitForTimeout(300);
      await check(`Liste ${size.width}`);
      // Der Composer bleibt in jeder Größe ohne Scrollen sichtbar, die Liste zeigt mindestens zwei Zeilen
      await expect(field(page)).toBeInViewport();
      await expect(page.getByTestId("home-row").nth(1)).toBeInViewport();
      if (size.width >= 1280) {
        // Grafik bleibt in der Fläche des Überblicks
        const b = (await brief.boundingBox())!, c = (await chart.boundingBox())!;
        expect(c.x + c.width).toBeLessThanOrEqual(b.x + b.width + 1);
        expect(c.y + c.height).toBeLessThanOrEqual(b.y + b.height + 1);
        expect((await page.locator(".home-notes-row").first().boundingBox())!.height).toBeLessThan(96);
      }
      if (process.env.BASED_SCREENSHOTS === "1" && browserName === "chromium") {
        await page.mouse.move(0, 0);
        await page.screenshot({ path: `test-results/screens/web-home-list-${theme}-${size.width}.png` });
      }
      await row(page, "Pay rent").click();
      await expect(page.getByTestId("home-preview")).toBeVisible();
      await check(`Vorschau ${size.width}`);
      await expect(page.getByTestId("home-preview").getByRole("button", { name: "Mark done" })).toBeInViewport();
      await expect(row(page, "Pay rent")).toBeInViewport();
      if (process.env.BASED_SCREENSHOTS === "1" && browserName === "chromium") {
        await page.mouse.move(0, 0);
        await page.waitForTimeout(300);
        await page.screenshot({ path: `test-results/screens/web-home-preview-${theme}-${size.width}.png` });
      }
      await page.getByTestId("home-preview-close").click();
      await expect(page.getByTestId("home-preview")).toHaveCount(0);
    }
  });
}

// MARK: Screenshots

/** Foto für die Abnahme, nur mit BASED_SCREENSHOTS=1; die Wege dahin prüft der Test immer. */
async function photo(page: Page, of: Page | Locator, name: string) {
  if (process.env.BASED_SCREENSHOTS !== "1") return;
  await page.mouse.move(0, 0);
  await page.waitForTimeout(300);
  await of.screenshot({ path: `test-results/screens/${name}.png` });
}

async function seed(page: Page) {
  await call(page, "useRules", 0);
  await send(page, "Add this to the project: Publit");
  await expect(card(page)).toHaveAttribute("data-phase", "question", { timeout: 10_000 });
  await card(page).getByRole("button", { name: "New project" }).click();
  await expect(card(page)).toHaveAttribute("data-phase", /proposal|done/, { timeout: 10_000 });
  if ((await card(page).getAttribute("data-phase")) === "proposal") await card(page).getByRole("button", { name: "Go ahead" }).click();
  await expect(card(page)).toHaveAttribute("data-phase", "done", { timeout: 10_000 });
  await send(page, "Write a page with ideas for the birthday party");
  await expect(card(page).getByRole("heading", { level: 2 })).toHaveText("Write a page with ideas for the birthday party");
  await expect(card(page)).toHaveAttribute("data-phase", "done", { timeout: 10_000 });
  await send(page, "Buy oat milk tomorrow");
  await expect(card(page).getByRole("heading", { level: 2 })).toHaveText("Buy oat milk tomorrow");
  await expect(card(page)).toHaveAttribute("data-phase", "done", { timeout: 10_000 });
  await send(page, "Remind me every 2 hours to stretch");
  await expect(card(page).getByRole("heading", { level: 2 })).toHaveText("Remind me every 2 hours to stretch");
  await expect(card(page)).toHaveAttribute("data-phase", /done|proposal/, { timeout: 10_000 });
  if ((await card(page).getAttribute("data-phase")) === "proposal") await card(page).getByRole("button", { name: "Go ahead" }).click();
  await expect(card(page)).toHaveAttribute("data-phase", "done", { timeout: 10_000 });
  await call(page, "useAgentScript", [{ hold: true }]);
  await send(page, "Research competitors for Publit");
  await expect(group(page, "running").getByTestId("home-row").filter({ hasText: "competitors" })).toBeVisible({ timeout: 10_000 });
  await call(page, "useAgentScript", [{ wait: 200 }, { tool: "create_page", input: { title: "Test net notes", markdown: "x" } }, { hold: true }]);
  await send(page, "Investigate the flaky test net");
  await expect(group(page, "needs").getByTestId("home-row").first()).toBeVisible({ timeout: 10_000 });
}

// Agenten-Graph: plan_graph an der Auftragskarte – Schritte nach Wellen mit Rolle und Vorgängern, „Go ahead“ startet.
for (const theme of ["light", "dark"] as const) {
  test(`Plan-Graph an der Auftragskarte (${theme})`, async ({ page, browserName }) => {
    await page.addInitScript((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
    await page.setViewportSize({ width: 1280, height: 820 });
    await open(page);
    await call(page, "useRules", 0);
    await call(page, "useAgentScript", [{ text: "Step done." }]);
    await send(page, "Research Yjs, Automerge and Loro in parallel, then write a comparison");
    await expect(card(page)).toHaveAttribute("data-phase", "proposal", { timeout: 10_000 });
    const graph = card(page).getByTestId("plan-graph");
    await expect(graph.getByTestId("plan-graph-wave")).toHaveCount(3);
    await expect(graph.getByTestId("plan-graph-wave").nth(0)).toContainText("Wave 1");
    await expect(graph.getByTestId("plan-graph-step")).toHaveCount(5);
    await expect(graph.getByTestId("plan-graph-step").filter({ hasText: /^Loro/ })).toContainText("researcher");
    await expect(graph.getByTestId("plan-graph-wave").nth(2)).toContainText("reviewer · after write a comparison");
    // Anklickbares bleibt ≥ 14 px; die Schritte sind keine Knöpfe
    await expect(graph.getByRole("button")).toHaveCount(0);
    if (browserName === "chromium") await photo(page, card(page), `web-home-card-plan-graph-${theme}`);
    await card(page).getByRole("button", { name: "Go ahead" }).click();
    // übergeben: die Karte verlässt den Composer, die Schritte stehen als Läufe in der Liste
    await expect(card(page)).toHaveCount(0, { timeout: 10_000 });
    await expect(page.getByTestId("home-row").filter({ hasText: "Loro" })).toBeVisible({ timeout: 10_000 });
  });
}

test("Startseite: Zustände der Auftragskarte, Agent-Einstellungen, Projekt-Detail", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium", "langer Ablauf, einmal reicht");
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1440, height: 960 });
  await open(page);
  await seed(page);
  await call(page, "useRules", 60_000);
  await send(page, "Plan the Lisbon trip in December");
  await expect(card(page)).toHaveAttribute("data-phase", "understanding");

  // Agent-Detail (vor dem Neuladen: danach gelten unterbrochene Unteragenten als gescheitert)
  await row(page, "competitors").click();
  await page.getByTestId("home-preview").getByRole("button", { name: "Details" }).click();
  await page.getByTestId("run-row").getByRole("button", { name: "Open the full log of this run" }).click();
  await expect(page.getByTestId("agent-detail")).toBeVisible();
  await page.getByRole("navigation", { name: "Workspace" }).getByRole("button", { name: "Home" }).click();
  await page.reload();
  await open(page);
  await call(page, "useRules", 0);
  await call(page, "setOnline", false);
  await send(page, "Call the landlord about the heating");
  await expect(card(page)).toHaveAttribute("data-phase", "received");
  await call(page, "setOnline", true);
  await expect(card(page)).toHaveAttribute("data-phase", "done", { timeout: 10_000 });
  await send(page, "Add this to the project");
  await expect(card(page)).toHaveAttribute("data-phase", "question", { timeout: 10_000 });
  await card(page).getByRole("button", { name: "File as note" }).click();
  await page.goto("/#prefs-agent-work");
  const s = page.getByTestId("agent-settings");
  await s.getByRole("textbox", { name: "Without asking, per task" }).fill("0.2");
  await s.getByRole("textbox", { name: "Without asking, per task" }).press("Tab");
  await s.getByRole("button", { name: "Save" }).click();
  await expect(s.getByTestId("agent-settings-status")).toHaveText("Saved");
  await page.getByRole("navigation", { name: "Settings pages" }).getByRole("button", { name: "Back" }).click();
  await expect(page.getByTestId("home")).toBeVisible();
  await send(page, "Research open-source sync engines");
  await expect(card(page)).toHaveAttribute("data-phase", "proposal", { timeout: 10_000 });
  await card(page).getByRole("button", { name: "File as note" }).click();
  await send(page, "What is the capital of Portugal?");
  await expect(card(page)).toHaveAttribute("data-phase", "answered", { timeout: 10_000 });
  await card(page).getByRole("button", { name: "Put card away" }).click();
  await send(page, "Some thought #invalid");
  await expect(card(page)).toHaveAttribute("data-phase", "fallback", { timeout: 10_000 });

  // Projekt-Detail
  await send(page, "Publit: idea — offline timetable cache");
  await expect(card(page)).toHaveAttribute("data-phase", /done|proposal/, { timeout: 10_000 });
  if ((await card(page).getAttribute("data-phase")) === "proposal") await card(page).getByRole("button", { name: "Go ahead" }).click();
  await expect(card(page)).toHaveAttribute("data-phase", "done", { timeout: 10_000 });
  await card(page).getByRole("button", { name: /^Open Publit/ }).click();
  await expect(page.getByTestId("project-detail")).toBeVisible();
});

// Elija 22.11.2026 (Vergleich App ↔ Website, Runde 2): Home zeigt zuerst die Notizen – neu anlegen, importieren,
// zuletzt geöffnet. Die Notizen gehören zur Hauptspalte, der Composer steht daneben.
for (const theme of ["light", "dark"] as const) {
  test(`Home: Notizen neben der Liste – neu anlegen, zuletzt geöffnet (${theme})`, async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("based.layout.v1", JSON.stringify({ recent: true, lastMeeting: false })));
    await page.addInitScript((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
    await page.setViewportSize({ width: 1280, height: 820 });
    await open(page);
    const notes = page.getByTestId("home-notes");
    for (const name of ["New page", "New database", "Import from Notion"]) await expect(notes.getByRole("button", { name })).toBeVisible();

    // Drei Seiten öffnen: sie stehen danach unter „Recent“, die zuletzt geöffnete zuerst
    const ids = await page.evaluate(async () => {
      const c = (globalThis as unknown as { __based: { client: { command: (c: Record<string, unknown>) => Promise<string> } } }).__based.client;
      const out: string[] = [];
      for (const title of ["Projects", "Reading list", "A very long page title that goes on and on and on"]) out.push(await c.command({ op: "createPage", title }));
      return out;
    });
    for (const id of ids) {
      await page.goto(`/#page-${id}`);
      await expect(page.getByTestId("block-editor")).toBeVisible();
    }
    await page.goto("/#home");
    const recent = page.getByTestId("home-recent");
    await expect(recent.getByRole("button").first()).toHaveAccessibleName(/^A very long page title that goes on and on and on/);
    await expect(recent.getByRole("button", { name: /^Projects/ })).toBeVisible();
    // Auch hier trägt jede Seite ohne eigenes Icon ihr Zeichen, ohne Fläche wie in der Seitenleiste.
    const tintOf = (scope: import("@playwright/test").Locator) => scope.getByTestId("page-tile").first().evaluate((el) => `${getComputedStyle(el).backgroundColor} ${el.getBoundingClientRect().width}`);
    await expect(recent.getByTestId("page-tile")).toHaveCount(await recent.getByRole("button").count());
    const inRecent = await tintOf(recent.getByRole("button", { name: /^Projects/ }));
    expect(inRecent).toBe("rgba(0, 0, 0, 0) 20");
    expect(await tintOf(page.getByRole("navigation", { name: "Workspace" }).getByRole("treeitem", { name: "Projects" }))).toBe(inRecent);

    // Notizen und Composer sind gleichzeitig sichtbar; das Eingabefeld schwebt am Fuß und deckt die Notizen nicht zu.
    const n = (await notes.boundingBox())!, dock = (await page.locator(".home-dock").boundingBox())!;
    await expect(notes).toBeInViewport();
    await expect(page.locator(".home-dock")).toBeInViewport();
    expect(n.y + n.height).toBeLessThanOrEqual(dock.y + 1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);

    // Eine Seite aus „Recent“ öffnet sie
    await recent.getByRole("button", { name: /^Projects/ }).click();
    await expect(page).toHaveURL(new RegExp(`#page-${ids[0]}`));
  });
}

test("Home keeps the draft in the selected project across Meetings", async ({ page }) => {
  await open(page);
  const flow = page.getByTestId("home-flow");
  await flow.getByRole("button", { name: "New project" }).click();
  const dialog = page.getByRole("form", { name: "New project" });
  await dialog.getByRole("textbox", { name: /Name/ }).fill("Studio website");
  await dialog.getByRole("textbox", { name: "Goal" }).fill("Prepare a homepage preview");
  await dialog.getByRole("button", { name: /^Create project/ }).click();
  await expect(page.getByTestId("project-detail")).toBeVisible();
  await goHome(page);
  await expect(flow.getByTestId("home-project")).toContainText("Studio website");
  const project = page.getByTestId("home-context");
  await project.getByRole("button").click();
  await page.getByRole("menuitem", { name: "Studio website" }).click();
  await expect(page.getByTestId("request-context")).toContainText("Studio website");
  await expect(page.getByTestId("home-planner")).toHaveCount(0);
  await field(page).fill("Check the photos before publishing");
  await page.getByTestId("home-agenda").getByRole("button", { name: "Meetings" }).click();
  await expect(page.getByRole("heading", { name: "Meetings", level: 1 })).toBeVisible();
  await goHome(page);
  await expect(field(page)).toHaveValue("Check the photos before publishing");
  await expect(project).toContainText("Studio website");
});
