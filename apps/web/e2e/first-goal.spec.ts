// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, type Page } from "@playwright/test";
import { command, DAY_PAGE, DAY_TASK, FIRST_TASK, fresh, GOALS, inTree, link, ready, step, test, title, toGoals, toStart, welcome } from "./first-goal-flow.js";

// #1048: vom leeren Speicher zur ersten echten Aufgabe. Was in Seite und Aufgabe steht, prüft src/worker/firstGoals.test.ts;
// hier der Weg dorthin, das Wiederfinden nach dem Neuladen, die Frage zum Papierkorb und dass nichts doppelt entsteht.
// Der Schritt mit einem Agenten: first-goal-agent.spec.ts.

const SHOTS = "test-results/screens/";
const MIN_TAP = 44;

async function fromSearch(page: Page, name: string): Promise<void> {
  await page.keyboard.press("ControlOrMeta+k");
  await page.getByLabel("Search pages").fill(name);
  await page.getByTestId("qf-command").filter({ hasText: name }).click();
}

/** Über das Menü der Seitenleiste, wie von Hand. */
async function trash(page: Page, name: string): Promise<void> {
  await inTree(page, name).click({ button: "right" });
  await page.getByRole("menuitem", { name: /Move to Trash/ }).click();
  await expect(inTree(page, name)).toHaveCount(0);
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

test("Seite eines Ziels im Papierkorb: die Suche fragt, Cancel ändert nichts, Zurückholen behält die eigenen Änderungen", async ({ playwright, browserName, baseURL }) => {
  const { page, close } = await fresh(playwright, browserName, baseURL!);
  try {
    await toStart(page);
    await toGoals(page);
    await welcome(page).getByRole("button", { name: GOALS[0] }).click();
    await expect(title(page)).toHaveValue(DAY_PAGE);
    await title(page).fill("My Tuesday");
    await expect(inTree(page, "My Tuesday")).toHaveCount(1);
    await trash(page, "My Tuesday");

    const dialog = page.getByTestId("trashed-goal");
    await fromSearch(page, "Plan my day (example)");
    await expect(dialog).toContainText("“My Tuesday” is still there. Nothing has changed yet.");
    if (browserName === "chromium") await page.screenshot({ path: `${SHOTS}web-first-goal-trashed.png` });
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(inTree(page, "My Tuesday")).toHaveCount(0);
    await expect(inTree(page, DAY_PAGE)).toHaveCount(0);

    await fromSearch(page, "Plan my day (example)");
    await dialog.getByRole("button", { name: "Restore it" }).click();
    await expect(title(page)).toHaveValue("My Tuesday");
    await expect(inTree(page, "My Tuesday")).toHaveCount(1);
    await expect(inTree(page, DAY_PAGE)).toHaveCount(0);

    // Neu anfangen: eine neue Seite, die alte bleibt im Papierkorb. Danach gilt die neue, ohne weitere Frage.
    await trash(page, "My Tuesday");
    await fromSearch(page, "Plan my day (example)");
    await dialog.getByRole("button", { name: "Start a new one" }).click();
    await expect(title(page)).toHaveValue(DAY_PAGE);
    await expect(link(page, DAY_TASK)).toHaveCount(1);
    await expect(inTree(page, "My Tuesday")).toHaveCount(0);
    await fromSearch(page, "Plan my day (example)");
    await expect(title(page)).toHaveValue(DAY_PAGE);
    await expect(dialog).toHaveCount(0);
    await expect(inTree(page, DAY_PAGE)).toHaveCount(1);
  } finally {
    await close();
  }
});

test("Seite eines Ziels im Papierkorb: auch der Einstieg fragt, und Zurück lässt alles liegen", async ({ playwright, browserName, baseURL }) => {
  const { page, close } = await fresh(playwright, browserName, baseURL!);
  try {
    await toStart(page);
    // Ein anderes Gerät hatte das Ziel schon begonnen und die Seite weggeräumt, während hier der Einstieg steht.
    const made = await command<{ page: string }>(page, { op: "startGoal", goal: "day" });
    await command(page, { op: "trash", ids: [made.page] });

    await toGoals(page);
    await welcome(page).getByRole("button", { name: GOALS[0] }).click();
    await expect(step(page)).toHaveAttribute("data-step", "goal-trash");
    await expect(welcome(page)).toContainText("is still there. Nothing has changed yet.");
    if (browserName === "chromium") await page.screenshot({ path: `${SHOTS}web-first-goal-trash-step.png` });
    await welcome(page).getByRole("button", { name: "Back", exact: true }).click();
    await expect(step(page)).toHaveAttribute("data-step", "goal");
    await expect(inTree(page, DAY_PAGE)).toHaveCount(0);

    await welcome(page).getByRole("button", { name: GOALS[0] }).click();
    await welcome(page).getByRole("button", { name: /^Restore it/ }).click();
    await expect(title(page)).toHaveValue(DAY_PAGE);
    await expect(welcome(page)).toHaveCount(0);
    await expect(inTree(page, DAY_PAGE)).toHaveCount(1);
    expect(await page.evaluate(() => location.hash.toLowerCase())).toBe(`#page-${made.page.toLowerCase()}`);
  } finally {
    await close();
  }
});
