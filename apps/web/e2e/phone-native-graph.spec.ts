// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Graph in der iPhone-App: Das Netz kommt einmal mit fertigen Plätzen (`net`), was gewählt, gesucht und gefiltert ist, als
// `graph`; ein Tipp dort bewirkt dasselbe wie im Browser (mobile/NativeGraph.tsx).
import { expect, test, type Page } from "@playwright/test";
import type { GraphResult } from "../src/worker/protocol.js";
import { act, bars, openShell, part, type Row, type Shell } from "./native-shell.js";

test.use({ viewport: { width: 402, height: 874 }, hasTouch: true, timezoneId: "Europe/Vienna" });

interface Choice { id: string; label: string; on?: boolean; choices?: Choice[] }
interface Model {
  visit: number; title: string; detail?: string; tabs?: Choice[]; tab?: string; views: Choice[]; tools: Choice[]; waits?: string; hint?: string; around?: { id: string; text: string; button: string };
  selected?: { id: string; title: string; detail: string; facts: string; links: Row[]; more?: string; buttons: { id: string; label: string; primary?: true; disabled?: true }[] };
  search?: { words: string; text: string; rows: Row[]; marks: { rev: number; at: number[] } }; fit: number; focus?: { id: string; rev: number }; empty?: { title: string; text: string; button?: string };
}
interface Net { rev: number; ids: string[]; titles: string[]; kinds: number[]; sizes: number[]; more: number[]; at: number[]; links: number[] }

const go = (page: Page, hash: string) => page.evaluate((h) => { location.hash = h; }, hash);
const model = async (page: Page) => (await part(page, "graph")) as unknown as Model;
const net = async (page: Page) => (await part(page, "net")) as unknown as Net;
const make = (page: Page, title: string, parent?: string) => page.evaluate(([t, p]) => (window as unknown as Shell).__based.client.command({ op: "createPage", title: t, ...(p ? { parent: p } : {}) }), [title, parent] as const);
/** Eine Reise mit zwei Unterseiten und eine Seite für sich. */
async function trip(page: Page) {
  const root = await make(page, "Trip to Graz");
  const one = await make(page, "Packing list", root), two = await make(page, "Hotels", root), alone = await make(page, "Lonely note");
  await go(page, "graph");
  await expect.poll(async () => (await net(page))?.titles ?? []).toEqual(expect.arrayContaining(["Trip to Graz", "Packing list", "Hotels", "Lonely note"]));
  return { root, one, two, alone };
}
/** Ein Workspace mit vielen Seiten, ohne sie zu schreiben. `count` zählt mit, wie oft gefragt wurde. */
const large = (page: Page, nodes: number, linked: number) => page.evaluate(([n, l]) => {
  const client = (window as unknown as { __based: { client: { graph: () => Promise<GraphResult> } } }).__based.client;
  client.graph = async () => {
    const graph: GraphResult["graph"] = { nodes: [], edges: [] };
    for (let i = 0; i < n!; i++) {
      graph.nodes.push({ id: String(i), title: i < 20 ? "Hub " + i : "Note " + i, kind: i < 20 ? "database" : "row", top: i < 20, section: "private", edited: 0 });
      if (i && i < l!) graph.edges.push({ s: String(i < 20 ? Math.floor((i - 1) / 3) : i % 20), t: String(i), k: i < 20 ? "mention" : "child" });
    }
    return { graph, totalNodes: n!, totalEdges: graph.edges.length, took: 0 };
  };
}, [nodes, linked]);

test("Graph kommt als Netz mit Plätzen, einmal und nicht Bild für Bild @smoke", async ({ page }) => {
  await openShell(page);
  await page.evaluate(() => {
    const shell = window as unknown as Shell & { nets: number }, port = (shell.webkit as { messageHandlers: { basedBars: { postMessage(m: { part?: string }): Promise<unknown> } } }).messageHandlers.basedBars, old = port.postMessage;
    shell.nets = 0;
    port.postMessage = (m) => { if (m.part === "net") shell.nets++; return old(m); };
  });
  const { root, one, alone } = await trip(page);
  await expect.poll(async () => (await bars(page))?.screen).toBe("graph");
  const n = await net(page), at = (id: string) => n.ids.indexOf(id);
  expect(n.kinds[at(root)]).toBe(2);
  expect(n.kinds[at(one)]).toBe(1);
  for (const list of [n.titles, n.kinds, n.sizes, n.more]) expect(list).toHaveLength(n.ids.length);
  expect(n.at).toHaveLength(n.ids.length * 2);
  expect(n.at.every(Number.isFinite)).toBe(true);
  // Kein Platz zweimal, und die Verbindung steht zwischen den richtigen beiden.
  expect(new Set(n.ids.map((_, i) => n.at[i * 2] + "/" + n.at[i * 2 + 1])).size).toBe(n.ids.length);
  const pairs = n.links.flatMap((from, i) => (i % 2 ? [] : [[from, n.links[i + 1]!].sort((a, b) => a - b).join()]));
  expect(pairs).toContain([at(root), at(one)].sort((a, b) => a - b).join());
  expect(at(root)).toBeLessThan(at(alone));

  const m = await model(page);
  expect(m).toMatchObject({ title: "Graph", tab: "graph" });
  expect(m.detail).toMatch(/^\d+ pages · \d+ links$/);
  expect(m.empty).toBeUndefined();
  await expect.poll(async () => (await model(page)).waits).toBeUndefined();
  // Auswählen, suchen und warten schicken das Netz nicht noch einmal.
  const nets = () => page.evaluate(() => (window as unknown as { nets: number }).nets), before = await nets();
  await act(page, "graph", "tap", root);
  await expect.poll(async () => (await model(page)).selected?.id).toBe(root);
  await act(page, "graph", "search", "hotel");
  await expect.poll(async () => (await model(page)).search?.rows.length).toBe(1);
  await page.waitForTimeout(500);
  expect(await nets()).toBe(before);
  // Im Web selbst wird nichts mehr gezeichnet.
  await expect(page.getByTestId("graph-canvas")).toHaveCount(0);
});

test("Tippen wählt, der zweite Tipp öffnet; die Karte führt weiter", async ({ page }) => {
  await openShell(page);
  const { root, one, two, alone } = await trip(page);
  await act(page, "graph", "tap", root);
  await expect.poll(async () => (await model(page)).selected?.title).toBe("Trip to Graz");
  let chosen = (await model(page)).selected!;
  expect(chosen.detail).toMatch(/^Page · .+ · edited /);
  expect(chosen.facts).toBe("0 in, 2 out");
  expect(chosen.links.map((x) => x.id).sort()).toEqual([one, two].sort());
  expect(chosen.buttons).toEqual([{ id: "open", label: "Open", primary: true }, { id: "around", label: "Neighbourhood" }]);

  // Auf der Karte geht es zur Nachbarin, sie kommt in die Mitte.
  const beat = (await model(page)).focus?.rev ?? 0;
  await act(page, "graph", "show", one);
  await expect.poll(async () => (await model(page)).selected?.id).toBe(one);
  expect((await model(page)).focus!.id).toBe(one);
  expect((await model(page)).focus!.rev).toBeGreaterThan(beat);
  // Auf freier Fläche.
  await act(page, "graph", "tap", "");
  await expect.poll(async () => (await model(page)).selected).toBeUndefined();

  await act(page, "graph", "tap", alone);
  await expect.poll(async () => (await model(page)).selected?.facts).toBe("No links");
  chosen = (await model(page)).selected!;
  expect(chosen.buttons[1]).toEqual({ id: "around", label: "Neighbourhood", disabled: true });

  await act(page, "graph", "tap", alone);
  await expect.poll(async () => (await bars(page))?.screen).toBe("page:" + alone);
});

test("Suche markiert im Netz und listet auf, Return geht zum nächsten Treffer", async ({ page }) => {
  await openShell(page);
  const { one, two } = await trip(page);
  await act(page, "graph", "search", "PACK");
  await expect.poll(async () => (await model(page)).search?.text).toBe("1 match");
  const n = await net(page), found = (await model(page)).search!;
  expect(found.rows[0]).toMatchObject({ id: one, title: "Packing list", detail: "Page" });
  expect(found.marks).toEqual({ rev: n.rev, at: [n.ids.indexOf(one)] });
  await act(page, "graph", "next");
  await expect.poll(async () => (await model(page)).selected?.id).toBe(one);
  await act(page, "graph", "search", "hotels");
  await expect.poll(async () => (await model(page)).search?.rows.map((r) => r.id)).toEqual([two]);
  await act(page, "graph", "search", "zzz");
  await expect.poll(async () => (await model(page)).search?.text).toBe("No page with that title in this view.");
  // Ohne Treffer bleibt der Graph stehen, nur gedämpft.
  expect((await model(page)).search!.marks.at).toEqual([]);
  expect((await model(page)).empty).toBeUndefined();
  await act(page, "graph", "search", "");
  await expect.poll(async () => (await model(page)).search).toBeUndefined();
});

test("Umgebung einer Seite, Filter und der Weg zurück zu allem", async ({ page }) => {
  await openShell(page);
  const { root, one, two, alone } = await trip(page);
  const all = (await net(page)).ids.length;
  await act(page, "graph", "action", one, "around");
  await expect.poll(async () => (await model(page)).around).toEqual({ id: one, text: "Around “Packing list”", button: "Show whole graph" });
  await expect.poll(async () => [...(await net(page)).ids].sort()).toEqual([root, one].sort());
  const depth = (await model(page)).tools.find((t) => t.id === "depth")!;
  expect(depth.choices!.map((c) => c.label)).toEqual(["1 step", "2 steps", "3 steps"]);
  await act(page, "graph", "tool", "depth", "2");
  await expect.poll(async () => (await net(page)).ids.includes(two)).toBe(true);
  await act(page, "graph", "whole");
  await expect.poll(async () => (await net(page)).ids.length).toBe(all);

  const fit = (await model(page)).fit;
  await act(page, "graph", "tool", "connected");
  await expect.poll(async () => (await net(page)).ids.includes(alone)).toBe(false);
  expect((await model(page)).tools.find((t) => t.id === "connected")!.on).toBe(true);
  expect((await model(page)).fit).toBeGreaterThan(fit);
  // Ohne jede Art von Verbindung bleibt nichts, und ein Knopf führt zurück. Alle Tipps kommen vor dem nächsten Bild: Keiner geht verloren.
  await page.evaluate((kinds) => { for (const kind of kinds) void (window as unknown as Shell).basedScreens!.act("graph", "tool", "links", kind); }, (await model(page)).tools.find((t) => t.id === "links")!.choices!.map((c) => c.id));
  await expect.poll(async () => (await model(page)).empty).toMatchObject({ title: "Nothing matches", button: "Show all pages" });
  await act(page, "graph", "clear");
  await expect.poll(async () => (await model(page)).empty).toBeUndefined();
  await expect.poll(async () => (await net(page)).ids.length).toBe(all);
  expect((await model(page)).tools.every((t) => !t.on)).toBe(true);
});

test("Das Menü beim Halten: Favorit, Duplikat, Papierkorb", async ({ page }) => {
  await openShell(page);
  const { one } = await trip(page);
  const menu = () => page.evaluate((id) => (window as unknown as Shell).basedScreens!.act("graph", "menu", id) as Promise<{ id: string; label: string; danger?: true; run?: unknown }[]>, one);
  expect((await menu()).map((a) => a.label)).toEqual(["Open", "Show neighbourhood", "Add to Favorites", "Duplicate", "Move to Trash"]);
  expect((await menu()).at(-1)!.danger).toBe(true);
  await act(page, "graph", "action", one, "favorite");
  await expect.poll(async () => (await menu())[2]!.label).toBe("Remove from Favorites");
  const before = (await net(page)).ids.length;
  await act(page, "graph", "action", one, "duplicate");
  await expect.poll(async () => (await net(page)).ids.length).toBe(before + 1);
  await act(page, "graph", "tap", one);
  await act(page, "graph", "action", one, "trash");
  await expect.poll(async () => (await net(page)).ids.includes(one)).toBe(false);
  expect((await model(page)).selected).toBeUndefined();
});

test("Leerer Workspace und ein Fehler sagen, was ist", async ({ page }) => {
  await openShell(page);
  await page.evaluate(() => {
    const shell = window as unknown as { broken: boolean; __based: { client: { graph: (f: unknown) => Promise<GraphResult> } } }, client = shell.__based.client, real = client.graph.bind(client);
    shell.broken = true;
    client.graph = async (f) => { if (shell.broken) throw new Error("The worker is busy."); return real(f); };
  });
  await go(page, "graph");
  await expect.poll(async () => (await model(page))?.empty).toMatchObject({ title: "Couldn't build the graph", button: "Try again" });
  await page.evaluate(() => { (window as unknown as { broken: boolean }).broken = false; });
  await act(page, "graph", "clear");
  await expect.poll(async () => (await net(page))?.ids.length ?? 0).toBeGreaterThan(0);
  expect((await model(page)).empty).toBeUndefined();

  await go(page, "home");
  await large(page, 0, 0);
  await go(page, "graph");
  await expect.poll(async () => (await model(page)).empty).toEqual({ title: "No pages yet", text: "Pages and the links between them show up here." });
});

test("Sehr groß: die Übersicht fasst zusammen, „All pages“ schickt alles in einer Nachricht", async ({ page }) => {
  await openShell(page);
  await large(page, 3000, 2600);
  await go(page, "graph");
  await expect.poll(async () => (await net(page))?.ids.length, { timeout: 15000 }).toBe(20);
  const m = await model(page), n = await net(page);
  expect(m.views).toEqual([{ id: "overview", label: "Overview", on: true }, { id: "all", label: "All pages", on: false }]);
  expect(m.hint).toMatch(/sub-pages grouped, 400 unlinked pages hidden\. Search finds all\.$/);
  expect(n.more.reduce((a, b) => a + b, 0)).toBe(2580);
  // Ein Treffer in einer Gruppe zeigt auf den Knoten, der sie zusammenfasst.
  await act(page, "graph", "search", "Note 2005");
  await expect.poll(async () => (await model(page)).search?.marks.at.map((i) => n.ids[i])).toEqual(["5"]);
  await act(page, "graph", "search", "");
  await act(page, "graph", "view", "all");
  await expect.poll(async () => (await net(page)).ids.length, { timeout: 60000 }).toBe(3000);
  await expect.poll(async () => (await model(page)).waits).toBeUndefined();
  expect((await net(page)).links).toHaveLength(2599 * 2);
});

test("Ohne die Hülle zeichnet das Telefon im Browser den Graphen weiter selbst", async ({ page }) => {
  await page.goto("/#graph");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "", { timeout: 30000 });
  await expect(page.getByTestId("graph-canvas")).toBeVisible();
  await expect(page.locator("[data-native-page]")).toHaveCount(0);
});
