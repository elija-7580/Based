// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test, type Page } from "@playwright/test";
import { installMailFake } from "./mail-fake.js";

// „KI überall“ (Elijá, 11.12.2026): der Chat (⌘J) weiß in jedem Bereich, was offen ist. Über dem Composer steht es als
// Pille („Page “Garden”“); sie lässt sich per Tastatur abwählen und gilt wieder, sobald etwas anderes offen ist. Was die
// Pille zeigt, geht mit der nächsten Nachricht ans Modell.

const mod = process.platform === "darwin" ? "Meta" : "Control";
const panel = (page: Page) => page.getByTestId("chat-panel");
const chip = (page: Page) => panel(page).getByTestId("chat-context-chip");

async function open(page: Page, hash: string) {
  await page.goto("/#" + hash);
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
}

// The dock and its keyboard handler load separately from the workspace.
async function openPanel(page: Page) {
  await expect(page.getByTestId("agent-button")).toBeVisible();
  await page.keyboard.press(`${mod}+j`);
  await expect(panel(page)).toBeVisible();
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
  await expect(page.getByTestId("calendar-screen")).toBeVisible();
  await openPanel(page);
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
        await page.screenshot({ path: `test-results/screens/web-chat-context-${theme}-${w}x${h}.png` });
      }
    }
  }
});

test("the open chat follows Projects, Agents and a project through Back and Forward", async ({ page }) => {
  await page.setViewportSize({ width: 1728, height: 1000 });
  await open(page, "team-projects");
  const project = await page.evaluate(() => {
    const { client } = (globalThis as unknown as { __based: { client: { agents(action: unknown): Promise<{ id: string }> } } }).__based;
    return client.agents({ op: "createProject", name: "Atlas" });
  });
  await openPanel(page);
  await expect(chip(page)).toBeVisible();
  await page.waitForFunction(() => "__basedChat" in globalThis);

  const top = page.getByTestId("area-topbar");
  const rail = page.getByTestId("rail");
  const check = async (area: "Projects" | "Agents", label: string, hint: string) => {
    await expect(rail.locator('[aria-current="page"]')).toHaveAccessibleName(area);
    if (label === area) await expect(top.getByRole("heading", { level: 1 })).toHaveText(area);
    else await expect(page.getByTestId("project-name-text")).toContainText("Atlas");
    await expect(chip(page)).toHaveAccessibleName(label);
    await expect(chip(page)).toHaveAttribute("aria-pressed", "true");
    expect(await system(page)).toContain(hint);
  };
  await check("Projects", "Projects", "list_projects");
  await rail.getByRole("button", { name: "Agents", exact: true }).click();
  await check("Agents", "Agents", "list_team");
  await page.evaluate((id) => { location.hash = "project-" + id; }, project.id);
  await check("Projects", "Project “Atlas”", `project id: ${project.id}`);
  const back = top.getByRole("button", { name: "Back", exact: true });
  await back.click();
  await check("Agents", "Agents", "list_team");
  await back.click();
  await check("Projects", "Projects", "list_projects");
  await top.getByRole("button", { name: "Forward", exact: true }).click();
  await check("Agents", "Agents", "list_team");
});

test("auf einer Seite nennt die Pille den Titel, und das Modell bekommt die ID der Seite", async ({ page }) => {
  await open(page, "home");
  await page.keyboard.press(`${mod}+Alt+n`);
  await page.keyboard.type("Roadmap");
  await expect(page).toHaveURL(/#page-/);
  const id = decodeURIComponent(new URL(page.url()).hash.replace(/^#page-/, "").split("/")[0]!);
  await openPanel(page);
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
  await expect(page.getByTestId("mail-reader").getByRole("heading", { name: "Quarterly numbers are in" })).toBeVisible();
  await openPanel(page);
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
      if (process.env.BASED_SCREENSHOTS === "1" && test.info().project.name === "chromium") await page.screenshot({ path: `test-results/screens/web-mail-assign-${theme}-${w}x${h}.png` });
    }
  }
});

// Elijá, 28. 12. 2026: Markierter Text steht sofort im Chat daneben, und man fragt gleich dazu. Die Stelle bleibt auf der
// Seite sichtbar, während man schreibt; ihr Wortlaut geht mit der Nachricht mit.
const asked = (page: Page) => page.evaluate(() => [...((CSS as unknown as { highlights: Map<string, Iterable<Range>> }).highlights.get("based-asked") ?? [])].map((r) => r.toString()));
const composer = (page: Page) => panel(page).locator("textarea.composer-input");
const LINES = ["We open the community garden on the first Saturday in May.", "Every family gets one raised bed and a key to the shed.", "Water comes from the rain barrels behind the greenhouse."];

async function garden(page: Page) {
  await open(page, "home");
  await page.keyboard.press(`${mod}+Alt+n`);
  await page.keyboard.type("Garden plan");
  await expect(page).toHaveURL(/#page-/);
  await page.keyboard.press("Enter");
  for (const [i, line] of LINES.entries()) {
    await page.keyboard.type(line);
    if (i < LINES.length - 1) await page.keyboard.press("Enter");
  }
  await expect(page.locator(".bx2-field", { hasText: LINES[2]! })).toBeVisible();
}
/** Die letzten Wörter der mittleren Zeile mit der Tastatur markieren. */
async function markEnd(page: Page, chars: number) {
  // Hinter den Text klicken: Auf dem Mac bewegt „End“ die Schreibmarke nicht.
  const line = page.locator(".bx2-field", { hasText: "raised bed" }), box = (await line.boundingBox())!;
  await line.click({ position: { x: box.width - 4, y: box.height / 2 } });
  await page.keyboard.press("End");
  for (let i = 0; i < chars; i++) await page.keyboard.press("Shift+ArrowLeft");
}

test("markierter Text steht im Chat, bleibt auf der Seite sichtbar und geht mit der Nachricht mit", async ({ page }) => {
  await garden(page);
  await markEnd(page, 18);
  await page.getByTestId("format-ask-chat").click();
  await expect(composer(page)).toBeFocused();
  await expect(chip(page)).toHaveAccessibleName("“a key to the shed.”");
  await expect.poll(() => asked(page)).toEqual(["a key to the shed."]);
  await page.waitForFunction(() => "__basedChat" in globalThis);
  expect(await system(page)).toContain("<marked_text>\na key to the shed.\n</marked_text>");

  // Abgewählt: weder mitgeschickt noch gefärbt.
  await chip(page).click();
  await expect(page.locator("[data-asked]")).toHaveCount(0);
  expect(await system(page)).not.toContain("a key to the shed.");
  await chip(page).click();
  await expect(page.locator("[data-asked]")).toHaveCount(1);

  // Gesendet: „About …“ führt zur Stelle zurück.
  await page.evaluate(() => (globalThis as unknown as { __basedChat: { useScript(s: unknown[]): void } }).__basedChat.useScript([{ text: "One key per family." }]));
  await composer(page).fill("Who keeps the spare?");
  await page.keyboard.press("Enter");
  await expect(panel(page).getByText("One key per family.")).toBeVisible();
  await expect(panel(page).getByTestId("message-about")).toHaveText("About “a key to the shed.”");
  await expect(panel(page).getByTestId("message-about")).toHaveAttribute("href", /#page-.+\/.+/);

  // Ein Klick in den Text lässt die Stelle los; gemeint ist wieder die Seite.
  await page.locator(".bx2-field", { hasText: "rain barrels" }).click();
  await expect(chip(page)).toHaveAccessibleName("Page “Garden plan”");
  await expect.poll(() => asked(page)).toEqual([]);
});

test("⌘J geht mit der Markierung in den Chat, auch wenn er offen ist, und schließt ihn von dort", async ({ page }) => {
  await garden(page);
  await markEnd(page, 5);
  await page.keyboard.press(`${mod}+j`);
  await expect(composer(page)).toBeFocused();
  await expect(chip(page)).toHaveAccessibleName("“shed.”");
  await markEnd(page, 9);
  await expect(chip(page)).toHaveAccessibleName("“the shed.”");
  await page.keyboard.press(`${mod}+j`);
  await expect(composer(page)).toBeFocused();
  await page.keyboard.press(`${mod}+j`);
  await expect(panel(page)).toBeHidden();
  await expect(page.locator("[data-asked]")).toHaveCount(0);
});

test("die Leiste über markiertem Text steht im schmalen Fenster ganz im Bild", async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 600 });
  await garden(page);
  await markEnd(page, 5);
  await expect(page.getByTestId("format-bar")).toBeInViewport({ ratio: 1 });
});

test("auf einer gesperrten Seite fragt die Leiste beim Lesen im Chat", async ({ page }) => {
  await garden(page);
  await page.getByRole("button", { name: "Page menu" }).click();
  await page.getByRole("menuitemcheckbox", { name: /Lock page/ }).click();
  await page.keyboard.press("Escape");
  await expect(page.locator('.bx2-field[contenteditable="true"]')).toHaveCount(0);
  await page.locator(".bx2-field", { hasText: "raised bed" }).dblclick({ position: { x: 20, y: 10 } });
  await page.getByTestId("read-bar").getByRole("button", { name: "Ask in chat" }).click();
  await expect(composer(page)).toBeFocused();
  await expect(chip(page)).toHaveAccessibleName("“Every”");
  await expect.poll(() => asked(page)).toEqual(["Every"]);
});

test("das Blockmenü fragt zu ganzen Blöcken", async ({ page }) => {
  await garden(page);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Shift+ArrowUp");
  await page.keyboard.press(`${mod}+/`);
  await page.getByTestId("block-menu").getByRole("menuitem", { name: /Ask in chat/ }).click();
  await expect(composer(page)).toBeFocused();
  await expect(chip(page)).toHaveAccessibleName(/^“Every family gets one raised bed.*” and 1 more block$/);
  await page.waitForFunction(() => "__basedChat" in globalThis);
  expect(await system(page)).toContain("rain barrels behind the greenhouse.\n</marked_text>");
});

test("Bilder: markierter Text im Chat", async ({ page }) => {
  test.skip(process.env.BASED_SCREENSHOTS !== "1" || test.info().project.name !== "chromium", "nur für Bilder");
  await garden(page);
  const url = page.url();
  for (const theme of ["light", "dark"] as const) {
    await page.evaluate((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
    for (const [w, h] of [[1280, 820], [900, 600], [1728, 1000]] as const) {
      await page.setViewportSize({ width: w, height: h });
      await page.goto(url);
      await page.reload();
      await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
      if (await panel(page).isVisible()) await page.keyboard.press(`${mod}+j`);
      await expect(panel(page)).toBeHidden();
      await markEnd(page, 18);
      await expect(page.getByTestId("format-ask-chat")).toBeVisible();
      await page.getByTestId("format-ask-chat").hover();
      await page.waitForTimeout(700);
      await page.screenshot({ path: `test-results/screens/web-marked-bar-${theme}-${w}x${h}.png` });
      await page.getByTestId("format-ask-chat").click();
      await expect(composer(page)).toBeFocused();
      await composer(page).fill("Who keeps the spare key?");
      await page.waitForTimeout(300);
      await page.screenshot({ path: `test-results/screens/web-marked-chat-${theme}-${w}x${h}.png` });
    }
  }
});
