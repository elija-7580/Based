import { expect, test, type Page } from "@playwright/test";

// BSD-281: Seitenleiste neu geordnet – oben Search, Home, Chat; unten Library · Trash · Settings als Icon-Zeile neben
// dem Sync-Status; Tasks über „All tasks“ auf der Startseite, Graph als Reiter der Library, alles über ⌘K; Rechtsklick
// pinnt oben an oder blendet aus (pro Gerät, bleibt nach Neuladen).

async function ready(page: Page) {
  await page.setViewportSize({ width: 1400, height: 900 });
  await page.goto("/");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
}

const nav = (page: Page) => page.getByRole("navigation", { name: "Workspace" });
// Elija 11.12.2026 (Aufbau wie Macro): oben steht eine Icon-Leiste mit einem Knopf je Bereich; der Name ist das Label.
const topNames = (page: Page) => nav(page).getByTestId("rail").locator(":scope > .rail-btn:not(.rail-create)").evaluateAll((bs) => bs.map((b) => (b.getAttribute("aria-label") ?? "").split(",")[0]!));
const ALL = ["Search", "Home", "Chat", "Library", "Tasks", "Calendar", "Agents", "Connections", "Mail", "For you", "Notifications", "Calls", "Customers", "Drive"];

test("Icon-Leiste: Create, dann ein Knopf je Bereich; unten Trash und Settings; Graph und Coding bleiben über Library und ⌘K erreichbar", { tag: "@smoke" }, async ({ page }) => {
  await ready(page);
  expect(await topNames(page)).toEqual(ALL);
  const tools = nav(page).getByRole("group", { name: "Workspace tools" });
  await expect(nav(page).getByTestId("sync-status")).toBeVisible();
  await expect(tools.getByRole("button")).toHaveCount(2);
  await expect(nav(page).getByRole("button", { name: "Coding" })).toHaveCount(0);
  await expect(nav(page).getByRole("button", { name: "Graph" })).toHaveCount(0);
  // Die Leiste ist schmal (ein Icon-Knopf breit), der Seitenbaum steht daneben
  const rail = (await nav(page).getByTestId("rail").boundingBox())!;
  expect(rail.width).toBe(56);
  expect((await nav(page).getByRole("tree", { name: "Pages" }).boundingBox())!.x).toBeGreaterThanOrEqual(rail.x + rail.width);

  // Create öffnet die Liste „New…“
  await nav(page).getByRole("button", { name: "Create" }).click();
  await expect(page.getByRole("dialog", { name: /New/ }).or(page.getByTestId("new-palette"))).toBeVisible();
  await page.keyboard.press("Escape");

  // Jeder Bereich öffnet sich aus der Leiste und ist dann der aktive Knopf
  for (const [name, url] of [["Tasks", /#tasks/], ["Calendar", /#calendar/], ["Agents", /#team/], ["Chat", /#chat/]] as const) {
    await nav(page).getByRole("button", { name, exact: true }).click();
    await expect(page).toHaveURL(url);
    await expect(nav(page).getByRole("button", { name, exact: true })).toHaveAttribute("aria-current", "page");
  }
  await expect(page.getByTestId("calendar-screen")).toHaveCount(0);
  await nav(page).getByRole("button", { name: "Calendar", exact: true }).click();
  await expect(page.getByTestId("calendar-screen").getByRole("heading", { name: "Calendar", exact: true })).toBeVisible();
  await expect(page.getByTestId("calendar-empty")).toBeVisible();

  // Graph als Reiter der Library, und zurück
  await nav(page).getByRole("button", { name: "Library" }).click();
  await expect(page.getByTestId("library")).toBeVisible();
  await page.getByRole("radiogroup", { name: "Library view" }).getByRole("radio", { name: "Graph" }).click();
  await expect(page.getByTestId("graph")).toBeVisible();
  await page.getByRole("radiogroup", { name: "Library view" }).getByRole("radio", { name: "Pages" }).click();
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

  // Graph über „Show in sidebar“ zeigen, Chat ausblenden
  await nav(page).getByRole("button", { name: /^Chat/ }).click({ button: "right" });
  await menu.getByRole("menuitemcheckbox", { name: "Graph" }).click();
  await nav(page).getByRole("button", { name: /^Chat/ }).click({ button: "right" });
  await menu.getByRole("menuitem", { name: "Hide from sidebar" }).click();
  await page.reload();
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  expect(await topNames(page)).toEqual(["Search", "Home", "Library", "Tasks", "Calendar", "Agents", "Connections", "Mail", "For you", "Notifications", "Calls", "Customers", "Drive", "Trash", "Graph"]);

  // Trash zurück nach unten
  await nav(page).getByTestId("rail").locator(":scope > .rail-btn[aria-label^=Trash]").click({ button: "right" });
  await menu.getByRole("menuitem", { name: "Move back to the bottom" }).click();
  await expect(tools.getByRole("button", { name: /^Trash/ })).toBeVisible();
});

for (const theme of ["light", "dark"] as const) {
  test(`Screenshot Seitenleiste (${theme})`, async ({ page, browserName }) => {
    test.skip(browserName !== "chromium", "Screenshots nur einmal");
    await page.addInitScript((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
    await ready(page);
    await page.mouse.move(700, 450);
    await page.waitForTimeout(200);
    await page.screenshot({ path: `../../docs/design/screens/web-sidebar-nav-${theme}.png`, clip: { x: 0, y: 0, width: 320, height: 900 } });
  });
}

// Checkliste (docs/quality/checklist.md): die neue Hülle (Icon-Leiste + Bereichsleiste) und der Bereich Calendar in
// drei Größen, hell und dunkel. Nichts ragt aus dem Fenster, jeder Knopf der Leiste ist 40 × 40 und überlappt keinen anderen.
for (const theme of ["light", "dark"] as const) {
  test(`Hülle: Icon-Leiste und Calendar in drei Größen (${theme})`, async ({ page, browserName }) => {
    await page.addInitScript((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
    for (const [width, height] of [[1280, 820], [900, 600], [1728, 1000]] as const) {
      await ready(page);
      await page.setViewportSize({ width, height });
      const rail = page.getByTestId("rail");
      // Nach dem Größenwechsel faltet die Leiste neu (ein Zeichnen später): erst warten, bis nichts mehr hinausragt.
      await expect.poll(() => rail.getByRole("button").evaluateAll((els) => Math.max(...els.map((e) => e.getBoundingClientRect().bottom))), `${width}`).toBeLessThanOrEqual(height);
      const boxes = await rail.getByRole("button").evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return { name: e.getAttribute("aria-label"), x: r.x, y: r.y, w: r.width, h: r.height }; }));
      expect(boxes.length, `${width}`).toBeGreaterThanOrEqual(10);
      for (const [i, b] of boxes.entries()) {
        expect(Math.round(b.w), `${b.name} ${width}`).toBe(40);
        expect(Math.round(b.h), `${b.name} ${width}`).toBe(40);
        expect(b.y + b.h, `${b.name} ${width}`).toBeLessThanOrEqual(height);
        if (i > 0) expect(b.y, `${b.name} ${width}`).toBeGreaterThanOrEqual(boxes[i - 1]!.y + boxes[i - 1]!.h);
      }
      // Kleine Höhe: was oben nicht passt, steht hinter „More“ – Trash und Settings bleiben unten sichtbar.
      await expect(rail.getByRole("button", { name: "Settings" })).toBeVisible();
      await expect(rail.getByRole("button", { name: /^Trash/ })).toBeVisible();
      if (height === 600) {
        await page.getByTestId("rail-more").click();
        const menu = page.getByTestId("rail-more-menu");
        await expect(menu).toBeVisible();
        const mb = (await menu.boundingBox())!;
        expect(mb.y + mb.height, "More-Menü").toBeLessThanOrEqual(height);
        if (browserName === "chromium") await page.screenshot({ path: `../../docs/design/screens/web-rail-more-${theme}-900.png` });
        // ein Bereich aus dem Menü öffnet sich und steht danach selbst in der Leiste
        const first = menu.getByRole("button").first();
        const name = (await first.getAttribute("aria-label"))!.split(",")[0]!;
        await first.click();
        await expect(menu).toHaveCount(0);
        await expect(rail.getByRole("button", { name: new RegExp(`^${name}`) })).toHaveAttribute("aria-current", "page");
        await page.keyboard.press("Escape");
        if (!(await rail.getByRole("button", { name: "Calendar" }).isVisible())) {
          await page.getByTestId("rail-more").click();
          await menu.getByRole("button", { name: "Calendar" }).click();
        } else await rail.getByRole("button", { name: "Calendar" }).click();
      } else {
        await expect(page.getByTestId("rail-more")).toHaveCount(0);
        await rail.getByRole("button", { name: "Calendar" }).click();
      }
      await expect(page.getByTestId("calendar-screen")).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${width}`).toBe(true);
      if (browserName !== "chromium") continue;
      await page.mouse.move(700, 450);
      await page.waitForTimeout(200);
      await page.screenshot({ path: `../../docs/design/screens/web-shell-calendar-${width}x${height}-${theme}.png` });
      await rail.getByRole("button", { name: "Home" }).click();
      await page.mouse.move(700, 450);
      await page.waitForTimeout(200);
      await page.screenshot({ path: `../../docs/design/screens/web-shell-home-${width}x${height}-${theme}.png` });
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
  // Chat vor Search
  await drag(item("Chat"), item("Search"), (b) => ({ x: b.width / 2, y: 4 }));
  await expect.poll(top).toEqual(["Chat", "Search", "Home", "Library", "Tasks", "Calendar", "Agents", "Connections", "Mail", "For you", "Notifications", "Calls", "Customers", "Drive"]);
  // Trash von unten nach oben hinter Home
  await drag(tools.getByRole("button", { name: /^Trash/ }), item("Home"), (b) => ({ x: b.width / 2, y: b.height - 4 }));
  await expect.poll(top).toEqual(["Chat", "Search", "Home", "Trash", "Library", "Tasks", "Calendar", "Agents", "Connections", "Mail", "For you", "Notifications", "Calls", "Customers", "Drive"]);
  await expect.poll(footer).toEqual(["Settings"]);
  // Search nach unten vor Settings
  await drag(item("Search"), tools.getByRole("button", { name: "Settings" }), (b) => ({ x: b.width / 2, y: 4 }));
  await expect.poll(top).toEqual(["Chat", "Home", "Trash", "Library", "Tasks", "Calendar", "Agents", "Connections", "Mail", "For you", "Notifications", "Calls", "Customers", "Drive"]);
  await expect.poll(footer).toEqual(["Search", "Settings"]);
  // Klick auf einen gezogenen Eintrag funktioniert weiter
  await tools.getByRole("button", { name: "Search" }).click();
  await expect(page.getByLabel("Search pages")).toBeVisible();
  await page.keyboard.press("Escape");
  await page.reload();
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await expect.poll(top).toEqual(["Chat", "Home", "Trash", "Library", "Tasks", "Calendar", "Agents", "Connections", "Mail", "For you", "Notifications", "Calls", "Customers", "Drive"]);
  await expect.poll(footer).toEqual(["Search", "Settings"]);
  // Zurücksetzen
  await item("Home").click({ button: "right" });
  await page.getByTestId("nav-menu").getByRole("menuitem", { name: "Reset sidebar" }).click();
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
      await expect(menu.getByRole("menuitem", { name: "Hide from sidebar" })).toBeInViewport();
      await page.keyboard.press("Escape");
      await expect(menu).toHaveCount(0);
    }
  });
}
