// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Lange Seiten und lange Chats zeichnen zuerst, was ins Fenster passt, den Rest gleich danach (packages/ui/src/
// drawing.ts). Suche, Sprungmarken, Auswahl, Drucken und die Rollstelle dürfen davon nichts merken.
import { expect, test, type Page } from "@playwright/test";

const BLOCKS = 900, TURNS = 40;

interface Tx { put(r: unknown): void }
interface Client {
  command(c: Record<string, unknown>): Promise<unknown>;
  settled(): Promise<void>;
  openPage(id: string): Promise<{ store: { transact(n: string, f: (tx: Tx) => void): void } }>;
  chatCreate(title: string): Promise<{ id: string }>;
  chatSave(id: string, base: number, events: unknown[]): Promise<unknown>;
}
type Hooks = { __based: { client: Client } };

async function ready(page: Page) {
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
}

/** Eine Seite mit vielen Absätzen „Line n“; zurück kommen ihre Kennung und die ihrer Blöcke. Offen ist danach Home. */
async function longPage(page: Page) {
  const made = await page.evaluate(async (count) => {
    const c = (globalThis as unknown as Hooks).__based.client;
    const id = await c.command({ op: "createPage", title: "Long page" }) as string;
    const { store } = await c.openPage(id);
    const now = (Date.now() - 978_307_200_000) / 1000, blocks = Array.from({ length: count }, () => crypto.randomUUID());
    store.transact("Seed", (tx) => {
      blocks.forEach((b, i) => tx.put({ kind: "block", data: { id: b, type: "text", parent: "b:" + id, sk: "b" + String(i).padStart(4, "0"), text: `Line ${i + 1}.`, createdAt: now, updatedAt: now } }));
    });
    await c.settled();
    return { id, blocks };
  }, BLOCKS);
  await page.evaluate(() => { location.hash = "home"; });
  await expect(page.getByTestId("home")).toBeVisible();
  await expect(page.getByTestId("block-editor")).toHaveCount(0);
  return made;
}

/** Öffnet eine Adresse und zählt `selector` im ersten Bild, das etwas davon zeigt; `act` läuft sofort danach. */
const firstFrame = (page: Page, hash: string, selector: string, act = "") => page.evaluate(async ([h, q, code]) => {
  location.hash = h!;
  for (let i = 0; i < 1200; i++) {
    await new Promise((r) => requestAnimationFrame(r));
    const n = document.querySelectorAll(q!).length;
    if (n > 1) { if (code) (0, eval)(code); return n; }
  }
  return 0;
}, [hash, selector, act]);

const LINES = "[data-testid=block-editor] [data-block-id]";

test("eine lange Seite steht zuerst mit ihrem Anfang da, gleich danach ganz", async ({ page }) => {
  await ready(page);
  const { id } = await longPage(page);
  const first = await firstFrame(page, `page-${id}`, LINES);
  expect(first).toBeGreaterThan(20);
  expect(first).toBeLessThan(BLOCKS / 2);
  await expect(page.locator(LINES).first()).toBeInViewport();
  await expect.poll(() => page.locator(LINES).count(), { timeout: 15_000 }).toBeGreaterThanOrEqual(BLOCKS);
});

test("⌘F findet sofort auch, was noch nicht gezeichnet war; Drucken druckt alles", async ({ page }) => {
  await ready(page);
  const { id } = await longPage(page);
  expect(await firstFrame(page, `page-${id}`, LINES, `dispatchEvent(new Event("beforeprint")); window.__printed = document.querySelectorAll("${LINES}").length`)).toBeLessThan(BLOCKS / 2);
  expect(await page.evaluate(() => (window as unknown as { __printed: number }).__printed)).toBeGreaterThanOrEqual(BLOCKS);

  await page.evaluate(() => { location.hash = "home"; });
  await expect(page.getByTestId("block-editor")).toHaveCount(0);
  expect(await firstFrame(page, `page-${id}`, LINES)).toBeLessThan(BLOCKS / 2);
  await page.keyboard.press("ControlOrMeta+f");
  await page.getByTestId("find-bar").getByRole("textbox").fill(`Line ${BLOCKS}.`);
  await expect(page.getByTestId("find-count")).toHaveText("1 of 1");
  await expect(page.locator(LINES, { hasText: `Line ${BLOCKS}.` })).toBeInViewport();
});

test("ein Link auf einen späten Block springt dorthin", async ({ page }) => {
  await ready(page);
  const { id, blocks } = await longPage(page);
  const target = blocks[BLOCKS - 100]!;
  await firstFrame(page, `page-${id}/${target}`, LINES);
  const block = page.locator(`[data-block-id="${target}"]`);
  await expect(block).toBeInViewport();
  await expect(block).toHaveClass(/bx2-flash/);
});

test("ein Sprung auf der schon offenen Seite trifft auch, was noch nicht gezeichnet ist", async ({ page }) => {
  await ready(page);
  const { id, blocks } = await longPage(page);
  const target = blocks[BLOCKS - 100]!;
  // Gleich nach dem ersten Bild, wie ein Treffer aus ⌘K
  expect(await firstFrame(page, `page-${id}`, LINES, `location.hash = "page-${id}/${target}"`)).toBeLessThan(BLOCKS / 2);
  const block = page.locator(`[data-block-id="${target}"]`);
  await expect(block).toBeInViewport();
  await expect(block).toHaveClass(/bx2-flash/);
});

test("Tippen, während der Rest noch gezeichnet wird, landet im angeklickten Block", async ({ page }) => {
  await ready(page);
  const { id } = await longPage(page);
  await firstFrame(page, `page-${id}`, LINES);
  const third = page.locator("[data-testid=block-editor] [data-editable-id]").nth(2);
  await third.click();
  await page.keyboard.press("End");
  await page.keyboard.type(" And more");
  await expect(third).toHaveText("Line 3. And more");
  await expect.poll(() => page.locator(LINES).count(), { timeout: 15_000 }).toBeGreaterThanOrEqual(BLOCKS);
  await expect(third).toHaveText("Line 3. And more");
  await expect(third).toBeFocused();
});

test("ein langer Chat steht zuerst mit den neuesten Nachrichten da und bleibt unten, wenn die älteren dazukommen", async ({ page }) => {
  await ready(page);
  const chat = await page.evaluate(async (turns) => {
    const c = (globalThis as unknown as Hooks).__based.client, { id } = await c.chatCreate("Long chat");
    await c.chatSave(id, 0, Array.from({ length: turns }, (_, i) => [
      { type: "userMessage", text: `Question ${i + 1}?`, at: Date.now() - (turns - i) * 60_000 }, { type: "started", model: "scripted" },
      { type: "text", text: `Answer ${i + 1}.\n\n- one\n- two\n- three` }, { type: "result", text: "", isError: false },
    ]).flat());
    return id;
  }, TURNS);
  const questions = "[data-testid=chat-page] [data-testid=user-message]";
  const first = await firstFrame(page, `chat/${chat}`, questions);
  expect(first).toBeLessThan(TURNS / 2);
  await expect(page.locator(questions).last()).toContainText(`Question ${TURNS}?`);
  await expect(page.locator(questions)).toHaveCount(TURNS, { timeout: 15_000 });
  await expect(page.locator(questions).first()).toContainText("Question 1?");
  await expect(page.locator(questions).last()).toBeInViewport();
});
