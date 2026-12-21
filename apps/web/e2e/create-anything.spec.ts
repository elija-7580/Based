// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test, type Page } from "@playwright/test";

// „New…“ (⌘N) legt jede Objektart an, nicht nur Seiten (Elijá, 13.12.2026): Task, Person, Company, Event, File. Der
// Eintrag öffnet den Bereich, dem die Art gehört, und dort das Anlegen (shell/createIntent.ts) – auch wenn der Bereich
// schon offen ist.

async function ready(page: Page, hash = "") {
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/" + hash);
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
}

async function create(page: Page, title: string) {
  await page.keyboard.press("ControlOrMeta+n");
  const palette = page.getByTestId("new-palette");
  await expect(palette).toBeVisible();
  await palette.getByRole("option", { name: title }).click();
  await expect(palette).toBeHidden();
}

test("⌘N zeigt jede Objektart nach den festen Ziffern 1–4", async ({ page }) => {
  await ready(page);
  await page.keyboard.press("ControlOrMeta+n");
  const palette = page.getByTestId("new-palette");
  const options = palette.getByRole("option");
  // Die festen Ziffern 1–4 bleiben erhalten. Der Eingang belegt Ziffer 5 vor den Objektarten.
  const commands = [
    "New page", "New AI chat", "New meeting notes", "New database", "Save to Inbox",
    "New task", "New person", "New company", "New event", "Upload a file",
    "New agent", "New squad", "New routine", "New plan",
  ];
  for (const [i, name] of commands.entries()) {
    await expect(options.nth(i).locator("strong")).toHaveText(name);
    if (i < 9) await expect(options.nth(i).locator(".qf-digit")).toHaveText(String(i + 1));
  }
  // 5 öffnet eine leere Erfassung. Erst eine Eingabe darf das Speichern erlauben.
  await page.keyboard.press("5");
  await expect(palette).toBeHidden();
  const capture = page.getByRole("dialog", { name: "Save to Inbox" });
  const save = capture.getByRole("button", { name: "Save to Inbox" });
  await expect(save).toBeDisabled();
  await capture.getByLabel("Note or link").fill("A sample note");
  await expect(save).toBeEnabled();
  await capture.getByRole("button", { name: "Cancel" }).click();
  await expect(capture).toBeHidden();
});

test("⌘N → New task: Tasks öffnet mit einer neuen Zeile zum Tippen", async ({ page }) => {
  await ready(page);
  await create(page, "New task");
  const tracker = page.getByTestId("tasks-tracker");
  await expect(tracker).toBeVisible();
  // Wie Taste n im Bereich (tasks-area.spec.ts): erst tippen, wenn das Namensfeld den Fokus hat
  await page.waitForFunction(() => { const a = document.activeElement as HTMLElement | null; return !!a && (a.tagName === "INPUT" || a.tagName === "TEXTAREA" || a.isContentEditable); });
  await page.keyboard.type("Aus dem Plus");
  await page.keyboard.press("Enter");
  await expect(tracker.getByRole("row").filter({ hasText: "Aus dem Plus" })).toBeVisible();
});

test("⌘N → New person / New company: People öffnet mit dem Dialog, auch wenn People schon offen ist", async ({ page }) => {
  await ready(page);
  await create(page, "New person");
  await expect(page.getByTestId("customers-new-contact")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("customers-new-contact")).toBeHidden();
  await create(page, "New company");
  await expect(page.getByTestId("customers-new-company")).toBeVisible();
  await expect(page).toHaveURL(/#customers-companies$/);
});

test("⌘N → Upload a file: Drive öffnet die Dateiauswahl; New event öffnet den Kalender", async ({ page }) => {
  await ready(page);
  const chooser = page.waitForEvent("filechooser");
  await create(page, "Upload a file");
  await chooser;
  await expect(page.getByTestId("drive-screen")).toBeVisible();
  await create(page, "New event");
  await expect(page.getByTestId("calendar-screen")).toBeVisible();
});

// ⌘K zeigt bei jedem Treffer die Art (Page, Person …) und findet auch Personen; → zeigt die Aktionen (wie Rechtsklick),
// ← zurück, Enter führt aus (Elijá 13.12.2026, „Art und Aktionen“).
test("⌘K: Art bei jedem Treffer, Personen werden gefunden, → zeigt Aktionen", async ({ page }) => {
  await ready(page);
  await create(page, "New person");
  const dialog = page.getByTestId("customers-new-contact");
  await dialog.getByLabel("Name").fill("Quentin Quickfind");
  await dialog.getByLabel("Email").fill("quentin@example.com");
  await dialog.getByRole("button", { name: "Create contact" }).click();
  await expect(page).toHaveURL(/#customer-/);
  await page.goto("/#library");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");

  await page.keyboard.press("ControlOrMeta+k");
  const field = page.getByRole("combobox", { name: "Search pages" });
  await field.click();
  await field.pressSequentially("Quentin");
  const person = page.getByTestId("qf-object").filter({ hasText: "Quentin Quickfind" });
  await expect(person).toBeVisible();
  await expect(person.locator(".qf-kind")).toHaveText("Person");
  // Auswahl auf die Person, → zeigt ihre Aktionen
  while (await person.getAttribute("aria-selected") !== "true") await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowRight");
  const actions = page.getByTestId("qf-actions");
  await expect(actions.getByRole("option", { name: "Open" })).toBeVisible();
  await expect(actions.getByRole("option", { name: "Copy link" })).toBeVisible();
  await expect(page.getByTestId("qf-head")).toHaveText("Actions · Quentin Quickfind");
  await page.keyboard.press("ArrowLeft");
  await expect(actions).toBeHidden();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/#customer-/);
  await expect(page.getByRole("heading", { name: "Quentin Quickfind" }).first()).toBeVisible();
});

test("⌘K: Seiten-Treffer tragen „Page“", async ({ page }) => {
  await ready(page);
  await page.keyboard.press("ControlOrMeta+k");
  const hit = page.getByRole("listbox", { name: "Results" }).getByRole("option").filter({ hasText: "Welcome to Based" }).first();
  await expect(hit.locator(".qf-kind")).toHaveText("Page");
});

test("New task returns from Requests and creates just one editable row", async ({ page }) => {
  await ready(page, "#tasks");
  await page.getByTestId("tasks-nav-requests").click();
  await expect(page.getByTestId("tasks-screen")).toHaveAttribute("data-tab", "requests");
  await create(page, "New task");
  const tracker = page.getByTestId("tasks-tracker");
  await expect(tracker).toBeVisible();
  await page.waitForFunction(() => document.activeElement?.matches("input,textarea,[contenteditable=true]"));
  await page.keyboard.type("Call the venue");
  await page.keyboard.press("Enter");
  await expect(tracker.getByRole("row").filter({ hasText: "Call the venue" })).toHaveCount(1);
  await expect(page.getByTestId("tasks-count")).toHaveText("1 open");
});

// Audit 21.12.2026: Wer nach „New…“ gleich weitertippt, verlor die ersten Buchstaben oder alles (shell/holdTyping.ts).
for (const [kind, text, field] of [
  ["Save to Inbox", "Idea for the garden", (p: Page) => p.getByLabel("Note or link")],
  ["New company", "Example Ltd", (p: Page) => p.getByRole("dialog").getByLabel("Company name")],
  ["New agent", "Researcher", (p: Page) => p.getByRole("dialog").getByRole("textbox", { name: /^Name/ })],
  ["New event", "Dentist", (p: Page) => p.getByTestId("event-dialog").getByLabel("Title")],
] as const) {
  test(`Typing right after ${kind} loses nothing`, async ({ page }) => {
    await ready(page);
    await create(page, kind);
    await page.keyboard.type(text);
    await expect(field(page)).toHaveValue(text);
  });
}

test("Typing right after New task names the task", async ({ page }) => {
  await ready(page);
  await create(page, "New task");
  await page.keyboard.type("Taxes");
  const tracker = page.getByTestId("tasks-tracker");
  await page.waitForFunction(() => (document.activeElement as HTMLInputElement | null)?.value === "Taxes");
  await page.keyboard.press("Enter");
  await expect(tracker.getByRole("row").filter({ hasText: "Taxes" })).toHaveCount(1);
});

test("Enter saves a new event, and the calendar scrolls to it", async ({ page }) => {
  await ready(page, "#calendar");
  await create(page, "New event");
  const editor = page.getByTestId("event-dialog");
  await editor.getByLabel("Start", { exact: true }).fill("22:00");
  await editor.getByLabel("End", { exact: true }).fill("23:00");
  await editor.getByLabel("Title").fill("Late call");
  await editor.getByLabel("Title").press("Enter");
  await expect(editor).toBeHidden();
  await expect(page.getByTestId("agenda-editable").filter({ hasText: "Late call" })).toBeInViewport();
  await expect(page.getByRole("region", { name: "Selected event" })).toContainText("Late call");
});

test("A company page names its place, not a contact", async ({ page }) => {
  await ready(page);
  await create(page, "New company");
  await page.getByRole("dialog").getByLabel("Company name").fill("Example Ltd");
  await page.getByRole("dialog").getByRole("button", { name: "Create company" }).click();
  await expect(page).toHaveURL(/#company-/);
  const bar = page.getByTestId("area-topbar");
  await expect(bar.getByRole("link", { name: "Companies" })).toBeVisible();
  await expect(bar).not.toContainText("Contact");
});
