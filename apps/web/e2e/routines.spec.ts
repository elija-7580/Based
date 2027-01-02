// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { createFromMenu } from "./create-from-menu.js";
import { expect, test, type Locator, type Page } from "@playwright/test";

// Team → Routines mit Auslösern (Elija 11.12.2026): Routine „When a page is created“ über den Dialog anlegen, Fehler
// am Feld, ändern, „Run now“, eine neue Seite löst sie aus (Verlauf nennt die Seite), pausieren, „When a row changes“
// mit Datenbank und Property, entfernen. Scripted-Engine, ohne Netz.
// Fotos (BASED_SCREENSHOTS=1): test-results/screens/web-routines-<zustand>-<theme>-<breite>.png.

const hook = (page: Page, fn: string, ...args: unknown[]) =>
  page.evaluate(([f, a]) => ((globalThis as unknown as { __basedTasks: Record<string, (...x: unknown[]) => unknown> }).__basedTasks[f as string]!)(...(a as unknown[])), [fn, args] as const);
// Reiter des Bereichs stehen in seiner Leiste (shell/areaSidebar.tsx); „Recent runs“ ist der Umschalter im Dialog.
const tab = (page: Page, name: string) => page.getByTestId(`team-tab-${name.toLowerCase()}`).or(page.getByRole("form").getByRole("radio", { name })).or(page.getByRole("form").getByRole("tab", { name })).first();
const SIZES = [{ width: 1280, height: 820 }, { width: 900, height: 600 }, { width: 1728, height: 1000 }];

/** Aktionen einer Zeile blenden beim Überfahren ein (BasedListRow). */
const press = async (b: Locator) => { await b.hover({ force: true }); await b.click(); };

async function openRoutines(page: Page) {
  await page.goto("/#team");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await expect(page.getByTestId("team-screen")).toBeVisible();
  await page.waitForFunction(() => "__basedTasks" in globalThis);
  await tab(page, "Routines").click();
  await expect(page.getByTestId("team-routines")).toBeVisible();
}

/** `show`: was im Dialog zu sehen sein soll (er rollt, wenn das Fenster klein ist). */
async function shots(page: Page, name: string, theme: string, browserName: string, show: Locator[] = []) {
  if (process.env.BASED_SCREENSHOTS !== "1" || browserName !== "chromium") return;
  for (const size of SIZES) {
    await page.setViewportSize(size);
    await page.waitForTimeout(300);
    for (const l of show) await l.scrollIntoViewIfNeeded();
    await page.mouse.move(0, 0);
    await page.screenshot({ path: `test-results/screens/web-routines-${name}-${theme}-${size.width}.png` });
  }
  await page.setViewportSize(SIZES[0]!);
}

/** Nichts läuft waagrecht über, in keiner der drei Größen; Zeilen und ihre Knöpfe bleiben in der Liste, Knöpfe sind nie gekürzt. */
async function fits(page: Page) {
  for (const size of SIZES) {
    await page.setViewportSize(size);
    await page.waitForTimeout(150);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
    const bad = await page.getByTestId("team-screen").locator(".group .row, .team-rows .based-row").evaluateAll((rows) => rows.filter((r) => {
      const box = r.getBoundingClientRect(), list = r.parentElement!.getBoundingClientRect();
      return box.right > list.right + 1 || [...r.querySelectorAll("button")].some((b) => b.getBoundingClientRect().right > box.right + 1 || b.scrollWidth > b.clientWidth + 1);
    }).length);
    expect(bad, `${size.width} px`).toBe(0);
  }
  await page.setViewportSize(SIZES[0]!);
}

/** Das Formular bleibt in der Breite, seine Aktionen sind in jeder Größe erreichbar (es rollt mit der Seite). */
async function dialogFits(page: Page) {
  for (const size of SIZES) {
    await page.setViewportSize(size);
    await page.waitForTimeout(150);
    const box = (await page.getByRole("form").boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(size.width + 1);
    const save = page.getByRole("form").getByRole("button", { name: /^(Save|Create routine)\b/ });
    await save.scrollIntoViewIfNeeded();
    await expect(save).toBeInViewport();
    const inside = await page.getByRole("form").evaluate((d) => [...d.querySelectorAll("button, input, textarea")].every((el) => { const b = el.getBoundingClientRect(), o = d.getBoundingClientRect(); return b.left >= o.left - 1 && b.right <= o.right + 1; }));
    expect(inside, `${size.width} px`).toBe(true);
  }
  await page.setViewportSize(SIZES[0]!);
}

// Ein Klick, der sein Ziel nicht findet, soll nach Sekunden scheitern, nicht erst mit dem ganzen Test.
test.use({ actionTimeout: 10_000 });

const pick = async (page: Page, testID: string, option: string) => {
  await page.getByRole("form").getByTestId(testID).getByRole("button").click();
  await page.getByRole("menuitem", { name: option, exact: true }).click();
};

for (const theme of ["light", "dark"] as const) {
  test(`Routinen mit Auslösern: anlegen, prüfen, ändern, Run now, neue Seite löst aus, Zeile ändert sich, entfernen (${theme})`, async ({ page, browserName }) => {
    test.setTimeout(120_000);
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.addInitScript((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
    await page.setViewportSize(SIZES[0]!);
    await openRoutines(page);
    const routines = page.getByTestId("team-routines");
    const list = routines.getByRole("list", { name: "Your routines" });
    const dialog = page.getByRole("form");

    // leer: nur die Vorlagen (nach der Uhr und mit Ereignis), kein einleitender Satz
    await expect(routines).not.toContainText("on a schedule, or when something happens");
    await expect(page.getByTestId("team-routine-presets").getByRole("listitem")).toHaveCount(10);
    await fits(page);
    await shots(page, "empty", theme, browserName);

    // Anlegen: Fehler stehen am Feld, einer nach dem anderen
    await page.getByRole("button", { name: "New routine" }).click();
    await dialog.getByRole("button", { name: "Create routine" }).click();
    await expect(dialog).toContainText("Give the routine a name.");
    await dialog.getByRole("textbox", { name: /^Name/ }).fill("Summarise every new page with a very long name that keeps going and going and going on and on");
    await expect(dialog).not.toContainText("Give the routine a name.");
    await pick(page, "routine-starts", "When a page is created");
    await expect(dialog.getByRole("textbox", { name: /^When/ })).toHaveCount(0);
    await expect(dialog.getByLabel("Title contains")).toBeVisible();
    await expect(dialog.getByLabel("Only if")).toHaveCount(0);
    await dialog.getByRole("button", { name: "More options" }).click();
    await expect(dialog.getByLabel("Also when an agent made the change")).not.toBeChecked();
    await dialog.getByRole("button", { name: "Create routine" }).click();
    await expect(dialog).toContainText("Say what the agent should do.");
    await dialog.getByLabel("What to do").fill("Read the new page and add a one-line summary at the top. Do not change anything else.");
    await dialogFits(page);
    await shots(page, "dialog-bottom", theme, browserName);
    await shots(page, "dialog-page", theme, browserName, [dialog.getByRole("heading", { name: "New routine" })]);
    await dialog.getByRole("button", { name: "Create routine" }).click();
    await expect(page.getByRole("form")).toHaveCount(0);
    await expect(list.getByRole("listitem")).toHaveCount(1);
    await expect(list.getByRole("listitem").first()).toContainText("When a page is created");
    // langer Name kürzt, die drei Aktionen bleiben ganz lesbar
    await fits(page);

    // Ändern: Name, „Title contains“; ein Termin-Auslöser prüft die Minuten und sagt ehrlich, dass kein Kalender verbunden ist
    await press(list.getByRole("button", { name: /^Edit Summarise/ }));
    await expect(dialog.getByRole("textbox", { name: /^Name/ })).toBeEnabled();
    await dialog.getByRole("textbox", { name: /^Name/ }).fill("Summarise new pages");
    await pick(page, "routine-starts", "Before a calendar event");
    await expect(dialog.getByTestId("routine-no-calendar")).toBeVisible();
    await dialog.getByLabel("Minutes before").fill("soon");
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(dialog).toContainText("Use a whole number of minutes between 0 and 1440.");
    await dialogFits(page);
    await shots(page, "dialog-calendar", theme, browserName, [dialog.getByTestId("routine-no-calendar"), dialog.getByTestId("routine-start")]);
    await pick(page, "routine-starts", "When a page is created");
    await expect(dialog).not.toContainText("Use a whole number");
    await dialog.getByLabel("Title contains").fill("Idea");
    await dialog.getByRole("button", { name: "More options" }).click();
    await dialog.getByLabel("Only if").fill("The page has more than a title");
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(page.getByRole("form")).toHaveCount(0);
    const row = list.getByRole("listitem", { name: "Summarise new pages" });
    await expect(row).toContainText("When a page is created with “Idea” in the title");

    // Ohne Maus: Wer mit der Tastatur auf der Zeile ist, sieht ihre Knöpfe ebenso.
    await page.mouse.move(0, 0);
    await row.getByRole("button", { name: "Edit Summarise new pages" }).focus();
    await expect(row.locator(".based-row-actions")).toHaveCSS("opacity", "1");

    // Verlauf ist leer; „Run now“ legt einen Lauf an, der von selbst startet
    await press(row.getByRole("button", { name: "Edit Summarise new pages" }));
    await tab(page, "Recent runs").click();
    await expect(dialog.getByTestId("routine-runs-empty")).toBeVisible();
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await hook(page, "useAgentScript", [{ text: "Added a summary." }], 50);
    await press(row.getByRole("button", { name: "Run Summarise new pages now" }));
    await expect(row.locator(".routine-last")).toHaveAttribute("data-status", "done", { timeout: 15_000 });
    await expect(row.locator(".routine-last")).toHaveText("just now");
    await expect(row.locator(".routine-last")).toHaveAttribute("data-tip", "Last run: done, just now");
    await press(row.getByRole("button", { name: "Edit Summarise new pages" }));
    await tab(page, "Recent runs").click();
    const runs = dialog.getByTestId("routine-runs");
    await expect(runs.getByRole("listitem")).toHaveCount(1);
    await expect(runs.getByRole("listitem", { name: "Run now" })).toContainText("Done · just now · Added a summary.");
    await dialog.getByRole("button", { name: "Cancel" }).click();

    // Eine neue Seite mit passendem Titel löst die Routine aus, eine ohne nicht (Ereignisse warten, bis die Seite ruhig ist)
    await page.goto("/#home");
    await createFromMenu(page, "New page");
    await page.getByLabel("Page title").fill("Idea for the launch");
    await expect(page.getByLabel("Page title")).toHaveValue("Idea for the launch");
    await page.goto("/#home");
    await createFromMenu(page, "New page");
    await page.getByLabel("Page title").fill("Shopping list");
    await expect(page.getByLabel("Page title")).toHaveValue("Shopping list");
    await page.waitForTimeout(400);
    await hook(page, "flushRoutines", 120_000);
    await page.goto("/#team");
    await tab(page, "Routines").click();
    await press(row.getByRole("button", { name: "Edit Summarise new pages" }));
    await tab(page, "Recent runs").click();
    await expect(runs.getByRole("listitem")).toHaveCount(2);
    const fired = runs.getByRole("listitem", { name: "New page “Idea for the launch”" });
    await expect(fired).toHaveAttribute("data-status", "done", { timeout: 15_000 });
    await dialogFits(page);
    await shots(page, "runs", theme, browserName);
    // „Open“ führt zum Lauf
    await fired.getByRole("button", { name: /^Open run/ }).click();
    await expect(page).toHaveURL(/#page-/);
    await page.goBack();
    await expect(page.getByTestId("team-screen")).toBeVisible();
    await tab(page, "Routines").click();

    // Pausieren und fortsetzen
    await press(row.getByRole("button", { name: "Pause Summarise new pages" }));
    await expect(row).toContainText("in the title · off");
    await expect(row).toHaveAttribute("data-off", "");
    await press(row.getByRole("button", { name: "Resume Summarise new pages" }));
    await expect(row).not.toContainText("· off");

    // „When a row changes“: Datenbank und Property wählen, „Becomes“ als Text; die Zeile nennt beide beim Namen
    await page.goto("/#home");
    await createFromMenu(page, "New database");
    await expect(page.locator(".shell-database.full").getByRole("columnheader", { name: /Name/ }).first()).toBeVisible();
    await page.goto("/#team");
    await tab(page, "Routines").click();
    await press(page.getByTestId("team-routine-presets").getByRole("button", { name: "Add Follow up on done tasks" }));
    await expect(dialog.getByRole("textbox", { name: /^Name/ })).toHaveValue("Follow up on done tasks");
    await expect(dialog.getByTestId("routine-starts")).toContainText("When a row changes");
    await expect(dialog.getByTestId("routine-property")).toHaveCount(0);
    await dialog.getByTestId("routine-database").getByRole("button").click();
    await expect(page.getByRole("menuitem", { name: "Any database" })).toBeVisible();
    await page.getByRole("menuitem").nth(1).click();
    await expect(dialog.getByTestId("routine-database")).not.toContainText("Any database");
    await dialog.getByTestId("routine-property").getByRole("button").click();
    await page.getByRole("menuitem", { name: "Tags", exact: true }).click();
    await dialog.getByLabel("Becomes").fill("Urgent");
    await dialogFits(page);
    await shots(page, "dialog-row", theme, browserName, [dialog.getByLabel("Becomes"), dialog.getByRole("heading", { name: "New routine" })]);
    await dialog.getByRole("button", { name: "Create routine" }).click();
    await expect(page.getByRole("form")).toHaveCount(0);
    const follow = list.getByRole("listitem", { name: "Follow up on done tasks" });
    await expect(follow).toContainText(/When a row changes in “.+” and Tags becomes “Urgent”/);
    await expect(follow).not.toContainText("removed");
    await expect(page.getByTestId("team-routine-presets").getByRole("listitem")).toHaveCount(9);
    await fits(page);
    await shots(page, "list", theme, browserName);

    // Entfernen fragt nach
    await press(follow.getByRole("button", { name: "Edit Follow up on done tasks" }));
    await expect(dialog.getByTestId("routine-property")).toContainText("Tags");
    await expect(dialog.getByLabel("Becomes")).toHaveValue("Urgent");
    await dialog.getByRole("button", { name: "Remove routine" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Remove routine" }).click();
    await expect(list.getByRole("listitem")).toHaveCount(1);
    await expect(page.getByTestId("team-routine-presets").getByRole("listitem")).toHaveCount(10);
    expect(errors).toEqual([]);
  });
}

// Elija 11.12.2026: alles tastaturbasiert. Im Bereich Team: 1–4 Reiter, n = Neu, j/k von Zeile zu Zeile, Enter öffnet,
// r = Run now, p = Pause/Resume. In Textfeldern und bei offenem Dialog tun die Tasten nichts.
test("Routinen per Tastatur: Reiter, Neu, j/k, Enter, Run now, Pause", async ({ page }) => {
  await page.setViewportSize(SIZES[0]!);
  await page.goto("/#team");
  await expect(page.getByTestId("team-screen")).toBeVisible();
  await page.waitForFunction(() => "__basedTasks" in globalThis);
  const dialog = page.getByRole("form");
  await page.keyboard.press("3");
  await expect(page.getByTestId("team-routines")).toBeVisible();

  // n öffnet „New routine“; Tippen im Feld löst nichts aus (der Name enthält n, j, r, p und 1)
  await expect(page.getByRole("button", { name: "New routine" })).toBeEnabled();
  await page.keyboard.press("n");
  await expect(dialog).toContainText("New routine");
  await page.keyboard.type("jnrp1 pages");
  await expect(dialog.getByRole("textbox", { name: /^Name/ })).toHaveValue("jnrp1 pages");
  await dialog.getByRole("textbox", { name: /^What to do/ }).fill("Summarise it.");
  await dialog.getByRole("button", { name: "Create routine" }).click();
  await expect(dialog).toHaveCount(0);
  const row = page.getByRole("list", { name: "Your routines" }).getByRole("listitem", { name: "jnrp1 pages" });
  await expect(row).toBeVisible();

  // j wählt die erste Zeile (ein Fokusrahmen), k bleibt am Rand stehen, j geht zur nächsten und k zurück
  // WebKit gibt den Fokus nach dem Schließen des Dialogs verzögert zurück und kann ihn der Zeile wieder nehmen
  await expect(async () => {
    await page.keyboard.press("j");
    await expect(row).toBeFocused({ timeout: 1000 });
  }).toPass({ timeout: 8000 });
  expect(await row.evaluate((el) => getComputedStyle(el).outlineStyle)).not.toBe("none");
  await page.keyboard.press("k");
  await expect(row).toBeFocused();
  await page.keyboard.press("j");
  await expect(page.getByTestId("team-routine-presets").getByRole("listitem").first()).toBeFocused();
  await page.keyboard.press("k");
  await expect(row).toBeFocused();

  // p pausiert und setzt fort, r startet sie, Enter öffnet sie, Esc schließt
  await page.keyboard.press("p");
  await expect(row.getByRole("button", { name: /^Resume/ })).toBeVisible();
  await page.keyboard.press("p");
  await expect(row.getByRole("button", { name: /^Pause/ })).toBeVisible();
  await page.keyboard.press("r");
  await expect(row.locator(".routine-last")).toHaveCount(1);
  await page.keyboard.press("Enter");
  await expect(dialog).toContainText("Edit routine");
  await page.keyboard.press("j"); // bei offenem Dialog: nur ein Buchstabe im Namen, deshalb fragt Escape einmal nach
  await page.keyboard.press("Escape");
  await expect(dialog).toContainText("Press Esc again to discard");
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);

  // 1 führt zurück zu den Agenten; Enter auf der Zeile des Hauptagenten öffnet dessen Einstellungen nicht ungefragt per „a“
  await page.keyboard.press("1");
  await expect(page.getByTestId("team-agents")).toBeVisible();
  await page.keyboard.press("j");
  await page.keyboard.press("a");
  await expect(page.getByTestId("team-assignment").getByRole("textbox", { name: /^Task/ })).toBeFocused();
});

test("Routine mit Mail als Auslöser: Absender und Betreff, Hinweis ohne Konto", async ({ page }) => {
  await page.setViewportSize(SIZES[0]!);
  await page.goto("/#team");
  await expect(page.getByTestId("team-screen")).toBeVisible();
  await page.waitForFunction(() => "__basedTasks" in globalThis);
  const dialog = page.getByRole("form");
  await page.getByTestId("team-tab-routines").click();
  await expect(page.getByRole("button", { name: "New routine" })).toBeEnabled();
  await page.getByRole("button", { name: "New routine" }).click();
  await dialog.getByRole("textbox", { name: /^Name/ }).fill("Sort invoices");
  await pick(page, "routine-starts", "When mail arrives");
  await expect(dialog.getByLabel("Title contains")).toHaveCount(0);
  await expect(dialog.getByLabel("Also when an agent made the change")).toHaveCount(0);
  await expect(dialog.getByTestId("routine-no-mail")).toBeVisible();
  await dialog.getByLabel("From contains").fill("billing@");
  await dialog.getByLabel("Subject contains").fill("Invoice");
  await dialog.getByRole("textbox", { name: /^What to do/ }).fill("Move the mail to Invoices and note the amount.");
  await dialog.getByRole("button", { name: "Create routine" }).click();
  await expect(dialog).toHaveCount(0);
  const row = page.getByRole("list", { name: "Your routines" }).getByRole("listitem", { name: "Sort invoices" });
  await expect(row).toContainText("When mail arrives from “billing@” with “Invoice” in the subject");
  // Neu öffnen: die Auswahl bleibt „When mail arrives“, nicht „unbekanntes Ereignis“
  await press(row.getByRole("button", { name: /^Edit/ }));
  await expect(dialog.getByTestId("routine-starts")).toContainText("When mail arrives");
  await expect(dialog.getByLabel("From contains")).toHaveValue("billing@");
});

test("Create a routine for completed call transcripts", async ({ page }) => {
  await openRoutines(page);
  await press(page.getByRole("button", { name: "Add Follow up after calls" }));
  const dialog = page.getByRole("form");
  await expect(dialog.getByTestId("routine-starts")).toContainText("After a call is transcribed");
  await dialog.getByRole("button", { name: "Create routine" }).click();
  await expect(page.getByRole("list", { name: "Your routines" })).toContainText("Follow up after calls");
});
