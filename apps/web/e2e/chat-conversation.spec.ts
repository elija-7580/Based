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
  // Was schon im Feld stand, kommt nach dem Bearbeiten zurück
  await input(page).fill("Half a thought");
  await panel(page).getByTestId("chat-edit").first().click();
  await expect(input(page)).toHaveValue("First question");
  await input(page).press("Escape");
  await expect(input(page)).toHaveValue("Half a thought");
});

test("Bearbeiten nimmt einen angefangenen Entwurf nicht mit; Tab führt nach einem ganzen Befehl weiter", async ({ page }) => {
  await useScript(page, [[{ text: "First answer." }], [{ text: "Better answer." }]]);
  await page.keyboard.press(`${mod}+j`);
  await ask(page, "First question", 1);
  await input(page).fill("half a thought");
  await panel(page).getByTestId("chat-edit").first().click();
  await expect(input(page)).toHaveValue("First question");
  await input(page).press("Escape");
  await expect(input(page)).toHaveValue("half a thought");
  await panel(page).getByTestId("chat-edit").first().click();
  await input(page).fill("First question, sharper");
  await input(page).press("Enter");
  await expect(answers(page)).toContainText("Better answer.");
  await expect(input(page)).toHaveValue("half a thought");
  await input(page).fill("/ne");
  await input(page).press("Tab");
  await expect(input(page)).toHaveValue("/new");
  await input(page).press("Tab");
  await expect(input(page)).not.toBeFocused();
  await expect(panel(page).getByTestId("chat-commands")).toHaveCount(0);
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
  await expect(menu.getByRole("option").filter({ hasText: "/research" })).toHaveCount(1);
  await expect(menu.getByRole("option").filter({ hasText: "/remember" })).toHaveCount(1);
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
  await panel(page).getByRole("button", { name: "Chats", exact: true }).click();
  await panel(page).getByRole("button", { name: "Actions for Groceries" }).click();
  await page.getByRole("menuitem", { name: "Pin to top" }).click();
  await expect(panel(page).getByText("Pinned", { exact: true })).toBeVisible();
  const lists = panel(page).getByRole("list");
  await expect(lists.first()).toContainText("Groceries");
  await expect(lists.first()).not.toContainText("Taxes");
  await panel(page).getByRole("button", { name: "Search chats", exact: true }).click();
  await panel(page).getByRole("searchbox", { name: "Search chats" }).fill("Taxes");
  await expect(lists).toHaveCount(1);
  await expect(lists).toContainText("Taxes");
  await expect(lists).not.toContainText("Groceries");
});

/** „More actions“ einer Antwort: erst in Sicht scrollen und warten – das Menü schließt, wenn sein Anker wegscrollt. */
async function openMore(page: Page, answer: ReturnType<typeof answers>) {
  const more = answer.getByTestId("chat-more");
  await more.scrollIntoViewIfNeeded();
  await page.waitForTimeout(300);
  await more.click();
}

async function useWeb(page: Page, pages: Record<string, { title: string; text: string }>) {
  await page.waitForFunction(() => "__basedChat" in globalThis);
  await page.evaluate((p) => (globalThis as unknown as { __basedChat: { useWeb(p: unknown): void } }).__basedChat.useWeb(p), pages);
}

const RESEARCH_SCRIPT: Step[][] = [
  [{ text: '{"parts":["What does Based do?","Who builds it?"],"searches":["based notes app","based notes developer"]}' }],
  [{ text: "Based is a notes and management app [1]. It runs on Mac, web and a server [2].\n\nNEXT: done" }],
  [{ text: "Based is a notes and management app [1] that runs on Mac, web and your own server [2].\n\n## What it does\nNotes, databases and agents in one place [1].\n\n## Conclusion\nA workspace with AI built in." }],
];
const RESEARCH_WEB = {
  "https://basednotes.app/": { title: "Based – notes that think with you", text: "Based is a notes and management app with AI agents." },
  "https://basednotes.app/docs": { title: "Based docs – install the server", text: "Based runs on Mac, on the web and on your own server." },
};

test("/research: Schritte als Karten, Bericht mit Quellen, als Seite speichern", async ({ page }) => {
  await useScript(page, RESEARCH_SCRIPT);
  await useWeb(page, RESEARCH_WEB);
  await page.keyboard.press(`${mod}+j`);
  await ask(page, "/research What is Based?", 1);
  await expect(panel(page).getByTestId("research-tag")).toContainText("Deep research");
  await expect(panel(page).getByTestId("user-message")).toHaveText("What is Based?");
  const answer = answers(page).first();
  await expect(answer.getByRole("heading", { name: "Sources" })).toBeVisible();
  await expect(answer.getByTestId("tool-card")).toHaveCount(0);
  await answer.getByRole("button", { name: /Show details/ }).click();
  await expect(answer).toContainText("Plan research");
  await expect(answer).toContainText("Search the web");
  await expect(answer).toContainText("Read web page");
  await expect(answer.getByRole("link", { name: "Based docs – install the server" })).toHaveAttribute("href", "https://basednotes.app/docs");
  await expect(answer.getByRole("heading", { name: "Sources" })).toBeVisible();
  await openMore(page, answer);
  await page.getByRole("menuitem", { name: /Save as page/ }).click();
  await expect(page.getByTestId("chat-toast")).toContainText("Saved as page “What is Based?”");
  await expect(page).toHaveURL(/#page-/);
});

test("/research ohne Frage erklärt sich; /remember speichert; Skill aus einer Antwort, dann per / als Vorlage", async ({ page }) => {
  await useScript(page, [
    [{ text: "1. Passport\n2. Charger" }],
    [{ text: '{"name":"Packing list","description":"Packing lists for trips","instructions":"1. Ask where and how long.\\n2. Group by bag."}' }],
  ]);
  await page.keyboard.press(`${mod}+j`);
  await input(page).fill("/research");
  await input(page).press("Escape");
  await input(page).press("Enter");
  await expect(page.getByTestId("chat-toast")).toContainText("Write your question after /research");
  await input(page).fill("/remember I travel with hand luggage only");
  await input(page).press("Enter");
  await expect(page.getByTestId("chat-toast")).toContainText("Remembered.");
  await ask(page, "Packing list for Rome", 1);
  await openMore(page, answers(page));
  await page.getByRole("menuitem", { name: /Save as skill/ }).click();
  const dialog = page.getByTestId("chat-save-skill");
  await expect(dialog.getByLabel("Name")).toHaveValue("Packing list");
  await dialog.getByRole("button", { name: /Save skill/ }).click();
  await expect(page.getByTestId("chat-toast")).toContainText("Saved skill “Packing list”. Type /packing-list to use it.");
  await input(page).fill("/pack");
  const option = panel(page).getByTestId("chat-commands").getByRole("option").filter({ hasText: "/packing-list" });
  await expect(option).toContainText("Skill");
  await input(page).press("Enter");
  await expect(input(page)).toHaveValue("");
  await expect(panel(page).getByTestId("skill-chip")).toHaveAttribute("data-skill", "Packing list");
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

test("Screenshots web-chat-research-*", async ({ page, browserName }) => {
  test.skip(!process.env.BASED_SCREENSHOTS || browserName !== "chromium", "nur auf Wunsch");
  test.setTimeout(180_000);
  await useScript(page, RESEARCH_SCRIPT);
  await useWeb(page, RESEARCH_WEB);
  await page.keyboard.press(`${mod}+j`);
  await ask(page, "/research What is Based?", 1);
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
      await expect(answers(page).first()).toContainText("Sources", { timeout: 10_000 });
      await page.mouse.move(0, 0);
      await page.waitForTimeout(400);
      await page.screenshot({ path: `../../docs/design/screens/web-chat-research-${theme}-${w}.png` });
    }
  }
});
