// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// #841 und #850: Antwortblöcke (`based_v1`) im Chat. Sortierte Zeilen gleiten an ihren Platz, das Formular führt zum
// ersten Fehler und behält nach dem Senden den Fokus.
// Fotos (BASED_SCREENSHOTS=1, Chromium): test-results/screens/web-answer-block-<teil>-<breite>-<theme>.png.
import { expect, test, type Page } from "@playwright/test";

type Hooks = {
  __based: { client: { agents<T>(action: unknown): Promise<T> } };
  __basedChat: { useScript(steps: unknown, delay: number): void };
  __basedTasks: { useRunScript(steps: unknown[], delay?: number): void };
};

const fence = (body: string) => "```based_v1\n" + body + "\n```";
const table = fence("Table | Open projects\nSource | Project list\nProject | Days left | Owner\nHarbor | 12 | Ann\nGarden | 3 | Ben\nLibrary | 21 | Cleo\nStation | 7 | Dana");
const bars = fence("Bars | Planned work | hours\nSource | Project list\nHarbor | 18\nGarden | 6\nLibrary | 27");
const form = fence("Form | Next step\nSource | Project list\ntext | Project\nnumber | Hours\ndate | Due\nsingle | Priority | Low | High\nmultiple | Teams | Design | Engineering");

async function answer(page: Page, text: string) {
  await page.goto("/#chat");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await page.waitForFunction(() => "__basedChat" in globalThis);
  await page.evaluate((t) => (globalThis as unknown as Hooks).__basedChat.useScript([{ text: t }], 0), text);
  const input = page.getByTestId("chat-page").getByLabel("Ask Based", { exact: true });
  await input.fill("Which projects are waiting for me?");
  await input.press("Enter");
  await expect(page.getByTestId("assistant-message")).toHaveAttribute("data-done", "");
}

const names = (page: Page) => page.getByRole("table", { name: "Open projects" }).locator("tbody tr td:first-child");

/** Sortieren und im nächsten Bild lesen, was sich bewegt. Die Bewegungen stehen danach bei `at` Millisekunden still. */
const sortAndHold = (page: Page, at: number) => page.evaluate(async (time) => {
  const rows = () => [...document.querySelectorAll<HTMLElement>(".answer-block tbody tr")];
  const tops = () => Object.fromEntries(rows().map((row) => [row.cells[0]!.textContent!, row.getBoundingClientRect().top]));
  const before = tops();
  document.querySelector<HTMLButtonElement>('.answer-block button[aria-label="Sort by Days left"]')!.click();
  await new Promise<void>((next) => requestAnimationFrame(() => next()));
  const moves = rows().flatMap((row) => row.getAnimations());
  for (const move of moves) { move.pause(); move.currentTime = 0; }
  const start = tops();
  const timing = moves.map((move) => move.effect!.getTiming()).map(({ duration, easing }) => ({ duration, easing: String(easing).replace(/\s/g, "") }));
  for (const move of moves) move.currentTime = time;
  return { before, start, timing };
}, at);

test("sorted rows glide from where they stand, and a second click continues from there", async ({ page }) => {
  await answer(page, table);
  await expect(names(page)).toHaveText(["Harbor", "Garden", "Library", "Station"]);

  const first = await sortAndHold(page, 60);
  await expect(names(page)).toHaveText(["Garden", "Station", "Harbor", "Library"]);
  expect(first.timing.length).toBeGreaterThan(0);
  for (const timing of first.timing) expect(timing).toEqual({ duration: 180, easing: "cubic-bezier(0.2,0,0,1)" });
  for (const [name, top] of Object.entries(first.before)) expect(Math.abs(first.start[name]! - top), name).toBeLessThan(1);

  // Mitten in der Bewegung umkehren: Jede Zeile läuft von dort weiter, wo sie gerade steht.
  const second = await sortAndHold(page, 180);
  await expect(names(page)).toHaveText(["Library", "Harbor", "Station", "Garden"]);
  for (const [name, top] of Object.entries(second.before)) expect(Math.abs(second.start[name]! - top), name).toBeLessThan(1);
  await expect(page.getByRole("columnheader", { name: "Sort by Days left" })).toHaveAttribute("aria-sort", "descending");
});

test.describe("reduced motion", () => {
  test.use({ reducedMotion: "reduce" });

  test("sorted rows stand at their place at once", async ({ page }) => {
    await answer(page, table);
    const sorted = await sortAndHold(page, 0);
    expect(sorted.timing).toEqual([]);
    await expect(names(page)).toHaveText(["Garden", "Station", "Harbor", "Library"]);
  });
});

test("sorting by keyboard keeps the focus and the column widths", async ({ page }) => {
  await answer(page, table);
  const header = page.getByRole("button", { name: "Sort by Days left", exact: true });
  const lefts = () => page.locator(".answer-block th").evaluateAll((cells) => cells.map((cell) => Math.round(cell.getBoundingClientRect().left)));
  await header.focus();
  const before = await lefts();
  await page.keyboard.press("Enter");
  await expect(names(page)).toHaveText(["Garden", "Station", "Harbor", "Library"]);
  await expect(header).toBeFocused();
  expect(await lefts()).toEqual(before);
});

test("a project form leads to the first mistake, sends once and keeps the focus", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.addInitScript(() => localStorage.setItem("based.ai", "true"));
  await page.goto("/#home");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await page.waitForFunction(() => "__basedTasks" in globalThis);
  const id = await page.evaluate(async (text) => {
    const { __based, __basedTasks } = globalThis as unknown as Hooks;
    __basedTasks.useRunScript([{ text }]);
    return (await __based.client.agents<{ id: string }>({ op: "createProject", name: "Harbor", createLead: true })).id;
  }, form);
  await page.goto("/#chat-project/" + id);
  const composer = page.locator(".project-chat textarea.composer-input");
  await composer.fill("What do you need to know?");
  await composer.press("Enter");

  const block = page.getByTestId("project-thread").getByRole("region", { name: "Next step" });
  const send = block.getByRole("button", { name: "Send reply" });
  await expect(block).toContainText("Reply to Project · Harbor", { timeout: 20_000 });
  await send.click();
  const project = block.getByRole("textbox", { name: "Project" });
  await expect(project).toBeFocused();
  await expect(project).toHaveAttribute("aria-invalid", "true");
  await expect(project).toHaveAccessibleDescription(/A response is required\./);

  await project.fill("Harbor");
  await block.getByRole("textbox", { name: "Hours" }).fill("12.5");
  const due = block.getByRole("textbox", { name: "Due" });
  await due.fill("2027-02-29");
  await send.click();
  await expect(due).toBeFocused();
  await expect(due).toHaveAccessibleDescription(/Enter a valid date in YYYY-MM-DD format\./);
  await due.fill("2027-03-01");

  // Eine Auswahl hat kein Textfeld: Der Fehler steht an der Gruppe, der Fokus auf ihrem Knopf.
  await send.click();
  const priority = block.getByRole("group", { name: "Priority" });
  await expect(priority.getByRole("button")).toBeFocused();
  await expect(priority).toHaveAccessibleDescription("A response is required.");
  await priority.getByRole("button").press("Enter");
  await page.getByRole("menuitem", { name: "High" }).click();
  await block.getByRole("checkbox", { name: "Design" }).click();

  const message = "Next step\nProject: Harbor\nHours: 12.5\nDue: 2027-03-01\nPriority: High\nTeams: Design";
  await expect(block.locator(".answer-block-preview")).toHaveText(message);
  await page.evaluate(() => (globalThis as unknown as Hooks).__basedTasks.useRunScript([{ text: "Noted for Monday." }]));
  await send.focus();
  await page.keyboard.press("Enter");
  const answered = block.getByRole("status");
  await expect(answered).toHaveText("Answered");
  await expect(answered).toBeFocused();
  await expect(send).toHaveCount(0);
  await expect(page.getByTestId("project-thread")).toContainText("Noted for Monday.", { timeout: 20_000 });

  type Run = { data: { projectID?: string; instructions?: string } };
  const { runs } = await page.evaluate(() => (globalThis as unknown as Hooks).__based.client.agents<{ runs: Run[] }>({ op: "snapshot" }));
  expect(runs.filter((run) => run.data.projectID === id && run.data.instructions === message)).toHaveLength(1);
});

for (const [width, height] of [[1280, 820], [390, 844]] as const) {
  for (const theme of ["light", "dark"]) {
    test(`answer block layout ${width} ${theme}`, async ({ page, browserName }) => {
      await page.setViewportSize({ width, height });
      await page.addInitScript((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
      await answer(page, ["Four projects are open.", table, bars, form].join("\n\n"));
      const blocks = page.locator(".answer-block");
      await expect(blocks).toHaveCount(3);
      const shot = async (part: string, at: number) => {
        if (browserName !== "chromium" || process.env.BASED_SCREENSHOTS !== "1") return;
        await blocks.nth(at).screenshot({ path: `test-results/screens/web-answer-block-${part}-${width}-${theme}.png`, animations: "disabled" });
      };
      await page.getByRole("button", { name: "Sort by Days left", exact: true }).click();
      await shot("table", 0);
      await shot("bars", 1);
      await page.getByRole("button", { name: "Copy reply" }).click();
      await expect(blocks.nth(2)).toContainText("A response is required.");
      await shot("form", 2);
      // Nur die Tabelle darf in sich rollen, nie die Karte oder die Seite.
      for (const block of await blocks.all()) expect(await block.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    });
  }
}
