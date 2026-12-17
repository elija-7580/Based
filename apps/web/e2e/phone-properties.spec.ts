// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test, type Page } from "@playwright/test";
import { fileURLToPath } from "node:url";

const screens = fileURLToPath(new URL("../../../docs/design/screens", import.meta.url));
test.use({ hasTouch: true, isMobile: true });

async function books(page: Page, theme: string) {
  await page.addInitScript(theme => localStorage.setItem("based.appearance", JSON.stringify({ theme })), theme);
  await page.goto("/#home");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await page.evaluate(async () => {
    interface Store {
      databases: Map<string, { id: string }>;
      blocks: Map<string, { props: { databaseID: string } }>;
      children(parent: string): string[];
      transact(name: string, f: (tx: { put(data: unknown): void }) => void): void;
    }
    const { client, history } = (globalThis as unknown as { __based: {
      client: { command(c: unknown): Promise<string>; openPage(id: string): Promise<{ store: Store }> };
      history: { navigate(r: unknown): void };
    } }).__based;
    const id = await client.command({ op: "createDatabase", rows: 48, title: "Leseliste" });
    const { store } = await client.openPage(id);
    const db = store.databases.get(store.blocks.get(id)!.props.databaseID)!;
    const rows = store.children("d:" + db.id);
    const properties = [
      { id: "title", name: "Name", type: "title" },
      { id: "kind", name: "Genre", type: "select", options: [{ id: "a", name: "Roman", color: "blue" }, { id: "b", name: "Sachbuch", color: "yellow" }] },
      { id: "link", name: "Fortsetzung", type: "relation", relation: { databaseID: db.id } },
      { id: "date", name: "Termin", type: "date" },
      ...Array.from({ length: 6 }, (_, i) => ({ id: "t" + i, name: "Notiz " + i, type: "text" })),
    ];
    store.transact("Bücher", tx => {
      tx.put({ kind: "database", data: { ...db, properties } });
      rows.forEach((r, i) => tx.put({ kind: "block", data: { ...store.blocks.get(r), text: ["Die Verwandlung", "Der Prozess", "Das Schloss"][i] ?? "Buch " + i } }));
    });
    history.navigate({ name: "page", id });
  });
}

async function keyboard(page: Page, open: boolean) {
  await page.evaluate(open => {
    const vp = window.visualViewport!;
    Object.defineProperties(vp, {
      height: { configurable: true, value: open ? Math.round(innerHeight * 0.54) : innerHeight },
      offsetTop: { configurable: true, value: open ? 32 : 0 },
    });
    vp.dispatchEvent(new Event("resize"));
  }, open);
  await expect.poll(() => page.evaluate(() => document.documentElement.hasAttribute("data-phone-typing"))).toBe(open);
}

for (const [width, height] of [[320, 640], [390, 844], [430, 932], [844, 390], [932, 430]] as const) {
  for (const theme of ["light", "dark"] as const) {
    test(`Zeilenseite, Auswahl und Relation per Touch · ${width} · ${theme}`, async ({ page }, info) => {
      await page.setViewportSize({ width, height });
      await page.emulateMedia({ colorScheme: theme });
      await books(page, theme);
      const shot = async (name: string) => {
        if (process.env.BASED_SCREENSHOTS === "1" && width === 390 && theme === "light" && info.project.name === "chromium") {
          await page.screenshot({ path: `${screens}/phone-P2-${name}-after.png` });
        }
      };
      const row = page.locator(".dbui-cell.title", { hasText: "Die Verwandlung" });
      await row.tap();
      const detail = page.locator("dialog:has(.row-peek-body)");
      await expect(detail.getByLabel("Row title")).toHaveValue("Die Verwandlung");
      await expect.poll(() => detail.evaluate(el => Math.round(el.getBoundingClientRect().width))).toBe(width);
      await expect.poll(() => detail.evaluate(el => Math.round(el.getBoundingClientRect().left))).toBe(0);
      await expect(detail.locator("h2").first()).toHaveText("Leseliste");
      await expect(detail.getByLabel("Row title")).not.toBeFocused();
      const props = detail.getByRole("list", { name: "Properties" });
      const genre = props.getByRole("button", { name: "Edit Genre" });
      const relation = props.getByRole("button", { name: "Edit Fortsetzung" });
      await expect.poll(() => genre.evaluate(el => el.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44);
      await shot("detail");
      for (const [field, option] of [[genre, "Roman"], [relation, "Der Prozess"]] as const) {
        await field.tap();
        const sheet = page.locator(".dbui-popover").filter({ has: page.getByRole("listbox") });
        const choice = sheet.getByRole("option", { name: option, exact: true });
        await expect(choice).toBeVisible();
        await expect(sheet.locator("input").first()).toBeFocused();
        for (const open of [false, true, false]) {
          await keyboard(page, open);
          await expect.poll(() => sheet.evaluate(el => {
            const box = el.getBoundingClientRect(), vp = visualViewport!;
            const gap = vp.height + vp.offsetTop - box.bottom;
            return box.top >= vp.offsetTop + 44 && gap >= -1 && gap <= 24 && box.left >= 0 && box.right <= innerWidth && el.scrollWidth <= el.clientWidth + 1;
          })).toBe(true);
          await choice.scrollIntoViewIfNeeded();
          await expect(choice).toBeInViewport();
          expect((await choice.boundingBox())!.height).toBeGreaterThanOrEqual(44);
        }
        if (field === genre) await shot("options");
        if (theme === "dark") await keyboard(page, true);
        await choice.tap();
        await keyboard(page, false);
        await expect(field).toContainText(option);
      }
      await detail.getByRole("heading", { name: "Leseliste" }).tap();
      await expect(page.locator(".dbui-relation-editor")).toBeHidden();
      await detail.getByRole("button", { name: "Close", exact: true }).tap();
      await expect(detail).toBeHidden();
      await row.tap();
      await expect(genre).toContainText("Roman");
      await expect(relation).toContainText("Der Prozess");
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    });
  }
}
