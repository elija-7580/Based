// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test, type Page } from "@playwright/test";

// Objekt-Vertrag, Etappe 3 (Plan „Based benutzbar machen“, 12.12.2026): „@“ im Editor findet nicht nur Seiten, sondern
// jedes Ding mit einer Heimat (hier eine Person aus Customers). Die Erwähnung trägt `based://person/<id>`, zeigt den
// Namen mit dem Icon der Art, hat das Objektmenü der Art und öffnet beim Klick die Person.
// Fotos (BASED_SCREENSHOTS=1): test-results/screens/web-object-mention-<zustand>-<theme>-<breite>.png.

type Client = { customers: (q: unknown) => Promise<unknown>; command: (c: unknown) => Promise<string> };
const based = <T,>(page: Page, fn: "customers" | "command", q: unknown) =>
  page.evaluate(([f, query]) => (globalThis as unknown as { __based: { client: Client } }).__based.client[f as "customers"](query), [fn, q] as const) as Promise<T>;

const editor = (page: Page) => page.getByTestId("block-editor");
const fields = (page: Page) => editor(page).locator("[data-editable-id]");

async function shots(page: Page, name: string, theme: string, browserName: string) {
  if (process.env.BASED_SCREENSHOTS !== "1" || browserName !== "chromium") return;
  for (const size of [{ width: 1280, height: 820 }, { width: 900, height: 600 }, { width: 1728, height: 1000 }]) {
    await page.setViewportSize(size);
    await page.waitForTimeout(300);
    await page.screenshot({ path: `test-results/screens/web-object-mention-${name}-${theme}-${size.width}.png` });
  }
  await page.setViewportSize({ width: 1280, height: 820 });
}

for (const theme of ["light", "dark"] as const) {
  test(`@ erwähnt eine Person, die Erwähnung öffnet sie (${theme})`, async ({ page, browserName }) => {
    await page.addInitScript((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
    await page.setViewportSize({ width: 1280, height: 820 });
    await page.goto("/");
    await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
    const acme = await based<{ id: string }>(page, "customers", { op: "createCompany", name: "Acme" });
    const person = await based<{ id: string }>(page, "customers", { op: "createContact", name: "Lena Haddad", email: "lena@example.com", companyID: acme.id });
    const pageID = await based<string>(page, "command", { op: "createPage", title: "Meeting prep" });
    await page.goto(`/#page-${pageID}`);
    await expect(editor(page)).toBeVisible();
    await editor(page).getByTestId("block-editor-tail").click();
    await expect(fields(page).first()).toBeFocused();

    await page.keyboard.type("Ask @lena");
    const menu = page.getByTestId("mention-menu");
    const option = menu.getByRole("option", { name: /Lena Haddad/ });
    await expect(option).toBeVisible();
    await expect(menu).toContainText("People");
    await shots(page, "menu", theme, browserName);

    await page.keyboard.press("Enter");
    const chip = fields(page).first().locator(".bx2-mention[data-object]");
    await expect(chip).toHaveAttribute("data-object", `based://person/${person.id}`);
    await expect(chip.locator(".bx2-mention-title")).toHaveText("Lena Haddad");
    await page.keyboard.type("about the offer");
    await page.mouse.move(0, 0);
    await shots(page, "chip", theme, browserName);

    // Nach dem Neuladen bleibt es eine Erwähnung derselben Person (gespeichert als Link-Erwähnung). Nur in Chromium:
    // WebKit speichert im Standard-Kontext nur im Speicher (wie in block-editor.spec)
    if (browserName === "chromium") {
      await page.waitForTimeout(600);
      await page.reload();
      await expect(chip.locator(".bx2-mention-title")).toHaveText("Lena Haddad");
    }

    // Rechtsklick: das Menü der Art (Öffnen, Copy link) wie überall in der App
    await chip.click({ button: "right" });
    await expect(page.getByRole("menuitem", { name: "Copy link" })).toBeVisible();
    await page.keyboard.press("Escape");

    // Klick öffnet die Person an ihrer Heimat
    await chip.click();
    await expect(page.getByTestId("customer-name")).toHaveText("Lena Haddad");

    // …und dort steht unter „Connected“, wo sie erwähnt ist und womit sie verbunden ist; ein Klick führt zurück
    const mentioned = page.getByTestId("connected");
    await expect(mentioned).toContainText("Mentions this");
    // Die Firma ist eine Eigenschaft der Person und steht deshalb nicht noch einmal hier
    await expect(page.getByTestId("customer-company")).toContainText("Acme");
    await expect(mentioned.getByRole("group", { name: "Companies" })).toHaveCount(0);
    await shots(page, "connected", theme, browserName);
    await mentioned.getByRole("button", { name: "Meeting prep" }).click();
    await expect(fields(page).first()).toContainText("Lena Haddad");
    await expect(chip).toHaveRole("link");
    await expect(chip).toHaveAttribute("tabindex", "0");
    await chip.press("Enter");
    await expect(page.getByTestId("customer-name")).toHaveText("Lena Haddad");
  });
}

/** Eine Seite „Lighthouse“ und eine leere Seite, in deren Zeile die Schreibmarke steht. Die Seitensuche scheitert, bis `mend` läuft. */
async function brokenSearch(page: Page) {
  await page.goto("/");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await based<string>(page, "command", { op: "createPage", title: "Lighthouse" });
  const pageID = await based<string>(page, "command", { op: "createPage", title: "Trip" });
  await page.goto(`/#page-${pageID}`);
  await editor(page).getByTestId("block-editor-tail").click();
  await expect(fields(page).first()).toBeFocused();
  await page.evaluate(() => {
    const lab = globalThis as unknown as { broken: boolean; searches: number; __based: { client: { findPages: (q: string, n?: number) => Promise<unknown> } } };
    const { client } = lab.__based, find = client.findPages.bind(client);
    lab.broken = true;
    lab.searches = 0;
    client.findPages = (q, n) => { lab.searches++; return lab.broken ? Promise.reject(new Error("Part of Based couldn't load.")) : find(q, n); };
  });
  const menu = page.getByTestId("mention-menu");
  return {
    menu,
    list: menu.getByRole("listbox", { name: "Mention a page" }),
    status: menu.getByRole("status"),
    retry: menu.getByRole("option", { name: "Retry" }),
    searches: () => page.evaluate(() => (globalThis as unknown as { searches: number }).searches),
    mend: () => page.evaluate(() => { (globalThis as unknown as { broken: boolean }).broken = false; }),
  };
}
const ADVICE = "Save any open work, then reload Based.";

test("@ bei gescheiterter Seitensuche: der Hinweis steht neben der Liste, kein „New page“, und Retry geht mit der Maus", async ({ page }) => {
  const { menu, list, status, retry, mend } = await brokenSearch(page);
  await page.keyboard.type("@Light");
  await expect(status).toHaveText("Couldn’t search pages.");
  await expect(list.getByRole("status")).toHaveCount(0); // eine Liste enthält nur Einträge
  await expect(menu.getByText(/New page/)).toHaveCount(0);
  // Enter gilt dem Text, der Hinweis geht
  await page.keyboard.press("Enter");
  await expect(menu).toHaveCount(0);
  await expect(fields(page)).toHaveCount(2);
  await page.keyboard.type("@Light");
  await expect(status).toBeVisible();
  await mend();
  await retry.click();
  await menu.getByRole("option", { name: /^Lighthouse/ }).click();
  await expect(fields(page).nth(1).locator(".bx2-mention")).toContainText("Lighthouse");
  await expect(fields(page).first()).toHaveText("@Light");
});

test("@ bei gescheiterter Seitensuche: Tippen zählt nicht als neuer Versuch, Retry geht mit den Pfeiltasten", async ({ page }) => {
  const { menu, status, retry, searches, mend } = await brokenSearch(page);
  await page.keyboard.type("@Light", { delay: 60 });
  await expect.poll(searches).toBeGreaterThan(3);
  await expect(status).toHaveText("Couldn’t search pages.");
  await expect(retry).toHaveAttribute("aria-selected", "false");
  const before = await searches();
  await page.keyboard.press("ArrowDown");
  await expect(retry).toHaveAttribute("aria-selected", "true");
  await expect(fields(page).first()).toHaveAttribute("aria-activedescendant", (await retry.getAttribute("id"))!);
  await page.keyboard.press("Enter");
  await expect.poll(searches).toBe(before + 1);
  await expect(status).toContainText(ADVICE);
  await mend();
  await page.keyboard.press("ArrowDown");
  await expect(retry).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Enter");
  await expect(menu.getByRole("option", { name: /^Lighthouse/ })).toBeVisible();
  await expect(status).toHaveText("");
  await page.keyboard.press("Enter");
  await expect(fields(page).first().locator(".bx2-mention")).toContainText("Lighthouse");
});

test("@ bei gescheiterter Seitensuche: Datum und Person lassen sich trotzdem sofort einsetzen", async ({ page }) => {
  const { menu, retry } = await brokenSearch(page);
  await based(page, "customers", { op: "createContact", name: "Lena Haddad", email: "lena@example.com" });
  // Enter kommt vor den Treffern
  await page.keyboard.type("@tomorrow");
  await page.keyboard.press("Enter");
  await expect(fields(page).first().locator(".bx2-mention[data-date]")).toHaveCount(1);
  await expect(fields(page)).toHaveCount(1);
  await page.keyboard.type("with @lena");
  const lena = menu.getByRole("option", { name: /Lena Haddad/ });
  await expect(lena).toHaveAttribute("aria-selected", "true");
  // Über dem ersten Treffer steht „Retry“. Kommt die Antwort auf den letzten Buchstaben erst jetzt, steht die Wahl wieder oben
  const step = (key: string, row: typeof lena) => expect(async () => {
    await page.keyboard.press(key);
    await expect(row).toHaveAttribute("aria-selected", "true", { timeout: 500 });
  }).toPass({ timeout: 5_000 });
  await step("ArrowUp", retry);
  await step("ArrowDown", lena);
  await page.keyboard.press("Enter");
  await expect(fields(page).first().locator(".bx2-mention[data-object]")).toContainText("Lena Haddad");
});
