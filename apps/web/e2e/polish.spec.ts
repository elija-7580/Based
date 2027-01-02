import { expectComposerRows } from "./composer-rows.js";
import { areaMore } from "./area-more.js";
import { createFromMenu } from "./create-from-menu.js";
import { expect, test, type Page } from "@playwright/test";
import { blockEditor, focusEditorEnd } from "./editor-helpers.js";
import { classicHome } from "./classic-home.js";

// Feinschliff (docs/quality/checklist.md): Mängel aus dem Durchgang vom 11. 11., jeweils mit einem Test, der den
// Rückfall verhindert.

// Fotos für die Abnahme nur mit BASED_SCREENSHOTS=1; geprüft wird immer.
const PHOTOS = process.env.BASED_SCREENSHOTS === "1";

async function fresh(page: Page) {
  await page.goto("/");
  // Erst wenn Home seine Ansicht gelesen hat: sonst schreibt die App nach dem Leeren den Standard, und classicHome gilt nicht mehr.
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
}

/** Ein Zustand der Synchronisierung, den der Worker hier nicht von selbst meldet. */
const forceStatus = (page: Page, patch: { state: string; persistent?: boolean }) => page.evaluate((p) => {
  const { client } = (globalThis as unknown as { __based: { client: { getState(): { status: object }; set(patch: object): void } } }).__based;
  client.set({ status: { ...client.getState().status, ...p } });
}, patch);

test("Home: der Composer ist im Startfenster (1280 × 820) ohne Scrollen ganz sichtbar", async ({ page }) => {
  await classicHome(page);
  for (const [width, height] of [[1280, 820], [1280, 720], [1440, 900]] as const) {
    await page.setViewportSize({ width, height });
    await fresh(page);
    await expect(page.getByTestId("home-empty")).toBeVisible();
    await expect.poll(() => page.locator(".panel").evaluate((el) => el.scrollHeight - el.clientHeight), { message: `${width}×${height}` }).toBeLessThanOrEqual(1);
    const dock = (await page.locator(".home-dock").boundingBox())!;
    expect(dock.y + dock.height).toBeLessThanOrEqual(height);
  }
  // Auch im großen Fenster schwebt der Composer unten auf der Bühne (Elija, 22.12.2026: „Der Main Agent sollte unten
  // sein“), die Liste steht rechts daneben.
  await page.setViewportSize({ width: 1280, height: 1100 });
  const box = async (sel: string) => (await page.locator(sel).boundingBox())!;
  const home = await box("[data-testid=home]"), greet = await box(".home-greet"), dock = await box(".home-dock"), main = await box(".home-main");
  expect(dock.y).toBeGreaterThanOrEqual(greet.y + greet.height);
  expect(home.y + home.height - (dock.y + dock.height)).toBeLessThanOrEqual(24);
  expect(dock.x + dock.width).toBeLessThanOrEqual(main.x + 1);
});

// 22.12.2026: In 900 × 600 war „Events“ am Rand der Tagesspalte abgeschnitten und „No model“ auf „N…“ gekürzt.
test("Home in 900 × 600: Umschalter der Projekte und Modellauswahl stehen ganz da", async ({ page }) => {
  await classicHome(page);
  await page.setViewportSize({ width: 900, height: 600 });
  await fresh(page);
  const column = (await page.locator(".home-side").boundingBox())!;
  const timeline = (await page.getByRole("radio", { name: "Timeline" }).boundingBox())!;
  expect(timeline.x + timeline.width).toBeLessThanOrEqual(column.x + column.width);
  await expect(page.locator(".home-dock").getByRole("button", { name: "Send", exact: true })).toBeInViewport({ ratio: 1 });
  const model = page.getByTestId("home-planner").getByText("Set up a model", { exact: true });
  expect(await model.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
});

test("Tabs tragen das Icon ihres Ziels, nicht pauschal das Haus", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await fresh(page);
  await page.getByRole("button", { name: "Library" }).click();
  await page.getByRole("treeitem", { name: "Welcome to Based" }).click({ modifiers: ["ControlOrMeta"] });
  const icon = (name: string) => page.getByRole("tab", { name }).locator("svg path").first().getAttribute("d");
  const library = await icon("Library");
  expect(library).toBe(await page.getByRole("button", { name: "Library" }).locator("svg path").first().getAttribute("d"));
  expect(library).not.toBe(await icon("Welcome to Based"));
});

// BSD-407 Teil 6.1: Editor-Menüs sehen aus wie das Seitenmenü – Überfahren = `.menu-item:hover` (--surface-raised).
test("Slash-Menü: Überfahren färbt die Zeile wie das Seitenmenü, nicht mit dem Blau der Bibliothek", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await fresh(page);
  await createFromMenu(page, "New page");
  await focusEditorEnd(page);
  await page.keyboard.type("/");
  const item = page.getByTestId("slash-menu").getByRole("option").nth(4);
  await item.hover();
  const [bg, selected, ink, color] = await item.evaluate((el) => {
    const probe = document.createElement("i");
    probe.style.cssText = "background: var(--surface-raised); color: var(--ink)";
    document.body.append(probe);
    const p = getComputedStyle(probe);
    const out = [getComputedStyle(el).backgroundColor, p.backgroundColor, p.color, getComputedStyle(el).color];
    probe.remove();
    return out;
  });
  expect(bg).toBe(selected);
  expect(color).toBe(ink);
});

test("Seitenleiste: Der Sync-Status steht nur da, wenn etwas nicht stimmt, mit Punkt und ungekürztem Text (BSD-308)", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await fresh(page);
  const status = page.getByTestId("sync-status");
  const text = status.locator(".nav-row-label");
  await forceStatus(page, { state: "local", persistent: true }); // WebKit speichert im flüchtigen Testprofil nichts
  await expect(status).toHaveClass("sr-only"); // gespeichert: nur für Screenreader
  await expect(status).toHaveText("On this device");
  const settings = page.getByRole("button", { name: "Settings", exact: true }), before = (await settings.boundingBox())!;
  await forceStatus(page, { state: "memory", persistent: false });
  await expect(status).toHaveAttribute("aria-label", "Sync status: Not saved");
  expect(await settings.boundingBox()).toEqual(before); // Papierkorb und Einstellungen bleiben stehen
  for (const [state, label] of [["memory", "Not saved"], ["offline", "Offline"], ["error", "Sync error"], ["readonly", "Read-only"]] as const) {
    await forceStatus(page, { state });
    await expect(text, state).toHaveText(label);
    await expect(text, state).toBeVisible();
    expect(await text.evaluate((el) => el.scrollWidth <= el.clientWidth), `${state} ungekürzt`).toBe(true);
    await expect(status.locator(".dot")).toBeVisible();
  }
});

// Feedback 11. 11. (Mac): Ampel, Knopf „Show sidebar“ und die Pfeile der Kopfzeile lagen übereinander. Seit 11. 12.
// bleibt mit ⌘\ die Icon-Leiste stehen; der Knopf zum Einblenden steht dort ganz oben, über „Create“.
test("Leiste des Bereichs ausgeblendet: „Show sidebar“ steht oben in der Icon-Leiste und überdeckt nichts", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await fresh(page);
  await page.getByRole("treeitem", { name: "Welcome to Based" }).click();
  const view = page.locator("nav.sidebar .sidebar-view");
  for (const shell of ["web", "desktop"] as const) {
    await page.evaluate((s) => { if (s === "desktop") document.documentElement.dataset.shell = "desktop"; }, shell);
    if (await view.isVisible()) await page.keyboard.press("ControlOrMeta+Backslash");
    await expect(view).toBeHidden();
    const rail = (await page.getByTestId("rail").boundingBox())!;
    const show = (await page.getByTestId("sidebar-show").boundingBox())!;
    const create = (await page.getByTestId("rail-create").boundingBox())!;
    const panel = (await page.locator(".panel").boundingBox())!;
    const back = (await page.getByRole("button", { name: /^Back/ }).first().boundingBox())!;
    expect(show.x + show.width, shell).toBeLessThanOrEqual(rail.x + rail.width); // in der Icon-Leiste
    expect(show.y + show.height, shell).toBeLessThanOrEqual(create.y); // über „Create“, nicht darauf
    expect(panel.x, shell).toBeGreaterThanOrEqual(rail.x + rail.width); // die Seite beginnt rechts der Leiste
    expect(back.x, shell).toBeGreaterThanOrEqual(rail.x + rail.width);
    if (shell === "desktop") expect(show.y, shell).toBeGreaterThanOrEqual(36); // unter der Ampel (bis 32 px)
    // Hover-Vorschau: als Karte neben der Icon-Leiste, ohne zweiten Seitenleisten-Knopf
    await page.getByTestId("sidebar-show").hover();
    await expect(view).toBeVisible();
    const pk = (await view.boundingBox())!;
    expect(pk.x, shell).toBeGreaterThanOrEqual(rail.x + rail.width);
    expect(pk.y + pk.height, shell).toBeLessThanOrEqual(820);
    await expect(view.getByTestId("sidebar-hide")).toBeHidden();
    if (process.env.BASED_SCREENSHOTS && shell === "web") {
      for (const theme of ["light", "dark"] as const) {
        await page.emulateMedia({ colorScheme: theme });
        await page.screenshot({ path: `test-results/screens/web-rail-only-peek-${theme}-1280.png` });
        await page.mouse.move(700, 400);
        await expect(view).toBeHidden();
        await page.screenshot({ path: `test-results/screens/web-rail-only-${theme}-1280.png` });
        await page.getByTestId("sidebar-show").hover();
        await expect(view).toBeVisible();
      }
      await page.emulateMedia({ colorScheme: "light" });
    }
    await page.mouse.move(700, 400);
    await expect(view).toBeHidden();
  }
  // Mit Tabs: die Tab-Leiste beginnt rechts neben der Icon-Leiste (und in der Mac-App rechts der Ampel).
  await page.getByTestId("sidebar-show").click();
  await page.getByRole("treeitem", { name: "Welcome to Based" }).click({ modifiers: ["ControlOrMeta"] });
  await page.keyboard.press("ControlOrMeta+Backslash");
  await expect(page.locator("html")).toHaveAttribute("data-shell", "desktop");
  await expect(page.locator("html")).toHaveAttribute("data-sidebar", "rail");
  const strip = page.getByRole("tablist", { name: "Tabs" });
  // Die scrollbare Fläche selbst muss die Ampel auch bei vielen Tabs freihalten.
  expect((await strip.boundingBox())!.x).toBeGreaterThanOrEqual(80);
  const tab = (await strip.getByRole("tab").first().boundingBox())!;
  expect(tab.x).toBeGreaterThanOrEqual(80);
});

// Astra, 28.12.2026, M305: bei 640 × 480 lag der rote Knopf der Mac-App über dem Pfeil zurück, ein Klick schloss das Fenster.
test("M305: im kleinsten Fenster der Mac-App liegt nichts Anklickbares unter der Ampel", async ({ page }) => {
  await page.setViewportSize({ width: 640, height: 480 });
  await fresh(page);
  await page.evaluate(() => { document.documentElement.dataset.shell = "desktop"; });
  await expect(page.locator("html")).toHaveAttribute("data-phone", "");
  const under = () => page.evaluate(() => [...document.querySelectorAll<HTMLElement>("button, a, input, [role=button]")]
    .filter((el) => el.checkVisibility({ visibilityProperty: true, opacityProperty: true }))
    .filter((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.left < 76 && r.top < 36 && r.right > 0 && r.bottom > 0; })
    .map((el) => el.getAttribute("aria-label") ?? el.textContent));
  for (const [name, hash] of [["home", "#home"], ["library", "#library"], ["settings", "#settings"], ["calendar", "#calendar"], ["chat", "#chat"], ["drive", "#drive"]] as const) {
    await page.evaluate((h) => { location.hash = h; }, hash);
    // Erst messen, wenn der Ort steht: außer Home und Chat hat jeder oben links den Pfeil zurück, um den es geht.
    await expect(name === "home" || name === "chat" ? page.locator(".panel button:visible").first() : page.getByRole("button", { name: /^Back/ }).first()).toBeVisible();
    if (process.env.BASED_SCREENSHOTS) await page.screenshot({ path: `test-results/screens/mac-small-${name}-640.png`, animations: "disabled" });
    expect(await under(), name).toEqual([]);
  }
});

test("Gliederung: die Markierung folgt dem Scrollen; am Seitenende gilt die letzte Überschrift", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await fresh(page);
  await createFromMenu(page, "New page");
  await focusEditorEnd(page);
  // Die Gliederung hängt sich ein, solange die Seite noch nicht scrollt – genau der Fall, in dem sie früher stehen blieb.
  for (const h of ["One", "Two", "Three", "Four"]) {
    await page.keyboard.type(`## ${h}`);
    await page.keyboard.press("Enter");
    for (let i = 0; i < 16; i++) { await page.keyboard.type("t"); await page.keyboard.press("Enter"); }
  }
  const outline = page.getByTestId("page-outline");
  const current = () => outline.locator("[aria-current]").getAttribute("data-tip");
  const panel = page.locator(".panel");
  await panel.evaluate((el) => el.scrollTo(0, 0));
  await expect.poll(current).toBe("One");
  await blockEditor(page).locator(".bx2-block", { hasText: /^Two$/ }).last().evaluate((el) => el.scrollIntoView({ block: "start" }));
  await expect.poll(current).toBe("Two");
  await panel.evaluate((el) => el.scrollTo(0, el.scrollHeight));
  await expect.poll(current).toBe("Four");
  await panel.evaluate((el) => el.scrollTo(0, 0));
  await expect.poll(current).toBe("One");
});

// Feedback 11. 11. (Mac): „alle Seiten löschen“ in der Library und „Papierkorb leeren“ reagierten nicht. Die Arbeit
// im Speicher ist jetzt linear (store-perf.test.ts); hier: die Oberfläche bleibt bedienbar und sagt, was läuft.
test("Alles löschen: Library → alle in den Papierkorb, Papierkorb leeren; die Oberfläche bleibt bedienbar", { tag: "@perf" }, async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1280, height: 820 });
  await fresh(page);
  await page.evaluate(() => (globalThis as unknown as { __based: { client: { command(c: unknown): Promise<unknown> } } }).__based.client.command({ op: "seed", count: 1000 }));
  await expect(page.getByRole("treeitem", { name: "Page 0001" })).toBeVisible();
  // Hänger-Messer: größte Lücke zwischen zwei 20-ms-Ticks
  await page.evaluate(() => { const g = globalThis as { __gap?: number }; g.__gap = 0; let last = performance.now(); setInterval(() => { const n = performance.now(); g.__gap = Math.max(g.__gap!, n - last - 20); last = n; }, 20); });
  const gap = () => page.evaluate(() => { const g = globalThis as { __gap?: number }; const v = g.__gap ?? 0; g.__gap = 0; return Math.round(v); });
  const steps: string[] = [];
  const mark = async (name: string) => steps.push(`${name}: ${await gap()}`);
  const trashCount = () => page.evaluate(() => (globalThis as unknown as { __based: { client: { getState(): { outline?: { trash: unknown[] } } } } }).__based.client.getState().outline?.trash.length ?? 0);

  await page.getByRole("navigation", { name: "Workspace" }).getByRole("button", { name: "Library" }).click();
  // Die Library lädt ihre Einträge nachträglich; vorher ist „Select all“ gesperrt.
  await expect(page.getByRole("list", { name: "Library items" }).getByRole("listitem").first()).toBeVisible({ timeout: 30_000 });
  await page.getByRole("checkbox", { name: "Select all" }).click({ force: true });
  await expect(page.getByTestId("library-selected")).toContainText(/\d{4} selected/);
  await mark('await page.getByRole("checkbox", { name:');
  await page.getByRole("button", { name: "Move to Trash" }).first().click();
  await mark('await page.getByRole("button", { name: "');
  await expect.poll(trashCount, { timeout: 60_000 }).toBeGreaterThanOrEqual(1000);
  await expect(page.getByRole("treeitem", { name: "Page 0001" })).toHaveCount(0);
  await mark('await expect(page.getByRole("treeitem", ');

  await page.getByRole("navigation", { name: "Workspace" }).getByRole("button", { name: /^Trash/ }).click();
  // nur eine Seite voll Zeilen im DOM, der Rest auf Wunsch
  await expect(page.getByRole("list", { name: "Pages in Trash" }).getByRole("listitem")).toHaveCount(100);
  await expect(page.getByTestId("trash-more")).toContainText(/\d+ more in Trash/);
  await page.getByRole("button", { name: "Empty Trash" }).click();
  await mark('await page.getByRole("button", { name: "');
  // BSD-652: „Deleting … forever…“ steht nur, solange der Worker leert – ist er schneller als die nächste Prüfung, war die
  // Anzeige schon wieder weg (WebKit wackelte). Darum vor dem Klick mitschreiben, ob sie erschienen ist.
  await page.evaluate(() => {
    const g = globalThis as { __emptyingSeen?: string };
    new MutationObserver((_, o) => {
      const el = document.querySelector("[data-testid='trash-emptying']");
      if (el) { g.__emptyingSeen = el.textContent ?? ""; o.disconnect(); }
    }).observe(document.body, { childList: true, subtree: true });
  });
  await page.getByRole("button", { name: /^Delete \d+ forever$/ }).click();
  await mark('await page.getByRole("button", { name: /');
  await expect.poll(() => page.evaluate(() => (globalThis as { __emptyingSeen?: string }).__emptyingSeen)).toMatch(/^Deleting \d+ pages forever…$/);
  await expect.poll(trashCount, { timeout: 60_000 }).toBe(0);
  await expect(page.getByText("The Trash is empty", { exact: true })).toBeVisible();
  await mark('await expect(page.getByText("The Trash i');
  for (const st of steps) expect(Number(st.split(": ").pop()), st).toBeLessThan(1000);
});

// BSD-367: Fokus und Auswahl sind neutral (grau hell, weiß dunkel) – auch mit Marker „Mint“, der vorher grüne
// Fokusrahmen in Tabelle, Feldern und Editor erzeugte. Der Marker bleibt der Agentenarbeit vorbehalten.
test("Fokusrahmen und Textauswahl neutral, unabhängig vom Marker", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  for (const theme of ["light", "dark"] as const) {
    await page.goto("/");
    await page.evaluate((t) => { localStorage.clear(); localStorage.setItem("based.appearance", JSON.stringify({ theme: t, marker: "mint" })); }, theme);
    await page.reload();
    await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    const tok = (name: string) => page.evaluate((n) => {
      const probe = document.createElement("i");
      probe.style.color = `var(--${n})`;
      document.body.append(probe);
      const c = getComputedStyle(probe).color;
      probe.remove();
      return c;
    }, name);
    const ring = await tok("focus-ring");
    expect(ring).not.toBe(await tok("marker-strong"));
    // Tastatur-Fokus auf einem Knopf der Seitenleiste
    await page.getByRole("button", { name: "Search" }).first().focus();
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Tab");
    const outline = await page.evaluate(() => getComputedStyle(document.activeElement!).outlineColor);
    expect(outline, theme).toBe(ring);
    // Textauswahl
    const sel = await page.evaluate(() => getComputedStyle(document.body, "::selection").backgroundColor);
    expect(sel, theme).toBe(await tok("selection-bg"));
  }
});

// BSD-376: Die Icon-Auswahl rollt nur senkrecht – das Raster passt zur Breite, die erste Spalte ist ganz sichtbar.
test("Icon-Auswahl: kein seitliches Rollen, Raster passt zur Breite", async ({ page }) => {
  for (const [width, height] of [[1280, 820], [900, 600]] as const) {
    await page.setViewportSize({ width, height });
    await fresh(page);
    await page.getByRole("treeitem", { name: "Welcome to Based" }).click();
    await page.getByLabel("Page title").hover();
    await page.getByRole("button", { name: "Add icon" }).click();
    const grid = page.getByRole("listbox", { name: "Emoji" });
    await expect(grid).toBeVisible();
    // Breite Emoji-Glyphen wie auf dem Mac (Apple Color Emoji) nachstellen: Zellen dürfen trotzdem nicht breiter werden.
    await page.addStyleTag({ content: ".bx-emoji-cell { font-size: 40px; }" });
    const [sw, cw] = await grid.evaluate((el) => [el.scrollWidth, el.clientWidth]);
    expect(sw - cw, `${width}×${height}`).toBeLessThanOrEqual(0);
    const first = (await grid.getByRole("option").first().boundingBox())!;
    const box = (await grid.boundingBox())!;
    expect(first.x).toBeGreaterThanOrEqual(box.x - 0.5);
    await page.keyboard.press("Escape");
  }
});

// BSD-376 (Mac 13.11.): In WebKit fielen die Rasterzeilen zusammen, Emojis lagen übereinander. Zeilen haben eine
// feste Höhe – keine zwei Zellen dürfen sich senkrecht überlappen, auch mit großen Glyphen.
test("Icon-Auswahl: Rasterzellen überlappen sich nicht", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await fresh(page);
  await page.getByRole("treeitem", { name: "Welcome to Based" }).click();
  await page.getByLabel("Page title").hover();
  await page.getByRole("button", { name: "Add icon" }).click();
  const grid = page.getByRole("listbox", { name: "Emoji" });
  await page.addStyleTag({ content: ".bx-emoji-cell { font-size: 40px; }" });
  const cells = grid.getByRole("option");
  const a = (await cells.nth(0).boundingBox())!;
  const b = (await cells.nth(10).boundingBox())!; // erste Zelle der zweiten Zeile
  expect(a.height).toBeGreaterThanOrEqual(28);
  expect(b.y).toBeGreaterThanOrEqual(a.y + a.height - 0.5);
});

// BSD-376 Teil 2: Reiter „Icons“ mit Phosphor in Farben; das gewählte Icon steht im Titel und in der Seitenleiste
// (gespeichert wird es als String wie ein Emoji – Persistenz deckt der Emoji-Fall ab).
test("Icon-Auswahl: Phosphor-Icon mit Farbe als Seiten-Icon", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await fresh(page);
  await page.getByRole("treeitem", { name: "Welcome to Based" }).click();
  await page.getByLabel("Page title").hover();
  await page.getByRole("button", { name: "Add icon" }).click();
  await page.getByRole("tab", { name: "Icons" }).click();
  const grid = page.getByRole("listbox", { name: "Icons" });
  await expect(grid.getByRole("option").first()).toBeVisible();
  expect(await grid.getByRole("option").count()).toBeGreaterThan(1000);
  await page.getByRole("radio", { name: "blue" }).click();
  await page.getByLabel("Filter icons").fill("rocket");
  await expect(grid.getByRole("option").first()).toHaveAttribute("data-icon", /^rocket/);
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog", { name: "Choose an icon" })).toHaveCount(0);
  const head = page.locator(".page-icon .bx-phosphor");
  await expect(head).toHaveAttribute("data-phosphor", /^rocket/);
  await expect(page.getByRole("treeitem", { name: "Welcome to Based" }).locator(".bx-phosphor")).toBeVisible();
  const color = await head.evaluate((el) => getComputedStyle(el).color);
  expect(color).not.toBe(await page.locator("body").evaluate((el) => getComputedStyle(el).color));
  // Wieder öffnen: Reiter „Icons“ und die Farbe sind vorgewählt.
  await page.locator(".page-icon").click();
  await expect(page.getByRole("tab", { name: "Icons" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("radio", { name: "blue" })).toHaveAttribute("aria-checked", "true");
});

// BSD-347: Unterseiten-Blöcke, Seiten-Erwähnungen und Datei-Blöcke ohne eigenes Icon zeigen das Linien-Icon des
// Based-Satzes (wie die Seitenleiste), kein Emoji 📄/📎. Gesetzte Emoji-Icons bleiben.
test("Unterseite, Erwähnung und Datei ohne Icon: Linien-Icon statt Emoji", async ({ page }) => {
  await fresh(page);
  const cmd = (c: Record<string, unknown>) => page.evaluate((x) => (globalThis as unknown as { __based: { client: { command: (c: unknown) => Promise<string> } } }).__based.client.command(x), c);
  const host = await cmd({ op: "createPage", title: "Icon host" });
  await cmd({ op: "createPage", title: "Plain child", parent: host });
  await cmd({ op: "createPage", title: "Mention target" });
  await page.goto(`/#page-${host}`);
  const ed = blockEditor(page);
  await expect(ed.locator(".bx2-pagelink", { hasText: "Plain child" })).toBeVisible();
  await focusEditorEnd(page);
  await page.keyboard.type("See @Mention targ");
  await expect(page.getByTestId("mention-menu").getByRole("option", { name: /Mention target/ })).toBeVisible();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await page.keyboard.type("/File");
  await page.keyboard.press("Enter");
  await ed.locator("input[type=file]").last().setInputFiles({ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("based") });
  const link = ed.locator(".bx2-pagelink", { hasText: "Plain child" });
  const mention = ed.locator(".bx2-mention[data-page]").first();
  const file = ed.locator(".bx2-file", { hasText: "notes.txt" });
  for (const el of [link, mention, file]) {
    await expect(el.locator("svg").first()).toBeVisible();
    await expect(el).not.toContainText(/📄|📎|📕|▦/u);
  }
  if (process.env.BASED_SCREENSHOTS === "1" && test.info().project.name === "chromium") {
    await page.waitForTimeout(800);
    for (const theme of ["light", "dark"] as const) {
      await page.evaluate((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
      for (const [w, h] of [[1280, 820], [900, 600], [1728, 1000]] as const) {
        await page.setViewportSize({ width: w, height: h });
        await page.reload();
        await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
        await expect(file).toBeVisible();
        await page.mouse.move(w - 10, h - 10);
        await page.screenshot({ path: `test-results/screens/web-block-editor-icons-${theme}-${w}x${h}.png` });
      }
    }
    await page.evaluate(() => localStorage.removeItem("based.appearance"));
  }
});

// BSD-344: Lange Seiten haben Luft unter der letzten Zeile (die letzte Zeile klebt nach dem Rollen nicht am Fensterrand),
// kurze Seiten rollen dadurch nicht.
test("Luft unter der letzten Zeile nur auf langen Seiten", async ({ page }) => {
  await fresh(page);
  const cmd = (c: Record<string, unknown>) => page.evaluate((x) => (globalThis as unknown as { __based: { client: { command: (c: unknown) => Promise<string> } } }).__based.client.command(x), c);
  const id = await cmd({ op: "createPage", title: "Air below" });
  await page.goto(`/#page-${id}`);
  const ed = blockEditor(page);
  await focusEditorEnd(page);
  await page.keyboard.type("Short page");
  const panel = page.locator(".panel").first();
  await page.waitForTimeout(300);
  await expect(ed).not.toHaveAttribute("data-long", "");
  expect(await panel.evaluate((p) => p.scrollHeight - p.clientHeight)).toBeLessThanOrEqual(1);
  // lang: viele Absätze
  await page.evaluate((t) => {
    const dt = new DataTransfer();
    dt.setData("text/plain", t);
    document.activeElement!.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
  }, Array.from({ length: 40 }, (_, i) => `Paragraph ${i + 1}`).join("\n\n"));
  await expect(ed.locator("[data-editable-id]", { hasText: "Paragraph 40" })).toBeVisible();
  await expect(ed).toHaveAttribute("data-long", "");
  await panel.evaluate((p) => { p.scrollTop = p.scrollHeight; });
  await page.waitForTimeout(200);
  const gap = await page.evaluate(() => {
    const last = [...document.querySelectorAll("[data-testid=block-editor] [data-editable-id]")].at(-1)!.getBoundingClientRect();
    const panel = document.querySelector(".panel")!.getBoundingClientRect();
    return (panel.bottom - last.bottom) / panel.height;
  });
  expect(gap).toBeGreaterThan(0.3);
  if (process.env.BASED_SCREENSHOTS === "1" && test.info().project.name === "chromium") {
    for (const theme of ["light", "dark"] as const) {
      await page.evaluate((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
      for (const [w, h] of [[1280, 820], [900, 600], [1728, 1000]] as const) {
        await page.setViewportSize({ width: w, height: h });
        await page.reload();
        await expect(ed.locator("[data-editable-id]", { hasText: "Paragraph 40" })).toBeAttached();
        await page.waitForTimeout(300);
        await panel.evaluate((p) => { p.scrollTop = p.scrollHeight; });
        await page.waitForTimeout(200);
        await page.screenshot({ path: `test-results/screens/web-block-editor-air-below-${theme}-${w}x${h}.png` });
      }
    }
    await page.evaluate(() => localStorage.removeItem("based.appearance"));
  }
});

// BSD-422: Sync-Status in der Seitenleiste – Überfahren und Tastaturfokus zeigen die Karte mit Speicherort und
// Zustand, Klick öffnet Einstellungen → Sync.
test("Sync-Status: Karte beim Überfahren und mit der Tastatur, Klick öffnet die Sync-Einstellungen", async ({ page }) => {
  await fresh(page);
  await forceStatus(page, { state: "memory", persistent: false });
  const status = page.getByTestId("sync-status");
  const card = page.getByTestId("sync-card");
  await expect(card).toBeHidden();
  await status.hover();
  await expect(card).toBeVisible();
  await expect(card).toContainText("Stored");
  await expect(card).toContainText("In memory only");
  await expect(card).toContainText("Status");
  // Karte ganz im Fenster und über dem Status
  const box = (await card.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.y).toBeGreaterThanOrEqual(0);
  if (process.env.BASED_SCREENSHOTS === "1" && test.info().project.name === "chromium") {
    for (const theme of ["light", "dark"] as const) {
      await page.evaluate((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
      for (const [w, h] of [[1280, 820], [900, 600], [1728, 1000]] as const) {
        await page.setViewportSize({ width: w, height: h });
        await page.reload();
        await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
        await status.hover();
        await page.waitForTimeout(250);
        await page.screenshot({ path: `test-results/screens/web-sync-card-${theme}-${w}x${h}.png` });
      }
    }
    await page.evaluate(() => localStorage.removeItem("based.appearance"));
    await page.setViewportSize({ width: 1280, height: 820 });
    await page.reload();
    await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  }
  await page.mouse.move(700, 400);
  await expect(card).toBeHidden();
  await status.getByRole("button").focus();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Shift+Tab");
  await expect(status.getByRole("button")).toBeFocused();
  await expect(card).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/#prefs-sync/);
});

// BSD-429: In einem Synced Block liegen „+“ und Griff der Kinder links neben der Randlinie, nicht auf ihr –
// in allen drei Fenstergrößen; auch für ein eingerücktes Kind.
test("Synced Block: Griff und Plus der Kinder schneiden die Randlinie nicht", async ({ page }) => {
  await fresh(page);
  const cmd = (c: Record<string, unknown>) => page.evaluate((x) => (globalThis as unknown as { __based: { client: { command: (c: unknown) => Promise<string> } } }).__based.client.command(x), c);
  const host = await cmd({ op: "createPage", title: "Synced host" });
  await page.goto(`/#page-${host}`);
  const ed = blockEditor(page);
  await focusEditorEnd(page);
  await page.keyboard.type("Shared line");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Tab");
  await page.keyboard.type("Nested line");
  const first = ed.locator(".bx2-block").first();
  await first.locator(".bx2-row").first().hover();
  await first.locator(":scope > .bx2-gutter [data-handle]").click();
  await page.keyboard.type("copy and sync");
  await page.keyboard.press("Enter");
  const synced = ed.locator(".bx2-synced");
  await expect(synced).toContainText("Nested line");
  // ohne Neuladen (WebKit speichert in den Tests nur im Speicher); das Theme ändert die Geometrie nicht, die Fotos
  // hell/dunkel macht editor-parity.spec.ts „Fotos: Synced-Block-Kopie“
  for (const [w, h] of [[1280, 820], [900, 600], [1728, 1000]] as const) {
    await page.setViewportSize({ width: w, height: h });
    for (const text of ["Shared line", "Nested line"]) {
      const child = synced.locator(".bx2-block", { has: page.locator(":scope > .bx2-row", { hasText: text }) });
      await child.locator(":scope > .bx2-row").hover();
      const gutter = child.locator(":scope > .bx2-gutter");
      await expect(gutter).toHaveCSS("opacity", "1");
      const plus = (await gutter.getByRole("button", { name: "Add block below" }).boundingBox())!;
      const grip = (await gutter.locator("[data-handle]").boundingBox())!;
      const g = { x: Math.min(plus.x, grip.x), width: Math.max(plus.x + plus.width, grip.x + grip.width) - Math.min(plus.x, grip.x) };
      const line = await synced.evaluate((el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.left + parseFloat(getComputedStyle(el).borderLeftWidth) }; });
      const clear = g.x + g.width <= line.left || g.x >= line.right;
      expect(clear, `${text} ${w}×${h}: Griff ${g.x}–${g.x + g.width}, Linie ${line.left}–${line.right}`).toBe(true);
    }
  }
});

// BSD-260 Teil 17: Text- und CSV-Dateien aus der Ablage zeigen im Datei-Block eine Vorschau (Text in Monospace, CSV als
// Tabelle mit erkanntem Trennzeichen); andere Dateien bleiben ein Link. Fotos mit BASED_SCREENSHOTS=1 (Chromium).
test("Datei-Block: Vorschau für Text und CSV", async ({ page }) => {
  await fresh(page);
  const cmd = (c: Record<string, unknown>) => page.evaluate((x) => (globalThis as unknown as { __based: { client: { command: (c: unknown) => Promise<string> } } }).__based.client.command(x), c);
  const host = await cmd({ op: "createPage", title: "File preview" });
  await page.goto(`/#page-${host}`);
  const ed = blockEditor(page);
  await focusEditorEnd(page);
  const upload = async (name: string, mimeType: string, body: string) => {
    await page.keyboard.type("/File");
    await page.keyboard.press("Enter");
    await ed.locator("input[type=file]").last().setInputFiles({ name, mimeType, buffer: Buffer.from(body) });
    await expect(ed.locator(".bx2-file", { hasText: name })).toBeVisible();
    await focusEditorEnd(page);
  };
  await upload("notes.txt", "text/plain", "First line\nSecond line");
  await upload("prices.csv", "text/csv", "Item;Price\nApple;1,20\nPear;0,90\n");
  await upload("blob.bin", "application/octet-stream", "\u0000\u0001");
  const previews = ed.getByTestId("file-preview");
  await expect(previews).toHaveCount(2);
  await expect(previews.nth(0)).toHaveAttribute("data-kind", "text");
  await expect(previews.nth(0)).toContainText("Second line");
  const table = previews.nth(1).locator("table");
  await expect(table.locator("th")).toHaveText(["Item", "Price"]);
  await expect(table.locator("tbody tr")).toHaveCount(2);
  await expect(table.locator("tbody tr").first().locator("td")).toHaveText(["Apple", "1,20"]);
  // Vorschau ist Inhalt: markierbar
  await expect(previews.nth(0)).toHaveCSS("user-select", "text");
  if (process.env.BASED_SCREENSHOTS === "1" && test.info().project.name === "chromium") {
    for (const theme of ["light", "dark"] as const) {
      await page.evaluate((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
      for (const [w, h] of [[1280, 820], [900, 600], [1728, 1000]] as const) {
        await page.setViewportSize({ width: w, height: h });
        await page.reload();
        await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
        await expect(previews).toHaveCount(2);
        await page.mouse.move(w - 10, h - 10);
        await page.waitForTimeout(300);
        await page.screenshot({ path: `test-results/screens/web-block-editor-file-preview-${theme}-${w}x${h}.png` });
      }
    }
    await page.evaluate(() => localStorage.removeItem("based.appearance"));
  }
});

// BSD-484: Jeder Gruppenkopf im Slash-Menü höchstens einmal – ungefiltert (vorher „Advanced“ zweimal) und gefiltert.
test("Slash-Menü: Gruppenköpfe kommen je einmal vor, auch beim Filtern", async ({ page, browserName }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await fresh(page);
  await page.keyboard.press("ControlOrMeta+Alt+n");
  await expect(page.getByLabel("Page title")).toBeFocused(); // BSD-659: erst die neue Seite, sonst trifft der Klick die vorige
  await focusEditorEnd(page);
  const menu = page.getByTestId("slash-menu");
  const heads = () => menu.locator(".bx2-menu-label").allTextContents();
  await page.keyboard.type("/");
  await expect(menu).toBeVisible();
  const all = await heads();
  expect(all.filter((h) => h === "Advanced")).toHaveLength(1);
  expect(new Set(all).size).toBe(all.length);
  for (const q of ["h", "e", "co"]) {
    await page.keyboard.type(q);
    await expect(menu.getByRole("option").first()).toBeVisible();
    const filtered = await heads();
    expect(new Set(filtered).size, `/${q}: ${filtered.join(", ")}`).toBe(filtered.length);
    if (q === "h" && browserName === "chromium") {
      if (PHOTOS) await page.screenshot({ path: "test-results/screens/slash-menu-groups-light.png" });
      await page.keyboard.press("ControlOrMeta+Shift+l");
      await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
      if (PHOTOS) {
        await page.waitForTimeout(400);
        await page.screenshot({ path: "test-results/screens/slash-menu-groups-dark.png" });
      }
      await page.keyboard.press("ControlOrMeta+Shift+l");
    }
    for (let i = 0; i < q.length; i++) await page.keyboard.press("Backspace");
  }
});

// BSD-498: Unten im Fenster klappen Slash- und @-Menü über die Zeile, statt sie zu überdecken.
test("Slash- und @-Menü überdecken die Eingabezeile nicht, auch unten im Fenster", async ({ page, browserName }) => {
  for (const [w, h] of [[1280, 820], [900, 600]] as const) {
    await page.setViewportSize({ width: w, height: h });
    await fresh(page);
    await page.keyboard.press("ControlOrMeta+Alt+n");
    // BSD-659: ⌥⌘N legt im Worker an – bis die neue Seite steht, zeigt das Fenster noch die vorige (nach dem Neuladen
    // die zuletzt offene). Ein Klick davor landet in deren Editor, und die neue Seite nimmt ihm danach den Fokus.
    await expect(page.getByLabel("Page title")).toBeFocused();
    await focusEditorEnd(page);
    // Zeilen bis kurz vor den unteren Rand
    for (let i = 0; i < 40; i++) {
      const box = await page.locator("[data-editable-id]:focus").boundingBox();
      if (box && box.y > h - 140) break;
      await page.keyboard.type(`Line ${i + 1}`);
      await page.keyboard.press("Enter");
    }
    const line = (await page.locator("[data-editable-id]:focus").boundingBox())!;
    for (const [key, id] of [["/", "slash-menu"], ["@", "mention-menu"]] as const) {
      await page.keyboard.type(key);
      const menu = page.getByTestId(id);
      await expect(menu).toBeVisible();
      await expect(menu.getByRole("option").first()).toBeVisible();
      const m = (await menu.boundingBox())!;
      const overlaps = m.y < line.y + line.height && m.y + m.height > line.y;
      expect(overlaps, `${key} ${w} × ${h}: Menü ${Math.round(m.y)}–${Math.round(m.y + m.height)}, Zeile ${Math.round(line.y)}–${Math.round(line.y + line.height)}`).toBe(false);
      expect(m.y).toBeGreaterThanOrEqual(0);
      expect(m.y + m.height).toBeLessThanOrEqual(h);
      if (key === "/" && w === 1280 && browserName === "chromium") {
        if (PHOTOS) await page.screenshot({ path: "test-results/screens/slash-menu-above-light.png" });
        await page.keyboard.press("ControlOrMeta+Shift+l");
        await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
        if (PHOTOS) {
          await page.waitForTimeout(400);
          await page.screenshot({ path: "test-results/screens/slash-menu-above-dark.png" });
        }
        await page.keyboard.press("ControlOrMeta+Shift+l");
      }
      // Filtern: das Menü bleibt über der Zeile
      if (key === "/") {
        await page.keyboard.type("he");
        await expect(menu.getByRole("option").first()).toBeVisible();
        const f = (await menu.boundingBox())!;
        expect(f.y + f.height, "gefiltert über der Zeile").toBeLessThanOrEqual(line.y + 1);
        await page.keyboard.press("Backspace");
        await page.keyboard.press("Backspace");
      }
      await page.keyboard.press("Escape");
      await expect(menu).toBeHidden();
      await page.keyboard.press("Backspace");
    }
  }
});

// BSD-562: Mit Font „Based“ (Schibsted Grotesk) machten die globalen Tabellenziffern auch Komma und Punkt so breit wie
// eine Ziffer – im Fließtext stand eine Lücke vor jedem Satzzeichen. Im Fließtext ist das Komma deutlich schmaler als
// in `t-meta` (Tabellenziffern, Komma so breit wie eine Ziffer).
test("Font „Based“: Komma und Punkt im Fließtext ohne Lücke, Zeiten behalten Tabellenziffern", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("based.appearance", JSON.stringify({ theme: "light", font: "based" })));
  await page.goto("/#prefs-appearance");
  await expect(page.getByTestId("settings-page")).toBeVisible();
  const widths = await page.evaluate(async () => {
    await document.fonts.load("450 13px 'Schibsted Grotesk'");
    await document.fonts.ready;
    const measure = (cls: string) => {
      const el = document.createElement("span");
      el.className = cls;
      el.textContent = "0,.";
      document.querySelector("[data-testid=settings-page]")!.appendChild(el);
      const w = (i: number) => { const r = document.createRange(); r.setStart(el.firstChild!, i); r.setEnd(el.firstChild!, i + 1); return r.getBoundingClientRect().width; };
      const out = { zero: w(0), comma: w(1), period: w(2), font: getComputedStyle(el).fontFamily };
      el.remove();
      return out;
    };
    return { desc: measure("t-desc"), meta: measure("t-meta") };
  });
  expect(widths.desc.font).toContain("Schibsted Grotesk");
  expect(widths.meta.comma, JSON.stringify(widths)).toBeGreaterThanOrEqual(widths.meta.zero);
  expect(widths.desc.comma, JSON.stringify(widths)).toBeLessThan(widths.meta.comma * 0.7);
  expect(widths.desc.period, JSON.stringify(widths)).toBeLessThan(widths.meta.period * 0.7);
  // Zeit und Anzahl: Tabellenziffern bleiben
  expect(await page.evaluate(() => { const el = document.createElement("span"); el.className = "t-meta"; document.body.appendChild(el); const v = getComputedStyle(el).fontVariantNumeric; el.remove(); return v; })).toBe("tabular-nums");
});

// BSD-571: Rest von BSD-562 – packages/database-ui setzte an `.dbui-root` und `.dbui-data` die Tabellenziffern erneut,
// mit Font „Based“ (Schibsted Grotesk) stand dort weiter eine Lücke vor Komma und Punkt („Nov 18 , 2026“). Titel und
// Datum sind proportional, Zahlenspalten behalten Tabellenziffern (ohne breites Komma) und fluchten rechts. Fotos mit BASED_SCREENSHOTS=1.
test("Font „Based“: keine Lücke vor Komma und Punkt in der Datenbank-Tabelle, Zahlen fluchten", async ({ page, browserName }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.addInitScript(() => { if (!localStorage.getItem("based.appearance")) localStorage.setItem("based.appearance", JSON.stringify({ theme: "light", font: "based" })); });
  await fresh(page);
  await expect(page.locator("html")).toHaveAttribute("data-typeface", "based");
  const blockID = await page.evaluate(async () => {
    interface Store {
      blocks: Map<string, { props?: { databaseID?: string } }>;
      databases: Map<string, Record<string, unknown>>;
      children(parent: string): string[];
      transact(name: string, f: (tx: { put(r: unknown): void; remove(k: string): void }) => void): void;
    }
    const b = (globalThis as unknown as { __based: { client: { command(c: unknown): Promise<string>; openPage(id: string): Promise<{ store: Store }> } } }).__based;
    const id = await b.client.command({ op: "createDatabase", rows: 3, title: "Punctuation" });
    const { store } = await b.client.openPage(id);
    const dbID = store.blocks.get(id)!.props!.databaseID!;
    const db = store.databases.get(dbID)!;
    const now = (Date.now() - 978_307_200_000) / 1000;
    const day = (d: number) => ({ date: { _0: { start: (new Date(2026, 10, d).getTime() - 978_307_200_000) / 1000, includeTime: false } } });
    const num = (n: number) => ({ number: { _0: n } });
    store.transact("Seed", (tx) => {
      for (const r of [...store.children("d:" + dbID)]) tx.remove("block:" + r);
      tx.put({ kind: "database", data: { ...db, properties: [{ id: "title", name: "Name", type: "title" }, { id: "when", name: "Date", type: "date", dateFormat: "MMM D, YYYY" }, { id: "n", name: "Amount", type: "number", numberFormat: "numberWithCommas" }] } });
      [["Plan, review and ship.", 18, 1234.56], ["Write notes, then rest.", 19, 12.34], ["Call Ada, Bob and Eve.", 20, 98765.25]].forEach(([t, d, n], i) =>
        tx.put({ kind: "block", data: { id: crypto.randomUUID(), type: "page", parent: "d:" + dbID, sk: "c0" + i, text: t, values: { when: day(d as number), n: num(n as number) }, createdAt: now, updatedAt: now } }));
    });
    return id;
  });
  await page.evaluate((id) => (globalThis as unknown as { __based: { history: { navigate(r: unknown): void } } }).__based.history.navigate({ name: "page", id }), blockID);
  const dateCell = page.locator(".dbui-table .dbui-data", { hasText: "Nov 18, 2026" }).first();
  await expect(dateCell).toBeVisible();
  const titleCell = page.locator(".dbui-table .dbui-cell.title", { hasText: "Plan, review and ship." }).first();
  await expect(titleCell).toBeVisible();
  await expect.poll(() => dateCell.evaluate((el) => document.fonts.check(`${getComputedStyle(el).fontWeight} ${getComputedStyle(el).fontSize} "Schibsted Grotesk"`))).toBe(true);
  // Breite eines Zeichens im Verhältnis zur Schriftgröße: Komma/Punkt proportional ≈ 0,27 em, tabellarisch ≈ 0,63 em
  const em = (loc: typeof dateCell, ch: string) => loc.evaluate((root, c) => {
    const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode() as Text | null; n; n = walk.nextNode() as Text | null) {
      const i = n.data.indexOf(c);
      if (i < 0) continue;
      const r = document.createRange();
      r.setStart(n, i);
      r.setEnd(n, i + 1);
      return r.getBoundingClientRect().width / parseFloat(getComputedStyle(n.parentElement!).fontSize);
    }
    return -1;
  }, ch);
  await expect.poll(() => em(dateCell, ",")).toBeGreaterThan(0);
  expect(await em(dateCell, ",")).toBeLessThan(0.4);
  expect(await em(titleCell, ",")).toBeGreaterThan(0);
  expect(await em(titleCell, ",")).toBeLessThan(0.4);
  expect(await em(titleCell, ".")).toBeLessThan(0.4);
  expect(await dateCell.evaluate((el) => getComputedStyle(el).fontVariantNumeric)).toBe("normal");
  // Zahlenspalte: Tabellenziffern, rechte Kanten und Dezimalpunkte stehen untereinander
  const nums = page.locator(".dbui-table .dbui-num");
  await expect(nums).toHaveCount(3);
  for (const v of await nums.evaluateAll((els) => els.map((el) => getComputedStyle(el).fontVariantNumeric))) expect(v).toBe("tabular-nums");
  const edges = await nums.evaluateAll((els) => els.map((el) => {
    const point = [...el.querySelectorAll(".dbui-punct")].find((p) => p.textContent === ".")!;
    return { right: el.getBoundingClientRect().right, point: point.getBoundingClientRect().left };
  }));
  for (const e of edges) {
    expect(Math.abs(e.right - edges[0]!.right), JSON.stringify(edges)).toBeLessThanOrEqual(1);
    expect(Math.abs(e.point - edges[0]!.point), JSON.stringify(edges)).toBeLessThanOrEqual(1);
  }
  // Komma und Punkt in der Zahl sind schmal (nur die Ziffern tabellarisch), der Wert liest sich unverändert
  await expect(nums.first()).toHaveText("1,234.56");
  expect(await em(nums.first(), ",")).toBeLessThan(0.4);
  expect(await em(nums.first(), ".")).toBeLessThan(0.4);
  // Formel-/Rollup-Zahlen (`dbui-tnum`) bleiben ebenfalls tabellarisch
  expect(await page.locator(".dbui-root").first().evaluate((root) => { const s = document.createElement("span"); s.className = "dbui-data dbui-tnum"; root.appendChild(s); const v = getComputedStyle(s).fontVariantNumeric; s.remove(); return v; })).toBe("tabular-nums");

  if (process.env.BASED_SCREENSHOTS === "1" && browserName === "chromium") {
    for (const theme of ["light", "dark"] as const) {
      await page.evaluate((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t, font: "based" })), theme);
      await page.reload();
      await expect(page.locator(".dbui-table .dbui-data", { hasText: "Nov 18, 2026" }).first()).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      await page.mouse.move(5, 815);
      await page.waitForTimeout(400);
      await page.screenshot({ path: `test-results/screens/web-db-font-based-punctuation-${theme}.png` });
    }
  }
});

// BSD-567: der Import-Dialog zeigt die Quellen als Liste (je App eine Zeile mit dem Weg zum Export). Die Liste rollt
// selbst – auch in 900 × 600 bleiben die Knöpfe sichtbar. Bildschirmfotos mit BASED_SCREENSHOTS=1.
test("Import-Dialog: Quellen als Liste, Knöpfe in allen Größen sichtbar (BSD-567)", async ({ page, browserName }) => {
  await fresh(page);
  await page.addInitScript(() => localStorage.setItem("based.appearance", JSON.stringify({ theme: "system", style: "default", marker: "butter", density: "comfortable", calm: false, agentDetails: false })));
  await page.reload();
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("navigation", { name: "Settings pages" }).getByRole("button", { name: "General", exact: true }).click();
  await page.getByRole("button", { name: "Import…" }).click();
  const dialog = page.getByRole("dialog", { name: "Import" });
  const list = dialog.getByTestId("import-sources");
  await expect(list).toBeHidden();
  await dialog.getByText("Where to find your export").click();
  await expect(list.locator("dt")).toHaveCount(15);
  await expect(list.locator("dt").first()).toHaveText("Notion");
  await expect(list.locator(".import-sources-row").filter({ hasText: "Obsidian" })).toContainText("Canvases and Excalidraw drawings become boards");
  for (const size of [{ width: 1280, height: 820 }, { width: 900, height: 600 }, { width: 1728, height: 1000 }]) {
    await page.setViewportSize(size);
    for (const name of ["Choose files…", "Choose folder…", "Close"]) await expect(dialog.getByRole("button", { name })).toBeInViewport({ ratio: 1 });
    await expect(dialog.getByRole("button", { name: /Connect Notion directly/ })).toBeInViewport();
    // Zeilen sind Text, nichts davon ist kleiner als 13 px.
    const small = await list.evaluate((el) => [...el.querySelectorAll("dt, dd")].filter((n) => parseFloat(getComputedStyle(n).fontSize) < 13).length);
    expect(small).toBe(0);
    if (process.env.BASED_SCREENSHOTS === "1" && browserName === "chromium") {
      for (const theme of ["light", "dark"] as const) {
        await page.emulateMedia({ colorScheme: theme });
        await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
        await page.waitForTimeout(250);
        await page.screenshot({ path: `test-results/screens/web-import-sources-${size.width}x${size.height}-${theme}.png` });
      }
    }
  }
});

// BSD-599: 900 × 600 mit Seitenleiste und offenem Chat lässt Home ~236 px. Vorher lief der Bogen (Mindestbreite
// 320 px) über Begrüßung und Composer, Text überdeckte Text, der Zeitraum-Umschalter ragte hinaus. Jetzt entfällt der
// Bogen in so schmaler Spalte; in der Startgröße mit Chat bleibt er. Seit BSD-607 schwebt das Panel in 900 × 600
// über Home, statt die Spalte zu stauchen.
test("Home neben dem offenen Chat: nichts überlappt, nichts ragt hinaus – 900 × 600 und 1280 × 820 (BSD-599)", async ({ page }) => {
  for (const theme of ["light", "dark"] as const) {
    await page.setViewportSize({ width: 1280, height: 820 });
    await page.goto("/");
    await page.evaluate((t) => { localStorage.clear(); localStorage.setItem("based.appearance", JSON.stringify({ theme: t, marker: "mint" })); }, theme);
    await page.reload();
    await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    // ChatDock wird nach der Shell geladen und registriert erst dann ⌘J.
    await expect(page.getByTestId("agent-button")).toBeVisible();
    await page.keyboard.press("ControlOrMeta+j");
    await expect(page.getByTestId("chat-panel")).toBeVisible();
    for (const [w, h] of [[1280, 820], [900, 600]] as const) {
      await page.setViewportSize({ width: w, height: h });
      const home = page.getByTestId("home");
      const box = async (sel: string) => (await home.locator(sel).first().boundingBox())!;
      await expect.poll(async () => (await box(".home-greet")).width, { message: `Begrüßung ${w}` }).toBeGreaterThan(0);
      // BSD-627: Ob das Panel schwebt, rechnet useChatFloats (dockLayout.ts) erst im resize-Ereignis nach. Gemessen
      // wird die fertige Anordnung, nicht das eine Bild dazwischen, in dem das Panel bei 900 noch andockt (unter Last
      // in der CI: Spalte bis x = 468, Umschalter bis 475).
      const chatDock = page.getByTestId("chat-dock");
      if (w === 900) await expect(chatDock).toHaveAttribute("data-floating");
      else await expect(chatDock).not.toHaveAttribute("data-floating");
      const panel = (await home.boundingBox())!;
      // nichts ragt seitlich aus der Spalte (Umschalter, Knöpfe im Kopf, Begrüßung, Composer)
      for (const sel of [".home-notes-row > *", ".home-greet", ".home-side", ".home-dock"]) {
        for (const b of await home.locator(sel).all()) {
          const r = await b.boundingBox();
          if (!r) continue; // schmal entfallen „Recent“ und der Hinweis
          expect(r.x + r.width, `${sel} in der Spalte (${w}, ${theme})`).toBeLessThanOrEqual(panel.x + panel.width + 0.5);
        }
      }
      expect(await home.evaluate((el) => el.scrollWidth <= el.clientWidth + 1), `kein waagrechtes Rollen (${w})`).toBe(true);
      if (w === 1280) {
        if (process.env.BASED_SCREENSHOTS === "1") await page.screenshot({ path: `test-results/screens/web-home-chat-open-${theme}.png` });
      } else {
        // BSD-607: in 900 × 600 schwebt das Panel über Home (wie die Seitenleiste unter 860 px), Home behält die
        // volle Spalte.
        expect(panel.width, `Home-Spalte bei schwebendem Chat (${theme})`).toBeGreaterThanOrEqual(480 - 2 * 12);
      }
      // In beiden Größen bleibt der Composer ohne Scrollen im Fenster.
      await expect.poll(async () => { const d = await box(".home-dock .composer"); return d.y + d.height; }, { message: `Composer im Fenster (${w}, ${theme})` }).toBeLessThanOrEqual(h + 0.5);
      // der Leertext der Liste überdeckt weder die Begrüßung noch den Composer (daneben oder untereinander)
      const empty = page.getByTestId("home-empty");
      if (await empty.isVisible()) {
        // In einer Spalte schwebt der Composer über dem Rollbereich: ans Ende gerollt liegt nichts mehr darunter.
        await home.locator(".home-inner").evaluate((el) => { el.scrollTop = el.scrollHeight; });
        const e = (await empty.boundingBox())!, greet = await box(".home-greet"), dock = await box(".home-dock");
        const apart = (b: typeof e) => e.x >= b.x + b.width - 0.5 || e.x + e.width <= b.x + 0.5 || e.y >= b.y + b.height - 0.5 || e.y + e.height <= b.y + 0.5;
        expect(apart(greet), `Leertext überdeckt die Begrüßung nicht (${w})`).toBe(true);
        expect(apart(dock), `Leertext überdeckt den Composer nicht (${w})`).toBe(true);
      }
    }
  }
});

test("Leerzustand: Trash zeigt die Icon-Kachel, Kalender und Agents sind sofort nutzbar", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await page.evaluate(() => { location.hash = "calendar"; });
  const cal = page.getByTestId("calendar-screen");
  await expect(cal.getByTestId("calendar-empty")).toHaveText("No events");
  await expect(cal.getByLabel("Time grid")).toBeVisible();
  await page.locator(".area-topbar").getByRole("button", { name: "New event" }).click();
  await expect(page.getByTestId("event-dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("event-dialog")).toBeHidden();
  await page.goto("/#trash");
  const empty = page.getByTestId("trash-empty");
  await expect(empty).toBeVisible();
  await expect(empty).toHaveClass(/based-empty/);
  await expect(empty.getByRole("heading", { name: "The Trash is empty" })).toBeVisible();
  const tile = (await empty.locator(".based-empty-icon").boundingBox())!;
  expect([tile.width, tile.height]).toEqual([40, 40]);
  const box = (await empty.boundingBox())!;
  expect(Math.abs(tile.x + tile.width / 2 - (box.x + box.width / 2))).toBeLessThanOrEqual(1);
  await page.goto("/#team");
  await expect(page.getByTestId("team-assignment").getByRole("textbox", { name: /^Task/ })).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

// Tastenkürzel sichtbar an der Hauptaktion (docs/design/elements.md „Button“, `keys`): die Kappe steht im Knopf,
// der Name des Knopfs bleibt das Label, und die Taste tut dasselbe wie der Klick.
test("Hauptaktion trägt ihr Tastenkürzel: „Assign task“ mit N, N öffnet dasselbe Formular", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/#team");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  const button = page.locator(".area-topbar").getByRole("button", { name: "Assign task", exact: true });
  await expect(button).toBeVisible();
  await expect(button.locator(".keycap")).toHaveText("N");
  expect((await button.boundingBox())!.height).toBe(32);
});

// Ein Kopf für alle Bereiche: der Titel steht überall auf derselben Höhe, damit er beim Wechsel nicht springt.
test("Kopf der Bereiche: Titel in Library, Notifications, Trash, Calendar, Agents, Connections und Tasks auf einer Höhe", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  const tops: Record<string, number> = {};
  for (const [hash, name] of [["library", "Pages"], ["notifications", "Notifications"], ["trash", "Trash"], ["calendar", /\d{4}$/], ["team", "Agents"], ["connections", "Connections"], ["tasks", "Task list"]] as const) {
    await page.evaluate((h) => { location.hash = h; }, hash);
    const h1 = page.getByRole("heading", { level: 1, name, exact: true });
    await expect(h1).toBeVisible();
    const box = (await h1.boundingBox())!;
    tops[hash] = Math.round(box.y + box.height / 2);
  }
  const values = Object.values(tops);
  expect(Math.max(...values) - Math.min(...values), JSON.stringify(tops)).toBeLessThanOrEqual(2);
});

// Tastenleiste (docs/design/elements.md „Tastenleiste“): bei aktivierter Einstellung dieselbe Leiste für jede Liste,
// und sie beginnt überall mit „J K move“ und „Enter open“.
test("Tastenleiste: Agents und Connections zeigen dieselbe Leiste, zuerst J K move, dann Enter open", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("based.showAreaKeys", "true"));
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  for (const [hash, id] of [["team", "team-keys"], ["connections", "connections-keys"]] as const) {
    await page.evaluate((h) => { location.hash = h; }, hash);
    const bar = page.getByTestId(id);
    await expect(bar).toBeVisible();
    await expect(bar).toHaveClass(/based-hints/);
    expect(await bar.locator(":scope > span").evaluateAll((els) => els.slice(0, 2).map((e) => e.textContent)), id).toEqual(["JKmove", expect.stringMatching(/^(Enter|↩)open( run)?$/)]);
    const box = (await bar.boundingBox())!;
    expect(box.x + box.width, id).toBeLessThanOrEqual(1280);
  }
});

// Board: der Name einer Spalte ist nie gekürzt, solange Platz ist („Not started“ stand als „Not sta…“ da, weil die
// unsichtbaren Knöpfe „Hide“ und „New“ Platz belegten). Darunter stehen die Tasten des Bereichs.
test("Tasks-Board: Spaltennamen ungekürzt, Tastenleiste unter der Ansicht", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/#tasks");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  const tracker = page.getByTestId("tasks-tracker");
  await tracker.getByRole("tab", { name: /Board/ }).first().click();
  const heads = tracker.locator(".dbui-board-head > :first-child");
  await expect(heads.first()).toBeVisible();
  const cut = await heads.evaluateAll((els) => els.filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent));
  expect(cut).toEqual([]);
  await expect(page.getByTestId("tasks-keys")).toContainText("new task");
  // Tasks zählt Tasks, nicht Seiten; fünf Spalten passen nicht: der Rand blendet aus, sobald es seitlich weitergeht
  await expect(tracker.locator(".dbui-rowcount")).toHaveText(/^\d+ tasks?$/);
  const board = tracker.locator(".dbui-board");
  if (await board.evaluate((e) => e.scrollWidth > e.clientWidth + 1)) await expect(board).toHaveAttribute("data-more-right", "");
});

test("Notifications: Einstellungen mit Namen statt Sinnbild (in „More“)", async ({ page }) => {
  await page.goto("/#notifications");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await areaMore(page);
  await expect(page.getByRole("menuitem", { name: "Notification settings…" })).toBeVisible();
});

// Datenbank als ganze Seite: Filter, Sortierung, Suche und Anzahl sind immer voll sichtbar (vorher 45 %), die Anzahl
// nennt ihre Einheit, und die Tasten der Tabelle stehen sichtbar im Fenster.
test("Ganze Datenbank: Werkzeuge voll sichtbar, „3 pages“, Tastenleiste im Fenster", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("based.showAreaKeys", "true"));
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  const id = await page.evaluate(() => (globalThis as unknown as { __based: { client: { command(c: unknown): Promise<string> } } }).__based.client.command({ op: "createDatabase", rows: 3, title: "Projects" }));
  await page.evaluate((i) => { location.hash = "page-" + i; }, id);
  const db = page.locator(".shell-database.full");
  await expect(db.getByLabel("Pages in view")).toHaveText("3");
  await expect(db.locator(".dbui-rowcount")).toHaveText("3 pages");
  await page.mouse.move(5, 5);
  for (const name of ["Filter", "Sort", "Search"]) {
    expect(await db.getByRole("button", { name, exact: true }).evaluate((e) => getComputedStyle(e).opacity), name).toBe("1");
  }
  const keys = page.getByTestId("database-keys");
  await expect(keys).toBeInViewport({ ratio: 1 });
  // ganz in der Fläche, nicht halb unter ihrem Rand (11.12.2026, 1280 × 820)
  const panel = (await page.locator("main.main").boundingBox())!;
  expect((await keys.boundingBox())!.y + (await keys.boundingBox())!.height).toBeLessThanOrEqual(panel.y + panel.height);
  await expect(keys).toContainText("row menu");
});

test("Agents: Aufgabe direkt mit Enter zuweisen, Shift+Enter für eine neue Zeile", async ({ page }) => {
  await page.goto("/#team");
  const form = page.getByTestId("team-assignment");
  const task = form.getByRole("textbox", { name: /^Task/ });
  await task.fill("Fasse die Woche zusammen");
  await task.press("Shift+Enter");
  await expect(form.getByTestId("team-assigned")).toHaveCount(0);
  await task.press("Enter");
  // Zugewiesen: das Formular schließt, der neue Lauf ist gewählt und steht in der Vorschau
  await expect(form).toBeHidden();
  await expect(page.getByTestId("agents-preview")).toContainText("Fasse die Woche zusammen");
});

// 11.12.2026: Der Composer auf Home bekam seine Regeln erst mit dem Chat (chat.css lädt nach): schmales Feld mit Ziehgriff.
test("Home: Composer-Feld über die ganze Breite, ohne Ziehgriff, auch bevor der Chat je offen war", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/#home");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  const field = page.locator("main .composer-input").first();
  await expect(field).toBeVisible();
  await expect(field).toHaveCSS("resize", "none");
  const own = (await field.boundingBox())!.width;
  const box = (await page.locator("main .composer-field").first().boundingBox())!.width;
  // seit 25. 12. 2026 hat der Text die ganze Breite, die Knöpfe stehen darunter
  expect(own).toBeGreaterThan(box * 0.9);
  expect(await field.evaluate((el) => el.scrollHeight <= el.clientHeight + 1)).toBe(true);
});

// 11.12.2026: Eine Suche mit drei Wörtern zeigt zuerst die Seiten; „Hand to the main agent“ nur, wenn nichts gefunden ist.
test("⌘K: gefundene Seiten vor „Hand to the main agent“, der nur ohne Treffer kommt", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/#home");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await page.keyboard.press("ControlOrMeta+k");
  await page.keyboard.type("sync server in Settings");
  const list = page.getByRole("listbox", { name: "Results" });
  await expect(list.getByRole("option").first()).toContainText("Welcome to Based");
  await expect(list.getByText(/Hand to the main agent/)).toHaveCount(0);
  await page.getByRole("combobox").or(page.getByRole("searchbox")).first().fill("plan quarterly zeppelin flights");
  await expect(list.getByText(/Hand to the main agent: plan quarterly zeppelin flights/)).toBeVisible();
});

// 11.12.2026 (Elijás Library, 20.424 Einträge): Phosphor-Icons standen als Text „phosphor:gear-fine:gray“ über der
// Checkbox, und die Anzahl las sich „20 , 424 items“ (Tabellenziffern tauschen auch das Komma).
test("Library: Phosphor-Icon als Bild, Anzahl ohne Lücke um das Komma", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/#chat");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await page.waitForFunction(() => "__basedChat" in globalThis);
  const out = await page.evaluate(async () => {
    const g = globalThis as unknown as { __based: { client: { command(c: unknown): Promise<string> } }; __basedChat: { controller: { o: { backend: { chatTool(n: string, i: unknown): Promise<{ text: string }> } } } } };
    const id = await g.__based.client.command({ op: "createPage", title: "Second Brain" });
    const r = await g.__basedChat.controller.o.backend.chatTool("update_page", { id, icon: "phosphor:gear-fine:gray" });
    await g.__based.client.command({ op: "seed", count: 1000 });
    return r.text;
  });
  expect(out).not.toMatch(/unknown|error/i);
  await page.goto("/#library");
  await page.getByRole("searchbox").first().fill("Second Brain");
  await expect(page.getByTestId("library-count")).toContainText(/of 1,0\d\d items/);
  await expect(page.getByTestId("library-count")).toHaveCSS("font-variant-numeric", "normal");
  const row = page.getByRole("listitem").filter({ hasText: "Second Brain" }).first();
  await expect(row).toBeVisible();
  await expect(row).not.toContainText("phosphor:");
  await expect(row.locator(".bx-phosphor-wrap")).toHaveCount(1);
});

// Neue Datenbank startet leer (11.12.2026, statt drei leerer Zeilen wie bei Notion): Anzahl stimmt mit dem Angelegten,
// „New“ steht sichtbar da.
test("Neue Datenbank: leer, „0 pages“, Knopf „New“", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await page.getByRole("button", { name: "Home" }).click();
  await createFromMenu(page, "New database");
  const db = page.locator(".shell-database.full");
  await expect(db.getByLabel("Pages in view")).toHaveText("0");
  await expect(db.locator(".dbui-new-row").first()).toBeVisible();
});

// Durchgang 12.12. („wirklich nutzbar“): Status muss man auf einen Blick sehen, Zahlen gehören an ihr Symbol.
async function seedRuns(page: Page) {
  await page.waitForFunction(() => "__basedTasks" in globalThis);
  await page.evaluate(async () => {
    type Client = { agents: (a: unknown) => Promise<{ id: string }> };
    const c = (globalThis as unknown as { __basedTasks: { runtime: { client: Client } } }).__basedTasks.runtime.client;
    const MAIN = "00000000-0000-4000-8000-0000000a6e17";
    const run = async (task: string, status: string, result: string) => {
      const r = await c.agents({ op: "assign", to: { agentID: MAIN }, task });
      await c.agents({ op: "updateRun", id: r.id, patch: { status, result } });
    };
    await run("Draft the launch plan", "done", "The plan is on the page.");
    await run("Compare competitor pricing", "failed", "No model is set up.");
    const w = await c.agents({ op: "assign", to: { agentID: MAIN }, task: "Clean up the wiki" });
    await c.agents({ op: "updateRun", id: w.id, patch: { status: "needsYou", approval: { callID: "c1", name: "trash_page", arguments: {} } } });
  });
}

test("Gescheiterter Lauf sieht auf Home nicht erledigt aus; Needs you hat in Agents einen sichtbaren Punkt", async ({ page }) => {
  await classicHome(page);
  await page.setViewportSize({ width: 1280, height: 820 });
  await fresh(page);
  await seedRuns(page);
  const failed = page.getByTestId("home-row").filter({ hasText: "Compare competitor pricing" });
  await expect(failed).toHaveAttribute("data-failed", "");
  await expect(failed).toContainText("Failed · No model is set up.");
  await expect(page.getByTestId("home-row").filter({ hasText: "Draft the launch plan" })).not.toHaveAttribute("data-failed", "");
  await page.evaluate(() => { location.hash = "#team"; });
  const needs = page.getByTestId("team-work").locator(".based-row[data-status='needsYou'] .status-circle").first();
  await expect(needs).toHaveAttribute("data-state", "needs");
});

test("Zahl an der Leiste sitzt an ihrem Symbol und hebt sich von der Leiste ab", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await fresh(page);
  await seedRuns(page);
  const btn = page.getByTestId("rail").getByRole("button", { name: /^Inbox/ });
  const badge = btn.locator(".nav-icon-badge");
  await expect(badge).toBeVisible();
  const b = (await badge.boundingBox())!, k = (await btn.boundingBox())!;
  // höchstens ein Viertel der Zahl ragt über die Kante des Knopfs
  expect(b.x + b.width).toBeLessThanOrEqual(k.x + k.width + b.width / 3);
  expect(b.y).toBeGreaterThanOrEqual(k.y - b.height / 3);
  // Die offene Leiste zeigt die Zahl als Text auf dem Hintergrund der Leiste.
  const [fg, bg] = await badge.evaluate((el) => {
    let background = getComputedStyle(el).backgroundColor;
    for (let parent = el.parentElement; parent && background === "rgba(0, 0, 0, 0)"; parent = parent.parentElement) {
      background = getComputedStyle(parent).backgroundColor;
    }
    return [getComputedStyle(el).color, background];
  });
  expect(fg).not.toBe(bg);
  expect(fg).not.toBe("rgba(0, 0, 0, 0)");
  // In der eingeklappten Icon-Leiste muss sich der Badge selbst abheben.
  await page.keyboard.press("ControlOrMeta+Backslash");
  await expect(page.getByTestId("rail")).toHaveClass("rail");
  await expect(badge).toBeVisible();
  expect(await badge.evaluate((el) => getComputedStyle(el).backgroundColor)).not.toBe(await page.getByTestId("rail").evaluate((el) => getComputedStyle(el).backgroundColor));
});

test("Tasks: leere Liste sagt „No tasks yet.“, nicht „pages“", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/#tasks");
  await expect(page.getByTestId("tasks-tracker")).toBeVisible();
  await expect(page.getByTestId("tasks-tracker")).toContainText("No tasks yet.");
});

test("Home: offene Aufgaben ohne Datum aus Tasks stehen unter „No date“; e hakt sie ab", async ({ page }) => {
  await classicHome(page);
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/#tasks");
  const tracker = page.getByTestId("tasks-tracker");
  await expect(tracker.getByRole("grid")).toBeFocused();
  await page.keyboard.press("n");
  await page.keyboard.type("Angebot an Kunde schicken");
  await page.keyboard.press("Enter");
  await expect(tracker.getByRole("row").filter({ hasText: "Angebot an Kunde schicken" })).toBeVisible();
  await page.evaluate(() => { location.hash = "#home"; });
  const group = page.locator("[data-testid='home-group'][data-group='open']");
  const row = group.getByTestId("home-row").filter({ hasText: "Angebot an Kunde schicken" });
  await expect(row).toBeVisible();
  await expect(group).toContainText("No date");
  await row.click();
  await expect(page.getByTestId("home-preview")).toContainText("no date");
  await page.keyboard.press("e");
  await expect(row).toHaveCount(0);
  await page.evaluate(() => { location.hash = "#tasks"; });
  await expect(tracker.getByRole("row").filter({ hasText: "Angebot an Kunde schicken" }).getByRole("button", { name: "Status: Completed" })).toBeVisible();
});

test("Tastatur: ? zeigt die Tastenkürzel; A in Agents weist ohne gewählten Agenten automatisch zu", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await fresh(page);
  await page.keyboard.press("?");
  await expect(page.getByTestId("shortcut-sheet")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("shortcut-sheet")).toHaveCount(0);
  await page.evaluate(() => { location.hash = "#team"; });
  await expect(page.getByRole("heading", { name: "Agents", level: 1 })).toBeVisible();
  const assignment = page.getByTestId("team-assignment");
  await expect(assignment).toBeVisible();
  await page.keyboard.press("a");
  await expect(assignment.getByTestId("team-assign-to")).toContainText("Main agent");
  await expect(assignment.getByRole("textbox", { name: /^Task/ })).toBeFocused();
});

test("Agents in 900 × 600: der Name des Agenten bleibt lesbar", async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 600 });
  await fresh(page);
  await seedRuns(page);
  await page.evaluate(() => { location.hash = "#team"; });
  const name = page.getByTestId("team-agents").locator(".based-choice-title").first();
  await expect(name).toHaveText("Main agent");
  expect(await name.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
});

test("Library zeigt ohne Filter Seiten und Datenbanken; Zeilen erst über den Typ-Filter", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await fresh(page);
  await page.evaluate(() => (globalThis as unknown as { __based: { client: { command: (c: unknown) => Promise<unknown> } } }).__based.client.command({ op: "createDatabase", rows: 3, title: "Reading list" }));
  await page.evaluate(() => { location.hash = "#library"; });
  const list = page.getByRole("list", { name: "Library items" });
  await expect(list.getByText("Reading list", { exact: true }).first()).toBeVisible();
  await expect(page.getByRole("button", { name: /^Type: Pages and databases/ })).toBeVisible();
  await expect(list.getByText("Row", { exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: /^Type:/ }).click();
  await page.getByRole("menuitem", { name: "All types" }).click();
  await expect(list.getByText("Row", { exact: true })).toHaveCount(3);
});

test("Tasks in 900 × 600: Ansichten bleiben einzeilig, „+“ steht daneben, die gewählte ist ganz sichtbar", async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 600 });
  await page.goto("/#tasks");
  const tracker = page.getByTestId("tasks-tracker");
  await expect(tracker.getByRole("tab").first()).toBeVisible();
  const tabs = tracker.getByRole("tablist", { name: "Views" });
  const add = tracker.getByRole("button", { name: "Add view" });
  const [list, plus] = [await tabs.boundingBox(), await add.boundingBox()];
  expect(Math.abs((plus!.y + plus!.height / 2) - (list!.y + list!.height / 2))).toBeLessThan(4);
  expect(plus!.x + plus!.width).toBeLessThanOrEqual((await tracker.boundingBox())!.x + (await tracker.boundingBox())!.width + 1);
  const last = tracker.getByRole("tab").last();
  await page.keyboard.press(String(await tracker.getByRole("tab").count()));
  await expect(last).toHaveAttribute("aria-selected", "true");
  const [box, bar] = [await last.boundingBox(), await tabs.boundingBox()];
  expect(box!.x + box!.width).toBeLessThanOrEqual(bar!.x + bar!.width + 1);
  await expect(tabs).not.toHaveAttribute("data-more-right", "");
});

test("Neue Eigenschaft: Menü schließt rechts mit dem „+“ ab und verdeckt es in 900 × 600 nicht", async ({ page }) => {
  for (const [width, height] of [[1280, 820], [900, 600]] as const) {
    await page.setViewportSize({ width, height });
    await page.goto("/");
    await page.waitForFunction(() => "__based" in globalThis);
    const id = await page.evaluate(() => (globalThis as unknown as { __based: { client: { command(c: unknown): Promise<string> } } }).__based.client.command({ op: "createDatabase", title: "Props" }));
    await page.goto("/#page-" + id);
    const add = page.getByRole("button", { name: "Add property" }).first();
    await add.click();
    const menu = page.getByRole("dialog", { name: "New property" });
    await expect(menu).toBeVisible();
    const [a, m] = [(await add.boundingBox())!, (await menu.boundingBox())!];
    expect(Math.abs(m.x + m.width - (a.x + a.width))).toBeLessThan(2);
    expect(m.y + m.height <= a.y || m.y >= a.y + a.height).toBe(true);
    await page.keyboard.press("Escape");
  }
});

test("Zeile per Maus öffnen: Fokus im Peek, ohne Titel gleich im Titel – Tippen löst keine App-Tasten aus", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  const id = await page.evaluate(() => (globalThis as unknown as { __based: { client: { command(c: unknown): Promise<string> } } }).__based.client.command({ op: "createDatabase", rows: 3, title: "Books" }));
  await page.evaluate((i) => { location.hash = "page-" + i; }, id);
  const row = page.locator("[role=row]").nth(1);
  await row.hover();
  await row.getByRole("button", { name: "Open" }).first().click();
  const title = page.getByTestId("row-peek").getByLabel("Row title");
  await expect(title).toBeFocused();
  await page.keyboard.type("Shape Up");
  await expect(title).toHaveValue("Shape Up");
  await expect(page.getByRole("dialog", { name: /create|new/i })).toHaveCount(0);
});

test("900 × 600: Chat-Modell über der Aktionszeile mit Senden, Customers-Suche über die volle Breite, Drive bietet „Google Drive“ an", async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 600 });
  await page.goto("/#chat");
  const field = page.getByTestId("chat-page").locator(".composer-field");
  const model = field.getByRole("group", { name: "Message context" }).getByTestId("model-setup").getByText("Set up a model", { exact: true });
  // Knapp über der Grenze, an der die Seitenleiste einklappt, brach Senden aus der Aktionszeile um (CI-Schrift, 12.12.).
  for (const width of [900, 880]) {
    await page.setViewportSize({ width, height: 600 });
    await expect(model).toBeInViewport({ ratio: 1 });
    await expect.poll(() => model.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
    await expectComposerRows(field);
  }
  await expect(page.getByText("no model set up", { exact: true })).toHaveCount(0);
  await page.setViewportSize({ width: 900, height: 600 });

  // Gesucht wird, sobald es etwas zu suchen gibt
  await page.evaluate(() => (globalThis as unknown as { __based: { client: { customers(q: object): Promise<unknown> } } }).__based.client.customers({ op: "createCompany", name: "Acme", domain: "acme.example" }));
  await page.goto("/#customers-companies");
  await expect(page.getByRole("searchbox", { name: "Search companies" })).toBeVisible();
  const [q, l] = [(await page.locator(".cust-search").boundingBox())!, (await page.locator(".cust-bar").boundingBox())!];
  expect(Math.abs(q.x - l.x)).toBeLessThan(2);
  expect(Math.abs(q.width - l.width)).toBeLessThan(2);

  await page.goto("/#drive");
  await expect(page.getByTestId("drive-nav-google")).toHaveText("Google Drive");
});

// Mac-Test 12.12.2026: In der Mac-App mit nur der Icon-Leiste lag die Ampel (Schließen, Ausblenden, Vergrößern) über
// der linken oberen Ecke der Seite. Wie bei ausgeblendeter Leiste steht die Seite jetzt unter einer eigenen Zeile.
test("Mac-Hülle, nur Icon-Leiste: die Seite beginnt unter der Zeile der Ampel", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await fresh(page);
  await page.evaluate(() => { document.documentElement.dataset.shell = "desktop"; });
  await page.keyboard.press("Control+Backslash");
  await expect(page.locator("html")).toHaveAttribute("data-sidebar", "rail");
  const top = (await page.locator(".panel").first().boundingBox())!.y;
  // Ampel in tauri.conf.json: y 26 (Mitte), Knöpfe 12 px hoch → bis etwa 32 px
  expect(top).toBeGreaterThanOrEqual(36);
});

// 14.12.2026 (Listen und Datenbanken dichter): Tabellenzeile `md` hoch, Werkzeuge an der Zeile, ⌘D / ⌘⌫ mit Undo.
test("Datenbank: Zeile 32 px, Duplizieren und Löschen an der Zeile und per Taste", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  const id = await page.evaluate(() => (globalThis as unknown as { __based: { client: { command(c: unknown): Promise<string> } } }).__based.client.command({ op: "createDatabase", rows: 3, title: "Dense" }));
  await page.evaluate((i) => { location.hash = "page-" + i; }, id);
  const rows = page.locator(".dbui-vrow[data-row-id]");
  await expect(rows).toHaveCount(3);
  expect(await rows.first().evaluate((e) => e.getBoundingClientRect().height)).toBe(32);
  // Werkzeuge erscheinen beim Überfahren, im Fenster
  await rows.nth(1).hover();
  const dup = rows.nth(1).getByRole("button", { name: /^Duplicate/ });
  await expect(dup).toBeInViewport();
  await dup.click();
  await expect(rows).toHaveCount(4);
  await rows.nth(1).hover();
  await rows.nth(1).getByRole("button", { name: /^Delete/ }).click();
  await expect(rows).toHaveCount(3);
  await expect(page.getByTestId("deleted-bar")).toContainText("Deleted 1 page");
  // Tastatur: Zelle wählen, ⌘D, ⌘⌫, Undo
  await rows.first().locator(".dbui-cell").nth(1).click();
  await page.keyboard.press("Escape");
  await page.keyboard.press("ControlOrMeta+d");
  await expect(rows).toHaveCount(4);
  await page.keyboard.press("ControlOrMeta+Backspace");
  await expect(rows).toHaveCount(3);
  await page.getByTestId("deleted-bar").getByRole("button", { name: /Undo/ }).click();
  await expect(rows).toHaveCount(4);
  await expect(page.getByTestId("database-keys")).toContainText("duplicate");
});

test("Listen: Home, Inbox und Agents dicht (md), Titel ab 14 px", async ({ page }) => {
  await classicHome(page);
  await page.setViewportSize({ width: 1280, height: 820 });
  await fresh(page);
  await seedRuns(page);
  for (const hash of ["#home", "#notifications", "#team"]) {
    await page.evaluate((h) => { location.hash = h; }, hash);
    if (hash !== "#home") await expect(page.getByRole("heading", { level: 1, name: hash === "#notifications" ? "Notifications" : "Agents", exact: true })).toBeVisible();
    const row = hash === "#home" ? page.getByTestId("home-row").filter({ hasText: "Compare competitor pricing" }) : page.locator(".panel .based-row").first();
    await expect(row, hash).toBeVisible();
    const title = row.locator(".based-row-title");
    expect(await title.evaluate(el => parseFloat(getComputedStyle(el).fontSize)), hash).toBeGreaterThanOrEqual(14);
    if (hash === "#home") {
      // Fertiges hat in der schmalen Agenda seit 25. 12. 2026 zwei Zeilen: das Ergebnis steht unter dem Titel (daneben blieb
      // ihm ein halbes Wort), nichts überdeckt sich. Alle anderen Einträge haben eine.
      const detail = row.locator(".based-row-desc");
      await expect(detail).toContainText("Failed · No model is set up.");
      const t = (await title.boundingBox())!, d = (await detail.boundingBox())!, r = (await row.boundingBox())!;
      expect(d.y).toBeGreaterThanOrEqual(t.y + t.height - 1);
      expect(d.x + d.width).toBeLessThanOrEqual(r.x + r.width);
      expect(r.height).toBe(56); // wie die zweizeilige Zeile im Eingang
    } else {
      // Der Eingang hat seit 22. 12. 2026 zwei Zeilen je Eintrag (nach Linear), alle anderen Listen eine.
      expect((await row.boundingBox())!.height, hash).toBe(hash === "#notifications" ? 56 : 32);
    }
  }
});

// Elija 15.12.2026 („da passt das nicht vom allgemeinen Aufbau“): ein Gerüst für alle Bereiche – die Bereiche in der
// Icon-Leiste tragen ihren Namen, neben der Icon-Leiste steht genau eine Leiste (auch in Einstellungen und Chat), um
// den Inhalt liegt kein Fokusrahmen, und der Pfad wiederholt den Bereich nicht.
test("Gerüst: Namen in der Leiste, eine Leiste je Bereich, kein Rahmen um den Inhalt, Pfad ohne Doppelung", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await fresh(page);
  const rail = page.getByTestId("rail");
  // 22.12.2026: die offene Leiste trägt immer Namen, ohne Einstellung.
  for (const name of ["Inbox", "Home", "Library", "Tasks", "Mail", "Calendar"]) {
    await expect(rail.locator(".rail-label", { hasText: new RegExp(`^${name}$`) })).toBeVisible();
  }
  // Namen passen in die offene Leiste (nicht gekürzt)
  const cut = await rail.locator(".rail-label").evaluateAll((els) => els.filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent));
  expect(cut).toEqual([]);

  await page.goto("/#settings");
  const side = page.getByRole("navigation", { name: "Settings pages" });
  await expect(side.getByRole("button", { name: "Back" })).toBeVisible();
  await expect(side.getByText("Appearance", { exact: true })).toBeVisible();
  await expect(page.locator(".sidebar .tree")).toBeHidden();
  await expect(page.getByRole("navigation", { name: "Workspace" })).toBeHidden();
  await expect(page.locator(".panel .settings-nav")).toHaveCount(1);

  await page.goto("/#team");
  await expect(page.locator(".area-topbar").getByRole("navigation", { name: "Breadcrumb" })).toHaveText("Agents");
  await page.locator("main .panel").first().focus();
  expect(await page.locator("main .panel").first().evaluate((el) => getComputedStyle(el).outlineStyle)).toBe("none");

  await page.goto("/#customers");
  // Der Bereich steht seit 26.12.2026 als Kopf über seiner Spalte, nicht noch einmal im Pfad.
  await expect(page.getByTestId("area-column-head")).toHaveText("Library");
  await expect(page.locator(".area-topbar").locator(".crumb-label")).toHaveCount(0);
});

// Elija 15.12.2026 (Bedienung): Rechtsklick auf eine Aufgabe zeigte nur „Search… / New page“ – die Tabelle hatte als
// einzige Ansicht kein Zeilenmenü am Rechtsklick. Jetzt dasselbe Zeilenmenü wie am „⋯“, mit Status direkt setzen.
test("Tabelle: Rechtsklick auf eine Zeile öffnet das Zeilenmenü, Status direkt setzen", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await fresh(page);
  await page.goto("/#tasks");
  const tracker = page.getByTestId("tasks-tracker");
  await tracker.getByRole("button", { name: "New", exact: true }).last().click();
  await page.waitForFunction(() => { const a = document.activeElement as HTMLElement | null; return !!a && (a.tagName === "INPUT" || a.tagName === "TEXTAREA" || a.isContentEditable); });
  await page.keyboard.type("Angebot schreiben");
  await page.keyboard.press("Enter");
  const row = tracker.getByRole("row").filter({ hasText: "Angebot schreiben" });
  await expect(row).toBeVisible();
  await page.keyboard.press("Escape");
  await row.getByRole("gridcell").filter({ hasText: "Angebot schreiben" }).click({ button: "right" });
  const menu = page.getByRole("menu", { name: "Row actions" });
  await expect(menu).toBeVisible();
  await expect(page.getByRole("menu", { name: "Context menu" })).toHaveCount(0);
  await expect(menu.getByRole("menuitem", { name: /^Open/ })).toBeVisible();
  await menu.getByRole("menuitem", { name: /^Status/ }).click();
  const set = page.getByRole("menu", { name: "Set Status" });
  await set.getByRole("menuitem", { name: "In progress" }).click();
  await expect(set).toHaveCount(0);
  await expect(row.getByRole("button", { name: "Status: In progress" })).toBeVisible();
});

test("Tasks: Buchstaben sind Befehle und überschreiben den Namen nicht, F2 benennt um, ⌘K nennt die Aufgabe „Task“", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await fresh(page);
  await page.goto("/#tasks");
  const tracker = page.getByTestId("tasks-tracker");
  const typing = () => page.waitForFunction(() => { const a = document.activeElement as HTMLElement | null; return !!a && (a.tagName === "INPUT" || a.tagName === "TEXTAREA" || a.isContentEditable); });
  await tracker.getByRole("button", { name: "New", exact: true }).last().click();
  await typing();
  await page.keyboard.type("Angebot schreiben");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Escape");
  const row = tracker.getByRole("row").filter({ hasText: "Angebot schreiben" });
  await expect(tracker.locator("[role=grid][data-editing]")).toHaveCount(0);
  await page.keyboard.press("j");
  await expect(tracker.locator("[role=grid]")).toBeFocused();
  // Ein Buchstabe ohne Befehl (B, Q) öffnete das Feld und ersetzte den Namen
  await page.keyboard.press("b");
  await page.keyboard.press("q");
  await expect(tracker.locator("[role=grid][data-editing]")).toHaveCount(0);
  await expect(row).toBeVisible();
  await page.keyboard.press("F2");
  await typing();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("Angebot senden");
  await page.keyboard.press("Enter");
  await expect(tracker.getByRole("row").filter({ hasText: "Angebot senden" })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.keyboard.press("ControlOrMeta+k");
  await page.keyboard.type("Angebot");
  const hit = page.getByRole("option").filter({ hasText: "Angebot senden" });
  await expect(hit).toBeVisible();
  await expect(hit.locator(".qf-kind")).toHaveText("Task");
});

test("Tastenleiste: in jedem Bereich fest am Fuß der Fläche, an derselben Stelle", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("based.showAreaKeys", "true"));
  for (const size of [{ width: 1280, height: 820 }, { width: 900, height: 600 }]) {
    await page.setViewportSize(size);
    await fresh(page);
    const seen: Array<{ left: number; bottom: number }> = [];
    for (const [hash, id] of [["tasks", "tasks-keys"], ["team", "team-keys"], ["connections", "connections-keys"], ["calendar", "calendar-keys"], ["drive", "drive-keys"], ["customers", "people-keys"], ["calls", "calls-keys"]] as const) {
      await page.goto("/#" + hash);
      const keys = page.getByTestId(id);
      await expect(keys).toBeVisible();
      const at = await keys.evaluate((el) => {
        const foot = el.parentElement!, panel = foot.parentElement!;
        const f = foot.getBoundingClientRect(), p = panel.getBoundingClientRect();
        return { foot: foot.className, panel: panel.className, left: Math.round(el.getBoundingClientRect().left - p.left), bottom: Math.round(p.bottom - f.bottom) };
      });
      expect(at.foot, hash).toBe("area-keys");
      expect(at.panel, hash).toContain("panel");
      expect(at.bottom, hash).toBe(0);
      seen.push({ left: at.left, bottom: at.bottom });
    }
    expect(new Set(seen.map((s) => s.left)).size).toBe(1);
  }
});

test("Aufgabe an Agent ohne Modell: die Eingabe sagt es vorher, die Tabelle in Tasks zeigt „Failed“ an der Zeile", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await fresh(page);
  await page.goto("/#team");
  await page.getByTestId("team-agents").getByRole("button", { name: /^Main agent/ }).click();
  await page.locator(".area-topbar").getByRole("button", { name: /^Assign task/ }).click();
  const dialog = page.getByTestId("team-assignment");
  await expect(dialog.getByTestId("team-no-model")).toContainText("No model is set up yet");
  await dialog.getByRole("textbox", { name: "Task" }).fill("Offene Aufgaben zusammenfassen");
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect(dialog).toBeHidden();
  await page.goto("/#tasks");
  const row = page.getByTestId("tasks-tracker").getByRole("row").filter({ hasText: "Offene Aufgaben" });
  await expect(row.getByTestId("task-agent-badge")).toContainText("Failed");
});

// Audit 21.12.2026
test("Sidebar labels keep their descenders, and route headings show no focus ring", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/#library");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  const labels = page.locator(".rail-label:visible");
  await expect(labels.first()).toBeVisible();
  expect(await labels.evaluateAll((all) => all.filter((e) => e.scrollHeight > e.clientHeight).map((e) => e.textContent))).toEqual([]);
  const heading = page.locator("[data-route-focus]").first();
  await expect(heading).toBeFocused();
  await expect(heading).toHaveCSS("outline-style", "none");
});

test("Tasks: the switcher stays on a phone screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/#tasks");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  const box = await page.locator(".area-actions").boundingBox();
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  for (const child of await page.locator(".area-actions > *").all()) {
    const b = await child.boundingBox();
    if (b) expect(b.x + b.width).toBeLessThanOrEqual(390);
  }
});

// 22.12.2026 (Elija: „funktionen und buttons oft sehr random“): elements.md „Ordnung der Knöpfe“.
test("Ordnung der Knöpfe: im Kopf jedes Bereichs höchstens ein Textknopf mit N, „More“ ganz rechts", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await fresh(page);
  const areas: Record<string, string | undefined> = {
    home: "New idea", notifications: "New idea", library: "New page", tasks: "New task", calendar: "New event", meetings: "New meeting",
    // Companies, Drive, Squads und Plans sind hier leer: dort steht der Knopf in der Mitte statt im Kopf (review-library.spec).
    calls: "New meeting", customers: "New person", "customers-companies": undefined, drive: undefined, team: "Assign task",
    "team-runs": "Assign task", "team-squads": undefined, "team-routines": "New routine", "team-plans": undefined, "team-projects": "New project",
    graph: undefined, trash: undefined,
  };
  for (const [hash, label] of Object.entries(areas)) {
    await page.evaluate((h) => { location.hash = h; }, hash);
    // Home und Notifications haben beide „New idea“. Erst nach dem Wechsel die neue Leiste messen.
    if (hash === "notifications") await expect(page.getByTestId("notifications-screen")).toBeVisible();
    const bar = page.locator(".area-topbar");
    const text = bar.locator("[data-area-actions] button").filter({ hasText: /[a-z]{2}/ });
    if (label) {
      await expect(text, hash).toHaveCount(1);
      await expect(text, hash).toContainText(label);
      await expect(text.locator("kbd"), hash).toHaveText(label === "New idea" ? "Q" : "N");
    } else await expect(text, hash).toHaveCount(0);
    // „More“ ist, wo es das gibt, das letzte Element der Zeile.
    const more = bar.locator("[data-area-more] button");
    if (await more.count()) {
      await expect(more).toBeVisible();
      await expect.poll(() => more.evaluate(el => {
        const buttons = el.closest("[data-testid=area-topbar]")!.querySelectorAll("button");
        return Math.max(...Array.from(buttons, b => b.getBoundingClientRect().right)) - el.getBoundingClientRect().right;
      }), { message: hash }).toBeLessThanOrEqual(1);
    }
  }
});

test("Agents: die Auswahl der Agenten ist in jeder Fensterbreite eine senkrechte Liste", async ({ page }) => {
  await fresh(page);
  await page.evaluate(async () => {
    const { client } = (globalThis as unknown as { __based: { client: { agents: (q: unknown) => Promise<unknown> } } }).__based;
    for (const name of ["Researcher", "Writer", "Planner"]) await client.agents({ op: "createAgent", input: { name } });
    location.hash = "#team";
  });
  const who = page.getByRole("navigation", { name: "Choose an agent" });
  for (const [width, height] of [[1728, 1000], [1280, 820], [900, 600], [720, 600]] as const) {
    await page.setViewportSize({ width, height });
    await expect(who.getByRole("button", { name: /Planner/ })).toBeAttached();
    const rows = await who.locator(".agents-list .based-choice").evaluateAll((els) => els.map((el) => { const r = el.getBoundingClientRect(); return { x: Math.round(r.x), y: r.y, bottom: r.bottom }; }));
    expect(rows.length, `${width}`).toBeGreaterThan(2);
    for (let i = 1; i < rows.length; i++) {
      expect(rows[i]!.x, `${width}`).toBe(rows[0]!.x);
      expect(rows[i]!.y, `${width}`).toBeGreaterThanOrEqual(rows[i - 1]!.bottom - 1);
    }
    expect(await who.evaluate((el) => el.scrollWidth - el.clientWidth), `${width}`).toBeLessThanOrEqual(0);
  }
});
