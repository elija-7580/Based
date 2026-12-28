// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Tasks und die Listen der Datenbanken zeichnet in der iPhone-App SwiftUI (Elijá, 25.12.2026: „Die gesamte iPhone App
// gehört in Swift ui gebaut“). Geprüft wird, was das Web beschreibt und was ein Tipp dort bewirkt; wie es aussieht, prüft
// apps/mobile/ios/UITests. Ohne Hülle bleibt die gezeichnete Liste (phone-rows).
import { expect, test, type Page } from "@playwright/test";
import { act, bars, openShell, part, type Part, type Shell } from "./native-shell.js";
import { seedTasks } from "./seed-tasks.js";

test.use({ viewport: { width: 402, height: 874 }, hasTouch: true });
test.beforeEach(({ page }) => openShell(page));

const go = (page: Page, hash: string) => page.evaluate((h) => { location.hash = h; }, hash);
const rows = async (page: Page) => ((await part(page, "list"))?.sections ?? []).flatMap((s) => s.rows);
const names = async (page: Page) => (await rows(page)).map((r) => r.title);
const row = async (page: Page, title: string) => (await rows(page)).find((r) => r.title === title)!;
const day = (n: number) => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const tasks = async (page: Page) => {
  await seedTasks(page);
  await go(page, "tasks");
  await expect.poll(() => names(page)).toHaveLength(4);
};

test("Tasks beschreibt sich als Liste: Kästchen, Frist, Ansichten, Projekte, nichts doppelt gezeichnet", async ({ page }) => {
  await tasks(page);
  const list = (await part(page, "list"))!;
  expect(list).toMatchObject({ page: "tasks", title: "Tasks", detail: "4 open", create: { label: "New task", rev: 0 } });
  expect((list["views"] as { on: boolean }[]).filter((v) => v.on)).toHaveLength(1);
  expect((list["tools"] as { label: string }[]).map((t) => t.label)).toEqual(expect.arrayContaining(["Filter", "Sort", "Group", "View settings"]));
  expect(await row(page, "Alpha")).toMatchObject({ end: "Today", tone: "needs", lead: { check: true } });
  expect(await row(page, "Beta")).toMatchObject({ end: "Yesterday", tone: "danger" });
  await expect.poll(async () => (await bars(page))?.screen).toBe("list:tasks");
  await expect(page.locator(".dbui-list-row")).toHaveCount(0);
  await expect(page.getByTestId("tasks-screen")).toBeHidden();
});

test("Abhaken bleibt stehen und lässt sich zurücknehmen", async ({ page }) => {
  await tasks(page);
  await act(page, "list", "check", (await row(page, "Alpha")).id, true);
  await expect.poll(async () => (await row(page, "Alpha"))?.lead).toEqual({ check: true, on: true });
  await expect.poll(async () => (await part(page, "list"))?.["note"]).toEqual({ id: expect.any(Number), text: "Completed", button: "Undo" });
  // Erledigtes drängt nicht mehr.
  expect((await row(page, "Alpha")).tone).toBeUndefined();
  await act(page, "list", "note");
  await expect.poll(async () => (await row(page, "Alpha"))?.lead).toEqual({ check: true });
  expect((await part(page, "list"))?.["note"]).toBeUndefined();
});

test("Wer nach dem Haken sofort weitergeht, findet ihn gesetzt vor, ohne dass die alte Liste kurz dasteht", async ({ page }) => {
  await tasks(page);
  // Die Hülle merkt sich die letzte Liste und zeigt sie beim Zurückkommen, bevor das Web die neue schickt.
  await page.evaluate(() => {
    const s = window as unknown as Shell & { last?: Part }, port = (s.webkit as { messageHandlers: { basedBars: { postMessage(m: unknown): Promise<unknown> } } }).messageHandlers.basedBars, send = port.postMessage;
    port.postMessage = (m) => { const { part, model } = m as { part?: string; model?: Part }; if (part === "list" && model?.["page"] === "tasks") s.last = model; return send(m); };
  });
  const last = (title: string) => page.evaluate((t) => (window as unknown as { last?: Part }).last?.sections?.flatMap((s) => s.rows).find((r) => r.title === t)?.lead, title);
  for (const [title, to] of [["Alpha", "home"], ["Beta", "chat"]] as const) {
    const id = (await row(page, title)).id;
    // Zwei Rufe wie aus der Hülle: erst der Haken, dann der Bereich.
    await page.evaluate(([row, tab]) => {
      const s = window as unknown as Shell;
      void s.basedScreens!.act("list", "check", row!, true);
      setTimeout(() => s.basedBars!["tab"]!(tab!));
    }, [id, to]);
    await expect.poll(async () => (await bars(page))?.screen).not.toBe("list:tasks");
    expect(await last(title), title).toEqual({ check: true, on: true });
    await page.waitForTimeout(500);
    await go(page, "tasks");
    await expect.poll(async () => (await row(page, title))?.lead, title).toEqual({ check: true, on: true });
  }
});

test("Frist und Auswahl kommen als Wert zurück", async ({ page }) => {
  await tasks(page);
  const due = async () => (await row(page, "Delta")).actions!.find((a) => a.label === "Due")!;
  expect(await due()).toMatchObject({ day: "", edge: "leading" });
  await act(page, "list", "action", (await row(page, "Delta")).id, (await due()).id, day(1));
  await expect.poll(async () => (await row(page, "Delta")).end).toBe("Tomorrow");
  expect((await due()).day).toBe(day(1));
  await act(page, "list", "action", (await row(page, "Delta")).id, (await due()).id, "");
  await expect.poll(async () => (await row(page, "Delta")).end).toBeUndefined();

  const priority = async () => (await row(page, "Delta")).actions!.find((a) => a.label === "Priority")!;
  const urgent = (await priority()).choices!.find((c) => c.label === "Urgent")!;
  expect(urgent.on).toBe(false);
  await act(page, "list", "action", (await row(page, "Delta")).id, (await priority()).id, urgent.id);
  await expect.poll(async () => (await priority()).choices!.find((c) => c.on)?.label).toBe("Urgent");
});

test("„New task“ im Kopf öffnet das Feld der Hülle, der Name legt die Aufgabe an", async ({ page }) => {
  await tasks(page);
  await expect.poll(async () => (await bars(page))?.actions.map((a) => a.label)).toContain("New task");
  await page.evaluate(() => { const s = window as unknown as Shell; s.basedBars!["press"]!(s.bars!.actions.find((a) => a.label === "New task")!.id); });
  await expect.poll(async () => ((await part(page, "list"))?.["create"] as { rev: number }).rev).toBe(1);
  // Noch ist nichts angelegt: Wer abbricht, hinterlässt keine leere Aufgabe.
  expect(await names(page)).toHaveLength(4);
  const first = (await part(page, "list"))!.sections![0]!.id;
  await act(page, "list", "add", "  Call the printer ", first);
  await expect.poll(() => names(page)).toContain("Call the printer");
  await act(page, "list", "add", "   ", first);
  await expect.poll(() => names(page)).toHaveLength(5);
  // Was jedes Objekt kann, steht gesammelt; „Delete“ bleibt in Sicht.
  const labels = (await row(page, "Call the printer")).actions!.map((x) => x.label);
  expect(labels).toEqual(expect.arrayContaining(["Status", "Priority", "More", "Delete"]));
  expect(labels).not.toContain("Copy link");
  expect(labels.length).toBeLessThanOrEqual(9);
});

test("Suchen, löschen mit Undo, eine Zeile öffnet sich als Seite", async ({ page }) => {
  await tasks(page);
  await act(page, "list", "search", "gam");
  await expect.poll(() => names(page)).toEqual(["Gamma"]);
  await act(page, "list", "search", "nothing like it");
  await expect.poll(async () => (await part(page, "list"))?.["empty"]).toMatchObject({ title: "No results" });
  await act(page, "list", "search", "");
  await expect.poll(() => names(page)).toHaveLength(4);
  await act(page, "list", "action", (await row(page, "Gamma")).id, "delete");
  await expect.poll(() => names(page)).toHaveLength(3);
  await act(page, "list", "note");
  await expect.poll(() => names(page)).toHaveLength(4);
  const { id } = await row(page, "Gamma");
  await act(page, "list", "tap", id);
  await expect.poll(async () => (await bars(page))?.screen).toBe("page:" + id);
  await expect(page.getByTestId("row-peek")).toHaveCount(0);
});

test("Eine Datenbankseite ist dieselbe Liste; als Tabelle bleibt sie eine der App", async ({ page }) => {
  const id = await page.evaluate(() => (window as unknown as Shell).__based.client.command({ op: "createDatabase", rows: 3, title: "Reading list" }));
  await go(page, "page-" + id);
  await expect.poll(async () => (await part(page, "list"))?.title).toBe("Reading list");
  await expect.poll(async () => (await bars(page))?.screen).toBe("list:" + id);
  expect(await rows(page)).toHaveLength(3);
  expect((await part(page, "list"))!["sortable"]).toBe(true);
  // Ziehen: die erste Zeile hinter die letzte.
  await act(page, "list", "add", "Last", "");
  await expect.poll(() => names(page)).toHaveLength(4);
  const before = await rows(page), last = before.find((r) => r.title === "Last")!;
  await act(page, "list", "move", last.id, before[0]!.id, "before", "");
  await expect.poll(async () => (await names(page))[0]).toBe("Last");
  // Aus dem Feld über der Liste: oben, und die nächste gleich darunter.
  await act(page, "list", "add", "First", "", true);
  await act(page, "list", "add", "Second", "", true);
  await expect.poll(async () => (await names(page)).slice(0, 3)).toEqual(["First", "Second", "Last"]);
  await act(page, "list", "tool", "table");
  await expect.poll(async () => (await part(page, "list"))?.["layout"]).toBe("table");
  await expect(page.locator("[role=grid]")).toHaveCount(0);
  expect((await bars(page))?.screen).toBe("list:" + id);
});

test("Ein Board steht in Spalten; eine Karte wechselt die Spalte", async ({ page }) => {
  const id = await page.evaluate(() => (window as unknown as Shell).__based.client.command({ op: "createDatabase", title: "Launch", template: "tasks" }));
  await go(page, "page-" + id);
  await expect.poll(async () => (await part(page, "list"))?.title).toBe("Launch");
  const views = (await part(page, "list"))!["views"] as { id: string; label: string; symbol?: string }[];
  await act(page, "list", "view", views.find((v) => /board/i.test(v.label))!.id);
  await expect.poll(async () => (await part(page, "list"))?.["layout"]).toBe("board");
  const columns = async () => (await part(page, "list"))!.sections!;
  // „No …“ steht nur da, wenn etwas darin liegt.
  expect((await columns()).map((c) => c.id)).not.toContain("");
  const [first, second] = await columns();
  await act(page, "list", "add", "Write the post", first!.id);
  await expect.poll(async () => (await columns())[0]!.rows.map((r) => r.title)).toEqual(["Write the post"]);
  await act(page, "list", "move", (await columns())[0]!.rows[0]!.id, "", "after", second!.id);
  await expect.poll(async () => (await columns())[1]!.rows.map((r) => r.title)).toEqual(["Write the post"]);
  expect((await columns())[0]!.rows).toHaveLength(0);
});

test("Aus einer Aufgabe zurück steht wieder die gewählte Ansicht da", async ({ page }) => {
  await tasks(page);
  const shown = async () => ((await part(page, "list"))?.["views"] as { id: string; on: boolean }[] | undefined)?.find((v) => v.on)?.id;
  const first = await shown(), other = ((await part(page, "list"))!["views"] as { id: string; on: boolean }[]).find((v) => !v.on)!.id;
  await act(page, "list", "view", other);
  await expect.poll(shown).toBe(other);
  expect(other).not.toBe(first);
  await go(page, "home");
  await expect.poll(async () => (await bars(page))?.screen).toBe("home");
  await go(page, "tasks");
  await expect.poll(shown).toBe(other);
});

test("Ein Kalender zeigt einen Tag, eine Zeitleiste von wann bis wann, eine Galerie Karten", async ({ page }) => {
  await tasks(page);
  const now = Math.floor((Date.now() - new Date().getTimezoneOffset() * 60_000) / 86_400_000);
  type List = { layout?: string; month: { day: number; today: number; marks: Record<number, number> }; axis: { from: number; to: number; today: number; scale: string }; tools: { id: string; choices?: { id: string }[] }[]; sections: { id: string; title?: string; count: number; open: boolean; rows: { title: string; span?: number[]; cover?: unknown }[] }[] };
  const list = async () => (await part(page, "list")) as unknown as List;
  /** Die gezeigte Ansicht bekommt eine andere Form. */
  const openView = async (type: string) => {
    const shown = ((await part(page, "list"))!["views"] as { id: string; on: boolean }[]).find((v) => v.on)!.id;
    await page.evaluate(async ([id, to]) => {
      type Store = { views: Map<string, Record<string, unknown>>; transact(n: string, f: (tx: { put(r: unknown): void }) => void): void };
      const c = (window as unknown as { __based: { client: { command(x: unknown): Promise<{ blockID: string }>; openPage(id: string): Promise<{ store: Store }> } } }).__based.client;
      const { store } = await c.openPage((await c.command({ op: "ensureTasks" })).blockID);
      const { groupBy: _, sorts: __, ...view } = store.views.get(id!)!;
      store.transact("Test", (tx) => tx.put({ kind: "view", data: { ...view, type: to } }));
    }, [shown, type]);
  };

  await openView("calendar");
  await expect.poll(async () => (await list()).layout).toBe("calendar");
  expect((await list()).month).toMatchObject({ day: now, today: now });
  // Heute ist Alpha fällig, gestern Beta; Delta hat keinen Tag und wartet zugeklappt.
  expect((await list()).sections.map((s) => [s.title === "No date" ? "No date" : "day", s.open])).toEqual([["day", true], ["No date", false]]);
  expect((await list()).sections[0]!.rows.map((r) => r.title)).toEqual(["Alpha"]);
  expect((await list()).month.marks[now]).toBe(1);
  await act(page, "list", "day", now - 1);
  await expect.poll(async () => (await list()).sections[0]!.rows.map((r) => r.title)).toEqual(["Beta"]);
  await act(page, "list", "add", "Pack the bags", (await list()).sections[0]!.id);
  await expect.poll(async () => (await list()).month.marks[now - 1]).toBe(2);
  // Die Suche geht über alle Tage.
  await act(page, "list", "search", "alph");
  await expect.poll(async () => (await list()).layout).toBeUndefined();
  await expect.poll(() => names(page)).toEqual(["Alpha"]);
  await act(page, "list", "search", "");
  await expect.poll(async () => (await list()).layout).toBe("calendar");

  await openView("timeline");
  await expect.poll(async () => (await list()).layout).toBe("timeline");
  const bar = async (title: string) => (await list()).sections.flatMap((s) => s.rows).find((r) => r.title === title)!.span;
  expect(await bar("Alpha")).toEqual([now, now]);
  expect(await bar("Delta")).toBeUndefined();
  expect((await list()).axis.from).toBeLessThan(now);
  expect((await list()).tools[0]!.choices!.map((c) => c.id)).toEqual(["day", "week", "month", "quarter"]);
  await act(page, "list", "tool", "scale", "month");
  await expect.poll(async () => (await list()).axis.scale).toBe("month");

  await openView("gallery");
  await expect.poll(async () => (await list()).layout).toBe("gallery");
  expect(await names(page)).toHaveLength(5);
});

test("Library ist dieselbe Liste: Art, Ort, Sortierung, Suche, Aktionen einer Zeile", async ({ page }) => {
  await page.evaluate(async () => { const c = (window as unknown as Shell).__based.client; await c.command({ op: "createPage", title: "Alpha plan" }); await c.command({ op: "createDatabase", rows: 1, title: "Zebra list" }); });
  await go(page, "library");
  await expect.poll(async () => (await bars(page))?.screen).toBe("list:library");
  await expect.poll(() => names(page)).toEqual(expect.arrayContaining(["Alpha plan", "Zebra list"]));
  await expect(page.locator(".lib-row")).toHaveCount(0);
  // Jede Seite trägt die Farbe ihrer Karte auf Home.
  for (const title of ["Alpha plan", "Zebra list"]) expect((await row(page, title)).lead).toMatchObject({ tone: expect.stringMatching(/^(sun|mint|sky|peach|lilac)$/) });
  const tool = async (id: string) => ((await part(page, "list"))!["tools"] as { id: string; choices?: { id: string; on: boolean }[] }[]).find((t) => t.id === id)!;
  await act(page, "list", "tool", "sort", "title");
  await expect.poll(async () => (await tool("sort")).choices!.find((c) => c.on)?.id).toBe("title");
  const sorted = await names(page);
  expect(sorted.indexOf("Alpha plan")).toBeLessThan(sorted.indexOf("Zebra list"));
  await act(page, "list", "view", "databases");
  await expect.poll(() => names(page)).not.toContain("Alpha plan");
  await act(page, "list", "search", "nothing like this");
  await expect.poll(async () => (await part(page, "list"))?.["empty"]).toMatchObject({ title: "Nothing matches", button: "Clear search and filters" });
  await act(page, "list", "clear");
  await expect.poll(() => names(page)).toContain("Alpha plan");

  const id = (await row(page, "Alpha plan")).id;
  await act(page, "list", "action", id, "favorite");
  await expect.poll(async () => (await row(page, "Alpha plan")).actions!.find((a) => a.id === "favorite")?.label).toBe("Remove from Favorites");
  await act(page, "list", "action", id, "move");
  // Die Auswahl kommt als Blatt von iOS, die Leisten bleiben dahinter stehen.
  await expect.poll(async () => (await part(page, "form"))?.title).toBeTruthy();
  expect((await bars(page))?.covered).toBe(false);
  await act(page, "form", "close");
  await expect.poll(() => part(page, "form")).toBeNull();
  await act(page, "list", "action", id, "trash");
  await expect.poll(() => names(page)).not.toContain("Alpha plan");
  await page.getByRole("button", { name: "Undo" }).click();
  await expect.poll(() => names(page)).toContain("Alpha plan");
  await act(page, "list", "tap", id);
  // Auch die Seite selbst zeichnet iOS; vorher war hier nur der kurze Augenblick dazwischen gemeint.
  await expect.poll(async () => (await bars(page))?.screen).toBe("page:" + id);
});
