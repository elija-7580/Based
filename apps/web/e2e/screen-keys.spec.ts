// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test, type Page } from "@playwright/test";
import { pickView } from "./pick-view.js";

// Tastatur am Desktop, die Lücken in Meetings, People, Zeitachse und Kalender (Elija 22.12.2026): jeder Ablauf hier läuft
// ganz ohne Maus. Die Kappe am Knopf ist die Belegung (shell/screenKeys.ts); ⌘/Strg halten zeigt, was keinen Knopf hat.
// Fotos (BASED_SCREENSHOTS=1): test-results/screens/web-keys-<zustand>-<theme>-<breite>.png.

const SIZES = [{ width: 1280, height: 820 }, { width: 900, height: 600 }, { width: 1728, height: 1000 }];
const APPLE_MS = 978_307_200_000;

type Based = { client: Record<string, (q: unknown) => Promise<unknown>> & { openPage(id: string): Promise<{ store: Store }> }; history: { navigate(r: unknown): void } };
interface Tx { put(r: unknown): void; remove(k: string): void }
interface Store {
  blocks: Map<string, { id: string; text?: string; props?: { databaseID?: string } }>;
  databases: Map<string, Record<string, unknown>>;
  views: Map<string, { id: string; blockID: string }>;
  children(parent: string): string[];
  transact(name: string, f: (tx: Tx) => void): void;
}

const call = <T,>(page: Page, method: string, q: unknown) =>
  page.evaluate(([m, query]) => (globalThis as unknown as { __based: Based }).__based.client[m as string]!(query), [method, q] as const) as Promise<T>;

async function open(page: Page, hash: string, theme = "light") {
  await page.addInitScript((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
  await page.setViewportSize(SIZES[0]!);
  await page.goto("/#" + hash);
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "");
}

async function shots(page: Page, name: string, theme: string, browserName: string) {
  if (process.env.BASED_SCREENSHOTS !== "1" || browserName !== "chromium") return;
  for (const size of SIZES) {
    await page.setViewportSize(size);
    await page.waitForTimeout(300);
    await page.screenshot({ path: `test-results/screens/web-keys-${name}-${theme}-${size.width}.png` });
  }
  await page.setViewportSize(SIZES[0]!);
}

/** Nichts läuft waagrecht über, in keiner der drei Größen. */
async function fits(page: Page) {
  for (const size of SIZES) {
    await page.setViewportSize(size);
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  }
  await page.setViewportSize(SIZES[0]!);
}

/** Keine Taste im Kopf einer Datumsansicht verdeckt einen anderen Knopf, auch wenn der Kopf im schmalen Fenster umbricht. */
async function capsClear(page: Page) {
  for (const size of SIZES) {
    await page.setViewportSize(size);
    await expect.poll(() => page.evaluate(() => {
      const bar = [...document.querySelectorAll(".dbui-cal-bar")].find((b) => b.getClientRects().length)!;
      const buttons = [...bar.querySelectorAll("button")];
      const caps = [...bar.querySelectorAll('[data-key-target^="dates."] .keycap')];
      const hits = caps.flatMap((cap) => {
        const c = cap.getBoundingClientRect();
        return buttons.filter((b) => {
          const r = b.getBoundingClientRect();
          return !b.contains(cap) && Math.min(c.right, r.right) - Math.max(c.left, r.left) > 1 && Math.min(c.bottom, r.bottom) - Math.max(c.top, r.top) > 1;
        }).map((b) => `${cap.textContent} auf ${b.textContent || b.getAttribute("aria-label")}`);
      });
      return caps.length ? hits : ["keine Kappen"];
    }), { message: `Kappen bei ${size.width}` }).toEqual([]);
  }
  await page.setViewportSize(SIZES[0]!);
}

/** ⌘/Strg lange halten, prüfen, loslassen. */
async function holding(page: Page, check: () => Promise<void>) {
  const apple = await page.evaluate(() => /Mac|iPhone|iPad/.test(navigator.platform) || /Mac OS X|iPhone|iPad/.test(navigator.userAgent));
  const mod = apple ? "Meta" : "Control";
  await page.keyboard.down(mod);
  await expect.poll(() => page.evaluate(() => document.documentElement.hasAttribute("data-show-keys")), { timeout: 3000 }).toBe(true);
  await check();
  await page.keyboard.up(mod);
  await expect.poll(() => page.evaluate(() => document.documentElement.hasAttribute("data-show-keys"))).toBe(false);
}

for (const theme of ["light", "dark"] as const) {
  test(`Calls ohne Maus: Listen, Suche, Transkript, Aufgabe, Umbenennen, Löschen (${theme})`, async ({ page, browserName }) => {
    await open(page, "calls", theme);
    await call(page, "calls", { op: "seed", count: 12 });
    const rows = page.getByTestId("calls-row");
    await expect(rows).toHaveCount(9);

    // ⌘ halten: 1 und 2 an den Listen, F im Suchfeld
    await holding(page, async () => {
      await expect(page.locator('[data-testid^="calls-view-"] [data-key-target="calls.lists"]')).toHaveText(["1", "2"]);
      await expect(page.locator('.calls-search [data-key-target="go.search"]')).toHaveText("/");
      await shots(page, "calls", theme, browserName);
    });
    await page.keyboard.press("2");
    await expect(rows).toHaveCount(3);
    await page.keyboard.press("1");
    await expect(rows).toHaveCount(9);
    await page.keyboard.press("/");
    await expect(page.getByRole("searchbox", { name: "Search meetings" })).toBeFocused();
    await page.keyboard.type("1"); // im Feld ist die Ziffer Text
    await expect(page.getByRole("searchbox", { name: "Search meetings" })).toHaveValue("1");
    await page.keyboard.press("Backspace");
    await page.keyboard.press("Escape");
    await expect(rows.first()).toBeFocused();
    await page.keyboard.press("Enter");

    // Transkript: 2 zeigt es, J/K wandern, die Kappen stehen am gewählten Absatz
    const screen = page.getByTestId("call-screen");
    await expect(screen.getByTestId("call-title")).toBeVisible();
    const lines = screen.locator(".call-line");
    await page.keyboard.press("2");
    await expect(lines.first()).toBeFocused();
    await page.keyboard.press("j");
    await expect(lines.nth(1)).toBeFocused();
    await expect(screen.locator('.based-button-keys[data-keys="T"]')).toHaveCount(1);
    await expect(lines.nth(1).locator('.based-button-keys[data-keys="T"]')).toBeAttached();
    await shots(page, "call", theme, browserName);
    await page.keyboard.press("t");
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(lines.nth(1)).toBeFocused();

    // „.“ öffnet More: jeder Eintrag mit Taste zeigt sie, der letzte liegt nicht unter dem Rand
    await page.keyboard.press(".");
    await expect(page.getByRole("menuitem", { name: "Rename" })).toBeFocused();
    await expect(page.getByRole("menuitem", { name: "Rename" })).toContainText("F2");
    await expect(page.getByRole("menuitem", { name: "Delete" })).toBeInViewport({ ratio: 1 });
    await shots(page, "call-more", theme, browserName);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("menuitem")).toHaveCount(0);

    // F2 benennt um, der Cursor steht im Feld
    await page.keyboard.press("F2");
    await expect(page.getByTestId("call-rename").getByLabel("Name")).toBeFocused();
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type("Pilot with Northwind");
    await page.keyboard.press("Enter");
    await expect(screen.getByTestId("call-title")).toHaveText("Pilot with Northwind");

    // ⌫ fragt nach, Esc lässt alles stehen; Esc führt zurück zur Liste
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await page.keyboard.press("Backspace");
    await expect(page.getByRole("alertdialog")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
    await expect(screen.getByTestId("call-title")).toHaveText("Pilot with Northwind");
    await page.keyboard.press("Escape");
    await expect(rows).toHaveCount(9);
  });

  test(`People ohne Maus: Listen, Archiv mit Undo, Personenseite, Entwurf (${theme})`, async ({ page, browserName }) => {
    test.setTimeout(60_000);
    await open(page, "customers", theme);
    const list = page.getByTestId("customers-screen");
    const seeded = await call<{ personID: string }>(page, "customers", { op: "seed", companies: 4 });
    const people = page.getByTestId("customers-people").getByRole("link");
    await expect(people).toHaveCount(7);

    await holding(page, async () => {
      const caps = page.getByTestId("area-sidebar").locator('[data-key-target="people.lists"]');
      await expect(caps).toHaveText(["1", "2", "3", "4"]);
      // die Zahl am Ende der Zeile macht der Taste Platz
      await expect(page.getByTestId("customers-nav-people").locator(".nav-row-count")).toBeHidden();
      await shots(page, "people", theme, browserName);
    });
    await page.keyboard.press("2");
    await expect(page).toHaveURL(/#customers-companies$/);
    await page.keyboard.press("3");
    await expect(page).toHaveURL(/#customers-sales$/);
    await page.keyboard.press("4");
    await expect(page).toHaveURL(/#customers-pipelines/);
    await expect(page.getByTestId("board")).toBeVisible();
    await page.keyboard.press("j");
    await expect(page.locator(".dbui-card-open").first()).toBeFocused();
    await page.keyboard.press("1");
    await expect(people).toHaveCount(7);

    // E legt die gewählte Person ins Archiv, die nächste rückt nach; Rückgängig holt sie zurück
    await page.keyboard.press("j");
    await page.keyboard.press("j");
    await expect(people.nth(1)).toBeFocused();
    const name = await people.nth(1).getAttribute("aria-label") ?? "";
    await page.keyboard.press("e");
    await expect(people).toHaveCount(6);
    await expect(list.getByRole("link", { name, exact: true })).toHaveCount(0);
    const next = await people.nth(1).getAttribute("aria-label");
    await expect.poll(() => page.evaluate(() => { const a = document.activeElement; return a?.getAttribute("aria-label") ?? `${a?.tagName}.${a?.className}`; })).toBe(next);
    await page.keyboard.press("ControlOrMeta+z");
    await expect(people).toHaveCount(7);

    // Personenseite: Kappen an den Knöpfen in einer Zeile, Ziffern wechseln den Reiter
    await page.keyboard.press("k");
    await page.keyboard.press("Enter");
    const screen = page.getByTestId("customer-screen");
    await expect(screen).toHaveAttribute("data-loaded", "");
    await page.goto("/#customer-" + seeded.personID); // hat Mail, Telefon und Firma, also alle Knöpfe
    await expect(page.getByTestId("customer-name")).toHaveText("Jane Doe");
    const actions = screen.getByRole("group", { name: "Actions" });
    await expect(actions.locator(".based-button-keys[data-keys]")).toHaveText(["A", "T", "M", "L", "P", "."]);
    const tops = await actions.locator(":scope > *").evaluateAll((els) => [...new Set(els.filter((e) => e.getClientRects().length).map((e) => Math.round(e.getBoundingClientRect().top)))]);
    expect(tops.length, "eine Zeile bei 1280").toBe(1);
    await fits(page);
    await shots(page, "person", theme, browserName);
    const tabs = page.getByTestId("customer-tabs");
    await page.keyboard.press("2");
    await expect(tabs.getByRole("radio", { name: "Timeline" })).toBeChecked();
    await page.keyboard.press("1");
    await expect(tabs.getByRole("radio", { name: "Overview" })).toBeChecked();
    await page.keyboard.press("p");
    await expect(page.getByRole("menuitem").first()).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("menuitem")).toHaveCount(0);
    await page.keyboard.press("Backspace");
    await expect(page.getByRole("alertdialog")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
    // „Ask Based“ steht im Menü „More“, die Taste I wirkt auch ohne das Menü
    await page.keyboard.press(".");
    await expect(page.getByRole("menuitem", { name: /^Ask Based/ })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("menuitem")).toHaveCount(0);

    // F2 in den Namen, ⌘Enter speichert aus dem Feld heraus
    await page.keyboard.press("F2");
    const field = page.getByTestId("customer-details").getByLabel("Name");
    await expect(field).toBeFocused();
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type("Zoe Berg");
    await page.keyboard.press("ControlOrMeta+Enter");
    await expect(page.getByTestId("customer-name")).toHaveText("Zoe Berg");

    // Weit unten geöffnet, liegt das Menü trotzdem im Bild
    await page.keyboard.press("Escape");
    await page.keyboard.press(".");
    await expect(page.getByRole("menuitem", { name: /^Delete/ })).toBeInViewport({ ratio: 1 });
    await page.keyboard.press("Escape");
    await expect(page.getByRole("menuitem")).toHaveCount(0);

    // Nicht gespeichert: Esc fragt, statt das Getippte zu verlieren
    await page.keyboard.press("F2");
    await page.keyboard.type("Someone else");
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    const ask = page.getByRole("dialog").filter({ hasText: "Unsaved changes" });
    await expect(ask).toBeVisible();
    await ask.getByRole("button", { name: "Discard" }).click();
    await expect(people).toHaveCount(7);
    await expect(list.getByRole("link", { name: "Zoe Berg" })).toHaveCount(1);

    // I fragt Based nach der Person
    await list.getByRole("link", { name: "Zoe Berg" }).click();
    await expect(page.getByTestId("customer-name")).toHaveText("Zoe Berg");
    await page.keyboard.press("i");
    await expect(page.getByText("Tell me what we know about Zoe Berg").first()).toBeVisible();
  });

  test(`Tasks-Gantt ohne Maus: auf heute legen, verschieben, verknüpfen (${theme})`, async ({ page, browserName }) => {
    await open(page, "tasks", theme);
    const tracker = page.getByTestId("tasks-tracker");
    await expect(tracker).toBeVisible();
    for (const title of ["Design the page", "Build the page", "Ship the page"]) {
      await page.keyboard.press("n");
      await page.waitForFunction(() => { const a = document.activeElement as HTMLElement | null; return !!a && (a.tagName === "INPUT" || a.tagName === "TEXTAREA" || a.isContentEditable); });
      await page.keyboard.type(title);
      await page.keyboard.press("Enter");
      await expect(tracker.getByRole("row").filter({ hasText: title })).toBeVisible();
      await page.keyboard.press("Escape");
      await expect.poll(() => page.evaluate(() => document.activeElement?.matches("input, textarea, [contenteditable=true]"))).toBe(false);
    }
    await pickView(tracker, "Gantt");
    await tracker.getByRole("tab", { name: "Gantt", exact: true }).focus();
    await expect(page.getByTestId("timeline")).toBeVisible();
    const bar = (t: string) => tracker.locator(".dbui-tl-bar").filter({ hasText: t });
    const undated = (t: string) => tracker.locator("[data-undated-id]").filter({ hasText: t });

    // U springt zu den Aufgaben ohne Datum, ⌥→ legt sie auf heute; der Fokus geht mit auf den Balken
    for (const title of ["Design the page", "Build the page", "Ship the page"]) {
      await page.keyboard.press("u");
      await expect(undated(title)).toBeFocused();
      await page.keyboard.press("Alt+ArrowRight");
      await expect(bar(title)).toBeFocused();
    }
    await page.keyboard.press("k");
    await expect(bar("Build the page")).toBeFocused();
    const before = await bar("Build the page").getAttribute("aria-label");
    await page.keyboard.press("Alt+ArrowRight");
    await expect(bar("Build the page")).not.toHaveAttribute("aria-label", before!);
    await expect(bar("Build the page")).toBeFocused();

    // L verknüpft: der Balken, dann mit ↓ der wartende, Enter. Esc bricht ab, ohne die Ansicht zu verlassen.
    await page.keyboard.press("ArrowUp");
    await expect(bar("Design the page")).toBeFocused();
    await page.keyboard.press("l");
    const status = page.getByTestId("timeline").getByRole("status");
    await expect(status).toContainText("Pick what waits for “Design the page”");
    await page.keyboard.press("ArrowDown");
    await expect(page.getByTestId("timeline-links").locator(".pending")).toHaveCount(1);
    await expect(page.getByRole("tooltip")).toHaveCount(0); // verdeckte sonst den nächsten Balken
    await shots(page, "gantt-link", theme, browserName);
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("timeline-links").locator(".dbui-tl-link")).toHaveCount(1);
    await expect(page.getByTestId("row-peek")).toHaveCount(0);
    await expect(bar("Build the page")).toBeFocused();
    await page.keyboard.press("l");
    await expect(status).toContainText("Pick what waits for");
    await page.keyboard.press("Escape");
    await expect(status).toBeEmpty();
    await expect(bar("Build the page")).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("row-peek")).toBeVisible();
  });

  test(`Datenbank ohne Maus: Zeitachse und Kalender (${theme})`, async ({ page, browserName }) => {
    await open(page, "home", theme);
    await seedDates(page);
    const timeline = page.getByTestId("timeline");
    await expect(timeline).toBeVisible();
    await holding(page, async () => {
      await expect(timeline.locator('[data-key-target="dates.zoom"]')).toHaveText(["+", "-"]);
      await expect(timeline.locator('[data-key-target="dates.today"]')).toHaveText("T");
      await expect(timeline.locator('[data-key-target="dates.undated"]')).toHaveText("U");
      await expect(timeline.locator('[data-key-target="dates.step"]')).toHaveCount(2);
      await capsClear(page);
      await shots(page, "timeline", theme, browserName);
    });
    await expect(timeline).toHaveAttribute("data-scale", "week");
    await page.keyboard.press("+");
    await expect(timeline).toHaveAttribute("data-scale", "day");
    await page.keyboard.press("-");
    await page.keyboard.press("-");
    await expect(timeline).toHaveAttribute("data-scale", "month");

    // ↓ in die Ansicht, dann Zeile für Zeile – auch zu einem Balken weit außerhalb des Bildes
    const bar = (t: string) => timeline.locator(".dbui-tl-bar").filter({ hasText: t });
    const scroll = page.getByTestId("timeline-scroll");
    await page.keyboard.press("ArrowDown");
    await expect(bar("Plan")).toBeFocused();
    const left = await scroll.evaluate((el) => el.scrollLeft);
    await page.keyboard.press("ArrowDown");
    await expect(bar("Far away")).toBeFocused();
    await expect(bar("Far away")).toBeInViewport();
    const far = await scroll.evaluate((el) => el.scrollLeft);
    expect(far).toBeGreaterThan(left);
    await page.keyboard.press("Alt+Shift+ArrowRight");
    await expect(bar("Far away")).toBeFocused();
    await page.keyboard.press("t");
    await expect.poll(() => scroll.evaluate((el) => el.scrollLeft)).toBeLessThan(far);
    await expect(scroll).toBeFocused(); // der Balken ist aus dem Bild, das Raster hält den Fokus
    const today = await scroll.evaluate((el) => el.scrollLeft);
    await page.keyboard.press("Shift+ArrowRight");
    await expect.poll(() => scroll.evaluate((el) => el.scrollLeft)).toBeGreaterThan(today);

    // Kalender: ↓ vom Reiter zum ersten Eintrag, Zeitraum und Modus wechseln, ohne den Fokus zu verlieren
    await pickView(page, "Calendar");
    await page.getByRole("tab", { name: "Calendar" }).focus();
    const calendar = page.getByTestId("calendar"), grid = page.getByTestId("calendar-scroll");
    await expect(calendar).toBeVisible();
    await holding(page, async () => {
      await expect(calendar.locator('[data-key-target="dates.zoom"]')).toHaveText("+");
      // Beim Ändern der Fenstergröße bleibt der Monat stehen, auch nicht für ein Bild der falsche
      const titles = await page.getByTestId("calendar-title").evaluateHandle((el) => {
        const seen = new Set([el.textContent]);
        new MutationObserver(() => seen.add(el.textContent)).observe(el, { childList: true, characterData: true, subtree: true });
        return seen;
      });
      await capsClear(page);
      expect(await titles.evaluate((seen) => [...seen])).toHaveLength(1);
      await shots(page, "calendar", theme, browserName);
    });
    await page.getByRole("tab", { name: "Calendar" }).focus();
    await page.keyboard.press("ArrowDown");
    await expect(calendar.locator(".dbui-cal-entry").filter({ hasText: "Plan" }).first()).toBeFocused();
    // Liegt der erste Eintrag unter dem Rand (am Monatsende der Normalfall), holt ↓ ihn ins Bild
    const plan = calendar.locator(".dbui-cal-entry").filter({ hasText: "Plan" }).first();
    // WebKit rollt nach der Taste davor manchmal noch einmal zurück: erst weiter, wenn der Eintrag wirklich draußen steht
    await expect(async () => {
      await grid.evaluate((el) => {
        const entry = el.querySelector(".dbui-cal-entry")!.getBoundingClientRect(), box = el.getBoundingClientRect();
        if (entry.top < box.bottom) el.scrollTop -= box.bottom - entry.top + 10;
      });
      await expect(plan).not.toBeInViewport({ timeout: 500 });
    }).toPass({ timeout: 5000 });
    await page.getByRole("tab", { name: "Calendar" }).focus();
    await page.keyboard.press("ArrowDown");
    await expect(plan).toBeFocused();
    await expect(plan).toBeInViewport({ ratio: 1 });
    const month = await calendar.locator(".dbui-cal-title").textContent();
    await page.keyboard.press("Shift+ArrowRight");
    await expect(calendar.locator(".dbui-cal-title")).not.toHaveText(month!);
    await expect(grid).toBeFocused();
    await page.keyboard.press("t");
    await page.keyboard.press("+");
    await expect(calendar).toHaveAttribute("data-mode", "week");
    await expect(grid).toBeFocused();
    await page.keyboard.press("-");
    await expect(calendar).toHaveAttribute("data-mode", "month");
    await page.keyboard.press("u");
    await expect(page.locator(".dbui-cal-popitem").first()).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("row-peek")).toBeVisible();
  });
}

/** Datenbank mit Zeitachse und Kalender: drei Zeilen um heute, eine in 200 Tagen, zwei ohne Datum. */
async function seedDates(page: Page) {
  await page.evaluate(async (epoch) => {
    const b = (globalThis as unknown as { __based: Based }).__based;
    const blockID = await b.client.command!({ op: "createDatabase", rows: 0, title: "Launch" }) as string;
    const { store } = await b.client.openPage(blockID);
    const block = store.blocks.get(blockID)!, dbID = block.props!.databaseID!, db = store.databases.get(dbID)!;
    const now = (Date.now() - epoch) / 1000, today = new Date();
    const at = (d: number) => (new Date(today.getFullYear(), today.getMonth(), today.getDate() + d).getTime() - epoch) / 1000;
    const rows: [string, number?, number?][] = [["Plan", 0, 3], ["Far away", 200, 210], ["Build", 1, 5], ["Someday A"], ["Someday B"], ["Ship", 6, 7]];
    store.transact("Seed", (tx) => {
      for (const id of [...store.children("d:" + dbID)]) tx.remove("block:" + id);
      for (const v of [...store.views.values()]) if (v.blockID === blockID) tx.remove("view:" + v.id);
      tx.put({ kind: "database", data: { ...db, properties: [{ id: "title", name: "Name", type: "title" }, { id: "dt", name: "Date", type: "date" }] } });
      ["timeline", "calendar"].forEach((type, i) => tx.put({ kind: "view", data: { id: "v-" + type, databaseID: dbID, blockID, name: type === "timeline" ? "Timeline" : "Calendar", type, datePropertyID: "dt", sortKey: "a" + i, createdAt: now, updatedAt: now, stamp: db.stamp } }));
      tx.put({ kind: "block", data: { ...block, props: { ...block.props, viewIDs: ["v-timeline", "v-calendar"] } } });
      rows.forEach(([text, from, to], i) => tx.put({ kind: "block", data: { id: crypto.randomUUID(), type: "page", parent: "d:" + dbID, sk: "c0" + i, text, createdAt: now, updatedAt: now,
        values: from === undefined ? {} : { dt: { date: { _0: { start: at(from), end: at(to!), includeTime: false } } } } } }));
    });
    b.history.navigate({ name: "page", id: blockID });
  }, APPLE_MS);
  await expect(page.getByTestId("database-view")).toBeVisible();
}
