// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test, type Page } from "@playwright/test";
import { expectEditable, focusEditorEnd } from "./editor-helpers.js";

// Nachgeladene Teile bringen ihre Stile mit. Reißt deren Laden einmal ab (die App holt Teile still vorab), fordert die App
// sie beim nächsten Gebrauch neu an (scripts/retry-styles.ts). Sonst stand der Teil bis zum Neuladen ohne Gestaltung da.
test.use({ serviceWorkers: "block" });
// Der stille Vorlauf fragt auch nach dem Ende eines Tests noch Stile an.
test.afterEach(({ page }) => page.unrouteAll({ behavior: "ignoreErrors" }));

/** Lässt die erste Anfrage nach der Stildatei mit `rule` scheitern und zählt alle. */
async function failFirst(page: Page, rule: string) {
  const asked = { count: 0 };
  await page.route("**/assets/*.css", async (route) => {
    const response = await route.fetch();
    const css = await response.text();
    if (!css.includes(rule) || ++asked.count > 1) return route.fulfill({ response, body: css });
    return route.abort("connectionreset");
  });
  return asked;
}

test("Stildatei beim stillen Vorladen abgebrochen: der Meeting-Block steht trotzdem gestaltet da", async ({ page }) => {
  const asked = await failFirst(page, ".bx2-meet-doc{");
  await page.goto("/");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  await expect.poll(() => asked.count).toBeGreaterThan(0);
  await page.evaluate(() => (globalThis as unknown as { __based: { client: { command(c: unknown): Promise<unknown> } } }).__based.client.command({ op: "createPage", title: "Weekly" }));
  await page.getByRole("treeitem", { name: "Weekly" }).click();
  await expect(page.getByLabel("Page title")).toHaveValue("Weekly");
  await expectEditable(page);
  await focusEditorEnd(page);
  await page.keyboard.type("/meet");
  await expect(page.getByTestId("slash-menu").getByRole("option", { name: /Meeting notes/ })).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("meeting-block")).toBeVisible();
  await expect(page.locator(".bx2-meet-doc").first()).toHaveCSS("position", "relative");
  expect(asked.count).toBe(2);
});

test("Zahlen in Marken stehen auch ohne Meeting-Block in Mono", async ({ page }) => {
  // Kein Teil mit den Stilen des Meeting-Blocks kommt an: Die Regel gehört zum Baustein und steht im Start-CSS.
  await page.route("**/assets/*.css", async (route) => {
    const response = await route.fetch();
    const css = await response.text();
    return css.includes(".bx2-meet-doc{") ? route.abort() : route.fulfill({ response, body: css });
  });
  await page.goto("/");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  const [plain, token, mono] = await page.evaluate(() => {
    const fontOf = (change: (e: HTMLElement) => void) => {
      const e = document.body.appendChild(document.createElement("span"));
      change(e);
      const font = getComputedStyle(e).fontFamily;
      e.remove();
      return font;
    };
    return [fontOf(() => undefined), fontOf((e) => { e.className = "based-token-mono"; }), fontOf((e) => { e.style.fontFamily = "var(--font-mono)"; })];
  });
  expect(token).toBe(mono);
  expect(token).not.toBe(plain);
});

// Fehlt ein Teil dauerhaft, kommt die Fehlerseite statt endloser Anfragen; neu geladen wird erst auf „Reload this view“.
const DROPPED = { abort: "abgebrochen", missing: "404" } as const;
for (const kind of ["css", "js"] as const) for (const how of ["abort", "missing"] as const) {
  test(`Ansicht ohne ihre ${kind === "css" ? "Stildatei" : "Skriptdatei"} (${DROPPED[how]}): Fehlerseite, wenige Anfragen, danach wieder da`, async ({ page }) => {
    let broken = true, asked = 0;
    await page.route(new RegExp(`/assets/CalendarScreen-[^/]+\\.${kind}$`), (route) => {
      if (!broken) return route.continue();
      asked += 1;
      return how === "abort" ? route.abort("connectionreset") : route.fulfill({ status: 404, body: "" });
    });
    await page.goto("/#calendar");
    const failed = page.getByTestId("view-error");
    await expect(failed).toBeVisible();
    await page.waitForTimeout(1500);
    // Stilles Vorladen, der Versuch beim Öffnen und dessen eine Wiederholung; je Versuch höchstens Vorladen und Import.
    expect(asked).toBeLessThanOrEqual(6);
    const before = asked;
    await failed.getByRole("button", { name: "Reload this view" }).click();
    await expect.poll(() => asked).toBeGreaterThan(before);
    await expect(failed).toBeVisible();
    await page.waitForTimeout(500);
    expect(asked - before).toBeLessThanOrEqual(4);
    broken = false;
    await failed.getByRole("button", { name: "Reload this view" }).click();
    await expect(page.getByTestId("calendar-screen")).toBeVisible();
    await expect(failed).toHaveCount(0);
  });
}

// Ansichten, die nicht vorgeladen werden, folgen derselben Regel (React.lazy allein behielt den Fehler bis zum Neuladen).
test("Papierkorb ohne seine Skriptdatei: Fehlerseite, nach „Reload this view“ wieder da", async ({ page }) => {
  let broken = true, asked = 0;
  await page.route(/\/assets\/Trash-[^/]+\.js$/, (route) => { asked += 1; return broken ? route.abort("connectionreset") : route.continue(); });
  await page.goto("/#trash");
  const failed = page.getByTestId("view-error");
  await expect(failed).toBeVisible();
  await page.waitForTimeout(500);
  expect(asked).toBeLessThanOrEqual(4);
  broken = false;
  await failed.getByRole("button", { name: "Reload this view" }).click();
  await expect(page.getByRole("main").getByRole("heading", { name: "Trash" }).first()).toBeVisible();
});

test("Fehlt dauerhaft ein Teil, den niemand geöffnet hat, bleibt Based ganz und fragt nur selten nach", async ({ page }) => {
  let asked = 0;
  await page.route(/\/assets\/(EventReminders|ReportProblem)-[^/]*\.js/, (route) => { asked++; return route.abort(); });
  await page.goto("/");
  await expect(page.locator("[data-testid=based-root][data-ready]")).toBeVisible();
  await expect.poll(() => asked).toBeGreaterThan(1);
  await page.waitForTimeout(1500);
  expect(asked).toBeLessThanOrEqual(8);
  await expect(page.getByTestId("view-error")).toHaveCount(0);
  // Geöffnet steht die Fehlerseite da, und nach der Rückkehr der Datei der Dialog.
  await page.keyboard.press("ControlOrMeta+Shift+b");
  await expect(page.getByTestId("view-error")).toBeVisible();
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await page.getByRole("button", { name: "Reload this view" }).click();
  await expect(page.getByTestId("view-error")).toHaveCount(0);
  await expect(page.getByRole("dialog")).toBeVisible();
});

test("Terminerinnerungen kommen wieder, sobald das Netz zurück ist, ohne dass jemand die Ansicht wechselt", async ({ page }) => {
  test.slow();
  let broken = true, asked = 0;
  await page.addInitScript(() => localStorage.setItem("based.calendar.remind", "10"));
  await page.route(/\/assets\/EventReminders-[^/]*\.js/, (route) => { asked += 1; return broken ? route.abort() : route.continue(); });
  await page.goto("/");
  await expect(page.locator("[data-testid=based-root][data-ready]")).toBeVisible();
  await expect.poll(() => asked).toBeGreaterThan(1);
  await page.waitForTimeout(1000);
  await expect(page.getByTestId("view-error")).toHaveCount(0);
  broken = false;
  await page.evaluate(() => {
    window.dispatchEvent(new Event("online"));
    // Fällig in fünf Sekunden (zehn Minuten vorher).
    const startMs = Date.now() + 10 * 60_000 + 5000;
    return (globalThis as unknown as { __based: { client: { agents(c: unknown): Promise<unknown> } } }).__based.client
      .agents({ op: "calendarChange", change: { kind: "create", fields: { title: "Standup", startMs, endMs: startMs + 30 * 60_000, allDay: false, zone: Intl.DateTimeFormat().resolvedOptions().timeZone } } });
  });
  await expect(page.getByTestId("event-reminder")).toContainText("Standup", { timeout: 60_000 });
});

test("Chat ohne die Stile seines Eingabefelds: Panel mit Fehlerseite, „Reload this view“ hilft, ⌘J schließt", async ({ page }) => {
  let broken = true, asked = 0;
  await page.route(/\/assets\/Composer-[^/]+\.css$/, (route) => { asked += 1; return broken ? route.abort("connectionreset") : route.continue(); });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#trash");
  await expect(page.getByTestId("agent-button")).toBeVisible();
  await page.keyboard.press("ControlOrMeta+j");
  const failed = page.getByTestId("view-error"), dock = page.getByTestId("chat-dock");
  await expect(failed).toBeVisible();
  await page.waitForTimeout(1000);
  expect(asked).toBeLessThanOrEqual(6);
  // Die Fehlerseite nimmt dem Panel die Taste nicht weg.
  await page.keyboard.press("ControlOrMeta+j");
  await expect(failed).toHaveCount(0);
  await page.keyboard.press("ControlOrMeta+j");
  await expect(failed).toBeVisible();
  broken = false;
  await failed.getByRole("button", { name: "Reload this view" }).click();
  await expect(dock.getByLabel("Ask Based")).toBeVisible();
  await expect(failed).toHaveCount(0);
});

// Antwortet der Server gar nicht: erst ein Ladehinweis, nach zwei Zeitgrenzen (loadLimits.ts) die Fehlerseite.
for (const [hash, name, ready] of [["calendar", "CalendarScreen", "calendar-screen"], ["team", "TeamScreen", "team-screen"]] as const) {
  test(`hängende Stildatei (${name}): Ladehinweis, dann Fehlerseite, eine späte Antwort gilt noch`, async ({ page }) => {
    let answer = () => {};
    const late = new Promise<void>((resolve) => { answer = resolve; });
    let asked = 0;
    await page.route(new RegExp(`/assets/${name}-[^/]+\\.css$`), async (route) => { asked += 1; await late; await route.continue(); });
    await page.clock.install();
    await page.goto(`/#${hash}`);
    const waiting = page.locator(".panel .screen-loading");
    await expect(waiting).toBeVisible();
    await expect.poll(() => waiting.evaluate((e) => getComputedStyle(e, "::after").opacity), { timeout: 8000 }).toBe("1");
    expect(await waiting.evaluate((e) => getComputedStyle(e, "::after").content)).toContain("Opening");
    await page.clock.runFor(29_000);
    await expect(page.getByTestId("view-error")).toHaveCount(0);
    await page.clock.runFor(33_000);
    await expect(page.getByTestId("view-error")).toBeVisible();
    expect(asked).toBeLessThanOrEqual(3);
    answer();
    await expect.poll(() => page.evaluate((file) => [...document.styleSheets].some((s) => s.href?.includes(file)), `${name}-`)).toBe(true);
    await page.getByTestId("view-error").getByRole("button", { name: "Reload this view" }).click();
    await page.clock.runFor(1000);
    await expect(page.getByTestId(ready)).toBeVisible();
  });
}

test("ein gescheitertes Seitenteil nimmt der Ansicht keinen Platz weg", async ({ page }) => {
  await page.route(/\/assets\/(ImportDialog|PhoneBar)-[^/]*\.js/, (route) => route.abort());
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/");
  const failed = page.getByTestId("view-error");
  await expect(failed).toBeVisible();
  expect((await failed.boundingBox())!.height).toBeLessThan(812 / 3);
});

test("ein hängender Dialog zeigt nach dem Öffnen einen Ladehinweis, vorher nichts", async ({ page }) => {
  await page.route(/\/assets\/ReportProblem-[^/]*\.js/, () => undefined);
  await page.goto("/#trash");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
  const waiting = page.locator(".shell-cards > .part-loading, .shell > .part-loading");
  await expect(waiting).toHaveCount(0);
  await page.keyboard.press("ControlOrMeta+Shift+b");
  await expect.poll(() => waiting.evaluate((e) => getComputedStyle(e, "::after").opacity)).toBe("1");
  expect(await waiting.evaluate((e) => e.getBoundingClientRect().width)).toBeLessThan(300);
  // Nur der Hinweis liegt über der Ansicht.
  await expect(page.getByRole("main").getByRole("heading", { name: "Trash" }).first()).toBeVisible();
});

/** ⌘K → „Set up idea filing“, dessen Code nicht ankommt. */
async function openFiling(page: Page) {
  await page.keyboard.press("ControlOrMeta+k");
  await page.getByLabel("Search pages").fill("file ideas");
  await page.getByTestId("qf-command").filter({ hasText: "Set up idea filing" }).click();
}
const apart = (a: { x: number; y: number; width: number; height: number }, b: typeof a) =>
  a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y;

for (const width of [1280, 900]) {
  test(`Karten neben der Ansicht lassen den Chat frei, stehen gestapelt und gehen zu (${width})`, async ({ page }) => {
    await page.route(/\/assets\/(FilingDialog|ReportProblem)-[^/]*\.js/, (route) => route.abort());
    await page.setViewportSize({ width, height: 800 });
    await page.goto("/#trash");
    await expect(page.getByTestId("agent-button")).toBeVisible();
    await openFiling(page);
    const cards = page.getByTestId("view-error");
    await expect(cards).toHaveCount(1);
    await page.keyboard.press("ControlOrMeta+j");
    const field = page.getByTestId("chat-dock").getByLabel("Ask Based");
    await expect(field).toBeVisible();
    const dock = (await page.getByTestId("chat-dock").boundingBox())!;
    expect(apart((await cards.boundingBox())!, dock)).toBe(true);
    await page.keyboard.press("ControlOrMeta+Shift+b");
    await expect(cards).toHaveCount(2);
    const [first, second] = [(await cards.nth(0).boundingBox())!, (await cards.nth(1).boundingBox())!];
    expect(apart(first, second)).toBe(true);
    for (const card of [first, second]) {
      expect(card.x).toBeGreaterThanOrEqual(0);
      expect(card.y).toBeGreaterThanOrEqual(0);
      expect(apart(card, dock)).toBe(true);
    }
    // Die Meldung des Berichtsdialogs bietet nicht an, sich selbst zu melden.
    await expect(cards.getByRole("button", { name: "Report" })).toHaveCount(1);
    await cards.first().getByRole("button", { name: "Close" }).click();
    await expect(cards).toHaveCount(1);
    await cards.first().getByRole("button", { name: "Close" }).click();
    await expect(cards).toHaveCount(0);
  });
}
