// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test as base, type Page } from "@playwright/test";
import { inWorkspace } from "./persistent-workspace.js";

// WebKit bietet OPFS nur mit einem persistenten Profil. Playwright legt für "" pro Test ein temporäres Profil an.
const test = base.extend({
  page: async ({ playwright, browserName, baseURL }, use) => {
    await inWorkspace(playwright[browserName], baseURL!, async page => {
      await page.addInitScript(() => localStorage.setItem("based.ai", "true"));
      await use(page);
    });
  },
});

// Das eine Gespräch mit dem Hauptagenten (Elijá, 28.12.2026: „dass der Main Agent funktioniert wie ein GPT-Dot … mit
// den eigenen Agents und mit dem eigenen privaten Kontext“): eine Antwort nach der anderen, Größeres läuft daneben und
// kommt mit seinem Ergebnis zurück. Fotos (BASED_SCREENSHOTS=1): test-results/screens/web-chat-main-agent-<zustand>-<theme>-<breite>.png.

type Step = Record<string, unknown>;
type Hook = { useTalkScript(answer: Step[], background: Step[], delay?: number): void; runtime: { client: { agents(a: unknown): Promise<unknown> } } };
const hook = "globalThis.__basedTasks";

async function open(page: Page, theme = "light", hash = "#chat/main") {
  await page.addInitScript((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/" + hash);
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await page.waitForFunction(() => "__basedTasks" in globalThis);
}
const script = (page: Page, answer: Step[], background: Step[] = [], delay = 0) =>
  page.evaluate(([expr, a, b, d]) => ((0, eval)(expr as string) as Hook).useTalkScript(a as Step[], b as Step[], d as number), [hook, answer, background, delay] as const);
const field = (page: Page) => page.getByRole("textbox", { name: "Message the main agent" });
async function say(page: Page, text: string) {
  await field(page).fill(text);
  await field(page).press("Enter");
}
const talk = (page: Page) => page.getByTestId("main-conversation");

test("Home continues the main conversation without creating a planner task", async ({ page }) => {
  await open(page, "light", "#home");
  await script(page, [{ text: "The review is ready." }]);
  const ask = page.locator("#home-ask");
  await ask.fill("How is the review going?");
  await ask.press("Enter");
  await expect(talk(page).getByTestId("user-message")).toHaveText(["How is the review going?"]);
  await expect(talk(page)).toContainText("The review is ready.");
  await script(page, [{ text: "Only the final read." }]);
  await say(page, "What is left?");
  await expect(talk(page)).toContainText("Only the final read.");
  await page.reload();
  await expect(talk(page).getByTestId("user-message")).toHaveText(["How is the review going?", "What is left?"]);
  const tasks = await page.evaluate(async (expr) => {
    const snap = await ((0, eval)(expr) as Hook).runtime.client.agents({ op: "snapshot" }) as { tasks: unknown[] };
    return snap.tasks.length;
  }, hook);
  expect(tasks).toBe(0);
});

async function shots(page: Page, name: string, theme: string, browserName: string) {
  if (process.env.BASED_SCREENSHOTS !== "1" || browserName !== "chromium") return;
  for (const size of [{ width: 1280, height: 820 }, { width: 900, height: 600 }, { width: 1728, height: 1000 }]) {
    await page.setViewportSize(size);
    await page.waitForTimeout(300);
    await page.screenshot({ path: `test-results/screens/web-chat-main-agent-${name}-${theme}-${size.width}.png` });
  }
  await page.setViewportSize({ width: 1280, height: 820 });
}

for (const theme of ["light", "dark"]) {
  test(`Main agent (${theme}): ein Gespräch, ein Auftrag läuft daneben und kommt mit Ergebnis zurück`, async ({ page, browserName }) => {
    await open(page, theme);
    await expect(page.getByText("What can I take off your hands?", { exact: true })).toBeVisible();
    await shots(page, "empty", theme, browserName);
    await script(page, [
      { tool: "start_background_task", input: { task: "Compare the prices of the three competitors", title: "Compare competitor prices" } },
      { text: "I started the price comparison. The result comes back here." },
    ], [{ wait: 800 }, { text: "**Northwind is the cheapest** at 9 € per seat.\n\n- **Northwind:** 9 €\n- **Harbor:** 10 €\n- **Lumen:** 12 €" }]);
    await say(page, "Which competitor is the cheapest? Take your time.");
    await expect(talk(page).getByTestId("user-message")).toHaveText("Which competitor is the cheapest? Take your time.");
    await expect(talk(page).getByText("I started the price comparison.")).toBeVisible();
    const task = page.getByRole("region", { name: "Background task: Compare competitor prices" });
    await expect(task).toBeVisible();
    await expect(task.getByText("Northwind is the cheapest")).toBeVisible();
    // Fertig ist der Normalfall: das Ergebnis sagt es.
    await expect(task).toHaveAttribute("data-status", "done");
    await expect(task.getByText("Done")).toHaveCount(0);
    const history = task.getByRole("button", { name: "Task history" });
    await history.click();
    await expect(task.getByRole("list", { name: "Task history" })).toContainText("Started");
    await expect(task.getByRole("list", { name: "Task history" })).toContainText("Done");
    await history.click();

    await script(page, [{ text: "Northwind, at 9 € per seat." }]);
    await say(page, "So which one?");
    await expect(talk(page).getByText("Northwind, at 9 € per seat.")).toBeVisible();
    await shots(page, "answered", theme, browserName);
    // Dasselbe steht nach dem Neuladen da, und keine Antwort als eigener Chat in der Liste.
    await page.reload();
    await expect(talk(page).getByTestId("user-message")).toHaveCount(2);
    await expect(talk(page).getByText("Northwind, at 9 € per seat.")).toBeVisible();
    await expect(page.getByTestId("chat-side").getByText("So which one?")).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });
}

test("Main agent: Stop hält die Antwort an, das Geschriebene bleibt; die nächste Nachricht wartet, bis er frei ist", async ({ page, browserName }) => {
  await open(page);
  await script(page, [{ text: "First I look at the calendar." }, { hold: true }]);
  await say(page, "Plan my week");
  await expect(talk(page).getByText("First I look at the calendar.")).toBeVisible();
  await say(page, "And tomorrow?");
  await expect(talk(page).getByText("Next", { exact: true })).toBeVisible();
  await shots(page, "working", "light", browserName);
  await script(page, [{ text: "Tomorrow is free." }]);
  await page.getByRole("button", { name: /^Stop/ }).first().click();
  await expect(talk(page).getByText("Tomorrow is free.")).toBeVisible();
  await expect(talk(page).getByText("First I look at the calendar.")).toBeVisible();
  await expect(talk(page).getByText("Stopped.")).toBeVisible();
});

test("Main agent: Er ist aus der Chat-Liste und im Panel zu erreichen, ⌘J geht dort wieder auf", async ({ page }) => {
  await open(page, "light", "#chat");
  await page.getByTestId("chat-main-agent").click();
  await expect(page).toHaveURL(/#chat\/main$/);
  await expect(page.getByTestId("chat-main-agent")).toHaveAttribute("aria-current", "page");
  await script(page, [{ text: "Here in the panel too." }]);
  await page.getByTestId("chat-size").click();
  const panel = page.getByTestId("chat-panel");
  await expect(panel.getByRole("textbox", { name: "Message the main agent" })).toBeVisible();
  await say(page, "Hello");
  await expect(panel.getByText("Here in the panel too.")).toBeVisible();
  await page.keyboard.press("ControlOrMeta+j");
  await expect(panel).toHaveCount(0);
  await page.keyboard.press("ControlOrMeta+j");
  await expect(panel.getByText("Here in the panel too.")).toBeVisible();
  await page.getByTestId("chat-size").click();
  await expect(page).toHaveURL(/#chat\/main$/);
  await page.getByRole("button", { name: "New chat" }).click();
  await expect(page.getByRole("textbox", { name: "Message the main agent" })).toHaveCount(0);
});

test("Main agent: Eine Änderung wartet auf ein Ja, direkt unter der Antwort", async ({ page, browserName }) => {
  await open(page);
  await script(page, [{ tool: "create_page", input: { title: "Packing list", markdown: "- Passport" } }, { text: "The packing list is ready." }]);
  await say(page, "Make me a packing list");
  const ask = talk(page).getByTestId("run-approval");
  await expect(ask).toBeVisible();
  await shots(page, "approval", "light", browserName);
  await ask.getByRole("button", { name: /^Allow/ }).first().click();
  await expect(talk(page).getByText("The packing list is ready.")).toBeVisible();
  await expect(ask).toHaveCount(0);
});

test("Main agent: am Telefon ist er im Chat die oberste Zeile, das Gespräch passt in die Breite", async ({ page, browserName }) => {
  await open(page, "light", "#chat");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "Chats", exact: true }).click();
  await page.getByTestId("chat-main-agent").click();
  await script(page, [{ text: "You are free after three." }]);
  await say(page, "When am I free today?");
  await expect(talk(page).getByText("You are free after three.")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  if (process.env.BASED_SCREENSHOTS === "1" && browserName === "chromium") await page.screenshot({ path: "test-results/screens/web-chat-main-agent-phone-light-390.png" });
});

for (const theme of ["light", "dark"]) {
  test(`Main agent (${theme}): Eine Entscheidung merkt sich Based unter der Antwort, mit Undo; Unklares fragt es`, async ({ page, browserName }) => {
    await open(page, theme);
    const remember = (answer: string, memories: Step[]) => page.evaluate(([expr, a, m]) => ((0, eval)(expr as string) as { useTalkScript(a: unknown, b: unknown, d: number, m: unknown): void })
      .useTalkScript([{ text: a }], [], 0, m), [hook, answer, memories] as const);
    await remember("Got it. New servers go to Hetzner.", [{ title: "Server provider", type: "Decision", body: "Servers always run at Hetzner.", quote: "we always use Hetzner", clear: true }]);
    await say(page, "From now on we always use Hetzner for servers.");
    const line = talk(page).getByTestId("memory-decided");
    await expect(line).toHaveText("Remembered: Servers always run at Hetzner.");
    await remember("Sure, shorter it is.", [{ title: "Answer length", type: "Preference", body: "Prefers short answers.", quote: "shorter", clear: false }]);
    await say(page, "I'd rather have that shorter.");
    const card = talk(page).getByTestId("memory-suggestion");
    await expect(card).toContainText("Remember: Answer length");
    await shots(page, "remembered", theme, browserName);
    await card.getByRole("button", { name: "Save" }).click();
    await expect(line.last()).toHaveText("Saved to memories: Answer length");
    await talk(page).getByRole("button", { name: "Undo" }).click();
    await expect(line.first()).toHaveText("Forgotten: Server provider");
    // Steht in der Mitschrift, also auch nach dem Neuladen.
    await page.reload();
    await expect(line).toHaveText(["Forgotten: Server provider", "Saved to memories: Answer length"]);
    await expect(talk(page).getByRole("button", { name: "Undo" })).toHaveCount(0);
  });
}

test("Main agent keeps a queued picture with its draft on unsupported models and in the panel", async ({ page, browserName }) => {
  await open(page);
  await script(page, [{ text: "Checking the calendar." }, { hold: true }]);
  await say(page, "What is next?");
  await expect(talk(page).getByText("Checking the calendar.")).toBeVisible();
  await field(page).fill("Which colour?");
  await field(page).evaluate(el => {
    const transfer = new DataTransfer();
    const png = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="), c => c.charCodeAt(0));
    transfer.items.add(new File([png], "sample.png", { type: "image/png" }));
    const event = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "clipboardData", { value: transfer });
    el.dispatchEvent(event);
  });
  const form = page.locator("form").filter({ has: field(page) });
  await expect(form.getByAltText("Image 1")).toBeVisible();
  await field(page).press("Enter");
  await expect(form.getByText(/Pictures kept/)).toBeVisible();
  await expect(field(page)).toHaveValue("Which colour?");
  await expect(talk(page).getByTestId("user-message")).toHaveText(["What is next?"]);
  await shots(page, "queued-picture", "light", browserName);
  await page.getByTestId("chat-size").click();
  const panel = page.getByTestId("chat-panel");
  await expect(panel.getByAltText("Image 1")).toBeVisible();
  await expect(panel.getByRole("textbox", { name: "Message the main agent" })).toHaveValue("Which colour?");
  await panel.getByRole("button", { name: "Remove image 1" }).click();
  await expect(panel.getByAltText("Image 1")).toHaveCount(0);
});

test("Main agent can choose two photos, remove one and keep the other in the panel", async ({ page, browserName }) => {
  const theme = browserName === "webkit" ? "dark" : "light";
  await open(page, theme);
  await page.setViewportSize({ width: 390, height: 844 });
  const form = page.locator("form").filter({ has: field(page) });
  const pick = page.waitForEvent("filechooser");
  await form.getByRole("button", { name: "Attach", exact: true }).click();
  const chooser = await pick;
  expect(chooser.isMultiple()).toBe(true);
  const buffer = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64");
  await chooser.setFiles(["one.png", "two.png"].map(name => ({ name, mimeType: "image/png", buffer })));
  await expect(form.getByAltText("Image 2")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await form.getByRole("button", { name: "Remove image 1" }).click();
  await expect(form.getByAltText("Image 2")).toHaveCount(0);
  await expect(form.getByAltText("Image 1")).toBeVisible();
  await expect(talk(page).getByTestId("user-message")).toHaveCount(0);
  await page.setViewportSize({ width: 1280, height: 820 });
  await shots(page, "chosen-picture", theme, browserName);
  await page.getByTestId("chat-size").click();
  await expect(page.getByTestId("chat-panel").getByAltText("Image 1")).toBeVisible();
});
