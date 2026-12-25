// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Die iPhone-App soll sich nativ anfühlen (Elijá, 25.12.2026: „Kein Feedback, keine Vibrationen“): Was man drückt,
// spürt man, Seiten hängen beim Zurückwischen am Finger, Blätter lassen sich wegziehen. An Stelle der Hülle steht ein
// Mitschreiber; ob das iPhone wirklich vibriert, zeigt nur ein Gerät.
import { expect, test, type Page } from "@playwright/test";

type Shell = Window & { felt: string[]; webkit?: unknown; basedBars?: Record<string, (...values: unknown[]) => unknown> };
test.use({ viewport: { width: 402, height: 874 }, hasTouch: true });

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    const shell = window as unknown as Shell;
    shell.felt = [];
    shell.webkit = { messageHandlers: {
      basedBars: { postMessage: async (m: { op: string }) => m.op === "menu" ? -1 : true },
      basedCapture: { postMessage: async (m: { op: string; kind?: string }) => { if (m.op === "feel") shell.felt.push(m.kind!); return m.op === "pending" ? [] : null; } },
    } };
  });
  await page.goto("/");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "", { timeout: 30_000 });
  await expect(page.locator("html[data-native-bars]")).toBeAttached();
});

const felt = (page: Page) => page.evaluate(() => (window as unknown as Shell).felt.splice(0));
const press = (page: Page, name: string, ...values: unknown[]) => page.evaluate(([n, v]) => (window as unknown as Shell).basedBars![n]!(...v), [name, values] as const);
const live = (page: Page) => page.locator(".panel:not([data-slide])");
const slides = (page: Page) => page.locator("[data-slide]");

/** Ein Finger in Schritten; `hold` lässt ihn liegen, `lift` hebt ihn dort. */
async function drag(page: Page, selector: string, from: [number, number], to: [number, number], lift: boolean, ms = 240) {
  await page.evaluate(async ([selector, from, to, lift, ms]) => {
    const node = document.querySelector(selector)!;
    const at = (x: number, y: number) => ({ clientX: x, clientY: y, identifier: 5 });
    const send = (type: string, p: ReturnType<typeof at>, end = false) => node.dispatchEvent(Object.assign(new Event(type, { bubbles: true, cancelable: true }), { touches: end ? [] : [p], changedTouches: [p] }));
    let p = at(...from);
    send("touchstart", p);
    for (let i = 1; i <= 8; i++) {
      await new Promise((done) => setTimeout(done, ms / 8));
      p = at(from[0] + (to[0] - from[0]) * i / 8, from[1] + (to[1] - from[1]) * i / 8);
      send("touchmove", p);
    }
    if (lift) send("touchend", p, true);
  }, [selector, from, to, lift, ms] as const);
}
const LIVE = ".panel:not([data-slide]) > *";

async function newPage(page: Page, title: string) {
  await page.evaluate(async (title) => {
    const client = (window as unknown as { __based: { client: { command(c: unknown): Promise<string> } } }).__based.client;
    location.hash = "page-" + await client.command({ op: "createPage", title });
  }, title);
  await expect(live(page).locator(".title-input")).toHaveValue(title);
  await expect(slides(page)).toHaveCount(0);
}

test("man spürt, was man drückt, und nur einmal", async ({ page }) => {
  await felt(page);
  await live(page).locator(".based-phone-row").first().tap();
  await expect.poll(() => felt(page)).toEqual(["soft"]);
  await press(page, "tab", "home");
  // Was die Leiste von iOS drückt, spürt man schon dort.
  await page.waitForTimeout(100);
  expect(await felt(page)).toEqual([]);
  await page.evaluate(() => { location.hash = "prefs-appearance"; });
  const haptics = live(page).getByLabel("Haptics", { exact: true });
  await expect(haptics).toBeVisible();
  await haptics.getByText("Off").tap();
  await page.waitForTimeout(100);
  await felt(page);
  await haptics.getByText("Off").tap();
  await page.waitForTimeout(100);
  expect(await felt(page)).toEqual([]);
  await haptics.getByText("On", { exact: true }).tap();
  await expect.poll(() => felt(page)).toEqual(["selection"]);
});

test("eine Seite hängt beim Zurückwischen am Finger", async ({ page }) => {
  await newPage(page, "Lease");
  // Kurz gezogen und langsam: Sie geht an ihren Platz zurück.
  await drag(page, LIVE, [4, 400], [120, 404], false, 400);
  await expect(live(page)).toHaveAttribute("data-sliding", "over");
  expect(Math.round((await live(page).boundingBox())!.x)).toBe(116);
  await expect(slides(page)).toHaveCount(1);
  await expect(slides(page).locator(".phone-home-head")).toBeVisible();
  await expect(page.locator(".phone-pull")).toBeHidden();
  await page.evaluate((s) => { document.querySelector(s)!.dispatchEvent(Object.assign(new Event("touchcancel", { bubbles: true }), { touches: [], changedTouches: [] })); }, LIVE);
  await expect(slides(page)).toHaveCount(0);
  await expect(live(page)).not.toHaveAttribute("data-sliding");
  await expect(live(page).locator(".title-input")).toHaveValue("Lease");
  // Über die Mitte: Home ist wieder da, nichts bleibt liegen.
  await drag(page, LIVE, [4, 400], [320, 404], true);
  await expect(live(page).locator(".phone-home-head")).toBeVisible();
  await expect(slides(page)).toHaveCount(0);
  await expect(live(page)).not.toHaveAttribute("data-sliding");
  expect((await live(page).boundingBox())!.x).toBe(0);
});

test("tiefer kommt von rechts, zurück geht nach rechts, Orte der Leiste wechseln still", async ({ page }) => {
  await page.evaluate(() => {
    const seen: string[] = [];
    (window as unknown as { moves: string[] }).moves = seen;
    const own = Element.prototype.animate;
    Element.prototype.animate = function (frames, options) {
      if ((this as Element).classList.contains("panel")) seen.push(((this as HTMLElement).dataset.slide === undefined ? "page " : "copy ") + (frames as Keyframe[]).map((f) => f.transform).join(" "));
      return own.call(this, frames, options);
    };
  });
  const moves = () => page.evaluate(() => (window as unknown as { moves: string[] }).moves.splice(0));
  await newPage(page, "Lease");
  expect(await moves()).toEqual(["copy translateX(0%) translateX(-30%)", "page translateX(100%) translateX(0%)"]);
  await page.evaluate(() => (document.querySelector(".panel .history-buttons button[aria-label=Back]") as HTMLElement).click());
  await expect(live(page).locator(".phone-home-head")).toBeVisible();
  await expect(slides(page)).toHaveCount(0);
  expect(await moves()).toEqual(["copy translateX(0%) translateX(100%)", "copy translateX(-30%) translateX(0%)"]);
  await press(page, "tab", "tasks");
  await expect(live(page).locator(".area-title")).toHaveText("Tasks");
  expect(await moves()).toEqual([]);
});

test("ohne Bewegung (System) wechselt die Seite sofort", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await newPage(page, "Lease");
  await drag(page, LIVE, [4, 400], [160, 404], true);
  await expect(live(page).locator(".phone-home-head")).toBeVisible();
});

test("ein Blatt lässt sich nach unten wegziehen", async ({ page }) => {
  await press(page, "ask");
  const sheet = page.getByTestId("phone-ask-sheet");
  await expect(sheet).toBeVisible();
  await expect.poll(async () => sheet.evaluate((el) => getComputedStyle(el).translate)).toMatch(/^(none|0px)$/);
  const at = '[data-testid="phone-ask-sheet"] h2, [data-testid="phone-ask-sheet"] .astryx-heading';
  const top = (await sheet.boundingBox())!.y;
  await drag(page, at, [200, top + 20], [203, top + 60], true, 600);
  await expect.poll(async () => Math.round((await sheet.boundingBox())!.y - top)).toBe(0);
  await drag(page, at, [200, top + 20], [203, top + 320], true);
  await expect(sheet).toBeHidden();
  // Auch „Close“ schließt weiter.
  await press(page, "ask");
  await expect(sheet).toBeVisible();
  await sheet.getByRole("button", { name: "Close" }).tap();
  await expect(sheet).toBeHidden();
});
