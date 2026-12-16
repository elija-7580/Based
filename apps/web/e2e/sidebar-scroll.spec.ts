import { expect, test, type Page } from "@playwright/test";

// BSD-398: Die Seitenleiste springt beim Auf- und Zuklappen nicht – vorher rollte sie zur aktiven Seite, sobald sich
// deren Zeilennummer verschob (Aufklappen oberhalb). Die angeklickte Zeile bleibt unter der Maus.

type Client = { command: (c: Record<string, unknown>) => Promise<unknown> };
const command = (page: Page, c: Record<string, unknown>) =>
  page.evaluate((cmd) => (globalThis as unknown as { __based: { client: Client } }).__based.client.command(cmd), c);

test("@smoke Aufklappen oberhalb der aktiven Seite: Liste bleibt stehen, Zeile bleibt unter der Maus", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/");
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  // Eine Seite oben mit Unterseiten, darunter viele Seiten
  const parent = (await command(page, { op: "createPage", title: "AAA parent" })) as string;
  for (let i = 1; i <= 5; i++) await command(page, { op: "createPage", title: `Child ${i}`, parent });
  await command(page, { op: "seed", count: 300, prefix: "Seed" });
  const tree = page.getByRole("tree", { name: "Pages" });
  // Aktive Seite weit unten öffnen (die Liste rollt dorthin)
  const last = page.getByRole("treeitem").filter({ hasText: /^Seed/ }).last();
  await tree.evaluate((el) => { el.scrollTop = el.scrollHeight; });
  await last.click();
  await expect(last).toHaveAttribute("aria-selected", "true");
  // Nach oben rollen, die Elternseite aufklappen
  await tree.evaluate((el) => { el.scrollTop = 0; });
  await expect.poll(() => tree.evaluate((el) => el.scrollTop)).toBe(0);
  const row = page.getByRole("treeitem", { name: "AAA parent" });
  await expect(row).toBeVisible();
  // Die Zeile kann im Vorrat der virtuellen Liste liegen. Erst den Knopf in Sicht bringen,
  // damit Playwright beim Klick nicht selbst scrollt und die Messung verfälscht.
  const expand = row.getByRole("button", { name: "Expand" });
  await expand.scrollIntoViewIfNeeded();
  await expect(expand).toBeInViewport({ ratio: 1 });
  const before = (await row.boundingBox())!;
  const top0 = await tree.evaluate((el) => el.scrollTop);
  // Beide Klicks am selben Bildschirm-Punkt. Ein weiterer Locator-Klick könnte das Element
  // erneut in die Mitte scrollen und eine Verschiebung der Zeile unter dem Zeiger verdecken.
  const button = (await expand.boundingBox())!;
  const point = { x: button.x + button.width / 2, y: button.y + button.height / 2 };
  await page.mouse.click(point.x, point.y);
  await expect(row).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByRole("treeitem", { name: "Child 1" })).toBeVisible();
  await page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
  expect(await tree.evaluate((el) => el.scrollTop)).toBe(top0);
  expect(Math.abs((await row.boundingBox())!.y - before.y)).toBeLessThanOrEqual(1);
  // Zuklappen ebenso
  const collapse = row.getByRole("button", { name: "Collapse" });
  await expect(collapse).toBeInViewport({ ratio: 1 });
  expect(await collapse.evaluate((el, p) => el.contains(document.elementFromPoint(p.x, p.y)), point)).toBe(true);
  await page.mouse.click(point.x, point.y);
  await expect(row).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByRole("treeitem", { name: "Child 1" })).toHaveCount(0);
  await page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
  expect(await tree.evaluate((el) => el.scrollTop)).toBe(top0);
  expect(Math.abs((await row.boundingBox())!.y - before.y)).toBeLessThanOrEqual(1);
  expect(await expand.evaluate((el, p) => el.contains(document.elementFromPoint(p.x, p.y)), point)).toBe(true);
});
