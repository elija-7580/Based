// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test, type Page } from "@playwright/test";
import { blockEditor } from "./editor-helpers.js";

// Eine geöffnete Datenbank lädt ihre Zeilen ohne deren Text: Der Peek zeigt ihn trotzdem, und Duplizieren kopiert ihn mit.

type Store = { children(p: string): string[]; blocks: { get(id: string): Record<string, unknown> | undefined }; transact(n: string, fn: (tx: { put(r: unknown): void }) => void): void };
type Based = { client: { command(c: unknown): Promise<string>; settled(): Promise<void>; openPage(id: string): Promise<{ store: Store; close(): void }> } };

async function texts(page: Page, row: string): Promise<unknown[]> {
  return page.evaluate(async (id) => {
    const p = await (globalThis as unknown as { __based: Based }).__based.client.openPage(id);
    const out = p.store.children("b:" + id).map((x) => p.store.blocks.get(x)?.text);
    p.close();
    return out;
  }, row);
}

test("Zeilentext: im Peek da, im Duplikat vollständig", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  const db = await page.evaluate(async () => {
    const { client } = (globalThis as unknown as { __based: Based }).__based;
    const root = await client.command({ op: "createDatabase", title: "Notes", rows: 0 });
    const p = await client.openPage(root);
    const put = (id: string, parent: string, type: string, text: string) => p.store.transact("t", (tx) => tx.put({ kind: "block", data: { id, parent, type, text, sk: "a1", createdAt: 1, updatedAt: 1 } }));
    put("ROW-A", "d:" + (p.store.blocks.get(root)!.props as { databaseID: string }).databaseID, "page", "Alpha");
    put("TXT-A", "b:ROW-A", "text", "Words inside the row");
    await client.settled();
    p.close();
    return root;
  });
  await page.waitForTimeout(50); // die Replik ist zu, die Datenbank öffnet sich gleich neu
  await page.evaluate((id) => { location.hash = "#page-" + id; }, db);
  const cell = page.getByRole("gridcell", { name: /^Alpha/ });
  await cell.hover();
  await page.getByRole("button", { name: "Open Alpha" }).click();
  const peek = page.getByTestId("row-peek");
  await expect(blockEditor(peek)).toContainText("Words inside the row");
  await page.keyboard.press("Escape");
  await expect(peek).toHaveCount(0);

  await cell.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Duplicate" }).click();
  await expect(page.locator('[data-testid="database-view"] [data-row-id]')).toHaveCount(2);
  const copy = (await page.locator('[data-testid="database-view"] [data-row-id]').evaluateAll((els) => els.map((e) => e.getAttribute("data-row-id")!))).find((id) => id !== "ROW-A")!;
  await expect.poll(() => texts(page, copy)).toEqual(["Words inside the row"]);
});
