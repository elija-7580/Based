// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test, type Page } from "@playwright/test";
import { installMailFake } from "./mail-fake.js";

// „KI überall“ (Elijá, 11.12.2026): der Chat (⌘J) weiß in jedem Bereich, was offen ist. Über dem Composer steht es als
// Pille „Looking at …“; sie lässt sich per Tastatur abwählen und gilt wieder, sobald etwas anderes offen ist. Was die
// Pille zeigt, geht mit der nächsten Nachricht ans Modell.

const mod = process.platform === "darwin" ? "Meta" : "Control";
const panel = (page: Page) => page.getByTestId("chat-panel");
const chip = (page: Page) => panel(page).getByTestId("chat-context-chip");

async function open(page: Page, hash: string) {
  await page.goto("/#" + hash);
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
}

/** Der Zusatz fürs System-Prompt, den der Chat der nächsten Nachricht mitgibt. */
const system = (page: Page) => page.evaluate(async () => {
  const c = (globalThis as unknown as { __basedChat: { controller: { hooks: { about(): unknown; prepare(text: string, ctx: unknown): Promise<{ system?: string }> } } } }).__basedChat.controller;
  return (await c.hooks.prepare("What is this?", { chatID: "x", reach: "external", signal: new AbortController().signal, about: c.hooks.about() })).system ?? "";
});

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await page.evaluate(() => localStorage.clear());
});

test("der Chat kennt den offenen Bereich; die Pille lässt sich per Tastatur abwählen und kommt beim Wechsel zurück", async ({ page }) => {
  await open(page, "calendar");
  await page.keyboard.press(`${mod}+j`);
  await expect(chip(page)).toHaveAccessibleName("Calendar");
  await expect(chip(page)).toHaveAttribute("aria-pressed", "true");
  await page.waitForFunction(() => "__basedChat" in globalThis);
  expect(await system(page)).toContain("looking at their calendar");

  await chip(page).focus();
  await page.keyboard.press("Space");
  await expect(chip(page)).toHaveAttribute("aria-pressed", "false");
  expect(await system(page)).not.toContain("looking at their calendar");

  await page.evaluate(() => { location.hash = "home"; });
  await expect(chip(page)).toHaveAccessibleName("Home");
  await expect(chip(page)).toHaveAttribute("aria-pressed", "true");
  expect(await system(page)).toContain("The user is on Home");

  if (process.env.BASED_SCREENSHOTS === "1" && test.info().project.name === "chromium") {
    for (const theme of ["light", "dark"] as const) {
      await page.evaluate((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
      for (const [w, h] of [[1280, 820], [900, 600], [1728, 1000]] as const) {
        await page.setViewportSize({ width: w, height: h });
        await open(page, "calendar");
        await page.reload();
        await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
        if (!(await panel(page).isVisible())) await page.keyboard.press(`${mod}+j`);
        await expect(chip(page)).toBeVisible();
        await page.mouse.move(w / 3, h - 10);
        await page.screenshot({ path: `../../docs/design/screens/web-chat-context-${theme}-${w}x${h}.png` });
      }
    }
  }
});

test("auf einer Seite nennt die Pille den Titel, und das Modell bekommt die ID der Seite", async ({ page }) => {
  await open(page, "home");
  await page.keyboard.press(`${mod}+Alt+n`);
  await page.keyboard.type("Roadmap");
  await expect(page).toHaveURL(/#page-/);
  const id = decodeURIComponent(new URL(page.url()).hash.replace(/^#page-/, "").split("/")[0]!);
  await page.keyboard.press(`${mod}+j`);
  await expect(chip(page)).toHaveAccessibleName("Page “Roadmap”");
  await page.waitForFunction(() => "__basedChat" in globalThis);
  const s = await system(page);
  expect(s).toContain("“Roadmap”");
  expect(s).toContain(id);
});

test("im Vollseiten-Chat steht keine Pille", async ({ page }) => {
  await open(page, "chat");
  await expect(page.getByLabel("Ask Based").first()).toBeVisible();
  await expect(page.getByTestId("chat-context")).toHaveCount(0);
});

// Elijá, 25. 12. 2026: „mail context geht nicht wirklich beim agent“. Das Modell bekam zur offenen Mail nur den Rat, sie
// zu suchen, und beim Zuweisen stand da, die Mail bleibe dem Agenten verborgen.
test("bei einer offenen Mail bekommt das Modell deren Kennung zum Lesen, nicht den Betreff", async ({ page }) => {
  await page.addInitScript(installMailFake, { accounts: 1 as const });
  await open(page, "mail/t-numbers");
  await page.reload();
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await page.keyboard.press(`${mod}+j`);
  await expect(chip(page)).toHaveAccessibleName("Mail “Quarterly numbers are in”");
  await page.waitForFunction(() => "__basedChat" in globalThis);
  const s = await system(page);
  expect(s).toContain('mail_read and id "t-numbers"');
  expect(s).not.toContain("Quarterly numbers");
});

test("beim Zuweisen einer Mail steht da, dass der Agent sie lesen kann", async ({ page }) => {
  await page.addInitScript(installMailFake, { accounts: 1 as const });
  const sizes = process.env.BASED_SCREENSHOTS === "1" && test.info().project.name === "chromium" ? [[1280, 820], [900, 600], [1728, 1000]] as const : [[1280, 820]] as const;
  for (const theme of ["light", "dark"] as const) {
    await page.evaluate((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
    for (const [w, h] of sizes) {
      await page.setViewportSize({ width: w, height: h });
      await open(page, "mail/t-numbers");
      await page.reload();
      await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
      await page.getByRole("button", { name: /^Assign to agent/ }).first().click();
      const text = page.getByText("The agent gets your instructions and can read this conversation.");
      await expect(text).toBeInViewport({ ratio: 1 });
      if (process.env.BASED_SCREENSHOTS === "1" && test.info().project.name === "chromium") await page.screenshot({ path: `../../docs/design/screens/web-mail-assign-${theme}-${w}x${h}.png` });
    }
  }
});
