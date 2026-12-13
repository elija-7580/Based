// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test, type Page } from "@playwright/test";

// Verlauf an Personen, Etappe 5 (Plan „Based benutzbar machen“, 12.12.2026): private Notiz neben dem Record (Agenten
// nur mit Haken) und der Verlauf aus Workspace und Gesprächsschicht. Fotos (BASED_SCREENSHOTS=1):
// docs/design/screens/web-person-history-<zustand>-<theme>-<breite>.png.

type Client = { customers: (q: unknown) => Promise<unknown> };
const customers = <T,>(page: Page, q: unknown) =>
  page.evaluate((query) => (globalThis as unknown as { __based: { client: Client } }).__based.client.customers(query), q) as Promise<T>;

async function shots(page: Page, name: string, theme: string, browserName: string) {
  if (process.env.BASED_SCREENSHOTS !== "1" || browserName !== "chromium") return;
  for (const size of [{ width: 1280, height: 820 }, { width: 900, height: 600 }, { width: 1728, height: 1000 }]) {
    await page.setViewportSize(size);
    await page.waitForTimeout(300);
    await page.mouse.move(0, 0);
    await page.screenshot({ path: `../../docs/design/screens/web-person-history-${name}-${theme}-${size.width}.png` });
  }
  await page.setViewportSize({ width: 1280, height: 820 });
}

for (const theme of ["light", "dark"] as const) {
  test(`Person: private Notiz und Verlauf (${theme})`, async ({ page, browserName }) => {
    await page.addInitScript((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
    await page.setViewportSize({ width: 1280, height: 820 });
    await page.goto("/");
    await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
    const lena = await customers<{ id: string }>(page, { op: "createContact", name: "Lena Haddad", email: "lena@example.com" });
    await page.goto(`/#customer-${lena.id}`);
    await expect(page.getByTestId("customer-screen")).toHaveAttribute("data-loaded", "");

    const note = page.getByTestId("customer-private-note");
    await note.getByLabel("Your note about Lena Haddad").fill("Prefers calls to mail.");
    await expect(note).toContainText("Kept apart from the record");
    await note.getByText("Agents may read this note").click();
    await expect.poll(() => customers<{ body: string; agents: boolean }>(page, { op: "note", id: lena.id })).toEqual(expect.objectContaining({ body: "Prefers calls to mail.", agents: true }));
    await note.scrollIntoViewIfNeeded();
    await shots(page, "note", theme, browserName);

    // Verlauf: Workspace-Ereignisse plus Mail und Kalender (ohne Server: nur ein Satz, nichts bricht)
    await page.getByTestId("customer-tabs").getByRole("radio", { name: "Timeline" }).or(page.getByTestId("customer-tabs").getByRole("tab", { name: "Timeline" })).or(page.getByTestId("customer-tabs").getByText("Timeline")).first().click();
    const timeline = page.getByTestId("customer-timeline");
    await expect(timeline.getByTestId("customer-timeline-list")).toContainText("Added to Customers");
    await expect(timeline).toContainText("mail and calendar, newest first");
    await expect(timeline).not.toContainText("Looking up mail and calendar…");
    await shots(page, "timeline", theme, browserName);
  });
}
