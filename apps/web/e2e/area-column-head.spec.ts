// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Zweite Spalte (Elijá 26.12.2026): Name des Bereichs als Kopf, Leiste eine Farbe bis zum Fensterrand, bei Agents nur die
// täglichen Orte und der Rest unter „More“, eine Zeile je Chat nach Tagen, Suche als Zeichen, Skills als eigener Ort.
import { expect, test, type Page } from "@playwright/test";

const SKILL = "---\nname: tidy-notes\ndescription: Tidy up meeting notes\n---\n\n# Tidy notes\n\nSort by topic.\n";

async function open(page: Page, hash: string, width = 1280, height = 820) {
  await page.setViewportSize({ width, height });
  await page.goto("/" + hash);
  await expect(page.getByTestId("area-column")).toBeVisible();
}

async function chats(page: Page, titles: readonly string[]) {
  await page.waitForFunction(() => "__basedChat" in globalThis);
  for (const [i, title] of titles.entries()) {
    if (i) await page.getByTestId("chat-page").getByRole("button", { name: "New chat", exact: true }).click();
    await page.evaluate((t) => {
      const chat = (globalThis as unknown as { __basedChat: { useScript(s: unknown): void; controller: { send(t: string): void } } }).__basedChat;
      chat.useScript([{ text: "Done." }]);
      chat.controller.send(t);
    }, title);
    await expect(page.getByTestId("chat-side").getByRole("listitem").filter({ hasText: title })).toBeVisible();
    await expect(page.getByTestId("answer-text").first()).toContainText("Done.");
  }
}

for (const theme of ["light", "dark"] as const) test(`Mac: Leiste eine Farbe bis zum Rand, Kopf der Spalte auf Höhe des Seitenkopfs (${theme})`, async ({ page }) => {
  await page.addInitScript((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
  await open(page, "#tasks");
  await page.evaluate(() => { document.documentElement.dataset.shell = "desktop"; });
  const look = () => page.evaluate(() => {
    // die erste gefüllte Fläche unter einem Punkt; die Leiste malt Farbe und Trennlinie als einen Verlauf
    const fill = (x: number, y: number) => document.elementsFromPoint(x, y).map((e) => getComputedStyle(e)).map((s) => s.backgroundImage.match(/rgba?\([^)]*\)/g)?.at(-1) ?? s.backgroundColor).find((c) => c !== "rgba(0, 0, 0, 0)");
    const side = document.querySelector(".sidebar")!.getBoundingClientRect();
    return { top: side.top, strip: fill(side.right - 6, 3), body: fill(side.right - 6, side.bottom - 90) };
  });
  await expect.poll(async () => { const l = await look(); return l.top === 0 && l.strip === l.body; }).toBe(true);
  const head = (await page.getByTestId("area-column-head").boundingBox())!;
  const bar = (await page.getByTestId("area-topbar").boundingBox())!;
  expect(Math.abs(head.y - bar.y)).toBeLessThanOrEqual(1);
  expect(Math.abs(head.height - bar.height)).toBeLessThanOrEqual(1);
  await expect(page.getByTestId("area-column-head")).toHaveText("Tasks");
});

test("Agents: Orte bleiben zwischen Chat und Agents an derselben Stelle, der Pfad nennt den Bereich nicht doppelt", async ({ page }) => {
  await open(page, "#chat");
  await expect(page.getByTestId("area-column-head")).toHaveText("Agents");
  const at = () => page.getByTestId("team-tab-runs").boundingBox();
  const back = () => page.getByRole("button", { name: "Back", exact: true }).first().boundingBox();
  const [row, button] = [await at(), (await back())!];
  await page.getByTestId("team-tab-skills").click();
  await expect(page.getByTestId("team-skills-empty")).toBeVisible();
  expect(await at()).toEqual(row);
  const now = (await back())!;
  expect(Math.abs(now.x - button.x) + Math.abs(now.y - button.y)).toBeLessThanOrEqual(1);
  await expect(page.getByTestId("area-topbar").getByRole("link", { name: "Agents", exact: true })).toHaveCount(0);
  // Schmal ohne Spalte steht der Bereich wieder im Pfad.
  await page.setViewportSize({ width: 800, height: 700 });
  if (await page.getByTestId("area-column").isHidden()) await expect(page.getByTestId("area-topbar").getByRole("link", { name: "Agents", exact: true })).toBeVisible();
});

test("Agents: „More“ klappt auf, bleibt nach dem Neuladen und ist offen, wenn man dort ist", async ({ page }) => {
  await open(page, "#team");
  const more = page.getByTestId("team-more");
  await expect(more).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByTestId("team-tab-analytics")).toHaveCount(0);
  await more.click();
  await expect(more).toHaveAttribute("aria-expanded", "true");
  await page.reload();
  await expect(page.getByTestId("team-tab-analytics")).toBeVisible();
  await more.click();
  await expect(page.getByTestId("team-tab-analytics")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "All agents" })).toBeVisible();
  await page.keyboard.press("8");
  await expect(page.getByTestId("team-tab-analytics")).toHaveAttribute("aria-current", "page");
});

test("Chats: eine Zeile je Chat unter ihrem Tag, „…“ erst beim Überfahren, Suche als Zeichen", async ({ page }) => {
  await open(page, "#chat");
  await chats(page, ["Compare three tents", "Plan the garden party for twenty four people"]);
  const side = page.getByTestId("chat-side");
  await expect(side.getByText("Today", { exact: true })).toBeVisible();
  const rows = side.getByRole("listitem");
  // Erst wenn kein Chat mehr „Working…“ zeigt, ist jede Zeile einzeilig.
  await expect(side.getByText("Working…")).toHaveCount(0);
  const [a, b] = [(await rows.nth(0).boundingBox())!, (await rows.nth(1).boundingBox())!];
  expect(a.height).toBeLessThanOrEqual(36);
  expect(b.height).toBe(a.height);
  const menu = side.getByTestId("chat-row-menu").nth(1);
  const opacity = () => menu.evaluate((e) => getComputedStyle(e.closest(".chat-row-menu")!).opacity);
  await page.getByLabel("Ask Based").hover();
  expect(await opacity()).toBe("0");
  await rows.nth(1).hover();
  expect(await opacity()).toBe("1");
  await menu.focus();
  await page.getByLabel("Ask Based").hover();
  expect(await opacity()).toBe("1");

  await expect(side.getByRole("searchbox")).toHaveCount(0);
  await side.getByRole("button", { name: "Search chats", exact: true }).click();
  const field = side.getByRole("searchbox", { name: "Search chats" });
  await expect(field).toBeFocused();
  await field.fill("tents");
  await expect(side.locator("mark").first()).toBeVisible();
  await field.press("Escape");
  await expect(field).toHaveCount(0);
  await expect(side.getByRole("button", { name: "Search chats", exact: true })).toBeFocused();
});

test("Skills: importieren, ausschalten, öffnen", async ({ page }) => {
  await open(page, "#team-skills");
  await expect(page.getByTestId("team-skills-empty")).toBeVisible();
  await page.getByTestId("team-skill-import").setInputFiles({ name: "SKILL.md", mimeType: "text/markdown", buffer: Buffer.from(SKILL) });
  const row = page.getByTestId("team-skills").getByRole("listitem", { name: "tidy-notes" });
  await expect(row).toContainText("Tidy up meeting notes");
  await row.hover();
  await row.getByRole("button", { name: "Turn off tidy-notes" }).click();
  await expect(row).toContainText("Off");
  await page.reload();
  await expect(row).toContainText("Off");
  await row.hover();
  await row.getByRole("button", { name: "Open tidy-notes" }).click();
  await expect(page.getByLabel("Page title")).toHaveValue("tidy-notes");
});
