// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test, type Page } from "@playwright/test";

// Codex-Review F20/R6 (13.12.2026): „Connected“ zeigt nicht nur, man verbindet dort auch. ⌥⌘L (oder „Link…“) sucht
// ein beliebiges Ding wie @, ↩ verbindet es in beide Richtungen; „Unlink“ löst die Verbindung, „Undo“ stellt sie
// wieder her. Fotos (BASED_SCREENSHOTS=1): docs/design/screens/web-connected-link-<zustand>-<theme>-<breite>.png.

type Client = { customers: (q: unknown) => Promise<unknown>; agents: (q: unknown) => Promise<unknown> };
const based = <T,>(page: Page, fn: "customers" | "agents", q: unknown) =>
  page.evaluate(([f, query]) => (globalThis as unknown as { __based: { client: Client } }).__based.client[f as "customers"](query), [fn, q] as const) as Promise<T>;

async function shots(page: Page, name: string, theme: string, browserName: string) {
  if (process.env.BASED_SCREENSHOTS !== "1" || browserName !== "chromium") return;
  for (const size of [{ width: 1280, height: 820 }, { width: 900, height: 600 }, { width: 1728, height: 1000 }]) {
    await page.setViewportSize(size);
    await page.waitForTimeout(300);
    await page.screenshot({ path: `../../docs/design/screens/web-connected-link-${name}-${theme}-${size.width}.png` });
  }
  await page.setViewportSize({ width: 1280, height: 820 });
}

for (const theme of ["light", "dark"] as const) {
  test(`Connected: Person mit Projekt verbinden, lösen, rückgängig (${theme})`, async ({ page, browserName }) => {
    await page.addInitScript((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
    await page.setViewportSize({ width: 1280, height: 820 });
    await page.goto("/");
    await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
    const person = await based<{ id: string }>(page, "customers", { op: "createContact", name: "Lena Haddad", email: "lena@example.com" });
    // A chat is searchable in Quick Find, but cannot be a manual domain link.
    await page.evaluate(() => (globalThis as unknown as { __based: { client: { chatCreate(title: string): Promise<unknown> } } }).__based.client.chatCreate("Spring chat"));
    const project = await based<{ id: string }>(page, "agents", { op: "createProject", name: "Spring launch" });
    await page.goto(`/#customer-${person.id}`);
    await expect(page.getByTestId("customer-name")).toHaveText("Lena Haddad");
    const connected = page.getByTestId("connected");
    await expect(connected.getByRole("button", { name: /^Link…/ })).toBeVisible();
    await shots(page, "empty", theme, browserName);

    // Tastatur: ⌥⌘L öffnet die Suche, tippen, ↩ verbindet
    await page.keyboard.press("ControlOrMeta+Alt+KeyL");
    const dialog = page.getByTestId("connected-link-dialog");
    await expect(dialog).toBeVisible();
    await page.keyboard.type("spring");
    const hit = dialog.getByRole("option", { name: /Spring launch/ });
    await expect(hit).toBeVisible();
    await expect(dialog.getByRole("option", { name: /Spring chat/ })).toHaveCount(0);
    await expect(hit).toHaveAttribute("aria-selected", "true");
    await shots(page, "dialog", theme, browserName);
    await page.keyboard.press("Enter");
    await expect(dialog).toBeHidden();
    const projects = connected.getByRole("group", { name: "Projects" });
    await expect(projects).toContainText("Spring launch");
    await expect(projects).toContainText("Linked");
    await expect(page.getByTestId("connected-toast")).toContainText("Linked Spring launch");
    await shots(page, "linked", theme, browserName);

    // Die Gegenseite kennt die Verbindung
    await page.goto(`/#project-${project.id}`);
    await expect(page.getByTestId("connected").getByRole("group", { name: "People" })).toContainText("Lena Haddad");

    // Lösen und rückgängig
    await page.goto(`/#customer-${person.id}`);
    await projects.hover();
    await connected.getByTestId("connected-unlink").click();
    await expect(connected.getByRole("group", { name: "Projects" })).toHaveCount(0);
    const toast = page.getByTestId("connected-toast");
    await toast.getByRole("button", { name: "Undo" }).click();
    await expect(connected.getByRole("group", { name: "Projects" })).toContainText("Spring launch");
  });
}
