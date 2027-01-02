// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { expect, test, type Page } from "@playwright/test";
import { ready } from "./crawl-tools.js";
import { overflows, overlaps } from "./layout-checks.js";
import { classicHome } from "./classic-home.js";

// Offene Punkte des Durchlaufs (Elijá, 25. 12. 2026): Projekte-Liste mit nächstem Schritt, Zuständigen und Fortschritt;
// Monat, der den Platz einer Zelle ausnutzt; Kommentare, Personen und Meilensteine als Felder auf der Seite.
// Bilder für die Abnahme: BASED_SWEEP_DIR=<ordner>.

const DIR = process.env.BASED_SWEEP_DIR;
const SIZES = [[1280, 820], [900, 600], [1728, 1000]] as const;

type Row = Record<string, unknown>;
type Client = {
  command(c: unknown): Promise<unknown>; agents(a: unknown): Promise<{ id: string }>;
  openPage(id: string): Promise<{ store: { blocks: Map<string, { props: Row }>; databases: Map<string, { id: string; properties: { id: string; name: string; type: string; options?: { id: string; name: string }[] }[] }>; transact(n: string, f: (tx: { put(r: unknown): void }) => void): void } }>;
};

/** Volle Projekte: Aufgaben mit Fälligkeit und Zuständigen, Meilensteine, ein Budget, ein leeres und ein fertiges Projekt. */
async function fillProjects(page: Page) {
  await page.evaluate(async () => {
    const c = (globalThis as unknown as { __based: { client: Client } }).__based.client;
    const make = (name: string, goal?: string) => c.agents({ op: "createProject", name, ...(goal ? { goal } : {}) });
    const garden = await make("Garden party", "Forty guests in May, with a plan for rain and enough chairs for everyone who says yes late");
    await make("Kitchen shelves", "Paint and hang them before the weekend");
    await make("Donaudampfschifffahrtsgesellschaftskapitänskajüte neu ausmessen und einrichten");
    const trip = await make("Mountain trip", "Four days, two huts");
    const old = await make("Photo archive", "Scan the old boxes");
    await c.agents({ op: "updateProject", id: old.id, patch: { status: "done" } });
    await c.agents({ op: "updateProject", id: trip.id, patch: { status: "paused", budgetEUR: 20 } });
    const day = (n: number) => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
    await c.agents({ op: "addMilestone", id: garden.id, name: "Invitations out", day: day(9) }).catch(() => undefined);

    const { blockID } = await c.command({ op: "ensureTasks" }) as { blockID: string };
    const { store } = await c.openPage(blockID);
    const db = structuredClone(store.databases.get(store.blocks.get(blockID)!.props.databaseID as string)!);
    const by = (name: string) => db.properties.find((p) => p.name === name)!;
    by("Project").options = ["Garden party", "Kitchen shelves", "Mountain trip"].map((name, i) => ({ id: "p" + i, name, color: "gray" }));
    const status = by("Status").options!, now = Date.now() / 1000 - 978307200;
    const rows: [string, number, boolean, string[]][] = [
      ["Write the guest list and ask who brings a cake", 0, false, ["Lena Hoffmann", "me"]], ["Order the chairs", 0, false, ["Omar Haddad"]], ["Ask the neighbours", 0, true, ["me"]],
      ["Book the band", 0, true, []], ["Rain plan", 0, false, ["Mei Chen"]], ["Sand the boards", 1, false, ["me"]], ["Buy paint", 1, true, []], ["Reserve the huts", 2, false, []],
    ];
    store.transact("Fill projects", (tx) => {
      tx.put({ kind: "database", data: db });
      rows.forEach(([text, project, done, people], i) => tx.put({ kind: "block", data: {
        id: crypto.randomUUID(), type: "page", parent: "d:" + db.id, sk: "m" + i, text, createdAt: now, updatedAt: now,
        values: { [by("Project").id]: { select: { _0: "p" + project } }, [by("Status").id]: { status: { _0: (done ? status.find((s) => /done|complete/i.test(s.name)) : status[0])!.id } },
          ...(people.length ? { [by("Assignee").id]: { person: { _0: people } } } : {}), ...(i < 6 ? { [by("Due").id]: { date: { _0: { start: now + (i + 1) * 86400, includeTime: false } } } } : {}) },
      } }));
    });
  });
}

async function clean(page: Page, name: string, theme: string, root?: string) {
  for (const [width, height] of SIZES) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(150);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
    if (root) await expect(page.locator(root).first()).toBeVisible();
    expect(await overflows(page), `${name} ${width}`).toEqual([]);
    expect(await overlaps(page), `${name} ${width}`).toEqual([]);
    if (DIR) await page.screenshot({ path: `${DIR}/${name}-${width}-${theme}.png` });
  }
  await page.setViewportSize({ width: 1280, height: 820 });
}

const start = async (page: Page, theme: string, hash = "") => {
  await page.addInitScript((t) => localStorage.setItem("based.appearance", JSON.stringify({ theme: t })), theme);
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/" + hash);
  await ready(page);
};
const command = (page: Page, c: unknown) => page.evaluate((x) => (globalThis as unknown as { __based: { client: Client } }).__based.client.command(x), c);

for (const theme of ["light", "dark"] as const) {
  test(`Projekte: nächster Schritt, Zuständige und Fortschritt auf einen Blick (${theme})`, async ({ page }) => {
    await start(page, theme, "#home");
    await fillProjects(page);
    await page.goto("/#team-projects");
    const row = page.getByTestId("project-row").filter({ hasText: "Garden party" });
    await expect(row.getByTestId("project-task-count")).toHaveText("2 of 5 done");
    await expect(row.getByTestId("project-next")).toContainText("Write the guest list");
    await expect(row.getByTestId("project-next")).toContainText("Due ");
    await expect(row.getByTestId("project-people")).toHaveText("Lena Hoffmann+3");
    await expect(page.getByTestId("project-row").filter({ hasText: "Donau" }).getByTestId("project-next")).toHaveText("");
    await clean(page, "projects", theme, ".portfolio-row");
    // Gesucht wird auch nach Aufgaben und Personen; der nächste Schritt öffnet die Aufgabe.
    await page.getByRole("searchbox", { name: "Find projects" }).fill("Omar");
    await expect(page.getByTestId("project-row")).toHaveCount(1);
    await row.getByTestId("project-next").getByText("Write the guest list").click();
    await expect(page).toHaveURL(/#page-/);
  });

  test(`Monat: ein voller Tag zeigt, was hineinpasst, der Rest steht als eine Zahl neben dem Datum (${theme})`, async ({ page }) => {
    await start(page, theme, "#calendar");
    await command(page, { op: "seedDueTasks", overdue: 9 });
    await page.getByRole("radio", { name: "Month", exact: true }).click();
    const today = page.locator(".cal-date[data-today]"), tasks = today.getByTestId("calendar-due-task"), more = today.getByRole("button", { name: /^Show all \d+ on / });
    await expect(tasks.first()).toBeVisible();
    const total = 12;
    for (const [width, height] of SIZES) {
      await page.setViewportSize({ width, height });
      await expect.poll(async () => await tasks.count() + (await more.count() ? Number((await more.innerText()).replace(/\D/g, "")) : 0)).toBe(total);
      expect(await tasks.count()).toBeGreaterThanOrEqual(7);
      // Nichts ist halb abgeschnitten: die Zelle rollt nicht.
      await expect.poll(() => today.evaluate((el) => el.scrollHeight - el.clientHeight), { message: `${width}` }).toBeLessThanOrEqual(1);
    }
    const large = await tasks.count();
    expect(large).toBeGreaterThanOrEqual(7);
    await page.setViewportSize({ width: 1280, height: 820 });
    await expect.poll(() => tasks.count()).toBeLessThanOrEqual(large);
    await clean(page, "month", theme, ".cal-date[data-today] .cal-due-task");
    await more.click();
    // Seit 26.12.2026 klappt der Tag im Monat selbst auf; Monat und Datum bleiben (e2e/review-calendar.spec.ts).
    await expect(tasks).toHaveCount(total);
    await expect(page.getByRole("radio", { name: "Month", exact: true })).toBeChecked();
  });

  test(`Kommentare stehen neben dem Text, Meilenstein und Person als Felder auf der Seite (${theme})`, async ({ page }) => {
    await start(page, theme);
    const id = await command(page, { op: "createPage", title: "Offer for the garden party with a long name that needs two lines" });
    await page.goto("/#page-" + id);
    await page.getByTestId("block-editor-tail").click();
    await page.keyboard.type("We deliver in March and invoice in April. The tables come from the attic, the lanterns from the neighbours, and the band brings its own speakers.");
    await page.getByRole("button", { name: "Page comments" }).click();
    const talk = page.getByRole("form", { name: "Comments" });
    await talk.getByLabel("New comment").fill("Who pays the band?");
    await talk.getByRole("button", { name: "Post comment" }).click();
    // Playwright tippt ohne Abstand: jeder Buchstabe wird gespeichert (rund 30 ms), der Kommentar kommt danach an die Reihe.
    await expect(talk.getByTestId("page-comment")).toHaveCount(1, { timeout: 20_000 });
    // Der Text bleibt daneben beschreibbar, nichts liegt übereinander.
    await expect(page.getByRole("dialog")).toHaveCount(0);
    const text = page.locator("[data-editable-id]").filter({ hasText: "We deliver" });
    await text.press("ControlOrMeta+a");
    await page.keyboard.press("ArrowRight");
    await page.keyboard.type(" Agreed.");
    await expect(text).toContainText("Agreed.");
    await expect(talk).toBeVisible();
    await clean(page, "comments", theme, "[data-testid=page-discussion]");

    await page.goto("/#home");
    const project = await page.evaluate(() => (globalThis as unknown as { __based: { client: Client } }).__based.client.agents({ op: "createProject", name: "Garden party", goal: "Forty guests in May" }));
    await page.goto("/#project-" + project.id);
    await page.getByTestId("project-roadmap").getByRole("button", { name: "Add milestone", exact: true }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await clean(page, "milestone", theme, "[data-testid=milestone-form]");

    await page.goto("/#customers-people");
    await page.getByRole("button", { name: /^New person/ }).first().click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await clean(page, "person", theme, "[data-testid=customers-new-contact]");
  });
}

test("Kalender: ein kurzer Termin zeigt nie eine halbe Zeile, Titel zuerst, dann die Zeit", async ({ page }) => {
  await start(page, "light", "#calendar");
  await page.evaluate(async () => {
    const c = (globalThis as unknown as { __based: { client: Client } }).__based.client;
    const at = (h: number, m: number) => new Date().setHours(h, m, 0, 0);
    for (const [title, h, m, len] of [["Standup", 9, 30, 15], ["Lunch with Joe at the old harbour", 12, 0, 45], ["Garden planning", 14, 0, 60], ["Call the band", 14, 30, 30]] as const)
      await c.agents({ op: "calendarChange", change: { kind: "create", fields: { title, startMs: at(h, m), endMs: at(h, m) + len * 60_000, allDay: false, location: "Cafe Blue" } } });
  });
  const lunch = page.locator(".cal-event[data-timed]", { hasText: "Lunch" });
  await expect(lunch).toBeVisible();
  for (const [width, height] of SIZES) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(150);
    // Sichtbar ist eine Zeile ganz oder gar nicht: jeder Teil liegt entweder im Kasten oder rechts daneben.
    expect(await page.locator(".cal-event[data-timed]").evaluateAll((events) => events.flatMap((el) => {
      const box = el.getBoundingClientRect();
      return [...el.querySelectorAll(":scope > strong, :scope > .t-meta")].filter((part) => { const r = part.getBoundingClientRect(); return r.left < box.right && r.bottom > box.bottom + 1; }).map((part) => part.textContent);
    })), `${width}`).toEqual([]);
    // Der Titel steht in einer Zeile, damit die Zeit darunter Platz hat; der Ort weicht in schmalen Spalten.
    expect(await lunch.evaluate((el) => { const [title, time] = [...el.children].map((c) => c.getBoundingClientRect()); return time!.left < title!.right && time!.top >= title!.bottom - 1; }), `${width}`).toBe(true);
  }
});

test("Home: ein Termin der nächsten Tage behält in der schmalen Agenda seinen Titel", async ({ page }) => {
  await classicHome(page);
  await start(page, "light", "#home");
  await page.evaluate(async () => {
    const c = (globalThis as unknown as { __based: { client: Client } }).__based.client;
    const startMs = new Date(new Date().setDate(new Date().getDate() + 3)).setHours(8, 30, 0, 0);
    await c.agents({ op: "calendarChange", change: { kind: "create", fields: { title: "Standup", startMs, endMs: startMs + 900_000, allDay: false } } });
  });
  const row = page.locator("[data-group=week] .home-row[data-kind=event]");
  await expect(row).toBeVisible();
  for (const [width, height] of [...SIZES, [1360, 820] as const]) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(150);
    expect(await row.locator(".based-row-title").evaluate((el) => el.scrollWidth - el.clientWidth), `${width}`).toBeLessThanOrEqual(0);
    await expect(row.locator(".based-row-meta")).toHaveText(/^[A-Z][a-z]{2} 08:30$/);
  }
});
