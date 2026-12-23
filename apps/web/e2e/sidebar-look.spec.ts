// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test, type Page } from "@playwright/test";

// Elija 22.11.2026 (Vergleich App ↔ Website, Runde 2): die Seitenleiste öffnet das Workspace-Menü und zeigt je Seite in
// Ruhe nur das Icon; der Pfeil zum Aufklappen liegt an derselben Stelle und erscheint beim Überfahren.
// Fotos mit BASED_SCREENSHOTS=1 (Chromium): docs/design/screens/web-sidebar-look-<theme>-<breite>.png.

type Client = { command: (c: Record<string, unknown>) => Promise<string> };
const opacity = (page: Page, row: string, sel: string) =>
  page.getByRole("treeitem", { name: row }).locator(sel).first().evaluate((el) => Number(getComputedStyle(el).opacity));

for (const theme of ["light", "dark"] as const) {
  test(`Seitenleiste: Workspace-Menü ohne Logo, Pfeil erst beim Überfahren (${theme})`, async ({ page, browserName }) => {
    await page.addInitScript((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
    await page.setViewportSize({ width: 1280, height: 820 });
    await page.goto("/");
    await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
    const readingList = await page.evaluate(async () => {
      const c = (globalThis as unknown as { __based: { client: Client } }).__based.client;
      const parent = await c.command({ op: "createPage", title: "Projects" });
      await c.command({ op: "createPage", title: "Roadmap", parent });
      return c.command({ op: "createPage", title: "Reading list" });
    });
    const nav = page.getByRole("navigation", { name: "Workspace" });
    const workspace = nav.getByRole("button", { name: /^Workspace menu/ });
    await expect(workspace).toBeVisible();
    await expect(nav.getByTestId("workspace-name")).toHaveCount(0);
    await expect(nav.locator(".workspace-head img")).toHaveCount(0);
    await workspace.click();
    await page.getByRole("menuitem", { name: /Workspace settings/ }).click();
    await expect(page.getByTestId("workspace-name").getByRole("textbox")).not.toHaveValue("");
    await page.getByRole("navigation", { name: "Settings pages" }).getByRole("button", { name: "Back", exact: true }).click();
    await expect(nav.getByRole("tree", { name: "Pages" })).toBeVisible();

    for (const size of [{ width: 1280, height: 820 }, { width: 900, height: 600 }, { width: 1728, height: 1000 }]) {
      await page.setViewportSize(size);
      await page.mouse.move(size.width - 40, size.height - 40);
      // In Ruhe: Icon sichtbar, Pfeil nicht
      await expect.poll(() => opacity(page, "Reading list", ".twisty")).toBe(0);
      await expect.poll(() => opacity(page, "Reading list", ".tree-icon")).toBe(1);
      if (process.env.BASED_SCREENSHOTS === "1" && browserName === "chromium") {
        await page.screenshot({ path: `../../docs/design/screens/web-sidebar-look-${theme}-${size.width}.png` });
      }
    }

    // Überfahren: Pfeil an der Stelle des Icons, nichts verschiebt sich
    const row = page.getByRole("treeitem", { name: "Projects" });
    const titleBefore = (await row.locator(".tree-title").boundingBox())!;
    await row.hover();
    await expect.poll(() => opacity(page, "Projects", ".twisty")).toBe(1);
    await expect.poll(() => opacity(page, "Projects", ".tree-icon")).toBe(0);
    const twisty = (await row.locator(".twisty").boundingBox())!;
    const icon = (await row.locator(".tree-icon").boundingBox())!;
    expect(Math.abs(twisty.x - icon.x)).toBeLessThanOrEqual(1);
    expect((await row.locator(".tree-title").boundingBox())!.x).toBe(titleBefore.x);

    // Der Pfeil klappt auf wie bisher
    await row.getByRole("button", { name: "Expand" }).click();
    await expect(page.getByRole("treeitem", { name: "Roadmap" })).toBeVisible();

    // Elijá 22.12.2026 (Designsprache Runde 3, ersetzt „Farbe automatisch“ vom 23.11.): Seiten ohne eigenes Icon tragen
    // ein ruhiges Strichzeichen ohne Fläche, alle in derselben Farbe, auch nach Umbenennen und Neuladen.
    const tints = () => page.getByRole("tree").first().getByTestId("page-tile").evaluateAll((els) => els.map((el) => `${getComputedStyle(el).backgroundColor} ${getComputedStyle(el).color} ${el.getBoundingClientRect().width}`));
    const before = await tints();
    expect(before.length).toBeGreaterThanOrEqual(3);
    for (const t of before) expect(t).toMatch(/^rgba\(0, 0, 0, 0\) rgb\(\d+, \d+, \d+\) 20$/);
    expect(new Set(before).size).toBe(1);
    await page.evaluate((id) => (globalThis as unknown as { __based: { client: Client } }).__based.client.command({ op: "rename", id, title: "Books" }), readingList);
    await expect(page.getByRole("treeitem", { name: "Books" })).toBeVisible();
    expect(await tints()).toEqual(before);
    // Neuladen nur dort, wo das Testprofil speichert: WebKit läuft hier ohne OPFS im Speicher (BSD-416,
    // persist-reload.spec.ts), die Seiten wären danach weg.
    if (browserName === "chromium") {
      await page.reload();
      await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
      await expect(page.getByRole("treeitem", { name: "Roadmap" })).toBeVisible();
      expect(await tints()).toEqual(before);
    }
  });
}
