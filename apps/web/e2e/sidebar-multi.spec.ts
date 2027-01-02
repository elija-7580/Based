import { expect, test, type Page } from "@playwright/test";

// BSD-203: Seitenleiste – Mehrfachauswahl (⇧-Klick) mit Sammelaktionen, Hover-Peek der eingeklappten Seitenleiste.

async function ready(page: Page) {
  await page.setViewportSize({ width: 1400, height: 900 });
  await page.goto("/");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
}

async function newPage(page: Page, title: string) {
  const before = await page.getByRole("treeitem", { name: "Untitled", exact: true }).count();
  await page.keyboard.press("ControlOrMeta+Alt+n");
  // Erst wenn die neue Seite offen ist (leerer Titel, neuer Eintrag in der Seitenleiste), den Titel tippen.
  await expect(page.getByRole("treeitem", { name: "Untitled", exact: true })).toHaveCount(before + 1);
  const t = page.getByLabel("Page title");
  await expect(t).toHaveValue("");
  await t.fill(title);
  await expect(page.getByRole("treeitem", { name: title })).toBeVisible();
}

test("⇧-Klick wählt mehrere Seiten; Sammelaktionen Favorit und Papierkorb", async ({ page }) => {
  await ready(page);
  await newPage(page, "Alpha");
  await newPage(page, "Beta");
  await newPage(page, "Gamma");
  const tree = page.getByRole("tree", { name: "Pages" });
  await tree.getByRole("treeitem", { name: "Alpha" }).click();
  await tree.getByRole("treeitem", { name: "Gamma" }).click({ modifiers: ["Shift"] });
  await expect(tree.locator("[data-picked]")).toHaveCount(3);

  await tree.getByRole("treeitem", { name: "Beta" }).click({ button: "right" });
  const bulk = page.getByRole("menu", { name: "Actions for 3 pages" });
  await expect(bulk).toBeVisible();
  await bulk.getByRole("menuitem", { name: "Add to Favorites" }).click();
  await expect(page.locator(".tree-row[data-row]").filter({ hasText: "Gamma" })).toHaveCount(2); // Favorit + Private

  await tree.getByRole("treeitem", { name: "Beta" }).first().click({ button: "right" });
  await page.getByRole("menu", { name: "Actions for 3 pages" }).getByRole("menuitem", { name: "Move to Trash" }).click();
  await expect(tree.getByRole("treeitem", { name: "Alpha" })).toHaveCount(0);
  await expect(tree.getByRole("treeitem", { name: "Gamma" })).toHaveCount(0);
  await page.getByRole("button", { name: /^Trash/ }).click();
  await expect(page.locator(".trash-list > li")).toHaveCount(3);
});

test("Esc und normaler Klick heben die Auswahl auf", async ({ page }) => {
  await ready(page);
  await newPage(page, "One");
  await newPage(page, "Two");
  const tree = page.getByRole("tree", { name: "Pages" });
  await tree.getByRole("treeitem", { name: "One" }).click({ modifiers: ["Shift"] });
  await expect(tree.locator("[data-picked]")).toHaveCount(2); // offene Seite „Two“ + „One“
  await page.keyboard.press("Escape");
  await expect(tree.locator("[data-picked]")).toHaveCount(0);
  await tree.getByRole("treeitem", { name: "One" }).click({ modifiers: ["Shift"] });
  await tree.getByRole("treeitem", { name: "Two" }).click();
  await expect(tree.locator("[data-picked]")).toHaveCount(0);
});

test("Eingeklappt: Zeiger auf „Show sidebar“ zeigt die Leiste des Bereichs schwebend", async ({ page }) => {
  await ready(page);
  await page.locator(".panel").click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("ControlOrMeta+Backslash");
  const sidebar = page.locator("nav.sidebar");
  const view = sidebar.locator(".sidebar-view");
  await expect(view).toBeHidden();
  // die Icon-Leiste allein löst nichts aus – nur der Knopf oben
  await page.mouse.move(400, 400);
  await page.mouse.move(28, 400, { steps: 4 });
  await expect(view).toBeHidden();
  await page.getByTestId("sidebar-show").hover();
  await expect(view).toBeVisible();
  await expect(sidebar).toHaveClass(/view-peek/);
  await page.getByRole("treeitem", { name: "Welcome to Based" }).click();
  await page.mouse.move(900, 400, { steps: 4 });
  await expect(view).toBeHidden();
  await expect(page.getByTestId("sidebar-show")).toBeVisible();
});

// BSD-626: Das Sammelmenü bleibt ganz im Fenster wie das Menü einer Seite (BSD-288) – auch für Seiten am unteren Rand
// der Seitenleiste im kleinsten Fenster.
test("Sammelmenü am unteren Rand (900 × 600) bleibt im Fenster", async ({ page }) => {
  await ready(page);
  // Alle 16 Einträge zuerst erfassen, bevor der kleine Ausschnitt den Baum virtualisiert.
  await page.setViewportSize({ width: 1400, height: 1300 });
  await page.evaluate(async () => {
    const b = (globalThis as unknown as { __based: { client: { command: (c: unknown) => Promise<string> } } }).__based;
    for (let i = 1; i <= 16; i++) await b.client.command({ op: "createPage", title: `Page ${String(i).padStart(2, "0")}` });
  });
  const tree = page.getByRole("tree", { name: "Pages" });
  const items = tree.getByRole("treeitem", { name: /^Page \d\d$/ });
  await expect(items).toHaveCount(16);
  const titles = await items.evaluateAll(rows => rows.map(row => row.getAttribute("aria-label")!));
  await page.setViewportSize({ width: 900, height: 600 });
  const last = tree.getByRole("treeitem", { name: titles[15]!, exact: true });
  const before = tree.getByRole("treeitem", { name: titles[14]!, exact: true });
  // Im kleinen Fenster bekommt die Bereichsliste erst einen Moment später ihre Zeile „More“ und der Baum wird niedriger.
  // Wer vorher ans Ende rollt, hat die letzte Zeile danach knapp unter dem Rand.
  await expect(async () => {
    await tree.evaluate(el => { el.scrollTop = el.scrollHeight; });
    await expect(last).toBeInViewport({ ratio: 0.9, timeout: 500 });
  }).toPass({ timeout: 10_000 });
  await before.scrollIntoViewIfNeeded();
  await before.click();
  await last.click({ modifiers: ["Shift"] });
  await expect(tree.locator("[data-picked]")).toHaveCount(2);
  const row = (await last.boundingBox())!;
  expect(row.y, "die Zeile liegt unten im Fenster (sonst prüft der Test nichts)").toBeGreaterThan(600 / 2);
  await last.click({ button: "right" });
  const bulk = page.getByRole("menu", { name: "Actions for 2 pages" });
  await expect(bulk).toBeVisible();
  const box = (await bulk.boundingBox())!;
  expect(box.y).toBeGreaterThanOrEqual(8);
  expect(box.y + box.height).toBeLessThanOrEqual(600 - 8 + 1);
  await expect(bulk.getByRole("menuitem", { name: "Move to Trash" })).toBeInViewport();
});

test("Zugeklappt heißt nicht mehr gewählt, und ein unverändertes Umbenennen schreibt nichts zurück", async ({ page }) => {
  await ready(page);
  const run = (c: Record<string, unknown>) => page.evaluate((x) => (globalThis as unknown as { __based: { client: { command(c: unknown): Promise<string> } } }).__based.client.command(x), c);
  const parent = await run({ op: "createPage", title: "Folder" }), child = await run({ op: "createPage", title: "Inside", parent });
  await run({ op: "createPage", title: "Beside" });
  const tree = page.getByRole("tree", { name: "Pages" }), row = (name: string) => tree.getByRole("treeitem", { name });
  await row("Folder").focus();
  await page.keyboard.press("ArrowRight");
  await expect(row("Inside")).toBeVisible();
  await row("Folder").click();
  await row("Inside").click({ modifiers: ["Shift"] });
  await expect(tree.locator("[data-picked]")).toHaveCount(2);
  await row("Folder").focus();
  await page.keyboard.press("ArrowLeft");
  await expect(row("Inside")).toHaveCount(0);
  await page.keyboard.press("ArrowRight");
  await expect(row("Inside")).toBeVisible();
  await expect(tree.locator("[data-picked]")).toHaveCount(1);

  await page.keyboard.press("Escape");
  await row("Inside").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Rename" }).click();
  await expect(tree.getByRole("textbox")).toHaveValue("Inside");
  // Währenddessen benennt ein anderes Gerät oder ein Agent sie um.
  await run({ op: "rename", id: child, title: "Renamed elsewhere" });
  await tree.getByRole("textbox").press("Enter");
  await expect(row("Renamed elsewhere")).toBeVisible();
  await expect(row("Inside")).toHaveCount(0);
});
