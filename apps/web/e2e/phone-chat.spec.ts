// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Den Chat zeichnet in der iPhone-App SwiftUI (Elijá, 25.12.2026: „Die gesamte iPhone App gehört in Swift ui gebaut“).
// Geprüft wird, was das Web beschreibt und was ein Tipp dort bewirkt.
import { expect, test, type Page } from "@playwright/test";
import { act, back, bars, openShell, part, tab, type Row, type Shell } from "./native-shell.js";

test.use({ viewport: { width: 402, height: 874 }, hasTouch: true, timezoneId: "Europe/Vienna" });

type Choice = { id: string; label: string; on?: boolean; disabled?: true; choices?: Choice[] };
type Note = { id: string; title?: string; lines: string[]; buttons: Choice[] };
type Step = { id: string; label: string; state: string; target?: string; open?: true; undo?: string; note?: string };
type Turn = { id: string; kind: string; runs?: { t: string; link?: string }[]; tag?: string; label?: string; pieces?: { id: string; blocks?: { kind: string; text?: string }[]; steps?: Step[]; artifact?: { title: string } }[]; version?: { at: number; count: number; label?: string }; activity?: { label: string; live?: true; open?: boolean }; lines?: string[]; notes?: Note[]; tools?: Choice[] };
type Chat = { title: string; notes: Note[]; queue: { id: string; text: string }[]; empty?: { title: string }; approval?: { key: string; action: string; title: string; checked: boolean }; field: { draft: { id: string; text: string; rev: number; over?: string[] }; suggest: Row[]; menu: Choice[]; model: string; running?: true; send: boolean; placeholder: string } };
type List = { page: string; empty?: { title: string; button?: string }; sections: { id: string; title?: string; rows: Row[] }[] };

const chat = (page: Page) => part(page, "chat") as unknown as Promise<Chat | null>;
const list = (page: Page) => part(page, "list") as unknown as Promise<List | null>;
const turns = async (page: Page) => ((await part(page, "turns")) as unknown as { all: Turn[] } | undefined)?.all ?? [];
const answer = async (page: Page) => (await turns(page)).findLast((t) => t.kind === "answer");
const words = async (page: Page) => (await answer(page))?.pieces?.flatMap((p) => p.blocks ?? []).map((b) => b.text).join("\n") ?? "";
/** Die eigenen Gespräche; darüber steht immer der Hauptagent. */
const own = async (page: Page) => (await list(page))?.sections.filter((s) => s.id !== "main") ?? [];
const rows = async (page: Page) => (await own(page)).flatMap((s) => s.rows);
const ask = <T,>(page: Page, ...values: unknown[]) => page.evaluate((v) => (window as unknown as Shell).basedScreens!.act(...v) as T, values);
const press = (page: Page, label: string) => page.evaluate((l) => { const s = window as unknown as Shell; s.basedBars!["press"]!(s.bars!.actions.find((a) => a.label === l)!.id); }, label);
const pick = (page: Page, label: string) => page.evaluate((l) => {
  const s = window as unknown as Shell, id = s.bars!.actions.find((a) => a.label === "More")!.id;
  const items = s.basedBars!["menu"]!(id) as { label?: string }[];
  s.basedBars!["pick"]!(id, items.findIndex((i) => i.label === l));
}, label);
const script = (page: Page, steps: unknown, delay = 0) => page.evaluate(([s, d]) => (globalThis as unknown as { __basedChat: { useScript(s: unknown, d: number): void } }).__basedChat.useScript(s, d as number), [steps, delay] as const);

async function openChats(page: Page) {
  await openShell(page);
  await page.evaluate(() => { location.hash = "chat"; });
  await expect.poll(async () => (await list(page))?.page, { timeout: 20000 }).toBe("chats");
  await page.waitForFunction(() => "__basedChat" in globalThis);
}
async function newChat(page: Page, steps: unknown, delay = 0) {
  await openChats(page);
  await script(page, steps, delay);
  await act(page, "list", "clear");
  await expect.poll(async () => (await bars(page))?.screen).toBe("chat:main");
}

test("Ohne Gespräch: Liste, neues Gespräch, Frage und Antwort", async ({ page }) => {
  await openChats(page);
  expect((await list(page))!.empty).toMatchObject({ title: "No chats yet", button: "New chat" });
  // Die Leisten kommen ein Bild nach der Liste (mobile/nativeBars.ts).
  await expect.poll(() => bars(page)).toMatchObject({ screen: "list:chats", covered: false });
  expect((await bars(page))!.actions.map((a) => a.label)).toContain("New chat");
  await script(page, [{ text: "Lisbon is **sunny**.\n\n- Pack light\n- Bring sunscreen" }]);
  await press(page, "New chat");
  await expect.poll(async () => (await bars(page))?.screen).toBe("chat:main");
  expect((await bars(page))!.ask).toBeUndefined();
  expect((await chat(page))!.empty).toMatchObject({ title: "New chat" });
  await act(page, "chat", "type", "How is Lisbon?", 14);
  await act(page, "chat", "send", "How is Lisbon?");
  await expect.poll(() => words(page)).toBe("Lisbon is **sunny**.\nPack light\nBring sunscreen");
  expect((await turns(page))[0]).toMatchObject({ kind: "ask", runs: [{ t: "How is Lisbon?" }] });
  expect((await chat(page))!.field.draft.text).toBe("");
  // Aus einem anderen Gespräch abgeschickt, während sich dieses öffnete: Es kommt hier nicht an.
  const from = (seat: string, ...rest: unknown[]) => page.evaluate(([at, ...values]) => { (window as unknown as { basedScreens: { from(...v: unknown[]): unknown } }).basedScreens.from("chat", at, ...values); }, [seat, ...rest] as unknown[]);
  await from('["chat","another"]', "send", "Meant for another chat");
  await from((await chat(page))!.field.draft.id, "type", "Meant for this one", 18);
  await expect.poll(() => page.locator("textarea[hidden]").first().inputValue()).toBe("Meant for this one");
  expect(JSON.stringify(await turns(page))).not.toContain("another chat");
  expect((await answer(page))!.tools!.map((t) => t.id)).toEqual(expect.arrayContaining(["copy", "again", "shorter", "simpler", "page", "fork"]));
  await expect(page.locator(".chat-main, .chat-composer")).toHaveCount(0);
  // Zurück führt zur Liste, dort steht das Gespräch.
  await back(page);
  await expect.poll(async () => (await bars(page))?.screen).toBe("list:chats");
  await expect.poll(async () => (await rows(page)).length).toBe(1);
  const [row] = await rows(page);
  await act(page, "list", "tap", row!.id);
  await expect.poll(async () => (await turns(page)).length).toBe(2);
});

test("Eine laufende Antwort schickt nur sich selbst; Stop und Warteschlange", async ({ page }) => {
  await newChat(page, [[{ text: "First answer." }], [{ text: "one two three four five six seven" }, { hold: true }], [{ text: "Third." }]], 5);
  await act(page, "chat", "send", "First");
  await expect.poll(() => words(page)).toBe("First answer.");
  await page.evaluate(() => { (window as unknown as { turnsSent: string[][] }).turnsSent = []; });
  await act(page, "chat", "send", "Second");
  await expect.poll(() => words(page)).toContain("seven");
  await expect.poll(async () => (await chat(page))!.field.running).toBe(true);
  expect((await answer(page))!.activity).toMatchObject({ label: "Writing", live: true });
  const first = (await turns(page))[0]!.id;
  const sent = await page.evaluate(() => (window as unknown as { turnsSent: string[][] }).turnsSent);
  expect(sent.length).toBeGreaterThan(0);
  expect(sent.flat().filter((id) => id === first).length).toBeLessThanOrEqual(2);
  await act(page, "chat", "send", "Third");
  await expect.poll(async () => (await chat(page))!.queue.map((q) => q.text)).toEqual(["Third"]);
  await act(page, "chat", "drop", (await chat(page))!.queue[0]!.id);
  await expect.poll(async () => (await chat(page))!.queue).toEqual([]);
  await act(page, "chat", "stop");
  await expect.poll(async () => (await answer(page))?.lines).toContain("Stopped.");
  await expect.poll(async () => (await chat(page))!.field.running).toBeUndefined();
});

test("Freigabe: ein Schritt wartet, Allow führt ihn aus, Undo nimmt ihn zurück", async ({ page }) => {
  await newChat(page, [{ tool: "create_page", input: { title: "Trip plan", markdown: "Flights booked" } }, { text: "Done." }]);
  await act(page, "chat", "send", "Plan the trip");
  await expect.poll(async () => (await chat(page))?.approval?.action).toBe("wants to create page");
  const { key, title } = (await chat(page))!.approval!;
  expect(title).toBe("Trip plan");
  // Astra 11: wohin sie kommt und was in ihr steht, keine Liste von Blöcken.
  expect((await chat(page))!.approval).toMatchObject({ fields: [{ label: "In", value: "Private" }], body: "Flights booked" });
  // Astra 25: die Karte sagt, worum es geht; derselbe Schritt steht erst da, wenn man die Schritte öffnet.
  // Der Verlauf geht höchstens alle 80 ms hinaus, die Freigabe sofort: Die Antwort kann etwas später kommen.
  await expect.poll(async () => !!(await answer(page))).toBe(true);
  expect((await answer(page))!.pieces ?? []).toEqual([]);
  await act(page, "chat", "details", (await answer(page))!.id);
  await expect.poll(async () => (await answer(page))!.pieces?.[0]?.steps?.[0]).toMatchObject({ label: "Create page", state: "needs", target: "Trip plan" });
  // Ein Tipp, der etwas anderes gelesen hat, zählt nicht.
  await act(page, "chat", "answer", "other|x", true, false);
  expect((await chat(page))!.approval).toBeDefined();
  await act(page, "chat", "answer", key, true, false);
  await expect.poll(async () => (await answer(page))?.pieces?.[0]?.steps?.[0]?.state).toBe("done");
  expect((await chat(page))!.approval).toBeUndefined();
  await expect.poll(() => words(page)).toBe("Done.");
  const at = (await answer(page))!, step = at.pieces![0]!.steps![0]!;
  expect(step).toMatchObject({ open: true, undo: "ready" });
  await act(page, "chat", "undo", at.id, step.id);
  await expect.poll(async () => (await answer(page))?.pieces?.[0]?.steps?.[0]?.note).toBeTruthy();
});

test("Fehler, Retry, neue Fassung und Blättern", async ({ page }) => {
  await newChat(page, [[{ fail: "HTTP 529: Overloaded" }], [{ text: "Here you go." }], [{ text: "Shorter now." }]]);
  await act(page, "chat", "send", "Try this");
  await expect.poll(async () => (await answer(page))?.notes?.[0]).toMatchObject({ title: "The answer failed", lines: ["HTTP 529: Overloaded"] });
  await act(page, "chat", "note", (await answer(page))!.id, "error", "retry");
  await expect.poll(() => words(page)).toBe("Here you go.");
  await act(page, "chat", "tool", (await answer(page))!.id, "shorter");
  await expect.poll(() => words(page)).toBe("Shorter now.");
  const id = (await answer(page))!.id, version = (await answer(page))!.version!;
  expect(version).toMatchObject({ label: "Shorter" });
  await act(page, "chat", "version", id, version.at - 1);
  await expect.poll(() => words(page)).toBe("Here you go.");
  expect(await ask(page, "chat", "tool", id, "copy")).toEqual({ copy: "Here you go." });
  // Es gilt die Fassung, die beim Tippen dastand, nicht die, zu der inzwischen geblättert ist.
  expect(await ask(page, "chat", "tool", id, "copy", version.at)).toEqual({ copy: "Shorter now." });
  expect(await ask(page, "chat", "tool", id, "copy", 9)).toBeNull();
});

test("Befehle, Bearbeiten und das Menü am Feld", async ({ page }) => {
  await newChat(page, [{ text: "Fine." }]);
  await act(page, "chat", "type", "/re", 3);
  await expect.poll(async () => (await chat(page))!.field.suggest.map((r) => r.id)).toEqual(expect.arrayContaining(["/research", "/remember", "/retry"]));
  await act(page, "chat", "tap", "/research");
  await expect.poll(async () => (await chat(page))!.field.draft.text).toBe("/research ");
  await act(page, "chat", "send", "/research best CRM");
  await expect.poll(async () => (await turns(page))[0]).toMatchObject({ tag: "Deep research", runs: [{ t: "best CRM" }] });
  // Ohne Websuche scheitert sie, und das steht da.
  await expect.poll(async () => (await answer(page))?.tools?.length || (await answer(page))?.notes?.length || 0).toBeGreaterThan(0);
  // Die Meldung kann da sein, bevor der Lauf endet; so lange ist „Edit message“ gesperrt.
  await expect.poll(async () => (await turns(page))[0]!.tools?.find((t) => t.id === "edit")).toEqual({ id: "edit", label: "Edit message", symbol: "pencil" });
  await act(page, "chat", "tool", (await turns(page))[0]!.id, "edit");
  await expect.poll(async () => (await chat(page))!.notes.map((n) => n.id)).toContain("editing");
  expect((await chat(page))!.field.draft.text).toContain("best CRM");
  await act(page, "chat", "button", "editing", "cancel");
  await expect.poll(async () => (await chat(page))!.field.draft.text).toBe("");
  const permission = (await chat(page))!.field.menu.find((m) => m.id === "permission")!;
  const other = permission.choices!.find((c) => !c.on)!;
  await act(page, "chat", "menu", "permission", other.id);
  await expect.poll(async () => (await chat(page))!.field.menu.find((m) => m.id === "permission")!.choices!.find((c) => c.on)!.id).toBe(other.id);
  await act(page, "chat", "model");
  await expect.poll(async () => (await part(page, "form"))?.title).toBe("Model");
});

test("Commands lässt stehen, was schon geschrieben ist; ein zweites Send zählt nicht", async ({ page }) => {
  await newChat(page, [[{ text: "Hi." }], [{ text: "Fine." }]], 400);
  // Die erste Nachricht macht aus dem leeren Feld ein Gespräch, und das hat sein eigenes Feld. Hier geht es um ein Feld, das bleibt.
  await act(page, "chat", "type", "Hey", 3);
  await act(page, "chat", "send", "Hey");
  await expect.poll(() => words(page)).toBe("Hi.");
  await expect.poll(async () => (await chat(page))!.field.running).toBeUndefined();
  const field = async () => (await chat(page))!.field.draft, form = () => part(page, "form") as unknown as Promise<{ id: string; title: string; sections: { items: { id: string; label: string }[] }[] } | null>;
  const choose = async (label: string) => {
    await act(page, "chat", "menu", "commands");
    await expect.poll(async () => (await form())?.title).toBe("Commands");
    await act(page, "form", "press", (await form())!.sections.flatMap((s) => s.items).find((i) => i.label === label)!.id);
    await expect.poll(form).toBeNull();
  };
  await act(page, "chat", "menu", "commands");
  await expect.poll(async () => (await field()).text).toBe("/");
  await act(page, "chat", "type", "best CRM", 8);
  await choose("/research");
  await expect.poll(async () => (await field()).text).toBe("/research best CRM");
  await act(page, "chat", "type", "Hello", 5);
  const { rev } = await field();
  await act(page, "chat", "send", "Hello", rev);
  await act(page, "chat", "send", "Hello", rev);
  await expect.poll(async () => (await field()).rev).toBeGreaterThan(rev);
  expect(await field()).toMatchObject({ text: "", over: ["Hello"] });
  await expect.poll(() => words(page)).toBe("Fine.");
  expect((await turns(page)).filter((t) => t.kind === "ask")).toHaveLength(2);
  expect((await chat(page))!.queue).toEqual([]);
});

test("„Send anyway“ gilt dem Text, nach dem gefragt wurde, nicht dem, der inzwischen dasteht", async ({ page }) => {
  await page.addInitScript(() => { localStorage.setItem("based.brain", JSON.stringify({ redact: { check: true } })); });
  await newChat(page, []);
  await page.evaluate(() => (globalThis as unknown as { __basedBrain: { useEcho(): void } }).__basedBrain.useEcho());
  const seen = () => page.evaluate(() => (globalThis as unknown as { __basedBrain: { seen: string[] } }).__basedBrain.seen);
  const check = async () => (await chat(page))!.notes.find((n) => n.id.startsWith("privacy:"))?.id;
  await act(page, "chat", "send", "Mail anna@example.org");
  await expect.poll(check).toBeTruthy();
  const first = await check();
  await act(page, "chat", "type", "Mail bob@example.org", 20);
  await act(page, "chat", "button", first, "raw");
  await expect.poll(check).toBeUndefined();
  expect((await chat(page))!.field.draft.text).not.toBe("Mail anna@example.org");
  expect(await seen()).toEqual([]);
  // Gesendet fragt es neu. Ein später Tipp auf die alte Rückfrage beantwortet die neue nicht.
  await act(page, "chat", "send", "Mail bob@example.org");
  await expect.poll(check).toBeTruthy();
  await act(page, "chat", "button", first, "raw");
  expect(await seen()).toEqual([]);
  await act(page, "chat", "button", await check(), "raw");
  await expect.poll(seen).toEqual(["Mail bob@example.org"]);
});

test("Ein Menü aus dem vorigen Gespräch gilt nicht im nächsten", async ({ page }) => {
  await newChat(page, [[{ text: "From the first chat." }], [{ text: "From the second chat." }]]);
  await act(page, "chat", "send", "First question");
  await expect.poll(() => words(page)).toBe("From the first chat.");
  const [question, reply] = (await turns(page)).map((t) => t.id);
  await press(page, "New chat");
  await expect.poll(async () => (await turns(page)).length).toBe(0);
  await act(page, "chat", "send", "Second question");
  await expect.poll(() => words(page)).toBe("From the second chat.");
  await expect.poll(async () => (await turns(page))[0]!.tools?.find((t) => t.id === "edit")?.disabled ?? false).toBe(false);
  // Beide stehen an derselben Stelle ihres Gesprächs; der Tipp von vorhin darf die zweite weder kopieren noch ändern.
  expect(await ask(page, "chat", "tool", reply, "copy") ?? null).toBeNull();
  await act(page, "chat", "tool", question, "edit");
  expect(await ask(page, "chat", "tool", (await turns(page))[1]!.id, "copy")).toEqual({ copy: "From the second chat." });
  expect((await chat(page))!.notes.map((n) => n.id)).not.toContain("editing");
  await act(page, "chat", "tool", (await turns(page))[0]!.id, "edit");
  await expect.poll(async () => (await chat(page))!.notes.map((n) => n.id)).toContain("editing");
});

test("Umbenennen, Anheften, Suchen und Löschen", async ({ page }) => {
  await newChat(page, [{ text: "Zebra crossing" }]);
  await act(page, "chat", "send", "Where is it?");
  await expect.poll(() => words(page)).toBe("Zebra crossing");
  await expect.poll(async () => (await bars(page))!.actions.map((a) => a.label)).toContain("More");
  await pick(page, "Rename…");
  await expect.poll(async () => (await part(page, "form"))?.title).toBe("Rename chat");
  await act(page, "form", "set", "name", "Street signs");
  await act(page, "form", "save");
  await expect.poll(async () => (await chat(page))!.title).toBe("Street signs");
  await back(page);
  await expect.poll(async () => (await rows(page))[0]?.title).toBe("Street signs");
  await act(page, "list", "action", (await rows(page))[0]!.id, "pin");
  await expect.poll(async () => (await own(page))[0]?.title).toBe("Pinned");
  await act(page, "list", "search", "zebra");
  await expect.poll(async () => (await own(page))[0]?.id).toBe("hits");
  await act(page, "list", "tap", (await rows(page))[0]!.id);
  await expect.poll(async () => (await part(page, "chat"))?.["focus"]).toMatchObject({ at: (await answer(page))!.id });
  await back(page);
  // Zurück steht wieder die ganze Liste, die Suche ist vorbei.
  await expect.poll(async () => (await own(page))[0]?.id).toBe("pinned");
  await act(page, "list", "action", (await rows(page))[0]!.id, "delete");
  await expect.poll(async () => (await list(page))!.empty?.title).toBe("No chats yet");
  await expect(page.locator(".based-toast")).toBeVisible();
});

test("Bilder: eigene kommen über die Hülle, fremde erst auf Wunsch und nie von selbst", async ({ page }) => {
  const asked: string[] = [];
  await page.route("https://*.pictures.example/**", (route) => { asked.push(route.request().url()); return route.abort(); });
  await newChat(page, [{ text: "The rooms:\n\n![Floor plan](data:image/png;base64,iVBORw0KGgo=)\n\n![Van](https://www.pictures.example/van.png) is booked." }]);
  await act(page, "chat", "send", "Show me the rooms");
  await expect.poll(async () => (await answer(page))?.pieces?.flatMap((p) => p.blocks ?? [])).toEqual([
    { kind: "text", text: "The rooms:" }, { kind: "image", src: "data:image/png;base64,iVBORw0KGgo=", text: "Floor plan" },
    { kind: "image", src: "https://www.pictures.example/van.png", text: "Van", host: "pictures.example" }, { kind: "text", text: "is booked." }]);
  // Über das Web lädt die Hülle nur Dateien des Workspace.
  expect(await ask(page, "chat", "image", "https://www.pictures.example/van.png")).toBeNull();
  expect(asked).toEqual([]);
});

test("Artefakt: eine Karte im Gespräch, offen zeigt es das Web, danach steht das Gespräch wieder da", async ({ page }) => {
  await newChat(page, [{ text: "Here it is.\n\n```html\n<!doctype html><title>Budget</title><p>Hi</p>\n```" }]);
  await act(page, "chat", "send", "/artifact a budget");
  await expect.poll(async () => (await answer(page))?.pieces?.at(-1)?.artifact?.title).toBe("Budget");
  const at = (await answer(page))!;
  await act(page, "chat", "artifact", at.id, at.pieces!.at(-1)!.id);
  await expect.poll(async () => (await bars(page))?.screen).toBeUndefined();
  await expect(page.getByTestId("artifact-place")).toBeVisible();
  await back(page);
  await expect.poll(async () => (await bars(page))?.screen).toBe("chat:main");
});

// Elijá 26.12.2026: „Verbuggef“, „passt das absolut nicht zum Design“. Hier stand die Fassung vom Desktop samt Schreibfeld, ohne Weg zurück.
test("Einstellungen des Chats sind ein Schirm von iOS, zurück geht es ins Gespräch @smoke", async ({ page }) => {
  await newChat(page, [{ text: "Sunny." }]);
  await act(page, "chat", "type", "How is Lisbon?", 14);
  await act(page, "chat", "send", "How is Lisbon?");
  await expect.poll(() => words(page)).toBe("Sunny.");
  await act(page, "chat", "type", "And tomorrow?", 13);
  await pick(page, "Chat settings…");
  await expect.poll(async () => (await bars(page))?.screen).toBe("panel:settings/agents");
  expect((await bars(page))!).toMatchObject({ covered: false });
  await expect(page.locator(".chat-composer")).toHaveCount(0);
  await back(page);
  await expect.poll(async () => (await bars(page))?.screen).toBe("chat:main");
  await expect.poll(() => words(page)).toBe("Sunny.");
  expect((await chat(page))!.field.draft.text).toBe("And tomorrow?");
  // Ebenso aus der Wahl des Modells.
  await act(page, "chat", "model");
  await expect.poll(async () => (await part(page, "form"))?.title).toBe("Model");
  const more = ((await part(page, "form"))!.sections as unknown as { items: { id: string; label: string }[] }[]).flatMap((s) => s.items).find((x) => x.label === "Models and providers…")!;
  await act(page, "form", "press", more.id);
  await expect.poll(async () => (await bars(page))?.screen).toBe("panel:settings/agents");
});

// Astra F107: Der zuletzt offene Chat, aus der Liste geöffnet, führte aus den Einstellungen zurück in die Liste.
test("Aus der Liste in den zuletzt offenen Chat, in die Einstellungen und zurück: Es steht wieder das Gespräch, danach die Liste", async ({ page }) => {
  await newChat(page, [{ text: "Sunny." }]);
  await act(page, "chat", "type", "How is Lisbon?", 14);
  await act(page, "chat", "send", "How is Lisbon?");
  await expect.poll(() => words(page)).toBe("Sunny.");
  await tab(page, "home");
  await expect.poll(async () => (await bars(page))?.screen).toBe("home");
  await tab(page, "chat");
  await expect.poll(async () => (await bars(page))?.screen).toBe("list:chats");
  await act(page, "list", "tap", (await rows(page))[0]!.id);
  // Die Nachrichten kennt die Hülle noch von vorhin; der Schirm ist erst da, wenn auch die Leiste zu ihm gehört.
  await expect.poll(async () => (await bars(page))?.screen).toBe("chat:main");
  await expect.poll(() => words(page)).toBe("Sunny.");
  await pick(page, "Chat settings…");
  await expect.poll(async () => (await bars(page))?.screen).toBe("panel:settings/agents");
  await back(page);
  await expect.poll(async () => (await bars(page))?.screen).toBe("chat:main");
  await expect.poll(() => words(page)).toBe("Sunny.");
  await back(page);
  await expect.poll(async () => (await bars(page))?.screen).toBe("list:chats");
});

test("Der Hauptagent steht ganz oben; sein Gespräch zeichnet das Web, Zurück führt zur Liste", async ({ page }) => {
  await openChats(page);
  expect((await list(page))!.sections[0]).toMatchObject({ id: "main", rows: [{ title: "Main agent" }] });
  await act(page, "list", "tap", "main-agent");
  const field = page.getByRole("textbox", { name: "Message the main agent" });
  await expect(field).toBeVisible();
  await expect(page).toHaveURL(/#chat\/main$/);
  await field.fill("Good morning");
  await field.press("Enter");
  await expect(page.getByTestId("main-conversation").getByTestId("user-message")).toHaveText("Good morning");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  if (process.env.BASED_SCREENSHOTS === "1") await page.screenshot({ path: "test-results/screens/web-chat-main-agent-iphone-app.png" });
  await back(page);
  await expect.poll(async () => (await bars(page))?.screen).toBe("list:chats");
});

test("Eine Aufgabe planen ist ein Blatt mit Tag und Uhrzeit von iOS", async ({ page }) => {
  await newChat(page, []);
  await act(page, "chat", "type", "Summarize my mail", 17);
  await act(page, "chat", "menu", "schedule");
  type Form = { id: string; title: string; save?: { label: string; disabled?: true }; lead?: { lines: string[] }; sections: { note?: string; items: { id: string; kind: string; value?: string; time?: string }[] }[] };
  const form = () => part(page, "form") as unknown as Promise<Form | null>;
  const field = async (id: string) => (await form())?.sections.flatMap((s) => s.items).find((x) => x.id === id);
  await expect.poll(async () => (await form())?.title).toBe("Schedule task");
  expect((await bars(page))!).toMatchObject({ screen: "chat:main", covered: false });
  expect(await field("prompt")).toMatchObject({ value: "Summarize my mail" });
  expect(await field("at")).toMatchObject({ kind: "date", time: "09:00" });
  await act(page, "form", "set", "repeat", "weekly");
  await act(page, "form", "set", "day", "fri");
  await act(page, "form", "set", "time", "07:30");
  await expect.poll(async () => (await form())!.sections[1]!.note).toMatch(/^Next run · Fri, .* 07:30 /);
  expect(await field("time")).toMatchObject({ kind: "time", value: "07:30" });
  if (await field("charges")) await act(page, "form", "set", "charges", true);
  await expect.poll(async () => (await form())!.save).toEqual({ label: "Schedule" });
  await act(page, "form", "save");
  await expect.poll(async () => (await form())?.title).toBe("Task scheduled");
  await act(page, "form", "close");
  await expect.poll(form).toBeFalsy();
  // Der Entwurf im Chat bleibt, wo er war.
  await act(page, "chat", "menu", "schedule");
  await expect.poll(async () => (await field("prompt"))?.value).toBe("Summarize my mail");
});

test("Eine leere Antwort sagt es und bietet Retry an; davor steht es als eine Zeile", async ({ page }) => {
  await newChat(page, [{ text: "" }]);
  await act(page, "chat", "send", "How is Lisbon?");
  const empty = { title: "The model sent an empty answer", lines: ["Try again, or choose another model."], buttons: [{ id: "retry", label: "Retry" }] };
  await expect.poll(async () => (await answer(page))?.notes).toMatchObject([empty]);
  expect((await answer(page))!.tools).toEqual([]);
  await act(page, "chat", "send", "And Porto?");
  await expect.poll(async () => (await turns(page)).filter((t) => t.kind === "answer").map((t) => [t.lines?.length, t.notes?.length])).toEqual([[1, 0], [0, 1]]);
  expect((await turns(page))[1]!.lines).toEqual(["The model sent an empty answer."]);
  await script(page, [{ text: "Rainy." }]);
  const { id, notes } = (await answer(page))!;
  await act(page, "chat", "note", id, notes![0]!.id, "retry");
  await expect.poll(() => words(page)).toBe("Rainy.");
  expect((await answer(page))!.notes).toEqual([]);
});
