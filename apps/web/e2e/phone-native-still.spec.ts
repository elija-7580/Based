// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// iPhone-App: Seiten, die man nur lesen kann (Papierkorb, Sperre, Import, geteilt, nicht zu laden), ein Projekt-Chat ohne
// Projekt, die Leiste um ein Artefakt und die gespeicherte Suche in Mail. Geprüft wird, was das Web beschreibt, was ein
// Tipp bewirkt, dass eine Eingabe auf einer solchen Seite nichts ändert und was dem Web bleibt.
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { installMailFake, type MailFakeControl, type MailFakeOptions } from "./mail-fake.js";
import { act, ask, back, bars, edit, installShell, openShell, part, text, type Shell } from "./native-shell.js";

test.use({ viewport: { width: 402, height: 874 }, hasTouch: true, timezoneId: "Europe/Vienna" });

type Note = { id: string; lines: string[]; buttons: { id: string; label: string }[] };
type Seed = { id: string; type: string; text?: string; props?: Record<string, unknown>; parent?: string };
type Record_ = Record<string, unknown> & { props?: Record<string, unknown>; trashedAt?: number; text?: unknown };
type Opened = { client: { command(c: unknown): Promise<string>; agents(c: unknown): Promise<{ id: string }>; openPage(id: string): Promise<{ store: { blocks: Map<string, Record_>; transact(name: string, run: (tx: { put(r: unknown): void }) => void): void } }> } };
type W = Window & { __based: Opened };

/** Eine Seite mit diesen Blöcken. `page`: Felder der Seite selbst (gesperrt, wartet auf Import). */
const seed = (page: Page, title: string, blocks: Seed[], own: { props?: Record<string, unknown>; importPending?: string } = {}) => page.evaluate(async ({ title, blocks, own }) => {
  const { client } = (window as unknown as W).__based, id = await client.command({ op: "createPage" });
  await client.command({ op: "rename", id, title });
  const { store } = await client.openPage(id), base = { createdAt: 0, updatedAt: 0, stamp: { millis: 1, counter: 0, node: "seed" } };
  store.transact("Seed", (tx) => {
    const old = store.blocks.get(id)!;
    tx.put({ kind: "block", data: { ...old, ...own, props: { ...old.props, ...own.props } } });
    blocks.forEach((b, i) => tx.put({ kind: "block", data: { ...base, id: `${id}-${b.id}`, type: b.type, parent: "b:" + (b.parent ? `${id}-${b.parent}` : id), sk: "b" + String.fromCharCode(97 + i), ...(b.text === undefined ? {} : { text: b.text }), ...(b.props ? { props: b.props } : {}) } }));
  });
  return id;
}, { title, blocks, own });
const go = (page: Page, hash: string) => page.evaluate((h) => { location.hash = h; }, hash);
const command = (page: Page, c: unknown) => page.evaluate((x) => (window as unknown as W).__based.client.command(x), c);
/** Ein Block, wie er in der Datenbank steht. */
const block = (page: Page, id: string, of = id) => page.evaluate(async ([p, b]) => { const { store } = await (window as unknown as W).__based.client.openPage(p!); return store.blocks.get(b!) ?? null; }, [of, id]);
const notes = async (page: Page, name = "page") => ((await part(page, name))?.["notes"] ?? []) as Note[];
const shown = async (page: Page, name = "page") => (await notes(page, name)).map((n) => `${n.id}: ${n.buttons.map((b) => b.label).join(", ")}`.trim());
const screen = async (page: Page) => (await bars(page))?.screen;
const press = (page: Page, label: string) => page.evaluate((l) => { const s = window as unknown as Shell; s.basedBars!["press"]!(s.bars!.actions.find((a) => a.label === l)!.id); }, label);
const pick = (page: Page, label: string) => page.evaluate((l) => {
  const s = window as unknown as Shell, id = s.bars!.actions.find((a) => a.label === "More")!.id;
  s.basedBars!["pick"]!(id, (s.basedBars!["menu"]!(id) as { label?: string }[]).findIndex((i) => i.label === l));
}, label);
async function opened(page: Page, id: string) {
  await go(page, "page-" + id);
  await expect.poll(() => screen(page), { timeout: 15000 }).toBe("page:" + id);
  await expect.poll(async () => (await text(page))?.page).toBe(id);
}
/** Beantwortet Rückfragen von iOS und schreibt sie mit. */
const answers = (page: Page, yes: boolean) => page.evaluate((y) => {
  const w = window as unknown as Shell & { asked: { title: string }[]; webkit: { messageHandlers: { basedBars: { postMessage(m: { op: string; ask?: { title: string } }): Promise<unknown> } } } }, port = w.webkit.messageHandlers.basedBars, was = port.postMessage;
  w.asked = [];
  port.postMessage = (m) => { if (m.op !== "confirm") return was(m); w.asked.push(m.ask!); return Promise.resolve(y); };
}, yes);
const asked = (page: Page) => page.evaluate(() => (window as unknown as { asked: Record<string, unknown>[] }).asked);

// MARK: Seiten

test("Gesperrte Seite: iOS zeigt sie, Eingaben ändern nichts, Unlock macht sie wieder schreibbar", async ({ page }) => {
  await openShell(page);
  const id = await seed(page, "House rules", [{ id: "a", type: "text", text: "Shoes off" }, { id: "t", type: "toggle", text: "Quiet hours" }, { id: "k", type: "text", text: "After ten", parent: "t" }, { id: "d", type: "todo", text: "Sign" }], { props: { format: { locked: true } } });
  await opened(page, id);
  await expect(page.getByTestId("block-editor")).toHaveCount(0);
  expect(await part(page, "page")).toMatchObject({ title: "House rules", readOnly: true });
  expect(await shown(page)).toEqual(["locked: Unlock"]);
  // Tippen, abhaken, umbenennen: Das Web nimmt nichts davon an, und das Feld bekommt die Seite, wie sie ist.
  const { feed } = (await text(page))!, at = (await text(page))!.lines.findIndex((l) => l.runs?.[0]?.t === "Shoes off");
  expect(at).toBeGreaterThanOrEqual(0);
  await edit(page, { op: "text", from: 1, to: 1, insert: "XX" });
  await expect.poll(async () => (await text(page))!.ack).toBe(0);
  expect((await text(page))!.feed).toBe(feed);
  await edit(page, { op: "check", id: id + "-d" });
  await act(page, "page", "title", "Hacked");
  await act(page, "page", "icon", "🔥");
  expect((await block(page, id + "-a", id))!.text).toBe("Shoes off");
  expect((await block(page, id + "-d", id))!.props?.["checked"]).toBeUndefined();
  expect((await part(page, "page"))!.title).toBe("House rules");
  expect((await block(page, id))!.props?.["icon"]).toBeUndefined();
  // Aufklappen darf, wer liest. Die Seite erfährt davon nichts.
  await act(page, "page", "fold", id + "-t");
  await expect.poll(async () => (await text(page))!.lines.map((l) => l.runs?.map((r) => r.t).join(""))).toContain("After ten");
  expect((await block(page, id + "-t", id))!.props?.["isOpen"]).toBeUndefined();
  await act(page, "page", "note", "locked", "unlock");
  await expect.poll(async () => (await part(page, "page"))!["readOnly"]).toBeUndefined();
  expect(await shown(page)).toEqual([]);
  await expect.poll(async () => (await text(page))!.lines.map((l) => l.runs?.map((r) => r.t).join(""))).not.toContain("After ten");
  expect((await block(page, id))!.props?.["format"]).toBeUndefined();
  const start = (await text(page))!.lines.slice(0, at).reduce((n, l) => n + (l.runs?.map((r) => r.t).join("").length ?? 1) + 1, 0);
  await edit(page, { op: "text", from: start, to: start, insert: "Please: " });
  await expect.poll(async () => (await block(page, id + "-a", id))!.text).toBe("Please: Shoes off");
});

test("Seite im Papierkorb: Restore holt sie zurück, Delete forever fragt erst", async ({ page }) => {
  await openShell(page);
  const id = await seed(page, "Old plan", [{ id: "a", type: "text", text: "Paint the shed" }]);
  await opened(page, id);
  expect(await notes(page)).toEqual([]);
  await command(page, { op: "trash", ids: [id] });
  await expect.poll(() => shown(page)).toEqual(["trash: Restore, Delete forever"]);
  expect(await screen(page)).toBe("page:" + id);
  expect(await part(page, "page")).toMatchObject({ readOnly: true });
  expect((await notes(page))[0]!.lines).toEqual(["This page is in the Trash."]);
  await edit(page, { op: "text", from: 1, to: 1, insert: "XX" });
  await act(page, "page", "title", "Hacked");
  // Ein Knopf, den es hier nicht gibt, tut nichts.
  await act(page, "page", "note", "locked", "unlock");
  expect((await block(page, id + "-a", id))!.text).toBe("Paint the shed");
  await act(page, "page", "note", "trash", "restore");
  await expect.poll(() => shown(page)).toEqual([]);
  expect((await part(page, "page"))!.title).toBe("Old plan");
  // Spät angekommen: Die Seite liegt nicht mehr im Papierkorb, also löscht der alte Knopf nichts.
  await answers(page, true);
  await act(page, "page", "note", "trash", "forever");
  await page.waitForTimeout(200);
  expect(await asked(page)).toEqual([]);
  expect(await block(page, id)).toBeTruthy();
  await command(page, { op: "trash", ids: [id] });
  await expect.poll(() => shown(page)).toHaveLength(1);
  await answers(page, false);
  await act(page, "page", "note", "trash", "forever");
  await expect.poll(async () => (await asked(page)).length).toBe(1);
  expect((await asked(page))[0]).toMatchObject({ title: "Delete this page forever?", action: "Delete forever", danger: true });
  expect(await screen(page)).toBe("page:" + id);
  await answers(page, true);
  await act(page, "page", "note", "trash", "forever");
  await expect(page).toHaveURL(/#trash/);
  await go(page, "page-" + id);
  await expect.poll(async () => ((await part(page, "panel"))?.["empty"] as { title: string } | undefined)?.title).toBe("This page was deleted");
});

test("Import, Meeting und Datenbank: was iOS liest und was im Web bleibt", async ({ page }) => {
  await openShell(page);
  const waiting = await seed(page, "From Notion", [{ id: "a", type: "text", text: "Soon" }], { importPending: "api" });
  await opened(page, waiting);
  expect(await shown(page)).toEqual(["importing:"]);
  expect((await notes(page))[0]!.lines[0]).toContain("still importing from Notion");
  // Eine gesperrte Besprechung zeichnet iOS wie jede andere Seite, nur zum Lesen.
  const held = await seed(page, "Retro", [{ id: "h", type: "meeting" }], { props: { format: { locked: true } } });
  await go(page, "page-" + held);
  await expect.poll(() => screen(page), { timeout: 15000 }).toBe("page:" + held);
  expect((await shown(page))[0]).toContain("Unlock");
  // Ein Transkript ohne seine Besprechung in einem zugeklappten Abschnitt: Beim Lesen lässt er sich öffnen, also zeichnet gleich das Web.
  const meeting = await seed(page, "Standup", [{ id: "t", type: "toggle", text: "Notes" }, { id: "m", type: "transcript", parent: "t" }], { props: { format: { locked: true } } });
  await go(page, "page-" + meeting);
  await expect(page.getByTestId("block-editor")).toBeVisible();
  await expect.poll(() => screen(page)).toBeUndefined();
  await expect(page.locator(".page-locked", { hasText: "Locked" })).toBeVisible();
  await command(page, { op: "trash", ids: [meeting] });
  await expect(page.getByText("This page is in the Trash.")).toBeVisible();
  expect(await screen(page)).toBeUndefined();
  const db = await command(page, { op: "createDatabase", rows: 2, title: "Books" });
  await go(page, "page-" + db);
  await expect.poll(() => screen(page), { timeout: 15000 }).toMatch(/^list:/);
  await command(page, { op: "trash", ids: [db] });
  await expect.poll(() => shown(page, "list")).toEqual(["trash: Restore, Delete forever"]);
  await act(page, "list", "button", "trash", "restore");
  await expect.poll(() => shown(page, "list")).toEqual([]);
  expect((await block(page, db))!.trashedAt).toBeUndefined();
});

test("Eine Seite lädt nicht: iOS sagt es und versucht es noch einmal", async ({ page }) => {
  await openShell(page);
  const id = await seed(page, "Later", [{ id: "a", type: "text", text: "Here after all" }]);
  await page.evaluate((id) => {
    const { client } = (window as unknown as W).__based, was = client.openPage.bind(client);
    let left = 1;
    client.openPage = (p) => (p === id && left-- > 0 ? Promise.reject(new Error("Storage is busy")) : was(p));
  }, id);
  await go(page, "page-" + id);
  await expect.poll(async () => (await part(page, "panel"))?.["empty"]).toMatchObject({ title: "Couldn’t open this page", button: "Try again" });
  expect(((await part(page, "panel"))!["empty"] as { text: string }).text).toContain("Storage is busy");
  await act(page, "panel", "press", "go");
  await expect.poll(() => screen(page), { timeout: 15000 }).toBe("page:" + id);
  expect((await text(page))!.lines.map((l) => l.runs?.[0]?.t)).toContain("Here after all");
});

// MARK: Chat

test("Projekt-Chat: ohne Projekt und mit ruhendem Projekt", async ({ page }) => {
  await openShell(page);
  await go(page, "chat-project/missing");
  await expect.poll(() => screen(page), { timeout: 20000 }).toBe("panel:gone/project-chat/missing");
  expect((await part(page, "panel"))!["empty"]).toMatchObject({ title: "This project is unavailable", button: "General chat" });
  const id = await page.evaluate(async () => {
    const { client } = (window as unknown as W).__based, p = await client.agents({ op: "createProject", name: "Garden" });
    await client.agents({ op: "createTask", projectID: p.id, input: "Order the seeds" });
    return p.id;
  });
  await expect.poll(async () => ((await part(page, "panel"))!["empty"] as { button: string }).button).toBe("Choose context…");
  await act(page, "panel", "press", "go");
  await expect.poll(async () => (await part(page, "form"))?.title).toBe("Context");
  await act(page, "form", "close");
  // Ein laufendes Projekt mit seinem Feld zeichnet das Web.
  await go(page, "chat-project/" + id);
  await expect(page.getByTestId("chat-page")).toBeVisible();
  await expect.poll(() => screen(page)).toBeUndefined();
  await page.evaluate((id) => (window as unknown as W).__based.client.agents({ op: "updateProject", id, patch: { status: "paused" } }), id);
  await expect.poll(() => screen(page)).toBe("chat:project");
  const chat = (await part(page, "chat"))!;
  expect(chat.title).toBe("Garden");
  expect(chat["field"]).toBeUndefined();
  expect(chat["notes"]).toMatchObject([{ id: "status", lines: ["This project is paused."] }]);
  const turns = (await part(page, "turns")) as unknown as { all: { kind: string; runs?: { t: string }[] }[] };
  expect(turns.all[0]).toMatchObject({ kind: "ask", runs: [{ t: "Order the seeds" }] });
  await act(page, "chat", "button", "status", "project");
  await expect(page).toHaveURL(new RegExp("#project"));
});

test("Artefakt: Leiste von iOS, das Artefakt in seiner eigenen Ansicht", async ({ page }) => {
  await openShell(page);
  await go(page, "chat");
  await expect.poll(async () => (await part(page, "list"))?.["page"], { timeout: 20000 }).toBe("chats");
  await page.waitForFunction(() => "__basedChat" in globalThis);
  await page.evaluate(() => (globalThis as unknown as { __basedChat: { useScript(s: unknown, d: number): void } }).__basedChat.useScript([{ text: "Here.\n\n```html\n<!doctype html><title>Budget</title><p>Rent</p><input id=rent>\n```" }], 0));
  await act(page, "list", "clear");
  await expect.poll(() => screen(page)).toBe("chat:main");
  await act(page, "chat", "send", "/artifact a budget");
  type Turn = { id: string; kind: string; pieces?: { id: string; artifact?: { title: string } }[] };
  const card = async () => ((await part(page, "turns")) as unknown as { all: Turn[] } | undefined)?.all.flatMap((t) => (t.pieces ?? []).filter((p) => p.artifact).map((p) => [t.id, p.id] as const))[0];
  await expect.poll(card).toBeTruthy();
  await act(page, "chat", "artifact", ...(await card())!);
  await expect.poll(() => screen(page)).toBeUndefined();
  await expect.poll(async () => ((await bars(page)) as { title?: string } | undefined)?.title).toBe("Budget");
  const labels = async () => (await bars(page))!.actions.map((a) => a.label);
  await expect.poll(labels).toEqual(["View source", "More"]);
  // Ein Rahmen im Web bliebe leer (BasedApp.swift, BundleHost.swift): Hier ist nur Platz, die Seite holt sich die Hülle.
  const frame = page.getByTestId("artifact-place");
  await expect(frame).toBeVisible();
  await expect(page.locator(".artifact-panel iframe")).toHaveCount(0);
  type Frame = { id: string; shown: boolean; x: number; y: number; width: number; height: number };
  const shown = async () => (await part(page, "frame")) as unknown as Frame | null;
  await expect.poll(async () => { const at = await shown(), box = (await frame.boundingBox())!; return !!at && Math.abs(at.y - box.y) < 1 && Math.abs(at.height - box.height) < 1; }).toBe(true);
  const first = (await shown())!;
  expect(first.shown).toBe(false);
  await expect(page.getByText("Loading preview…")).toBeVisible();
  const html = (await ask(page, "frame", "document", first.id)) as string;
  expect(html).toContain("<p>Rent</p>");
  expect(html).toContain("default-src 'none'");
  expect(await ask(page, "frame", "document", "another")).toBeNull();
  await act(page, "frame", "ready", first.id);
  await expect.poll(async () => (await shown())?.shown).toBe(true);
  await expect(page.getByText("Loading preview…")).toHaveCount(0);
  // Hell und Dunkel: dieselbe Seite, nur ihre Farben kommen nach (Astra F131).
  expect(first).not.toHaveProperty("look");
  await page.evaluate(() => { document.documentElement.dataset["theme"] = document.documentElement.dataset["theme"] === "dark" ? "light" : "dark"; });
  await expect.poll(async () => (await shown() as { look?: string } | null)?.look).toContain("color-scheme:");
  expect((await shown())!.id).toBe(first.id);
  // Der Gerätespeicher steht im Menü und nimmt der Seite keinen Platz.
  await expect(page.getByText("Remember app state")).toHaveCount(0);
  await act(page, "frame", "said", first.id, JSON.stringify({ basedPreview: { kind: "blank", on: true } }));
  await expect(page.getByTestId("artifact-problem")).toContainText("This page is empty");
  await expect.poll(async () => (await shown())?.shown).toBe(false);
  await act(page, "frame", "said", first.id, JSON.stringify({ basedPreview: { kind: "blank", on: false } }));
  await expect.poll(async () => (await shown())?.shown).toBe(true);
  // Stehen geblieben: ein Satz und ein neuer Versuch, der wieder eine eigene Seite ist.
  await act(page, "frame", "stopped", first.id);
  await expect(page.getByTestId("artifact-problem")).toContainText("This preview stopped working");
  await expect.poll(shown).toBeNull();
  await page.getByTestId("artifact-problem").getByText("Try again").click();
  await expect.poll(async () => (await shown())?.id).toBeTruthy();
  expect((await shown())!.id).not.toBe(first.id);
  await act(page, "frame", "ready", (await shown())!.id);
  await expect(page.locator(".artifact-panel > header")).toHaveCount(0);
  await expect(page.locator(".artifact-panel > footer")).toHaveCount(0);
  await expect(page.locator(".artifact-panel .area-actions")).toBeHidden();
  const box = (await frame.boundingBox())!;
  expect(box.width).toBeGreaterThan(360);
  expect(box.height).toBeGreaterThan(500);
  await press(page, "View source");
  await expect(page.locator(".artifact-panel pre")).toContainText("<title>Budget</title>");
  await expect.poll(shown).toBeNull();
  await expect.poll(labels).toEqual(["View preview", "More"]);
  await pick(page, "Edit source");
  await expect.poll(labels).toEqual(["Save version", "More"]);
  await page.locator(".artifact-panel textarea").fill("<!doctype html><title>Budget</title><p>Rent and food</p>");
  await press(page, "Save version");
  await pick(page, "Version history…");
  await expect.poll(async () => (await part(page, "form"))?.title).toBe("Version history");
  await act(page, "form", "close");
  await pick(page, "Remember app state");
  await expect(page.getByText("Inputs are kept on this device from now on.")).toBeVisible();
  await back(page);
  await expect.poll(() => screen(page)).toBe("chat:main");
  await expect.poll(shown).toBeNull();
});

// MARK: Mail

test("Mail: eine Suche speichern, ändern und löschen, als Blatt", async ({ page }) => {
  await page.addInitScript(installMailFake, { accounts: 2, marks: true } as MailFakeOptions);
  await openShell(page);
  await go(page, "mail");
  await expect.poll(async () => !!(await part(page, "list")), { timeout: 20000 }).toBe(true);
  type Item = { id: string; value?: string; on?: boolean; problem?: string; choices?: { id: string; label: string }[] };
  const items = async () => ((await part(page, "form"))?.sections as unknown as { items: Item[] }[] | undefined)?.flatMap((s) => s.items) ?? [];
  const item = async (id: string) => (await items()).find((i) => i.id === id);
  const title = async () => (await part(page, "form"))?.title;
  const calls = (method: string) => page.evaluate((m) => (window as unknown as { __mailFake: MailFakeControl }).__mailFake.calls.filter((c) => c.method === m).map((c) => c.args), method);
  await act(page, "list", "search", "from:jonas");
  await expect.poll(() => shown(page, "list")).toEqual([expect.stringMatching(/^save:/)]);
  const button = (await notes(page, "list"))[0]!.buttons[0]!.id;
  await act(page, "list", "button", "save", button);
  await expect.poll(title).toBe("Save search");
  await expect(page.getByTestId("mail-saved-form")).toHaveCount(0);
  expect(await item("q")).toMatchObject({ value: "from:jonas" });
  await act(page, "form", "set", "q", "");
  await act(page, "form", "save");
  await expect.poll(async () => (await item("q"))?.problem).toBe("Enter something to search for.");
  await act(page, "form", "set", "q", "from:jonas");
  await act(page, "form", "set", "name", "Jonas");
  await act(page, "form", "set", "to", (await item("to"))!.choices!.find((c) => c.label === "Archive")!.id);
  await act(page, "form", "set", "read", true);
  await expect.poll(async () => (await item("read"))?.on).toBe(true);
  await act(page, "form", "save");
  await expect.poll(async () => (await calls("saveSearch"))[0]).toEqual([{ name: "Jonas", q: "from:jonas", apply: { to: "archive", read: true } }]);
  await expect.poll(title).toBeUndefined();
  await expect.poll(() => shown(page, "list")).toEqual(["saved: Edit"]);
  await act(page, "list", "button", "saved", "edit");
  await expect.poll(title).toBe("Edit saved search");
  expect(await item("name")).toMatchObject({ value: "Jonas" });
  await act(page, "form", "press", "delete");
  await expect.poll(async () => (await calls("deleteSearch")).length).toBe(1);
  await expect.poll(title).toBeUndefined();
});

// MARK: Gast

test.describe("Gast", () => {
  const webPort = Number(process.env["BASED_E2E_PORT"] ?? 4173), TOKEN = "e2e-still-token-0123456789", WIKI = "11111111-1111-4111-8111-111111111111", LINE = "22222222-2222-4222-8222-222222222222";
  const owner = { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json", "X-Based-Protocol": "3" };
  let server: ChildProcess, dataDir = "", url = "";
  // eslint-disable-next-line no-empty-pattern -- Playwright verlangt das Objektmuster
  test.beforeAll(async ({}, info) => {
    const port = 11_050 + webPort + (info.project.name === "webkit" ? 100 : 0);
    url = `http://127.0.0.1:${port}`;
    dataDir = mkdtempSync(join(tmpdir(), "based-e2e-still-"));
    server = spawn("pnpm", ["exec", "tsx", "src/main.ts", "--db", join(dataDir, "based.sqlite"), "--port", String(port), "--host", "127.0.0.1", "--public-url", `http://localhost:${webPort}`], {
      cwd: fileURLToPath(new URL("../../server", import.meta.url)), env: { ...process.env, BASED_TOKEN: TOKEN, BASED_LOG_LEVEL: "warning" }, stdio: ["ignore", "ignore", "inherit"],
    });
    await expect.poll(() => fetch(url + "/health").then((r) => r.ok, () => false), { timeout: 30000 }).toBe(true);
    const stamp = { millis: Date.now(), counter: 0, node: "owner" };
    const made = (id: string, type: string, parent: string, words: string) => ({ kind: "block", data: { id, type, parent, sk: "a0", text: words, createdAt: 0, updatedAt: 0, stamp } });
    const r = await fetch(url + "/sync/v2/push", { method: "POST", headers: owner, body: JSON.stringify({ deletions: [], records: [made(WIKI, "page", "w", "Team Wiki"), made(LINE, "text", "b:" + WIKI, "Welcome to the shared wiki")] }) });
    expect(r.ok).toBe(true);
  });
  test.afterAll(() => { server?.kill(); if (dataDir) rmSync(dataDir, { recursive: true, force: true }); });

  test("sieht die geteilte Seite in iOS, kann sie nur lesen und bekommt gesagt, wenn sie fehlt", async ({ page }) => {
    const made = await fetch(url + "/share/v1/links", { method: "POST", headers: owner, body: JSON.stringify({ pageID: WIKI, kind: "access", role: "view" }) });
    const { secret } = (await made.json()) as { secret: string };
    await installShell(page);
    await page.goto("/#/share/" + encodeURIComponent(`${url}/s/${secret}`));
    await expect(page).toHaveURL(/\?guest=[0-9a-f]{16}/);
    await expect.poll(() => screen(page), { timeout: 30000 }).toBe("page:" + WIKI);
    await expect.poll(async () => (await text(page))?.lines.map((l) => l.runs?.[0]?.t)).toEqual(["Welcome to the shared wiki"]);
    expect(await part(page, "page")).toMatchObject({ readOnly: true });
    await expect.poll(() => shown(page)).toEqual(["shared:"]);
    const b = (await bars(page))!;
    expect(b).toMatchObject({ tab: "home", root: true });
    expect(b.creates).toBeFalsy();
    expect(b.ask).toBeUndefined();
    await edit(page, { op: "text", from: 0, to: 0, insert: "XX" });
    await expect.poll(async () => (await text(page))!.ack).toBe(0);
    expect((await block(page, LINE, WIKI))!.text).toBe("Welcome to the shared wiki");
    // Eine Seite, die nie geteilt war, und der Weg zurück.
    await go(page, "page-33333333-3333-4333-8333-333333333333");
    await expect.poll(() => screen(page)).toMatch(/^panel:gone\/guest\//);
    expect(((await part(page, "panel"))!["empty"] as { button: string }).button).toBeTruthy();
    await act(page, "panel", "press", "go");
    await expect.poll(() => screen(page)).toBe("page:" + WIKI);
  });
});
