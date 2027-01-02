// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test as base, type BrowserContext, type BrowserType, type Page } from "@playwright/test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { withWorkspaceOrigin } from "./persistent-workspace.js";

const test = base.extend({
  baseURL: async ({ baseURL, browserName }, use) => {
    if (browserName === "webkit") await withWorkspaceOrigin(baseURL!, use);
    else await use(baseURL);
  },
});

// Checkliste der ersten zwei Tage (home/firstDays.ts), im Build an (#624); `__basedFirstDays: false` schaltet sie hier aus.
// Der Store-Worker geht nach der echten Uhr. Deshalb beginnt der erste Tag gestern (Uhr der Seite), und „morgen“ ist
// der echte heutige Tag: So tragen auch die Änderungen an der Aufgabe das richtige Datum.

// Bilder in allen Größen brauchen länger als der Test selbst.
if (process.env.BASED_SCREENSHOTS) test.setTimeout(90_000);

/** Jetzt, um ganze Kalendertage verschoben: Bei der Zeitumstellung hat ein Tag keine 24 Stunden. */
const inDays = (days: number): Date => { const d = new Date(); d.setDate(d.getDate() + days); return d; };
const SIZES = [[1280, 820], [900, 600], [1728, 1000]] as const;
type Browsers = Record<"chromium" | "webkit" | "firefox", BrowserType>;
type Client = { command: (c: Record<string, unknown>) => Promise<unknown>; completeDue: (id: string) => Promise<boolean>; agents: (q: Record<string, unknown>) => Promise<unknown> };
type Globals = { __based: { client: Client }; __basedTasks: { useAgentScript: (s: unknown, ms?: number) => void; useRules: () => void } };

const PHONE = { width: 390, height: 844 };

interface Options { on?: boolean; ai?: boolean; viewport?: { width: number; height: number } }
async function fresh(playwright: Browsers, browserName: keyof Browsers, baseURL: string, { on = true, ai = true, viewport = { width: 1280, height: 820 } }: Options = {}) {
  const dir = mkdtempSync(join(tmpdir(), "based-first-days-"));
  const ctx: BrowserContext = await playwright[browserName].launchPersistentContext(dir, { ...test.info().project.use.launchOptions, baseURL, viewport, deviceScaleFactor: process.env.BASED_SCREENSHOTS ? 2 : 1 });
  await ctx.addInitScript(([first, agents]) => {
    Object.assign(globalThis, { __basedWelcome: true, ...(first ? {} : { __basedFirstDays: false }) });
    if (localStorage.getItem("based.ai.enabled") === null) localStorage.setItem("based.ai.enabled", String(agents));
  }, [on, ai] as const);
  const page = ctx.pages()[0] ?? (await ctx.newPage());
  await page.clock.install({ time: inDays(-1) });
  await page.addLocatorHandler(page.getByTestId("workspace-start"), async () => { await page.getByRole("button", { name: "Start on this device" }).click(); });
  await page.goto("/");
  await ready(page);
  await page.getByTestId("welcome").getByRole("button", { name: "Skip" }).click();
  await page.getByRole("button", { name: /^Start empty/ }).click();
  await expect(page.getByTestId("welcome")).toHaveCount(0);
  return { page, close: async () => { await ctx.close(); rmSync(dir, { recursive: true, force: true }); } };
}

const ready = (page: Page) => expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
const list = (page: Page) => page.getByTestId("first-days");
const step = (page: Page, id: string) => list(page).locator(`[data-step=${id}]`);
const doneSteps = (page: Page) => list(page).locator("[data-done]").evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.step));
const taskID = (page: Page) => page.evaluate(() => (JSON.parse(localStorage.getItem("based.firstDays")!) as { task: { id: string } }).task.id);
const nextDay = (page: Page) => page.clock.setSystemTime(inDays(0));

async function plan(page: Page, title = "Write the agenda for Thursday") {
  await list(page).getByLabel("Task for tomorrow").fill(title);
  await list(page).getByRole("button", { name: "Add", exact: true }).click();
  await expect(step(page, "plan")).toHaveAttribute("data-done", "");
}

/** Ein Modell nach Drehbuch: jeder Lauf bekommt diese eine Antwort. */
async function scripted(page: Page, reply: Record<string, unknown>) {
  await page.waitForFunction(() => "__basedTasks" in globalThis);
  await page.evaluate((r) => {
    const t = (globalThis as unknown as Globals).__basedTasks;
    t.useAgentScript([r], 1500);
    t.useRules();
  }, reply);
}

async function shots(page: Page, name: string) {
  if (!process.env.BASED_SCREENSHOTS) return;
  for (const theme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: theme });
    for (const [width, height] of SIZES) {
      await page.setViewportSize({ width, height });
      await page.waitForTimeout(300); // Einblendungen zu Ende
      await page.screenshot({ path: `test-results/screens/first-days-${name}-${theme}-${width}.png` });
    }
  }
  await page.emulateMedia({ colorScheme: "light" });
  await page.setViewportSize({ width: 1280, height: 820 });
}

test("ausgeschaltet: nach dem Einstieg ist alles wie bisher", async ({ playwright, browserName, baseURL }) => {
  const { page, close } = await fresh(playwright, browserName, baseURL!, { on: false });
  try {
    await expect(page.getByLabel("Page title")).toHaveValue("Welcome to Based");
    await page.goto("/#home");
    await expect(page.getByTestId("home")).toBeVisible();
    await expect(list(page)).toHaveCount(0);
    expect(await page.evaluate(() => localStorage.getItem("based.firstDays"))).toBeNull();
  } finally { await close(); }
});

// Wer den Einstieg vor diesem Build beendet hat, hat keinen Merker. Für ihn ändert sich nichts.
test("bestehender Workspace ohne Merker: keine Liste, mit KI nicht und ohne KI nicht", async ({ playwright, browserName, baseURL }) => {
  const { page, close } = await fresh(playwright, browserName, baseURL!);
  try {
    await expect(list(page)).toBeVisible();
    await page.evaluate(() => localStorage.removeItem("based.firstDays"));
    await page.reload();
    await ready(page);
    await expect(page.getByTestId("home")).toBeVisible();
    await page.waitForTimeout(500);
    await expect(list(page)).toHaveCount(0);

    // Ohne KI ist Home die Startseite; die Liste wird dort gar nicht erst geladen
    await page.evaluate(() => localStorage.setItem("based.ai.enabled", "false"));
    const loaded: string[] = [];
    page.on("request", (r) => { if (r.url().includes("FirstDaysList")) loaded.push(r.url()); });
    await page.goto("/#home");
    await page.reload();
    await ready(page);
    await expect(page.getByLabel("Page title")).toHaveValue("Welcome to Based");
    await expect(page.getByTestId("page-content").getByText("Your data", { exact: true })).toBeVisible();
    await page.waitForTimeout(500);
    await expect(list(page)).toHaveCount(0);
    expect(loaded).toEqual([]);
    expect(await page.evaluate(() => localStorage.getItem("based.firstDays"))).toBeNull();
  } finally { await close(); }
});

test("am Telefon endet der Einstieg auf der Willkommensseite, ohne Liste", async ({ playwright, browserName, baseURL }) => {
  const { page, close } = await fresh(playwright, browserName, baseURL!, { viewport: PHONE });
  try {
    await expect(page.getByLabel("Page title")).toHaveValue("Welcome to Based");
    await expect(page.getByTestId("page-content").getByText("Your data", { exact: true })).toBeVisible();
    await expect(list(page)).toHaveCount(0);
    await page.goto("/#home");
    await expect(page.getByTestId("home")).toBeVisible();
    await expect(list(page)).toHaveCount(0);
  } finally { await close(); }
});

test("alle vier Schritte: planen, vorbereiten lassen, am nächsten Tag erledigen", async ({ playwright, browserName, baseURL }) => {
  const { page, close } = await fresh(playwright, browserName, baseURL!);
  try {
    // 1: der Einstieg selbst; er endet auf Home, wo die Liste steht
    await expect(page.getByTestId("home")).toBeVisible();
    await expect(list(page)).toContainText("1 of 4 done");
    expect(await doneSteps(page)).toEqual(["setup"]);
    await expect(list(page).getByRole("button", { name: "Add", exact: true })).toBeDisabled();
    await expect(step(page, "prepare").getByRole("button")).toHaveCount(0);
    await expect(step(page, "finish")).toContainText("Tomorrow");
    await shots(page, "1-start");

    // 2: planen, mit Enter; die Aufgabe ist morgen fällig, der Fokus steht danach auf dem nächsten Schritt
    await list(page).getByLabel("Task for tomorrow").fill("Write the agenda for Thursday");
    await page.keyboard.press("Enter");
    await expect(step(page, "plan")).toHaveAttribute("data-done", "");
    await expect(step(page, "plan")).toContainText("Write the agenda for Thursday");
    // 3 ohne Modell: der Weg dorthin statt eines Laufs, der scheitert
    await expect(step(page, "prepare").getByRole("button", { name: "Set up a model" })).toBeFocused();
    await shots(page, "2-no-model");
    await scripted(page, { text: "Draft: goals, open points, next steps." });
    await step(page, "prepare").getByRole("button", { name: "Prepare it" }).click();
    // Solange der Lauf arbeitet, ist nichts vorbereitet: getan ist der Schritt erst mit dem Ergebnis
    await expect(step(page, "prepare")).toContainText("Writing a draft into the task");
    expect(await doneSteps(page)).toEqual(["setup", "plan"]);
    await expect(step(page, "prepare")).toHaveAttribute("data-done", "", { timeout: 15_000 });
    const id = await taskID(page);
    const order = await page.evaluate(async (row) => ((await (globalThis as unknown as Globals).__based.client.agents({ op: "runs" })) as { data: Record<string, unknown> }[]).filter((r) => r.data.taskRowID === row).map((r) => JSON.stringify(r.data)), id);
    expect(order).toHaveLength(1);
    expect(order[0]).toContain("Only prepare this task");
    // 4 ist heute noch zu
    await expect(list(page)).toContainText("3 of 4 done");
    await expect(list(page).getByRole("button", { name: "Mark done" })).toHaveCount(0);
    await shots(page, "3-waiting");

    // Nächster Tag, die App blieb offen: der Schritt geht von selbst auf und übersteht Neuladen
    await nextDay(page);
    await expect(step(page, "finish").getByRole("button", { name: "Mark done" })).toBeVisible();
    await page.reload();
    await ready(page);
    await expect(step(page, "finish").getByRole("button", { name: "Mark done" })).toBeVisible();
    await shots(page, "4-next-day");
    await step(page, "finish").getByRole("button", { name: "Open task" }).click();
    await expect(page.getByLabel("Page title")).toHaveValue("Write the agenda for Thursday");
    await expect(page.getByText("Draft: goals, open points, next steps.").first()).toBeVisible();
    await page.goto("/#home");
    await step(page, "finish").getByRole("button", { name: "Mark done" }).click();
    await expect(list(page)).toContainText("4 of 4 done");
    await expect(list(page).getByRole("heading", { name: "All done" })).toBeVisible();
    // Undo öffnet den Schritt wieder
    await page.getByRole("button", { name: "Undo" }).first().click();
    await expect(step(page, "finish").getByRole("button", { name: "Mark done" })).toBeVisible();
    await step(page, "finish").getByRole("button", { name: "Mark done" }).click();
    await expect(list(page)).toContainText("4 of 4 done");
    // Die Agenda daneben weiß es auch: weder als offene Aufgabe noch als „Due today“ aus dem Eingang
    const day = page.getByRole("group", { name: "Today" }).or(page.locator("[data-group=today]"));
    await expect(day.getByTestId("home-row")).toHaveCount(0);
    await shots(page, "5-done");
    // Einmal gesehen, danach ist die Liste weg
    await page.reload();
    await ready(page);
    await expect(page.getByTestId("home")).toBeVisible();
    await expect(list(page)).toHaveCount(0);
  } finally { await close(); }
});

test("noch am selben Tag erledigt oder gelöscht: neu planen; am nächsten Tag zählt auch das Abhaken in Tasks", async ({ playwright, browserName, baseURL }) => {
  const { page, close } = await fresh(playwright, browserName, baseURL!);
  try {
    await plan(page);
    await scripted(page, { text: "Draft: goals, open points, next steps." });
    await step(page, "prepare").getByRole("button", { name: "Prepare it" }).click();
    // Mit Undo zurückgenommen, geht es noch einmal
    await expect(page.getByText("Preparing the task")).toBeVisible();
    await page.getByRole("button", { name: "Undo" }).last().click();
    await step(page, "prepare").getByRole("button", { name: "Prepare it" }).click();
    await expect(step(page, "prepare")).toHaveAttribute("data-done", "", { timeout: 15_000 });
    // Am selben Tag erledigt: der Worker stempelt mit der echten Uhr, also gilt hier „geplant heute“.
    const id = await taskID(page);
    await nextDay(page);
    await page.evaluate(() => {
      const m = JSON.parse(localStorage.getItem("based.firstDays")!) as { task: { at: number; day?: string } };
      m.task.at = Date.now();
      delete m.task.day; // ohne Tag gilt der von `at`
      localStorage.setItem("based.firstDays", JSON.stringify(m));
    });
    await page.reload();
    await ready(page);
    await page.evaluate((row) => (globalThis as unknown as Globals).__based.client.completeDue(row), id);
    await expect(step(page, "plan")).toContainText("That one is done already.");
    await expect(list(page)).toContainText("1 of 4 done");
    await shots(page, "6-again");

    await plan(page, "Call the printer");
    const second = await taskID(page);
    expect(second).not.toBe(id);
    // Der Entwurf gehörte zur ersten Aufgabe, für die neue ist noch nichts vorbereitet (nach dem Neuladen fehlt das Modell)
    await expect(step(page, "prepare").getByRole("button", { name: "Set up a model" })).toBeVisible();
    expect(await doneSteps(page)).toEqual(["setup", "plan"]);
    await page.evaluate((row) => (globalThis as unknown as Globals).__based.client.command({ op: "trash", ids: [row] }), second);
    await expect(step(page, "plan")).toContainText("That task is gone.");
    // Zurückgeholt gilt sie wieder
    await page.evaluate((row) => (globalThis as unknown as Globals).__based.client.command({ op: "restore", ids: [row] }), second);
    await expect(step(page, "plan")).toContainText("Call the printer");
    // Tags darauf außerhalb der Liste erledigt, ohne den Agenten: fertig, der ausgelassene Schritt bleibt ohne Haken
    await page.evaluate((at) => {
      const m = JSON.parse(localStorage.getItem("based.firstDays")!) as { task: { at: number; day?: string } };
      m.task.at = at;
      delete m.task.day;
      localStorage.setItem("based.firstDays", JSON.stringify(m));
    }, inDays(-1).getTime());
    await page.reload();
    await ready(page);
    await expect(step(page, "finish").getByRole("button", { name: "Mark done" })).toBeVisible();
    await page.evaluate((row) => (globalThis as unknown as Globals).__based.client.completeDue(row), second);
    await expect(list(page).getByRole("heading", { name: "All done" })).toBeVisible();
    await expect(list(page).getByRole("status")).toHaveText("All done");
    await expect(step(page, "prepare")).toContainText(", skipped");
    expect(await doneSteps(page)).toEqual(["setup", "plan", "finish"]);
    await list(page).getByRole("button", { name: "Close checklist" }).click();
    await expect(list(page)).toHaveCount(0);
  } finally { await close(); }
});

test("scheitert der Lauf, steht das da und der Weg zu ihm; der nächste Tag bleibt erreichbar", async ({ playwright, browserName, baseURL }) => {
  const { page, close } = await fresh(playwright, browserName, baseURL!);
  try {
    await plan(page);
    await scripted(page, { fail: "The model is out of credit." });
    await step(page, "prepare").getByRole("button", { name: "Prepare it" }).click();
    await expect(step(page, "prepare")).toContainText("That did not work.", { timeout: 15_000 });
    await expect(step(page, "prepare")).not.toHaveAttribute("data-done", "");
    await shots(page, "8-failed");
    await nextDay(page);
    await expect(step(page, "finish").getByRole("button", { name: "Mark done" })).toBeVisible();
    await step(page, "prepare").getByRole("button", { name: "Open run" }).click();
    await expect(page.getByText("The model is out of credit.").first()).toBeVisible();
    // Gleich hier noch einmal versuchen, ohne Umweg
    await page.goto("/#home");
    await scripted(page, { text: "Draft: goals, open points, next steps." });
    await step(page, "prepare").getByRole("button", { name: "Try again" }).click();
    await expect(step(page, "prepare")).toHaveAttribute("data-done", "", { timeout: 15_000 });
  } finally { await close(); }
});

test("arbeitet schon ein Agent oder fragt er zurück, sagt der Schritt das und gilt nicht als getan", async ({ playwright, browserName, baseURL }) => {
  const { page, close } = await fresh(playwright, browserName, baseURL!);
  try {
    await plan(page);
    const row = await taskID(page);
    // `assignee` sagt, ob der Lauf nur vorbereitet; daran erkennt ihn der Schritt.
    const ask = (assignee: string) => page.evaluate(async ([taskRowID, by]) => ((await (globalThis as unknown as Globals).__based.client.agents({ op: "createRun", data: {
      kind: "subagent", status: "needsYou", agentID: "00000000-0000-4000-8000-0000000a6e17", title: "Write the agenda", instructions: "Write the agenda", taskRowID, assignee: by,
      approval: { callID: "c1", name: "create_page", arguments: { title: "Agenda" }, input: "{\"title\":\"Agenda\"}" },
    } })) as { id: string }).id, [row, assignee] as const);
    // Ein gewöhnlicher Auftrag an der Aufgabe: kein zweiter daneben, der Schritt führt zu dem, der läuft
    const other = await ask("agent:00000000-0000-4000-8000-0000000a6e17");
    await expect(step(page, "prepare")).toContainText("An agent is already working on this task.");
    await expect(step(page, "prepare").getByRole("button")).toHaveText(["Open run"]);
    expect(await doneSteps(page)).toEqual(["setup", "plan"]);
    await shots(page, "10-busy");
    await page.evaluate((id) => (globalThis as unknown as Globals).__based.client.agents({ op: "updateRun", id, patch: { status: "cancelled" } }), other);
    await expect(step(page, "prepare")).not.toContainText("already working");

    await ask("prepare:agent:00000000-0000-4000-8000-0000000a6e17");
    await expect(step(page, "prepare")).toContainText("Waiting for your answer under Needs you");
    expect(await doneSteps(page)).toEqual(["setup", "plan"]);
    await expect(step(page, "prepare").getByRole("button")).toHaveCount(0);
    await expect(page.getByTestId("home").getByRole("group", { name: "Needs you" })).toContainText("Write the agenda");
    await shots(page, "9-question");
  } finally { await close(); }
});

test("ausblenden mit Undo; nach 14 Tagen verschwindet sie von selbst", async ({ playwright, browserName, baseURL }) => {
  const { page, close } = await fresh(playwright, browserName, baseURL!);
  try {
    await list(page).getByRole("button", { name: "Hide checklist" }).click();
    await expect(list(page)).toHaveCount(0);
    await page.getByRole("button", { name: "Undo" }).first().click();
    await expect(list(page)).toBeVisible();
    await page.clock.setSystemTime(inDays(14));
    await page.reload();
    await ready(page);
    await expect(page.getByTestId("home")).toBeVisible();
    await expect(list(page)).toHaveCount(0);
  } finally { await close(); }
});

test("ohne KI: drei Schritte über der Startseite", async ({ playwright, browserName, baseURL }) => {
  const { page, close } = await fresh(playwright, browserName, baseURL!, { ai: false });
  try {
    await expect(page.getByLabel("Page title")).toHaveValue("Welcome to Based");
    await expect(list(page)).toContainText("1 of 3 done");
    await expect(step(page, "prepare")).toHaveCount(0);
    await shots(page, "7-no-ai");
    await plan(page);
    await nextDay(page);
    await step(page, "finish").getByRole("button", { name: "Mark done" }).click();
    await expect(list(page)).toContainText("3 of 3 done");
  } finally { await close(); }
});

// #624: „Tomorrow“ stand mit der Höhe eines Knopfs in der Zeile und damit tiefer als der Titel daneben.
test("der Tag eines späteren Schritts steht auf der Höhe seines Titels", async ({ playwright, browserName, baseURL }) => {
  const { page, close } = await fresh(playwright, browserName, baseURL!);
  try {
    const middle = (selector: string) => step(page, "finish").locator(selector).evaluate((el) => {
      const range = document.createRange(); range.selectNodeContents(document.createTreeWalker(el, NodeFilter.SHOW_TEXT).nextNode()!);
      const r = range.getBoundingClientRect();
      return r.top + r.height / 2;
    });
    await expect(step(page, "finish").locator(".first-days-aside")).toHaveText("Tomorrow");
    expect(Math.abs(await middle(".first-days-aside") - await middle(".first-days-title"))).toBeLessThanOrEqual(1);
  } finally { await close(); }
});

test("passt in jede Breite, nichts läuft hinaus", async ({ playwright, browserName, baseURL }) => {
  const { page, close } = await fresh(playwright, browserName, baseURL!);
  try {
    await plan(page, "Prepare the quarterly review with the figures of all four regions and send nothing before Thursday");
    await nextDay(page);
    await expect(step(page, "finish").getByRole("button", { name: "Mark done" })).toBeVisible();
    for (const [width, height] of [...SIZES, [700, 600]] as const) {
      await page.setViewportSize({ width, height });
      const over = await list(page).evaluate((el) => [...el.querySelectorAll<HTMLElement>("*")].filter((e) => !e.closest(".sr-only") && e.getBoundingClientRect().right > el.getBoundingClientRect().right + 1).map((e) => e.className));
      expect(over, `${width}×${height}`).toEqual([]);
    }
  } finally { await close(); }
});

test("freiwillige Wege wechseln, ohne die Aufgabe zu ersetzen oder Zugänge einzurichten", async ({ playwright, browserName, baseURL }) => {
  const { page, close } = await fresh(playwright, browserName, baseURL!, { ai: false });
  const choose = async (label: string) => {
    await list(page).getByRole("button", { name: /^Guide/ }).click();
    await page.getByRole("menuitem", { name: new RegExp("^" + label) }).click();
  };
  try {
    await expect(list(page).getByRole("button", { name: /^Add a client/ })).toHaveCount(0);
    await plan(page, "Sketch the sample project");
    const id = await taskID(page);
    await choose("Freelancer");
    await expect(list(page)).toContainText("Projects need AI to be on");
    await expect(list(page).getByRole("button", { name: /^Invite members and choose roles/ })).toHaveCount(0);
    await list(page).getByRole("button", { name: /^Add a client/ }).click();
    await expect(page.getByRole("button", { name: "New company" }).first()).toBeVisible();
    await page.goBack();
    await choose("Team");
    await page.reload();
    await expect(list(page).getByRole("button", { name: /^Create a pipeline and add a deal/ })).toBeVisible();
    await shots(page, "team");
    await list(page).getByRole("button", { name: /^Invite members and choose roles/ }).click();
    await expect(page.getByTestId("settings-page")).toHaveAttribute("data-page", "sync");
    await page.goBack();
    await choose("Personal");
    await expect(list(page).getByRole("button", { name: /^Add a client/ })).toHaveCount(0);
    await expect(step(page, "plan")).toContainText("Sketch the sample project");
    expect(await taskID(page)).toBe(id);
    await expect(step(page, "prepare")).toHaveCount(0);
  } finally { await close(); }
});

test("Freelancer legt über den Einstieg eine Firma und ein Projekt an", async ({ playwright, browserName, baseURL }) => {
  const { page, close } = await fresh(playwright, browserName, baseURL!);
  try {
    await list(page).getByRole("button", { name: /^Guide/ }).click();
    await page.getByRole("menuitem", { name: /^Freelancer/ }).click();
    await list(page).getByRole("button", { name: /^Add a client/ }).click();
    await page.getByRole("button", { name: "New company" }).first().click();
    const company = page.getByTestId("customers-new-company");
    await company.getByLabel("Company name").fill("Sample Studio");
    await company.getByRole("button", { name: "Create company" }).click();
    await expect(page.getByTestId("customer-name")).toHaveText("Sample Studio");
    await page.goto("/#home");
    await list(page).getByRole("button", { name: /^Create a client project/ }).click();
    await page.getByRole("button", { name: "New project" }).first().click();
    const form = page.getByRole("form", { name: "New project" });
    await form.getByRole("textbox", { name: /Name/ }).fill("Sample Studio launch");
    await form.getByRole("button", { name: /^Create project/ }).click();
    await expect(page.getByTestId("project-detail")).toContainText("Sample Studio launch");
  } finally { await close(); }
});
