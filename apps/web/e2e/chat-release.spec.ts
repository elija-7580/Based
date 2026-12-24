// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test, type Page } from "@playwright/test";
import { installMailFake } from "./mail-fake.js";

// Chat für den Release (24.12.2026): angelegte Seite öffnen, ein Ergebnis als Bild, genau ein Weg nach einem Fehler,
// zwei Chats nebeneinander, Bezug an der Nachricht, eine Bildlaufleiste, Rechte im schmalen Panel lesbar.

const mod = process.platform === "darwin" ? "Meta" : "Control";
const panel = (page: Page) => page.getByTestId("chat-panel");
const answers = (page: Page) => panel(page).getByTestId("assistant-message");

async function open(page: Page, theme = "light", hash = "#mail/t-numbers") {
  await page.addInitScript(installMailFake, { accounts: 1 as const });
  await page.goto("/");
  await page.evaluate((t) => { localStorage.clear(); localStorage.setItem("based.appearance", JSON.stringify({ theme: t })); }, theme);
  await page.goto("/" + hash);
  await page.reload();
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await page.keyboard.press(`${mod}+j`);
  await expect(panel(page)).toBeVisible();
}

async function script(page: Page, turns: unknown, delay = 0) {
  await page.waitForFunction(() => "__basedChat" in globalThis);
  await page.evaluate(([s, d]) => (globalThis as unknown as { __basedChat: { useScript(s: unknown, d: number): void } }).__basedChat.useScript(s, d as number), [turns, delay] as const);
}

async function ask(page: Page, text: string, done = true) {
  const n = await answers(page).count();
  await panel(page).getByLabel("Ask Based").fill(text);
  await panel(page).getByLabel("Ask Based").press("Enter");
  if (done) await expect(answers(page).nth(n)).toHaveAttribute("data-done", "");
}

const HTML = "Here is the overview.\n\n```html\n<!doctype html><title>Garden budget</title><style>body{font:14px system-ui;padding:20px}</style><h1>Garden budget</h1><p>Soil, plants and tools for the spring season.</p><script>document.body.innerHTML='SCRIPT RAN'</script>\n```\n\nTell me if a number changed.";

test("angelegte Seite lässt sich aus dem Schritt öffnen", async ({ page }) => {
  await open(page);
  await script(page, [[{ tool: "create_page", input: { title: "Garden notes", markdown: "Buy soil" } }, { text: "I created the page." }]]);
  await panel(page).getByLabel("Ask Based").fill("write it down");
  await panel(page).getByLabel("Ask Based").press("Enter");
  await panel(page).getByTestId("chat-approval").getByRole("button", { name: /^Allow/ }).first().click();
  await expect(answers(page).first()).toHaveAttribute("data-done", "");
  await panel(page).getByTestId("tool-card").getByRole("button", { name: "Open Garden notes" }).click();
  await expect(page).toHaveURL(/#page-/);
  await expect(page.getByText("Buy soil")).toBeVisible();
  await expect(panel(page)).toBeVisible();
});

test("Bezug: unter der Nachricht steht, was offen war, und führt dorthin zurück", async ({ page }) => {
  await open(page);
  await script(page, [[{ text: "Noted." }]]);
  await ask(page, "make a task from this");
  const about = panel(page).getByTestId("message-about");
  await expect(about).toHaveText("About Mail “Quarterly numbers are in”");
  await page.getByRole("treeitem", { name: "Tasks" }).or(page.getByRole("link", { name: "Tasks" })).or(page.getByRole("button", { name: "Tasks", exact: true })).first().click();
  await expect(page).not.toHaveURL(/#mail\/t-numbers/);
  await expect(about).toHaveText("About Mail “Quarterly numbers are in”");
  await about.click();
  await expect(page).toHaveURL(/#mail\/t-numbers/);
  // ein ganzer Bereich ist kein Bezug
  await page.goto("/#home");
  await expect(panel(page).getByTestId("chat-context-chip")).toContainText("Home");
  await ask(page, "hello");
  await expect(panel(page).getByTestId("message-about")).toHaveCount(1);
});

test("HTML-Ergebnis: Standbild ohne Skripte, ein Klick öffnet die Vorschau", async ({ page }) => {
  await open(page);
  await script(page, [[{ text: HTML }]]);
  await ask(page, "budget as html");
  const thumb = panel(page).getByTestId("artifact-thumb");
  const still = thumb.locator("iframe");
  await expect(still).toHaveAttribute("sandbox", "");
  await expect(still.contentFrame().getByRole("heading", { name: "Garden budget" })).toBeVisible();
  await expect(still.contentFrame().getByText("SCRIPT RAN")).toHaveCount(0);
  await thumb.click();
  await expect(page.getByTitle("Artifact preview")).toBeVisible();
});

test("nach mehreren Fehlern gibt es genau ein Retry", async ({ page }) => {
  await open(page);
  await script(page, [[{ fail: "Failed to fetch" }], [{ fail: "Your server restarted while Based was answering. Retry to continue from here." }], [{ text: "Here you go." }]]);
  await ask(page, "status");
  await ask(page, "status again");
  await expect(panel(page).getByTestId("failed-earlier")).toHaveText("This answer failed.");
  await expect(panel(page).getByText("The answer was interrupted")).toBeVisible();
  await expect(panel(page).getByRole("button", { name: "Retry" })).toHaveCount(1);
  await panel(page).getByRole("button", { name: "Retry" }).click();
  await expect(panel(page).getByText("Here you go.")).toBeVisible();
  await expect(panel(page).getByTestId("user-message")).toHaveCount(2);
});

test("zwei Chats zugleich: der erste arbeitet weiter und steht im Verlauf als „Working…“", async ({ page }) => {
  await open(page);
  await script(page, [[{ text: "First chat is still going, word by word, until it is done." }], [{ text: "Second." }]], 250);
  await ask(page, "first question", false);
  await expect(answers(page).first()).toContainText("First");
  await panel(page).getByRole("button", { name: "New chat" }).click();
  await expect(answers(page)).toHaveCount(0);
  await panel(page).getByRole("button", { name: /history|Chats/i }).first().click();
  await expect(panel(page).getByText("Working…")).toBeVisible();
  await expect(panel(page).getByText("Working…")).toHaveCount(0, { timeout: 20_000 });
  await panel(page).getByText("first question").first().click();
  await expect(answers(page).first()).toContainText("until it is done.");
});

for (const size of [{ width: 1280, height: 820 }, { width: 900, height: 600 }, { width: 1728, height: 1000 }]) {
  for (const theme of ["light", "dark"]) {
    test(`lange und breite Antworten passen (${size.width}, ${theme})`, async ({ page, browserName }) => {
      await page.setViewportSize(size);
      await open(page, theme);
      await script(page, [[
        { event: { type: "toolUse", id: "x1", name: "/bin/bash -lc '" + "for f in $(ls -la /srv/app/build/output/really-long-directory-name); do echo x; done; ".repeat(6) + "'", input: { kind: "execute" } } },
        { event: { type: "toolResult", id: "x1", output: "error: " + "verylongword".repeat(40), isError: true } },
        { text: "| Item | Cost | Owner | Note |\n|---|---|---|---|\n| Soil | 120 | Sam | " + "long ".repeat(20) + "|\n\n```\n" + "x".repeat(300) + "\n```\n\n" + ("A paragraph that explains one step of the plan in detail. ".repeat(8) + "\n\n").repeat(10) },
      ], [{ text: HTML }]]);
      await ask(page, "write it down");
      const box = page.getByTestId("chat-messages");
      expect(await box.evaluate((e) => e.scrollWidth <= e.clientWidth + 1), "nichts macht den Chat breiter").toBe(true);
      // Die Fehlermeldung eines Schritts bleibt kurz, bis man sie aufklappt
      const error = panel(page).locator(".chat-step-error");
      expect(await error.evaluate((e) => e.clientHeight / parseFloat(getComputedStyle(e).lineHeight))).toBeLessThan(3.5);
      const bars = await panel(page).evaluate((root) => [...root.querySelectorAll<HTMLElement>("*")].filter((e) => /auto|scroll/.test(getComputedStyle(e).overflowY) && e.scrollHeight > e.clientHeight + 1).length);
      expect(bars, "eine senkrechte Bildlaufleiste").toBe(1);
      // Rechte sind als Wort lesbar, die Werkzeugzeile läuft nicht über
      const permission = panel(page).locator('.pill[data-option="permission"]');
      await expect(permission.locator(".pill-short, .pill-label").filter({ visible: true })).toHaveText(/Ask (first|before edits)/);
      const bar = panel(page).locator(".composer-bar");
      expect(await bar.evaluate((e) => e.scrollWidth <= e.clientWidth + 1)).toBe(true);
      const right = await panel(page).getByRole("button", { name: "Send", exact: true }).boundingBox();
      const edge = await bar.boundingBox();
      expect(right!.x + right!.width).toBeLessThanOrEqual(edge!.x + edge!.width + 1);
      await box.evaluate((e) => { e.scrollTop = 0; });
      await expect(panel(page).getByRole("button", { name: "Jump to latest" })).toBeVisible();
      const shots = process.env.BASED_SCREENSHOTS === "1" && browserName === "chromium";
      if (shots) await page.screenshot({ path: `../../docs/design/screens/web-chat-long-${theme}-${size.width}.png` });
      // Die eigene Nachricht holt den Verlauf ans Ende, auch wenn man weiter oben las
      await ask(page, "budget as html");
      await expect.poll(() => box.evaluate((e) => e.scrollHeight - e.scrollTop - e.clientHeight)).toBeLessThan(2);
      if (shots) { await page.waitForTimeout(300); await page.screenshot({ path: `../../docs/design/screens/web-chat-result-${theme}-${size.width}.png` }); }
    });
  }
}
