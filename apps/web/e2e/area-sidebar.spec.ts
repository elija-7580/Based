// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test, type Page } from "@playwright/test";

// Elija 11.12.2026 (Aufbau wie Macro): jeder Bereich kann neben der Icon-Leiste seine eigene Leiste zeigen
// (shell/areaSidebar.tsx). Calendar hat eine; Bereiche ohne eigene zeigen den Seitenbaum. In der geteilten Ansicht
// gilt die Leiste der aktiven Hälfte. Fotos (BASED_SCREENSHOTS=1): docs/design/screens/web-area-sidebar-<theme>-<breite>.png.

const SIZES = [{ width: 1280, height: 820 }, { width: 900, height: 600 }, { width: 1728, height: 1000 }];

async function ready(page: Page, hash: string) {
  await page.goto(`/${hash}`);
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
}

test("Calendar zeigt seine eigene Leiste, andere Bereiche den Seitenbaum", async ({ page }) => {
  await page.setViewportSize(SIZES[0]!);
  await ready(page, "#calendar");
  const area = page.getByTestId("area-sidebar");
  await expect(area).toBeVisible();
  await expect(area).toHaveAttribute("aria-label", "Calendar");
  await expect(area.getByRole("button", { name: "All calendars" })).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("tree", { name: "Pages" })).toHaveCount(0);
  // die Leiste liegt in der Seitenleiste der Hülle, neben der Icon-Leiste, und ragt nicht hinaus
  const nav = (await page.locator("nav.sidebar").boundingBox())!;
  const rail = (await page.getByTestId("rail").boundingBox())!;
  const box = (await area.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(rail.x + rail.width);
  expect(box.x + box.width).toBeLessThanOrEqual(nav.x + nav.width);
  // Zeilen sind 32 px hoch (Standardgröße md)
  expect((await area.getByRole("button", { name: "All calendars" }).boundingBox())!.height).toBe(32);

  // Tastatur: aus der Icon-Leiste nach rechts in die Leiste, mit den Pfeilen durch die Zeilen, Enter wählt
  await page.getByTestId("rail").getByRole("button", { name: "Calendar" }).focus();
  await page.keyboard.press("ArrowRight");
  await expect(area.getByRole("button", { name: "All calendars" })).toBeFocused();
  // Warten, bis der lokale Kalender geladen ist. Dann jede Zeile per Pfeiltaste erreichen.
  const local = area.getByRole("checkbox", { name: "Based", exact: true });
  await expect(local).toBeChecked();
  await page.keyboard.press("ArrowDown");
  await expect(local).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(area.getByRole("button", { name: "Meetings", exact: true })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(area.getByRole("button", { name: "Calls", exact: true })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(area.getByRole("button", { name: "Voice notes", exact: true })).toBeFocused();
  await page.keyboard.press("ArrowDown");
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
        if (size.width >= 860) await expect(area).toBeVisible();
        await page.screenshot({ path: `../../docs/design/screens/web-area-sidebar-${theme}-${size.width}.png` });
      }
    }
  }
});

test("Geteilte Ansicht: es gilt die Leiste der aktiven Hälfte", async ({ page }) => {
  await page.setViewportSize(SIZES[2]!);
  await ready(page, "#library");
  await page.getByTestId("rail").getByRole("button", { name: "Calendar" }).click({ modifiers: ["Alt"] });
  await expect(page.getByTestId("split")).toBeVisible();
  // links Library (bleibt aktiv): der Seitenbaum; Klick in die rechte Hälfte (Calendar): dessen Leiste; und zurück
  await expect(page.getByRole("tree", { name: "Pages" })).toBeVisible();
  await expect(page.getByTestId("area-sidebar")).toHaveCount(0);
  await page.locator(".panel[data-pane=right]").click({ position: { x: 20, y: 300 } });
  await expect(page.getByTestId("area-sidebar")).toBeVisible();
  await expect(page.getByRole("tree", { name: "Pages" })).toHaveCount(0);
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
  await expect(rail.getByRole("button", { name: "Library" })).toHaveAttribute("aria-current", "page");

  // Customers und Calls: Orte nur in der Leiste; ohne Leiste (⌘\) kommt der Umschalter im Kopf zurück
  await page.evaluate(() => { location.hash = "customers"; });
  await expect(page.getByTestId("customers-nav-companies")).toBeVisible();
  await expect(page.getByTestId("customers-lists")).toHaveCount(0);
  await page.getByTestId("sidebar-hide").click();
  await expect(page.getByTestId("customers-lists")).toBeVisible();
});

// The layout saved on 13 December retains the direct People entry and its place.
test("Aufbau: People an eigener Position, Drive in der Library-Leiste, ein Seitenkopf für alle", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("based.ai", "true");
    localStorage.setItem("based.sidebar.nav", JSON.stringify({ order: ["notifications", "home", "library", "customers", "tasks", "team", "mail", "calendar"] }));
  });
  await page.setViewportSize(SIZES[0]!);
  await ready(page, "#library");
  const rail = page.getByTestId("rail");
  const head = page.getByTestId("area-topbar");
  await expect(head.getByRole("navigation", { name: "Breadcrumb" })).toHaveText(/^\s*Library\s*$/);
  await expect(page.getByTestId("library").getByRole("button", { name: "Customers" })).toHaveCount(0);
  // Drive aus der Library-Leiste, zurück über „Pages“; Library bleibt markiert
  await page.getByTestId("sidebar-drive").click();
  await expect(page).toHaveURL(/#drive/);
  await expect(rail.getByRole("button", { name: "Library" })).toHaveAttribute("aria-current", "page");
  await page.getByTestId("drive-nav-pages").click();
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
  expect(new Set(xs).size, xs.join(", ")).toBe(1);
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
