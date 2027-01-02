// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// #1048: gemeinsame Schritte vom leeren Speicher zur ersten Aufgabe (first-goal*.spec.ts, first-task-measure.spec.ts).
// Eigenes Profil je Test (WebKit hat OPFS nur in einem dauerhaften Kontext), in WebKit zusätzlich eine eigene Adresse.
import { expect, test as base, type BrowserContext, type BrowserType, type Locator, type Page } from "@playwright/test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { withWorkspaceOrigin } from "./persistent-workspace.js";

export const test = base.extend({
  baseURL: async ({ baseURL, browserName }, use) => {
    if (browserName === "webkit") await withWorkspaceOrigin(baseURL!, use);
    else await use(baseURL);
  },
});

export const FIRST_TASK = /Do a first task/;
export const GOALS = [/^Plan my day/, /^Turn a note into tasks/, /^Prepare a decision/] as const;
export const DAY_PAGE = "Plan my day";
export const DAY_TASK = "Plan today with my own entries";

const DESKTOP = { width: 1280, height: 820 };
/** Hier liegt das Skript für die Läufe, damit es nach dem Neuladen und in jedem Fenster gilt, bevor ein Lauf weitergeht. */
const SCRIPT_KEY = "e2e.run-script";

export type Browsers = Record<"chromium" | "webkit" | "firefox", BrowserType>;
export interface Size { readonly width: number; readonly height: number }

/** Ein Schritt des Testadapters (ScriptStep in packages/brain). */
export type Step =
  | { text: string }
  | { tool: string; input: Record<string, unknown> }
  | { hold: true }
  | { fail: string };

export interface Run { id: string; data: { status: string; taskRowID?: string; result?: string; retryCount?: number } }

export interface Profile {
  /** Das erste Fenster, nach `restart` das neue. */
  page: Page;
  /** Ein weiteres Fenster im selben Speicher. */
  second: () => Promise<Page>;
  /** Browser zu, Browser auf, derselbe Speicher. */
  restart: () => Promise<Page>;
  close: () => Promise<void>;
}

async function launch(browser: BrowserType, dir: string, baseURL: string, viewport: Size): Promise<BrowserContext> {
  const ctx = await browser.launchPersistentContext(dir, { ...test.info().project.use.launchOptions, baseURL, viewport });
  await ctx.addInitScript((key) => {
    Object.assign(globalThis, { __basedWelcome: true });
    let hooks: unknown;
    Object.defineProperty(globalThis, "__basedTasks", {
      configurable: true,
      get: () => hooks,
      set: (value: { useRunScript: (steps: unknown[]) => void }) => {
        hooks = value;
        const script = localStorage.getItem(key);
        if (script) value.useRunScript(JSON.parse(script) as unknown[]);
      },
    });
  }, SCRIPT_KEY);
  return ctx;
}

/** Die Frage nach dem Ort der Daten, wenn sie kommt: auf diesem Gerät. */
async function answerPlace(page: Page): Promise<Page> {
  await page.addLocatorHandler(page.getByTestId("workspace-start"), async () => {
    await page.getByRole("button", { name: "Start on this device" }).click();
  });
  return page;
}

export async function fresh(playwright: Browsers, browserName: keyof Browsers, baseURL: string, viewport: Size = DESKTOP): Promise<Profile> {
  const dir = mkdtempSync(join(tmpdir(), "based-first-goal-"));
  const open = () => launch(playwright[browserName], dir, baseURL, viewport);
  const firstPage = async (c: BrowserContext) => answerPlace(c.pages()[0] ?? (await c.newPage()));
  let ctx = await open();
  const profile: Profile = {
    page: await firstPage(ctx),
    second: async () => answerPlace(await ctx.newPage()),
    restart: async () => {
      await ctx.close();
      ctx = await open();
      profile.page = await firstPage(ctx);
      return profile.page;
    },
    close: async () => { await ctx.close(); rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); },
  };
  return profile;
}

export const welcome = (page: Page): Locator => page.getByTestId("welcome");
export const step = (page: Page): Locator => page.getByTestId("tour-step");
export const title = (page: Page): Locator => page.getByLabel("Page title");
export const link = (page: Page, name: string): Locator => page.getByTestId("page-content").locator(".bx2-mention[data-page]").filter({ hasText: name });
export const inTree = (page: Page, name: string): Locator => page.getByRole("treeitem", { name, exact: true });

export async function ready(page: Page): Promise<void> {
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
}

/** Bis zur Wahl „How do you want to start?“. */
export async function toStart(page: Page): Promise<void> {
  await page.goto("/");
  await ready(page);
  await expect(step(page)).toHaveAttribute("data-step", "welcome");
  await welcome(page).getByRole("button", { name: "Skip" }).click();
  await expect(step(page)).toHaveAttribute("data-step", "start");
}

export async function toGoals(page: Page): Promise<void> {
  await welcome(page).getByRole("button", { name: FIRST_TASK }).click();
  await expect(step(page)).toHaveAttribute("data-step", "goal");
}

/** Vom leeren Speicher bis zur offenen Aufgabe „Plan today with my own entries“. Gibt deren Kennung zurück. */
export async function openDayTask(page: Page): Promise<string> {
  await toStart(page);
  await toGoals(page);
  await welcome(page).getByRole("button", { name: GOALS[0] }).click();
  await expect(title(page)).toHaveValue(DAY_PAGE);
  await link(page, DAY_TASK).click();
  await expect(title(page)).toHaveValue(DAY_TASK);
  return page.evaluate(() => location.hash.replace(/^#page-/, ""));
}

// MARK: Testadapter. Er ersetzt das Modell; alles andere (Zuweisen, Lauf, Werkzeuge, Ergebnis) ist der echte Weg.

type Hooks = Record<string, (...args: unknown[]) => unknown>;
interface Client { agents: (q: unknown) => Promise<unknown>; command: (c: unknown) => Promise<unknown> }

async function hook(page: Page, name: string, ...args: unknown[]): Promise<void> {
  await page.waitForFunction(() => (globalThis as { __basedTasks?: unknown }).__basedTasks !== undefined);
  await page.evaluate(([f, a]) => { (globalThis as unknown as { __basedTasks: Hooks }).__basedTasks[f]!(...a); }, [name, args] as const);
}

export const command = <T>(page: Page, c: Record<string, unknown>): Promise<T> =>
  page.evaluate((x) => (globalThis as unknown as { __based: { client: Client } }).__based.client.command(x), c) as Promise<T>;

const agents = <T>(page: Page, q: Record<string, unknown>): Promise<T> =>
  page.evaluate((x) => (globalThis as unknown as { __based: { client: Client } }).__based.client.agents(x), q) as Promise<T>;

/** Alle Läufe an dieser Aufgabe, auch beendete. */
export async function runsOf(page: Page, taskID: string): Promise<Run[]> {
  const runs = await agents<Run[]>(page, { op: "runs" });
  return runs.filter((r) => r.data.taskRowID?.toLowerCase() === taskID.toLowerCase());
}

/** Das Skript gilt ab dem nächsten Laden, in jedem Fenster. */
export const storeScript = (page: Page, steps: readonly Step[]): Promise<void> =>
  page.evaluate(([key, value]) => localStorage.setItem(key, value), [SCRIPT_KEY, JSON.stringify(steps)] as const);

/** Das Skript gilt ab sofort in diesem Fenster und nach dem Laden in jedem. `useRules`: für die App ist ein Modell da. */
export async function setScript(page: Page, steps: readonly Step[]): Promise<void> {
  await storeScript(page, steps);
  await hook(page, "useRunScript", steps);
  await hook(page, "useRules");
}

export const ANSWER_TEXT = "Three things fit today: the offer, one call and thirty minutes for the list.";

/** Liest die Beispielseite wirklich und antwortet mit den verlangten Zeilen. */
export const answer = (pageID: string): readonly Step[] => [
  { tool: "read_page", input: { id: pageID } },
  { text: `${ANSWER_TEXT}\n\nSource: ${DAY_PAGE}\nNo access: calendar and mail\nNext step: Replace the examples with your own entries.` },
];
