// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test, type Page } from "@playwright/test";

// Etappe 4b (entschieden von Elijá am 13.12.2026): eigene Personen-Datenbank verknüpfen. Customers → Import and
// export → „Your people database…“: Datenbank wählen, Zuordnung ist vorgeschlagen; danach stehen ihre Zeilen unter
// People und haben eine Personenseite mit „From <Datenbank>“. Fotos (BASED_SCREENSHOTS=1, Chromium):
// docs/design/screens/web-people-database-<zustand>-<theme>-<breite>.png.

type Client = { chatTool: (name: string, input: unknown) => Promise<{ text: string; isError: boolean }> };
const tool = async (page: Page, name: string, input: unknown) => {
  const r = await page.evaluate(([n, i]) => (globalThis as unknown as { __based: { client: Client } }).__based.client.chatTool(n as string, i), [name, input] as const);
  expect(r.isError, r.text).toBe(false);
  return r.text;
};

async function shots(page: Page, name: string, theme: string, browserName: string) {
  if (process.env.BASED_SCREENSHOTS !== "1" || browserName !== "chromium") return;
  for (const size of [{ width: 1280, height: 820 }, { width: 900, height: 600 }, { width: 1728, height: 1000 }]) {
    await page.setViewportSize(size);
    await page.waitForTimeout(300);
    await page.mouse.move(0, 0);
    await page.screenshot({ path: `../../docs/design/screens/web-people-database-${name}-${theme}-${size.width}.png` });
  }
  await page.setViewportSize({ width: 1280, height: 820 });
}

for (const theme of ["light", "dark"] as const) {
  test(`Eigene Personen-Datenbank verknüpfen (${theme})`, async ({ page, browserName }) => {
    test.setTimeout(90_000);
    await page.addInitScript((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
    await page.setViewportSize({ width: 1280, height: 820 });
    await page.goto("/");
    await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
    const created = await tool(page, "create_database", { title: "Kontakte", inline: false, properties: { "E-Mail": "email", Telefon: "phone", Firma: "text" } });
    const db = /([0-9A-Fa-f-]{36})/.exec(created.split("\n").find((l) => /database/i.test(l) && /id/i.test(l)) ?? created)![1]!;
    await tool(page, "add_rows", { id: db, rows: [
      { title: "Anna Berger", values: { "E-Mail": "anna@berger.at", Telefon: "+43 660 1234567", Firma: "Berger GmbH" } },
      { title: "Max Huber", values: { Telefon: "+43 664 7654321" } },
    ] });

    await page.goto("/#customers-people");
    await expect(page.getByTestId("customers-screen")).toHaveAttribute("data-loaded", "");
    await page.getByRole("button", { name: "Import and export" }).click();
    await page.getByRole("menuitem", { name: /Your people database/ }).click();
    const dialog = page.getByTestId("people-db-dialog");
    await expect(dialog).toBeVisible();
    await dialog.getByTestId("people-db-pick").getByRole("button").click();
    await page.getByRole("menuitem", { name: /Kontakte/ }).click();
    // Vorschlag nach Spaltentyp und Namen
    await expect(dialog.getByTestId("people-db-phone")).toContainText("Telefon");
    await expect(dialog.getByTestId("people-db-email")).toContainText("E-Mail");
    await expect(dialog.getByTestId("people-db-company")).toContainText("Firma");
    await shots(page, "dialog", theme, browserName);
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(dialog).toHaveCount(0);

    await expect(page.getByTestId("customers-screen")).toContainText("Anna Berger");
    await expect(page.getByTestId("customers-screen")).toContainText("Max Huber");
    await page.getByText("Anna Berger").first().click();
    await expect(page.getByTestId("customer-name")).toHaveText("Anna Berger");
    await expect(page.getByTestId("customer-source")).toContainText("From Kontakte");
    await expect(page.getByTestId("customer-relations")).toHaveCount(0);
    await expect(page.getByTestId("customer-pipelines")).toHaveCount(0);
    await shots(page, "person", theme, browserName);
  });
}
