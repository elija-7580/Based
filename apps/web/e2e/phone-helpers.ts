// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, type Page } from "@playwright/test";

/** Die Agenda liegt hinter „…“ auf Home. */
export async function openAgenda(page: Page) {
  if (await page.getByTestId("phone-sections").count()) return;
  await page.getByTestId("phone-today").getByRole("button", { name: "More", exact: true }).tap();
  await page.getByRole("menuitem", { name: /^Agenda/ }).tap();
  await expect(page.getByTestId("phone-sections")).toBeVisible();
}

/** Das Blatt „Ask Based“ vom Feld in der Konsole aus. */
export async function openAsk(page: Page) {
  await page.getByTestId("phone-ask").tap();
  const sheet = page.getByTestId("phone-ask-sheet");
  await expect(sheet).toBeVisible();
  return { sheet, ask: page.locator("#phone-ask-input") };
}

/** Einen Ort öffnen, der nicht in der Leiste steht: Search zeigt sie alle. */
export async function openPlace(page: Page, name: string) {
  await page.getByTestId("phone-search").tap();
  await page.getByTestId("qf-command").filter({ hasText: new RegExp("^" + name + "$") }).tap();
  await expect(page.getByRole("combobox", { name: "Search pages" })).toHaveCount(0);
}

/** Das kurze Menü am Plus (nur auf Home). */
export async function createNew(page: Page, name: string) {
  await page.getByTestId("phone-head-create").tap();
  // Ein Eintrag kann dahinter eine Angabe tragen.
  await page.getByRole("menu", { name: "New", exact: true }).getByRole("menuitem", { name: new RegExp("^" + name) }).tap();
}

/** Der Seitenbaum steht am Telefon im Menü der Seite. */
export async function openPages(page: Page) {
  await page.getByRole("button", { name: "Page menu", exact: true }).click();
  await page.getByRole("menuitem", { name: "Pages around this one" }).click();
}

/** Tastatur auf- oder zuklappen: iOS verkleinert nur den sichtbaren Ausschnitt, nicht das Fenster. */
export const keyboard = (page: Page, height?: number) => page.evaluate(h => {
  Object.defineProperty(visualViewport, "height", { configurable: true, value: h ?? innerHeight });
  visualViewport!.dispatchEvent(new Event("resize"));
}, height);

type Served = { status: number; contentType: string; body: Buffer };
const served = new Map<string, Promise<Served>>();
/** Eine Datei des geprüften Stands, von Node geholt und behalten. Auf einer vollen Maschine bricht der Aufbau der Verbindung manchmal ab: dann noch einmal. */
export function servedFile(url: URL): Promise<Served> {
  const known = served.get(url.href) ?? load(url);
  served.set(url.href, known);
  return known;
}
async function load(url: URL): Promise<Served> {
  for (let left = 20; ; left--) {
    try {
      const file = await fetch(url);
      return { status: file.status, contentType: file.headers.get("content-type") ?? "", body: Buffer.from(await file.arrayBuffer()) };
    } catch (error) {
      if (!left) throw error;
      await new Promise((again) => setTimeout(again, 100));
    }
  }
}
