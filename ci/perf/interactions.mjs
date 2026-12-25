// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Bedienung messen (25.12.2026): Tippen, Rollen, Datenbank, Wechsel zwischen Bereichen, ⌘K – an einem Workspace mit
// 5 000 Seiten, einer Seite mit 2 000 Blöcken, einer Datenbank mit 10 000 Zeilen und 500 Aufgaben (alles erfunden).
//   BASED_AI_DEFAULT=on BASED_PAGE_TREE_DEFAULT=on pnpm --filter @based/web exec vite build --minify false
//   node ci/perf/interactions.mjs [--only typing,scroll,database,areas,lists,search,menus] [--out datei.json] [--port 4192]
//                                 [--dist ordner] [--profile "Teil des Namens"] [--runs 1]
// Je Handlung: `wait` = Eingabe bis zur letzten Änderung im Fenster (ms, Wanduhr), `cpu` = Rechenzeit des Hauptthreads
// (Thread-Uhr, unter Last vergleichbar; `script`/`style`/`layout` davon), `long` = längste Aufgabe. Bei mehreren
// Eingaben (`n`) gelten cpu/script/style/layout je Eingabe. `--profile` schreibt zu passenden Handlungen ein CPU-Profil
// (perf-<name>.cpuprofile) und nennt die teuersten Funktionen.
import { spawn } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const web = new URL("../../apps/web/", import.meta.url).pathname;
const { chromium } = createRequire(web + "package.json")("@playwright/test");
const arg = (n, d) => { const i = process.argv.indexOf("--" + n); return i > 0 ? process.argv[i + 1] : d; };
const PORT = Number(arg("port", 4192)), DIST = resolve(arg("dist", web + "dist")), RUNS = Number(arg("runs", 1)), PROFILE = arg("profile");
const ONLY = arg("only")?.split(",");
const base = `http://localhost:${PORT}`;
const exe = process.env.BASED_PERF_CHROME ?? (existsSync("/opt/pw-browsers/chromium") ? "/opt/pw-browsers/chromium" : undefined);
const results = {};

const srv = spawn("pnpm", ["exec", "vite", "preview", "--port", String(PORT), "--strictPort", "--outDir", DIST], { cwd: web, stdio: "ignore", detached: true });
const stop = () => { try { process.kill(-srv.pid); } catch { /* schon weg */ } };
process.on("exit", stop);
for (let i = 0; i < 80; i++) { try { await fetch(base); break; } catch { await new Promise((ok) => setTimeout(ok, 250)); } }

const INIT = () => {
  const w = globalThis;
  localStorage.setItem("based.welcomeDone", "true");
  w.__m = { long: [], t0: 0, last: 0 };
  new PerformanceObserver((l) => { for (const e of l.getEntries()) w.__m.long.push(e.duration); }).observe({ type: "longtask" });
  const start = () => { if (!w.__m.t0) w.__m.t0 = performance.now(); };
  for (const t of ["keydown", "pointerdown", "wheel", "hashchange"]) w.addEventListener(t, start, { capture: true, passive: true });
  new MutationObserver(() => { w.__m.last = performance.now(); }).observe(document, { subtree: true, childList: true, characterData: true, attributes: true });
};

async function open(dir) {
  const ctx = await chromium.launchPersistentContext(dir, { baseURL: base, viewport: { width: 1440, height: 900 }, ...(exe ? { executablePath: exe } : {}) });
  await ctx.addInitScript(INIT);
  const page = ctx.pages()[0] ?? (await ctx.newPage());
  await page.goto("/");
  await page.waitForSelector('[data-testid="based-root"][data-ready]', { timeout: 60_000 });
  return { ctx, page };
}

/** Beispieldaten einmal anlegen; jede Messung läuft auf einer Kopie des Profils. */
async function seed() {
  const dir = join(tmpdir(), `based-interactions-${PORT}`);
  if (existsSync(join(dir, "ready.json"))) return dir;
  rmSync(dir, { recursive: true, force: true });
  const { ctx, page } = await open(dir);
  const ids = await page.evaluate(async () => {
    const c = globalThis.__based.client;
    const now = Date.now() / 1000 - 978307200, day = 86400, key = (i) => "a" + String(i).padStart(5, "0");
    const block = (parent, i, x) => ({ kind: "block", data: { id: crypto.randomUUID().toUpperCase(), parent, sk: key(i), createdAt: now, updatedAt: now, ...x } });
    const words = "Based keeps the notes of the garden club together with the list of tools and seeds".split(" ");
    const line = (i, n = 14) => Array.from({ length: n }, (_, k) => words[(i * 7 + k * 3) % words.length]).join(" ") + ` ${i}`;
    await c.command({ op: "seed", count: 5000 });
    const make = async (title, n, text) => {
      const id = await c.command({ op: "createPage", title });
      const p = await c.openPage(id);
      p.store.transact("Seed", (tx) => { for (let i = 0; i < n; i++) tx.put(block("b:" + id, i, { type: i % 12 === 0 ? "heading2" : i % 4 === 0 ? "bulletedList" : i % 9 === 0 ? "todo" : "text", text: text(i) })); });
      await c.settled(); p.close?.();
      return id;
    };
    const page300 = await make("Perf 300", 300, (i) => line(i));
    const page2000 = await make("Perf 2000", 2000, (i) => line(i, 8 + (i % 5) * 9));
    const longText = await make("Perf long text", 12, (i) => line(i, i === 5 ? 900 : 20));
    const fill = async (blockID, rows, values) => {
      const p = await c.openPage(blockID);
      const db = p.store.databases.get(p.store.blocks.get(blockID).props.databaseID);
      p.store.transact("Fill", (tx) => { for (let i = 0; i < rows; i++) tx.put(block("d:" + db.id, i, { type: "page", text: line(i, 5), values: values(db, i) })); });
      await c.settled(); p.close?.();
    };
    const opt = (p, i) => p?.options?.length ? p.options[i % p.options.length].id : undefined;
    const by = (db, type) => db.properties.find((p) => p.type === type);
    const { blockID: tasks } = await c.command({ op: "ensureTasks" });
    await fill(tasks, 500, (db, i) => ({ [by(db, "status").id]: { status: { _0: opt(by(db, "status"), i) } }, [by(db, "date").id]: { date: { _0: { start: now + ((i % 60) - 30) * day, includeTime: false } } } }));
    const database = await c.command({ op: "createDatabase", title: "Perf database", rows: 0 });
    const p = await c.openPage(database);
    const db = p.store.databases.get(p.store.blocks.get(database).props.databaseID);
    const group = (id, name, color, o) => ({ id, name, color, optionIDs: [o] });
    p.store.transact("Fields", (tx) => tx.put({ kind: "database", data: { ...db, properties: [
      { id: "title", name: "Name", type: "title" },
      { id: "status", name: "Status", type: "status", options: [{ id: "idea", name: "Idea", color: "gray" }, { id: "draft", name: "Drafting", color: "blue" }, { id: "out", name: "Published", color: "green" }], statusGroups: [group("g1", "To-do", "gray", "idea"), group("g2", "In progress", "blue", "draft"), group("g3", "Complete", "green", "out")] },
      { id: "kind", name: "Kind", type: "select", options: ["Seeds", "Tools", "People", "Weather"].map((name, i) => ({ id: "k" + i, name, color: ["red", "orange", "purple", "pink"][i] })) },
      { id: "tags", name: "Tags", type: "multiSelect", options: ["spring", "summer", "autumn", "winter", "night"].map((name, i) => ({ id: "t" + i, name, color: ["red", "orange", "purple", "pink", "blue"][i] })) },
      { id: "due", name: "Due", type: "date" }, { id: "words", name: "Words", type: "number" }, { id: "ok", name: "Checked", type: "checkbox" }, { id: "note", name: "Note", type: "text" },
    ] } }));
    await c.settled(); p.close?.();
    await fill(database, 10000, (_db, i) => ({
      status: { status: { _0: ["idea", "draft", "out"][i % 3] } }, kind: { select: { _0: "k" + (i % 4) } }, tags: { multiSelect: { _0: ["t" + (i % 5), "t" + ((i + 2) % 5)] } },
      due: { date: { _0: { start: now + ((i % 400) - 200) * day, includeTime: false } } }, words: { number: { _0: (i * 37) % 5000 } }, ok: { checkbox: { _0: i % 2 === 0 } }, note: { text: { _0: line(i, 6) } },
    }));
    return { page300, page2000, longText, tasks, database };
  });
  await page.waitForTimeout(1500);
  await ctx.close();
  writeFileSync(join(dir, "ready.json"), JSON.stringify(ids));
  return dir;
}

/** Teuerste Funktionen eines CPU-Profils: eigene Zeit und Zeit samt Aufrufen. */
function top(profile, n = 22) {
  const node = new Map(profile.nodes.map((x) => [x.id, x])), parent = new Map(), self = new Map();
  for (const x of profile.nodes) for (const c of x.children ?? []) parent.set(c, x.id);
  profile.samples.forEach((id, i) => self.set(id, (self.get(id) ?? 0) + (profile.timeDeltas[i] ?? 0) / 1000));
  const own = new Map(), all = new Map();
  const label = (x) => { const f = x.callFrame; return `${f.functionName || "(anonymous)"} ${f.url.split("/").pop()}:${f.lineNumber + 1}`; };
  for (const [id, ms] of self) {
    const l = label(node.get(id));
    own.set(l, (own.get(l) ?? 0) + ms);
    const seen = new Set();
    for (let k = id; k !== undefined; k = parent.get(k)) { const q = label(node.get(k)); if (!seen.has(q)) { seen.add(q); all.set(q, (all.get(q) ?? 0) + ms); } }
  }
  const list = (m) => [...m].filter(([l]) => !/^\((root|idle|program)\)/.test(l)).sort((a, b) => b[1] - a[1]).slice(0, n).map(([l, ms]) => `   ${ms.toFixed(1).padStart(8)} ms  ${l}`).join("\n");
  return `  eigene Zeit\n${list(own)}\n  samt Aufrufen\n${list(all)}`;
}

const profileDir = await seed();
const ids = JSON.parse((await import("node:fs")).readFileSync(join(profileDir, "ready.json"), "utf8"));

async function session(fn) {
  const dir = mkdtempSync(join(tmpdir(), "based-inter-"));
  cpSync(profileDir, dir, { recursive: true });
  const { ctx, page } = await open(dir);
  const cdp = await ctx.newCDPSession(page);
  await cdp.send("Performance.enable", { timeDomain: "threadTicks" });
  const metrics = async () => Object.fromEntries((await cdp.send("Performance.getMetrics")).metrics.map((x) => [x.name, x.value]));
  const settle = (quiet = 250, limit = 20_000) => page.evaluate(([q, max]) => new Promise((ok) => {
    const from = performance.now();
    const look = () => { const now = performance.now(), m = globalThis.__m; if (now - Math.max(m.last, from) > q || now - from > max) ok(); else setTimeout(look, 25); };
    look();
  }), [quiet, limit]);
  /** Eine Handlung messen: `n` Eingaben in `fn`. */
  const act = async (name, fn, { n = 1, quiet = 250 } = {}) => {
    const wantProfile = PROFILE !== undefined && name.toLowerCase().includes(PROFILE.toLowerCase());
    await settle(200, 5000);
    await page.evaluate(() => Object.assign(globalThis.__m, { long: [], t0: 0, last: 0 }));
    if (wantProfile) { await cdp.send("Profiler.enable"); await cdp.send("Profiler.setSamplingInterval", { interval: 200 }); await cdp.send("Profiler.start"); }
    const a = await metrics();
    await fn();
    await settle(quiet);
    const b = await metrics();
    if (wantProfile) {
      const { profile } = await cdp.send("Profiler.stop");
      writeFileSync(`perf-${name.replace(/[^\w]+/g, "-")}.cpuprofile`, JSON.stringify(profile));
      console.log(`\n== ${name}\n${top(profile)}\n`);
    }
    const m = await page.evaluate(() => globalThis.__m);
    const ms = (k) => Math.round(((b[k] - a[k]) * 10_000) / n) / 10;
    (results[name] ??= []).push({ wait: Math.max(0, Math.round(m.last - (m.t0 || m.last))), cpu: ms("TaskDuration"), script: ms("ScriptDuration"), style: ms("RecalcStyleDuration"), layout: ms("LayoutDuration"), long: Math.round(Math.max(0, ...m.long)), ...(n > 1 ? { n } : {}) });
  };
  const go = (hash) => page.evaluate((h) => { location.hash = h; }, hash);
  try { await settle(800, 8000); await fn({ page, act, go, settle }); } finally { await ctx.close(); rmSync(dir, { recursive: true, force: true }); }
}

const wheel = async (page, steps, dy) => { for (let i = 0; i < steps; i++) { await page.mouse.wheel(0, dy); await page.waitForTimeout(16); } };
const type = (page, text) => page.keyboard.type(text, { delay: 35 });

const groups = {
  typing: ({ page, act, go, settle }) => (async () => {
    const into = async (id, nth) => {
      await go("#page-" + id);
      const f = page.locator("[data-testid=block-editor] [data-editable-id]").nth(nth);
      await f.waitFor({ timeout: 30_000 });
      await settle(400);
      await f.click(); await page.keyboard.press("End");
    };
    await into(ids.page300, 40);
    await act("Tippen, Seite mit 300 Blöcken (je Taste)", () => type(page, " the quick brown fox jumps over the lazy dog"), { n: 44 });
    await into(ids.page2000, 40);
    await act("Tippen, Seite mit 2000 Blöcken (je Taste)", () => type(page, " the quick brown fox jumps over the lazy dog"), { n: 44 });
    await act("Enter, Seite mit 2000 Blöcken (je Taste)", async () => { for (let i = 0; i < 10; i++) await page.keyboard.press("Enter", { delay: 30 }); }, { n: 10 });
    await act("Löschtaste auf leere Blöcke, 2000 Blöcke (je Taste)", async () => { for (let i = 0; i < 10; i++) await page.keyboard.press("Backspace", { delay: 30 }); }, { n: 10 });
    await act("Pfeil nach unten, 2000 Blöcke (je Taste)", async () => { for (let i = 0; i < 20; i++) await page.keyboard.press("ArrowDown", { delay: 20 }); }, { n: 20 });
    await into(ids.longText, 5);
    await act("Tippen im Absatz mit 900 Wörtern (je Taste)", () => type(page, " the quick brown fox jumps over the lazy dog"), { n: 44 });
    await page.getByLabel("Page title").first().click(); await page.keyboard.press("End");
    await act("Tippen im Titel (je Taste)", () => type(page, " and more words"), { n: 15 });
  })(),
  scroll: async ({ page, act, go, settle }) => {
    await act("Seite mit 2000 Blöcken öffnen", () => go("#page-" + ids.page2000), { quiet: 500 });
    await page.mouse.move(800, 500);
    await act("Rollen, Seite mit 2000 Blöcken (je Schritt)", () => wheel(page, 80, 500), { n: 80 });
    await go("#library"); await settle(500);
    await page.mouse.move(800, 500);
    await act("Rollen, Library (je Schritt)", () => wheel(page, 80, 500), { n: 80 });
    const tree = await page.getByRole("tree").first().boundingBox().catch(() => null);
    if (tree) { await page.mouse.move(tree.x + 60, Math.min(700, tree.y + 200)); await act("Rollen, Seitenleiste mit 5000 Seiten (je Schritt)", () => wheel(page, 80, 500), { n: 80 }); }
    await go("#tasks"); await settle(800);
    await page.mouse.move(800, 500);
    await act("Rollen, Tasks (je Schritt)", () => wheel(page, 80, 300), { n: 80 });
  },
  database: async ({ page, act, go, settle }) => {
    await act("Datenbank mit 10 000 Zeilen öffnen", () => go("#page-" + ids.database), { quiet: 500 });
    await page.mouse.move(800, 500);
    await act("Rollen, Tabelle mit 10 000 Zeilen (je Schritt)", () => wheel(page, 80, 500), { n: 80 });
    await page.getByTestId("table-scroll").evaluate((el) => { el.scrollTop = 0; }); await settle(300);
    const grid = page.getByRole("grid").first();
    await grid.locator(".dbui-vrow[data-row-id]").nth(3).locator(".dbui-cell").nth(5).click(); await page.keyboard.press("Escape");
    await act("Pfeiltasten in der Tabelle (je Taste)", async () => { for (let i = 0; i < 20; i++) await page.keyboard.press(i % 4 ? "ArrowDown" : "ArrowRight", { delay: 25 }); }, { n: 20 });
    const title = grid.locator(".dbui-vrow[data-row-id]").nth(4).locator(".dbui-cell.title");
    await title.dblclick(); await page.keyboard.press("End");
    await act("Tippen in einer Zelle (je Taste)", () => type(page, " hello there"), { n: 12 });
    await act("Zelle speichern", () => page.keyboard.press("Enter"));
    await page.keyboard.press("Escape");
    const ck = grid.locator(".dbui-vrow[data-row-id]").nth(6).locator("[role=checkbox], input[type=checkbox]").last();
    if (await ck.count()) await act("Kästchen in einer Zeile umschalten", () => ck.click({ force: true }));
    const view = (layout, extra = {}) => page.evaluate(async ([id, l, x]) => {
      const p = await globalThis.__based.client.openPage(id);
      const db = p.store.databases.get(p.store.blocks.get(id).props.databaseID);
      const v = [...p.store.views.values()].find((q) => q.databaseID === db.id) ?? [...p.store.views.values()][0];
      p.store.transact("View", (tx) => tx.put({ kind: "view", data: { ...v, layout: l, ...x } }));
    }, [ids.database, layout, extra]);
    for (const l of ["board", "gallery", "list", "calendar", "timeline", "table"]) await act(`Ansicht wechseln: ${l}`, () => view(l), { quiet: 500 });
  },
  areas: async ({ page, act, go }) => {
    const areas = ["home", "tasks", "library", "calendar", "customers", "calls", "drive", "mail", "team", "notifications", "chat", "graph", "prefs", "page-" + ids.page300];
    for (const round of ["erstes Mal", "wieder"]) for (const a of areas) await act(`Wechsel zu ${a.startsWith("page-") ? "Seite mit 300 Blöcken" : a}, ${round}`, () => go("#" + a), { quiet: 400 });
  },
  // Viele Läufe (200) und viele Meldungen (500): in der Kopie dieser Sitzung angelegt, das Beispielprofil bleibt, wie es ist.
  lists: async ({ page, act, go, settle }) => {
    const runs = (from, to) => page.evaluate(async ([a, b]) => {
      const c = globalThis.__based.client, now = Date.now() / 1000 - 978307200;
      for (let i = a; i < b; i++) {
        const run = await c.agents({ op: "createRun", data: { kind: "subagent", status: "running", agentID: "00000000-0000-4000-8000-0000000a6e17", title: `Sort the seeds of bed ${i}`, instructions: `Sort the seeds of bed ${i}`, startedAt: now - i * 600 } });
        const status = ["done", "failed", "done", "needsYou"][i % 4];
        await c.agents({ op: "updateRun", id: run.id, patch: { status, ...(status === "needsYou" ? { approval: { callID: "c" + i, name: "trash_page", arguments: { id: run.id } } } : { result: status === "done" ? "Done. Three pages changed." : "The model did not answer." }) } });
      }
      await c.agents({ op: "inboxSync" }); await c.settled();
    }, [from, to]);
    await runs(0, 200); await settle(800, 20_000);
    await act("Wechsel zu Runs mit 200 Läufen", () => go("#team-runs"), { quiet: 500 });
    await act("Wechsel zu team mit 200 Läufen", () => go("#team"), { quiet: 500 });
    await go("#library"); await runs(200, 500); await settle(800, 20_000);
    await act("Wechsel zu notifications mit 500 Meldungen", () => go("#notifications"), { quiet: 500 });
    await act("J in notifications mit 500 Meldungen (je Taste)", async () => { for (let i = 0; i < 20; i++) await page.keyboard.press("j", { delay: 30 }); }, { n: 20 });
    const list = await page.getByTestId("notifications-list").boundingBox();
    await page.mouse.move(list.x + 80, list.y + 200);
    await act("Rollen, notifications mit 500 Meldungen (je Schritt)", () => wheel(page, 80, 300), { n: 80 });
    await act("Wechsel zu home mit 500 Meldungen", () => go("#home"), { quiet: 500 });
    await act("Wechsel zu tasks mit 500 Läufen", () => go("#tasks"), { quiet: 500 });
  },
  search: async ({ page, act }) => {
    const box = page.getByRole("combobox", { name: "Search pages" });
    await act("⌘K öffnen, erstes Mal", async () => { await page.keyboard.press("ControlOrMeta+k"); await box.waitFor(); }, { quiet: 400 });
    await page.keyboard.press("Escape"); await box.waitFor({ state: "detached" });
    await act("⌘K öffnen", async () => { await page.keyboard.press("ControlOrMeta+k"); await box.waitFor(); }, { quiet: 400 });
    await act("⌘K tippen (je Taste)", () => page.keyboard.type("garden club", { delay: 80 }), { n: 11, quiet: 500 });
    await act("⌘K ein Buchstabe mehr", () => page.keyboard.type("s"), { quiet: 500 });
    await act("⌘K Pfeiltasten (je Taste)", async () => { for (let i = 0; i < 10; i++) await page.keyboard.press("ArrowDown", { delay: 20 }); }, { n: 10 });
    await act("⌘K schließen", () => page.keyboard.press("Escape"));
  },
  // Alles, was sich über eine lange Seite legt (2000 Blöcke im Hintergrund): ⌘K, Menüs, Dialoge, ⌘F, Tastenkappen
  menus: async ({ page, act, go, settle }) => {
    const box = page.getByRole("combobox", { name: "Search pages" });
    await go("#page-" + ids.page2000);
    const field = page.locator("[data-testid=block-editor] [data-editable-id]").nth(41);
    await field.waitFor({ timeout: 30_000 });
    await settle(600);
    const esc = async (locator) => { await page.keyboard.press("Escape"); await locator.waitFor({ state: "detached" }); };
    await page.keyboard.press("ControlOrMeta+k"); await box.waitFor(); await settle(400); await esc(box);
    await act("Lange Seite: ⌘K öffnen", async () => { await page.keyboard.press("ControlOrMeta+k"); await box.waitFor(); }, { quiet: 400 });
    await act("Lange Seite: ⌘K tippen (je Taste)", () => page.keyboard.type("garden", { delay: 80 }), { n: 6, quiet: 500 });
    await act("Lange Seite: ⌘K Pfeiltasten (je Taste)", async () => { for (let i = 0; i < 10; i++) await page.keyboard.press("ArrowDown", { delay: 20 }); }, { n: 10 });
    await act("Lange Seite: ⌘K schließen", () => page.keyboard.press("Escape"));
    await field.click(); await page.keyboard.press("End"); await page.keyboard.press("Enter");
    const slash = page.getByTestId("slash-menu");
    await act("Lange Seite: Slash-Menü öffnen", async () => { await page.keyboard.type("/"); await slash.waitFor(); });
    await act("Lange Seite: Slash-Menü tippen (je Taste)", () => page.keyboard.type("head", { delay: 60 }), { n: 4 });
    for (let i = 0; i < 4; i++) await page.keyboard.press("Backspace");
    await act("Lange Seite: Slash-Menü Pfeiltasten (je Taste)", async () => { for (let i = 0; i < 10; i++) await page.keyboard.press("ArrowDown", { delay: 20 }); }, { n: 10 });
    await act("Lange Seite: Slash-Menü schließen", () => esc(slash));
    await page.keyboard.press("Backspace");
    await act("Lange Seite: @-Menü öffnen", () => page.keyboard.type("@"), { quiet: 500 });
    await act("Lange Seite: @-Menü tippen (je Taste)", () => page.keyboard.type("gard", { delay: 80 }), { n: 4, quiet: 500 });
    await act("Lange Seite: @-Menü schließen", () => page.keyboard.press("Escape"));
    for (let i = 0; i < 5; i++) await page.keyboard.press("Backspace");
    const block = field.locator("xpath=ancestor::*[contains(concat(' ', @class, ' '), ' bx2-block ')][1]");
    await block.hover();
    const menu = page.getByTestId("block-menu");
    await act("Lange Seite: Blockmenü öffnen", async () => { await block.locator(".bx2-grip").first().click(); await menu.waitFor(); });
    await act("Lange Seite: Blockmenü Pfeiltasten (je Taste)", async () => { for (let i = 0; i < 10; i++) await page.keyboard.press("ArrowDown", { delay: 20 }); }, { n: 10 });
    await act("Lange Seite: Blockmenü schließen", () => esc(menu));
    const more = page.getByRole("button", { name: "Page menu" });
    await act("Lange Seite: Seitenmenü öffnen", async () => { await more.click(); await page.getByRole("menuitem").first().waitFor(); });
    await act("Lange Seite: Seitenmenü schließen", () => page.keyboard.press("Escape"));
    const palette = page.getByTestId("new-palette");
    await act("Lange Seite: „New“ öffnen", async () => { await page.keyboard.press("ControlOrMeta+n"); await palette.waitFor(); });
    await act("Lange Seite: „New“ Pfeiltasten (je Taste)", async () => { for (let i = 0; i < 6; i++) await page.keyboard.press("ArrowDown", { delay: 20 }); }, { n: 6 });
    await act("Lange Seite: „New“ schließen", () => esc(palette));
    const dialog = page.getByRole("dialog", { name: "Keyboard shortcuts" });
    await act("Lange Seite: Dialog öffnen", async () => { await page.keyboard.press("ControlOrMeta+Shift+Slash"); await dialog.waitFor(); });
    await act("Lange Seite: Dialog schließen", () => page.keyboard.press("Escape"));
    const find = page.getByTestId("find-bar");
    await act("Lange Seite: ⌘F öffnen", async () => { await page.keyboard.press("ControlOrMeta+f"); await find.waitFor(); });
    await act("Lange Seite: ⌘F tippen (je Taste)", () => page.keyboard.type("garden", { delay: 60 }), { n: 6, quiet: 500 });
    await act("Lange Seite: ⌘F weiter (je Taste)", async () => { for (let i = 0; i < 6; i++) await page.keyboard.press("Enter", { delay: 30 }); }, { n: 6 });
    await act("Lange Seite: ⌘F schließen", () => esc(find));
    await act("Lange Seite: ⌘ halten und loslassen", async () => { await page.keyboard.down("Control"); await page.waitForFunction(() => globalThis.document.documentElement.hasAttribute("data-show-keys")); await page.waitForTimeout(150); await page.keyboard.up("Control"); });
    const row = page.getByRole("treeitem");
    const spots = []; for (let i = 0; i < Math.min(12, await row.count()); i++) { const b = await row.nth(i).boundingBox(); if (b) spots.push(b); }
    if (spots.length) await act("Lange Seite: Zeiger über Zeilen der Seitenleiste (je Zeile)", async () => { for (const b of spots) { await page.mouse.move(b.x + 40, b.y + b.height / 2); await page.waitForTimeout(30); } }, { n: spots.length });
  },
};

for (let r = 0; r < RUNS; r++) for (const [name, fn] of Object.entries(groups)) {
  if (ONLY && !ONLY.includes(name)) continue;
  try { await session(fn); } catch (e) { console.error(`${name}: ${String(e.message).split("\n").slice(0, 3).join(" ")}`); process.exitCode = 1; }
}
stop();
const best = Object.fromEntries(Object.entries(results).map(([k, v]) => [k, v.reduce((a, b) => (b.cpu < a.cpu ? b : a))]));
if (arg("out")) writeFileSync(arg("out"), JSON.stringify(best, null, 1));
const col = (v, w = 8) => String(v).padStart(w);
console.log("Handlung".padEnd(58) + ["wait", "cpu", "script", "style", "layout", "long"].map((x) => col(x)).join(""));
for (const [k, v] of Object.entries(best)) console.log(k.padEnd(58) + [v.wait, v.cpu, v.script, v.style, v.layout, v.long].map((x) => col(x)).join(""));
process.exit();
