// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Was von den Datenbanken auf dem iPhone noch das Web zeichnete: Boards mit Bahnen, Boards ohne Gruppe, „Show as table“ und
// Zeilen mit einem GitHub-Issue. Geprüft wird, was das Web beschreibt und was ein Tipp dort bewirkt; wie es aussieht,
// prüft apps/mobile/ios/UITests (testLanes).
import { githubIssueRowID } from "@based/brain";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { act, bars, openShell, part, type Row, type Shell } from "./native-shell.js";

test.use({ viewport: { width: 402, height: 874 }, hasTouch: true });

interface Section { id: string; title?: string; count?: number; state?: string; rows: (Row & { cells?: Cell[]; link?: string })[] }
interface Cell { text?: string; pills?: { label: string; color: string }[]; state?: string; on?: boolean; check?: boolean }
interface Lane { id: string; title: string; count: number; open: boolean; sections: Section[] }
interface List { layout?: string; title: string; sections: Section[]; lanes?: Lane[]; columns?: { id: string; label: string; width: number; end?: boolean; foot?: { label: string; text: string } }[]; more?: boolean; create?: object; notes?: { title: string }[]; tools: { id: string; label: string }[]; views: { id: string; label: string }[] }
const list = async (page: Page) => (await part(page, "list")) as unknown as List | undefined;
const go = (page: Page, hash: string) => page.evaluate((h) => { location.hash = h; }, hash);

const value = (type: string, v: unknown) => ({ [type]: { _0: v } });
const status = (id: string) => value("status", id), team = (id: string) => value("select", id);
type Seeded = { id?: string; text: string; values: Record<string, unknown> };
const LANES = { name: "Lanes", type: "board", groupBy: { propertyID: "st" }, swimlanePropertyID: "tm" };

/** Datenbank „Release“ mit den genannten Ansichten; gibt ihren Block zurück. */
const seed = (page: Page, views: object[], rows: Seeded[]) => page.evaluate(async ({ views, rows }) => {
  interface Tx { put(r: unknown): void; remove(id: string): void }
  interface Store { blocks: Map<string, { props: { databaseID: string } }>; databases: Map<string, { stamp: unknown }>; views: Map<string, { id: string; blockID: string }>; children(id: string): string[]; transact(name: string, f: (tx: Tx) => void): void }
  const c = (window as unknown as Shell).__based.client as unknown as { command(c: unknown): Promise<string>; openPage(id: string): Promise<{ store: Store }> };
  const blockID = await c.command({ op: "createDatabase", rows: 1, title: "Release" }), { store } = await c.openPage(blockID);
  const block = store.blocks.get(blockID)!, dbID = block.props.databaseID, db = store.databases.get(dbID)!, now = Date.now() / 1000 - 978_307_200;
  store.transact("Seed", (tx) => {
    for (const x of [...store.children("d:" + dbID)]) tx.remove("block:" + x);
    for (const v of [...store.views.values()]) if (v.blockID === blockID) tx.remove("view:" + v.id);
    tx.put({ kind: "database", data: { ...db, properties: [
      { id: "title", name: "Name", type: "title" },
      { id: "st", name: "Stage", type: "status", options: [{ id: "to", name: "To do", color: "gray" }, { id: "do", name: "Doing", color: "blue" }, { id: "ok", name: "Done", color: "green" }],
        statusGroups: [{ id: "g1", name: "To-do", color: "gray", optionIDs: ["to"] }, { id: "g2", name: "In progress", color: "blue", optionIDs: ["do"] }, { id: "g3", name: "Complete", color: "green", optionIDs: ["ok"] }] },
      { id: "tm", name: "Team", type: "select", options: [{ id: "de", name: "Design", color: "blue" }, { id: "co", name: "Code", color: "green" }] },
      { id: "tg", name: "Tags", type: "multiSelect", options: [{ id: "a", name: "Van", color: "blue" }, { id: "b", name: "Boxes", color: "orange" }] },
      { id: "eu", name: "Price", type: "number", numberFormat: "euro" }, { id: "pd", name: "Paid", type: "checkbox" },
    ] } });
    views.forEach((v, i) => tx.put({ kind: "view", data: { id: "rv" + i, databaseID: dbID, blockID, sortKey: "a" + i, createdAt: now, updatedAt: now, stamp: db.stamp, properties: ["title", "st", "tm", "tg", "eu", "pd"].map((id) => ({ id, visible: true })), ...v } }));
    tx.put({ kind: "block", data: { ...block, props: { ...block.props, viewIDs: views.map((_, i) => "rv" + i) } } });
    rows.forEach((r, i) => tx.put({ kind: "block", data: { id: r.id ?? crypto.randomUUID(), type: "page", parent: "d:" + dbID, sk: "c" + String(i).padStart(4, "0"), text: r.text, values: r.values, createdAt: now, updatedAt: now } }));
  });
  return blockID;
}, { views, rows });

async function show(page: Page, views: object[], rows: Seeded[]) {
  const id = await seed(page, views, rows);
  await go(page, "page-" + id);
  await expect.poll(async () => (await list(page))?.title).toBe("Release");
  await expect.poll(async () => (await bars(page))?.screen).toBe("list:" + id);
  return id;
}
const five: Seeded[] = [
  { text: "Logo", values: { st: status("to"), tm: team("de") } }, { text: "Poster", values: { st: status("do"), tm: team("de") } },
  { text: "Login", values: { st: status("to"), tm: team("co") } }, { text: "Sync", values: { st: status("to"), tm: team("co") } }, { text: "Loose end", values: { st: status("ok") } },
];
const lane = async (page: Page, title: string) => (await list(page))!.lanes!.find((l) => l.title === title)!;
const cell = async (page: Page, title: string, column: string) => (await lane(page, title)).sections.find((s) => s.title === column)!;
const titles = async (page: Page, title: string, column: string) => (await cell(page, title, column)).rows.map((r) => r.title);
interface Github { rows: Section["rows"]; labels: string[]; note?: string; tools: { id: string; label: string }[] }
/** Eine Aufgabe, die Issue 131 spiegelt, geöffnet als Seite. Die Issues holt sonst der Server; hier steht derselbe Record. */
async function openIssue(page: Page) {
  const row = githubIssueRowID("p1", "studio/site", 131);
  await show(page, [{ name: "All", type: "list" }], [{ id: row, text: "#131 Export does nothing", values: { st: status("to") } }]);
  await page.evaluate(async () => {
    const c = (window as unknown as Shell).__based.client as unknown as { command(c: unknown): Promise<string>; openPage(id: string): Promise<{ store: { transact(n: string, f: (tx: { put(r: unknown): void }) => void): void } }> };
    const { store } = await c.openPage(await c.command({ op: "createPage", title: "Seed" })), at = Date.now(), now = at / 1000 - 978_307_200;
    store.transact("Seed", (tx) => tx.put({ kind: "block", data: { id: "issue-131", type: "agentTask", parent: "w", sk: "zz1", text: "Export does nothing", createdAt: now, updatedAt: now, props: { task: {
      v: 1, state: "done", input: "Export does nothing", result: "Noted", createdAt: now, updatedAt: now, attempts: 0, log: [], source: "GitHub", projectID: "p1",
      githubIssue: { repo: "studio/site", number: 131, title: "Export does nothing", state: "open", updatedAt: at, receivedAt: at, labels: ["bug", "ui"], pulls: [{ number: 140, title: "Fix the export", state: "open", checks: "failing", updatedAt: at }] },
    } } } }));
  });
  await go(page, "page-" + row);
  await expect.poll(async () => (await bars(page))?.screen).toBe("page:" + row);
  await expect.poll(async () => (await part(page, "github"))?.["page"]).toBe(row);
  return row;
}

test.describe("in der App", () => {
  test.beforeEach(({ page }) => openShell(page));

  for (const by of ["tm", "st"]) test(`Eine Tabelle nach ${by === "tm" ? "Team" : "Status"}: In eine andere Gruppe gezogen, sagt auch die Zelle die neue (F112)`, async ({ page }) => {
    await show(page, [{ name: "Sheet", type: "table", groupBy: { propertyID: by } }], [
      { id: "one", text: "One", values: { st: status("to"), tm: team("de") } }, { id: "two", text: "Two", values: { st: status("to"), tm: team("de") } },
    ]);
    await act(page, "list", "tool", "table");
    await expect.poll(async () => (await list(page))!.layout).toBe("table");
    /** In welcher Gruppe die Zeile steht, und was ihre Zelle dazu sagt. */
    const said = async (id: string) => {
      const now = (await list(page))!, column = now.columns!.findIndex((c) => c.label === (by === "tm" ? "Team" : "Stage")) - 1;
      return now.sections.flatMap((s) => (s.rows as unknown as { id: string; cells: { text?: string }[] }[]).filter((r) => r.id === id).map((r) => [s.title, r.cells[column]!.text]));
    };
    const [from, to, name] = by === "tm" ? ["de", "co", "Code"] : ["to", "do", "Doing"];
    // Erst in eine leere Gruppe, dann in eine, in der schon etwas steht.
    await act(page, "list", "move", "one", "", "after", to, from);
    await expect.poll(() => said("one")).toEqual([[name, name]]);
    await act(page, "list", "move", "two", "one", "after", to, from);
    await expect.poll(() => said("two")).toEqual([[name, name]]);
  });

  test("Ein Board mit Bahnen: Köpfe der Spalten, je Bahn ihre Zellen, zuklappen, anlegen, ziehen", async ({ page }) => {
    const id = await show(page, [LANES, { name: "Rows", type: "list" }], five);
    const now = (await list(page))!;
    expect(now.layout).toBe("board");
    expect(now.sections.map((s) => [s.title, s.count, s.rows.length])).toEqual([["To do", 3, 0], ["Doing", 1, 0], ["Done", 1, 0]]);
    expect(now.lanes!.map((l) => [l.title, l.count, l.open]).sort()).toEqual([["Code", 2, true], ["Design", 2, true], ["No Team", 1, true]]);
    expect(await titles(page, "Code", "To do")).toEqual(["Login", "Sync"]);
    expect((await cell(page, "Design", "Doing")).state).toBe("running");
    await expect(page.locator(".dbui-lane")).toHaveCount(0);

    const design = (await lane(page, "Design")).id;
    await act(page, "list", "toggle", design);
    await expect.poll(async () => { const l = await lane(page, "Design"); return [l.open, l.count, l.sections.length]; }).toEqual([false, 2, 0]);
    // Wer eine Karte liest und zurückkommt, findet die Bahnen, wie sie waren.
    await act(page, "list", "tap", (await cell(page, "Code", "To do")).rows[0]!.id);
    await expect.poll(async () => (await bars(page))?.screen).toMatch(/^page:/);
    await go(page, "page-" + id);
    await expect.poll(async () => (await bars(page))?.screen).toBe("list:" + id);
    expect((await lane(page, "Design")).open).toBe(false);
    await act(page, "list", "toggle", design);
    await expect.poll(async () => (await lane(page, "Design")).open).toBe(true);

    // „+“ in einer Zelle setzt Spalte und Bahn.
    await act(page, "list", "add", "Flyer", (await cell(page, "Design", "Done")).id, false);
    await expect.poll(() => titles(page, "Design", "Done")).toEqual(["Flyer"]);
    // Aus dem Feld darüber hat sie noch keine Bahn.
    await act(page, "list", "add", "Idea", (await list(page))!.sections[0]!.id, true);
    await expect.poll(() => titles(page, "No Team", "To do")).toEqual(["Idea"]);

    // In eine andere Spalte und Bahn, vor eine Karte dort; Undo nimmt beides auf einmal zurück.
    const from = await cell(page, "Code", "To do"), to = await cell(page, "Design", "Doing"), sync = from.rows.find((r) => r.title === "Sync")!;
    await act(page, "list", "move", sync.id, to.rows[0]!.id, "before", to.id, from.id);
    await expect.poll(() => titles(page, "Design", "Doing")).toEqual(["Sync", "Poster"]);
    expect(await titles(page, "Code", "To do")).toEqual(["Login"]);
    // In eine leere Zelle ohne Karte, an der sie sich ausrichten könnte.
    const empty = await cell(page, "Code", "Done");
    await act(page, "list", "move", sync.id, "", "after", empty.id, to.id);
    await expect.poll(() => titles(page, "Code", "Done")).toEqual(["Sync"]);
  });

  test("Ein großes Board schickt nur, was auf den Schirm passt; „n more“ holt weitere in eine Zelle", async ({ page }) => {
    const ids = ["to", "do", "ok"], teams = ["de", "co"];
    await show(page, [LANES], Array.from({ length: 240 }, (_, i) => ({ text: "Card " + i, values: { st: status(ids[i % 3]!), tm: team(teams[Math.floor(i / 3) % 2]!) } })));
    const first = await cell(page, "Design", "To do");
    expect([first.count, first.rows.length]).toEqual([40, 5]);
    await act(page, "list", "more", first.id);
    await expect.poll(async () => (await cell(page, "Design", "To do")).rows.length).toBe(25);
    expect((await cell(page, "Code", "To do")).rows).toHaveLength(5);
    // Eine neue Karte steht am Ende und ist trotzdem zu sehen.
    await act(page, "list", "add", "The last one", (await cell(page, "Code", "To do")).id, false);
    await expect.poll(async () => (await titles(page, "Code", "To do")).at(-1)).toBe("The last one");
  });

  test("Ein Board ohne Gruppe fragt nach seinen Spalten; ein Tipp genügt", async ({ page }) => {
    // Ihre Property ist gelöscht: Der Browser bittet hier, eine andere zu wählen.
    await show(page, [{ name: "Plain", type: "board", groupBy: { propertyID: "gone" } }], five);
    const now = (await list(page))!;
    expect(now.notes![0]!.title).toBe("This board has no columns yet");
    expect(now.create).toBeUndefined();
    expect(now.layout).toBeUndefined();
    const offers = now.sections[0]!.rows;
    expect(offers.map((r) => r.title)).toEqual(expect.arrayContaining(["Stage", "Team"]));
    await act(page, "list", "tap", offers.find((r) => r.title === "Stage")!.id);
    await expect.poll(async () => (await list(page))!.layout).toBe("board");
    expect((await list(page))!.sections.map((s) => s.title)).toEqual(["To do", "Doing", "Done"]);
    expect((await list(page))!.notes).toBeUndefined();
  });

  test("„Show as table“ steht in Spalten: Zellen, Gruppen, Kästchen, Summe, und zurück", async ({ page }) => {
    const id = await show(page, [{ name: "All", type: "table", groupBy: { propertyID: "tm" }, calculations: { eu: "sum" } }],
      [{ text: "Van", values: { st: status("do"), tm: team("de"), tg: value("multiSelect", ["a", "b"]), eu: value("number", 480) } }, { text: "Lamps", values: { tm: team("co"), eu: value("number", 20) } }]);
    expect((await list(page))!.layout).toBeUndefined();
    await act(page, "list", "tool", "table");
    await expect.poll(async () => (await list(page))!.layout).toBe("table");
    const now = (await list(page))!, at = (label: string) => now.columns!.findIndex((c) => c.label === label) - 1;
    expect(now.columns!.map((c) => c.label)).toEqual(["Name", "Stage", "Team", "Tags", "Price", "Paid"]);
    expect(now.columns!.find((c) => c.label === "Price")).toMatchObject({ end: true, foot: { label: "Sum" } });
    expect(now.tools.find((t) => t.id === "table")!.label).toBe("Show as list");
    const van = now.sections.find((s) => s.title === "Design")!.rows[0]!;
    expect(van.title).toBe("Van");
    expect(van.cells![at("Stage")]).toEqual({ text: "Doing", state: "running" });
    expect(van.cells![at("Tags")]!.pills!.map((p) => p.label)).toEqual(["Van", "Boxes"]);
    expect(van.cells![at("Paid")]).toEqual({ on: false, check: true });
    await expect(page.locator("[role=grid]")).toHaveCount(0);
    await expect.poll(async () => (await bars(page))?.screen).toBe("list:" + id);

    await act(page, "list", "cell", van.id, "pd", true);
    await expect.poll(async () => (await list(page))!.sections.find((s) => s.title === "Design")!.rows[0]!.cells![at("Paid")]!.on).toBe(true);
    // Nur Kästchen: alles andere ändert sich auf der Seite der Zeile.
    await act(page, "list", "cell", van.id, "eu", true);
    await act(page, "list", "add", "Chairs", now.sections.find((s) => s.title === "Code")!.id);
    await expect.poll(async () => (await list(page))!.sections.find((s) => s.title === "Code")!.rows.map((r) => r.title)).toEqual(["Lamps", "Chairs"]);
    expect((await list(page))!.sections.find((s) => s.title === "Design")!.rows[0]!.cells![at("Price")]!.text).toContain("480");
    await act(page, "list", "tap", van.id);
    await expect.poll(async () => (await bars(page))?.screen).toBe("page:" + van.id);
    await go(page, "page-" + id);
    await expect.poll(async () => (await bars(page))?.screen).toBe("list:" + id);
    expect((await list(page))!.layout).toBe("table");
    await act(page, "list", "tool", "table");
    await expect.poll(async () => (await list(page))!.layout).toBeUndefined();
  });

  test("Eine Zeile mit GitHub-Issue ist eine Seite von iOS: Stand, Labels, Pull Request", async ({ page }) => {
    const row = await openIssue(page), issue = (await part(page, "github")) as unknown as Github;
    expect(issue.rows[0]).toMatchObject({ title: "studio/site #131", detail: "Issue", end: "Open", lead: { state: "open" }, link: "https://github.com/studio/site/issues/131" });
    expect(issue.rows[1]).toMatchObject({ title: "Fix the export", detail: "#140 open · checks failing", lead: { state: "failed" }, link: "https://github.com/studio/site/pull/140" });
    expect(issue.labels).toEqual(["bug", "ui"]);
    // Ohne Server lässt sich von hier nichts ändern, dann steht auch kein Menü da.
    expect(issue.tools).toEqual([]);
    await expect(page.getByTestId("task-github")).toHaveCount(0);
    await expect.poll(async () => (await part(page, "fields"))?.["page"]).toBe(row);
  });

  test("Ein Kalender ohne Datum bleibt Sache des Webs, ganz und nicht halb", async ({ page }) => {
    const id = await seed(page, [{ name: "Days", type: "calendar" }], five);
    await go(page, "page-" + id);
    await expect(page.locator(".dbui-root")).toBeVisible();
    expect((await bars(page))?.screen).toBeUndefined();
  });
});

test("Issue: was der Server erlaubt, steht im Menü; kommentiert wird im Blatt von iOS", async ({ playwright, browserName, baseURL }, info) => {
  test.setTimeout(120_000);
  // Ein echter Server von Based; nur seine Antworten zu GitHub stehen hier.
  const port = 20_000 + Number(process.env.BASED_E2E_PORT ?? 4173) + 2100 + (browserName === "webkit" ? 100 : 0), url = `http://127.0.0.1:${port}`, dir = mkdtempSync(join(tmpdir(), "based-e2e-lanes-"));
  const server = spawn("pnpm", ["exec", "tsx", "src/main.ts", "--db", join(dir, "based.sqlite"), "--port", String(port), "--host", "127.0.0.1", "--public-url", new URL(baseURL!).origin], {
    cwd: fileURLToPath(new URL("../../server", import.meta.url)), env: { ...process.env, BASED_TOKEN: "e2e-lanes-token-0123456789abcdef", BASED_LOG_LEVEL: "warning" }, stdio: ["ignore", "ignore", "inherit"], detached: true,
  });
  try {
    await expect.poll(() => fetch(url + "/health").then((r) => r.ok, () => false), { timeout: 30_000 }).toBe(true);
    // Der Server wird in einem Fenster eingetragen und im nächsten gebraucht. WebKit behält den Tresor dazwischen nur mit
    // einem eigenen Profil; ohne Service Worker beantwortet immer dieser Test die Anfragen zu GitHub.
    const context = await playwright[browserName].launchPersistentContext(info.outputPath("profile"), { baseURL: baseURL!, viewport: { width: 402, height: 874 }, hasTouch: true, serviceWorkers: "block" });
    try { await commentOnIssue(context.pages()[0] ?? await context.newPage(), context, url); } finally { await context.close(); }
  } finally {
    if (server.exitCode === null) await new Promise<void>((r) => { server.once("exit", () => r()); try { process.kill(-server.pid!, "SIGTERM"); } catch { server.kill(); } setTimeout(r, 5000); });
    rmSync(dir, { recursive: true, force: true });
  }
});

async function commentOnIssue(page: Page, context: BrowserContext, url: string) {
  const posted: unknown[] = [];
  await context.route(url + "/github/**", async (route) => {
    const headers = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" }, request = route.request();
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers: { ...headers, "access-control-allow-headers": "authorization, content-type" } });
    if (request.method() === "POST") { posted.push(request.postDataJSON()); return route.fulfill({ headers, json: { commentID: 1 } }); }
    return route.fulfill({ headers, json: { taskID: "issue-131", repo: "studio/site", number: 131, title: "Export does nothing", state: "open", revision: "1", closeOnDone: true, write: true, labels: ["bug", "ui"] } });
  });
  // Den Server trägt man am Desktop ein; das Fenster der App teilt sich den Speicher mit ihm.
  const desk = await context.newPage();
  await desk.setViewportSize({ width: 1280, height: 820 });
  await desk.goto("/#prefs-sync");
  await desk.getByLabel("Server URL").fill(url);
  await desk.getByLabel("Token").fill("e2e-lanes-token-0123456789abcdef");
  await desk.getByRole("button", { name: "Connect", exact: true }).click();
  await expect(desk.getByTestId("sync-status")).toHaveAttribute("data-sync", "synced", { timeout: 20_000 });
  await desk.close();

  await openShell(page);
  await openIssue(page);
  const issue = async () => (await part(page, "github")) as unknown as Github;
  await expect.poll(async () => (await issue()).tools.map((t) => t.label)).toEqual(["Comment…", "Set labels…", "Close issue…"]);
  expect(await part(page, "form")).toBeFalsy();
  await act(page, "github", "tool", "comment");
  const form = async () => (await part(page, "form")) as unknown as { title: string; save?: { label: string }; sections: { items: { id: string; kind: string }[] }[] } | null;
  await expect.poll(async () => (await form())?.title).toBe("Comment on GitHub");
  // Das Blatt kommt von iOS, die Seite dahinter bleibt stehen.
  expect((await bars(page))?.covered).toBe(false);
  const box = (await form())!.sections.flatMap((s) => s.items).find((i) => /text|line|area|field/.test(i.kind))!;
  await act(page, "form", "set", box.id, "Fixed in the next release.");
  await act(page, "form", "save");
  await expect.poll(async () => (await issue()).note).toBe("Comment posted on GitHub.");
  expect(posted).toHaveLength(1);
  expect(JSON.stringify(posted[0])).toContain("Fixed in the next release.");
  await expect.poll(form).toBeNull();
}

test("Ohne Hülle zeichnet das Web Bahnen und Tabelle wie bisher", async ({ page }) => {
  await page.goto("/#home");
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "", { timeout: 30000 });
  const id = await seed(page, [LANES], five);
  await go(page, "page-" + id);
  await expect(page.locator(".dbui-lane")).toHaveCount(3);
  await expect(page.locator(".dbui-lane").filter({ hasText: "Login" }).locator(".dbui-card")).toHaveCount(2);
});
