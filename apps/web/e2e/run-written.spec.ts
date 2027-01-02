// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test as base, type Page } from "@playwright/test";
import { classicHome } from "./classic-home.js";

// WebKit bietet OPFS nur mit einem persistenten Profil. Playwright legt für "" pro Test ein temporäres Profil an.
const test = base.extend({
  page: async ({ playwright, browserName, baseURL }, use) => {
    const context = await playwright[browserName].launchPersistentContext("", { baseURL: baseURL! });
    try {
      await context.addInitScript(() => localStorage.setItem("based.ai", "true"));
      await use(context.pages()[0] ?? await context.newPage());
    } finally {
      await context.close();
    }
  },
});

// Elijá, 26.12.2026: „wo ist hier das Briefing selber?“ Der Lauf hatte die Seite angelegt und mit einer Ankündigung
// geendet; auf der Lauf-Seite stand zweimal nur diese Ankündigung. Jetzt steht die Seite selbst da, überall.
// Fotos (BASED_SCREENSHOTS=1): test-results/screens/web-run-written-<zustand>-<theme>-<breite>.png.
const MAIN = "00000000-0000-4000-8000-0000000a6e17";
const SIZES = [{ width: 900, height: 600 }, { width: 1728, height: 1000 }, { width: 1280, height: 820 }];
const ANNOUNCE = "I've created the “Daily plan” page and I'm now summarizing what's on it for you.";
const PLAN = "## Today\n\n- **9:00** Call with Lena about the venue\n- **14:00** Review of the spring flyer\n\n## Overdue\n\n- [ ] Send the offer to Harbour Hall\n\n## Mail\n\nNothing urgent. Two newsletters, one invoice for the archive.";

type Run = { id: string; data: { status: string; result?: string } };
const hook = (page: Page, fn: string, ...args: unknown[]) =>
  page.evaluate(([f, a]) => ((globalThis as unknown as { __basedTasks: Record<string, (...x: unknown[]) => unknown> }).__basedTasks[f as string]!)(...(a as unknown[])), [fn, args] as const);
const agents = <T>(page: Page, a: unknown) => page.evaluate((x) => (globalThis as unknown as { __based: { client: { agents(a: unknown): Promise<unknown> } } }).__based.client.agents(x), a) as Promise<T>;

async function shots(page: Page, name: string, theme: string, browserName: string) {
  for (const size of SIZES) {
    await page.setViewportSize(size);
    await page.waitForTimeout(250);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
    if (process.env.BASED_SCREENSHOTS === "1" && browserName === "chromium") await page.screenshot({ path: `test-results/screens/web-run-written-${name}-${theme}-${size.width}.png` });
  }
}

for (const theme of ["light", "dark"] as const) test(`Ein Lauf zeigt die Seite, die er angelegt hat: Lauf-Seite, Home, Agents · ${theme}`, async ({ page, browserName }) => {
  await classicHome(page);
  test.setTimeout(90_000);
  await page.addInitScript((t) => {
    localStorage.setItem("based.appearance", JSON.stringify({ theme: t }));
    if (!localStorage.getItem("based.homeVisit")) localStorage.setItem("based.homeVisit", String(Date.now() - 72 * 3600_000));
  }, theme);
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/#team");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await page.waitForFunction(() => "__basedTasks" in globalThis);
  await agents(page, { op: "saveMain", patch: { mode: "askEdits" } });

  // Ein echter Lauf mit Skript: Seite anlegen (nach „Allow“), dann nur eine Ankündigung.
  await hook(page, "useRunScript", [{ tool: "create_page", input: { title: "Daily plan", markdown: PLAN } }, { text: ANNOUNCE }], 0);
  const { id } = await agents<{ id: string }>(page, { op: "assign", to: { agentID: MAIN }, task: "Write my daily plan" });
  const ended = async () => { const d = (await agents<Run[]>(page, { op: "runs" })).find((r) => r.id === id)!.data; return d.status === "failed" ? `failed: ${d.result}` : d.status; };
  await expect.poll(ended, { timeout: 20_000 }).toBe("needsYou");
  await page.locator(".agents-groups").getByText("Write my daily plan").first().click();
  await page.getByTestId("run-approval").getByRole("button", { name: /^Allow( A)?$/ }).click();
  await expect.poll(ended, { timeout: 20_000 }).toBe("done");
  const { pages: [plan] } = await agents<{ pages: { pageID: string }[] }>(page, { op: "runWritten", id });

  // So sah der Lauf vom Server aus, der den Fund ausgelöst hat: anderer Werkzeugname, Ankündigung als Ergebnis.
  const old = await page.evaluate(async ({ main, text, target }) => {
    const c = (globalThis as unknown as { __based: { client: { agents(a: unknown): Promise<{ id: string }>; chatCreate(t: string): Promise<{ id: string }>; chatSave(id: string, base: number, e: unknown[]): Promise<unknown> } } }).__based.client;
    const chat = await c.chatCreate("Agent run");
    await c.chatSave(chat.id, 0, [
      { type: "toolUse", id: "t1", name: "based: create_page", input: { kind: "other", rawInput: { title: "Daily plan" } } },
      { type: "toolResult", id: "t1", output: `Created page “Daily plan” (id: ${target})`, isError: false },
      { type: "text", text },
    ]);
    const run = await c.agents({ op: "createRun", data: { kind: "schedule", status: "done", agentID: main, title: "Plan from the server", instructions: "Write my daily plan", result: text, chatID: chat.id } });
    return { id: run.id, row: await c.agents({ op: "rowOfRun", id: run.id }) as unknown as string };
  }, { main: MAIN, text: ANNOUNCE, target: plan!.pageID });

  // Lauf-Seite: der Plan selbst, die Ankündigung nirgends, auch nicht als „Summary“.
  await page.goto(`/#page-${old.row}`);
  const written = page.getByTestId("run-written-page");
  await expect(written).toContainText("Call with Lena about the venue");
  await expect(written.getByRole("heading", { name: "Overdue" })).toBeVisible();
  await expect(page.getByTestId("run-row-status")).toContainText("Done");
  await expect(page.locator("article.page")).not.toContainText("now summarizing");
  await expect(page.locator("article.page").getByText("Call with Lena about the venue")).toHaveCount(1);
  await expect(written.getByText(/backlinks?$/)).toHaveCount(0);
  await written.getByText("Call with Lena about the venue").hover();
  await expect(written.locator(".bx2-gutter").first()).toBeHidden();
  await shots(page, "page", theme, browserName);
  await written.getByRole("button", { name: "Open “Daily plan”" }).click();
  await expect(page).toHaveURL(new RegExp(`#page-${plan!.pageID}`, "i"));

  // Home: die Zeile nennt den Inhalt, die Vorschau zeigt die Seite.
  await page.goto("/#home");
  const row = page.getByTestId("home-list").getByTestId("home-row").filter({ hasText: "Write my daily plan" });
  await expect(row).not.toContainText("now summarizing");
  await row.click();
  const preview = page.getByTestId("home-preview");
  await expect(preview.getByTestId("run-written-page")).toContainText("Call with Lena about the venue");
  await expect(preview).not.toContainText("now summarizing");
  await shots(page, "home", theme, browserName);

  // Agents: dieselbe Seite in der Vorschau.
  await page.goto("/#team");
  await page.locator(".agents-groups").getByText("Plan from the server").first().click();
  await expect(page.getByTestId("run-written-page")).toContainText("Call with Lena about the venue");
  await expect(page.getByTestId("run-written-page")).toHaveCount(1);
  await shots(page, "agents", theme, browserName);
});

test("Kündigt ein Lauf nur an und liefert nichts, steht er unter Failed mit Grund", async ({ page }) => {
  await page.goto("/#team");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await page.waitForFunction(() => "__basedTasks" in globalThis);
  await hook(page, "useRunScript", [{ text: "Now I'll summarize the week for you." }], 0);
  const { id } = await agents<{ id: string }>(page, { op: "assign", to: { agentID: MAIN }, task: "Summarise my week" });
  await expect.poll(async () => (await agents<Run[]>(page, { op: "runs" })).find((r) => r.id === id)?.data.status, { timeout: 20_000 }).toBe("failed");
  await page.goto(`/#agent-${id}`);
  await expect(page.getByTestId("run-row-status")).toContainText("Failed");
  await expect(page.getByTestId("run-row-reason")).toContainText("before it gave a result");
});
