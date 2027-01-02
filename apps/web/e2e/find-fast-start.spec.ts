// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// ADR 0017 B2: Mit „Fast start“ zeigt ⌘K gleich die Titel und danach, was in den Seiten steht. Weder die Suche noch die
// unverlinkten Erwähnungen holen dafür den ganzen Workspace in den Speicher.
import { expect, test, type Page } from "@playwright/test";
import { expectEditable, focusEditorEnd } from "./editor-helpers.js";
import { reviewShots } from "./reviewShots.js";

type Info = { partial: boolean; loadedBlocks: number; totalBlocks: number; fullLoads: string[] };
type Client = { command(c: object): Promise<unknown>; settled(): Promise<void>; warmSearch(): Promise<boolean>; search(...a: unknown[]): Promise<unknown> };
type Hooks = { __based: { client: Client }; finishSearch: () => void };

const command = <T>(page: Page, c: object) => page.evaluate((cmd) => (globalThis as unknown as Hooks).__based.client.command(cmd), c) as Promise<T>;
const ready = (page: Page) => expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");

test("Fast start: ⌘K zeigt erst die Titel, dann den Seitentext, und Erwähnungen gibt es auch", async ({ page, browserName }) => {
  test.skip(browserName === "webkit", "WebKit hat im flüchtigen Testprofil kein OPFS (kein Workspace im Browser)");
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.addInitScript(() => localStorage.setItem("based.lazyStore", "true"));
  await page.goto("/");
  await ready(page);
  for (const title of ["Vienna trip", "Vienna restaurants", "Packing list"]) await command(page, { op: "createPage", title });
  const notes = await command<string>(page, { op: "createPage", title: "Weekly notes" });
  await page.goto(`/#page-${notes}`);
  await expectEditable(page);
  await focusEditorEnd(page);
  await page.keyboard.type("We booked the Vienna trip for May.");
  await page.waitForTimeout(800);
  await page.evaluate(() => (globalThis as unknown as Hooks).__based.client.settled());
  await page.goto("/#home");
  await page.reload();
  await ready(page);
  expect(await command<Info>(page, { op: "storeInfo" })).toMatchObject({ partial: true, fullLoads: [] });

  // In dieser kleinen Datei wäre der Seitentext sofort da: hier wartet er, bis der Test ihn freigibt.
  await page.evaluate(() => {
    const hooks = globalThis as unknown as Hooks, { client } = hooks.__based;
    const search = client.search.bind(client), held = new Promise<void>((done) => { hooks.finishSearch = done; });
    client.warmSearch = () => Promise.resolve(true);
    client.search = async (...args) => {
      if (args[0] && !(args[2] as { early?: boolean }).early) await held;
      return search(...args);
    };
  });
  await page.keyboard.press("ControlOrMeta+k");
  const dialog = page.getByRole("dialog", { name: "Quick Find" });
  const options = dialog.getByRole("listbox", { name: "Results" }).getByRole("option");
  await dialog.getByRole("combobox", { name: "Search pages" }).fill("vienna");
  await expect(options).toHaveCount(2);
  await expect(options.first()).toHaveAttribute("aria-selected", "true");
  await expect(dialog.getByTestId("qf-text-late")).toHaveText("Searching page text…");
  // In einem Zug gemessen: Der Dialog kann noch in seiner Öffnungsbewegung stecken.
  const gap = await dialog.getByRole("listbox", { name: "Results" }).evaluate((list) =>
    list.querySelector("[data-testid='qf-text-late']")!.getBoundingClientRect().top - [...list.querySelectorAll("[role='option']")].at(-1)!.getBoundingClientRect().bottom);
  expect(gap, "Der Hinweis steht unter den Treffern und verschiebt keinen").toBeGreaterThanOrEqual(0);
  const chosen = await options.first().innerText();
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    await reviewShots(page, "fast-start-titles", colorScheme);
  }

  await page.evaluate(() => (globalThis as unknown as Hooks).finishSearch());
  await expect(options).toHaveCount(3);
  await expect(options.filter({ hasText: "Weekly notes" }).getByTestId("qf-snippet")).toContainText("We booked the Vienna trip");
  await expect(dialog.getByTestId("qf-text-late")).toHaveCount(0);
  await expect(options.and(page.locator("[aria-selected='true']"))).toHaveText(chosen.replace(/\s*\n\s*/g, ""), { useInnerText: false });
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    await reviewShots(page, "fast-start-complete", colorScheme);
  }

  await options.filter({ hasText: "Vienna trip" }).first().click();
  await expect(page.getByLabel("Page title")).toHaveValue("Vienna trip");
  await expect(page.getByTestId("unlinked-toggle")).toContainText("1 unlinked mention");
  const after = await command<Info>(page, { op: "storeInfo" });
  expect(after, "Suche und Erwähnungen laden nicht alles").toMatchObject({ partial: true, fullLoads: [] });
  expect(after.loadedBlocks).toBeLessThan(after.totalBlocks);
});
