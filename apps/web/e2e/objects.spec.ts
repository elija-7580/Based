// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Plan „Based benutzbar machen“, Etappe 1 (12.12.2026): eine Adresse für jedes Ding und ein Rechtsklick je Art.
// Kopierte Links öffnen dasselbe Ding wieder: im Editor als Erwähnung, in ⌘K als Sprung.
import { expect, test, type Page } from "@playwright/test";
import { expectEditable, focusEditorEnd, pasteText } from "./editor-helpers.js";

type Client = { command: (c: Record<string, unknown>) => Promise<unknown> };
const command = <T,>(page: Page, c: Record<string, unknown>) => page.evaluate((cmd) => (globalThis as unknown as { __based: { client: Client } }).__based.client.command(cmd), c) as Promise<T>;
const nav = (page: Page) => page.getByRole("navigation", { name: "Workspace" });

async function ready(page: Page) {
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/");
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
}

/** Was „Copy link“ schreibt, ohne Rechte für die Zwischenablage: writeText wird mitgelesen. */
async function spyClipboard(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as { __copied: string[] };
    w.__copied = [];
    const clip = navigator.clipboard;
    if (clip) clip.writeText = async (t: string) => { w.__copied.push(t); };
  });
}
const copied = (page: Page) => page.evaluate(() => (window as unknown as { __copied: string[] }).__copied);

test("Rechtsklick auf eine Zeile zeigt die Befehle des Dings, Copy link gibt die based-Adresse", async ({ page }) => {
  await ready(page);
  const id = await command<string>(page, { op: "createPage", title: "Quarterly plan" });
  await page.goto("/#library");
  const row = page.getByRole("listitem", { name: "Quarterly plan" });
  await expect(row).toBeVisible();
  await spyClipboard(page);
  await row.click({ button: "right" });
  const menu = page.getByRole("menu", { name: "Context menu" });
  // Öffnen steht vorn, Kopieren hinten; dazwischen die Befehle aus dem Register (Connected, Aufgabe, Dev Log …)
  const items = menu.getByRole("menuitem");
  await expect(items.first()).toHaveText(/^Open$/);
  await expect(items.nth(1)).toHaveText(/^Open in new tab/);
  await expect(items.nth(2)).toHaveText(/^Open in split view/);
  await expect(items.last()).toHaveText(/^Copy link/);
  await expect(menu.getByRole("menuitem", { name: /^Connected/ })).toBeVisible();
  await menu.getByRole("menuitem", { name: "Copy link" }).click();
  await expect.poll(() => copied(page)).toEqual([`based://page/${id}`]);
});

test("Copy link in der Seitenleiste kopiert die based-Adresse, nicht die Fensteradresse", async ({ page }) => {
  await ready(page);
  const id = await command<string>(page, { op: "createPage", title: "Link me" });
  await spyClipboard(page);
  await nav(page).getByRole("treeitem", { name: "Link me" }).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Copy link" }).click();
  await expect.poll(() => copied(page)).toEqual([`based://page/${id}`]);
});

test("Eingefügter Seitenlink wird Erwähnung, ⌘K öffnet einen eingefügten Link", async ({ page }) => {
  await ready(page);
  const target = await command<string>(page, { op: "createPage", title: "Target page" });
  const host = await command<string>(page, { op: "createPage", title: "Host page" });
  await page.goto(`/#page-${host}`);
  await expectEditable(page);
  await focusEditorEnd(page);
  await pasteText(page, `based://page/${target}`);
  await expect(page.locator(`.bx2-mention[data-page="${target}"]`)).toHaveText(/Target page/);
  // auch die alte Fensteradresse der Mac-App
  await pasteText(page, ` tauri://localhost/#page-${target}`.trim());
  await expect(page.locator(`.bx2-mention[data-page="${target}"]`)).toHaveCount(2);

  await page.keyboard.press("ControlOrMeta+k");
  await page.keyboard.insertText(`based://page/${target}`);
  await expect(page.getByRole("option", { name: /Open linked page/ })).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(new RegExp(`#page-${target}$`));
});
