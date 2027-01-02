// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Sprechen in der iPhone-App: Seiten mit einer Besprechung und die schnelle Notiz zeichnet SwiftUI (PageMeeting.swift,
// FormSheet.swift). An Stelle der Hülle steht ein Mitschreiber (native-shell.ts); aufgenommen wird mit dem Test-Mikrofon.
import { expect, test, type Page } from "@playwright/test";
import { act, ask, bars, edit, openShell, part, tab, text, type Shell } from "./native-shell.js";

test.use({ viewport: { width: 402, height: 874 }, hasTouch: true, permissions: ["microphone"], launchOptions: { args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", "--autoplay-policy=no-user-gesture-required"] } });
test.skip(({ browserName }) => browserName !== "chromium", "Nur Chromium hat ein Test-Mikrofon.");
test.beforeEach(({ page }) => openShell(page));

interface Meeting { status?: { state: string; label: string }; clock?: { since?: number; at?: number }; buttons?: { id: string; label: string; primary?: true; disabled?: true }[]; notes?: { text: string; action?: { id: string } }[]; tab?: string; playing?: { label: string }; chips?: { id: string; label: string }[]; voices?: { id: string; label: string }[]; marks?: { label: string }[]; under?: { text: string }[] }
interface Item { id: string; kind: string; label: string; value?: string; disabled?: true; symbol?: string }
interface Form { id: string; title: string; error?: string; busy?: true; save?: { label: string; disabled?: true }; sections: { items: Item[] }[] }
type Opened = { client: { command(c: unknown): Promise<string>; openPage(id: string): Promise<{ store: { transact(label: string, run: (tx: { put(record: unknown): void }) => void): void } }> } };

const PLAIN = { createdAt: 0, updatedAt: 0, stamp: { millis: 1, counter: 0, node: "seed" } };
/** Eine Seite mit diesen Blöcken: Kennung, Art, Elternteil (ohne: die Seite), Rest. */
const seed = (page: Page, blocks: [id: string, type: string, parent: string, more: object][]) => page.evaluate(async ([list, plain]) => {
  const { client } = (window as unknown as { __based: Opened }).__based, id = await client.command({ op: "createPage", title: "Weekly" }), { store } = await client.openPage(id);
  store.transact("Seed", (tx) => { list.forEach(([name, type, parent, more], i) => tx.put({ kind: "block", data: { id: id + name, type, parent: "b:" + id + parent, sk: "b" + String.fromCharCode(97 + i), ...plain, ...more } })); });
  location.hash = "page-" + id;
  return id;
}, [blocks, PLAIN] as const);
const shown = async (page: Page) => (await text(page))?.lines.map((l) => l.runs?.map((r) => r.t).join("") ?? l.thing!.card?.look ?? l.thing!.title);
const card = async (page: Page, look: string) => { const l = (await text(page))?.lines.find((x) => x.thing?.card?.look === look); return l && { id: l.id, title: l.thing!.title, ...(l.thing!.card as unknown as { taps?: true; rows?: { id: string; title: string; detail?: string; end?: string }[]; meeting?: Meeting }) }; };
const head = async (page: Page) => (await card(page, "meeting"))?.meeting;
const tap = async (page: Page, look: string, what: string, value?: string) => ask(page, "page", "thing", (await card(page, look))!.id, what, ...(value === undefined ? [] : [value]));
const form = async (page: Page) => await part(page, "form") as unknown as Form | null | undefined;
const items = async (page: Page) => (await form(page))?.sections.flatMap((s) => s.items) ?? [];
/** Welches Blatt dasteht. Hinter dem Doppelpunkt steht die Kennung dieses Öffnens (noteForm.ts). */
const sheet = async (page: Page) => (await form(page))?.id?.split(":")[0];
const speak = (page: Page, kind: "voice" | "text") => page.evaluate((k) => { (window as unknown as Shell).basedBars!["speak"]!(k); }, kind);
type Note = { data: { kind: string; title: string; captureFile?: { mime?: string; name?: string }; target?: { id: string } } };
const captures = (page: Page) => page.evaluate(() => ((window as unknown as { __based: { client: { getState(): { agents?: { notifications: Note[] } } } } }).__based.client.getState().agents?.notifications ?? []).filter((n) => n.data.kind === "capture").map((n) => n.data));

test("Notizen einer Besprechung schreibt man wie jeden Absatz, und nichts Aufgenommenes geht mit einer Auswahl verloren", async ({ page }) => {
  const id = await seed(page, [["a", "text", "", { text: "Before" }], ["m", "meeting", "", { text: "Weekly", props: { meeting: { status: "ready" } } }], ["n", "meetingSection", "m", { props: { meetingSection: "notes" } }], ["s", "meetingSection", "m", { props: { meetingSection: "summary" } }], ["z", "text", "", { text: "After" }]]);
  await expect.poll(async () => (await bars(page))?.screen).toBe("page:" + id);
  await expect(page.getByTestId("block-editor")).toHaveCount(0);
  await expect.poll(() => shown(page)).toEqual(["Before", "meeting", "meetingFoot", "After"]);
  expect(await head(page)).toMatchObject({ tab: "notes", buttons: [{ label: "Start recording", primary: true }] });
  await edit(page, { op: "write", id: (await card(page, "meetingFoot"))!.id });
  const at = (await text(page))!.caret!;
  await edit(page, { op: "text", from: at.from, to: at.from, insert: "Budget" });
  await expect.poll(() => shown(page)).toEqual(["Before", "meeting", "Budget", "meetingFoot", "After"]);
  // Von „Before“ bis mitten in die Notiz: Die Besprechung bleibt.
  await edit(page, { op: "text", from: 3, to: 12, insert: "" });
  await expect.poll(() => shown(page)).toEqual(["Bef", "meeting", "get", "meetingFoot", "After"]);
  await tap(page, "meeting", "tap");
  await expect.poll(async () => (await form(page))?.title).toBe("Meeting title");
  await act(page, "form", "set", "text", "Friday");
  await act(page, "form", "save");
  await expect.poll(async () => (await card(page, "meeting"))?.title).toBe("Friday");
  expect(await form(page)).toBeFalsy();
  await tap(page, "meeting", "contextNote");
  await expect.poll(async () => (await form(page))?.title).toBe("Add a note"); // vorher nimmt das Blatt nichts an
  await act(page, "form", "set", "text", "Ada, Bo");
  await act(page, "form", "save");
  await expect.poll(async () => (await head(page))?.chips?.map((c) => c.label)).toEqual(["Ada, Bo"]);
  await tap(page, "meeting", "remove", (await head(page))!.chips![0]!.id);
  await expect.poll(async () => (await head(page))?.chips).toBeUndefined();
});

test("Aufnehmen läuft weiter, wenn man die Seite verlässt; danach stehen Transkript und Wiedergabe da", async ({ page }) => {
  await page.evaluate(() => (globalThis as unknown as { __basedMeeting: { useTranscriber(l: unknown): void } }).__basedMeeting.useTranscriber([{ s: 0, e: 0.5, t: "Good morning." }, { s: 0.6, e: 1, t: "Let us begin." }].map(({ s, e, t }) => ({ start: s, end: e, text: t }))));
  const id = await seed(page, [["m", "meeting", "", { text: "Weekly", props: { meeting: { status: "ready" } } }], ["n", "meetingSection", "m", { props: { meetingSection: "notes" } }]]);
  await expect.poll(async () => (await head(page))?.buttons?.[0]?.label).toBe("Start transcribing");
  await tap(page, "meeting", "start");
  await expect.poll(async () => (await head(page))?.buttons?.map((b) => b.id)).toEqual(["pause", "stop"]);
  expect((await head(page))!.clock?.since).toBeGreaterThan(0);
  expect((await head(page))!.notes?.[0]?.text).toContain("Let everyone know this conversation is being recorded");
  expect(await tap(page, "meeting", "delete")).toEqual({ say: "Stop the recording first. Then you can delete this meeting." });
  await tab(page, "home");
  await expect.poll(async () => (await bars(page))?.screen).toBe("home");
  await page.waitForTimeout(1200);
  await page.evaluate((to) => { location.hash = "page-" + to; }, id);
  await expect.poll(async () => (await head(page))?.buttons?.map((b) => b.id)).toEqual(["pause", "stop"]);
  await tap(page, "meeting", "pause");
  await expect.poll(async () => (await head(page))?.status?.state).toBe("paused");
  expect((await head(page))!.clock?.at).toBeGreaterThanOrEqual(1);
  await tap(page, "meeting", "resume");
  await expect.poll(async () => (await head(page))?.clock?.since).toBeGreaterThan(0);
  await tap(page, "meeting", "stop");
  await expect.poll(async () => (await head(page))?.buttons?.map((b) => b.label), { timeout: 20_000 }).toEqual(["Continue recording", "Play recording"]);
  await tap(page, "meeting", "tab", "transcript");
  await expect.poll(async () => (await card(page, "transcript"))?.rows?.map((r) => r.title).join(" "), { timeout: 20_000 }).toContain("Good morning.");
  await tap(page, "transcript", "play", (await card(page, "transcript"))!.rows![0]!.id);
  await expect.poll(async () => (await head(page))?.buttons?.map((b) => b.id)).toContain("hush");
  await tap(page, "meeting", "hush");
  await expect.poll(async () => (await head(page))?.playing).toBeUndefined();
});

test("Das Transkript steht mit Sprechern da, und ein Name gilt überall", async ({ page }) => {
  const segments = [{ id: "1", s: 0, e: 2, t: "Morning.", sp: "s1" }, { id: "2", s: 3, e: 5, t: "Hi.", sp: "s2" }];
  await seed(page, [["m", "meeting", "", { text: "Weekly", props: { meeting: { status: "ready", speakers: [{ id: "s1", name: "Speaker 1" }, { id: "s2", name: "Speaker 2" }] } } }], ["t", "transcript", "m", { props: { segments } }]]);
  await expect.poll(() => shown(page)).toEqual(["meeting", "transcript"]);
  expect((await card(page, "transcript"))!.rows).toMatchObject([{ detail: "Speaker 1", title: "Morning.", end: "0:00" }, { detail: "Speaker 2", title: "Hi." }]);
  await tap(page, "meeting", "voice", "s2");
  await expect.poll(async () => (await form(page))?.title).toBe("Speaker name");
  await act(page, "form", "set", "text", "Bo");
  await act(page, "form", "save");
  await expect.poll(async () => (await card(page, "transcript"))?.rows?.[1]?.detail).toBe("Bo");
  await tap(page, "meeting", "voice", "s1");
  await expect.poll(async () => (await items(page)).map((i) => i.label)).toEqual(["Speaker name", "Bo"]);
  await act(page, "form", "press", "s2");
  await expect.poll(async () => (await head(page))?.voices?.map((v) => v.label)).toEqual(["Bo"]);
});

test("Wird die Seite gesperrt, während ein Blatt offen ist, schließt es, und nichts davon kommt noch an", async ({ page }) => {
  const id = await seed(page, [["m", "meeting", "", { text: "Weekly", props: { meeting: { status: "ready" } } }]]);
  await expect.poll(() => shown(page)).toContain("meeting");
  await tap(page, "meeting", "tap");
  await expect.poll(async () => (await form(page))?.title).toBe("Meeting title");
  await act(page, "form", "set", "text", "Changed");
  await page.evaluate(async (id) => {
    const { store } = await (window as unknown as { __based: Opened }).__based.client.openPage(id), s = store as unknown as { blocks: Map<string, object>; transact: typeof store.transact };
    s.transact("Lock", (tx) => tx.put({ kind: "block", data: { ...s.blocks.get(id), props: { format: { locked: true } } } }));
  }, id);
  await expect.poll(async () => !!(await form(page))).toBe(false);
  await act(page, "form", "save").catch(() => undefined);
  expect((await card(page, "meeting"))!.title).toBe("Weekly");
});

test("Ein Transkript ohne Besprechung zeigt weiter das Web", async ({ page }) => {
  await seed(page, [["t", "transcript", "", { props: { segments: [] } }]]);
  await expect(page.getByTestId("block-editor")).toBeVisible();
  await expect.poll(async () => (await bars(page))?.screen).toBeUndefined();
});

test("Eine schnelle Notiz: Entwurf bleibt über das Schließen und das Ende der App, mit Datei gespeichert", async ({ page }) => {
  await speak(page, "text");
  await expect.poll(() => sheet(page)).toBe("quick-note");
  await expect(page.locator("dialog[open]")).toHaveCount(0);
  expect((await form(page))!.save).toEqual({ label: "Save", disabled: true });
  await act(page, "form", "set", "text", "Buy lemons");
  await expect.poll(async () => (await form(page))?.save).toEqual({ label: "Save" });
  expect(await ask(page, "form", "take", "attach", "List.txt", "text/plain", 70 * 1024 * 1024, 0, "")).toEqual({ say: "Choose a file up to 64 MB." });
  expect(await ask(page, "form", "take", "attach", "List.txt", "text/plain", 5, 0, "")).toEqual({});
  expect(await ask(page, "form", "take", "attach", "List.txt", "text/plain", 5, 0, Buffer.from("three").toString("base64"))).toEqual({ done: true });
  await expect.poll(async () => (await items(page)).find((i) => i.id === "file")?.label).toBe("List.txt");
  await act(page, "form", "close");
  await expect.poll(() => form(page)).toBeFalsy();
  // Mit der App endet der Tab: Übrig ist, was auf dem Gerät liegt.
  await page.evaluate(() => sessionStorage.clear());
  await page.reload();
  await expect(page.getByTestId("based-root")).toHaveAttribute("data-ready", "", { timeout: 30_000 });
  await speak(page, "text");
  await expect.poll(async () => (await items(page)).filter((i) => ["text", "file"].includes(i.id)).map((i) => i.id === "text" ? i.value : i.label)).toEqual(["Buy lemons", "List.txt"]);
  await act(page, "form", "save");
  await expect.poll(() => sheet(page), { timeout: 15_000 }).toBe("quick-note-saved");
  expect((await items(page))[0]!.label).toBe("Saved on this device");
  await expect.poll(() => captures(page)).toMatchObject([{ captureFile: { name: "List.txt" } }]);
  await act(page, "form", "close");
  await speak(page, "text");
  await expect.poll(async () => (await items(page)).map((i) => i.id)).toEqual(["text", "attach", "record"]);
  expect((await items(page))[0]!.value).toBe("");
});

test("Eine Aufnahme, die nicht gesichert wurde, bleibt auch nach dem Wegwischen erreichbar", async ({ page }) => {
  await speak(page, "text");
  await expect.poll(() => sheet(page)).toBe("quick-note");
  await act(page, "form", "press", "record");
  const recording = async () => (await bars(page) as unknown as { recording?: { label: string; action?: string } } | undefined)?.recording;
  await expect.poll(async () => (await recording())?.action).toBe("Stop");
  expect(await form(page)).toBeFalsy();
  await page.waitForTimeout(2500);
  // Die App wird mitten in der Aufnahme beendet.
  await page.reload();
  await expect.poll(async () => (await form(page))?.error, { timeout: 30_000 }).toBe("An unsent recording was recovered. Retry to save it to Inbox.");
  expect((await items(page)).map((i) => i.label)).toEqual(["Retry", "Download a copy", "Discard…"]);
  await act(page, "form", "press", "discard");
  await expect.poll(() => sheet(page)).toBe("quick-note-discard");
  await act(page, "form", "close");
  await expect.poll(() => sheet(page)).toBe("quick-note-retry");
  await act(page, "form", "close");
  await expect.poll(async () => await recording()).toMatchObject({ label: "Voice note not saved", action: "Review" });
  expect(await form(page)).toBeFalsy();
  await page.evaluate(() => { (window as unknown as Shell).basedBars!["recording"]!(); });
  await expect.poll(() => sheet(page)).toBe("quick-note-retry");
  await act(page, "form", "press", "retry");
  await expect.poll(() => sheet(page), { timeout: 15_000 }).toBe("quick-note-saved");
  await expect.poll(async () => (await captures(page)).map((c) => c.captureFile?.mime?.split("/")[0])).toEqual(["audio"]);
  await act(page, "form", "press", "play:saved");
  await expect.poll(async () => (await items(page)).find((i) => i.id === "play:saved")?.label).toBe("Pause");
  await act(page, "form", "press", "play:saved");
  await expect.poll(async () => (await items(page)).find((i) => i.id === "play:saved")?.label).toBe("Play");
});
