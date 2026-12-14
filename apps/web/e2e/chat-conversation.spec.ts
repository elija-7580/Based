// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Gesprächsführung nach Odysseus (14. 12. 2026): Nachricht bearbeiten (↑ und Knopf), Antwort neu schreiben mit
// Fassungen, Slash-Befehle (/rename, /compact), Anheften in der Liste. Fotos: docs/design/screens/web-chat-actions-*.png
// (nur mit BASED_SCREENSHOTS=1).
import { expect, test, type Page } from "@playwright/test";

type Step = Record<string, unknown>;
const mod = process.platform === "darwin" ? "Meta" : "Control";

async function fresh(page: Page) {
  await page.goto("/");
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
}

async function useScript(page: Page, script: Step[] | Step[][]) {
  await page.waitForFunction(() => "__basedChat" in globalThis);
  await page.evaluate((s) => (globalThis as unknown as { __basedChat: { useScript(s: unknown, d: number): void } }).__basedChat.useScript(s, 0), script);
}

const panel = (page: Page) => page.getByTestId("chat-panel");
const input = (page: Page) => panel(page).getByLabel("Ask Based");
const answers = (page: Page) => panel(page).getByTestId("assistant-message");

async function ask(page: Page, text: string, count: number) {
  await input(page).fill(text);
  await input(page).press("Enter");
  await expect(answers(page)).toHaveCount(count);
  await expect(answers(page).nth(count - 1)).toHaveAttribute("data-done", "");
  // Der Turn ist erst vorbei, wenn er gespeichert ist (Stop verschwindet) – vorher ändert nichts den Verlauf.
  await expect(panel(page).getByRole("button", { name: "Stop" })).toHaveCount(0);
}

test.beforeEach(async ({ page }) => fresh(page));

test("↑ im leeren Feld bearbeitet die letzte Nachricht; Senden ersetzt sie und alles danach", async ({ page }) => {
  await useScript(page, [[{ text: "First answer." }], [{ text: "Second answer." }], [{ text: "Better answer." }]]);
  await page.keyboard.press(`${mod}+j`);
  await ask(page, "First question", 1);
  await ask(page, "Second question", 2);
  await input(page).press("ArrowUp");
  await expect(panel(page).getByTestId("chat-editing")).toBeVisible();
  await expect(input(page)).toHaveValue("Second question");
  await input(page).fill("Second question, sharper");
  await input(page).press("Enter");
  await expect(panel(page).getByTestId("chat-editing")).toHaveCount(0);
  await expect(panel(page).getByTestId("user-message")).toHaveText(["First question", "Second question, sharper"]);
  await expect(answers(page).nth(1)).toContainText("Better answer.");
  await expect(panel(page).getByText("Second answer.")).toHaveCount(0);
  // Esc bricht das Bearbeiten ab, ohne etwas zu ändern
  await panel(page).getByTestId("chat-edit").first().click();
  await expect(input(page)).toHaveValue("First question");
  await input(page).press("Escape");
  await expect(panel(page).getByTestId("chat-editing")).toHaveCount(0);
  await expect(input(page)).toHaveValue("");
});

test("Regenerate behält die alte Fassung zum Blättern", async ({ page }) => {
  await useScript(page, [[{ text: "Long first take." }], [{ text: "Second take." }]]);
  await page.keyboard.press(`${mod}+j`);
  await ask(page, "Explain sync", 1);
  await answers(page).getByTestId("chat-regenerate").click();
  await expect(answers(page)).toContainText("Second take.");
  const versions = answers(page).getByTestId("answer-versions");
  await expect(versions).toContainText("2 / 2");
  await expect(versions).toContainText("Regenerated");
  await versions.getByRole("button", { name: "Previous version" }).click();
  await expect(versions).toContainText("1 / 2");
  await expect(answers(page)).toContainText("Long first take.");
});

test("Slash-Befehle: Menü, Tab vervollständigt, /rename benennt, /compact fasst zusammen", async ({ page }) => {
  await useScript(page, [[{ text: "Answer one." }], [{ text: "Answer two." }], [{ text: "### Goal\nPlan the trip." }]]);
  await page.keyboard.press(`${mod}+j`);
  await ask(page, "Trip ideas", 1);
  await ask(page, "More", 2);
  await input(page).fill("/");
  const menu = panel(page).getByTestId("chat-commands");
  await expect(menu.getByRole("option")).toHaveCount(12);
  await input(page).fill("/ren");
  await input(page).press("Tab");
  await expect(input(page)).toHaveValue("/rename ");
  await expect(menu).toHaveCount(0);
  await input(page).pressSequentially("Lisbon plans");
  await input(page).press("Enter");
  await expect(panel(page).locator(".chat-title")).toHaveText("Lisbon plans");
  await input(page).fill("/compact");
  await input(page).press("Enter");
  await expect(panel(page).getByTestId("chat-compacted")).toContainText("Earlier messages summarized · 2 turns");
  await expect(page.getByTestId("chat-toast")).toContainText("Summarized 2 turns");
  // Normale Nachrichten mit Schrägstrich gehen weiter als Nachricht raus
  await expect(panel(page).getByTestId("user-message")).toHaveCount(2);
});

test("Anheften über das Menü einer Zeile; Suche filtert", async ({ page }) => {
  await useScript(page, [{ text: "Ok." }]);
  await page.keyboard.press(`${mod}+j`);
  await ask(page, "Groceries", 1);
  await panel(page).getByRole("button", { name: "New chat" }).click();
  await ask(page, "Taxes", 1);
  await panel(page).getByRole("button", { name: "Chats" }).click();
  await panel(page).getByRole("button", { name: "Actions for Groceries" }).click();
  await page.getByRole("menuitem", { name: "Pin to top" }).click();
  await expect(panel(page).getByText("Pinned", { exact: true })).toBeVisible();
  const lists = panel(page).getByRole("list");
  await expect(lists.first()).toContainText("Groceries");
  await expect(lists.first()).not.toContainText("Taxes");
});

// Fotos für docs/design/screens (nur mit BASED_SCREENSHOTS=1, Chromium): drei Größen, hell und dunkel.
test("Screenshots web-chat-actions-*", async ({ page, browserName }) => {
  test.skip(!process.env.BASED_SCREENSHOTS || browserName !== "chromium", "nur auf Wunsch");
  test.setTimeout(180_000);
  await useScript(page, [
    [{ text: "Sync keeps every device on the same records. Each change is a small record that travels to the server and back.\n\n- Works offline\n- Conflicts merge per field" }],
    [{ text: "Every change syncs as a small record, offline too." }],
    [{ text: "### Goal\nUnderstand sync.\n\n### What was done\n- Explained records and merging." }],
  ]);
  await page.keyboard.press(`${mod}+j`);
  await ask(page, "How does sync work?", 1);
  await answers(page).getByTestId("chat-more").click();
  await page.getByRole("menuitem", { name: /Shorter/ }).click();
  await expect(answers(page)).toContainText("small record, offline too");
  for (const [w, h] of [[1280, 820], [900, 600], [1728, 1000]] as const) {
    for (const theme of ["light", "dark"] as const) {
      await page.setViewportSize({ width: w, height: h });
      await page.evaluate((t) => {
        localStorage.setItem("based.appearance", JSON.stringify({ theme: t, style: "default", marker: "butter", density: "comfortable", calm: false, agentDetails: false }));
        localStorage.setItem("based.chatOpen", "1");
      }, theme);
      await page.reload();
      await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
      if (!(await panel(page).isVisible())) await page.keyboard.press(`${mod}+j`);
      await useScript(page, [{ text: "-" }]);
      await expect(answers(page).first()).toContainText("small record, offline too", { timeout: 10_000 });
      await input(page).fill("/");
      await page.mouse.move(0, 0);
      await page.waitForTimeout(400);
      await page.screenshot({ path: `../../docs/design/screens/web-chat-actions-${theme}-${w}.png` });
      await input(page).fill("");
    }
  }
});
