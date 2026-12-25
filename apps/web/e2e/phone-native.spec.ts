// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Die iPhone-App zeichnet Leiste, Kopf, Menüs und Rückfragen mit Elementen von iOS (Elijá, 24.12.2026). Hier steht an
// Stelle der Hülle ein Mitschreiber: Was die Seite schickt und was ein Tipp dort bewirkt. Die Hülle selbst prüft
// apps/mobile/ios/UITests im Simulator.
import { expect, test, type Page } from "@playwright/test";

interface State { title: string; tab: string; tabs: { id: string; label: string; symbol: string }[]; back?: string; showsTitle: boolean; covered: boolean; ask?: string; actions: { id: string; label: string; symbol?: string; menu?: boolean }[] }
type Bars = Record<string, (...values: unknown[]) => unknown>;
type Shell = Window & { nativeState?: State | null; nativeConfirm?: { title: string; danger: boolean }; basedBars?: Bars; webkit?: unknown };

test.use({ viewport: { width: 402, height: 874 }, hasTouch: true });

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    const shell = window as Shell;
    shell.webkit = { messageHandlers: { basedBars: { postMessage: async (m: { op: string; state?: State; ask?: { title: string; danger: boolean } }) => {
      if (m.op === "bars") shell.nativeState = m.state ?? null;
      if (m.op === "confirm" && m.ask) { shell.nativeConfirm = m.ask; return false; }
      return m.op === "menu" ? -1 : true;
    } } } };
  });
  await page.goto("/");
  await expect(page.locator("html[data-native-bars]")).toBeAttached();
});

const state = (page: Page) => page.evaluate(() => (window as Shell).nativeState);
const call = (page: Page, name: string, ...values: unknown[]) => page.evaluate(([n, v]) => (window as Shell).basedBars![n]!(...v), [name, values] as const);

test("schickt Orte, Titel und Knöpfe, zeichnet sie selbst nicht mehr", async ({ page }) => {
  await expect.poll(async () => (await state(page))?.tabs.map((t) => t.label)).toEqual(["Home", "Inbox", "Tasks", "Search"]);
  await expect.poll(async () => (await state(page))?.actions.map((a) => a.label)).toEqual(["Create", "More"]);
  const now = (await state(page))!;
  expect(now.tabs.every((t) => t.symbol)).toBe(true);
  expect(now.actions.every((a) => a.symbol && a.menu)).toBe(true);
  expect(now.showsTitle).toBe(false);
  // Ohne Modell sagt es das Feld, bevor man tippt.
  await expect.poll(async () => (await state(page))?.ask).toBe("Ask Based… (no model yet)");
  await expect(page.getByTestId("phone-search")).toBeHidden();
  await expect(page.getByTestId("phone-head-create")).toBeHidden();
});

test("Tab, Menü und Zurück gehen durch die Seite", async ({ page }) => {
  await call(page, "tab", "notifications");
  await expect.poll(async () => { const s = await state(page); return [s?.tab, s?.title]; }).toEqual(["notifications", "Inbox"]);
  await call(page, "tab", "home");
  await expect.poll(async () => (await state(page))?.actions[0]?.label).toBe("Create");
  const create = (await state(page))!.actions[0]!;
  const items = await call(page, "menu", create.id) as { label?: string; symbol?: string }[];
  const index = items.findIndex((i) => i.label === "New page" || i.label === "Page");
  expect(index).toBeGreaterThanOrEqual(0);
  expect(items[index]!.symbol).toBeTruthy();
  // Ein zweites Menü dazwischen ändert nicht, was die Zeile des ersten tut.
  await call(page, "menu", (await state(page))!.actions[1]!.id);
  await call(page, "pick", create.id, index);
  await expect(page.locator(".title-input")).toBeVisible();
  await expect.poll(async () => (await state(page))?.back).toBeTruthy();
  // Das Menü der Seite zeichnet sonst Based selbst; hier öffnet es iOS.
  const pageMenu = async () => (await state(page))?.actions.find((a) => a.label === "Page menu");
  await expect.poll(async () => (await pageMenu())?.menu).toBe(true);
  const more = (await pageMenu())!;
  const entries = (await call(page, "menu", more.id) as { label?: string; danger?: boolean }[]).map((i) => i.label);
  expect(entries).toEqual(expect.arrayContaining(["Duplicate", "Version history", "Serif", "Lock page", "Move to Trash"]));
  await page.locator(".title-input").fill("Lease");
  await expect.poll(async () => (await state(page))?.title).toBe("Lease");
  await call(page, "press", (await state(page))!.back);
  // Solange die Seite wegfährt, liegt daneben ihr Abbild (phone-feel.spec.ts).
  await expect(page.locator(".panel:not([data-slide]) .phone-home-head")).toBeVisible();
});

test("ein Blatt nimmt die Leisten weg und gibt sie zurück", async ({ page }) => {
  await call(page, "tab", "search");
  await expect.poll(async () => (await state(page))?.covered).toBe(true);
  await page.keyboard.press("Escape");
  await expect.poll(async () => (await state(page))?.covered).toBe(false);
  expect((await state(page))!.tab).toBe("home");
});

test("eine angetippte Zeile bleibt nicht markiert, und unter der Uhr läuft kein Text", async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 402, height: 874 }, hasTouch: true, isMobile: true });
  const page = await context.newPage();
  await page.addInitScript(() => { (window as Shell).webkit = { messageHandlers: { basedBars: { postMessage: async () => true } } }; });
  await page.goto("/");
  await expect(page.locator("html[data-native-bars] .shell[data-phone]")).toBeVisible();
  const look = await page.evaluate(() => {
    const strip = getComputedStyle(document.querySelector(".shell")!, "::before");
    const row = [...document.styleSheets].flatMap((s) => [...s.cssRules]).some((r) => r instanceof CSSStyleRule && r.selectorText === ".based-row:hover");
    return { position: strip.position, events: strip.pointerEvents, loose: row, hover: matchMedia("(hover: hover)").matches };
  });
  expect(look).toEqual({ position: "fixed", events: "none", loose: false, hover: false });
  await context.close();
});

test("ein Projekt hat sein eigenes Eingabefeld, darunter steht kein zweites", async ({ page }) => {
  await expect.poll(async () => (await state(page))?.ask).toBeTruthy();
  const id = await page.evaluate(async () => {
    const based = (window as unknown as { __based: { client: { agents(m: object): Promise<{ id: string }> } } }).__based;
    return (await based.client.agents({ op: "createProject", name: "Website relaunch", goal: "Ship the new site" })).id;
  });
  await page.evaluate((to) => { location.hash = "project-" + to; }, id);
  await expect.poll(async () => { const s = await state(page); return [s?.title, s?.showsTitle, s?.ask]; }).toEqual(["Website relaunch", false, undefined]);
  await call(page, "tab", "home");
  await expect.poll(async () => (await state(page))?.ask).toBeTruthy();
});
