// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test, type Page } from "@playwright/test";

// Geteilte Ansicht (Elija 11.12.2026, Aufbau wie Macro): ⌥-Klick oder „Open in split view“ öffnet ein Ziel neben der
// offenen Ansicht. Jede Hälfte ist ein Tab mit eigenem Verlauf; Seitenleiste und Icon-Leiste wirken auf die aktive
// Hälfte. Checkliste: drei Größen, hell und dunkel, Fotos docs/design/screens/web-split-….

type Client = { command: (c: Record<string, unknown>) => Promise<unknown> };
const command = (page: Page, c: Record<string, unknown>) => page.evaluate((cmd) => (globalThis as unknown as { __based: { client: Client } }).__based.client.command(cmd), c);
const pane = (page: Page, side: "left" | "right") => page.locator(`.panel[data-pane=${side}]`);

async function ready(page: Page) {
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await command(page, { op: "createPage", title: "Alpha" });
  await command(page, { op: "createPage", title: "Beta" });
  await page.getByRole("treeitem", { name: "Alpha" }).click();
  await expect(page.getByLabel("Page title")).toHaveValue("Alpha");
}

test("⌥-Klick öffnet daneben; jede Hälfte hat ihren Verlauf; Leisten wirken auf die aktive Hälfte", async ({ page, browserName }) => {
  await ready(page);
  await page.getByRole("treeitem", { name: "Beta" }).click({ modifiers: ["Alt"] });
  await expect(page.getByTestId("split")).toBeVisible();
  await expect(pane(page, "left").getByLabel("Page title")).toHaveValue("Alpha");
  await expect(pane(page, "right").getByLabel("Page title")).toHaveValue("Beta");
  // der Fokus bleibt links; die Adresse zeigt die aktive Hälfte
  await expect(pane(page, "left")).toHaveAttribute("data-active", "");
  await expect(page.getByRole("tablist", { name: "Tabs" }).getByRole("tab")).toHaveCount(2);

  // beide Hälften gleich breit, nichts ragt hinaus
  const l = (await pane(page, "left").boundingBox())!, r = (await pane(page, "right").boundingBox())!;
  expect(Math.abs(l.width - r.width)).toBeLessThanOrEqual(1);
  expect(r.x).toBeGreaterThanOrEqual(l.x + l.width);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

  // Klick in die rechte Hälfte macht sie aktiv – der Klick selbst kommt an (Titel hat den Fokus, Tippen landet dort)
  await pane(page, "right").getByLabel("Page title").click();
  await expect(pane(page, "right")).toHaveAttribute("data-active", "");
  await page.keyboard.press("End");
  await page.keyboard.type(" two");
  await expect(pane(page, "right").getByLabel("Page title")).toHaveValue("Beta two");
  await expect(pane(page, "left").getByLabel("Page title")).toHaveValue("Alpha");

  // die Icon-Leiste navigiert die aktive (rechte) Hälfte; links bleibt die Seite stehen
  await page.getByTestId("rail").getByRole("button", { name: "Library" }).click();
  await expect(pane(page, "right").getByRole("heading", { name: "Library" })).toBeVisible();
  await expect(pane(page, "left").getByLabel("Page title")).toHaveValue("Alpha");
  await expect(page).toHaveURL(/#library$/);

  // Seitenleiste: Klick ersetzt die aktive Hälfte; dieselbe Seite links und rechts gibt nur eine Fläche
  await page.getByRole("treeitem", { name: "Beta two" }).click();
  await expect(pane(page, "right").getByLabel("Page title")).toHaveValue("Beta two");
  await page.getByRole("treeitem", { name: "Alpha" }).click();
  await expect(page.getByTestId("split")).toHaveCount(0);
  await expect(page.locator(".panel")).toHaveCount(1);
  await page.getByRole("treeitem", { name: "Beta two" }).click();
  await expect(page.getByTestId("split")).toBeVisible();

  // bleibt nach dem Neuladen (WebKit behält OPFS im Testprofil nicht)
  if (browserName === "chromium") {
    await page.reload();
    await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
    await expect(pane(page, "left").getByLabel("Page title")).toHaveValue("Alpha");
    await expect(pane(page, "right").getByLabel("Page title")).toHaveValue("Beta two");
  }

  // auflösen: beide Tabs bleiben, eine Fläche
  await page.getByTestId("split-close").click();
  await expect(page.getByTestId("split")).toHaveCount(0);
  await expect(page.locator(".panel")).toHaveCount(1);
  await expect(page.getByRole("tablist", { name: "Tabs" }).getByRole("tab")).toHaveCount(2);
});

test("Rechtsklick → Open in split view; zweites Ziel ersetzt die andere Hälfte; Tab schließen löst auf", async ({ page }) => {
  await ready(page);
  await page.getByRole("treeitem", { name: "Beta" }).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Open in split view" }).click();
  await expect(pane(page, "right").getByLabel("Page title")).toHaveValue("Beta");
  await page.getByRole("treeitem", { name: "Welcome to Based" }).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Open in split view" }).click();
  await expect(pane(page, "right").getByLabel("Page title")).toHaveValue("Welcome to Based");
  await expect(page.getByRole("tablist", { name: "Tabs" }).getByRole("tab")).toHaveCount(2);
  // die rechte Hälfte kennt ihren Weg zurück
  await pane(page, "right").getByRole("button", { name: /^Back/ }).click();
  await expect(pane(page, "right").getByLabel("Page title")).toHaveValue("Beta");
  await expect(pane(page, "right")).toHaveAttribute("data-active", "");
  // ⌥-Klick in der Icon-Leiste: Bereich daneben
  await page.getByTestId("rail").getByRole("button", { name: "Calendar" }).click({ modifiers: ["Alt"] });
  await expect(pane(page, "left").getByTestId("calendar-screen")).toBeVisible();
  await page.getByRole("tab", { name: "Calendar" }).getByRole("button", { name: "Close tab" }).click({ force: true });
  await expect(page.getByTestId("split")).toHaveCount(0);
  await expect(page.getByLabel("Page title")).toHaveValue("Beta");
});

for (const theme of ["light", "dark"] as const) {
  test(`Geteilte Ansicht in drei Größen (${theme}): nichts ragt hinaus; im kleinen Fenster weicht die Seitenleiste`, async ({ page, browserName }) => {
    await page.addInitScript((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
    await ready(page);
    await page.getByRole("treeitem", { name: "Beta" }).click({ modifiers: ["Alt"] });
    await expect(page.getByTestId("split")).toBeVisible();
    for (const [width, height] of [[1280, 820], [900, 600], [1728, 1000]] as const) {
      await page.setViewportSize({ width, height });
      await page.mouse.move(700, 450);
      await page.waitForTimeout(200);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${width}`).toBe(true);
      const shown = await page.locator(".panes.split > .panel").evaluateAll((els) => els.filter((e) => e.getClientRects().length).map((e) => (e as HTMLElement).dataset.pane));
      // At 900 the tree folds temporarily, keeping both tabs usable.
      expect(shown, `${width}`).toEqual(["left", "right"]);
      for (const side of shown) {
        const b = (await pane(page, side as "left" | "right").boundingBox())!;
        expect(b.x + b.width, `${side} ${width}`).toBeLessThanOrEqual(width);
        expect(b.width, `${side} ${width}`).toBeGreaterThanOrEqual(360);
      }
      if (browserName === "chromium") await page.screenshot({ path: `../../docs/design/screens/web-split-${width}x${height}-${theme}.png` });
    }
  });
}

test("Library in der halben Fläche: der Name bekommt den Platz, Art und Ort fallen weg", async ({ page }) => {
  await page.setViewportSize({ width: 1728, height: 1000 });
  await page.goto("/#library");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  const row = page.locator(".lib-list .lib-row").first();
  await expect(row.locator(".lib-kind")).toBeVisible();
  await page.getByTestId("rail").getByRole("button", { name: "Calendar" }).click({ modifiers: ["Alt"] });
  await expect(page.getByTestId("split")).toBeVisible();
  await expect(row.locator(".lib-kind")).toBeHidden();
  await expect(row.locator(".lib-location")).toBeHidden();
  // der Name nutzt mehr als die Hälfte der Zeile und ragt nicht hinaus
  const r = (await row.boundingBox())!;
  const title = (await row.locator(".lib-title").boundingBox())!;
  expect(title.width).toBeGreaterThan(r.width / 2);
  expect(title.x + title.width).toBeLessThanOrEqual(r.x + r.width);
  if (process.env.BASED_SCREENSHOTS) await page.screenshot({ path: "../../docs/design/screens/web-split-library-light-1728.png" });
});

// Codex-Review F08 (13.12.2026): zwei Bereiche mit eigenen Tasten nebeneinander – nur die aktive Hälfte reagiert.
test("Geteilt: Tasten eines Bereichs wirken nur in der aktiven Hälfte", async ({ page }) => {
  await page.setViewportSize({ width: 1728, height: 1000 });
  await page.goto("/#calls");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await page.getByTestId("rail").getByRole("button", { name: "Agents" }).click({ modifiers: ["Alt"] });
  await expect(page.getByTestId("split")).toBeVisible();
  await expect(pane(page, "left")).toHaveAttribute("data-active", "");
  await expect(pane(page, "right").getByTestId("team-agents")).toBeVisible();
  // links (aktiv) stehen Calls: „2“ gehört dort niemandem, die Agenten rechts wechseln den Reiter nicht
  await page.locator("body").press("2");
  await page.waitForTimeout(200);
  await expect(pane(page, "right").getByTestId("team-agents")).toBeVisible();
  // rechts aktiv: jetzt wechselt „2“ dort auf Squads
  await pane(page, "right").getByRole("heading", { name: "Agents", exact: true }).click();
  await expect(pane(page, "right")).toHaveAttribute("data-active", "");
  await page.locator("body").press("2");
  await expect(pane(page, "right").getByTestId("team-squads-empty")).toBeVisible();
});

test("drag Tasks beside Home, resize, close and pair the existing tabs again", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/#home");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  const home = page.getByTestId("home");
  await expect(home).toBeVisible();
  const original = await home.elementHandle();
  const panel = page.locator("main .panel").first();
  const width = (await panel.boundingBox())!.width;
  await page.getByTestId("rail").getByRole("button", { name: "Tasks" }).dragTo(panel, { targetPosition: { x: width - 18, y: 120 } });
  await expect(pane(page, "right").getByTestId("tasks-tracker")).toBeVisible();
  await expect(pane(page, "left")).toHaveAttribute("data-active", "");
  expect(await original!.evaluate((node) => node.isConnected)).toBe(true);
  const divider = page.getByRole("separator", { name: "Resize panes" });
  await divider.press("ArrowRight");
  await expect(divider).toHaveAttribute("aria-valuenow", "55");
  expect((await panel.boundingBox())!.width).toBeGreaterThan(width / 2);
  await divider.press("Enter");
  await expect(divider).toHaveAttribute("aria-valuenow", "50");
  await page.getByTestId("split-close").click();
  await page.getByTestId("split-open").click();
  await expect(page.locator(".tabbar .tab")).toHaveCount(2);
  await expect(pane(page, "right").getByTestId("tasks-tracker")).toBeVisible();
});

test("Split view menu opens Tasks next to a page", async ({ page }) => {
  await ready(page);
  await page.getByRole("button", { name: "Split view" }).click();
  await page.getByRole("menuitem", { name: "Tasks", exact: true }).click();
  await expect(pane(page, "left").getByLabel("Page title")).toHaveValue("Alpha");
  await expect(pane(page, "right").getByTestId("tasks-tracker")).toBeVisible();
});

// 24.12.2026: Der Knopf stand bis zum Laden der Seite an einer anderen Stelle im Baum. Wer schneller klickte, dem ging das
// Menü gleich wieder zu.
test("Split view menu stays open while the page is still loading", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await command(page, { op: "createPage", title: "Alpha" });
  await expect(page.getByRole("treeitem", { name: "Alpha" })).toBeVisible();
  // Den Knopf beim ersten Erscheinen auf der neuen Seite merken: es muss bis zum Schluss derselbe sein.
  await page.evaluate(() => {
    const seen = globalThis as unknown as { __split?: Element };
    const old = document.querySelector(".page-split");
    new MutationObserver(() => {
      const now = document.querySelector(".page-split");
      if (!seen.__split && now && now !== old) seen.__split = now;
    }).observe(document.body, { subtree: true, childList: true });
  });
  await page.getByRole("treeitem", { name: "Alpha" }).click();
  await expect(page.getByLabel("Page title")).toHaveValue("Alpha");
  await expect(page.getByRole("button", { name: "Page menu" })).toBeVisible();
  expect(await page.evaluate(() => (globalThis as unknown as { __split?: Element }).__split?.isConnected)).toBe(true);
});

test("Escape returns to Split view after keyboard navigation on Home, Library and People", async ({ page }) => {
  await page.goto("/#home");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  for (const hash of ["home", "library", "customers"]) {
    await page.evaluate(route => { location.hash = route; }, hash);
    const trigger = page.getByRole("button", { name: "Split view", exact: true });
    await expect(page.getByTestId("area-topbar")).toContainText(
      hash === "home" ? "Home" : hash === "library" ? "Library" : "People",
    );
    await trigger.press("Enter");
    await expect(trigger).toHaveAttribute("aria-expanded", "true");
    await expect(page.getByRole("menuitem").first()).toBeVisible();
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Escape");
    await expect(trigger).toHaveAttribute("aria-expanded", "false");
    await expect(trigger).toBeFocused();
  }
});
