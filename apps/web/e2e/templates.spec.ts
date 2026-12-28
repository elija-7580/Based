// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { areaMore } from "./area-more.js";
import { blockEditor, focusEditorEnd } from "./editor-helpers.js";
import { overflows } from "./layout-checks.js";

// Vorlagen (28.12.2026, Elijá: „So ähnlich wie Notion Templates“): auswählen, ansehen, anlegen, eigene Seiten behalten,
// als Datei weitergeben. Fotos für die Abnahme nur mit BASED_SCREENSHOTS=1.
const PHOTOS = process.env.BASED_SCREENSHOTS === "1";
const photo = async (page: Page, name: string) => { if (PHOTOS) await page.screenshot({ path: `test-results/screens/${name}.png` }); };

async function open(page: Page, hash = "#templates") {
  await page.goto("/" + hash);
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
}
const list = (page: Page) => page.getByTestId("templates");
const card = (page: Page, name: string) => list(page).locator(".based-offer").filter({ has: page.getByText(name, { exact: true }) });
const preview = (page: Page) => page.getByTestId("template-preview");
const loaded = (page: Page) => expect(list(page)).toHaveAttribute("data-loaded", "");

/** Neue Seite mit Titel und einer Zeile, dann „Save as template…“ aus ihrem Menü. */
async function saveOwn(page: Page, title: string) {
  await open(page, "#home");
  await page.keyboard.press("ControlOrMeta+Alt+n");
  await page.getByRole("textbox", { name: "Page title" }).fill(title);
  await focusEditorEnd(page);
  await page.keyboard.type("Water the seedlings");
  await expect(blockEditor(page)).toContainText("Water the seedlings");
  await page.getByRole("button", { name: "Page menu" }).click();
  await page.getByRole("menuitem", { name: "Save as template…" }).click();
  await expect(page.getByTestId("template-form")).toBeVisible();
}

test("Vorlage ansehen und anlegen: Vorschau zeigt den Inhalt, „Use template“ öffnet die neue Seite", async ({ page }) => {
  await open(page);
  await loaded(page);
  await card(page, "Projects").click();
  await expect(preview(page).getByRole("heading", { name: "Projects", level: 3 })).toBeFocused();
  await expect(page.getByTestId("template-preview-body")).toBeVisible();
  await expect(card(page, "Projects")).toHaveAttribute("aria-current", "true");
  await page.getByRole("button", { name: "Use template" }).click();
  await expect(page).toHaveURL(/#page-/);
  await expect(page.getByRole("textbox", { name: /title/i }).first()).toHaveText(/Projects/);
});

test("Suche und Gruppen: nichts gefunden nennt den Text, „Clear search“ bringt alles zurück", async ({ page }) => {
  await open(page);
  await loaded(page);
  const all = await list(page).locator(".based-offer").count();
  expect(all).toBeGreaterThanOrEqual(19);
  await page.getByRole("button", { name: "Personal", exact: true }).click();
  await expect(list(page).getByRole("heading", { level: 2 })).toHaveText(["Personal"]);
  await page.getByRole("searchbox", { name: "Search templates" }).fill("zzz");
  await expect(page.getByRole("heading", { name: "No template matches “zzz”" })).toBeVisible();
  await photo(page, "templates-nothing-found");
  await page.getByRole("button", { name: "Clear search", exact: true }).click();
  await expect(list(page).locator(".based-offer")).toHaveCount(all);
  await expect(page.getByRole("searchbox", { name: "Search templates" })).toBeFocused();
});

test("Tastatur: Pfeile gehen über das Raster, Enter öffnet, Esc führt zur Karte zurück", async ({ page }) => {
  await open(page);
  await loaded(page);
  const cards = list(page).locator(".based-offer");
  await cards.first().focus();
  await page.keyboard.press("ArrowRight");
  await expect(cards.nth(1)).toBeFocused();
  await page.keyboard.press("ArrowDown");
  const [from, to] = await Promise.all([cards.nth(1).boundingBox(), page.locator(".based-offer:focus").boundingBox()]);
  expect(to!.y).toBeGreaterThan(from!.y);
  expect(Math.abs(to!.x - from!.x)).toBeLessThan(2);
  const name = await page.locator(".based-offer:focus strong").innerText();
  await page.keyboard.press("Enter");
  await expect(preview(page).getByRole("heading", { name, exact: true })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(preview(page)).toHaveCount(0);
  await expect(card(page, name)).toBeFocused();
});

test("Eigene Seite als Vorlage: speichern, umbenennen, benutzen, löschen und zurückholen", async ({ page }) => {
  await saveOwn(page, "Garden plan");
  const form = page.getByTestId("template-form");
  await expect(form.getByRole("textbox", { name: "Name" })).toHaveValue("Garden plan");
  await form.getByRole("textbox", { name: "Description" }).fill("For every spring");
  expect(await overflows(page)).toEqual([]);
  await photo(page, "templates-save-form");
  await form.getByRole("button", { name: "Save template" }).click();
  await expect(page).toHaveURL(/#templates$/);
  await expect(preview(page)).toContainText("Water the seedlings");
  await expect(list(page).getByRole("heading", { level: 2 }).first()).toHaveText("Your templates");

  await photo(page, "templates-own");
  await preview(page).getByRole("button", { name: "Template actions" }).click();
  await photo(page, "templates-own-menu");
  await page.getByRole("menuitem", { name: /^Edit name/ }).click();
  await photo(page, "templates-edit");
  await page.getByRole("textbox", { name: "Name" }).fill("Spring garden");
  await page.keyboard.press("Enter");
  await expect(card(page, "Spring garden")).toBeVisible();
  await expect(preview(page).getByRole("heading", { name: "Spring garden" })).toBeVisible();

  await preview(page).getByRole("button", { name: "Template actions" }).click();
  await page.getByRole("menuitem", { name: "Delete template" }).click();
  await expect(card(page, "Spring garden")).toHaveCount(0);
  await page.getByRole("button", { name: /^Undo/ }).click();
  await card(page, "Spring garden").click();
  await page.getByRole("button", { name: "Use template" }).click();
  await expect(page).toHaveURL(/#page-/);
  await expect(blockEditor(page)).toContainText("Water the seedlings");
});

test("Weitergeben: Vorlage als Datei sichern und in einem anderen Workspace hinzufügen", async ({ page, browser }) => {
  await saveOwn(page, "Reading club");
  await page.getByRole("button", { name: "Save template" }).click();
  await preview(page).getByRole("button", { name: "Template actions" }).click();
  const [saved] = await Promise.all([page.waitForEvent("download"), page.getByRole("menuitem", { name: /^Save as file/ }).click()]);
  // WebKit ersetzt Leerzeichen im vorgeschlagenen Namen durch Unterstriche.
  expect(saved.suggestedFilename().replaceAll("_", " ")).toBe("Reading club template.based.zip");
  const buffer = readFileSync(await saved.path());

  const context = await browser.newContext();
  const other = await context.newPage();
  await open(other);
  await loaded(other);
  const chooser = other.waitForEvent("filechooser");
  await areaMore(other, /^Add from file/);
  await (await chooser).setFiles({ name: "Reading club template.based.zip", mimeType: "application/zip", buffer });
  await expect(preview(other)).toContainText("Water the seedlings");
  await expect(card(other, "Reading club")).toBeVisible();
  // Eine Datei ohne Vorlage sagt, was los ist, und ändert nichts.
  await other.getByTestId("templates-file").setInputFiles({ name: "notes.zip", mimeType: "application/zip", buffer: Buffer.from("not a zip") });
  await expect(list(other).locator(".area-count").or(other.locator(".area-count")).first()).not.toHaveText(/^\d+ templates?$|^Added/);
  await context.close();
});

for (const theme of ["light", "dark"] as const) {
  test(`Nichts läuft über oder wird abgeschnitten, in drei Größen, ${theme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: theme });
    for (const [width, height] of [[1280, 820], [900, 600], [1728, 1000]] as const) {
      await page.setViewportSize({ width, height });
      await open(page);
      await loaded(page);
      await photo(page, `templates-${width}-${theme}`);
      expect(await overflows(page), `${width} Karten`).toEqual([]);
      for (const name of ["Projects", "Budget", "Meeting notes"]) {
        await card(page, name).click();
        await expect(page.getByTestId("template-preview-body")).toBeVisible();
        if (width > 900) await expect(card(page, name).locator(".based-shape"), `${width}: gewählte Karte im Bild`).toBeInViewport({ ratio: 0.9 });
        else expect((await page.getByTestId("template-preview-body").boundingBox())!.width, "Vorschau füllt die Breite").toBeGreaterThan(500);
        await expect(page.getByRole("button", { name: "Use template" })).toHaveCSS("opacity", "1");
        await photo(page, `templates-${name.toLowerCase().replace(" ", "-")}-${width}-${theme}`);
        expect(await overflows(page), `${width} ${name}`).toEqual([]);
        await page.keyboard.press("Escape");
      }
    }
  });
}

test("Am Telefon: eine Spalte oder zwei, die Vorschau ersetzt die Karten", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page);
  await loaded(page);
  await photo(page, "templates-phone");
  expect(await overflows(page)).toEqual([]);
  await card(page, "Budget").click();
  await expect(page.getByTestId("template-preview-body")).toBeVisible();
  await expect(card(page, "Budget")).toBeHidden();
  await photo(page, "templates-phone-preview");
  expect(await overflows(page)).toEqual([]);
  await page.getByRole("button", { name: "Close preview" }).click();
  await expect(card(page, "Budget")).toBeInViewport();
});
