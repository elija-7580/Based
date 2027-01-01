// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test, type Page } from "@playwright/test";
import { classicHome } from "./classic-home.js";

// This spec is about the classic Home; Daily Home has its own (daily-home.spec.ts).
test.beforeEach(({ context }) => classicHome(context));

// Home, 24.12.2026 (Elija nach dem Test am Mac). Jeder Test hält eine Behebung fest:
//   · mehrere Einträge mit Shift wählen und auf einmal erledigen, mit einem Undo für alle;
//   · „e“ gedrückt halten erledigt der Reihe nach, wieder mit einem Undo für alle;
//   · die Seite in der Vorschau lässt sich bearbeiten, ihre Kästchen lassen sich dort abhaken;
//   · die Gliederung einer langen Seite hängt an der Seite und liegt nicht über der Liste daneben;
//   · je Datenbank abschaltbar, ob ihre fälligen Zeilen auf Home stehen („Show on Home“ im Menü der Datenbank).

type Hooks = { __based: { client: { command(c: unknown): Promise<string>; settled(): Promise<void>; agents(a: unknown): Promise<unknown> } } };
/** Änderung im Worker ankommen lassen und den Eingang abgleichen (sonst erst beim nächsten Abgleich: Hinweise „Due today“). */
const settled = (page: Page) => page.evaluate(async () => {
  const { client } = (globalThis as unknown as Hooks).__based;
  await client.settled();
  await client.agents({ op: "inboxSync" });
});
const command = (page: Page, c: unknown) => page.evaluate((x) => (globalThis as unknown as Hooks).__based.client.command(x), c);
const group = (page: Page, id: string) => page.locator(`[data-testid=home-group][data-group=${id}]`);
const rows = (page: Page) => group(page, "open").getByTestId("home-row");

async function openHome(page: Page) {
  await page.goto("/#home");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await expect(page.getByTestId("home")).toBeVisible();
}

/** Eine lange Seite mit Überschriften und je einem offenen Kästchen, im Editor getippt. */
async function longPage(page: Page, sections: number) {
  await page.addInitScript(() => localStorage.setItem("based.newEditor", "true"));
  await openHome(page);
  const id = await command(page, { op: "createPage", title: "Launch kit" });
  await page.goto(`/#page-${id}`);
  const editor = page.getByTestId("block-editor");
  await editor.getByTestId("block-editor-tail").click();
  for (let i = 0; i < sections; i++) {
    await page.keyboard.type(`# Section ${i}`);
    await page.keyboard.press("Enter");
    await page.keyboard.type(`[] Step ${i}`);
    await page.keyboard.press("Enter");
    await page.keyboard.press("Enter");
  }
  await expect(editor.locator('.bx2-block[data-type="todo"]')).toHaveCount(sections);
  await settled(page); // getippt wird hier schneller, als der Worker schreibt (rund 20 ms je Anschlag)
  await openHome(page);
  await expect(rows(page)).toHaveCount(Math.min(sections, 8));
}

const shots = async (page: Page, name: string) => {
  if (!process.env.BASED_SCREENSHOTS) return;
  const size = page.viewportSize()!;
  for (const [w, h] of [[1280, 820], [900, 600], [1728, 1000]] as const) {
    await page.setViewportSize({ width: w, height: h });
    for (const theme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: theme });
      await page.screenshot({ path: `test-results/screens/web-home-${name}-${theme}-${w}x${h}.png` });
    }
  }
  await page.emulateMedia({ colorScheme: "light" });
  await page.setViewportSize(size);
};

test("Home: mit Shift mehrere wählen, auf einmal erledigen, ein Undo holt alle zurück", async ({ page }) => {
  await longPage(page, 6);
  await rows(page).nth(1).click();
  await rows(page).nth(4).click({ modifiers: ["Shift"] });
  const batch = page.getByTestId("home-batch");
  await expect(batch).toContainText("4 selected");
  await expect(page.locator(".home-row[data-picked]")).toHaveCount(4);
  // höchstens ein Fokusrahmen: die gewählten Zeilen tragen die Fläche, keinen Rahmen je Zeile
  expect(await page.locator(".home-row[data-picked]").evaluateAll((els) => els.filter((el) => getComputedStyle(el).outlineStyle !== "none").length)).toBe(0);
  await shots(page, "select");
  // ⌘/Strg-Klick nimmt eine Zeile wieder heraus, Shift+J erweitert um eine
  await rows(page).nth(2).click({ modifiers: ["ControlOrMeta"] });
  await expect(batch).toContainText("3 selected");
  await rows(page).nth(2).click({ modifiers: ["ControlOrMeta"] });
  await page.keyboard.press("Shift+J");
  await expect(batch).toContainText("5 selected");
  await batch.getByRole("button", { name: /^Mark done/ }).click();
  await expect(rows(page)).toHaveCount(1);
  await expect(page.getByTestId("home-toast")).toContainText("5 marked done");
  await expect(batch).toHaveCount(0);
  await page.getByTestId("home-toast").getByRole("button", { name: "Undo" }).click();
  await expect(rows(page)).toHaveCount(6);
  // Tasten wie in Library und Mail: X wählt die Zeile, J geht weiter, ⇧X wählt bis hierher, ⌘A alle, Esc hebt auf
  await rows(page).nth(0).click();
  await page.keyboard.press("x");
  await expect(batch).toContainText("1 selected");
  await page.keyboard.press("j");
  await page.keyboard.press("j");
  await page.keyboard.press("Shift+X");
  await expect(batch).toContainText("3 selected");
  await page.keyboard.press("ControlOrMeta+a");
  await expect(batch).toContainText("6 selected");
  await page.keyboard.press("Escape");
  await expect(batch).toHaveCount(0);
  await expect(rows(page)).toHaveCount(6);
});

test("Home: „e“ gedrückt halten erledigt der Reihe nach, ein Undo holt alle zurück", async ({ page }) => {
  await longPage(page, 5);
  await rows(page).nth(0).click();
  await expect(page.getByTestId("home-preview")).toBeVisible();
  // Tastenwiederholung: weitere keydown ohne keyup
  await page.keyboard.down("e");
  await expect(rows(page)).toHaveCount(4);
  await page.keyboard.down("e");
  await expect(rows(page)).toHaveCount(3);
  await page.keyboard.down("e");
  await page.keyboard.up("e");
  await expect(rows(page)).toHaveCount(2);
  await expect(page.getByTestId("home-toast")).toContainText("3 marked done");
  await page.keyboard.press("z");
  await expect(rows(page)).toHaveCount(5);
  // ⌘Z ist überall „zurück“, ⇧⌘Z wiederholt: die ganze Folge, auch wenn der Hinweis schon weg ist
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect(rows(page)).toHaveCount(2);
  await expect(page.getByTestId("home-toast")).toHaveCount(0);
  await page.keyboard.press("ControlOrMeta+z");
  await expect(rows(page)).toHaveCount(5);
});

test("Home: die Seite in der Vorschau lässt sich bearbeiten, und ihre Gliederung liegt nicht über der Liste", async ({ page }) => {
  await page.setViewportSize({ width: 1512, height: 982 });
  await longPage(page, 8);
  await rows(page).nth(0).click();
  const preview = page.getByTestId("home-preview-page");
  const boxes = preview.locator('.bx2-block[data-type="todo"]');
  await expect(boxes).toHaveCount(8);
  // Gliederung: innerhalb der Seite oder ausgeblendet, nie über der Liste rechts
  const outline = page.getByTestId("page-outline");
  await expect(outline).toHaveCount(1);
  const list = (await page.getByTestId("home-list").boundingBox())!;
  const pageBox = (await preview.boundingBox())!;
  const bar = (await outline.boundingBox())!;
  expect(bar.x + bar.width).toBeLessThanOrEqual(pageBox.x + pageBox.width);
  expect(bar.x + bar.width <= list.x || bar.x >= list.x + list.width).toBe(true);
  // Kästchen in der Seite abhaken: die Seite bleibt offen, auch wenn es das gewählte ist
  await boxes.nth(7).getByRole("checkbox").click();
  await expect(boxes.nth(7).getByRole("checkbox")).toBeChecked();
  await expect(page.getByTestId("home-preview")).toBeVisible();
  // Schreiben: Buchstaben gehen in den Text, „e“ erledigt dabei nichts
  await preview.locator(".bx2-block").filter({ hasText: "Section 0" }).first().click();
  await page.keyboard.press("End");
  await page.keyboard.type(" edited here");
  await expect(preview).toContainText("Section 0 edited here");
  await expect(rows(page)).toHaveCount(8);
  await shots(page, "preview-edit");
  // beim Schließen holt Home die Liste neu: das abgehakte Kästchen ist weg
  await page.getByTestId("home-preview-close").click();
  await expect(rows(page)).toHaveCount(7);
  await expect(group(page, "open")).not.toContainText("Step 7");
});

test("Home: „Show on Home“ im Menü einer Datenbank schaltet ihre fälligen Zeilen ab und wieder an", async ({ page }) => {
  await openHome(page);
  const blockID = await command(page, { op: "seedDueTasks" });
  // Kein zweites `goto("/#home")`: dieselbe Adresse lädt in WebKit neu, und ohne festes Profil ist der Workspace dann leer.
  await expect(page.getByTestId("home-row").filter({ hasText: "File the tax return" })).toBeVisible({ timeout: 10_000 });
  await page.goto(`/#page-${blockID}`);
  await page.getByRole("button", { name: "Page menu", exact: true }).click();
  const item = page.getByRole("menuitemcheckbox", { name: "Show on Home" });
  await expect(item).toHaveAttribute("aria-checked", "true");
  await item.click();
  await expect(item).toHaveAttribute("aria-checked", "false");
  await settled(page);
  await openHome(page);
  await expect(page.getByTestId("home-sentence")).toBeAttached();
  await expect(page.getByTestId("home")).not.toContainText("File the tax return");
  await expect(page.getByTestId("home")).not.toContainText("Pay rent");
  await page.goto(`/#page-${blockID}`);
  await page.getByRole("button", { name: "Page menu", exact: true }).click();
  await page.getByRole("menuitemcheckbox", { name: "Show on Home" }).click();
  await settled(page);
  await openHome(page);
  await expect(page.getByTestId("home-row").filter({ hasText: "File the tax return" })).toBeVisible({ timeout: 10_000 });
});

// 24.12.2026 (Elija: „was ist der Unterschied zwischen To-dos und Tasks? Das macht irgendwie keinen Sinn.“): Kästchen aus
// Seiten stehen bei den Aufgaben ohne Datum in einer Gruppe. Höchstens acht frische stehen offen, der Rest ist eine
// Zeile, die mit Klick oder Enter aufklappt.
test("Home: Kästchen aus Seiten und Aufgaben sind eine Liste, ältere klappen mit einer Zeile auf", async ({ page }) => {
  await longPage(page, 10);
  await expect(page.locator("[data-testid=home-group][data-group=todos]")).toHaveCount(0);
  const open = group(page, "open");
  await expect(open.locator(".home-group-label")).toContainText("No date");
  await expect(open.locator(".home-group-count")).toHaveCount(0);
  const more = open.getByTestId("home-more");
  await expect(more).toContainText("2 more to-dos in pages");
  await shots(page, "one-list");
  // Klick klappt auf, ohne eine Vorschau zu öffnen
  await more.click();
  await expect(rows(page)).toHaveCount(10);
  await expect(more).toContainText("Show fewer to-dos");
  await expect(page.getByTestId("home-preview")).toHaveCount(0);
  await shots(page, "one-list-open");
  // Tastatur: J bis zur Zeile, Enter klappt zu; genau eine Zeile ist gewählt
  await rows(page).last().click();
  await page.keyboard.press("j");
  await expect(more).toHaveAttribute("aria-selected", "true");
  await expect(page.getByTestId("home-preview")).toHaveCount(0);
  await page.keyboard.press("Enter");
  await expect(rows(page)).toHaveCount(8);
  await expect(more).toContainText("2 more to-dos in pages");
  await expect(more).toHaveAttribute("aria-selected", "true");
  // ⌘A wählt nur Abhakbares: die Zeile zum Aufklappen gehört nicht zur Auswahl
  await page.keyboard.press("k");
  await page.keyboard.press("ControlOrMeta+a");
  await expect(page.getByTestId("home-batch")).toContainText("8 selected");
  await expect(more).not.toHaveAttribute("data-picked", "");
});
