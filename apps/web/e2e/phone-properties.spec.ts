// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test, type Page } from "@playwright/test";
import { fileURLToPath } from "node:url";

const screens = fileURLToPath(new URL("../../../docs/design/screens", import.meta.url));
test.use({ hasTouch: true, isMobile: true });

async function books(page: Page, theme: string, center: boolean) {
  await page.addInitScript(theme => localStorage.setItem("based.appearance", JSON.stringify({ theme })), theme);
  await page.goto("/#home");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await page.evaluate(async center => {
    interface Store {
      databases: Map<string, { id: string }>;
      blocks: Map<string, { props: { databaseID: string } }>;
      views: Map<string, { blockID: string }>;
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
      { id: "done", name: "Gelesen", type: "checkbox" },
      { id: "edition", name: "Angaben zur Ausgabe", type: "select", options: [{ id: "ed", name: "Vollständige Ausgabe mit Anmerkungen", color: "blue" }] },
      ...Array.from({ length: 4 }, (_, i) => ({ id: "t" + i, name: "Notiz " + i, type: "text" })),
    ];
    store.transact("Bücher", tx => {
      tx.put({ kind: "database", data: { ...db, properties } });
      if (center) for (const v of store.views.values()) {
        if (v.blockID === id) tx.put({ kind: "view", data: { ...v, openIn: "centerPeek" } });
      }
      const date = { date: { _0: { start: 819625872, end: 829709872, includeTime: true } } };
      rows.forEach((r, i) => tx.put({ kind: "block", data: {
        ...store.blocks.get(r), text: ["Die Verwandlung", "M", "Das Schloss"][i] ?? "Buch " + i, values: { date, edition: { select: { _0: "ed" } } },
      } }));
    });
    history.navigate({ name: "page", id });
  }, center);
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

// Der Tooltip des ersten Kopfzeilen-Knopfs ging mitten im Öffnen auf; WebKit blieb dabei manchmal für immer hängen.
test("Zeilenseite: beim Öffnen bekommt kein Knopf kurz den Fokus, kein Tooltip geht auf", async ({ page }) => {
  await page.addInitScript(() => {
    const seen: string[] = [];
    (window as unknown as { __opening: string[] }).__opening = seen;
    const show = HTMLDialogElement.prototype.showModal;
    HTMLDialogElement.prototype.showModal = function () {
      const note = (e: Event) => { const t = e.target as Element; if (t.matches("button, [role=tooltip]")) seen.push(`${e.type} ${t.getAttribute("aria-label") ?? t.textContent}`); };
      for (const type of ["focusin", "beforetoggle"]) this.addEventListener(type, note, true);
      try { show.call(this); } finally { for (const type of ["focusin", "beforetoggle"]) this.removeEventListener(type, note, true); }
      seen.push("offen");
    };
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await books(page, "dark", true);
  await page.locator(".dbui-list-title", { hasText: "Die Verwandlung" }).tap();
  await expect(page.locator("dialog").getByLabel("Row title")).toHaveValue("Die Verwandlung");
  expect(await page.evaluate(() => (window as unknown as { __opening: string[] }).__opening)).toEqual(["offen"]);
  await expect(page.getByTestId("row-peek")).toBeFocused();
});

for (const [width, height] of [[320, 640], [390, 844], [430, 932], [844, 390], [932, 430]] as const) {
  for (const theme of ["light", "dark"] as const) {
    test(`Zeilenseite, Auswahl und Relation per Touch · ${width} · ${theme}`, async ({ page }, info) => {
      await page.setViewportSize({ width, height });
      await page.emulateMedia({ colorScheme: theme });
      const center = (theme === "dark") !== (width === 320 || width === 932);
      const side = info.project.name === "chromium" && width === 844 ? 47 : 0;
      const top = info.project.name === "chromium" && width === 430 ? 59 : 0;
      const inset = top ? 34 : side ? 21 : 0;
      if (inset) {
        const cdp = await page.context().newCDPSession(page);
        await cdp.send("Emulation.setSafeAreaInsetsOverride", { insets: { top, bottom: inset, left: side, right: side } });
      }
      await books(page, theme, center);
      const shot = async (name: string) => {
        if (process.env.BASED_SCREENSHOTS === "1" && width === 390 && theme === "light" && info.project.name === "chromium") {
          await page.screenshot({ path: `${screens}/phone-P2-${name}-after.png` });
        }
      };
      const row = page.locator(".dbui-list-title", { hasText: "Die Verwandlung" });
      await row.tap();
      const detail = page.locator("dialog:has(.row-peek-body)");
      await expect(detail.getByLabel("Row title")).toHaveValue("Die Verwandlung");
      // Auf dem ganzen Schirm wird nichts aufgezogen: keine Skalierung beim Öffnen (docs/design/elements.md, Abschnitt 5).
      if (center) expect(await detail.evaluate(el => getComputedStyle(el).animationName)).toBe("fade-in");
      await expect.poll(() => detail.evaluate(el => Math.round(el.getBoundingClientRect().width))).toBe(width);
      await expect.poll(() => detail.evaluate(el => Math.round(el.getBoundingClientRect().left))).toBe(0);
      await expect(detail.locator("h2").first()).toHaveText("Leseliste");
      await expect(detail.getByLabel("Row title")).not.toBeFocused();
      const props = detail.getByRole("list", { name: "Properties" });
      const genre = props.getByRole("button", { name: "Edit Genre" });
      const relation = props.getByRole("button", { name: "Edit Fortsetzung" });
      await expect.poll(() => genre.evaluate(el => el.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44);
      const pane = detail.locator(".astryx-layout-content").first();
      await expect.poll(() => pane.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
      await expect(page.getByTestId("row-peek")).toHaveAttribute("data-mode", center ? "centerPeek" : "sidePeek");
      for (const text of ["Angaben zur Ausgabe", "Vollständige Ausgabe mit Anmerkungen"]) {
        await expect.poll(() => props.getByText(text, { exact: true }).evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
      }
      const controls = detail.locator(".astryx-layout-header button");
      await expect(controls.first()).toBeVisible();
      expect(await controls.evaluateAll((buttons, safe) => buttons.every(button => {
        const box = button.getBoundingClientRect();
        return box.top >= safe.top && box.left >= safe.side && box.right <= innerWidth - safe.side;
      }), { side, top })).toBe(true);
      await shot("detail");
      for (const [field, option] of [[genre, "Roman"], [relation, "M"]] as const) {
        await field.tap();
        const sheet = page.locator(".dbui-popover").filter({ has: page.getByRole("listbox") });
        const choice = sheet.getByRole("option", { name: option, exact: true });
        await expect(choice).toBeVisible();
        await expect(sheet.locator("input").first()).toBeFocused();
        for (const open of [false, true, false]) {
          await keyboard(page, open);
          await expect.poll(() => sheet.evaluate((el, bottom) => {
            const box = el.getBoundingClientRect(), vp = visualViewport!;
            const gap = vp.height + vp.offsetTop - box.bottom;
            return box.top >= vp.offsetTop + 44 && gap >= bottom - 1 && gap <= Math.max(24, bottom + 1) && box.left >= 0 && box.right <= innerWidth && el.scrollWidth <= el.clientWidth + 1;
          }, inset)).toBe(true);
          await expect.poll(() => detail.evaluate(el => {
            const box = el.getBoundingClientRect(), vp = visualViewport!;
            return Math.abs(box.top - vp.offsetTop) < 1 && Math.abs(box.height - vp.height) < 1;
          })).toBe(true);
          await expect(choice).toBeInViewport({ ratio: 0.99 });
          expect(await choice.evaluate(el => {
            const box = el.getBoundingClientRect(), vp = visualViewport!;
            return box.top >= vp.offsetTop && box.bottom <= vp.offsetTop + vp.height;
          })).toBe(true);
          expect((await choice.boundingBox())!.height).toBeGreaterThanOrEqual(44);
        }
        if (field === genre) await shot("options");
        if (theme === "dark") await keyboard(page, true);
        // A locator tap would scroll first and could hide a clipped option.
        const point = (await choice.boundingBox())!;
        await page.touchscreen.tap(point.x + point.width / 2, point.y + point.height / 2);
        await keyboard(page, false);
        await expect(field).toContainText(option);
      }
      await detail.getByRole("heading", { name: "Leseliste" }).tap();
      await expect(page.locator(".dbui-relation-editor")).toBeHidden();
      await detail.getByRole("button", { name: "Close", exact: true }).tap();
      await expect(detail).toBeHidden();
      await row.tap();
      await expect(genre).toContainText("Roman");
      await expect(relation).toContainText("M");
      await genre.tap();
      const remove = page.getByRole("button", { name: "Remove Roman" });
      await expect(remove).toBeVisible();
      const hit = await remove.boundingBox();
      expect(Math.min(hit!.height, hit!.width)).toBeGreaterThanOrEqual(44);
      await page.keyboard.press("Escape");
      await expect(genre).toBeFocused();
      // The value opens the linked page. The name beside it must stay available for editing.
      const name = await props.getByText("Fortsetzung", { exact: true }).boundingBox();
      await page.touchscreen.tap(name!.x + name!.width / 2, name!.y + name!.height / 2);
      const linked = page.locator(".dbui-relation-editor");
      await expect(linked.getByRole("button", { name: "Unlink M" })).toBeVisible();
      await keyboard(page, true);
      await expect(linked.getByRole("option").first()).toBeInViewport({ ratio: 0.95 });
      await detail.getByRole("heading", { name: "Leseliste" }).tap();
      await expect(linked).toBeHidden();
      await keyboard(page, false);
      const check = props.getByRole("checkbox");
      await check.scrollIntoViewIfNeeded();
      const box = await check.boundingBox();
      await page.touchscreen.tap(box!.x + box!.width + 8, box!.y + box!.height / 2);
      await expect(check).toBeChecked();
      const link = relation.locator(".dbui-relation");
      const target = await link.boundingBox();
      expect(Math.min(target!.width, target!.height)).toBeGreaterThanOrEqual(44);
      await link.tap();
      await expect(detail.getByLabel("Row title")).toHaveValue("M");
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    });
  }
}
