// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Bedienung messen (25.12.2026): Tippen, Rollen, Datenbank, Wechsel zwischen Bereichen, ⌘K – an einem Workspace mit
// 5 000 Seiten, einer Seite mit 2 000 Blöcken, einer Datenbank mit 10 000 Zeilen und 500 Aufgaben (alles erfunden).
//   BASED_AI_DEFAULT=on BASED_PAGE_TREE_DEFAULT=on pnpm --filter @based/web exec vite build --minify false
//   node ci/perf/interactions.mjs [--only typing,scroll,database,areas,lists,search,menus,content,database100k] [--out datei.json] [--port 4192]
//                                 [--dist ordner] [--profile "Teil des Namens"] [--runs 1]
// Je Handlung: `wait` = Eingabe bis zur letzten Änderung im Fenster (ms, Wanduhr), `cpu` = Rechenzeit des Hauptthreads
// (Thread-Uhr, unter Last vergleichbar; `script`/`style`/`layout` davon), `long` = längste Aufgabe. Bei mehreren
// Eingaben (`n`) gelten cpu/script/style/layout je Eingabe. `--profile` schreibt zu passenden Handlungen ein CPU-Profil
// (perf-<name>.cpuprofile) und nennt die teuersten Funktionen.
// `content` (Chat mit 200 Nachrichten, Mail mit 2 000 Unterhaltungen, Kalender mit 1 000 Terminen) legt seine Daten in
// der eigenen Kopie des Profils an; `--part chat|mail|calendar` misst nur einen Teil.
// `database100k` (100 000 Zeilen, eigenes Beispielprofil) läuft nur, wenn es in --only steht.
import { spawn } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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
  new globalThis.MutationObserver(() => { w.__m.last = performance.now(); }).observe(globalThis.document, { subtree: true, childList: true, characterData: true, attributes: true });
};

async function open(dir) {
  const ctx = await chromium.launchPersistentContext(dir, { baseURL: base, viewport: { width: 1440, height: 900 }, ...(exe ? { executablePath: exe } : {}) });
  await ctx.addInitScript(INIT);
  const page = ctx.pages()[0] ?? (await ctx.newPage());
  await page.goto("/");
  await page.waitForSelector('[data-testid="based-root"][data-ready]', { timeout: 60_000 });
  return { ctx, page };
}

/** Beispieldaten einmal anlegen; jede Messung läuft auf einer Kopie des Profils. `big`: nur die große Datenbank. */
async function seed(big = false) {
  const dir = join(tmpdir(), `based-interactions-${PORT}${big ? "-100k" : ""}`);
  if (existsSync(join(dir, "ready.json"))) return dir;
  rmSync(dir, { recursive: true, force: true });
  const { ctx, page } = await open(dir);
  const ids = await page.evaluate(async (big) => {
    const c = globalThis.__based.client;
    const now = Date.now() / 1000 - 978307200, day = 86400, key = (i) => "a" + String(i).padStart(5, "0");
    const block = (parent, i, x) => ({ kind: "block", data: { id: crypto.randomUUID().toUpperCase(), parent, sk: key(i), createdAt: now, updatedAt: now, ...x } });
    const words = "Based keeps the notes of the garden club together with the list of tools and seeds".split(" ");
    const line = (i, n = 14) => Array.from({ length: n }, (_, k) => words[(i * 7 + k * 3) % words.length]).join(" ") + ` ${i}`;
    if (!big) await c.command({ op: "seed", count: 5000 });
    const make = async (title, n, text) => {
      const id = await c.command({ op: "createPage", title });
      const p = await c.openPage(id);
      p.store.transact("Seed", (tx) => { for (let i = 0; i < n; i++) tx.put(block("b:" + id, i, { type: i % 12 === 0 ? "heading2" : i % 4 === 0 ? "bulletedList" : i % 9 === 0 ? "todo" : "text", text: text(i) })); });
      await c.settled(); p.close?.();
      return id;
    };
    const page300 = big ? "" : await make("Perf 300", 300, (i) => line(i));
    const page2000 = big ? "" : await make("Perf 2000", 2000, (i) => line(i, 8 + (i % 5) * 9));
    const longText = big ? "" : await make("Perf long text", 12, (i) => line(i, i === 5 ? 900 : 20));
    const fill = async (blockID, rows, values) => {
      const p = await c.openPage(blockID);
      const db = p.store.databases.get(p.store.blocks.get(blockID).props.databaseID);
      p.store.transact("Fill", (tx) => { for (let i = 0; i < rows; i++) tx.put(block("d:" + db.id, i, { type: "page", text: line(i, 5), values: values(db, i) })); });
      await c.settled(); p.close?.();
    };
    const opt = (p, i) => p?.options?.length ? p.options[i % p.options.length].id : undefined;
    const by = (db, type) => db.properties.find((p) => p.type === type);
    const { blockID: tasks } = big ? { blockID: "" } : await c.command({ op: "ensureTasks" });
    if (!big) await fill(tasks, 500, (db, i) => ({ [by(db, "status").id]: { status: { _0: opt(by(db, "status"), i) } }, [by(db, "date").id]: { date: { _0: { start: now + ((i % 60) - 30) * day, includeTime: false } } } }));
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
    await fill(database, big ? 100_000 : 10_000, (_db, i) => ({
      status: { status: { _0: ["idea", "draft", "out"][i % 3] } }, kind: { select: { _0: "k" + (i % 4) } }, tags: { multiSelect: { _0: ["t" + (i % 5), "t" + ((i + 2) % 5)] } },
      due: { date: { _0: { start: now + ((i % 400) - 200) * day, includeTime: false } } }, words: { number: { _0: (i * 37) % 5000 } }, ok: { checkbox: { _0: i % 2 === 0 } }, note: { text: { _0: line(i, 6) } },
    }));
    return { page300, page2000, longText, tasks, database };
  }, big);
  await page.waitForTimeout(big ? 8000 : 1500);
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
const ids = JSON.parse(readFileSync(join(profileDir, "ready.json"), "utf8"));

async function session(fn, profileDir) {
  const dir = mkdtempSync(join(tmpdir(), "based-inter-"));
  cpSync(profileDir, dir, { recursive: true });
  // Der Zwischenspeicher des Service Workers gehört zum Bau, mit dem die Daten angelegt wurden: er lieferte sonst alte
  // Dateien, wenn ein anderer Bau (`--dist`) gleich benannte enthält.
  for (const cache of ["Service Worker", "Cache", "Code Cache"]) rmSync(join(dir, "Default", cache), { recursive: true, force: true });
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
  const go = (hash) => page.evaluate((h) => { globalThis.location.hash = h; }, hash);
  try { await settle(800, 8000); await fn({ page, act, go, settle }); } finally { await ctx.close(); rmSync(dir, { recursive: true, force: true }); }
}

const wheel = async (page, steps, dy) => { for (let i = 0; i < steps; i++) { await page.mouse.wheel(0, dy); await page.waitForTimeout(16); } };
const type = (page, text) => page.keyboard.type(text, { delay: 35 });

// MARK: Chat, Mail und Kalender mit vielen Daten

const PART = arg("part");
const parts = {
  chat: async ({ page, act, go, settle }) => {
    const chat = await page.evaluate(async () => {
      const c = globalThis.__based.client;
      const words = "Based keeps the notes of the garden club together with the list of tools and seeds".split(" ");
      const line = (i, n) => Array.from({ length: n }, (_, k) => words[(i * 7 + k * 3) % words.length]).join(" ");
      const answer = (i) => [`## Part ${i}`, line(i, 40) + ` with **${line(i, 2)}** and \`code ${i}\`.`, [0, 1, 2, 3].map((k) => `- ${line(i + k, 9)}`).join("\n"),
        ...(i % 5 === 0 ? ["| Tool | Count |\n| --- | --- |\n" + [1, 2, 3].map((k) => `| ${line(k, 2)} | ${k * i} |`).join("\n")] : []),
        ...(i % 4 === 0 ? ["```ts\n" + Array.from({ length: 12 }, (_, k) => `const value${k} = plant(${i}, "${line(k, 3)}");`).join("\n") + "\n```"] : []), line(i + 3, 30) + "."].join("\n\n");
      const info = await c.chatCreate("Perf chat");
      const events = [];
      for (let i = 0; i < 100; i++) events.push({ type: "userMessage", text: `${line(i, 12)}?`, at: Date.now() - (100 - i) * 60_000 }, { type: "started", model: "scripted" }, { type: "text", text: answer(i) }, { type: "usage", inputTokens: 900, outputTokens: 300 }, { type: "result", text: "", isError: false });
      await c.chatSave(info.id, 0, events);
      globalThis.__perfAnswer = Array.from({ length: 12 }, (_, i) => answer(i)).join("\n\n");
      return info.id;
    });
    const script = (delay) => page.evaluate((d) => globalThis.__basedChat.useScript([{ text: globalThis.__perfAnswer, chunk: 16 }], d), delay);
    await script(5);
    await go("#chat"); await settle(600);
    const messages = page.getByTestId("chat-page").getByTestId("user-message"), input = page.getByTestId("chat-page").getByLabel("Ask Based", { exact: true });
    await act("Chat mit 200 Nachrichten öffnen", async () => { await go("#chat/" + chat); await messages.nth(99).waitFor(); }, { quiet: 500 });
    const box = await page.getByTestId("chat-messages").boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await act("Rollen im Chat (je Schritt)", () => wheel(page, 60, -400), { n: 60 });
    await page.getByTestId("chat-messages").evaluate((el) => { el.scrollTop = el.scrollHeight; });
    await input.click();
    await act("Tippen im Chat (je Taste)", () => type(page, "the quick brown fox jumps over the lazy dog"), { n: 43 });
    await act("Lange Antwort strömt herein (ganz)", async () => { await page.keyboard.press("Enter"); await messages.nth(100).waitFor(); await page.getByTestId("assistant-message").nth(100).and(page.locator("[data-done]")).waitFor({ timeout: 120_000 }); }, { quiet: 600 });
    await script(12);
    await act("Tippen, während eine Antwort strömt (je Taste)", async () => {
      await page.keyboard.type("go"); await page.keyboard.press("Enter"); await messages.nth(101).waitFor();
      await type(page, "the quick brown fox jumps over the lazy dog");
      await page.getByRole("button", { name: "Stop", exact: true }).click();
    }, { n: 43 });
  },
  mail: async ({ page, act, go, settle }) => {
    await act("Mail mit 2000 Unterhaltungen öffnen", async () => { await go("#mail"); await page.getByTestId("mail-row").first().waitFor(); }, { quiet: 500 });
    const box = await page.getByTestId("mail-list").boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    const rows = page.locator(".mail-rows");
    // Der zweite Abruf bringt den ganzen Rest: ab hier stehen 2 000 Unterhaltungen in der Liste.
    await act("Rest der Liste nachladen (1950 Zeilen)", async () => { await rows.evaluate((el) => { el.scrollTop = el.scrollHeight; }); await page.waitForFunction(() => globalThis.document.querySelector(".mail-rows").scrollHeight > 50_000); });
    await rows.evaluate((el) => { el.scrollTop = 0; }); await settle(300);
    await act("Rollen, Mail (je Schritt)", () => wheel(page, 80, 400), { n: 80 });
    await rows.evaluate((el) => { el.scrollTop = 0; }); await settle(300);
    await page.keyboard.press("j"); await settle(200);
    await act("Pfeiltasten durch die Mail-Liste (je Taste)", async () => { for (let i = 0; i < 30; i++) await page.keyboard.press("ArrowDown", { delay: 25 }); }, { n: 30 });
    await act("Mail öffnen", async () => { await page.keyboard.press("Enter"); await page.locator(".mail-reader-subject").waitFor(); });
    await act("Offene Mails durchblättern (je Taste)", async () => { for (let i = 0; i < 20; i++) await page.keyboard.press("j", { delay: 40 }); }, { n: 20 });
    await page.keyboard.press("r"); await page.locator(".mail-composer").waitFor(); await settle(300);
    await act("Tippen in einer Antwort (je Taste)", () => type(page, "the quick brown fox jumps over the lazy dog"), { n: 43 });
    await page.keyboard.press("Escape"); await settle(200); await page.keyboard.press("Escape"); await settle(200);
    await page.keyboard.press("/"); await settle(200);
    await act("Mail suchen (je Taste)", () => page.keyboard.type("garden club", { delay: 60 }), { n: 11, quiet: 500 });
    await page.keyboard.press("Escape"); await page.keyboard.press("c"); await settle(400);
    await page.locator(".mail-fill .mail-composer [contenteditable=true], .mail-fill .mail-composer textarea").last().click();
    await act("Tippen in einer neuen Mail (je Taste)", () => type(page, "the quick brown fox jumps over the lazy dog"), { n: 43 });
  },
  calendar: async ({ page, act, go, settle }) => {
    await page.evaluate(async () => {
      const c = globalThis.__based.client, words = ["Garden club", "Seed swap", "Tool check", "Board call", "Planting day"];
      const at = (day, min) => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), d.getDate() + day, 0, min).getTime(); };
      const fields = Array.from({ length: 1000 }, (_, i) => {
        const day = (i % 125) - 60, slot = Math.floor(i / 125), allDay = slot === 7, start = at(day, allDay ? 0 : 480 + slot * 75 + (i % 3) * 15);
        return { title: `${words[i % 5]} ${i}`, startMs: start, endMs: allDay ? at(day + 1, 0) : start + (45 + (i % 4) * 15) * 60_000, allDay, location: i % 2 ? "Garden house" : "" };
      });
      for (let i = 0; i < fields.length; i += 250) await c.agents({ op: "calendarImport", fields: fields.slice(i, i + 250) });
      await c.settled();
    });
    const events = page.locator(".cal-event");
    await act("Kalender mit 1000 Terminen öffnen (Woche)", async () => { await go("#calendar"); await events.nth(20).waitFor(); }, { quiet: 500 });
    await act("Woche vor und zurück (je Schritt)", async () => { for (let i = 0; i < 10; i++) { await page.keyboard.press(i % 4 < 2 ? "]" : "["); await page.waitForTimeout(120); } }, { n: 10, quiet: 400 });
    const box = await page.locator(".cal-scroll").boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await act("Rollen in der Woche (je Schritt)", () => wheel(page, 40, 60), { n: 40 });
    await act("Termine mit J durchgehen (je Taste)", async () => { for (let i = 0; i < 20; i++) await page.keyboard.press("j", { delay: 25 }); }, { n: 20 });
    await page.keyboard.press("Escape"); await settle(200);
    const chip = page.locator(".cal-hours .cal-event[draggable=true]");
    /** Sichtbarer Termin in der Mitte des Rasters. */
    const visible = () => chip.evaluateAll((els) => els.findIndex((el) => { const r = el.getBoundingClientRect(), b = el.closest(".cal-scroll").getBoundingClientRect(); return r.top > b.top + 160 && r.bottom < b.bottom - 160 && r.left > b.left + 200; }));
    const grip = await chip.nth(await visible()).locator(".cal-resize").boundingBox();
    await act("Ende eines Termins ziehen (je Bewegung)", async () => {
      await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2); await page.mouse.down();
      for (let i = 1; i <= 30; i++) { await page.mouse.move(grip.x + grip.width / 2, grip.y + i * 4); await page.waitForTimeout(16); }
      await page.keyboard.press("Escape"); await page.mouse.up();
    }, { n: 30, quiet: 500 });
    const from = await chip.nth(await visible()).boundingBox();
    await act("Termin in einen anderen Tag ziehen (je Bewegung)", async () => {
      await page.mouse.move(from.x + 20, from.y + 8); await page.mouse.down();
      for (let i = 1; i <= 30; i++) { await page.mouse.move(from.x + 20 - i * 5, from.y + 8 + i * 4); await page.waitForTimeout(16); }
      await page.mouse.up();
    }, { n: 30, quiet: 500 });
    await act("Ansicht Monat", () => page.keyboard.press("m"), { quiet: 500 });
    await act("Monat vor und zurück (je Schritt)", async () => { for (let i = 0; i < 6; i++) { await page.keyboard.press(i % 2 ? "[" : "]"); await page.waitForTimeout(150); } }, { n: 6, quiet: 400 });
    await act("Ansicht Liste", () => page.keyboard.press("l"), { quiet: 500 });
    await act("Ansicht Jahr", () => page.keyboard.press("y"), { quiet: 500 });
  },
};

/** 2 000 Unterhaltungen über der Attrappe der Mail-Specs: Listen kommen fertig aus dem Speicher, damit nicht sie gemessen wird. */
const manyMails = () => {
  const words = "Based keeps the notes of the garden club together with the list of tools and seeds".split(" "), now = Date.now();
  const line = (i, n) => Array.from({ length: n }, (_, k) => words[(i * 7 + k * 3) % words.length]).join(" ");
  const who = (i) => ({ name: `${["Lena", "Jonas", "Mara", "Tom"][i % 4]} ${["Hoffmann", "Weber", "Lind"][i % 3]}`, address: `person${i % 40}@northwind.example` });
  const all = Array.from({ length: 2000 }, (_, i) => ({ id: `p-${i}`, accountId: "work", subject: line(i, 6), participants: [who(i), who(i + 1)], snippet: line(i + 2, 24), date: now - i * 5_400_000, count: 1 + (i % 4), unread: i % 6 === 0, flagged: i % 17 === 0, hasAttachments: i % 5 === 0, messageIds: [`pm-${i}`] }));
  const patch = (api) => {
    api.threads = async (q = {}) => {
      const needle = q.q?.toLowerCase();
      const list = all.filter((t) => (!needle || `${t.subject} ${t.snippet}`.toLowerCase().includes(needle)) && (q.before === undefined || t.date < q.before));
      return structuredClone(q.before === undefined ? { threads: list.slice(0, 50), more: list.length > 50 } : { threads: list, more: false });
    };
    api.thread = async (id) => {
      const t = all.find((x) => x.id === id), i = all.indexOf(t);
      return structuredClone({ ...t, messages: [0, 1, 2].map((k) => ({ id: `pm-${i}-${k}`, accountId: "work", folder: "INBOX", threadId: id, from: who(i + k), to: [{ name: "Ann Lee", address: "ann@work.example" }], cc: [], bcc: [], replyTo: [], subject: t.subject, snippet: t.snippet, date: t.date - (3 - k) * 60_000, unread: false, flagged: t.flagged, answered: false, hasAttachments: false, text: `Hello Ann,\n\n${line(i + k, 120)}\n\n${who(i + k).name}`, remoteImages: false, attachments: [] })) });
    };
    api.setFlags = async (ids, flags) => { for (const t of all) if (t.messageIds.some((m) => ids.includes(m))) Object.assign(t, flags); };
  };
  const was = Object.getOwnPropertyDescriptor(globalThis, "__based");
  Object.defineProperty(globalThis, "__based", { configurable: true, get: was.get, set: (v) => { was.set(v); patch(was.get().mailApi); } });
};
async function database({ page, act, go, settle }, id, size) {
  // Bis zur ersten Zeile: Beim Laden aus dem Speicher ist das DOM länger still, als `quiet` dauert.
  await act(`Datenbank mit ${size} öffnen`, async () => { await go("#page-" + id); await page.locator(".dbui-vrow[data-row-id]").first().waitFor({ timeout: 60_000 }); }, { quiet: 500 });
  await settle(500);
  const table = page.getByTestId("table-scroll"), over = () => page.mouse.move(800, 500);
  await over();
  await act(`Rollen, Tabelle mit ${size} (je Schritt)`, () => wheel(page, 80, 500), { n: 80 });
  await table.evaluate((el) => { el.scrollTop = 0; }); await settle(300);
  const grid = page.getByRole("grid").first();
  await grid.locator(".dbui-vrow[data-row-id]").nth(3).locator(".dbui-cell").nth(5).click(); await page.keyboard.press("Escape");
  await act(`Pfeiltasten in der Tabelle, ${size} (je Taste)`, async () => { for (let i = 0; i < 20; i++) await page.keyboard.press(i % 4 ? "ArrowDown" : "ArrowRight", { delay: 25 }); }, { n: 20 });
  const title = grid.locator(".dbui-vrow[data-row-id]").nth(4).locator(".dbui-cell.title");
  await title.dblclick(); await page.keyboard.press("End");
  await act(`Tippen in einer Zelle, ${size} (je Taste)`, () => type(page, " hello there"), { n: 12 });
  await act(`Zelle speichern, ${size}`, () => page.keyboard.press("Enter"));
  await page.keyboard.press("Escape");
  const ck = grid.locator(".dbui-vrow[data-row-id]").nth(6).locator("[role=checkbox]").last();
  await act(`Kästchen in einer Zeile umschalten, ${size}`, () => ck.click({ force: true }));
  // Filter, Sortierung und Gruppe schreiben denselben Datensatz wie die Menüs der Ansicht.
  const change = (x) => page.evaluate(async ([id, x]) => {
    globalThis.__m.t0 = performance.now();
    const p = await globalThis.__based.client.openPage(id);
    const v = p.store.views.get(globalThis.document.querySelector(".dbui-tab[aria-selected=true]").dataset.viewId);
    p.store.transact("View", (tx) => tx.put({ kind: "view", data: { ...v, ...x } }));
    p.close?.();
  }, [id, x]);
  const rule = (propertyID, op, value) => ({ condition: { _0: { id: propertyID, propertyID, op, value } } });
  await act(`Filter setzen (Text), ${size}`, () => change({ filter: { combinator: "and", items: [rule("note", "contains", { text: { _0: "garden" } })] } }), { quiet: 500 });
  await act(`Filter setzen (Datum), ${size}`, () => change({ filter: { combinator: "and", items: [rule("due", "within", { relative: { _0: "pastMonth" } })] } }), { quiet: 500 });
  await act(`Filter lösen, ${size}`, () => change({ filter: undefined }), { quiet: 500 });
  await act(`Sortieren (Zahl), ${size}`, () => change({ sorts: [{ propertyID: "words", ascending: true }] }), { quiet: 500 });
  await act(`Sortieren (Name), ${size}`, () => change({ sorts: [{ propertyID: "title", ascending: true }] }), { quiet: 500 });
  await act(`Kästchen umschalten, sortiert nach Name, ${size}`, () => ck.click({ force: true }), { quiet: 400 });
  await act(`Gruppieren (Datum), ${size}`, () => change({ sorts: [], groupBy: { propertyID: "due" } }), { quiet: 500 });
  await act(`Gruppe lösen, ${size}`, () => change({ groupBy: undefined }), { quiet: 500 });
  // Je Layout eine Ansicht anlegen und über ihren Reiter wechseln, wie von Hand.
  await page.evaluate(async (id) => {
    const p = await globalThis.__based.client.openPage(id), b = p.store.blocks.get(id);
    const v = [...p.store.views.values()].find((q) => q.databaseID === b.props.databaseID);
    const extra = { board: { groupBy: { propertyID: "status" } }, calendar: { datePropertyID: "due" }, timeline: { datePropertyID: "due" } };
    const made = ["board", "gallery", "list", "calendar", "timeline"].map((type, i) => ({ ...v, id: crypto.randomUUID().toUpperCase(), type, name: type, sortKey: "z" + i, ...extra[type] }));
    p.store.transact("Views", (tx) => { for (const data of made) tx.put({ kind: "view", data }); tx.update(id, (x) => { x.props = { ...x.props, viewIDs: [...(x.props.viewIDs ?? [v.id]), ...made.map((m) => m.id)] }; }); });
    await globalThis.__based.client.settled(); p.close?.();
  }, id);
  await settle(800);
  const tab = (name) => page.getByRole("tab", { name, exact: true });
  const shown = { board: ".dbui-board .dbui-card", gallery: ".dbui-card.gallery", list: ".dbui-list-row", calendar: ".dbui-cal-entry", timeline: ".dbui-tl-row" };
  for (const [name, inside] of Object.entries(shown)) {
    await act(`Ansicht wechseln: ${name}, ${size}`, async () => { await tab(name).click(); await page.locator(inside).first().waitFor({ timeout: 60_000 }); }, { quiet: 500 });
    await over();
    await act(`Rollen, ${name}, ${size} (je Schritt)`, () => wheel(page, 40, 500), { n: 40 });
  }
  await act(`Ansicht wechseln: table, ${size}`, async () => { await page.getByRole("tab").first().click(); await grid.locator(".dbui-vrow[data-row-id]").first().waitFor(); }, { quiet: 500 });
  await page.evaluate(async (id) => {
    const p = await globalThis.__based.client.openPage(id), db = p.store.databases.get(p.store.blocks.get(id).props.databaseID);
    const extra = Array.from({ length: 12 }, (_, i) => ({ id: "x" + i, name: "Extra " + i, type: "text" }));
    p.store.transact("Fields", (tx) => tx.put({ kind: "database", data: { ...db, properties: [...db.properties, ...extra] } }));
    p.close?.();
  }, id);
  await settle(500); await over();
  await act(`Rollen waagrecht, Tabelle mit 20 Spalten, ${size} (je Schritt)`, async () => { for (let i = 0; i < 40; i++) { await page.mouse.wheel(i < 20 ? 120 : -120, 0); await page.waitForTimeout(16); } }, { n: 40 });
}

const groups = {
  content: async (tools) => {
    const { installMailFake } = await import(new URL("e2e/mail-fake.ts", new URL("../../apps/web/", import.meta.url)).href);
    await tools.page.addInitScript(installMailFake, { accounts: 1 });
    await tools.page.addInitScript(manyMails);
    for (const [name, run] of Object.entries(parts)) {
      if (PART && !PART.split(",").includes(name)) continue;
      await tools.go("#home"); await tools.page.reload();
      await tools.page.waitForSelector('[data-testid="based-root"][data-ready]'); await tools.settle(800, 8000);
      try { await run(tools); } catch (e) { console.error(`content/${name}: ${String(e.message).split("\n").slice(0, 4).join(" ")}`); process.exitCode = 1; }
    }
  },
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
  database: (t) => database(t, ids.database, "10 000 Zeilen"),
  database100k: (t) => database(t, JSON.parse(readFileSync(join(bigDir, "ready.json"), "utf8")).database, "100 000 Zeilen"),
  areas: async ({ act, go }) => {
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

const bigDir = ONLY?.includes("database100k") ? await seed(true) : undefined;
for (let r = 0; r < RUNS; r++) for (const [name, fn] of Object.entries(groups)) {
  if (ONLY ? !ONLY.includes(name) : name === "database100k") continue;
  try { await session(fn, name === "database100k" ? bigDir : profileDir); } catch (e) { console.error(`${name}: ${String(e.message).split("\n").slice(0, 3).join(" ")}`); process.exitCode = 1; }
}
stop();
const best = Object.fromEntries(Object.entries(results).map(([k, v]) => [k, v.reduce((a, b) => (b.cpu < a.cpu ? b : a))]));
if (arg("out")) writeFileSync(arg("out"), JSON.stringify(best, null, 1));
const col = (v, w = 8) => String(v).padStart(w);
console.log("Handlung".padEnd(66) + ["wait", "cpu", "script", "style", "layout", "long"].map((x) => col(x)).join(""));
for (const [k, v] of Object.entries(best)) console.log(k.padEnd(66) + [v.wait, v.cpu, v.script, v.style, v.layout, v.long].map((x) => col(x)).join(""));
process.exit();
