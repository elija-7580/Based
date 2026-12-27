// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Kein Fenster in der Mitte, nichts wird abgedunkelt (Elijá, 26.12.2026; docs/design/elements.md, „Fenster nur im Notfall“).
import { expect, test, type Locator, type Page } from "@playwright/test";

type Global = { __based: { client: { agents(q: unknown): Promise<{ id: string }>; chatTool(n: string, a: unknown): Promise<{ text: string }> } } };

async function start(page: Page, hash: string) {
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/" + hash);
  await page.waitForFunction(() => (globalThis as unknown as Partial<Global>).__based?.client);
}
const backdrop = (d: Locator) => d.evaluate((el) => getComputedStyle(el, "::backdrop").backgroundColor);

test("„New idea“ schreibt auf Home auf der Seite; Escape fragt vor dem Verwerfen, Speichern schließt", async ({ page }) => {
  await start(page, "#home");
  const open = page.getByRole("button", { name: /^New idea/ }).first();
  await open.click();
  const form = page.getByRole("form", { name: "New idea" });
  await expect(form.getByLabel("Note or link")).toBeFocused();
  await expect(page.locator("dialog[open]")).toHaveCount(0);
  await form.getByLabel("Note or link").fill("Ask about a late checkout");
  await page.keyboard.press("Escape");
  await expect(form.getByText("Not saved yet")).toBeVisible();
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect(form).toHaveCount(0);
});

test("Ein Dialog liegt am rechten Rand in voller Höhe, ohne Abdunkeln, und schließt mit Escape", async ({ page }) => {
  await start(page, "#home");
  await page.locator("body").press("?");
  const dialog = page.getByRole("dialog", { name: "Keyboard shortcuts" });
  await expect(dialog).toBeVisible();
  await expect.poll(async () => { const b = (await dialog.boundingBox())!; return [Math.round(b.x + b.width), Math.round(b.y), Math.round(b.height)]; }).toEqual([1280, 0, 820]);
  expect(await backdrop(dialog)).toBe("rgba(0, 0, 0, 0)");
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
});

test("Eine Rückfrage steht beim Knopf, der fragt, und bleibt im Bild", async ({ page }) => {
  await start(page, "#team");
  await page.evaluate(() => (globalThis as unknown as Global).__based.client.agents({ op: "createAgent", input: { name: "Writer", role: "drafts posts" } }));
  await page.getByTestId("team-agents").getByRole("button", { name: /^Writer/ }).click();
  await page.getByRole("button", { name: "Edit Writer" }).click();
  const button = page.getByRole("form").getByRole("button", { name: "Remove agent" });
  await button.click();
  const ask = page.getByRole("alertdialog", { name: "Remove Writer?" });
  await expect(ask).toBeVisible();
  const at = (await button.boundingBox())!;
  await expect.poll(async () => {
    const b = (await ask.boundingBox())!;
    const gap = b.y > at.y ? b.y - (at.y + at.height) : at.y - (b.y + b.height);
    return { near: gap >= 0 && gap <= 24, inside: b.x >= 0 && b.y >= 0 && b.x + b.width <= 1280 && b.y + b.height <= 820, width: Math.round(b.width) };
  }).toEqual({ near: true, inside: true, width: 320 });
  expect(await backdrop(ask)).toBe("rgba(0, 0, 0, 0)");
  await expect(ask.getByRole("button", { name: "Cancel" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(ask).toHaveCount(0);
  await expect(button).toBeFocused();
});

test("Viele gleiche Anfragen einer KI-App sind auf Home eine Zeile mit dem Namen der App", async ({ page }) => {
  await start(page, "#home");
  await page.evaluate(async () => {
    const { client } = (globalThis as unknown as Global).__based;
    for (let i = 1; i <= 5; i++) {
      const id = /\(id: ([^)]+)\)/.exec((await client.chatTool("create_page", { title: `Old draft ${i}` })).text)![1]!;
      await client.agents({ op: "createRun", data: { kind: "request", status: "needsYou", agentID: "ChatGPT", title: `Move to Trash: “Old draft ${i}”`,
        approval: { callID: "request", name: "trash_page", arguments: { id } }, requestedBy: { kind: "agent", name: "ChatGPT" } } });
    }
  });
  const needs = page.locator("[data-testid=home-group][data-group=needs]");
  await expect(needs.getByText("ChatGPT has 5 similar requests")).toBeVisible();
  await expect(needs.getByTestId("home-row")).toHaveCount(1);
  await expect(page.getByText("Removed agent")).toHaveCount(0);
  await needs.getByRole("button", { name: "Review 5 requests in Inbox" }).click();
  await expect(page).toHaveURL(/#notifications/);
});
