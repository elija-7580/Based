// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test, type Page } from "@playwright/test";

test.use({ hasTouch: true, isMobile: true });

async function seed(page: Page) {
  await page.goto("/#home");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await page.evaluate(async () => {
    interface Store {
      blocks: Map<string, { props?: { databaseID?: string } }>;
      children(parent: string): string[];
      transact(name: string, edit: (tx: { put(record: unknown): void }) => void): void;
    }
    interface Client {
      command(cmd: unknown): Promise<string>;
      openPage(id: string): Promise<{ store: Store; close(): void }>;
      settled(): Promise<void>;
    }
    const { client } = (globalThis as unknown as { __based: { client: Client } }).__based;
    const db = await client.command({ op: "createDatabase", rows: 80, title: "Bücher" });
    const table = await client.openPage(db);
    const key = table.store.blocks.get(db)!.props!.databaseID!;
    const row = table.store.blocks.get(table.store.children("d:" + key)[0]!)!;
    table.store.transact("Title", tx => tx.put({ kind: "block", data: { ...row, text: "Mondlicht" } }));
    table.close();
    const id = await client.command({ op: "createPage", title: "Reiseplanung" });
    const note = await client.openPage(id);
    note.store.transact("Text", tx => {
      for (let i = 0; i < 64; i++) tx.put({ kind: "block", data: {
        id: crypto.randomUUID(), type: "text", parent: "b:" + id, sk: "b" + String(i).padStart(2, "0"),
        text: "Tag " + i + " am Meer. " + (i === 13 ? "W".repeat(200) : "Beginne mit einem langen Spaziergang."),
        createdAt: 123, updatedAt: 123,
      } });
    });
    note.close();
    await client.settled();
  });
}

async function keyboard(page: Page, shown: boolean, fraction = .54) {
  await page.evaluate(([open, scale]) => {
    const height = open ? Math.round(innerHeight * scale) : innerHeight;
    Object.defineProperties(visualViewport, {
      height: { configurable: true, value: height },
      offsetTop: { configurable: true, value: open ? 32 : 0 },
    });
    visualViewport!.dispatchEvent(new Event("resize"));
  }, [shown, fraction] as const);
  await expect.poll(() => page.evaluate(() => document.documentElement.hasAttribute("data-phone-typing"))).toBe(shown);
}

/** Frage zur offenen Seite, ohne sie zu rollen (siehe `find`). */
async function askHere(page: Page) {
  const box = (await page.getByTestId("topbar-ai").boundingBox())!;
  await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
}

async function find(page: Page, title: string, shot?: string) {
  // Locator.tap scrolls the sticky header toward the viewport centre before dispatch.
  // Touch the visible button in place and verify it has not moved the reading position.
  const panel = page.locator(".panel").first();
  const before = await panel.evaluate(n => n.scrollTop);
  const search = page.getByTestId("phone-search");
  await expect(search).toBeInViewport({ ratio: 1 });
  const box = (await search.boundingBox())!;
  await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
  await expect.poll(() => panel.evaluate(n => n.scrollTop)).toBe(before);
  const input = page.getByRole("combobox", { name: "Search pages" });
  await expect(input).toBeFocused();
  await input.fill(title);
  const hit = page.getByRole("option", { name: new RegExp("^" + title) }).first();
  await expect(hit).toBeVisible();
  await expect(input).toBeInViewport({ ratio: 1 });
  await keyboard(page, true, title === "Mondlicht" && page.viewportSize()!.height < 500 ? .40 : .54);
  await expect.poll(() => hit.evaluate(el => {
    const view = visualViewport!;
    const field = document.querySelector(".qf-field input")!.getBoundingClientRect();
    const box = el.getBoundingClientRect();
    const list = el.parentElement!.getBoundingClientRect();
    return field.top >= view.offsetTop && field.height >= 44 && box.height >= 44 &&
      box.top >= list.top && box.bottom <= Math.min(list.bottom, view.offsetTop + view.height) + 1 &&
      box.left >= 0 && box.right <= innerWidth;
  })).toBe(true);
  if (shot) await page.screenshot({ path: shot });
  await hit.tap();
  await keyboard(page, false);
  await expect(page.getByLabel("Page title", { exact: true })).toHaveValue(title);
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
}

// Playwright has tap but no cross-engine touch drag. Exercise the same DOM events in both.
async function swipe(page: Page, x: number, dx: number, dy: number, from?: string, multi = false) {
  await page.evaluate(({ x, dx, dy, from, multi }) => {
    const y = innerHeight / 2;
    const target = (from ? document.querySelector(from) : document.elementFromPoint(x, y))!;
    for (const [type, f] of [["touchstart", 0], ["touchmove", .25], ["touchmove", 1], ["touchend", 1]] as const) {
      const point = { clientX: x + dx * f, clientY: y + dy * f, identifier: 1 };
      const event = new Event(type, { bubbles: true, cancelable: true });
      target.dispatchEvent(Object.assign(event, { touches: type === "touchend" ? [] : multi ? [point, { ...point, identifier: 2 }] : [point], changedTouches: [point] }));
    }
  }, { x, dx, dy, from, multi });
}

for (const theme of ["light", "dark"] as const) {
  for (const [width, height] of [[390, 844], [430, 932], [844, 390], [932, 430], [320, 640]] as const) {
    test(`Handy · Nachschlagen und zurück zur Lesestelle · ${width}×${height} ${theme}`, async ({ page, browserName }) => {
      test.setTimeout(60_000);
      await page.setViewportSize({ width, height });
      await page.addInitScript(t => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
      await seed(page);
      const shots = process.env.BASED_SCREENSHOTS === "1" && browserName === "chromium";
      const base = "test-results/screens/phone-P1-";
      await find(page, "Reiseplanung", shots && width === 844 && theme === "dark" ? base + "find-after.png" : undefined);
      const panel = page.locator(".panel");
      const body = page.locator(".bx2-field").first();
      await expect(body).toBeVisible();
      expect(await body.evaluate(el => parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(16);
      const word = page.locator(".bx2-field").filter({ hasText: "W".repeat(200) });
      await expect(word).toBeAttached();
      expect(await word.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
      const offset = () => panel.evaluate(n => n.scrollTop);
      for (const back of ["button", "edge", "browser"]) {
        const top = back === "button" ? 700 : back === "edge" ? 920 : 1140;
        await panel.evaluate((n, y) => n.scrollTop = y, top);
        await expect.poll(offset).toBe(top);
        await find(page, "Mondlicht");
        if (back === "button") await page.getByRole("button", { name: "Back", exact: true }).tap();
        if (back === "edge") {
          await swipe(page, 8, 5, 100);
          await swipe(page, 90, 120, 0);
          await swipe(page, 8, 120, 0, ".title-input");
          await swipe(page, 8, 120, 0, undefined, true);
          await askHere(page);
          await expect(page.getByTestId("phone-ask-sheet")).toBeVisible();
          await swipe(page, 8, 120, 0, "[data-testid=phone-ask-sheet]");
          await swipe(page, 8, 120, 0, ".panel");
          await page.getByRole("button", { name: "Close", exact: true }).tap();
          await expect(page.getByLabel("Page title", { exact: true })).toHaveValue("Mondlicht");
          await swipe(page, 8, 120, 2);
        }
        if (back === "browser") await page.goBack();
        await expect(page.getByLabel("Page title", { exact: true })).toHaveValue("Reiseplanung");
        await expect.poll(offset).toBe(top);
        if (shots && width === 390 && theme === "light" && back === "button") await page.screenshot({ path: base + "back-after.png" });
      }

      // Vary the return path for the nested scroller across the same matrix.
      await find(page, "Bücher");
      // Am Handy steht die Tabelle als Liste; als Tabelle merkt sie sich beide Richtungen.
      const pill = page.getByTestId("view-pill").getByRole("button", { name: /^View:/ });
      if (width >= 390) {
        // Ansicht und Werkzeuge stehen in einer Zeile (vorher brach „Calendar“ oder „Timeline“ in eine zweite um).
        const [view, tools] = await Promise.all([pill.boundingBox(), page.locator(".dbui-actions").boundingBox()]);
        expect(Math.abs(view!.y + view!.height / 2 - tools!.y - tools!.height / 2)).toBeLessThanOrEqual(2);
      }
      await pill.tap();
      await page.getByRole("menuitem", { name: "Show as table" }).tap();
      const table = page.getByTestId("table-scroll");
      await expect(table).toBeVisible();
      const left = await table.evaluate(n => Math.min(65, n.scrollWidth - n.clientWidth));
      if (width <= 430) expect(left).toBe(65);
      const position = () => table.evaluate(n => [n.scrollTop, n.scrollLeft]);
      await table.evaluate((n, x) => n.scrollTo(x, 480), left);
      await expect.poll(position).toEqual([480, left]);
      await find(page, "Mondlicht");
      if (width === 390) await page.goBack();
      else if (width === 430 || width === 844) await swipe(page, 8, 120, 2);
      else await page.getByRole("button", { name: "Back", exact: true }).tap();
      await expect(page.getByLabel("Page title", { exact: true })).toHaveValue("Bücher");
      await expect.poll(position).toEqual([480, left]);
    });
  }
}

test("Handy · lesbare Suche über Text bei doppelter Schriftgröße", async ({ page, browserName }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await seed(page);
  await find(page, "Reiseplanung");
  await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
  const title = page.getByLabel("Page title", { exact: true });
  await expect.poll(() => title.evaluate(el => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1);
  await page.getByTestId("phone-search").tap();
  const input = page.getByRole("combobox", { name: "Search pages" });
  await input.fill("Sonnenaufgang");
  await expect(page.getByTestId("qf-none")).toBeVisible();
  const dialog = page.getByRole("dialog", { name: "Quick Find" });
  // WebKit's glass material is translucent when backdrop blur is unavailable.
  expect(await dialog.evaluate(el => getComputedStyle(el).backgroundColor)).toMatch(/^rgb\(/);
  await expect(input).toBeFocused();
  // Auf dem Mac nimmt WebKit Knöpfe mit Option+Tab in die Tastaturnavigation auf.
  const tab = process.platform === "darwin" && browserName === "webkit" ? "Alt+Tab" : "Tab";
  await page.keyboard.press(tab);
  await expect(dialog.getByRole("button", { name: "Close search" })).toBeFocused();
  await page.keyboard.press(tab);
  await expect(dialog.getByRole("combobox", { name: "Content type" })).toBeFocused();
  await page.keyboard.press(tab);
  await expect(dialog.getByRole("button", { name: "Title only" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect.poll(() => page.locator(".panel").evaluate(n => n.scrollTop)).toBe(0);
});

test("Pull to search respects the editor, scroll position, other gestures and overlays", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await seed(page);
  const field = page.getByRole("combobox", { name: "Search pages" });
  const pull = (selector: string) => swipe(page, 155, 3, 100, selector);
  await swipe(page, 155, 0, 48, ".home");
  await swipe(page, 155, 99, 100, ".home");
  await swipe(page, 155, 0, 100, ".home", true);
  await expect(field).toHaveCount(0);
  await pull(".home");
  await expect(field).toBeFocused();
  await field.fill("Reiseplanung");
  await page.getByRole("option", { name: /^Reiseplanung/ }).first().tap();
  const editor = page.locator(".bx2-field").first();
  await expect(editor).toBeVisible();
  await pull(".title-input");
  await pull(".bx2-field");
  await expect(field).toHaveCount(0);
  const panel = page.locator(".panel").first();
  await panel.evaluate(n => n.scrollTop = 450);
  await expect.poll(() => panel.evaluate(n => n.scrollTop)).toBe(450);
  await pull(".panel");
  await expect(field).toHaveCount(0);
  await askHere(page);
  await expect(page.getByTestId("phone-ask-sheet")).toBeVisible();
  await pull(".panel");
  await expect(field).toHaveCount(0);
  await page.getByRole("button", { name: "Close", exact: true }).tap();
  await page.getByTestId("phone-search").tap();
  await expect(field).toBeFocused();
  await page.getByRole("button", { name: "Close search" }).tap();
  await expect.poll(() => panel.evaluate(n => n.scrollTop)).toBe(450);
  await swipe(page, 138, 2, -100, ".phone-tabs .nav-row");
  await expect(field).toBeFocused();
  await page.getByRole("button", { name: "Close search" }).tap();
  await expect.poll(() => panel.evaluate(n => n.scrollTop)).toBe(450);
  await panel.evaluate(n => n.scrollTop = 0);
  await expect.poll(() => panel.evaluate(n => n.scrollTop)).toBe(0);
  await pull(".panel");
  await expect(field).toBeFocused();
});
