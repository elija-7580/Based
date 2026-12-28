// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test, type Page } from "@playwright/test";

// Chat nach Astras Runde 2 (E3, 28.12.2026), im echten Browser: Eingetragenes in Vorschauen, Escape bei japanischer
// Eingabe, der späte Skill-Entwurf und die Rückfrage beim Planen. Die Zeitfälle prüfen src/chat/latecomers.test.tsx,
// heldActions.test.tsx und controllerSafety.test.ts. Fotos (BASED_SCREENSHOTS=1): test-results/screens/web-chat-late-*.png.

const SIZES = [{ width: 1280, height: 820 }, { width: 900, height: 600 }, { width: 1728, height: 1000 }] as const;
const shots = process.env.BASED_SCREENSHOTS === "1";
const mod = process.platform === "darwin" ? "Meta" : "Control";
const FORM = "Here it is.\n\n~~~html\n<title>Trip</title><label>City <input id=city></label>\n~~~";

async function start(page: Page, path = "/#chat") {
  await page.goto(path);
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await page.waitForFunction(() => "__basedChat" in globalThis);
}
const script = (page: Page, turns: unknown, delay = 0) => page.evaluate(([t, d]) => (globalThis as unknown as { __basedChat: { useScript(s: unknown, d: number): void } }).__basedChat.useScript(t, d as number), [turns, delay] as const);
const input = (page: Page) => page.getByLabel("Ask Based", { exact: true });
async function ask(page: Page, text: string, count: number) {
  await input(page).fill(text);
  await input(page).press("Enter");
  await expect(page.getByTestId("assistant-message")).toHaveCount(count);
  await expect(page.getByTestId("assistant-message").last()).toHaveAttribute("data-done", "");
  await expect(page.getByRole("button", { name: "Stop" })).toHaveCount(0);
}
const panel = (page: Page) => page.getByRole("complementary", { name: "Chat artifacts" });
const city = (page: Page) => panel(page).locator("iframe").contentFrame().locator("#city");
async function openForm(page: Page) {
  await start(page);
  await script(page, [{ text: FORM }]);
  await ask(page, "A form", 1);
  await page.getByTestId("answer-graphic").getByRole("button", { name: /^Show (?!code$)/ }).click();
  await city(page).fill("Krems");
}
async function action(page: Page, name: string) {
  await panel(page).getByRole("button", { name: "Artifact actions" }).click();
  await page.getByRole("menuitem", { name }).click();
}

test("Vorschau: „Remember app state“ behält, was schon eingetragen ist, auch wenn man gleich weggeht", async ({ page }) => {
  await openForm(page);
  await action(page, "Remember app state");
  await expect(panel(page).getByText("Inputs are kept on this device from now on.")).toBeVisible();
  await expect(city(page)).toHaveValue("Krems");
  await city(page).fill("Linz");
  await panel(page).getByText("Source", { exact: true }).click();
  await panel(page).getByText("Preview", { exact: true }).click();
  await expect(city(page)).toHaveValue("Linz");
});

test("Vorschau: „Connect live data“ öffnen und abbrechen lässt sie laufen", async ({ page }) => {
  await openForm(page);
  await action(page, "Connect live data");
  await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(city(page)).toHaveValue("Krems");
});

test("Panel: Escape während einer Eingabe mit Zeichenauswahl schließt es nicht", async ({ page }) => {
  await page.setViewportSize(SIZES[1]);
  await start(page, "/");
  await page.keyboard.press(`${mod}+j`);
  const dock = page.getByTestId("chat-panel");
  await expect(dock).toBeVisible();
  await page.evaluate(() => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", isComposing: true, bubbles: true, cancelable: true })));
  await page.waitForTimeout(300);
  await expect(dock).toBeVisible();
});

test("Skill-Entwurf: kommt er erst nach dem Chatwechsel, wartet er in seinem Chat", async ({ page }) => {
  await start(page);
  await script(page, [[{ text: "1. Passport" }], [{ wait: 1500 }, { text: '{"name":"Packing list","description":"Trips","instructions":"Ask where."}' }]]);
  await ask(page, "Packing list for Rome", 1);
  await page.getByTestId("assistant-message").hover();
  await page.getByTestId("chat-more").click();
  await page.getByRole("menuitem", { name: /Save as skill/ }).click();
  await page.getByRole("button", { name: "New chat", exact: true }).click();
  await input(page).fill("something else");
  await expect(page.getByTestId("chat-toast")).toContainText("Your skill draft is ready in the chat it came from.", { timeout: 15_000 });
  await expect(page.getByTestId("chat-save-skill")).toBeHidden();
  await expect(input(page)).toBeFocused();
  await expect(input(page)).toHaveValue("something else");
  await page.goBack();
  await expect(page.getByTestId("chat-save-skill").getByLabel("Name")).toHaveValue("Packing list");
});

for (const theme of ["light", "dark"] as const) {
  test(`Planen: eine zweite Nachricht ersetzt Geändertes erst nach einer Rückfrage (${theme})`, async ({ page }) => {
    await page.addInitScript((t) => { try { localStorage.setItem("based.appearance", JSON.stringify({ theme: t })); } catch { /* Rahmen */ } }, theme);
    await start(page);
    await script(page, [[{ text: "One." }], [{ text: "Two." }]]);
    await ask(page, "Collect the numbers", 1);
    await ask(page, "Write the summary", 2);
    const plan = async (n: number) => {
      const message = page.getByTestId("user-message").nth(n);
      await message.hover();
      await message.locator("xpath=ancestor-or-self::*[.//button[@aria-label='Schedule this message']][1]").getByRole("button", { name: "Schedule this message" }).first().click();
    };
    await plan(0);
    const form = page.getByTestId("chat-schedule");
    await form.getByLabel("Time").fill("11:15");
    for (const size of SIZES) {
      await page.setViewportSize(size);
      // Datum und Uhrzeit stehen ganz da, nicht hinter ihrer Beschriftung abgeschnitten.
      for (const label of ["Date", "Time"]) {
        const cut = await form.getByLabel(label).evaluate((el) => { const box = el.getBoundingClientRect(), edge = el.closest("form, [role=form]")!.getBoundingClientRect(); return el.scrollWidth > el.clientWidth + 1 || box.right > edge.right + 1; });
        expect(cut, `${label} at ${size.width}`).toBe(false);
      }
      await plan(1);
      const dialog = page.getByRole("dialog").or(page.getByRole("alertdialog")).filter({ hasText: "Replace the task you’re scheduling?" });
      await expect(dialog).toBeVisible();
      if (shots) await page.screenshot({ path: `test-results/screens/web-chat-late-schedule-${theme}-${size.width}.png`, animations: "disabled" });
      await dialog.getByRole("button", { name: "Cancel" }).click();
      await expect(dialog).toBeHidden();
      await expect(form.getByLabel("Time")).toHaveValue("11:15");
      await expect(form.getByLabel("Task")).toHaveValue("Collect the numbers");
    }
  });
}
