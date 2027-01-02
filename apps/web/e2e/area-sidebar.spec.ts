// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test, type Page } from "@playwright/test";
import { openMoreArea } from "./more-areas.js";

// Elija 11.12.2026 (Aufbau wie Macro): jeder Bereich kann neben der Icon-Leiste seine eigene Leiste zeigen
// (shell/areaSidebar.tsx). Calendar hat eine; Bereiche ohne eigene zeigen den Seitenbaum. In der geteilten Ansicht
// gilt die Leiste der aktiven Hälfte. Fotos (BASED_SCREENSHOTS=1): test-results/screens/web-area-sidebar-<theme>-<breite>.png.

const SIZES = [{ width: 1280, height: 820 }, { width: 900, height: 600 }, { width: 1728, height: 1000 }];

async function ready(page: Page, hash: string) {
  await page.goto(`/${hash}`);
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
}

test("Calendar zeigt seine eigene Spalte neben der Leiste, der Seitenbaum bleibt", async ({ page }) => {
  await page.setViewportSize(SIZES[0]!);
  await ready(page, "#calendar");
  const area = page.getByTestId("area-sidebar");
  await expect(area).toBeVisible();
  await expect(area).toHaveAttribute("aria-label", "Calendar");
  // Elija 24.12.2026: Die Leiste bleibt, wie sie ist; die Spalte des Bereichs steht rechts daneben
  await expect(page.getByRole("tree", { name: "Pages" })).toBeVisible();
  const nav = (await page.locator("nav.sidebar").boundingBox())!;
  const box = (await area.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(nav.x + nav.width - 1);
  // Der Weg zu weiteren Kalendern steht als Plus im Kopf der Liste, nicht als abgeschnittene Zeile.
  await expect(area.getByRole("region", { name: "Calendars" }).getByRole("button", { name: "Connect a calendar" })).toBeVisible();

  // Tastatur: aus „More“ nach unten in die Liste der Kalender, mit den Pfeilen durch die Zeilen, Enter wählt
  // Warten, bis der lokale Kalender geladen ist. Dann jede Zeile per Pfeiltaste erreichen.
  const local = area.getByRole("checkbox", { name: "Based", exact: true });
  await expect(local).toBeChecked();
  // Seit 26.12.2026 (Befund 55) stehen Calendar, Meetings und Voice notes zuoberst, die Kalender darunter.
  const places = page.getByTestId("area-family");
  await places.getByRole("button", { name: "Calendar", exact: true }).focus();
  await page.keyboard.press("ArrowDown");
  await expect(places.getByRole("button", { name: "Meetings", exact: true })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(places.getByRole("button", { name: "Voice notes", exact: true })).toBeFocused();
  await local.focus();
  // Auf dem Mac springt Tab in WebKit nur mit ⌥ auch auf Knöpfe.
  await page.keyboard.press(process.platform === "darwin" && test.info().project.name === "webkit" ? "Alt+Shift+Tab" : "Shift+Tab");
  await expect(area.getByRole("button", { name: "Connect a calendar" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/#prefs-my-connections$/);
  // Einstellungen haben eine eigene Navigation und blenden die Workspace-Leiste aus.
  await expect(page.getByRole("navigation", { name: "Settings pages" })).toBeVisible();
  await expect(page.getByTestId("rail")).toBeHidden();
  await expect(page.getByRole("tree", { name: "Pages" })).toBeHidden();

  if (process.env.BASED_SCREENSHOTS) {
    for (const theme of ["light", "dark"] as const) {
      for (const size of SIZES) {
        await page.setViewportSize(size);
        await page.emulateMedia({ colorScheme: theme });
        await ready(page, "#calendar");
        if (size.width >= 1120) await expect(area).toBeVisible();
        await page.screenshot({ path: `test-results/screens/web-area-sidebar-${theme}-${size.width}.png` });
      }
    }
  }
});

test("Geteilte Ansicht: es gilt die Leiste der aktiven Hälfte", async ({ page }) => {
  await page.setViewportSize(SIZES[2]!);
  await ready(page, "#library");
  await page.getByTestId("rail").getByRole("button", { name: "Calendar" }).click({ modifiers: ["Alt"] });
  await expect(page.getByTestId("split")).toBeVisible();
  // links Library (bleibt aktiv): keine Spalte; Klick in die rechte Hälfte (Calendar): dessen Spalte; und zurück.
  // Der Seitenbaum steht die ganze Zeit in der Leiste.
  await expect(page.getByRole("tree", { name: "Pages" })).toBeVisible();
  await expect(page.getByTestId("area-sidebar")).toHaveCount(0);
  await page.locator(".panel[data-pane=right]").click({ position: { x: 20, y: 300 } });
  await expect(page.getByTestId("area-sidebar")).toBeVisible();
  await expect(page.getByRole("tree", { name: "Pages" })).toBeVisible();
  await page.locator(".panel[data-pane=left]").click({ position: { x: 20, y: 300 } });
  await expect(page.getByTestId("area-sidebar")).toHaveCount(0);
  await expect(page.getByRole("tree", { name: "Pages" })).toBeVisible();
});

// 13.12.2026 („die UI ist so weird aufgebaut“): Die Seitenleiste hat je Bereich eine feste Bedeutung, und die Icon-Leiste
// zeigt immer, wo man ist. Inbox hat eine Leiste für Notifications und For you; auf einer Seite oder Datenbank ist
// Library markiert; was die Leiste als Ort zeigt, steht nicht noch einmal als Umschalter im Kopf.
test("Aufbau: eine Leiste je Bereich, Icon-Leiste zeigt den Ort, kein Ziel doppelt", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("based.ai", "true"));
  await page.setViewportSize(SIZES[0]!);
  await ready(page, "#notifications");
  const area = page.getByTestId("area-sidebar");
  const rail = page.getByTestId("rail");
  await expect(area).toHaveAttribute("aria-label", "Inbox");
  await expect(area.getByTestId("inbox-nav-notifications")).toHaveAttribute("aria-current", "page");
  await expect(page.getByTestId("notifications-screen").getByRole("button", { name: "For you" })).toHaveCount(0);
  await area.getByTestId("inbox-nav-foryou").click();
  await expect(page).toHaveURL(/#foryou/);
  await expect(rail.getByRole("button", { name: /^Inbox/ })).toHaveAttribute("aria-current", "page");

  // eine Seite gehört zur Library
  const id = await page.evaluate(() => (globalThis as unknown as { __based: { client: { command(c: unknown): Promise<string> } } }).__based.client.command({ op: "createDatabase", rows: 2, title: "Projects" }));
  await page.evaluate((i) => { location.hash = "page-" + i; }, id);
  await expect(page.getByTestId("database-view").first()).toBeVisible();
  // offen steht die Seite im Baum; Library ist nur in der eingeklappten Leiste markiert
  await expect(page.getByRole("treeitem", { name: "Projects" }).first()).toHaveClass(/active/);

  // Customers und Calls: Orte nur in der Leiste; ohne Leiste (⌘\) kommt der Umschalter im Kopf zurück
  await page.evaluate(() => { location.hash = "customers"; });
  await expect(page.getByTestId("customers-nav-companies")).toBeVisible();
  await expect(page.getByTestId("customers-lists")).toHaveCount(0);
  await page.getByTestId("sidebar-hide").click();
  await expect(page.getByTestId("customers-lists")).toBeVisible();
});

// The layout saved on 13 December retains the direct People entry and its place.
test("Aufbau: People an eigener Position, Drive unter More, ein Seitenkopf für alle", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("based.ai", "true");
    localStorage.setItem("based.sidebar.nav.v2", JSON.stringify({ order: ["notifications", "home", "library", "customers", "tasks", "team", "mail", "calendar"] }));
  });
  await page.setViewportSize(SIZES[0]!);
  await ready(page, "#library");
  const rail = page.getByTestId("rail");
  const head = page.getByTestId("area-topbar");
  // Die Spalte heißt wie der Bereich, der Kopf nennt den Ort darin (elements.md v13, Punkt 4)
  await expect(page.getByTestId("area-column-head")).toHaveText("Library");
  await expect(head.getByRole("navigation", { name: "Breadcrumb" })).toHaveText(/^\s*Pages\s*$/);
  await expect(page.getByTestId("library").getByRole("button", { name: "Customers" })).toHaveCount(0);
  // Drive gehört zur Library: es steht in ihrer Spalte, in der Leiste bleibt Library markiert
  await openMoreArea(page, "drive");
  await expect(page).toHaveURL(/#drive/);
  await expect(rail.getByRole("button", { name: "Drive" })).toHaveCount(0);
  await expect(rail.getByRole("button", { name: "Library" })).toHaveAttribute("aria-current", "page");
  await expect(page.getByTestId("family-drive")).toHaveAttribute("aria-current", "page");
  await rail.getByRole("button", { name: "Library" }).click();
  await expect(page).toHaveURL(/#library$/);
  // People: eigener Eintrag, öffnet mit den Personen
  await expect(page.getByTestId("sidebar-people")).toHaveCount(0);
  await expect(rail.locator(":scope > .rail-btn:not(.rail-create,[aria-label=Search])").nth(3)).toHaveAccessibleName("People");
  await rail.getByRole("button", { name: "People" }).click();
  await expect(page).toHaveURL(/#customers/);
  await expect(page.getByTestId("customers-nav-people")).toHaveAttribute("aria-current", "page");
  await expect(head).toContainText("People");
  // Zurück im Kopf führt zur Library
  await head.getByRole("button", { name: "Back" }).click();
  await expect(page).toHaveURL(/#library$/);
  // Der Pfad im Kopf beginnt in jedem Bereich und auf jeder Seite an derselben Kante
  const edge = async () => Math.round((await page.locator(".panel .topbar").getByRole("navigation", { name: "Breadcrumb" }).boundingBox())!.x);
  const xs: number[] = [];
  for (const h of ["#notifications", "#library", "#tasks", "#team", "#customers", "#calendar", "#calls", "#trash"]) {
    await page.goto("/" + h);
    await expect(page.locator(".panel h1").first()).toBeVisible();
    xs.push(await edge());
  }
  await page.goto("/#library");
  await page.getByRole("treeitem", { name: "Welcome to Based" }).click();
  const pageTitle = page.getByLabel("Page title");
  await expect(pageTitle).toBeVisible();
  xs.push(await edge());
  // Zwei Kanten: Bereiche ohne eigene Spalte beginnen an der Leiste, Bereiche mit Spalte (seit 24.12.2026) um deren
  // Breite weiter rechts. Innerhalb jeder Gruppe steht der Pfad an derselben Stelle.
  expect(new Set(xs).size, xs.join(", ")).toBeLessThanOrEqual(2);
  expect(xs[xs.length - 2], "Trash und Seite").toBe(xs[xs.length - 1]);
  // Document titles follow their reading column instead of the management screens.
  const grid = page.locator("article.page > .page-grid");
  const box = (await grid.boundingBox())!;
  const panel = (await page.locator(".panel").boundingBox())!;
  expect(Math.abs((await pageTitle.boundingBox())!.x - box.x)).toBeLessThan(3);
  expect(Math.abs(box.x + box.width / 2 - panel.x - panel.width / 2)).toBeLessThan(7);
});

for (const theme of ["light", "dark"] as const) {
  test("Desktop chrome keeps native controls clear and centers documents · " + theme, async ({ page }) => {
    await page.addInitScript((mode) => {
      localStorage.setItem("based.sidebarHidden", "1");
      localStorage.setItem("based.appearance", JSON.stringify({ theme: mode }));
    }, theme);
    await page.setViewportSize(SIZES[0]!);
    await ready(page, "#library");
    const id = await page.evaluate(() => {
      const host = globalThis as unknown as { __based: { client: { command(c: unknown): Promise<string> } } };
      return host.__based.client.command({ op: "createPage", title: "EcoCoat" });
    });
    await page.goto("/#page-" + id);
    await expect(page.getByLabel("Page title")).toHaveValue("EcoCoat");
    await page.evaluate(() => {
      document.documentElement.dataset.shell = "desktop";
      for (const part of ["sidebar", "top"]) {
        const drag = document.createElement("div");
        drag.className = "titlebar-drag titlebar-drag-" + part;
        document.body.appendChild(drag);
      }
    });
    for (const size of SIZES) {
      await page.setViewportSize(size);
      const panel = (await page.locator(".panel").boundingBox())!;
      const grid = (await page.locator("article.page > .page-grid").boundingBox())!;
      expect(Math.abs(grid.x + grid.width / 2 - panel.x - panel.width / 2)).toBeLessThan(7);
      expect((await page.locator(".page-topbar").boundingBox())!.y).toBeLessThan(2);
      expect((await page.locator(".history-buttons").boundingBox())!.x).toBeGreaterThan(78);
      await page.getByTestId("sidebar-show").hover();
      const peek = page.locator(".view-peek .sidebar-view");
      await expect(peek).toBeVisible();
      expect((await peek.boundingBox())!.y).toBeGreaterThanOrEqual(44);
      await page.mouse.move(size.width - 50, 200);
      await expect(peek).toBeHidden();
    }
    await page.goto("/#prefs-sync");
    const settings = page.locator(".settings-screen");
    await expect(settings).toBeVisible();
    expect((await settings.boundingBox())!.y).toBeLessThan(2);
    const back = page.getByRole("navigation", { name: "Settings pages" }).getByRole("button", { name: "Back" });
    expect((await back.boundingBox())!.y).toBeGreaterThanOrEqual(44);
    await back.click();
    await expect(page.getByLabel("Page title")).toHaveValue("EcoCoat");
  });
}

test("Agents bei 900 px: die Reiter stehen in jeder Ansicht am selben Platz, leer steht eine Aktion nur einmal da", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("based.ai", "true"));
  await page.setViewportSize(SIZES[1]!);
  await ready(page, "#team");
  const strip = page.getByTestId("team-tabs").getByRole("tab", { name: "Agents", exact: true });
  // Weiter hinten rollt die Reihe zum offenen Reiter; die Höhe gilt überall, die linke Kante, solange nichts rollt.
  const place = async () => { const b = (await strip.boundingBox())!; return [b.x, b.y].map(Math.round); };
  await expect(strip).toBeVisible();
  const first = await place();
  for (const tab of ["squads", "routines", "runs", "skills", "memory", "plans", "analytics", "runtimes"]) {
    await page.evaluate((t) => { location.hash = "team-" + t; }, tab);
    await expect(page.getByTestId("area-topbar").locator("h1")).toHaveText(new RegExp(tab, "i"));
    if (["plans", "analytics", "runtimes"].includes(tab)) await expect.poll(async () => (await place())[1], tab).toBe(first[1]);
    else await expect.poll(place, tab).toEqual(first);
  }
  for (const [tab, label] of [["squads", "New squad"], ["plans", "New plan"]] as const) {
    await page.evaluate((t) => { location.hash = "team-" + t; }, tab);
    await expect(page.getByRole("button", { name: new RegExp("^" + label) })).toHaveCount(1);
    await page.keyboard.press("n");
    await expect(page.getByRole("form").first()).toBeVisible();
    await page.keyboard.press("Escape");
  }
});
