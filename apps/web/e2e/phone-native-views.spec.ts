// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Diagramm, Karte, Formular und Dashboard zeichnet in der iPhone-App SwiftUI (apps/mobile/ios/App/Screens/View*.swift).
// Geprüft wird, was das Web beschreibt, was ein Tipp dort bewirkt, und dass das Einrichten im Web bleibt.
import { expect, test, type Page } from "@playwright/test";
import { act, bars, kept, openShell, part, type Shell } from "./native-shell.js";

test.use({ viewport: { width: 402, height: 874 }, hasTouch: true });
test.beforeEach(({ page }) => openShell(page));

interface Seed { title: string; properties: unknown[]; rows: { id: string; title: string; values?: Record<string, unknown> }[]; views: { id: string; name: string; type: string; extra?: Record<string, unknown> }[]; bulk?: number }
/** Eine Datenbank mit genau diesen Eigenschaften, Zeilen und Ansichten, und gleich geöffnet. */
async function seed(page: Page, spec: Seed): Promise<string> {
  const id = await page.evaluate(async (s: Seed) => {
    interface Tx { put(r: unknown): void; remove(k: string): void }
    interface Store { blocks: Map<string, { props?: { databaseID?: string } }>; databases: Map<string, Record<string, unknown>>; views: Map<string, { id: string; blockID: string }>; children(p: string): string[]; transact(n: string, f: (tx: Tx) => void): void }
    const b = (globalThis as unknown as { __based: { client: { command(c: unknown): Promise<string>; openPage(id: string): Promise<{ store: Store }> } } }).__based;
    const blockID = await b.client.command({ op: "createDatabase", rows: 1, title: s.title }), { store } = await b.client.openPage(blockID);
    const block = store.blocks.get(blockID)!, dbID = block.props!.databaseID!, db = store.databases.get(dbID)!, now = (Date.now() - 978_307_200_000) / 1000;
    const D = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz", sk = (i: number) => "c" + D[Math.floor(i / 3844) % 62] + D[Math.floor(i / 62) % 62] + D[i % 62];
    store.transact("Seed", (tx) => {
      for (const id of [...store.children("d:" + dbID)]) tx.remove("block:" + id);
      for (const v of [...store.views.values()]) if (v.blockID === blockID) tx.remove("view:" + v.id);
      tx.put({ kind: "database", data: { ...db, properties: s.properties } });
      s.views.forEach((v, i) => tx.put({ kind: "view", data: { id: v.id, databaseID: dbID, blockID, name: v.name, type: v.type, sortKey: "a" + i, createdAt: now, updatedAt: now, stamp: db.stamp, ...(v.extra ?? {}) } }));
      tx.put({ kind: "block", data: { ...block, props: { ...block.props, viewIDs: s.views.filter((v) => !v.extra?.widgetOf).map((v) => v.id) } } });
      const rows = [...s.rows, ...Array.from({ length: s.bulk ?? 0 }, (_, i) => ({ id: crypto.randomUUID(), title: "Row " + i, values: { ...s.rows[i % s.rows.length]!.values, ...(s.rows[0]!.values?.["loc"] ? { loc: { place: { _0: JSON.stringify({ lat: 36 + (i * 7919 % 2400) / 100, lon: -9 + (i * 104729 % 3800) / 100 }) } } } : {}) } }))];
      rows.forEach((r, i) => tx.put({ kind: "block", data: { id: r.id, type: "page", parent: "d:" + dbID, sk: sk(i), text: r.title, values: r.values ?? {}, createdAt: now, updatedAt: now } }));
    });
    return blockID;
  }, spec);
  await page.evaluate((to) => { location.hash = "page-" + to; }, id);
  return id;
}

const pv = (t: string, v: unknown) => ({ [t]: { _0: v } });
const title = { id: "title", name: "Name", type: "title" };
const status = { id: "st", name: "Status", type: "status", options: [{ id: "todo", name: "To-do", color: "gray", group: "To-do" }, { id: "doing", name: "Doing", color: "blue", group: "In progress" }, { id: "done", name: "Done", color: "green", group: "Complete" }] };
/** Mit Gruppen weiß die Datenbank, was erledigt heißt, und die Zeilen bekommen ein Kästchen. */
const grouped = { ...status, statusGroups: [{ id: "g1", name: "To-do", color: "gray", optionIDs: ["todo"] }, { id: "g2", name: "In progress", color: "blue", optionIDs: ["doing"] }, { id: "g3", name: "Complete", color: "green", optionIDs: ["done"] }] };
const place = { id: "loc", name: "Place", type: "place" }, points = { id: "n", name: "Points", type: "number" };
const chart = (kind: string, more: Record<string, unknown> = {}) => ({ chart: { kind, xPropertyID: "st", aggregate: "count", dateBucket: "month", showLegend: true, showValues: true, sortByValue: false, ...more } });
const at = (lat: number, lon: number, name?: string) => pv("place", JSON.stringify({ lat, lon, ...(name ? { name } : {}) }));
const rows = [
  { id: "row-a", title: "Alpha", values: { st: pv("status", "todo"), n: pv("number", 3), loc: at(48.2082, 16.3738, "Vienna") } },
  { id: "row-b", title: "Bravo", values: { st: pv("status", "doing"), n: pv("number", 1), loc: at(41.9, 12.5, "Rome") } },
  { id: "row-c", title: "Charlie", values: { st: pv("status", "todo"), n: pv("number", 2), loc: pv("place", "Somewhere") } },
];

type Mark = { id: string; label: string; value: number; text: string; tone: string };
interface Chart { kind: string; marks: Mark[]; total?: string; number?: { text: string; label: string }; picked?: { title: string; rows: { id: string; title: string }[] } }
interface Places { fit: { lat: number; lon: number; latSpan: number; lonSpan: number; rev: number }; pins: { id: string; lat: number; lon: number; title: string; count?: number; on?: true }[]; picked?: { index: number; count: number; row: { title: string } }; none: { count: number; rows: { id: string; title: string; detail?: string; actions?: { id: string; label: string }[] }[]; more?: true } }
interface Questions { title: string; error?: string; questions: { id: string; title: string; required?: true; error?: string; options?: { choices: { id: string; label: string; on: boolean }[] }; items: { id: string; kind: string; value?: string }[] }[]; submit?: string; responses: string; done?: { title: string; button: string } }
interface Dashboard { widgets: { id: string; title: string; note?: string; chart?: Chart; rows?: { id: string; title: string }[]; open?: true; more?: string }[] }
const list = async (page: Page) => (await part(page, "list")) as unknown as { page: string; layout?: string; title: string; views: { id: string; label: string; on: boolean }[]; tools: { id: string; label: string }[]; create?: unknown; empty?: { title: string; text: string }; chart?: Chart; map?: Places; form?: Questions; dashboard?: Dashboard; sections: { rows: { title: string }[] }[] } | undefined;
const screen = async (page: Page) => (await bars(page))?.screen;
const back = (page: Page) => page.evaluate(() => { const s = window as unknown as Shell; s.basedBars!["press"]!(s.bars!.back); });

test("Diagramm: Werte, Farben und Reihenfolge wie im Browser, ein Wert zeigt seine Zeilen und bleibt auf dem Rückweg offen", async ({ page }) => {
  const id = await seed(page, { title: "Work", properties: [title, status, points], rows, views: [
    { id: "v-bar", name: "By status", type: "chart", extra: chart("bar") }, { id: "v-donut", name: "Share", type: "chart", extra: chart("donut", { yPropertyID: "n", aggregate: "sum" }) },
    { id: "v-num", name: "Total", type: "chart", extra: chart("number", { yPropertyID: "n", aggregate: "sum" }) } ] });
  await expect.poll(async () => (await list(page))?.chart?.marks.map((m) => [m.label, m.value, m.text, m.tone])).toEqual([["To-do", 2, "2", "calm"], ["Doing", 1, "1", "calm"]]);
  expect(await list(page)).toMatchObject({ page: id, layout: "chart", create: { label: "New page" } });
  expect((await list(page))!.tools.map((t) => t.label)).toEqual(["Filter", "Sort", "View settings"]);
  await expect.poll(() => screen(page)).toBe("list:" + id);
  await expect(page.locator(".dbui-chart")).toHaveCount(0);

  await act(page, "list", "pick", (await list(page))!.chart!.marks[0]!.id);
  await expect.poll(async () => (await list(page))?.chart?.picked).toMatchObject({ title: "To-do · 2 rows", rows: [{ title: "Alpha" }, { title: "Charlie" }] });
  await act(page, "list", "tap", "row-c");
  await expect.poll(() => screen(page)).toBe("page:row-c");
  await page.goBack();
  await expect.poll(() => screen(page)).toBe("list:" + id);
  await expect.poll(async () => (await list(page))?.chart?.picked?.title).toBe("To-do · 2 rows");
  // Noch einmal derselbe Wert schließt ihn.
  await act(page, "list", "pick", (await list(page))!.chart!.marks[0]!.id);
  await expect.poll(async () => (await list(page))?.chart?.picked).toBeUndefined();

  await act(page, "list", "view", "v-donut");
  await expect.poll(async () => (await list(page))?.chart).toMatchObject({ kind: "donut", total: "6", soft: true });
  await act(page, "list", "view", "v-num");
  await expect.poll(async () => (await list(page))?.chart?.number).toEqual({ text: "6", label: "sum of Points" });
});

test("Diagramm: die Suche filtert, ohne Treffer steht es da", async ({ page }) => {
  await seed(page, { title: "Work", properties: [title, status], rows, views: [{ id: "v-bar", name: "By status", type: "chart", extra: chart("bar") }] });
  await expect.poll(async () => (await list(page))?.chart?.marks.length).toBe(2);
  await act(page, "list", "search", "Bravo");
  await expect.poll(async () => (await list(page))?.chart?.marks.map((m) => m.label)).toEqual(["Doing"]);
  await act(page, "list", "search", "nothing like this");
  await expect.poll(async () => (await list(page))?.empty?.title).toBe("No results");
  expect((await list(page))!.chart).toBeUndefined();
});

test("Karte: Pins aus Koordinaten, ein Tipp zeigt die Zeile, der zweite öffnet sie, ohne Ort steht daneben", async ({ page }) => {
  const asked: string[] = [];
  page.on("request", (r) => { if (!/^(blob|data):/.test(r.url()) && new URL(r.url()).hostname !== new URL(page.url()).hostname) asked.push(r.url()); });
  const id = await seed(page, { title: "Trips", properties: [title, place, status], rows, views: [{ id: "v-map", name: "Map", type: "map" }] });
  await expect.poll(async () => (await list(page))?.map?.pins.map((p) => p.title).sort()).toEqual(["Alpha", "Bravo"]);
  const map = (await list(page))!.map!;
  expect(map.none).toMatchObject({ count: 1, rows: [{ title: "Charlie", detail: "Somewhere", actions: [{ label: "Add location" }] }] });
  // Die Hülle meldet, wo sie steht: weit draußen fallen beide zusammen, ein Tipp darauf führt hinein.
  await act(page, "list", "region", 45, 14, 120, 200, 380, 600);
  await expect.poll(async () => (await list(page))?.map?.pins).toMatchObject([{ count: 2 }]);
  await act(page, "list", "pin", (await list(page))!.map!.pins[0]!.id);
  await expect.poll(async () => (await list(page))?.map?.fit.rev).toBeGreaterThan(map.fit.rev);
  const rev = (await list(page))!.map!.fit.rev;
  // Kotlin liest sie als `Int`.
  expect(rev).toBeLessThan(2 ** 31);
  await expect.poll(async () => (await list(page))?.map?.pins.length).toBe(2);
  await act(page, "list", "pin", "row-b");
  await expect.poll(async () => (await list(page))?.map?.picked).toMatchObject({ index: 0, count: 1, row: { title: "Bravo" } });
  expect((await list(page))!.map!.pins.find((p) => p.on)?.title).toBe("Bravo");
  await act(page, "list", "pin", "row-b");
  await expect.poll(() => screen(page)).toBe("page:row-b");
  await page.goBack();
  await expect.poll(async () => (await list(page))?.map?.picked?.row.title).toBe("Bravo");
  expect((await list(page))!.map!.fit.rev).toBe(rev);
  await act(page, "list", "close");
  await expect.poll(async () => (await list(page))?.map?.picked).toBeUndefined();
  // Der Ort wird mit denselben Feldern eingetragen wie im Browser, in einem Blatt von iOS.
  await act(page, "list", "action", "row-c", "locate");
  await expect.poll(async () => (await part(page, "form"))?.title).toMatch(/Place/);
  expect(asked).toEqual([]);
  expect(id).toBeTruthy();
});

test("Formular: Pflicht, Prüfung aus dem Web, Absenden, noch eine Antwort", async ({ page }) => {
  await seed(page, { title: "Signup", properties: [title, { id: "mail", name: "Email", type: "email" }, status, { id: "tags", name: "Topics", type: "multiSelect", options: [{ id: "x", name: "Design", color: "blue" }, { id: "y", name: "Code", color: "red" }] }, place], rows: [], views: [
    { id: "v-form", name: "Join", type: "form", extra: { properties: ["title", "mail", "st", "tags", "loc"].map((id) => ({ id, visible: true })), form: { title: "Join us", questions: { mail: { required: true, description: "We only write once." } } } } }, { id: "v-list", name: "Answers", type: "list", extra: { properties: ["title", "mail", "st"].map((id) => ({ id, visible: true })) } }] });
  await expect.poll(async () => (await list(page))?.form?.title).toBe("Join us");
  const seen = (await list(page))!;
  expect(seen).toMatchObject({ layout: "form", form: { submit: "Submit", responses: "0 pages in this database", questions: [{ title: "Name", required: true }, { title: "Email", required: true, help: "We only write once.", items: [{ kind: "text", keys: "email" }] }, { title: "Status", options: {} }, { title: "Topics", options: { many: true } }, { title: "Place", items: [{}, {}, {}, {}] }] } });
  expect(seen.create).toBeUndefined();
  expect(seen.tools.map((t) => t.label)).toEqual(["Edit form", "View settings"]);

  const send = () => page.evaluate(() => (window as unknown as Shell).basedScreens!.act("list", "press", "submit"));
  expect(await send()).toBe(false);
  await expect.poll(async () => (await list(page))?.form?.questions.map((q) => q.error ?? "")).toEqual(["This question is required", "This question is required", "", "", ""]);
  // Alles in einem Zug, wie schnelle Finger: kein Buchstabe und keine Wahl darf fehlen.
  const said = await page.evaluate(() => {
    const go = (window as unknown as Shell).basedScreens!.act;
    go("list", "set", "title", "Ada"); go("list", "set", "mail", "ada"); go("list", "set", "st", "doing"); go("list", "set", "tags", "x", true); go("list", "set", "tags", "y", true);
    go("list", "set", "loc\nlat", "48.2"); go("list", "set", "loc\nlon", "16.3");
    return go("list", "press", "submit");
  });
  expect(said).toBe(false);
  await expect.poll(async () => (await list(page))?.form?.questions.map((q) => q.error ?? "")).toEqual(["", "Enter an email address", "", "", ""]);
  await act(page, "list", "set", "mail", "ada@example.com");
  await expect.poll(async () => (await list(page))?.form?.questions[1]!.error).toBeUndefined();
  expect(await send()).toBe(true);
  await expect.poll(async () => (await list(page))?.form).toMatchObject({ responses: "1 page in this database", done: { title: "Response submitted", button: "Submit another response" } });
  await act(page, "list", "press", "again");
  await expect.poll(async () => (await list(page))?.form?.done).toBeUndefined();
  expect((await list(page))!.form!.questions[0]!.items[0]!.value).toBe("");
  await act(page, "list", "view", "v-list");
  await expect.poll(async () => (await list(page))?.sections.flatMap((s) => s.rows)).toMatchObject([{ title: "Ada", detail: "ada@example.com · Doing" }]);
});

kept("Formular: Endet die App vor „Submit“, stehen die Antworten beim nächsten Mal wieder da, danach nicht mehr (F162)", async ({ page }) => {
  const topics = { id: "tags", name: "Topics", type: "multiSelect", options: [{ id: "x", name: "Design", color: "blue" }, { id: "y", name: "Code", color: "red" }] };
  await seed(page, { title: "Signup", properties: [title, status, topics], rows: [], views: [{ id: "v-form", name: "Join", type: "form", extra: { properties: ["title", "st", "tags"].map((id) => ({ id, visible: true })), form: { title: "Join us" } } }] });
  const answers = async () => (await list(page))?.form?.questions.map((q) => q.options?.choices.filter((c) => c.on).map((c) => c.id).join() ?? q.items[0]!.value);
  await expect.poll(answers).toEqual(["", "", ""]);
  await act(page, "list", "set", "title", "Ada");
  await act(page, "list", "set", "st", "doing");
  await act(page, "list", "set", "tags", "x", true);
  await act(page, "list", "set", "tags", "y", true);
  await expect.poll(answers).toEqual(["Ada", "doing", "x,y"]);
  await page.reload();
  await expect.poll(answers, { timeout: 30000 }).toEqual(["Ada", "doing", "x,y"]);
  await act(page, "list", "press", "submit");
  await expect.poll(async () => (await list(page))?.form?.done?.title).toBe("Response submitted");
  await page.reload();
  await expect.poll(answers, { timeout: 30000 }).toEqual(["", "", ""]);
  await page.waitForTimeout(400);
  expect(await answers()).toEqual(["", "", ""]);
});

test("Einrichten bleibt im Web: „Edit form“ öffnet es, „Zurück“ führt zum Schirm der App", async ({ page }) => {
  const id = await seed(page, { title: "Signup", properties: [title], rows: [], views: [{ id: "v-form", name: "Join", type: "form" }] });
  await expect.poll(() => screen(page)).toBe("list:" + id);
  await act(page, "list", "tool", "edit");
  await expect(page.getByTestId("form-view")).toHaveAttribute("data-mode", "edit");
  await expect.poll(() => screen(page)).not.toBe("list:" + id);
  await expect(page.getByLabel("Form title")).toBeVisible();
  await page.getByLabel("Form title").fill("Welcome");
  await back(page);
  await expect.poll(async () => (await list(page))?.form?.title).toBe("Welcome");
  await expect.poll(() => screen(page)).toBe("list:" + id);
});

test("Dashboard: Karten mit Diagramm, Zahl und Zeilen, jede öffnet ihre ganze Ansicht und zurück", async ({ page }) => {
  const widget = { widgetOf: "v-dash" };
  const id = await seed(page, { title: "Work", properties: [title, status, points], rows, bulk: 9, views: [
    { id: "v-dash", name: "Overview", type: "dashboard", extra: { dashboard: { rows: [{ id: "r1", widgets: [{ id: "w1", viewID: "v-bar", width: 6 }, { id: "w2", viewID: "v-num", width: 6 }] }, { id: "r2", widgets: [{ id: "w3", viewID: "v-rows", width: 12 }, { id: "w4", viewID: "v-gone", width: 12 }] }] } } },
    { id: "v-bar", name: "By status", type: "chart", extra: { ...chart("bar"), ...widget } }, { id: "v-num", name: "Pages", type: "chart", extra: { ...chart("number"), ...widget } }, { id: "v-rows", name: "All work", type: "table", extra: widget }] });
  await expect.poll(async () => (await list(page))?.dashboard?.widgets).toMatchObject([
    { id: "v-bar", title: "By status", open: true, chart: { kind: "bar", height: 240 } }, { id: "v-num", chart: { number: { text: "12", label: "Count" } } },
    { id: "v-rows", rows: [{ title: "Alpha" }, { title: "Bravo" }, { title: "Charlie" }, {}, {}], more: "Show all 12" }, { id: "v-gone", note: "This widget's view was deleted." } ]);
  expect((await list(page))!.tools.map((t) => t.label)).toEqual(["Edit dashboard", "View settings"]);

  await act(page, "list", "widget", "v-bar");
  await expect.poll(() => screen(page)).toBe(`list:${id}/v-bar`);
  await expect.poll(async () => await list(page)).toMatchObject({ page: `${id}/v-bar`, layout: "chart", title: "By status", views: [{ label: "Chart" }] });
  await act(page, "list", "tool", "filter");
  await expect.poll(async () => (await part(page, "form"))?.title).toBe("Filter");
  await act(page, "form", "close");
  await expect.poll(async () => (await part(page, "form")) ?? null).toBeNull();
  await back(page);
  await expect.poll(() => screen(page)).toBe("list:" + id);

  // Eine Zeile aus der ganzen Ansicht: Der Rückweg führt wieder dorthin, nicht zum Dashboard.
  await act(page, "list", "widget", "v-rows");
  await expect.poll(async () => (await list(page))?.sections.flatMap((s) => s.rows).length).toBe(12);
  await act(page, "list", "tap", "row-b");
  await expect.poll(() => screen(page)).toBe("page:row-b");
  await page.goBack();
  await expect.poll(() => screen(page)).toBe(`list:${id}/v-rows`);
  await back(page);
  await expect.poll(async () => (await list(page))?.dashboard?.widgets.length).toBe(4);
});

test("5000 Zeilen: Zur Hülle geht nur, was zu sehen ist", async ({ page }) => {
  test.slow();
  await seed(page, { title: "Many", properties: [title, place, status], rows: rows.slice(0, 2), bulk: 5000, views: [{ id: "v-map", name: "Map", type: "map" }, { id: "v-bar", name: "By status", type: "chart", extra: chart("bar") }] });
  await expect.poll(async () => (await list(page))?.map?.pins.length ?? 0, { timeout: 30_000 }).toBeGreaterThan(5);
  expect((await list(page))!.map!.pins.length).toBeLessThan(400);
  expect(JSON.stringify(await list(page)).length).toBeLessThan(60_000);
  await act(page, "list", "view", "v-bar");
  await expect.poll(async () => (await list(page))?.chart?.marks.map((m) => m.value)).toEqual([2501, 2501]);
  await act(page, "list", "pick", (await list(page))!.chart!.marks[0]!.id);
  await expect.poll(async () => (await list(page))?.chart?.picked).toMatchObject({ title: "To-do · 2,501 rows" });
  expect((await list(page))!.chart!.picked!.rows).toHaveLength(150);
  await act(page, "list", "more");
  await expect.poll(async () => (await list(page))?.chart?.picked?.rows.length).toBe(300);
});

test("Was man nur lesen darf, zeigt den Stand ohne Kästchen, und kein Tipp ändert ihn", async ({ page }) => {
  const widget = { widgetOf: "v-dash" };
  const id = await seed(page, { title: "Work", properties: [title, grouped], rows: [rows[0]!, { id: "row-d", title: "Delta", values: { st: pv("status", "done") } }], views: [
    { id: "v-dash", name: "Overview", type: "dashboard", extra: { dashboard: { rows: [{ id: "r1", widgets: [{ id: "w1", viewID: "v-rows", width: 12 }] }] } } },
    { id: "v-rows", name: "All work", type: "table", extra: widget }, { id: "v-list", name: "List", type: "list" }, { id: "v-table", name: "Sheet", type: "table" }] });
  const leads = async () => { const l = await list(page); return ((l?.dashboard?.widgets[0]?.rows ?? l?.sections.flatMap((s) => s.rows) ?? []) as { lead?: unknown }[]).map((r) => r.lead); };
  await expect.poll(leads).toEqual([{ check: true }, { check: true, on: true }]);
  const stored = () => page.evaluate(async (id) => (await (window as unknown as { __based: { client: { openPage(id: string): Promise<{ store: { blocks: Map<string, { values?: unknown }> } }> } } }).__based.client.openPage(id)).store.blocks.get("row-a")!.values, id);
  await page.evaluate((id) => (window as unknown as { __based: { client: { command(c: unknown): Promise<unknown> } } }).__based.client.command({ op: "trash", ids: [id] }), id);
  for (const view of ["v-dash", "v-list", "v-table"]) {
    await act(page, "list", "view", view);
    await expect.poll(async () => (await list(page))?.views.find((v) => v.on)?.id).toBe(view);
    await expect.poll(leads, view).toEqual([{ state: "open" }, { state: "done", on: true }]);
    await act(page, "list", "check", "row-a", true);
    // Ein Haken gilt erst nach einem Augenblick (`afterTick`).
    await page.waitForTimeout(500);
    expect(await stored(), view).toEqual(rows[0]!.values);
  }
});
