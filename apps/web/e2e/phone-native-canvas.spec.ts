// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Whiteboard in der iPhone-App: Die Leisten kommen als `board`, was auf der Fläche liegt in Stücken als `objects`; ein Strich,
// ein Zug und ein Text gehen als Absicht zurück (mobile/NativeBoard.tsx, boardFeed.ts). Was nur das Web zeigt, zeigt das Web.
import { expect, test, type Page } from "@playwright/test";
import { act, ask, back, bars, kept, openShell, part, type Shell } from "./native-shell.js";

test.use({ viewport: { width: 402, height: 874 }, hasTouch: true });

interface Ink { id: string; label: string; on?: true }
interface Model {
  page: string; title: string; readOnly?: true; count: number; empty?: { title: string; text: string }; tool: string; tools?: { id: string; label: string; symbol: string; kind: string }[]; adds?: { id: string }[];
  pen?: { color: string; width: number; colors: Ink[]; widths: { size: number }[]; saved: { id: string; label: string; on?: true }[]; saves?: true; snap?: boolean };
  chosen?: { key: number; title: string; rows: { id: string; colors: Ink[] }[]; actions: { id: string; label: string; choices?: Ink[] }[] };
  undo?: true; redo?: true; slides?: number; present?: { at: number; of: number; title: string }; edit?: { key: number; kind: string; at: number[]; text: string; size: number; single?: true }; look?: { x: number; y: number; zoom: number; rev: number };
}
interface Objects { all: { id: string; at: number[]; size: number[]; label: string; ops: unknown[][] }[]; over: { selection?: number[]; handles?: true; marquee?: number[] }; background: string; whole: boolean }
const CAM = [0, 0, 1, 402, 640];

const model = async (page: Page) => (await part(page, "board")) as unknown as Model;
const objects = async (page: Page) => (await part(page, "objects")) as unknown as Objects;
const labels = async (page: Page) => (await objects(page))?.all.map((o) => o.label);
const command = (page: Page, c: Record<string, unknown>) => page.evaluate((x) => (window as unknown as Shell).__based.client.command(x), c);
const trashed = (page: Page) => page.evaluate(() => (window as unknown as { __based: { client: { getState(): { outline?: { trash: unknown[] } } } } }).__based.client.getState().outline?.trash.length ?? 0);
const stroke = (id: string, on: string, points: number[], more: Record<string, unknown> = {}) => ({ id, page: on, tool: "pen", color: "ink", width: 1, zoom: 1, points, ...more });
const WAVE = Array.from({ length: 30 }, (_, i) => [60 + i * 6, 300 + (i % 4) * 8, 0.5]).flat();

/** Ein Board, offen in der Hülle, mit ihrem Ausschnitt. */
async function board(page: Page, title = "Sketches") {
  await openShell(page);
  const id = await command(page, { op: "createBoard", title });
  await page.evaluate((i) => { location.hash = "page-" + i; }, id);
  await expect.poll(async () => (await bars(page))?.screen).toBe("board:" + id);
  await expect.poll(async () => (await model(page))?.page).toBe(id);
  await act(page, "board", "camera", CAM);
  await expect.poll(async () => (await model(page)).look?.rev).toBe(1);
  await act(page, "board", "camera", CAM);
  return id;
}
async function note(page: Page, x: number, y: number, text: string) {
  await act(page, "board", "tool", "note");
  await expect.poll(async () => (await model(page)).tool).toBe("note");
  await act(page, "board", "touch", "down", [x, y], CAM, false);
  await act(page, "board", "touch", "up", [x, y], CAM, false);
  await expect.poll(async () => (await model(page)).edit?.kind).toBe("note");
  const { edit } = await model(page);
  expect(await ask(page, "board", "write", edit!.key, text, 40, false)).toBe(true);
  await expect.poll(async () => labels(page)).toContain("Sticky note: " + text);
}

test("Leeres Board: Titel, Werkzeuge wie im Web, der Hinweis; das Web liegt unsichtbar darunter @smoke", async ({ page }) => {
  await board(page);
  const m = await model(page);
  expect(m).toMatchObject({ title: "Sketches", count: 0, tool: "select", empty: { title: "Nothing on this board yet" } });
  expect(m.tools!.map((t) => t.label)).toEqual(["Select", "Hand", "Pen", "Highlighter", "Eraser", "Lasso", "Text", "Sticky note", "Shape", "Connector", "Frame"]);
  expect(m.adds!.map((a) => a.id)).toEqual(["page", "file"]);
  await expect.poll(async () => (await bars(page))?.back).toBeTruthy();
  // Es läuft nur eine Sitzung: Die Fläche des Webs gibt es hier nicht.
  await expect(page.getByTestId("board")).toHaveCount(0);
  expect(await objects(page)).toMatchObject({ all: [], background: "dots", whole: true });
});

kept("Ein Strich der Hülle liegt auf dem Board, einmal, und übersteht Neuladen; Rückgängig nimmt ihn weg", async ({ page }) => {
  const id = await board(page);
  expect(await ask(page, "board", "stroke", stroke("s-1", id, WAVE))).toBe(true);
  expect(await ask(page, "board", "stroke", stroke("s-1", id, WAVE))).toBe(true);
  await expect.poll(async () => (await objects(page)).all.map((o) => o.id)).toEqual(["s-1"]);
  const [ink] = (await objects(page)).all;
  expect(ink!.ops[0]!.slice(0, 2)).toEqual(["pen", "pen.ink"]);
  expect(ink!.at[0]).toBeLessThan(62);
  // Ein Strich, der auf ein anderes Board gehört, bleibt bei der Hülle.
  expect(await ask(page, "board", "stroke", stroke("s-2", "elsewhere", WAVE))).toBeNull();
  await expect.poll(async () => (await model(page)).undo).toBe(true);
  await act(page, "board", "undo");
  await expect.poll(async () => (await objects(page)).all).toEqual([]);
  await act(page, "board", "redo");
  await expect.poll(async () => (await objects(page)).all).toHaveLength(1);
  // Auf der Platte, nicht nur in der Sitzung.
  await page.waitForTimeout(600);
  await page.reload();
  await expect.poll(async () => (await bars(page))?.screen, { timeout: 30_000 }).toBe("board:" + id);
  await expect.poll(async () => (await objects(page))?.all.map((o) => o.id)).toEqual(["s-1"]);
  // Die Hülle fragt nach dem Neuladen noch einmal nach.
  expect(await ask(page, "board", "stroke", stroke("s-1", id, WAVE))).toBe(true);
  expect((await objects(page)).all).toHaveLength(1);
});

test("Meldungen des Boards stehen auch hier: ⇧⌘Z nach „Turn into page“, wenn die Seite endgültig gelöscht ist", async ({ page }) => {
  await board(page);
  await note(page, 120, 200, "Buy paint");
  expect(await ask(page, "board", "tap", 120, 200, CAM, false)).toBe("chosen");
  await expect.poll(async () => (await model(page)).chosen?.actions.map((a) => a.id)).toContain("toPage");
  await act(page, "board", "action", "toPage");
  await expect.poll(async () => (await objects(page)).all[0]!.id).toMatch(/^wbp-/);
  await act(page, "board", "undo");
  await expect.poll(async () => labels(page)).toEqual(["Sticky note: Buy paint"]);
  // Der Zettel ist sofort zurück, die Seite geht erst danach in den Papierkorb.
  await expect.poll(() => trashed(page)).toBe(1);
  await command(page, { op: "emptyTrash" });
  await expect.poll(() => trashed(page)).toBe(0);
  await act(page, "board", "redo");
  // Dialoge zeichnet die Hülle selbst.
  await expect.poll(async () => JSON.stringify(await part(page, "form"))).toContain("The new page was deleted for good, so the board stays as it was.");
  await expect.poll(async () => labels(page)).toEqual(["Sticky note: Buy paint"]);
});

test("Zettel schreiben, wählen, verschieben, färben, löschen; ein Zug schickt nur, was sich bewegt", async ({ page }) => {
  await board(page);
  await note(page, 120, 200, "Buy paint");
  await note(page, 300, 420, "- [ ] Call Mara");
  const [first] = (await objects(page)).all;
  expect(JSON.stringify(first!.ops)).toContain("Buy paint");

  expect(await ask(page, "board", "tap", 120, 200, CAM, false)).toBe("chosen");
  await expect.poll(async () => (await model(page)).chosen?.title).toBe("1 object");
  const over = (await objects(page)).over;
  expect(over).toMatchObject({ handles: true });
  expect((await model(page)).chosen!.actions.map((a) => a.label)).toEqual(["Edit text", "Turn into page", "Link a page", "Duplicate", "Bring to front", "Send to back", "Lock in place", "Delete"]);

  await page.evaluate(() => { (window as unknown as { objectsSent: string[][] }).objectsSent = []; });
  await act(page, "board", "touch", "down", [120, 200], CAM, true);
  await act(page, "board", "touch", "move", [130, 210, 150, 220], CAM, true);
  await act(page, "board", "touch", "up", [160, 230], CAM, true);
  await expect.poll(async () => (await objects(page)).all[0]!.at).toEqual([first!.at[0]! + 40, first!.at[1]! + 30]);
  const sent = await page.evaluate(() => (window as unknown as { objectsSent: string[][] }).objectsSent);
  expect(sent.length).toBeGreaterThan(1);
  expect(new Set(sent.flat())).toEqual(new Set([first!.id]));

  await act(page, "board", "color", "fill", "green");
  await expect.poll(async () => (await objects(page)).all[0]!.ops[0]![1]).toBe("fill.green");
  expect((await model(page)).chosen!.rows[0]!.colors.find((c) => c.on)?.id).toBe("green");

  // Ein Tipp auf das Kästchen hakt ab, ohne zu wählen.
  const task = (await objects(page)).all[1]!;
  expect(await ask(page, "board", "tap", task.at[0]! + 14 + 7, task.at[1]! + 14 + 11, CAM, false)).toBe("done");
  await expect.poll(async () => labels(page)).toContain("Sticky note: - [x] Call Mara");

  await ask(page, "board", "tap", 160, 230, CAM, false);
  await expect.poll(async () => (await model(page)).chosen?.actions.at(-1)?.id).toBe("delete");
  await act(page, "board", "action", "delete");
  await expect.poll(async () => labels(page)).toEqual(["Sticky note: - [x] Call Mara"]);
});

test("Frame, Form und Verbindung entstehen beim Ziehen; doppelt getippt lässt sich schreiben; Präsentieren zeigt den Frame", async ({ page }) => {
  await board(page);
  const drag = async (tool: string, from: [number, number], to: [number, number]) => {
    await act(page, "board", "tool", tool);
    await expect.poll(async () => (await model(page)).tool).toBe(tool);
    await act(page, "board", "touch", "down", from, CAM, false);
    await act(page, "board", "touch", "move", [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2, ...to], CAM, false);
    await act(page, "board", "touch", "up", to, CAM, false);
  };
  await drag("shape", [60, 120], [160, 200]);
  await drag("shape", [240, 320], [340, 400]);
  await expect.poll(async () => labels(page)).toEqual(["Shape", "Shape"]);
  await drag("connector", [110, 160], [290, 360]);
  await expect.poll(async () => labels(page)).toEqual(["Shape", "Shape", "Connector"]);
  // Wie im Web bleibt der Verbinder für die nächste Linie in der Hand; erst „Select“ zeigt, was sich mit der gewählten tun lässt.
  await act(page, "board", "tool", "select");
  await expect.poll(async () => (await model(page)).chosen?.actions.find((a) => a.id === "line")?.choices?.find((c) => c.on)?.id).toBe("curved");
  await act(page, "board", "action", "line", "elbow");
  await expect.poll(async () => (await model(page)).chosen?.actions.find((a) => a.id === "line")?.choices?.find((c) => c.on)?.id).toBe("elbow");
  await drag("frame", [20, 60], [380, 500]);
  await expect.poll(async () => labels(page)).toEqual(["Frame: Frame", "Shape", "Shape", "Connector"]);

  expect(await ask(page, "board", "tap", 110, 160, CAM, false)).toBe("chosen");
  // Das X einer früheren Auswahl hebt diese nicht auf (Astra Pro P7-013).
  await expect.poll(async () => (await model(page)).chosen?.title).toBe("1 object");
  await ask(page, "board", "clear", (await model(page)).chosen!.key - 1);
  expect((await model(page)).chosen?.title).toBe("1 object");
  expect(await ask(page, "board", "tap", 110, 160, CAM, true)).toBe("edit");
  await expect.poll(async () => (await model(page)).edit).toMatchObject({ kind: "shape", text: "", size: 14, center: true });
  await act(page, "board", "write", (await model(page)).edit!.key, "Start", 20, false);
  await expect.poll(async () => labels(page)).toContain("Shape: Start");
  // Eine späte Antwort trifft kein anderes Feld.
  expect(await ask(page, "board", "write", 1, "Lost", 20, false)).toBe(false);
  // Fragt die Hülle noch einmal nach dem Anfang, weil die erste Antwort ausblieb, bekommt sie ihn (Astra Pro P7-007).
  const asked = (await model(page)).look!.rev;
  await act(page, "board", "camera", CAM, true);
  await expect.poll(async () => (await model(page)).look!.rev).toBe(asked + 1);

  await act(page, "board", "present", true);
  await expect.poll(async () => (await model(page)).present).toEqual({ at: 1, of: 1, title: "Frame", box: [20, 60, 360, 440] });
  const zoom = (await model(page)).look!.zoom;
  expect(zoom).toBeLessThan(1);
  expect(await ask(page, "board", "tap", 200, 300, CAM, false)).toBe("done");
  await expect.poll(async () => (await model(page)).present).toBeUndefined();
});

test("Wer mitten im Schreiben zurückgeht, verliert den Text nicht", async ({ page }) => {
  const id = await board(page);
  await act(page, "board", "tool", "note");
  await expect.poll(async () => (await model(page)).tool).toBe("note");
  await act(page, "board", "touch", "down", [200, 300], CAM, false);
  await act(page, "board", "touch", "up", [200, 300], CAM, false);
  await expect.poll(async () => (await model(page)).edit?.kind).toBe("note");
  const { key } = (await model(page)).edit!;
  // Ein Feld, das es nicht gibt, füllt keines (Astra Pro P7-008).
  await act(page, "board", "draft", key + 1, "Wrong", 40);
  await act(page, "board", "draft", key, "Half a thou", 40);
  await back(page);
  await expect.poll(async () => (await bars(page))?.screen).toBe("home");
  await page.evaluate((i) => { location.hash = "page-" + i; }, id);
  await expect.poll(async () => (await bars(page))?.screen).toBe("board:" + id);
  await expect.poll(async () => labels(page)).toEqual(["Sticky note: Half a thou"]);
});

test("Buchstaben nach „Done“ kommen nach, auch wenn das Feld im Web schon zu ist (Astra Pro P7-003)", async ({ page }) => {
  await board(page);
  await act(page, "board", "tool", "note");
  await expect.poll(async () => (await model(page)).tool).toBe("note");
  await act(page, "board", "touch", "down", [200, 300], CAM, false);
  await act(page, "board", "touch", "up", [200, 300], CAM, false);
  await expect.poll(async () => (await model(page)).edit?.kind).toBe("note");
  const { key } = (await model(page)).edit!;
  expect(await ask(page, "board", "write", key, "A", 40, false)).toBe(true);
  await expect.poll(async () => labels(page)).toEqual(["Sticky note: A"]);
  expect(await ask(page, "board", "write", key, "AB", 40, false)).toBe(false);
  expect(await ask(page, "board", "rest", key, "AB", 40)).toBe(true);
  await expect.poll(async () => labels(page)).toEqual(["Sticky note: AB"]);
  expect(await ask(page, "board", "rest", key + 7, "Lost", 40)).toBe(false);
});

test("Stift: Farbe und Stärke, gemerkte Stifte, gerade Linie als Vorschau; der Radierer nimmt den Strich", async ({ page }) => {
  const id = await board(page);
  await act(page, "board", "tool", "pen");
  await expect.poll(async () => (await model(page)).pen?.colors.map((c) => c.label)).toEqual(["Default", "Gray", "Brown", "Orange", "Green", "Blue", "Purple", "Pink", "Red"]);
  await act(page, "board", "ink", { color: "red" });
  await act(page, "board", "ink", { width: 2 });
  await expect.poll(async () => { const { color, width } = (await model(page)).pen!; return { color, width }; }).toEqual({ color: "red", width: 2 });
  await act(page, "board", "save");
  await expect.poll(async () => (await model(page)).pen!.saved).toEqual([{ id: "pen.red.2", label: "Red pen, bold", ink: "pen.red", width: 2, on: true }]);
  // Der erste geht weg, und der Tipp auf den zweiten kommt, bevor die Hülle davon weiß (Astra Pro P7-012): Er bleibt, wen er meint.
  await act(page, "board", "ink", { color: "blue" });
  await act(page, "board", "save");
  await expect.poll(async () => (await model(page)).pen!.saved.map((s) => s.id)).toEqual(["pen.red.2", "pen.blue.2"]);
  await act(page, "board", "saved", "pen.blue.2", true);
  await act(page, "board", "saved", "pen.red.2", false);
  await expect.poll(async () => (await model(page)).pen!.saved.map((s) => [s.id, s.on])).toEqual([["pen.red.2", true]]);
  const straight = Array.from({ length: 14 }, (_, i) => [40 + i * 20, 200, 0.5]).flat();
  expect(await ask(page, "board", "shape", straight)).toEqual({ kind: "line", at: [40, 200, 300, 200] });
  expect(await ask(page, "board", "stroke", stroke("s-line", id, straight, { color: "red", width: 2, held: true }))).toBe(true);
  await expect.poll(async () => labels(page)).toEqual(["Drawing"]);
  await act(page, "board", "tool", "eraser");
  await act(page, "board", "touch", "down", [100, 180], CAM, false);
  await act(page, "board", "touch", "move", [100, 220], CAM, false);
  await expect.poll(async () => (await objects(page)).all).toEqual([]);
  await act(page, "board", "touch", "up", [100, 220], CAM, false);
  await expect.poll(async () => (await model(page)).count).toBe(0);
});

test("Ein Bild der Hülle kommt Stück für Stück an, wird gezeichnet und lässt sich holen", async ({ page }) => {
  await board(page);
  const png = await page.evaluate(() => { const c = document.createElement("canvas"); c.width = 320; c.height = 200; c.getContext("2d")!.fillRect(0, 0, 200, 90); return c.toDataURL("image/png").split(",")[1]!; });
  const size = Buffer.from(png, "base64").length, half = Buffer.from(png, "base64").subarray(0, 100).toString("base64"), rest = Buffer.from(png, "base64").subarray(100).toString("base64");
  expect(await ask(page, "board", "take", "cat.png", "image/png", 0, 0, "")).toEqual({ say: "“cat.png” is empty." });
  expect(await ask(page, "board", "take", "cat.png", "image/png", size, 0, "")).toEqual({});
  expect(await ask(page, "board", "take", "cat.png", "image/png", size, 0, half)).toEqual({});
  expect(await ask(page, "board", "take", "cat.png", "image/png", size, 100, rest)).toEqual({ done: true });
  await expect.poll(async () => labels(page)).toEqual(["Image: cat.png"]);
  const [image] = (await objects(page)).all, op = image!.ops[0]!;
  expect(op[0]).toBe("image");
  expect(await ask(page, "board", "image", op[1])).toBe(png);
});

test("Gesperrt: iOS zeigt das Board nur, ohne Werkzeuge, und nichts ändert sich", async ({ page }) => {
  const id = await board(page);
  await note(page, 200, 300, "Keep");
  await page.evaluate((i) => { const c = (window as unknown as { __based: { client: { openPage(id: string): Promise<{ store: { transact(n: string, fn: (tx: { update(id: string, fn: (b: { props?: Record<string, unknown> }) => void): void }) => void): void } }> } } }).__based.client; return c.openPage(i).then(({ store }) => store.transact("Lock", (tx) => tx.update(i, (b) => { b.props = { ...b.props, format: { locked: true } }; }))); }, id);
  await expect.poll(async () => (await model(page)).readOnly).toBe(true);
  const m = await model(page);
  expect([m.tools, m.adds, m.pen, m.undo]).toEqual([undefined, undefined, undefined, undefined]);
  expect((await bars(page))!.screen).toBe("board:" + id);
  // Was vor der Sperre gezeichnet war, behält die Hülle, bis das Board wieder etwas annimmt (Astra B6-001).
  expect(await ask(page, "board", "stroke", stroke("s-locked", id, WAVE))).toBeNull();
  await act(page, "board", "tool", "pen");
  expect(await ask(page, "board", "tap", 200, 300, CAM, false)).toBe("chosen");
  expect(await ask(page, "board", "tap", 200, 300, CAM, true)).toBe("chosen");
  await act(page, "board", "touch", "down", [200, 300], CAM, true);
  await act(page, "board", "touch", "up", [260, 360], CAM, true);
  expect(await labels(page)).toEqual(["Sticky note: Keep"]);
  expect((await objects(page)).over.handles).toBeUndefined();
});

test("Eine ganze Seite auf dem Board kann nur das Web zeigen: Dann zeigt es das ganze Board, auch wenn sie erst dazukommt", async ({ page }) => {
  const id = await board(page);
  await note(page, 200, 300, "Before");
  // Eine Unterseite legt sich selbst als ganze Seite aufs Board.
  await command(page, { op: "createPage", title: "Budget", parent: id });
  await expect(page.getByTestId("board")).toBeVisible();
  await expect(page.getByTestId("board")).toHaveAttribute("data-objects", "2");
  await expect.poll(async () => (await bars(page))?.screen).toBeUndefined();
  await expect.poll(async () => await part(page, "board")).toBeNull();
  // Beim nächsten Öffnen gleich.
  await back(page);
  await expect.poll(async () => (await bars(page))?.screen).toBe("home");
  await page.evaluate((i) => { location.hash = "page-" + i; }, id);
  await expect(page.getByTestId("board")).toHaveAttribute("data-objects", "2");
  // Die Leisten folgen der Seite ein Bild später; bis dahin steht dort noch der Schirm davor.
  await expect.poll(async () => (await bars(page))?.screen).toBeUndefined();
});

test("Eine Hülle, die Boards nicht kennt, zeigt das Web", async ({ page }) => {
  await openShell(page);
  await page.evaluate(() => {
    const port = ((window as unknown as { webkit: { messageHandlers: { basedBars: { postMessage(m: { part?: string }): Promise<unknown> } } } }).webkit).messageHandlers.basedBars, old = port.postMessage;
    port.postMessage = (m) => (m.part === "board" || m.part === "objects" ? Promise.reject(new Error("Unreadable part.")) : old(m));
  });
  const id = await command(page, { op: "createBoard", title: "Old shell" });
  await page.evaluate((i) => { location.hash = "page-" + i; }, id);
  await expect(page.getByTestId("board")).toBeVisible();
});
