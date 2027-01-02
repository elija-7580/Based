// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test, type Page } from "@playwright/test";
import { installMailFake } from "./mail-fake.js";

// Eine Belegung für alle Bereiche (Elijá, 24.12.2026): dieselbe Handlung hat überall dieselbe Taste (packages/ui/src/
// actionKeys.ts), Tasten stehen erst da, solange ⌘ gehalten wird, und ⌘Z nimmt überall die letzte Aktion zurück.
// Fotos (BASED_SCREENSHOTS=1): test-results/screens/web-action-keys-<stelle>-<theme>-<breite>.png.

const SIZES = [{ width: 1280, height: 820 }, { width: 900, height: 600 }, { width: 1728, height: 1000 }];
const MOD = "ControlOrMeta";
type Based = { client: Record<string, (q: unknown) => Promise<unknown>> };
const call = <T,>(page: Page, method: string, q: unknown) =>
  page.evaluate(([m, query]) => (globalThis as unknown as { __based: Based }).__based.client[m as string]!(query), [method, q] as const) as Promise<T>;

async function open(page: Page, hash: string, o: { mail?: boolean; theme?: string } = {}) {
  await page.addInitScript((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), o.theme ?? "light");
  // Fotos mit den Zeichen des Macs (⌘, ⌫), dort benutzt Elijá die App.
  if (process.env.BASED_SCREENSHOTS === "1") await page.addInitScript(() => Object.defineProperty(navigator, "platform", { get: () => "MacIntel" }));
  if (o.mail) await page.addInitScript(installMailFake, { accounts: 1 as const });
  await page.setViewportSize(SIZES[0]!);
  await page.goto("/#" + hash);
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
}
const go = async (page: Page, hash: string) => { await page.evaluate((h) => { location.hash = h; }, hash); };

/** ⌘ (Strg) halten, bis die Tasten stehen; `then` läuft, solange gehalten wird. */
async function hold(page: Page, then: () => Promise<void>) {
  const apple = await page.evaluate(() => /Mac|iPhone|iPad/.test(navigator.platform) || /Mac OS X|iPhone|iPad/.test(navigator.userAgent));
  const key = apple ? "Meta" : "Control";
  await page.keyboard.down(key);
  await expect(page.locator(":root[data-show-keys]")).toHaveCount(1);
  await then();
  await page.keyboard.up(key);
  await expect(page.locator(":root[data-show-keys]")).toHaveCount(0);
}
/** Sichtbare Kappen in der Fläche und wo ihre Knöpfe stehen. */
const caps = (page: Page) => page.evaluate(() => [...document.querySelectorAll<HTMLElement>(".panel :is(.keycap, .based-hints)")]
  .filter((e) => e.checkVisibility({ visibilityProperty: true }) && e.getClientRects().length).map((e) => e.textContent!));
const places = (page: Page) => page.evaluate(() => [...document.querySelectorAll<HTMLElement>(".panel :is(button, input, h1, h2, li, [role=row])")]
  .filter((e) => e.getClientRects().length).map((e) => { const r = e.getBoundingClientRect(); return [r.x, r.y, r.width, r.height].map(Math.round).join(","); }));
async function shots(page: Page, name: string, theme: string, browserName: string) {
  if (process.env.BASED_SCREENSHOTS !== "1" || browserName !== "chromium") return;
  for (const size of SIZES) {
    await page.setViewportSize(size);
    await page.waitForTimeout(250);
    await page.screenshot({ path: `test-results/screens/web-action-keys-${name}-${theme}-${size.width}.png` });
  }
  await page.setViewportSize(SIZES[0]!);
}

for (const area of ["home", "notifications", "foryou", "tasks", "team", "calendar", "calls", "customers", "drive", "library", "projects", "connections", "mail"]) {
  test(`${area}: Tasten stehen erst beim Halten von ⌘ da, und nichts verschiebt sich`, async ({ page }) => {
    await open(page, area === "projects" ? "team-projects" : area, { mail: true });
    if (area === "mail") await expect(page.getByTestId("mail-row").first()).toBeVisible();
    // Erst messen, wenn die Fläche fertig geladen ist und steht (unter Last kommen Zeilen später als nach 300 ms)
    let before: string[] = [];
    await expect.poll(async () => { const was = before; await page.waitForTimeout(400); before = await places(page); return was.length > 0 && was.join() === before.join(); }).toBe(true);
    expect(await caps(page)).toEqual([]);
    await hold(page, async () => {
      expect((await caps(page)).length).toBeGreaterThan(0);
      expect(await places(page)).toEqual(before);
    });
    expect(await caps(page)).toEqual([]);
  });
}

test("„/“ und ⌘F gehen in jedem Bereich in seine Suche", async ({ page }) => {
  await open(page, "customers", { mail: true });
  // Eine leere Liste hat keine Suche: in jedem Bereich liegt etwas.
  await call(page, "customers", { op: "seed", companies: 2 });
  await call(page, "calls", { op: "create" });
  await go(page, "drive");
  await page.getByTestId("drive-file-input").setInputFiles([{ name: "Plan.txt", mimeType: "text/plain", buffer: Buffer.from("x") }]);
  await expect(page.locator("[data-drive-row]")).toHaveCount(1);
  for (const [area, name] of [["customers", "Search people"], ["calls", "Search meetings"], ["drive", "Search Drive"], ["library", /Search/], ["connections", "Search connections"], ["mail", "Search mail"]] as const) {
    await go(page, area);
    const field = page.locator(".panel").getByRole("searchbox", { name });
    await expect(field).toBeVisible();
    for (const key of ["/", `${MOD}+f`]) {
      await page.keyboard.press(key);
      await expect(field, `${area}: ${key}`).toBeFocused();
      await expect(field).toHaveValue("");
      await field.evaluate((e: HTMLElement) => e.blur());
    }
  }
  await go(page, "calendar");
  await expect(page.getByTestId("calendar-screen")).toBeVisible();
  await page.keyboard.press("/");
  await expect(page.locator(".cal-planner input").first()).toBeFocused();
});

for (const theme of ["light", "dark"]) {
  test(`Mail: beim Halten steht jede Taste an ihrem Knopf; ⌘Z holt Archiviertes zurück, ⇧⌘Z wiederholt (${theme})`, async ({ page, browserName }) => {
    await open(page, "mail", { mail: true, theme });
    const rows = page.getByTestId("mail-row");
    await expect(rows.first()).toBeVisible();
    await rows.nth(1).focus();
    await shots(page, "mail-ruhe", theme, browserName);
    await hold(page, async () => {
      await expect(page.getByTestId("mail-keys")).toContainText("archive");
      await shots(page, "mail-liste", theme, browserName);
    });
    const subject = await rows.nth(1).locator(".mail-row-subject").innerText();
    const same = rows.filter({ hasText: subject });
    await page.keyboard.press("Enter");
    const reader = page.getByTestId("mail-reader");
    await expect(reader.getByTestId("mail-message").first()).toBeVisible();
    const cap = (name: RegExp) => reader.getByRole("button", { name }).locator(".based-button-keys").first();
    await expect(cap(/^Reply/)).toBeHidden();
    await expect(cap(/^Assign/)).toBeHidden();
    await hold(page, async () => {
      for (const [name, key] of [[/^Reply/, "R"], [/^Archive/, "E"], [/^Assign/, "A"], [/^Mark as unread/, "U"], [/^More actions/, "."]] as const) {
        await expect(cap(name)).toBeVisible();
        await expect(cap(name)).toHaveText(key);
      }
      await shots(page, "mail-offen", theme, browserName);
    });
    await page.keyboard.press("Escape");
    await expect(reader).toHaveCount(0);
    await same.first().focus();
    await page.keyboard.press("e");
    await expect(same).toHaveCount(0);
    await page.keyboard.press(`${MOD}+z`);
    await expect(same).toHaveCount(1);
    await page.keyboard.press(`${MOD}+Shift+z`);
    await expect(same).toHaveCount(0);
    await page.keyboard.press(`${MOD}+z`);
    await expect(same).toHaveCount(1);
  });
}

test("⌘Z wirkt auch aus einem anderen Bereich, in der Reihenfolge der Aktionen; im Text bleibt es beim Text", async ({ page }) => {
  await open(page, "customers");
  await call(page, "customers", { op: "seed", companies: 4 });
  const people = page.getByTestId("customers-people").getByRole("link");
  await expect(people.first()).toBeVisible();
  const total = await people.count();
  await people.first().focus();
  await page.keyboard.press("e");
  await expect(people).toHaveCount(total - 1);

  await go(page, "drive");
  await page.getByTestId("drive-file-input").setInputFiles(["Plan.txt", "Seeds.txt"].map((name) => ({ name, mimeType: "text/plain", buffer: Buffer.from("x") })));
  const file = page.locator("[data-drive-row]").filter({ hasText: "Plan.txt" });
  await expect(file).toBeVisible();
  await expect(page.locator("[data-drive-row]")).toHaveCount(2);
  await file.locator("a.drive-open").focus();
  await page.keyboard.press("Backspace");
  await expect(file).toHaveCount(0);

  // Im Suchfeld gehört ⌘Z dem Text
  const search = page.getByRole("searchbox", { name: "Search Drive" });
  await search.fill("Pl");
  await search.press(`${MOD}+z`);
  await page.waitForTimeout(300);
  await expect(file).toHaveCount(0);
  await search.fill("");
  await search.evaluate((e: HTMLElement) => e.blur());

  await go(page, "calls");
  await expect(page.getByTestId("calls-screen")).toBeVisible();
  await page.keyboard.press(`${MOD}+z`);
  await page.keyboard.press(`${MOD}+z`);
  await expect(page.getByTestId("trash-toast")).toBeVisible();
  await go(page, "customers");
  await expect(people).toHaveCount(total);
  await go(page, "drive");
  await expect(file).toBeVisible();
  await page.keyboard.press(`${MOD}+Shift+z`);
  await go(page, "customers");
  await expect(people).toHaveCount(total - 1);
});

test("Aufgaben: E erledigt, ⌘Z öffnet sie wieder", async ({ page }) => {
  await open(page, "tasks");
  const tracker = page.getByTestId("tasks-tracker");
  await tracker.getByRole("button", { name: "New", exact: true }).last().click();
  await page.waitForFunction(() => document.activeElement?.matches("input, textarea, [contenteditable=true]"));
  await page.keyboard.type("Budget");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Escape");
  const row = tracker.getByRole("row").filter({ hasText: "Budget" });
  await row.getByRole("gridcell").nth(1).click();
  await page.keyboard.press("Escape");
  await expect(row.getByRole("button", { name: "Status: Not started" })).toBeVisible();
  await page.keyboard.press("e");
  await expect(tracker.getByRole("button", { name: "Status: Not started" })).toHaveCount(0);
  await page.keyboard.press(`${MOD}+z`);
  await expect(row.getByRole("button", { name: "Status: Not started" })).toBeVisible();
});

// Fund vom 24.12.2026: die Listen von Home und Inbox sind selbst eine Listbox; mit dem Fokus darin galten sie als offenes Menü.
test("Fokus in der Liste von Home und Inbox: ⌘Z, ⇧⌘Z und „.“ wirken wie überall", async ({ page }) => {
  await open(page, "home");
  await page.evaluate(() => (globalThis as unknown as { __based: { client: { command(c: unknown): Promise<string> } } }).__based.client.command({ op: "seedDueTasks" }));
  await page.getByRole("navigation", { name: "Workspace" }).getByRole("button", { name: "Home" }).click();
  const home = page.getByTestId("home-list");
  const rent = home.getByText("Pay rent", { exact: true });
  await rent.click();
  await expect(home).toBeFocused();
  await page.keyboard.press("e");
  await expect(rent).toHaveCount(0);
  await expect(home).toBeFocused();
  await page.keyboard.press(`${MOD}+z`);
  await expect(rent).toHaveCount(1);
  await page.keyboard.press(`${MOD}+Shift+z`);
  await expect(rent).toHaveCount(0);
  await page.keyboard.press(`${MOD}+z`);
  await expect(rent).toHaveCount(1);
  await home.focus();
  await page.keyboard.press(".");
  await expect(page.getByRole("menu").first()).toBeVisible();
  await page.keyboard.press("Escape");

  await go(page, "notifications");
  const inbox = page.getByTestId("notifications-list");
  const rows = inbox.getByRole("option");
  await expect(rows.first()).toBeVisible();
  const n = await rows.count();
  await inbox.focus();
  await page.keyboard.press("j");
  await page.keyboard.press("e");
  await expect(rows).toHaveCount(n - 1);
  await expect(inbox).toBeFocused();
  await page.keyboard.press(`${MOD}+z`);
  await expect(rows).toHaveCount(n);
});
