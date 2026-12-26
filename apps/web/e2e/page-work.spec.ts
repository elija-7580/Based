// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test, type Locator } from "@playwright/test";

async function expectLegibleMenu(menu: Locator) {
  await expect(menu).toBeVisible();
  const opacity = await menu.evaluate(el => {
    const ctx = document.createElement("canvas").getContext("2d")!;
    ctx.fillStyle = getComputedStyle(el).backgroundColor;
    ctx.fillRect(0, 0, 1, 1);
    return ctx.getImageData(0, 0, 1, 1).data[3]! / 255;
  });
  // Elijá, 22.12.2026: Menüs wieder als Glas. Die Fläche deckt so weit, dass Menütext ohne Unschärfe lesbar bleibt.
  expect(opacity).toBeGreaterThanOrEqual(0.55);
}

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/#home");
  await page.locator("[data-testid=based-root][data-ready]").waitFor();
});

test("Titel ist im ersten Frame ausgewählt, die erste Zeile nimmt sofort Text an", async ({ page }) => {
  await page.evaluate(`{
    document.addEventListener("focusin", e => {
      if (e.target.matches(".title-input")) {
        const el = e.target;
        queueMicrotask(() => { el.dataset.firstSelection ??= el.value.substring(el.selectionStart, el.selectionEnd); });
      }
    });
  }`);
  await page.keyboard.press("ControlOrMeta+n");
  await page.getByTestId("new-palette").waitFor();
  await page.keyboard.type("datab");
  await page.keyboard.press("Enter");
  const title = page.getByLabel("Page title", { exact: true });
  await expect(title).toHaveAttribute("data-first-selection", "Untitled database");
  await page.keyboard.type("Projekte");
  await expect(title).toHaveValue("Projekte");
  await page.keyboard.press("ControlOrMeta+Alt+n");
  await expect(title).toHaveValue("");
  await expect(title).toBeFocused();
  await page.keyboard.type("Brief");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Abc");
  await expect(title).toHaveValue("Brief");
  await expect(page.getByTestId("block-editor")).toContainText("Abc");
  await expect.poll(() => page.getByTestId("page-content").evaluate(el => el.getBoundingClientRect().top)).toBeLessThan(215);
});

test("Slash und Erwähnung folgen der Tastatur beim Verkleinern, Rückverweis mit Taste", async ({ page }) => {
  await page.evaluate("globalThis.__based.client.command({op:'seed',count:20,prefix:'Zebra'})");
  const key = (k: string) => page.keyboard.press(k);
  await key("ControlOrMeta+Alt+n");
  const title = page.getByLabel("Page title", { exact: true });
  await expect(title).toBeFocused();
  await page.keyboard.type("Notizen");
  await key("Enter");
  for (const [trigger, id] of [["/", "slash-menu"], ["@Zebra", "mention-menu"]] as const) {
    await page.keyboard.type(trigger);
    const menu = page.getByTestId(id);
    await expect(menu.getByRole("option").nth(8)).toBeAttached();
    await page.setViewportSize({ width: 900, height: 600 });
    await expectLegibleMenu(menu);
    await expect(menu).toBeInViewport({ ratio: 1 });
    for (let i = 0; i < 8; i++) await key("ArrowDown");
    const selected = menu.getByRole("option", { selected: true });
    await expect(selected).toHaveAttribute("data-index", "8");
    await expect(selected).toBeInViewport({ ratio: 1 });
    await expect(selected.locator(".keycap")).toBeVisible();
    await expect.poll(() => page.evaluate(() => {
      const field = document.activeElement;
      const selected = document.getElementById(field?.getAttribute("aria-activedescendant") ?? "");
      return selected?.getAttribute("aria-selected") === "true" && selected.closest("[role=listbox]")?.id === field?.getAttribute("aria-controls");
    })).toBe(true);
    await expect.poll(() => page.evaluate(() => (document.activeElement as HTMLElement).isContentEditable)).toBe(true);
    if (id === "slash-menu") {
      await expect(selected).not.toHaveAttribute("data-tip");
      await key("Escape");
      await expect(page.locator(".bx2-field[aria-controls]")).toHaveCount(0);
      await key("Enter");
      await page.setViewportSize({ width: 1280, height: 820 });
    } else {
      await key("ArrowUp");
      await key("Enter");
    }
  }
  await page.locator(".bx2-mention[data-page]").first().click();
  const backlinks = page.getByTestId("backlinks");
  await expect(backlinks).toContainText("Notizen");
  await key("ControlOrMeta+Alt+b");
  await expect(backlinks.getByRole("button", { name: "Notizen" })).toBeFocused();
  await key("Enter");
  await expect(title).toHaveValue("Notizen");
});

test("Seitenpfad erweitert die Liste am ersten neuen Eintrag und öffnet den Vorfahren direkt", async ({ page }) => {
  await page.evaluate(`(async () => {
    const c = globalThis.__based.client, parent = await c.command({op:"createPage", title:"Atelier"});
    for (let i = 0; i < 8; i++) await c.command({op:"createPage", title:"Kid "+i, parent});
    location.hash = "#page-" + await c.command({op:"createPage",title:"Skizze",parent});
  })()`);
  const parent = page.getByRole("navigation", { name: "Breadcrumb" }).getByRole("button", { name: "Atelier" });
  await parent.click();
  const menu = page.getByTestId("crumb-menu");
  await expectLegibleMenu(menu);
  await menu.getByRole("menuitem", { name: /more/ }).click();
  await expect(menu.getByRole("menuitem").nth(6)).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(parent).toBeFocused();
  await parent.press("Shift+Enter");
  await expect(page.getByLabel("Page title")).toHaveValue("Atelier");
});

test("Kommentar direkt erreichbar, laufendes Senden bewahrt den neuen Entwurf", async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 600 });
  await page.evaluate(`(async () => {
    const c = globalThis.__based.client, from = await c.command({op:"createPage",title:"Atelier"});
    location.hash = "#page-" + await c.command({op:"linkedTask",from,title:"Packen"});
    const send = c.agents.bind(c);
    c.agents = async input => {
      if (input.op === "taskComment") await new Promise(done => { globalThis.finishComment = done; });
      return send(input);
    };
  })()`);
  const field = page.getByTestId("task-activity").getByRole("textbox", { name: /^Comment/ });
  await expect(page.locator(".page-comment-jump button")).toBeInViewport({ ratio: 1 });
  const sidebar = page.getByTestId("sidebar-resize").first();
  await sidebar.focus();
  await sidebar.press("ControlOrMeta+Shift+m");
  await expect(sidebar).toBeFocused();
  await page.getByLabel("Page title", { exact: true }).focus();
  await page.keyboard.press("Control+Alt+m");
  await expect(field).not.toBeFocused();
  await page.keyboard.press("ControlOrMeta+Shift+m");
  await expect(field).toBeFocused();
  await expect(field).toBeInViewport({ ratio: 1 });
  for (const [width, height] of [[1728, 1000], [1280, 820], [900, 600]] as const) {
    await page.setViewportSize({ width, height });
    await expect(field).toBeInViewport({ ratio: 1 });
  }
  await field.fill("Erster Beitrag");
  await field.press("ControlOrMeta+Enter");
  await field.fill("");
  await field.fill("Erster Beitrag");
  await page.evaluate("globalThis.finishComment()");
  await expect(page.getByTestId("task-comment")).toContainText("Erster Beitrag");
  await expect(field).toHaveValue("Erster Beitrag");
  await expect(field).toBeFocused();
});

test("Menü im Kit hat dieselbe Eingabetaste wie der Editor", async ({ page }) => {
  await page.goto("/#prefs-kit");
  const list = page.getByRole("listbox", { name: "Editor menu", exact: true });
  await list.focus();
  await list.press("ArrowDown");
  await expect(list.getByRole("option", { selected: true })).toHaveAccessibleName("History");
  await list.press("Enter");
  await expect(page.getByRole("dialog").last()).toBeVisible();
});

test("Bei einem Titelumbruch bleibt die Schreibzeile über oder unter dem Menü", async ({ page }) => {
  await page.keyboard.press("ControlOrMeta+Alt+n");
  const title = page.getByLabel("Page title", { exact: true });
  await expect(title).toBeFocused();
  await title.fill("Entwurf " + "F".repeat(200));
  await title.press("Enter");
  await page.keyboard.type("/");
  const menu = page.getByTestId("slash-menu");
  await expect(menu).toBeVisible();
  for (const [width, height] of [[900, 600], [1280, 820]] as const) {
    await page.setViewportSize({ width, height });
    await expect(menu).toBeInViewport({ ratio: 1 });
    await expect.poll(() => menu.evaluate(el => {
      const caret = document.getSelection()?.getRangeAt(0).getBoundingClientRect();
      const box = el.getBoundingClientRect();
      return !!caret && caret.height > 0 && (box.bottom <= caret.top || box.top >= caret.bottom);
    })).toBe(true);
  }
});

test("Menü bleibt auch beim Umbruch im Feld aus der Schreibzeile", async ({ page }) => {
  await page.keyboard.press("ControlOrMeta+Alt+n");
  const title = page.getByLabel("Page title", { exact: true });
  await expect(title).toBeFocused();
  await title.press("Enter");
  await page.keyboard.type("Text vor der Auswahl /");
  const menu = page.getByTestId("slash-menu");
  await expect(menu).toBeVisible();
  await page.evaluate(() => { (document.activeElement as HTMLElement).style.maxWidth = "10ch"; });
  await expect.poll(() => menu.evaluate(el => {
    const line = document.getSelection()?.getRangeAt(0).getBoundingClientRect();
    return !!line && document.activeElement!.getBoundingClientRect().height > 40 && el.getBoundingClientRect().top >= line.bottom;
  })).toBe(true);
});

test("Klick auf den Seitennamen, während die Seite noch lädt, führt in den Titel", async ({ page }) => {
  await page.evaluate(`(async () => {
    const c = globalThis.__based.client, request = c.request.bind(c);
    const id = await c.command({op:"createPage",title:"Langsam"});
    c.request = async (m) => { if (m.type === "openPage" && m.pageID === id) await new Promise((r) => { globalThis.__load = r; }); return request(m); };
    location.hash = "#page-" + id;
  })()`);
  const title = page.getByLabel("Page title", { exact: true });
  await expect(title).toBeDisabled();
  await page.getByRole("navigation", { name: "Breadcrumb" }).getByRole("link", { name: "Langsam", exact: true }).click();
  await page.waitForFunction("globalThis.__load");
  await page.evaluate("globalThis.__load()");
  await expect(title).toBeFocused();
});

test("Section and current page are actionable, related results open directly and shortcuts wait for Mod", async ({ page }) => {
  await page.evaluate(`(async () => {
    const c = globalThis.__based.client;
    await c.command({op:"createPage",title:"Anfahrt Berlin"});
    await c.command({op:"createPage",title:"Werkstatt"});
    location.hash = "#page-" + await c.command({op:"createPage",title:"Anfahrt"});
  })()`);
  const nav = page.getByRole("navigation", { name: "Breadcrumb" });
  const section = nav.getByRole("button", { name: "Private" });
  await nav.getByRole("link", { name: "Anfahrt", exact: true }).click();
  await expect(page.getByLabel("Page title", { exact: true })).toBeFocused();
  await section.click();
  const menu = page.getByTestId("crumb-menu");
  await expect(menu.getByRole("menuitem", { name: "Werkstatt" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(section).toBeFocused();
  await expect(page.getByRole("button", { name: "Actions", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Page menu", exact: true }).click();
  const keys = page.getByRole("menuitem", { name: /Find in page/ }).locator(".menu-kbd");
  await expect(keys).toHaveCount(1);
  await expect(keys).not.toBeVisible();
  const apple = await page.evaluate(() => /Mac|iPhone|iPad/.test(navigator.platform) || /Mac OS X/.test(navigator.userAgent));
  const mod = apple ? "Meta" : "Control";
  await page.keyboard.down(mod);
  await expect(keys).toBeVisible();
  await expect(keys).toContainText("F");
  await page.keyboard.up(mod);
  await expect(keys).not.toBeVisible();
  await expect(page.getByRole("menuitem", { name: /Update rows/ })).toHaveCount(0);
  await page.getByRole("menuitem", { name: /Find related passages/ }).click();
  const dialog = page.getByTestId("related-passages");
  await expect(dialog.getByRole("link", { name: /Anfahrt Berlin/ })).toBeVisible();
  await dialog.locator("input").fill("Werkstatt");
  await expect(dialog.getByRole("link", { name: /Werkstatt/ })).toBeVisible();
  await dialog.locator("input").press("Enter");
  await expect(page.getByLabel("Page title", { exact: true })).toHaveValue("Werkstatt");
  await section.click();
  await menu.getByRole("menuitem", { name: "Anfahrt Berlin" }).click();
  await expect(page.getByLabel("Page title", { exact: true })).toHaveValue("Anfahrt Berlin");
});
