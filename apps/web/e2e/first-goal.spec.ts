// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test, type BrowserContext, type BrowserType, type Page } from "@playwright/test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// #1048: vom leeren Speicher zur ersten echten Aufgabe. Eigenes Profil je Test wie in welcome.spec.ts (WebKit hat OPFS nur
// in einem dauerhaften Kontext). Was in Seite und Aufgabe steht, prüft src/worker/firstGoals.test.ts; hier der Weg dorthin,
// das Wiederfinden nach dem Neuladen und dass nichts doppelt entsteht.

const SHOTS = "test-results/screens/";
const FIRST_TASK = /Do a first task/;
const GOALS = [/^Plan my day/, /^Turn a note into tasks/, /^Prepare a decision/] as const;
const MIN_TAP = 44;

interface Profile { page: Page; close: () => Promise<void> }

async function fresh(playwright: Record<"chromium" | "webkit" | "firefox", BrowserType>, browserName: "chromium" | "webkit" | "firefox", baseURL: string): Promise<Profile> {
  const dir = mkdtempSync(join(tmpdir(), "based-first-goal-"));
  const ctx: BrowserContext = await playwright[browserName].launchPersistentContext(dir, { baseURL, viewport: { width: 1280, height: 820 } });
  await ctx.addInitScript(() => { (globalThis as { __basedWelcome?: boolean }).__basedWelcome = true; });
  const page = ctx.pages()[0] ?? (await ctx.newPage());
  await page.addLocatorHandler(page.getByTestId("workspace-start"), async () => {
    await page.getByRole("button", { name: "Start on this device" }).click();
  });
  return { page, close: async () => { await ctx.close(); rmSync(dir, { recursive: true, force: true }); } };
}

const welcome = (page: Page) => page.getByTestId("welcome");
const step = (page: Page) => page.getByTestId("tour-step");
const title = (page: Page) => page.getByLabel("Page title");
const link = (page: Page, name: string) => page.getByTestId("page-content").locator(".bx2-mention[data-page]").filter({ hasText: name });

async function ready(page: Page): Promise<void> {
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
}

/** Bis zur Wahl „How do you want to start?“. */
async function toStart(page: Page): Promise<void> {
  await page.goto("/");
  await ready(page);
  await expect(step(page)).toHaveAttribute("data-step", "welcome");
  await welcome(page).getByRole("button", { name: "Skip" }).click();
  await expect(step(page)).toHaveAttribute("data-step", "start");
}

async function toGoals(page: Page): Promise<void> {
  await welcome(page).getByRole("button", { name: FIRST_TASK }).click();
  await expect(step(page)).toHaveAttribute("data-step", "goal");
}

async function fromSearch(page: Page, name: string): Promise<void> {
  await page.keyboard.press("ControlOrMeta+k");
  await page.getByLabel("Search pages").fill(name);
  await page.getByTestId("qf-command").filter({ hasText: name }).click();
}

const fitsWidth = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

test("Einstieg → Do a first task → Plan my day: gekennzeichnete Seite, echte Aufgabe, nach dem Neuladen noch da", async ({ playwright, browserName, baseURL }) => {
  for (const theme of ["light", "dark"] as const) {
    const { page, close } = await fresh(playwright, browserName, baseURL!);
    try {
      await page.addInitScript((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
      await toStart(page);
      if (browserName === "chromium") await page.screenshot({ path: `${SHOTS}web-first-goal-start-${theme}.png` });

      // Zurück lässt den Einstieg offen, und der Fokus liegt wieder auf dem Weg, von dem man kam.
      await toGoals(page);
      await expect(welcome(page).getByRole("button", { name: GOALS[0] })).toBeFocused();
      await welcome(page).getByRole("button", { name: "Back", exact: true }).click();
      await expect(step(page)).toHaveAttribute("data-step", "start");
      await expect(welcome(page).getByRole("button", { name: FIRST_TASK })).toBeFocused();

      // Mitten in der Wahl neu geladen: nichts ist entstanden, der Einstieg steht noch.
      await toGoals(page);
      if (browserName === "chromium") await page.screenshot({ path: `${SHOTS}web-first-goal-goals-${theme}.png` });
      await page.reload();
      await ready(page);
      await expect(step(page)).toHaveAttribute("data-step", "start");
      await expect(page.getByRole("treeitem", { name: "Plan my day", exact: true })).toHaveCount(0);

      await toGoals(page);
      await welcome(page).getByRole("button", { name: GOALS[0] }).click();
      await expect(title(page)).toHaveValue("Plan my day");
      await expect(welcome(page)).toHaveCount(0);
      const content = page.getByTestId("page-content");
      await expect(content.getByText(/^Example page\. The entries are made up\./)).toBeVisible();
      await expect(content.getByText(/It was made on this device, without AI\./)).toBeVisible();
      await expect(content.getByText(/Not used: your calendar and mail/)).toBeVisible();
      if (browserName === "chromium") {
        await page.mouse.move(0, 0);
        await page.screenshot({ path: `${SHOTS}web-first-goal-page-${theme}.png` });
      }

      // Der nächste Schritt ist eine echte Aufgabe, und von ihr führt ein Link zurück.
      await link(page, "Plan today with my own entries").click();
      await expect(title(page)).toHaveValue("Plan today with my own entries");
      await link(page, "Plan my day").click();
      await expect(title(page)).toHaveValue("Plan my day");

      await page.reload();
      await ready(page);
      await expect(welcome(page)).toHaveCount(0);
      await expect(page.getByRole("treeitem", { name: "Plan my day", exact: true })).toHaveCount(1);
    } finally {
      await close();
    }
  }
});

test("Erste Aufgabe später aus der Suche: dieselbe Seite mit eigenen Änderungen, offline und ohne fremde Adresse", async ({ playwright, browserName, baseURL }) => {
  const { page, close } = await fresh(playwright, browserName, baseURL!);
  try {
    const foreign: string[] = [];
    page.on("request", (r) => {
      const url = new URL(r.url());
      if (url.protocol.startsWith("http") && url.hostname !== new URL(baseURL!).hostname) foreign.push(url.origin);
    });
    await toStart(page);
    await toGoals(page);
    await welcome(page).getByRole("button", { name: GOALS[1] }).click();
    await expect(title(page)).toHaveValue("Tasks from a note");
    await title(page).fill("My call notes");
    await expect(page.getByRole("treeitem", { name: "My call notes", exact: true })).toHaveCount(1);

    await page.context().setOffline(true);
    // Ein anderes Ziel entsteht auch ohne Netz …
    await fromSearch(page, "Prepare a decision (example)");
    await expect(title(page)).toHaveValue("Prepare a decision");
    // … und das schon begonnene geht wieder auf, statt ein zweites Mal zu entstehen.
    await fromSearch(page, "Turn a note into tasks (example)");
    await expect(title(page)).toHaveValue("My call notes");
    await expect(page.getByRole("treeitem", { name: "My call notes", exact: true })).toHaveCount(1);
    await expect(page.getByRole("treeitem", { name: "Tasks from a note", exact: true })).toHaveCount(0);
    await page.context().setOffline(false);
    expect(foreign).toEqual([]);
  } finally {
    await close();
  }
});

test("Erste Aufgabe: drei Wege und Ziele passen bei 900 × 600 und am Telefon, nichts gekürzt", async ({ playwright, browserName, baseURL }) => {
  const { page, close } = await fresh(playwright, browserName, baseURL!);
  try {
    await page.setViewportSize({ width: 900, height: 600 });
    await toStart(page);
    for (const name of [/Import from Notion/, /Start empty/, FIRST_TASK, /^Tasks$/, /^Wiki$/]) {
      await expect(welcome(page).getByRole("button", { name }), String(name)).toBeInViewport({ ratio: 1 });
    }
    for (const [width, height] of [[900, 600], [402, 874], [375, 667]] as const) {
      const size = `${width} × ${height}`;
      await page.setViewportSize({ width, height });
      expect(await fitsWidth(page), `${size}: Wahl`).toBe(true);
      await toGoals(page);
      expect(await fitsWidth(page), `${size}: Ziele`).toBe(true);
      for (const name of [...GOALS, /^Back$/]) {
        const button = welcome(page).getByRole("button", { name });
        await expect(button, `${size}: ${name}`).toBeInViewport({ ratio: 1 });
        if (width < 600) expect((await button.boundingBox())!.height, `${size}: ${name}`).toBeGreaterThanOrEqual(MIN_TAP);
      }
      const clipped = await welcome(page).locator(".welcome-choice strong, .welcome-choice .t-desc").evaluateAll((els) => els.filter((e) => e.scrollWidth > e.clientWidth + 1).length);
      expect(clipped, size).toBe(0);
      if (browserName === "chromium") await page.screenshot({ path: `${SHOTS}first-goal-goals-${width}.png` });
      await welcome(page).getByRole("button", { name: "Back", exact: true }).click();
      await expect(step(page)).toHaveAttribute("data-step", "start");
    }
  } finally {
    await close();
  }
});
