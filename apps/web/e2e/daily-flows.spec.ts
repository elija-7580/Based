// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Elijá 22.12.2026: „fühlt sich buggy an“, „Funktionen und Buttons oft sehr random“, „zurück mit Wischen geht immer in die
// zuletzt geöffnete Seite hinein“. Die Fehler aus dem Durchgang durch die täglichen Abläufe.
import { expect, test, type Page } from "@playwright/test";

const create = (page: Page, title: string) =>
  page.evaluate((t) => (globalThis as unknown as { __based: { client: { command: (c: unknown) => Promise<string> } } }).__based.client.command({ op: "createPage", title: t }), title);

async function start(page: Page) {
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/");
  await page.evaluate(() => { localStorage.clear(); sessionStorage.clear(); });
  await page.reload();
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
}
const go = (page: Page, hash: string) => page.evaluate((h) => { location.hash = h; }, hash);

test("Wer nach Home zurückkehrt, landet mit Zurück nicht wieder in der eben geöffneten Seite", async ({ page }) => {
  await start(page);
  const id = await create(page, "Opened last");
  await go(page, "#home");
  await expect(page.locator(".home")).toBeVisible();
  await go(page, "#page-" + id);
  await expect(page.getByLabel("Page title")).toHaveValue("Opened last");
  await page.getByRole("navigation", { name: "Workspace" }).getByRole("button", { name: /^Home/ }).first().click();
  await expect(page.locator(".home")).toBeVisible();
  await page.evaluate(() => { const h = (globalThis as unknown as { __based: { history: { canBack: boolean; back: () => void } } }).__based.history; if (h.canBack) h.back(); });
  await expect(page.getByLabel("Page title")).toHaveCount(0);
});

test("Tippen in einem offenen Dialog löst hinter ihm nichts aus, auch wenn kein Feld den Fokus hat", async ({ page }) => {
  await start(page);
  await go(page, "#calendar");
  await page.getByRole("button", { name: "New event" }).first().click();
  const dialog = page.getByTestId("event-dialog");
  await expect(dialog.getByLabel(/^Title/)).toBeFocused();
  await dialog.getByRole("heading", { name: "New event" }).evaluate((h: HTMLElement) => h.focus());
  await page.keyboard.type("cge");
  await expect(page).toHaveURL(/#calendar$/);
  await expect(page.locator("dialog[open], [role=dialog]")).toHaveCount(1);
});

test("„Copy link“ im Seitenmenü sagt, dass kopiert wurde, und gibt die based-Adresse", async ({ page }) => {
  await start(page);
  const id = await create(page, "Copy me");
  await page.evaluate(() => {
    const w = window as unknown as { __copied: string[] };
    w.__copied = [];
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (t: string) => { w.__copied.push(t); } } });
  });
  await go(page, "#page-" + id);
  await page.getByRole("button", { name: "Page menu" }).click();
  await page.getByRole("menuitem", { name: "Copy link" }).click();
  await expect(page.getByTestId("copy-toast")).toHaveText("Link copied.");
  expect(await page.evaluate(() => (window as unknown as { __copied: string[] }).__copied)).toEqual([`based://page/${id}`]);
});

// MARK: Personen, Aufnahmen, Dateien (22.12.2026)

const objects = <T,>(page: Page, area: "customers" | "calls", q: unknown) => page.evaluate(([a, x]) =>
  (globalThis as unknown as { __based: { client: Record<string, (q: unknown) => Promise<unknown>> } }).__based.client[a as string]!(x), [area, q] as const) as Promise<T>;

test("Person: Speichern springt nicht, die Pipeline von hier nimmt Personen, Löschen geht mit ⌘Z zurück", async ({ page }) => {
  await start(page);
  await page.setViewportSize({ width: 1280, height: 600 });
  const { id } = await objects<{ id: string }>(page, "customers", { op: "createContact", name: "Anna Berger", email: "anna@gmail.com" });
  await go(page, "#customer-" + id);
  await expect(page.getByTestId("customer-name")).toHaveText("Anna Berger");

  // Speichern: kein „Loading…“ dazwischen, die Stelle auf der Seite bleibt
  const phone = page.getByTestId("customer-details").getByLabel("Phone");
  await phone.scrollIntoViewIfNeeded();
  await page.evaluate(() => {
    const w = globalThis as unknown as { __gone: boolean };
    w.__gone = false;
    new MutationObserver(() => { if (!document.querySelector("[data-testid=customer-details]")) w.__gone = true; }).observe(document.body, { childList: true, subtree: true });
  });
  await phone.fill("+43 1 234");
  await page.getByRole("button", { name: /^Save/ }).click();
  await expect(page.getByRole("button", { name: /^Save/ })).toHaveCount(0);
  await expect(phone).toHaveValue("+43 1 234");
  expect(await page.evaluate(() => (globalThis as unknown as { __gone: boolean }).__gone)).toBe(false);

  // Pipeline für Personen: die Person steht danach darin
  await page.getByRole("button", { name: "Add to pipeline" }).click();
  await page.getByRole("menuitem", { name: /New pipeline/ }).click();
  const dialog = page.getByTestId("customers-new-pipeline");
  await expect(dialog).toContainText("Tracks contacts");
  await dialog.getByRole("textbox").first().fill("Hiring");
  await dialog.getByRole("button", { name: /^Create/ }).click();
  await expect(page.getByTestId("customer-pipelines")).toContainText("Hiring");

  await page.getByRole("button", { name: /^More/ }).click();
  await page.getByRole("menuitem", { name: /^Delete/ }).click();
  await page.getByRole("alertdialog").or(page.getByRole("dialog")).getByRole("button", { name: "Delete" }).click();
  const list = page.getByTestId("customers-screen").getByRole("link", { name: /Anna Berger/ });
  await expect(page.getByTestId("trash-toast")).toBeVisible();
  await expect(list).toHaveCount(0);
  await page.keyboard.press("ControlOrMeta+z");
  await expect(list).toHaveCount(1);
});

test("Sprachnotiz: umbenannte Seite, gleicher Name in Calls; Löschen geht zurück; kaputte Datei wird gemeldet", async ({ page }) => {
  await start(page);
  const note = await objects<{ id: string; pageID: string }>(page, "calls", { op: "create", voiceNote: true });
  await go(page, "#page-" + note.pageID);
  await page.getByLabel("Page title").fill("Newsletter idea");
  await go(page, "#voice-notes");
  const row = page.getByTestId("calls-row").filter({ hasText: "Newsletter idea" });
  await expect(row).toHaveCount(1);

  await row.click();
  await page.getByRole("button", { name: /^More/ }).click();
  await page.getByRole("menuitem", { name: /^Delete/ }).click();
  await page.getByRole("alertdialog").or(page.getByRole("dialog")).getByRole("button", { name: "Delete" }).click();
  await expect(page.getByTestId("trash-toast")).toContainText("Deleted “Newsletter idea”");
  await page.keyboard.press("ControlOrMeta+z");
  await go(page, "#voice-notes");
  await expect(row).toHaveCount(1);

  await page.locator("[data-testid=calls-screen] input[type=file]").setInputFiles({ name: "broken.mp3", mimeType: "audio/mpeg", buffer: Buffer.from("no audio") });
  await expect(page.getByRole("alert").filter({ hasText: "broken.mp3" })).toContainText("can’t be read as audio");
  await expect(page.getByTestId("calls-row")).toHaveCount(1);
});

test("Datei: aus der Ansicht in den Papierkorb und mit ⌘Z zurück; genauer Name steht in Quick Find vorn", async ({ page }) => {
  await start(page);
  await create(page, "Offer notes");
  await go(page, "#drive");
  await page.locator("[data-testid=drive-screen] input[type=file]").first().setInputFiles({ name: "offer.txt", mimeType: "text/plain", buffer: Buffer.from("") });
  const row = page.locator("[data-drive-row]").filter({ hasText: "offer" });
  await expect(row).toHaveCount(1);

  await page.keyboard.press("ControlOrMeta+k");
  await page.getByRole("dialog", { name: "Quick Find" }).getByRole("combobox").fill("offer.txt");
  await expect(page.locator("[role=option]").first()).toContainText("offer.txt");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("drive-file")).toContainText("This file is empty.");

  await page.getByRole("button", { name: "Actions for offer.txt" }).click();
  await page.getByRole("menuitem", { name: /Move to Trash/ }).click();
  await expect(page.getByTestId("trash-toast")).toContainText("offer.txt");
  await page.keyboard.press("ControlOrMeta+z");
  await go(page, "#drive");
  await expect(row).toHaveCount(1);
});
