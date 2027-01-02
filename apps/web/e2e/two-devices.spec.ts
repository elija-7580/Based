// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Abnahme L2/L4 (22.12.2026): zwei Geräte mit eigenem Speicher an einem echten Server. Gerät A verbindet mit dem
// Server-Token, Gerät B meldet sich mit dem Based-Konto an. Alle Objektarten gehen hin und zurück; danach ist der
// Server weg, beide arbeiten weiter und A stürzt ab; zum Schluss kommt der Server aus einer alten Sicherung zurück.
// Verglichen wird der ganze Workspace, Record für Record.
import { expect, test, type BrowserContext, type BrowserType, type Locator, type Page } from "@playwright/test";
import { plainText, readArchive, readZipEntries, zipEntryData, type Block } from "@based/core";
import { areaMain } from "./area-more.js";
import { fork, type ChildProcess } from "node:child_process";
import { copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { fullShell } from "./full-shell.js";

const webPort = Number(process.env.BASED_E2E_PORT ?? 4173);
const TOKEN = "test-token-0123456789";
const LOGIN = "owner@example.org", PASSWORD = "correct horse battery";
const script = fileURLToPath(new URL("../../server/test/acceptance-server.ts", import.meta.url));
const root = mkdtempSync(join(tmpdir(), "based-two-devices-"));
const db = join(root, "server.sqlite");
let server: ChildProcess | undefined;
let url = "";

async function startServer(port = 0) {
  server = fork(script, [`http://localhost:${webPort}`, db, String(port), join(root, "backups")], { execArgv: ["--import", "tsx"], cwd: fileURLToPath(new URL("../../server", import.meta.url)), stdio: ["ignore", "ignore", "inherit", "ipc"] });
  return new Promise<number>((done, fail) => { server!.once("message", (p) => done(Number(p))); server!.once("exit", (c) => fail(new Error("server exited " + c))); });
}
async function stopServer(signal: "SIGTERM" | "SIGKILL") {
  const s = server; server = undefined;
  if (!s || s.exitCode !== null) return;
  await new Promise<void>((done) => { s.once("exit", () => done()); s.kill(signal); });
}
test.afterAll(async () => { await stopServer("SIGKILL"); rmSync(root, { recursive: true, force: true }); });

const headers = { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json", "X-Based-Protocol": "3" };
const api = async (method: string, path: string, body?: unknown) => {
  const r = await fetch(url + path, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  if (!r.ok) throw new Error(`${path}: ${r.status} ${await r.text()}`);
  return r.json() as Promise<Record<string, unknown>>;
};

/** Eine Methode des Store-Clients im Fenster aufrufen. */
const call = <T,>(page: Page, method: string, ...args: unknown[]): Promise<T> =>
  page.evaluate(([m, a]) => ((globalThis as unknown as { __based: { client: Record<string, (...x: unknown[]) => unknown> } }).__based.client[m as string]!)(...(a as unknown[])), [method, args] as const) as Promise<T>;
const tool = async (page: Page, name: string, input: unknown) => {
  const r = await call<{ isError?: boolean; content?: unknown }>(page, "chatTool", name, input);
  expect(r.isError, `${name}: ${JSON.stringify(r)}`).toBeFalsy();
  return JSON.stringify(r);
};

/**
 * Mit Echtzeit-Text schreibt jedes Gerät den gemeinsamen Text selbst in seinen Record und schickt ihn nicht (der Server
 * tut es auch). Der Inhalt ist gleich, der Zeitpunkt der Abschrift darf um Millisekunden abweichen.
 */
const content = (json: string | undefined) => {
  if (!json) return json;
  const { stamp: _, updatedAt: __, updatedBy: ___, ...rest } = JSON.parse(json) as Record<string, unknown>;
  return JSON.stringify(rest);
};

/** Der ganze Workspace eines Geräts: Schlüssel → Inhalt. */
async function records(page: Page): Promise<Map<string, string>> {
  const bytes = await page.evaluate(async () => {
    const f = await (globalThis as unknown as { __based: { client: { exportWorkspace(f: string): Promise<{ data: Uint8Array }> } } }).__based.client.exportWorkspace("archive");
    let s = ""; for (let i = 0; i < f.data.length; i += 8192) s += String.fromCharCode(...f.data.subarray(i, i + 8192));
    return btoa(s);
  });
  const zip = new Uint8Array(Buffer.from(bytes, "base64"));
  const entry = readZipEntries(zip).find((e) => e.path.endsWith(".jsonl"))!;
  const read = readArchive(new TextDecoder().decode(zipEntryData(zip, entry)));
  return new Map(read.records.map((r) => [`${r.kind}:${r.data.id}`, JSON.stringify(r.data)]));
}
const welcomeIDs = async (page: Page) => [...(await records(page)).values()].map((r) => JSON.parse(r) as { id: string; text?: unknown }).filter((r) => r.text === "Welcome to Based").map((r) => r.id);
const differences = (a: Map<string, string>, b: Map<string, string>) =>
  [...new Set([...a.keys(), ...b.keys()])].filter((k) => content(a.get(k)) !== content(b.get(k))).map((k) => `${k}\n  A ${a.get(k)?.slice(0, 300)}\n  B ${b.get(k)?.slice(0, 300)}`);
async function same(a: Page, b: Page) {
  await expect(async () => {
    for (const p of [a, b]) await call(p, "syncNow");
    expect(differences(await records(a), await records(b))).toEqual([]);
  }).toPass({ timeout: 60_000, intervals: [500, 1000, 2000] });
  return records(b);
}

/**
 * Unter Settings → Sync & server mit dem Token verbinden. Der Server hat ein Konto, deshalb bietet das Formular nach
 * der Adresse von selbst die Anmeldung an. Der Test wartet das ab und wählt dann das Token. Vorher tippte er das Token
 * im Wettlauf mit dieser Umstellung; in WebKit ging das Feld dabei verloren.
 */
async function connectByToken(page: Page) {
  await page.getByLabel("Server URL").fill(url);
  await expect(page.getByLabel("Email")).toBeVisible();
  await page.getByRole("button", { name: "Use a code or token" }).click();
  await page.getByLabel("Token", { exact: true }).fill(TOKEN);
  await page.getByRole("button", { name: "Connect", exact: true }).click();
}

/** Hält neue Verbindungen des Echtzeit-Texts an, bis der Test sie freigibt. */
let gate: Promise<void> | undefined, openGate = () => {};
const closeGate = () => { gate = new Promise((r) => (openGate = () => { gate = undefined; r(); })); };
async function device(type: BrowserType, name: string, baseURL: string, welcome = false): Promise<{ ctx: BrowserContext; page: Page }> {
  const ctx = await type.launchPersistentContext(join(root, name), { baseURL, viewport: { width: 1280, height: 820 }, ...(type.name() === "chromium" && process.env.BASED_CHROMIUM ? { executablePath: process.env.BASED_CHROMIUM } : {}) });
  await fullShell(ctx);
  if (welcome) await ctx.addInitScript(() => { (globalThis as { __basedWelcome?: boolean }).__basedWelcome = true; });
  ctx.setDefaultTimeout(30_000);
  await ctx.routeWebSocket(/\/collab/, async (ws) => {
    await gate;
    try { ws.connectToServer(); } catch { /* inzwischen aufgegeben */ }
  });
  const page = ctx.pages()[0] ?? await ctx.newPage();
  await page.goto("/");
  return { ctx, page };
}
const ready = (page: Page) => expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "", { timeout: 30_000 });
const synced = (page: Page) => expect(page.getByTestId("sync-status").first()).toHaveAttribute("data-sync", "synced", { timeout: 40_000 });

/** Die Rückfrage passt in jede Fenstergröße; Fotos nur mit BASED_SCREENSHOTS=1. */
async function looks(page: Page, dialog: Locator) {
  for (const [width, height] of [[900, 600], [1728, 1000], [1280, 820]] as const) {
    await page.setViewportSize({ width, height });
    for (const theme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: theme });
      const box = (await dialog.boundingBox())!;
      expect(box.y).toBeGreaterThanOrEqual(0);
      expect(box.y + box.height).toBeLessThanOrEqual(height);
      expect(await dialog.evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(0);
      if (!process.env.BASED_SCREENSHOTS) continue;
      await page.waitForTimeout(300); // Einblendung abwarten
      await page.screenshot({ path: `test-results/screens/web-server-restored-${width}x${height}-${theme}.png` });
    }
  }
  await page.emulateMedia({ colorScheme: "light" });
}

test("Zwei Geräte: alle Objektarten, Serverausfall, Absturz und zurückgespielte Sicherung", async ({ playwright, browserName, baseURL }) => {
  test.setTimeout(420_000);
  const type = (playwright as unknown as Record<string, BrowserType>)[browserName]!;
  const port = await startServer();
  url = `http://127.0.0.1:${port}`;
  await api("POST", "/account/v1/setup", { login: LOGIN, password: PASSWORD });

  const A = await device(type, "a", baseURL!);
  let a = A.page;
  await ready(a);
  await a.goto("/#prefs-sync");
  await connectByToken(a);
  await synced(a);

  const B = await device(type, "b", baseURL!, true);
  const b = B.page;
  await b.getByRole("button", { name: "Open an existing workspace" }).click();
  await b.getByLabel("Server address or pairing link").fill(url);
  await b.getByLabel("Email").fill(LOGIN);
  await b.getByLabel("Password").fill(PASSWORD);
  await b.getByRole("button", { name: "Sign in", exact: true }).click();
  await ready(b);
  await synced(b);

  let pageID = "", fileHash = "", tasksID = "";
  await test.step("alle Objektarten von A nach B", async () => {
    pageID = await call<string>(a, "command", { op: "createPage", title: "Shared plan" });
    await call(a, "agents", { op: "pageDiscussion", pageID, message: { body: "Comment from A" } });
    tasksID = await call<string>(a, "command", { op: "createDatabase", title: "Work", template: "tasks" });
    await tool(a, "add_row", { id: tasksID, title: "Task from A" });
    await tool(a, "crm_save", { kind: "person", name: "Mara Muster", email: "mara@example.org", phone: "+41 44 000 00 00" });
    await call(a, "agents", { op: "saveCapture", item: { source: "inbox", id: "two-devices-1", text: "Idea from A", at: Date.now() } });
    const start = Date.now() + 86_400_000;
    await call(a, "agents", { op: "calendarChange", change: { kind: "create", fields: { title: "Meeting from A", startMs: start, endMs: start + 3_600_000, allDay: false } } });
    const asset = await a.evaluate(async () => (globalThis as unknown as { __based: { client: { assetPut(n: string, b: ArrayBuffer, m: string): Promise<{ id: string; name: string; size: number; mime?: string }> } } }).__based.client.assetPut("report.txt", new TextEncoder().encode("Report from A").buffer as ArrayBuffer, "text/plain"));
    fileHash = asset.id;
    await call(a, "drive", { op: "addFile", asset });
    const agent = await call<{ id: string }>(a, "agents", { op: "createAgent", input: { name: "Planner" } });
    await call(a, "agents", { op: "assign", to: { agentID: agent.id }, task: "Run from A" });
    const all = [...(await same(a, b)).values()].join("\n");
    for (const text of ["Shared plan", "Comment from A", "Task from A", "Mara Muster", "Idea from A", "Meeting from A", "report.txt", "Planner", "Run from A"]) expect(all, text).toContain(text);
    // der Server führt den Lauf aus, beide Geräte bekommen das Ergebnis
    await expect.poll(async () => [...(await records(b)).values()].join("\n"), { timeout: 30_000 }).toContain("Finished on the server");
    const text = await b.evaluate(async (id) => { const r = await (globalThis as unknown as { __based: { client: { assetGet(id: string): Promise<{ data?: ArrayBuffer; bytes?: ArrayBuffer }> } } }).__based.client.assetGet(id); return new TextDecoder().decode((r.data ?? r.bytes)!); }, fileHash);
    expect(text).toBe("Report from A");
  });

  await test.step("Mail-Entwurf: überlebt Neuladen auf A, geht auf B weiter und liegt danach nur einmal da", async () => {
    const box = { host: "imap.example.org", port: 993, secure: true };
    await api("POST", "/mail/v1/accounts", { email: "me@example.org", password: "secret", imap: box, smtp: { ...box, host: "smtp.example.org", port: 465 } });
    await a.goto("/#mail");
    await a.reload();
    await areaMain(a, "Compose").click();
    const onA = a.getByTestId("mail-compose-dialog");
    await onA.getByRole("combobox", { name: "To", exact: true }).fill("ann@example.org, kim@example.org");
    await onA.getByLabel("Subject").fill("Started on A");
    await onA.locator('input[type="file"]').setInputFiles({ name: "note.txt", mimeType: "text/plain", buffer: Buffer.from("Note") });
    await onA.getByLabel("Message", { exact: true }).fill("First half.");
    await a.waitForTimeout(600);
    await a.reload();
    await expect(onA.getByLabel("Message", { exact: true })).toHaveValue("First half.", { timeout: 20_000 });
    await expect(onA).toContainText("note.txt");
    await onA.getByRole("button", { name: "Save draft" }).click();
    await expect(onA).toBeHidden();

    await b.goto("/#mail");
    await b.reload();
    await b.getByRole("button", { name: /^Drafts/ }).first().click();
    await b.getByText("Started on A").first().click();
    await b.getByRole("button", { name: "Edit draft" }).click();
    const onB = b.getByTestId("mail-compose-dialog");
    await expect(onB.getByRole("group", { name: "To", exact: true })).toContainText(/ann@example\.org.*kim@example\.org/);
    await onB.getByLabel("Message", { exact: true }).fill("First half. Second half.");
    await onB.getByRole("button", { name: "Save draft" }).click();
    await expect(onB).toBeHidden();
    const drafts = async () => ((await api("GET", "/mail/v1/threads?folder=drafts")) as { threads: { messageIds: string[]; hasAttachments: boolean }[] }).threads;
    await expect.poll(async () => (await drafts()).flatMap((t) => t.messageIds).length, { timeout: 20_000 }).toBe(1);
    const [left] = await drafts();
    expect(left!.hasAttachments).toBe(true);
    expect(JSON.stringify(await api("GET", "/mail/v1/messages/" + encodeURIComponent(left!.messageIds[0]!)))).toContain("Second half.");
  });

  await test.step("Server ohne Vorwarnung weg: beide arbeiten weiter, A stürzt ab", async () => {
    await stopServer("SIGKILL");
    await call(a, "command", { op: "createPage", title: "Written offline on A" });
    await tool(a, "add_row", { id: tasksID, title: "Offline task A" });
    await call(b, "command", { op: "createPage", title: "Written offline on B" });
    await call(b, "agents", { op: "pageDiscussion", pageID, message: { body: "Offline comment from B" } });
    await tool(b, "crm_save", { kind: "person", name: "Mara Muster", email: "mara@example.org", job_title: "Lead" });
    if (browserName === "chromium") { const cdp = await A.ctx.newCDPSession(a); void cdp.send("Page.crash").catch(() => undefined); await a.waitForEvent("crash"); }
    const crashed = a;
    a = await A.ctx.newPage();
    await crashed.close();
    await a.goto("/");
    await ready(a);
    await startServer(port);
    const all = [...(await same(a, b)).values()].join("\n");
    for (const text of ["Written offline on A", "Offline task A", "Written offline on B", "Offline comment from B"]) expect(all, text).toContain(text);
  });

  const open = async (page: Page) => {
    await page.goto("/#home");
    await page.getByRole("treeitem", { name: "Live text" }).click();
    const editor = page.getByTestId("block-editor");
    await expect(editor).toHaveAttribute("data-collab", "", { timeout: 20_000 });
    return editor.locator("[data-editable-id]").first();
  };
  await test.step("Sicherung von vorher zurückgespielt: Rückfrage, danach ist alles wieder am Server", async () => {
    // Echtzeit-Text an: Seitentext liegt am Server zusätzlich als eigenes Dokument (server.collab.sqlite)
    for (const p of [a, b]) {
      await p.goto("/#prefs-sync-advanced");
      const live = p.getByRole("switch", { name: /Real-time text/ });
      await expect(live).toBeChecked();
    }
    await call(a, "command", { op: "createPage", title: "Live text" });
    await same(a, b);
    await a.goto("/#home");
    await a.getByRole("treeitem", { name: "Live text" }).click();
    await a.getByTestId("block-editor-tail").click();
    await a.keyboard.type("Before");
    await expect(await open(b)).toHaveText("Before", { timeout: 20_000 });
    await same(a, b);
    await stopServer("SIGTERM");
    copyFileSync(join(root, "server.collab.sqlite"), join(root, "yesterday.collab.sqlite"));
    copyFileSync(db, join(root, "yesterday.sqlite"));
    await startServer(port);
    await call(a, "command", { op: "createPage", title: "After the backup" });
    const typed = await open(a);
    await typed.click();
    await a.keyboard.press("End");
    await a.keyboard.type(" after");
    await expect(await open(b)).toHaveText("Before after", { timeout: 20_000 });
    await same(a, b);
    await stopServer("SIGTERM");
    for (const x of ["-wal", "-shm"]) for (const f of [db, join(root, "server.collab.sqlite")]) rmSync(f + x, { force: true });
    copyFileSync(join(root, "yesterday.collab.sqlite"), join(root, "server.collab.sqlite"));
    rmSync(join(root, "server.assets"), { recursive: true, force: true });
    copyFileSync(join(root, "yesterday.sqlite"), db);
    // Der Echtzeit-Text kommt später zurück als der Sync: früher stand der Text danach doppelt da.
    closeGate();
    await startServer(port);
    for (const p of [a, b]) {
      const dialog = p.getByTestId("server-change");
      await expect(dialog).toContainText("restore from a backup", { timeout: 60_000 });
      if (p === a) await looks(p, dialog);
      await dialog.getByRole("button", { name: "Merge and sync" }).click();
      await expect(dialog).toHaveCount(0);
    }
    const device = await same(a, b);
    const at = await api("GET", "/sync/v2/pull?after=0&limit=5000") as { records: { kind: string; data: { id: string } }[] };
    const onServer = new Map(at.records.map((r) => [`${r.kind}:${r.data.id}`, JSON.stringify(r.data)]));
    expect([...device.keys()].filter((k) => !onServer.has(k))).toEqual([]);
    expect([...onServer.values()].join("\n")).toContain("After the backup");
    openGate();
    await a.waitForTimeout(5000); // die Echtzeit-Verbindung kommt erst jetzt dazu
    expect(await (await fetch(`${url}/sync/v2/asset/${fileHash}/status`, { headers })).json()).toMatchObject({ complete: true });
    // Der gemeinsam getippte Text ist noch da, und zwar einmal
    for (const p of [a, b]) {
      await expect(p.getByTestId("block-editor").locator("[data-editable-id]").first()).toHaveText("Before after");
      await p.reload();
      await expect(await open(p)).toHaveText("Before after", { timeout: 20_000 });
    }
    const field = await open(b);
    await field.click();
    await b.keyboard.press("End");
    await b.keyboard.type(" restore");
    await expect(await open(a)).toHaveText("Before after restore", { timeout: 20_000 });
    await same(a, b);
    // Server weg, A tippt in der offenen Seite weiter, Server wieder da
    await stopServer("SIGKILL");
    closeGate();
    await a.getByTestId("block-editor").locator("[data-editable-id]").first().click();
    await a.keyboard.press("End");
    await a.keyboard.type(" offline");
    await startServer(port);
    for (const p of [a, b]) await expect(p.getByTestId("block-editor").locator("[data-editable-id]").first()).toHaveText("Before after restore offline", { timeout: 40_000 });
    openGate();
    // Ohne Neuladen kommt der Echtzeit-Text von selbst zurück, und der Text steht weiter einmal da
    for (const p of [a, b]) await expect(p.getByTestId("block-editor")).toHaveAttribute("data-collab", "", { timeout: 60_000 });
    await a.waitForTimeout(3000);
    for (const p of [a, b]) await expect(await open(p)).toHaveText("Before after restore offline");
    await same(a, b);
  });
  await test.step("Drittes Gerät, erst lokal gestartet und dann verbunden: keine zweite Willkommensseite", async () => {
    const C = await device(type, "c", baseURL!, true);
    const c = C.page;
    await c.getByRole("button", { name: "Start on this device" }).click();
    await ready(c);
    await expect(c.getByTestId("welcome")).toBeVisible();
    await c.evaluate(() => localStorage.setItem("based.ai", "false")); // ohne AI ist Home eine Seite
    await c.reload();
    await ready(c);
    const welcome = (p: Page) => p.getByRole("treeitem", { name: "Welcome to Based", exact: true });
    await expect(welcome(c)).toHaveCount(1);
    const own = (await welcomeIDs(c))[0]!;
    await c.goto("/#prefs-sync");
    await connectByToken(c);
    await synced(c);
    await same(a, c);
    expect(await welcomeIDs(c)).toHaveLength(1);
    expect(await welcomeIDs(c)).not.toContain(own);
    expect(await welcomeIDs(a)).toEqual(await welcomeIDs(c));
    await c.goto("/#home");
    await expect(welcome(c)).toHaveCount(1);
    await expect(c.getByTestId("welcome")).toHaveCount(0);
    await expect(c.getByTestId("block-editor").first()).toBeVisible();
    // Der Workspace ist gefüllt, der Einstieg fiel hier weg: keine „Your first two days“ (home/firstDays.ts)
    await c.waitForTimeout(500);
    await expect(c.getByTestId("first-days")).toHaveCount(0);
    expect(await c.evaluate(() => localStorage.getItem("based.firstDays"))).toBeNull();
    await C.ctx.close();
  });
  await test.step("beide bearbeiten offline verschiedene Absätze, starten neu und verbinden in umgekehrter Reihenfolge", async () => {
    const id = await call<string>(a, "command", { op: "createPage", title: "Offline paragraphs" });
    const path = `/#page-${id}`;
    const lines = (page: Page) => page.getByTestId("block-editor").locator("[data-editable-id]");
    const paragraphs = (blocks: Block[]) => blocks.filter((block) => block.parent === `b:${id}`)
      .sort((x, y) => x.sk < y.sk ? -1 : x.sk > y.sk ? 1 : 0).map((block) => plainText(block.text));
    const saved = async (page: Page) => paragraphs([...(await records(page))].filter(([key]) => key.startsWith("block:")).map(([, data]) => JSON.parse(data) as Block));
    const onServer = async () => {
      const { records } = await api("GET", "/sync/v2/pull?after=0&limit=5000") as { records: { kind: string; data: Block }[] };
      return paragraphs(records.filter((r) => r.kind === "block").map((r) => r.data));
    };
    await a.goto(path);
    await a.getByTestId("block-editor-tail").click();
    await a.keyboard.type("North");
    await a.keyboard.press("Enter");
    await a.keyboard.type("South");
    await expect.poll(() => saved(a)).toEqual(["North", "South"]);
    await same(a, b);
    await b.goto(path);
    await expect(lines(b)).toHaveText(["North", "South"]);
    await expect.poll(onServer).toEqual(["North", "South"]);
    await stopServer("SIGKILL");
    for (const [page, index, text] of [[a, 0, " from A"], [b, 1, " from B"]] as const) {
      await lines(page).nth(index).click();
      await page.keyboard.press("End");
      await page.keyboard.type(text);
    }
    const onlyA = ["North from A", "South"], onlyB = ["North", "South from B"];
    await expect.poll(() => saved(a)).toEqual(onlyA);
    await expect.poll(() => saved(b)).toEqual(onlyB);
    await A.ctx.close();
    await B.ctx.close();
    closeGate();
    const first = await device(type, "b", baseURL!);
    const second = await device(type, "a", baseURL!);
    try {
      await ready(first.page);
      await ready(second.page);
      expect(await saved(first.page)).toEqual(onlyB);
      expect(await saved(second.page)).toEqual(onlyA);
      // Nur A bleibt offline. `route` reicht dafür nicht: In WebKit sieht Playwright damit nichts mehr, sobald der Service
      // Worker der App die Seite steuert (ab dem zweiten Start), und A wäre je nach Takt vor B am Server.
      await second.ctx.setOffline(true);
      await startServer(port);
      await call(first.page, "syncNow");
      await expect.poll(onServer, { timeout: 30_000 }).toEqual(onlyB);
      // Gegenprobe: Auch zum Abgleich aufgefordert, kommt A nicht durch.
      await call(second.page, "syncNow").catch(() => undefined);
      expect(await onServer()).toEqual(onlyB);
      await second.ctx.setOffline(false);
      openGate();
      const both = ["North from A", "South from B"];
      await same(second.page, first.page);
      await expect.poll(onServer).toEqual(both);
      for (const page of [first.page, second.page]) {
        expect(await saved(page)).toEqual(both);
        await page.goto(path);
        await expect(lines(page)).toHaveText(both);
      }
    } finally {
      openGate();
      await first.ctx.close();
      await second.ctx.close();
    }
  });
});
