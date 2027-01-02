import { expect, test, type Page } from "@playwright/test";
import { openMoreArea } from "./more-areas.js";

// Separate shortcuts, movable destinations and persistent workspace tools.

async function ready(page: Page) {
  await page.setViewportSize({ width: 1400, height: 900 });
  await page.goto("/");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
}

const nav = (page: Page) => page.getByRole("navigation", { name: "Workspace" });
// Elija 11.12.2026 (Aufbau wie Macro): oben steht eine Icon-Leiste mit einem Knopf je Bereich; der Name ist das Label.
const topNames = (page: Page) => nav(page).getByTestId("rail").locator(":scope > .rail-btn:not(.rail-create,.rail-show,[aria-label=Search])").evaluateAll((bs) => bs.map((b) => (b.getAttribute("aria-label") ?? "").split(",")[0]!));
// Direct destinations stay in place as their secondary columns change.
const ALL = ["Home", "Inbox", "Chat", "Projects", "Tasks", "Calendar", "Mail", "Library", "Agents"];

test("Leiste: eine beschriftete Zeile je Bereich; unten Trash und Settings; Graph und Coding bleiben über More und ⌘K erreichbar", { tag: "@smoke" }, async ({ page, browserName }) => {
  await ready(page);
  expect(await topNames(page)).toEqual(ALL);
  const tools = nav(page).getByRole("group", { name: "Workspace tools" });
  // Gespeichert ist der Normalfall: nichts zu sehen. Das WebKit der Tests hat keinen Speicher (BSD-416), dort steht „Not saved“ zu Recht.
  const saved = browserName === "chromium";
  await expect(nav(page).getByTestId("sync-status")).toHaveAttribute("data-state", saved ? "local" : "memory");
  await expect(nav(page).getByTestId("sync-status")).toHaveClass(saved ? "sr-only" : "synced");
  await expect(tools.getByRole("button")).toHaveCount(2);
  await expect(nav(page).getByRole("button", { name: "Coding" })).toHaveCount(0);
  // Graph steht nicht in der Leiste, sondern in der Spalte der Library; „More“ gibt es hier nicht.
  await expect(nav(page).getByTestId("rail").getByRole("button", { name: "Graph" })).toHaveCount(0);
  await expect(nav(page).getByTestId("rail-more")).toHaveCount(0);
  // Jeder Bereich zeigt seinen Namen, nichts ist gekürzt; der Seitenbaum steht darunter in derselben Leiste.
  expect(await nav(page).getByTestId("rail").locator(".rail-label").evaluateAll((els) => els.filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent))).toEqual([]);
  const rail = (await nav(page).getByTestId("rail").boundingBox())!;
  await expect(nav(page).getByRole("button", { name: "Search", exact: true })).toBeVisible();
  expect((await nav(page).getByRole("tree", { name: "Pages" }).boundingBox())!.y).toBeGreaterThanOrEqual(rail.y + rail.height);

  // Create öffnet die Liste „New…“
  await nav(page).getByRole("button", { name: "Create" }).click();
  await expect(page.getByRole("dialog", { name: /New/ }).or(page.getByTestId("new-palette"))).toBeVisible();
  await page.keyboard.press("Escape");

  // Jeder Bereich öffnet sich aus der Leiste und ist dann der aktive Knopf
  for (const [name, url] of [["Tasks", /#tasks/], ["Calendar", /#calendar/], ["Agents", /#team/], ["Library", /#library/]] as const) {
    await nav(page).getByRole("button", { name, exact: true }).click();
    await expect(page).toHaveURL(url);
    await expect(nav(page).getByRole("button", { name, exact: true })).toHaveAttribute("aria-current", "page");
  }
  await expect(page.getByTestId("calendar-screen")).toHaveCount(0);
  await nav(page).getByRole("button", { name: "Calendar", exact: true }).click();
  // Ein frischer Workspace hat bereits den beschreibbaren Based-Kalender, auch ohne externes Konto.
  const calendar = page.getByTestId("calendar-screen");
  const title = calendar.locator(".cal-period");
  await expect(title).toBeVisible();
  await expect(title).toHaveText(/\d/);
  const grid = calendar.locator('[aria-label="Time grid"]');
  await expect(grid).toBeVisible();
  await expect(grid).toHaveAttribute("data-count", "7");
  const createEvent = page.getByTestId("area-topbar").getByRole("button", { name: /^New event/ });
  await expect(createEvent).toBeEnabled();
  await createEvent.click();
  const editor = page.getByTestId("event-dialog");
  await expect(editor.getByLabel("Title")).toBeVisible();
  await editor.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(editor).toBeHidden();
  await expect(grid).toBeVisible();

  // Graph aus der Spalte der Library, und zurück; Chat und Projects haben feste eigene Plätze
  await nav(page).getByRole("button", { name: "Agents", exact: true }).click();
  await nav(page).getByRole("button", { name: "Chat", exact: true }).click();
  await expect(page).toHaveURL(/#chat/);
  await expect(nav(page).getByRole("button", { name: "Agents", exact: true })).not.toHaveAttribute("aria-current", "page");
  await expect(nav(page).getByRole("button", { name: "Chat", exact: true })).toHaveAttribute("aria-current", "page");
  await nav(page).getByRole("button", { name: "Tasks", exact: true }).click();
  await nav(page).getByRole("button", { name: "Projects", exact: true }).click();
  await expect(page).toHaveURL(/#team-projects/);
  await expect(nav(page).getByRole("button", { name: "Tasks", exact: true })).not.toHaveAttribute("aria-current", "page");
  await expect(nav(page).getByRole("button", { name: "Projects", exact: true })).toHaveAttribute("aria-current", "page");
  await nav(page).getByRole("button", { name: "Library" }).click();
  await expect(page.getByTestId("library")).toBeVisible();
  await openMoreArea(page, "graph");
  await expect(page.getByTestId("graph")).toBeVisible();
  await nav(page).getByRole("button", { name: "Library" }).click();
  await expect(page.getByTestId("library")).toBeVisible();

  // ⌘K: Befehle
  for (const [q, label, url] of [["tasks", "All tasks", /#tasks/], ["graph", "Graph", /#graph/], ["sett", "Settings", /#appearance|#settings|#prefs/], ["trash", "Trash", /#trash/]] as const) {
    await page.keyboard.press("ControlOrMeta+k");
    await page.getByLabel("Search pages").fill(q);
    await expect(page.getByTestId("qf-command").first()).toContainText(label);
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(url);
  }
});

test("Rechtsklick: oben anpinnen, ausblenden, wieder zeigen – bleibt nach Neuladen", { tag: "@smoke" }, async ({ page }) => {
  await ready(page);
  const tools = nav(page).getByRole("group", { name: "Workspace tools" });
  await tools.getByRole("button", { name: /^Trash/ }).click({ button: "right" });
  const menu = page.getByTestId("nav-menu");
  await menu.getByRole("menuitem", { name: "Pin to top" }).click();
  await expect(tools.getByRole("button", { name: /^Trash/ })).toHaveCount(0);
  expect(await topNames(page)).toEqual([...ALL, "Trash"]);

  // Graph über „Show in sidebar“ zeigen, Mail ausblenden
  await nav(page).getByRole("button", { name: /^Mail/ }).click({ button: "right" });
  await menu.getByRole("menuitemcheckbox", { name: "Graph" }).click();
  await nav(page).getByRole("button", { name: /^Mail/ }).click({ button: "right" });
  await menu.getByRole("menuitem", { name: "Hide from sidebar" }).click();
  await page.reload();
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  expect(await topNames(page)).toEqual([...ALL.filter(name => name !== "Mail"), "Trash", "Graph"]);

  // Trash zurück nach unten
  await nav(page).getByTestId("rail").locator(":scope > .rail-btn[aria-label^=Trash]").click({ button: "right" });
  await menu.getByRole("menuitem", { name: "Move back to the bottom" }).click();
  await expect(tools.getByRole("button", { name: /^Trash/ })).toBeVisible();
});

// Checkliste (docs/quality/checklist.md): die neue Hülle (Icon-Leiste + Bereichsleiste) und der Bereich Calendar in
// drei Größen, hell und dunkel. Nichts ragt aus dem Fenster, jeder Knopf der Leiste ist mindestens 32 × 32 und überlappt keinen anderen.
for (const theme of ["light", "dark"] as const) {
  test(`Hülle: Leiste und Calendar in drei Größen (${theme})`, async ({ page, browserName }) => {
    await page.addInitScript((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
    for (const [width, height] of [[1280, 820], [900, 600], [1728, 1000]] as const) {
      await ready(page);
      await page.setViewportSize({ width, height });
      const rail = page.getByTestId("rail");
      // Nach dem Größenwechsel faltet die Leiste neu (ein Zeichnen später): erst warten, bis nichts mehr hinausragt.
      await expect.poll(async () => { const b = (await rail.boundingBox())!; return b.y + b.height; }, `${width}`).toBeLessThanOrEqual(height);
      const boxes = await rail.getByRole("button").evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return { name: e.getAttribute("aria-label"), named: e.classList.contains("rail-named"), x: r.x, y: r.y, w: r.width, h: r.height }; }));
      // alle Bereiche; „More“ nur im schmalen Fenster, wo die Spalte des Bereichs keinen Platz hat
      expect(boxes.length).toBe(ALL.length + (width < 1120 ? 1 : 0));
      expect(await topNames(page)).toEqual(ALL);
      for (const [i, b] of boxes.entries()) {
        expect(b.w).toBeGreaterThanOrEqual(32);
        expect(b.h).toBeGreaterThanOrEqual(32);
        for (const earlier of boxes.slice(0, i)) {
          expect(b.x >= earlier.x + earlier.w || b.y >= earlier.y + earlier.h).toBe(true);
        }
      }
      const tools = nav(page).getByRole("group", { name: "Workspace tools" });
      await expect(tools.getByRole("button", { name: "Settings" })).toBeInViewport();
      await expect(tools.getByRole("button", { name: /^Trash/ })).toBeInViewport();
      await rail.getByRole("button", { name: "Calendar" }).click();
      await expect(page.getByTestId("calendar-screen")).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${width}`).toBe(true);
      if (browserName !== "chromium") continue;
      await page.mouse.move(700, 450);
      await page.waitForTimeout(200);
      await page.screenshot({ path: `test-results/screens/web-shell-calendar-${width}x${height}-${theme}.png` });
      await rail.getByRole("button", { name: "Home" }).click();
      await page.mouse.move(700, 450);
      await page.waitForTimeout(200);
      await page.screenshot({ path: `test-results/screens/web-shell-home-${width}x${height}-${theme}.png` });
    }
  });
}

// Feedback 11. 11.: Search, Home, Chat … ließen sich nicht umsortieren. Ziehen sortiert um und verschiebt zwischen
// oben und der Icon-Zeile im Fuß; bleibt nach dem Neuladen; „Reset sidebar“ stellt den Anfang wieder her.
test("Einträge ziehen: oben umsortieren, in den Fuß und zurück; bleibt nach Neuladen; Reset", async ({ page }) => {
  await ready(page);
  const tools = nav(page).getByRole("group", { name: "Workspace tools" });
  const top = () => topNames(page);
  const footer = () => tools.getByRole("button").evaluateAll((bs) => bs.map((b) => (b.getAttribute("aria-label") ?? "").split(",")[0]));
  const item = (name: string) => nav(page).getByTestId("rail").locator(`:scope > .rail-btn[aria-label^="${name}"]`);
  const drag = async (from: import("@playwright/test").Locator, to: import("@playwright/test").Locator, at: (b: { width: number; height: number }) => { x: number; y: number }) => {
    const f = (await from.boundingBox())!, t = (await to.boundingBox())!;
    const p = at(t);
    await page.mouse.move(f.x + f.width / 2, f.y + f.height / 2);
    await page.mouse.down();
    await page.mouse.move(f.x + f.width / 2 + 4, f.y + f.height / 2 + 4, { steps: 4 });
    await page.mouse.move(t.x + p.x, t.y + p.y, { steps: 8 });
    await page.mouse.move(t.x + p.x + 1, t.y + p.y, { steps: 2 });
    await page.mouse.up();
  };
  expect(await top()).toEqual(ALL);
  // die Leiste steht senkrecht: oberer Rand = davor, unterer Rand = danach
  await drag(item("Calendar"), item("Home"), (b) => ({ x: b.width / 2, y: 4 }));
  await expect.poll(top).toEqual(["Calendar", ...ALL.filter(n => n !== "Calendar")]);
  await drag(tools.getByRole("button", { name: /^Trash/ }), item("Home"), (b) => ({ x: b.width / 2, y: b.height - 4 }));
  await expect.poll(top).toEqual(["Calendar", "Home", "Trash", "Inbox", "Chat", "Projects", "Tasks", "Mail", "Library", "Agents"]);
  await expect.poll(footer).toEqual(["Settings"]);
  // am Fuß stehen die Werkzeuge nebeneinander: linker Rand = davor
  await drag(item("Calendar"), tools.getByRole("button", { name: "Settings" }), (b) => ({ x: 4, y: b.height / 2 }));
  for (const reload of [false, true]) {
    if (reload) {
      await page.reload();
      await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
    }
    await expect.poll(top).toEqual(["Home", "Trash", "Inbox", "Chat", "Projects", "Tasks", "Mail", "Library", "Agents"]);
    await expect.poll(footer).toEqual(["Calendar", "Settings"]);
    await tools.getByRole("button", { name: "Calendar" }).click();
    await expect(page.getByTestId("calendar-screen")).toBeVisible();
  }
  // Reset stays reachable above the long list of optional destinations.
  await page.setViewportSize({ width: 900, height: 600 });
  await item("Home").click({ button: "right" });
  const reset = page.getByTestId("nav-menu").getByRole("menuitem", { name: "Reset sidebar" });
  await expect(reset).toBeInViewport({ ratio: 1 });
  await reset.click();
  await expect.poll(top).toEqual(ALL);
  await expect.poll(footer).toEqual(["Trash", "Settings"]);
});

// BSD-625: Das Menü an der Fußzeile (Library, Trash, Settings) öffnet am Mauszeiger – dort, am unteren Fensterrand,
// rückt es nach oben und bleibt ganz im Fenster (wie das Kontextmenü der Seiten, BSD-288); auch im kleinsten Fenster.
for (const size of [{ width: 1280, height: 820 }, { width: 900, height: 600 }]) {
  test(`Rechtsklick auf die Fußzeile: Menü bleibt im Fenster (${size.width} × ${size.height})`, async ({ page }) => {
    await ready(page);
    await page.setViewportSize(size);
    const tools = nav(page).getByRole("group", { name: "Workspace tools" });
    for (const name of ["Settings", "Trash"]) {
      await tools.getByRole("button", { name: new RegExp("^" + name) }).click({ button: "right" });
      const menu = page.getByTestId("nav-menu");
      await expect(menu).toBeVisible();
      const box = (await menu.boundingBox())!;
      expect(box.y, name).toBeGreaterThanOrEqual(8);
      expect(box.y + box.height, name).toBeLessThanOrEqual(size.height - 8 + 1);
      const hide = menu.getByRole("menuitem", { name: "Hide from sidebar" });
      if (name === "Settings") await expect(hide).toHaveCount(0);
      else await expect(hide).toBeInViewport();
      await page.keyboard.press("Escape");
      await expect(menu).toHaveCount(0);
    }
  });
}

test("A personalized rail still compacts and can be unpinned across reload", async ({ page }) => {
  await ready(page);
  await page.setViewportSize({ width: 900, height: 600 });
  await page.evaluate(() => localStorage.setItem("based.sidebar.nav.v2", JSON.stringify({
    order: ["notifications", "home", "library", "customers", "tasks", "team", "mail", "calendar"],
  })));
  await page.reload();
  await page.getByTestId("sidebar-hide").click();
  await expect(page.getByTestId("rail-more")).toBeVisible();
  await page.setViewportSize({ width: 900, height: 740 });
  const rail = page.getByTestId("rail");
  await expect.poll(() => topNames(page)).toEqual(["Inbox", "Home", "Library", "People", "Tasks", "Agents", "Mail", "Calendar", "Chat", "Projects"]);
  await expect(rail.locator(".rail-named")).toHaveCount(0);
  const compact = await rail.getByRole("button").evaluateAll(items => items.map(el => {
    const rect = el.getBoundingClientRect();
    return { width: rect.width, height: rect.height, top: rect.top, bottom: rect.bottom };
  }));
  expect(compact.length).toBeGreaterThanOrEqual(9);
  for (const [index, button] of compact.entries()) {
    expect(Math.round(button.width)).toBe(36);
    expect(Math.round(button.height)).toBeGreaterThanOrEqual(32);
    expect(button.top).toBeGreaterThanOrEqual(index ? compact[index - 1]!.bottom : 0);
    expect(button.bottom).toBeLessThanOrEqual(740);
  }
  const people = rail.getByRole("button", { name: "People" });
  await people.click();
  await expect(people).toHaveAttribute("aria-current", "page");
  await expect(rail.getByRole("button", { name: "Library" })).not.toHaveAttribute("aria-current", "page");
  await people.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Unpin from top" }).click();
  await page.reload();
  const original = ["Inbox", "Home", "Library", "Tasks", "Agents", "Mail", "Calendar", "Chat", "Projects"];
  await expect.poll(() => topNames(page)).toEqual(original);
  await expect(rail.getByRole("button", { name: "Library" })).toHaveAttribute("aria-current", "page");
  await expect(rail.locator(".rail-named")).toHaveCount(0);
  await rail.getByRole("button", { name: "Library" }).click({ button: "right" });
  await page.getByRole("menuitemcheckbox", { name: "People" }).click();
  await expect(people).toHaveAttribute("aria-current", "page");
  await page.reload();
  await expect.poll(() => topNames(page)).toEqual([...original, "People"]);
});
