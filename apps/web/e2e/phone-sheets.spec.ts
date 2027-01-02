// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Was über einem Schirm der iPhone-App aufgeht, ist ein Blatt von iOS und kein Fenster des Webs (Elijá, 26.12.2026:
// „Außerdem passt das absolut nicht zum Design“): Filter, Sortierung, Gruppierung und Einstellungen einer Ansicht,
// Kommentare und Versionsverlauf einer Seite. Dazu die Agenda, der einzige Teil von Home, den noch das Web zeichnete.
import { expect, test, type Page } from "@playwright/test";
import { fillWorkspace } from "./full-workspace.js";
import { act, bars, openShell, part, type Shell } from "./native-shell.js";
import { seedTasks } from "./seed-tasks.js";

test.use({ viewport: { width: 402, height: 874 }, hasTouch: true });
test.beforeEach(({ page }) => openShell(page));

interface Item { id: string; kind: string; label: string; value?: string; on?: boolean; symbol?: string; more?: true; detail?: string; disabled?: true; choices?: { id: string; label: string; on?: boolean }[]; row?: { detail?: string; end?: string; lead?: object; actions?: { id: string; label: string }[] }; blocks?: { text?: string }[] }
interface Form { title: string; back?: string; search?: object; save?: { label: string; disabled?: true }; tabs?: { id: string; choices: { id: string; label: string; on?: true }[] }; sections: { title?: string; note?: string; count?: string; items: Item[] }[] }
const sheet = async (page: Page, name = "form") => (await part(page, name)) as unknown as Form | null | undefined;
const items = async (page: Page, name = "form") => (await sheet(page, name))?.sections.flatMap((s) => s.items) ?? [];
async function item(page: Page, label: string | RegExp, name = "form") {
  const fits = (x: Item) => (typeof label === "string" ? x.label === label : label.test(x.label));
  await expect.poll(async () => (await items(page, name)).some(fits), { message: String(label) }).toBe(true);
  return (await items(page, name)).find(fits)!;
}
const press = async (page: Page, label: string | RegExp) => act(page, "form", "press", (await item(page, label)).id);
const titled = (page: Page, title: string) => expect.poll(async () => (await sheet(page))?.title).toBe(title);
const closed = async (page: Page) => { await act(page, "form", "close"); await expect.poll(async () => (await sheet(page)) ?? null).toBeNull(); };
/** Schließt nur das oberste Blatt. */
const closed1 = (page: Page) => act(page, "form", "close");
/** Eine Zeile aus dem Menü „…“ in der Leiste. */
const more = async (page: Page, label: string) => {
  // Die Leiste der Seite kommt einen Augenblick nach ihrem Inhalt, in WebKit unter Last deutlich später.
  await expect.poll(() => page.evaluate((label) => {
    const s = window as unknown as Shell, id = s.bars?.actions.find((a) => /^(more|page menu)/i.test(a.label))?.id;
    if (id === undefined) return false;
    const at = (s.basedBars!["menu"]!(id) as { label?: string }[]).findIndex((i) => i.label === label);
    if (at >= 0) s.basedBars!["pick"]!(id, at);
    return at >= 0;
  }, label), { message: label }).toBe(true);
};
const names = async (page: Page) => ((await part(page, "list"))?.sections ?? []).flatMap((s) => s.rows.map((r) => r.title));
const tasks = async (page: Page) => {
  await seedTasks(page);
  await page.evaluate(() => { location.hash = "tasks"; });
  await expect.poll(() => names(page)).toHaveLength(4);
};

test("Filter: Feld wählen, Bedingung einstellen, wieder weg @smoke", async ({ page }) => {
  await tasks(page);
  await act(page, "list", "tool", "filter");
  await titled(page, "Filter");
  // Die Leisten bleiben: Das Blatt liegt über dem Schirm, nicht das Fenster des Webs.
  expect((await bars(page))!.covered).toBe(false);
  await expect(page.locator(".dbui-popover")).toBeHidden();
  expect(await item(page, "Name")).toMatchObject({ kind: "button", symbol: "text.alignleft" });
  await press(page, "Name");
  expect(await item(page, "Condition")).toMatchObject({ kind: "pick" });
  const value = await item(page, "Value");
  await act(page, "form", "set", value.id, "Alpha");
  await expect.poll(() => names(page)).toEqual(["Alpha"]);
  await press(page, "Add filter rule");
  await press(page, "Status");
  const options = await item(page, "Any of");
  expect(options.kind).toBe("chips");
  await act(page, "form", "set", options.id, options.choices!.find((c) => c.label === "Completed")!.id, true);
  await expect.poll(() => names(page)).toEqual([]);
  expect(await item(page, "Combine with")).toMatchObject({ kind: "pick", value: "and" });
  await press(page, "Delete all filters");
  await expect.poll(async () => (await sheet(page)) ?? null).toBeNull();
  await expect.poll(() => names(page)).toHaveLength(4);
});

test("Sort und Group sind Blätter, das Gewählte gilt sofort", async ({ page }) => {
  await tasks(page);
  await act(page, "list", "tool", "sort");
  await titled(page, "Sort");
  // Je Regel ein Abschnitt; hinauf geht nur, was nicht schon oben steht.
  const rules = (await sheet(page))!.sections.filter((s) => s.items.some((x) => x.label === "Order"));
  expect(rules.map((s) => s.items.map((x) => x.label))).toEqual([["Sort by", "Order", "Move down", "Remove sort"], ["Sort by", "Order", "Move up", "Remove sort"]]);
  // Mit zwei Regeln sagt der Knopf, dass beide gehen (Astra F156).
  expect(await item(page, "Delete all sorts")).toBeTruthy();
  await closed(page);
  await act(page, "list", "tool", "group");
  await titled(page, "Group");
  await press(page, "Status");
  expect(await item(page, "Group by")).toMatchObject({ kind: "info", more: true, value: "Status" });
  await expect.poll(async () => (await part(page, "list"))!.sections!.map((s) => s.title)).toContain("Not started");
  await closed(page);
});

test("View settings: jede Zeile führt eine Seite tiefer und der Pfeil zurück", async ({ page }) => {
  await tasks(page);
  await act(page, "list", "tool", "settings");
  await titled(page, "View settings");
  expect(await item(page, "Properties")).toMatchObject({ more: true, value: expect.stringMatching(/shown$/) });
  expect((await sheet(page))!.back).toBeUndefined();
  await press(page, "Properties");
  await titled(page, "Properties");
  const due = await item(page, "Due");
  expect(due).toMatchObject({ kind: "toggle", on: true, detail: "Date" });
  expect(due.row!.actions!.map((a) => a.label)).toEqual(["Edit", "Move up", "Move down"]);
  await act(page, "form", "set", due.id, false);
  await expect.poll(async () => (await item(page, "Due")).on).toBe(false);
  await act(page, "form", "press", (await sheet(page))!.back);
  await titled(page, "View settings");
  await press(page, "Layout");
  await titled(page, "Layout");
  const layout = await item(page, "Layout");
  expect(layout.choices!.map((c) => c.label)).toEqual(expect.arrayContaining(["Table", "Board", "List", "Calendar"]));
  await act(page, "form", "set", layout.id, layout.choices!.find((c) => c.label === "Board")!.id);
  await expect.poll(async () => (await part(page, "list"))?.["layout"]).toBe("board");
  await closed(page);
});

// Fund der KI-Tester (28. 12.): Ohne Tabellenkopf gab es am Telefon keinen Weg zu einer neuen Eigenschaft.
test("View settings: Eigenschaft anlegen, benennen, umbenennen und löschen", async ({ page }) => {
  await tasks(page);
  await act(page, "list", "tool", "settings");
  await press(page, "Properties");
  await titled(page, "Properties");
  await press(page, "New property");
  await titled(page, "New property");
  await press(page, "Number");
  const name = await item(page, "Property name");
  expect(name.value).toBe("Number");
  await act(page, "form", "set", name.id, "Amount");
  await closed1(page);
  await titled(page, "Properties");
  const amount = await item(page, "Amount");
  expect(amount).toMatchObject({ kind: "toggle", on: true, detail: "Number" });
  await act(page, "form", "press", amount.row!.actions!.find((a) => a.label === "Edit")!.id);
  const again = await item(page, "Property name");
  expect(again.value).toBe("Amount");
  await act(page, "form", "set", again.id, "Price");
  await closed1(page);
  const price = await item(page, "Price");
  await act(page, "form", "press", price.row!.actions!.find((a) => a.label === "Edit")!.id);
  await press(page, "Delete property");
  await titled(page, "Properties");
  await expect.poll(async () => (await items(page)).some((x) => x.label === "Price")).toBe(false);
  expect(await item(page, "Due")).toBeTruthy();
  await closed(page);
});

async function trip(page: Page) {
  const id = await page.evaluate(() => (window as unknown as Shell).__based.client.command({ op: "createPage", title: "Trip" }));
  await page.evaluate((to) => { location.hash = "page-" + to; }, id);
  await expect.poll(async () => (await bars(page))?.screen).toBe("page:" + id);
  return id;
}
const head = async (page: Page, label: string) => { await expect.poll(async () => (await bars(page))?.actions.some((a) => a.label.startsWith(label))).toBe(true); return (await bars(page))!.actions.find((a) => a.label.startsWith(label))!.id; };
const call = (page: Page, name: string, ...v: unknown[]) => page.evaluate(([n, args]) => (window as unknown as Shell).basedBars![n as string]!(...args as unknown[]), [name, v] as const);

test("Kommentare einer Seite: schreiben, antworten, erledigen, ohne die Seite zu verlassen", async ({ page }) => {
  const id = await trip(page);
  await call(page, "press", await head(page, "Page comments"));
  await titled(page, "Comments");
  expect((await bars(page))!).toMatchObject({ screen: "page:" + id, covered: false });
  const field = await item(page, "New comment");
  expect(field.detail).toBeUndefined();
  await act(page, "form", "set", field.id, "Looks good");
  await expect.poll(async () => (await sheet(page))!.save).toEqual({ label: "Post", id: expect.any(String) });
  await act(page, "form", "save");
  const said = await item(page, "Owner");
  expect(said.row).toMatchObject({ detail: "Looks good", end: "just now", lead: { letter: "O" } });
  expect(said.row!.actions!.map((a) => a.label)).toEqual(["Resolve", "Edit", "Delete"]);
  await press(page, "Reply");
  await item(page, /^Reply to Owner/);
  await act(page, "form", "action", said.id, said.row!.actions![0]!.id);
  await item(page, "Show resolved (1)");
  await closed(page);
});

test("Versionsverlauf: erst die Versionen, dann was dastand, dann Restore", async ({ page }) => {
  await trip(page);
  const menu = await head(page, "Page menu"), entries = await call(page, "menu", menu) as { label?: string }[];
  await call(page, "pick", menu, entries.findIndex((e) => e.label === "Version history"));
  await titled(page, "Version history");
  expect((await bars(page))!.covered).toBe(false);
  await expect.poll(async () => (await sheet(page))!.sections[0]?.title).toBe("Today");
  const [first] = await items(page);
  expect(first).toMatchObject({ kind: "row", row: { end: "Latest", detail: expect.stringMatching(/^\d+ words?/) } });
  await act(page, "form", "tap", first!.id);
  await expect.poll(async () => (await sheet(page))?.back).toBe("back");
  await expect.poll(async () => (await sheet(page))!.sections.at(-1)).toMatchObject({ title: "Trip", note: "This is the page as it is now." });
  // Die Seite steht schon so da: Es gibt nichts wiederherzustellen.
  expect((await sheet(page))!.save).toEqual({ label: "Restore", disabled: true });
  await act(page, "form", "press", "back");
  await titled(page, "Version history");
  await closed(page);
});

test("Agenda von Home: Tage als Reiter, Gruppen, und zurück", async ({ page }) => {
  test.setTimeout(90_000);
  await fillWorkspace(page);
  await page.evaluate(() => { location.hash = "home"; });
  await expect.poll(async () => ((await part(page, "home"))?.sections ?? []).flatMap((s) => s.rows).some((r) => r.id === "agenda"), { timeout: 20_000 }).toBe(true);
  await act(page, "home", "tap", "agenda");
  await expect.poll(async () => (await sheet(page, "panel"))?.title).toBe("Agenda");
  expect((await bars(page))!).toMatchObject({ screen: "panel:home", covered: false });
  // Oben steht der Weg zurück, nicht die Kapseln: Sonst käme man nur über „Home“ hinaus, das schon gewählt aussieht.
  expect((await bars(page))!.root).toBeUndefined();
  const now = (await sheet(page, "panel"))!;
  expect(now.tabs!.choices).toHaveLength(7);
  expect(now.tabs!.choices[0]!.label).toBe("Today");
  expect(now.sections.find((s) => s.title === "Needs you")!.items).toHaveLength(4);
  await act(page, "panel", "set", now.tabs!.id, now.tabs!.choices[1]!.id);
  await expect.poll(async () => (await sheet(page, "panel"))!.tabs!.choices[1]!.on).toBe(true);
  await call(page, "press", (await bars(page))!.back);
  await expect.poll(async () => (await bars(page))?.screen).toBe("home");
  expect((await bars(page))!.root).toBe(true);
});

test("Home anpassen und Kalenderdateien sind Blätter, der Schirm darunter bleibt", async ({ page }) => {
  await page.evaluate(() => { location.hash = "home"; });
  await expect.poll(async () => (await bars(page))?.screen).toBe("home");
  const pick = async (label: string) => {
    for (const a of (await bars(page))!.actions) {
      const at = (await call(page, "menu", a.id) as { label?: string }[] | undefined)?.findIndex((e) => e.label?.startsWith(label)) ?? -1;
      if (at >= 0) return call(page, "pick", a.id, at);
    }
    throw new Error("No “" + label + "” in the head");
  };
  await pick("Customize");
  await titled(page, "Customize this page");
  expect((await bars(page))!).toMatchObject({ screen: "home", covered: false });
  const recent = await item(page, "Recent pages");
  expect(recent).toMatchObject({ kind: "toggle", on: true });
  await act(page, "form", "set", recent.id, false);
  await expect.poll(async () => (await item(page, "Recent pages")).on).toBe(false);
  await act(page, "form", "save");
  await expect.poll(async () => (await sheet(page)) ?? null).toBeNull();

  await page.evaluate(() => { location.hash = "calendar"; });
  await expect.poll(async () => (await bars(page))?.screen).toBe("calendar");
  await pick("Calendars and display");
  await press(page, "Import & export");
  await titled(page, "Calendar files");
  expect((await bars(page))!).toMatchObject({ screen: "calendar", covered: false });
  const chooser = page.waitForEvent("filechooser");
  await press(page, "Choose .ics file");
  await (await chooser).setFiles({ name: "Trip.ics", mimeType: "text/calendar", buffer: Buffer.from("BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:1\r\nDTSTART:20261228T090000Z\r\nDTEND:20261228T100000Z\r\nSUMMARY:Ferry\r\nEND:VEVENT\r\nEND:VCALENDAR") });
  // Der Import ist auf das angezeigte Jahr begrenzt. Das Beispiel bleibt im Dezember 2026.
  await act(page, "form", "set", (await item(page, "Year")).id, "2026");
  await item(page, /^Trip\.ics · 1 appointment$/);
  expect((await sheet(page))!.save).toEqual({ label: "Import to Based", id: expect.any(String) });
  await closed(page);
});

// Astra, 26.12.2026: „Waiting for filing 1“ schwebte über den Zeilen der Inbox.
test("Was auf die Ablage wartet, ist eine Zeile der Inbox", async ({ page }) => {
  await page.evaluate(() => (window as unknown as { __based: { client: { agents(a: object): Promise<unknown> } } }).__based.client
    .agents({ op: "saveCapture", item: { id: "idea-1", at: Date.now(), source: "inbox", text: "Lamp made of driftwood" } }));
  await page.evaluate(() => { location.hash = "notifications"; });
  const rows = async () => ((await part(page, "inbox"))?.sections ?? []).find((s) => s.title === "Quick notes")?.rows ?? [];
  await expect.poll(async () => (await rows())[0]).toMatchObject({ title: "Waiting for filing", end: "1" });
  // Steht nur sie da, ist die Inbox nicht leer.
  expect((await part(page, "inbox"))!["empty"]).toBeUndefined();
  await expect(page.locator(".phone-pending")).toHaveCount(0);
  await act(page, "inbox", "tap", (await rows())[0]!.id);
  await titled(page, "Waiting for filing");
  expect((await bars(page))!).toMatchObject({ screen: "inbox", covered: false });
  await closed(page);
});

// Astra, 26.12.2026, F011: „Workflow“ schloss nur das Menü, das Formular stand unsichtbar hinter der Liste.
test("Workflow der Aufgaben ist ein Blatt über der Liste und speichert", async ({ page }) => {
  await tasks(page);
  const open = () => more(page, "Workflow");
  await open();
  await titled(page, "Workflow");
  expect((await bars(page))!).toMatchObject({ covered: false, screen: "list:tasks" });
  await act(page, "form", "pick", (await item(page, "Handled by")).id, 1, "Main agent");
  const words = await item(page, "Instructions");
  await act(page, "form", "set", words.id, "Sum up the task");
  await act(page, "form", "save");
  await expect.poll(async () => (await sheet(page)) ?? null).toBeNull();
  await expect.poll(() => names(page)).toHaveLength(4);
  await open();
  await titled(page, "Workflow");
  await expect.poll(async () => (await item(page, "Instructions")).value).toBe("Sum up the task");
  await closed(page);
});

// Astra, 26.12.2026, F026: Die Seitenleiste des Webs lag über dem Schirm, jeder Tipp ging an den Editor dahinter.
test("Seiten um eine Seite herum sind ein Blatt, ein Tipp öffnet die Seite", async ({ page }) => {
  const ids = await page.evaluate(async () => {
    const { client } = (window as unknown as Shell).__based;
    const home = await client.command({ op: "createPage", title: "Summer trip" });
    const inside = await client.command({ op: "createPage", title: "Hotels", parent: home });
    await client.command({ op: "createPage", title: "Food", parent: home });
    location.hash = "page-" + inside;
    return { home, inside };
  });
  await expect.poll(async () => (await part(page, "page"))?.["page"]).toBe(ids.inside);
  await more(page, "Pages around this one");
  await titled(page, "Pages around this one");
  expect((await sheet(page))!.sections.map((s) => s.title)).toEqual(["Above", "Next to it"]);
  expect((await bars(page))!.covered).toBe(false);
  await press(page, "Summer trip");
  await expect.poll(async () => (await part(page, "page"))?.["page"]).toBe(ids.home);
  await expect.poll(async () => (await sheet(page)) ?? null).toBeNull();
});

// F028: „Open run“ führte zur selben Seite zurück.
test("Open run zeigt den Lauf mit seinen Schritten", async ({ page }) => {
  const run = await page.evaluate(async () => {
    const { client } = (window as unknown as Shell).__based;
    const run = await client.agents({ op: "createRun", data: { kind: "subagent", status: "running", agentID: "00000000-0000-4000-8000-0000000a6e17", title: "Sort the photos", instructions: "Sort the photos", startedAt: 0 } });
    await client.agents({ op: "updateRun", id: run.id, patch: { status: "done", result: "Three albums made." } });
    location.hash = "agent-" + run.id;
    return run.id;
  });
  await expect.poll(async () => (await part(page, "run"))?.["row"], { timeout: 15_000 }).toMatchObject({ title: "Open run" });
  await act(page, "run", "tap", run);
  await expect(page).toHaveURL(new RegExp("#agentlog-" + run));
  await expect.poll(async () => JSON.stringify((await part(page, "panel")) ?? null)).toContain("Three albums made.");
});

// F020: Kapseln über dem Projektnamen. Wie jeder geöffnete Chat liegt er eine Ebene tiefer.
test("Der Chat eines Projekts hat seinen Namen in der Leiste statt der Kapseln", async ({ page }) => {
  await page.evaluate(async () => {
    const { client } = (window as unknown as Shell).__based;
    const p = await client.agents({ op: "createProject", name: "Newsletter for the spring" });
    location.hash = "chat-project/" + p.id;
  });
  await expect(page.getByTestId("project-thread")).toBeVisible();
  await expect.poll(() => bars(page)).toMatchObject({ title: "Newsletter for the spring", showsTitle: true });
  expect((await bars(page))!.root).toBeUndefined();
  const schedule = page.locator(".chat-contexts").getByRole("button", { name: "Schedule" });
  expect(await schedule.evaluate((b) => [...b.querySelectorAll("*"), b].every((e) => e.scrollWidth <= e.clientWidth + 1))).toBe(true);
});
