// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// ⌘K wie Alfred: lernt, was man zu einer Eingabe öffnet, findet Anfangsbuchstaben und wird beim Tippen nie leer.
import { expect, test, type Page } from "@playwright/test";

const open = async (page: Page) => {
  await page.keyboard.press("ControlOrMeta+k");
  return page.getByRole("dialog", { name: "Quick Find" });
};

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await page.evaluate(async () => {
    const { client } = (globalThis as unknown as { __based: { client: { command(c: object): Promise<unknown> } } }).__based;
    for (const title of ["Zebra", "Zebra stripes research", "Release Board Zebra"]) await client.command({ op: "createPage", title });
  });
});

test("was man zu einer Eingabe öffnet, steht beim nächsten Mal oben, auch nach dem Neuladen", async ({ page, browserName }) => {
  let dialog = await open(page);
  await dialog.getByRole("combobox", { name: "Search pages" }).fill("zeb");
  const options = dialog.getByRole("listbox", { name: "Results" }).getByRole("option");
  await expect(options).toHaveCount(3);
  await expect(options.first()).not.toContainText("Release Board");
  await options.filter({ hasText: "Release Board" }).click();
  await expect(page).toHaveURL(/#page-/);
  const url = page.url();
  await page.goto("/#home");
  // WebKit hat im flüchtigen Testprofil kein OPFS: nach dem Neuladen wären die Seiten selbst weg (siehe home.spec.ts).
  if (browserName !== "webkit") await page.reload();
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  dialog = await open(page);
  await dialog.getByRole("combobox", { name: "Search pages" }).fill("zeb");
  await expect(options.first()).toContainText("Release Board");
  // Enter sofort nach dem Tippen trifft dieselbe Seite.
  await dialog.getByRole("combobox", { name: "Search pages" }).fill("");
  await dialog.getByRole("combobox", { name: "Search pages" }).fill("zeb");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(url);
});

test("Anfangsbuchstaben finden die Seite und sind markiert", async ({ page }) => {
  const dialog = await open(page);
  await dialog.getByRole("combobox", { name: "Search pages" }).fill("rbz");
  const hit = dialog.getByRole("option", { name: /Release Board Zebra/ });
  await expect(hit).toBeVisible();
  await expect(hit.locator("mark")).toHaveText(["R", "B", "Z"]);
});

test("die Liste wird zwischen zwei Buchstaben nicht leer", async ({ page }) => {
  const dialog = await open(page);
  await page.keyboard.type("z");
  await expect(dialog.getByRole("option", { name: /Zebra/ })).toHaveCount(3);
  await page.evaluate(() => {
    const w = globalThis as unknown as { fewest: number };
    const list = document.querySelector(".quick-find [role=listbox]")!;
    w.fewest = Infinity;
    new MutationObserver(() => { w.fewest = Math.min(w.fewest, list.querySelectorAll("[role=option]").length); }).observe(list, { childList: true, subtree: true });
  });
  await page.keyboard.type("ebra", { delay: 60 });
  await expect(dialog.getByRole("option", { name: /Zebra/ })).toHaveCount(3);
  expect(await page.evaluate(() => (globalThis as unknown as { fewest: number }).fewest)).toBeGreaterThanOrEqual(3);
});
