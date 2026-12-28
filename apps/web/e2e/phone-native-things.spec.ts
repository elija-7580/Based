// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Blöcke ohne eigenen Text auf einer Seite der iPhone-App: Dateien, Formeln, Diagramme, Datenbanken, Knöpfe. Hier: was das
// Web beschreibt, malt und nach einem Tipp aufträgt. Die einzelnen Arten prüft src/mobile/pageThings.test.ts.
import { writeFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { act, ask, bars, edit, openShell, part, text, type Line, type Shell } from "./native-shell.js";

test.use({ viewport: { width: 402, height: 874 }, hasTouch: true });
test.beforeEach(({ page }) => openShell(page));

type Seed = { id: string; type: string; text?: string; props?: Record<string, unknown>; parent?: string };
type Store = { blocks: Map<string, { id: string; parent: string; props?: Record<string, unknown> }>; transact(name: string, run: (tx: { put(r: unknown): void }) => void): void };
type Opened = { client: { command(c: unknown): Promise<string>; openPage(id: string): Promise<{ store: Store }> } };

/** Eine Seite mit diesen Blöcken, geöffnet in der Hülle. */
async function open(page: Page, title: string, blocks: Seed[], props: Record<string, unknown> = {}): Promise<string> {
  const id = await page.evaluate(async ({ title, blocks, props }) => {
    const { client } = (window as unknown as { __based: Opened }).__based;
    const id = await client.command({ op: "createPage" });
    await client.command({ op: "rename", id, title });
    const { store } = await client.openPage(id), base = { createdAt: 0, updatedAt: 0, stamp: { millis: 1, counter: 0, node: "seed" } };
    store.transact("Seed", (tx) => {
      const old = store.blocks.get(id)!;
      tx.put({ kind: "block", data: { ...old, props: { ...old.props, ...props } } });
      // Die leere Zeile der neuen Seite steht vorn und stört nicht.
      blocks.forEach((b, i) => tx.put({ kind: "block", data: { ...base, id: `${id}-${b.id}`, type: b.type, parent: "b:" + (b.parent ? `${id}-${b.parent}` : id), sk: "b" + String.fromCharCode(97 + i), ...(b.text === undefined ? {} : { text: b.text }), ...(b.props ? { props: b.props } : {}) } }));
    });
    location.hash = "page-" + id;
    return id;
  }, { title, blocks, props });
  await expect.poll(async () => (await part(page, "page"))?.["page"]).toBe(id);
  await expect.poll(async () => (await text(page))?.page).toBe(id);
  await expect.poll(async () => (await text(page))!.lines.length).toBeGreaterThan(0);
  return id;
}
const line = async (page: Page, end: string): Promise<Line | undefined> => (await text(page))!.lines.find((l) => l.id.endsWith("-" + end));
const card = async (page: Page, end: string) => (await line(page, end))?.thing;
/** Ein Bild, wie es die Hülle bekommt: Breite, Höhe und wie viele Punkte Farbe haben. */
const drawn = (page: Page, source: string) => page.evaluate(async (s) => {
  const data = await (window as unknown as Shell).basedScreens!.act("page", "image", s) as string | null;
  if (!data) return null;
  const image = new Image();
  image.src = "data:image/png;base64," + data;
  await image.decode();
  const canvas = document.createElement("canvas");
  canvas.width = image.width; canvas.height = image.height;
  const pen = canvas.getContext("2d")!;
  pen.drawImage(image, 0, 0);
  const at = pen.getImageData(0, 0, canvas.width, canvas.height).data;
  let full = 0;
  for (let i = 3; i < at.length; i += 4) if (at[i]! > 40) full++;
  return { width: image.width, height: image.height, full: full / (at.length / 4), data };
}, source);
const keep = (name: string, data: string) => { if (process.env["THINGS_OUT"]) writeFileSync(`${process.env["THINGS_OUT"]}/${name}.png`, Buffer.from(data, "base64")); };
const TEX = "\\int_0^1 \\frac{x^2 + \\sqrt{x}}{\\left(1 + x\\right)^2}\\,dx = \\sum_{n=1}^{\\infty} \\frac{(-1)^n}{n}";

test("Eine Formel wird erst gemalt, wenn ihre Regeln gelten, nicht als Strich (C4-004)", async ({ page }) => {
  // Safari meldet ein Stylesheet als geladen, während es noch auf ein anderes wartet. Hier gilt es erst nach einer Weile.
  await page.evaluate(() => {
    const add = Node.prototype.appendChild;
    Node.prototype.appendChild = function <T extends Node>(this: Node, el: T): T {
      if (el instanceof HTMLLinkElement && /katex.*\.css/.test(el.href)) { el.media = "print"; setTimeout(() => { el.media = "all"; }, 2500); }
      return add.call(this, el) as T;
    };
  });
  await open(page, "Late", [{ id: "q", type: "equation", props: { expression: TEX } }]);
  await expect.poll(async () => (await card(page, "q"))?.card?.look, { timeout: 15000 }).toBe("picture");
  const [width, height] = (await card(page, "q"))!.card!.size!;
  expect(width / height).toBeLessThan(8);
});

test("Formel, Diagramm, Verlauf und Zeichen kommen als Bild, hell und dunkel", async ({ page }) => {
  await open(page, "Drawn", [
    { id: "q", type: "equation", props: { expression: TEX } }, { id: "m", type: "code", text: "graph TD\n  Draft --> Review\n  Review --> Print", props: { language: "mermaid" } },
    { id: "bad", type: "code", text: "graph TD\n  A --", props: { language: "mermaid" } },
  ], { icon: "phosphor:rocket:blue", cover: { gradient: { _0: 2 } } });
  await expect(page.getByTestId("block-editor")).toHaveCount(0);
  await expect.poll(async () => (await card(page, "q"))?.card?.look, { timeout: 15000 }).toBe("picture");
  await expect.poll(async () => (await card(page, "m"))?.card?.look, { timeout: 15000 }).toBe("picture");
  await expect.poll(async () => (await card(page, "bad"))?.detail, { timeout: 15000 }).toBeTruthy();
  expect(await card(page, "bad")).toMatchObject({ card: { look: "words", taps: true } });
  const formula = (await card(page, "q"))!.card!, graph = (await card(page, "m"))!.card!, light = await drawn(page, formula.image!);
  expect(formula.size![0]).toBeGreaterThan(150);
  expect(formula.size![0]).toBeLessThan(600);
  expect(light!.width / light!.height).toBeCloseTo(formula.size![0] / formula.size![1], 1);
  expect(light!.full).toBeGreaterThan(0.02);
  keep("formula-light", light!.data);
  const chart = await drawn(page, graph.image!);
  expect(chart!.full).toBeGreaterThan(0.1);
  keep("diagram-light", chart!.data);
  const head = (await part(page, "page"))!;
  for (const name of ["cover", "iconImage"] as const) { const made = await drawn(page, head[name] as string); expect(made!.full).toBeGreaterThan(name === "cover" ? 0.99 : 0.05); keep(name, made!.data); }
  expect(head["icon"]).toBeUndefined();
  expect(await ask(page, "page", "thing", (await line(page, "m"))!.id, "tap")).toMatchObject({ image: graph.image, name: "Diagram" });
  // Nachts andere Farben: Die Karte nennt ein neues Bild.
  await page.evaluate(() => { document.documentElement.dataset["theme"] = "dark"; });
  await expect.poll(async () => { const now = (await card(page, "q"))?.card?.image; return now !== undefined && now !== formula.image; }, { timeout: 15000 }).toBe(true);
  await expect.poll(async () => (await card(page, "m"))?.card?.image?.includes("dark"), { timeout: 15000 }).toBe(true);
  const dark = await drawn(page, (await card(page, "q"))!.card!.image!);
  expect(dark!.data).not.toBe(light!.data);
  keep("formula-dark", dark!.data);
  keep("diagram-dark", (await drawn(page, (await card(page, "m"))!.card!.image!))!.data);
});

test("Eine Datei kommt in Stücken hinein und wieder heraus", async ({ page }) => {
  await open(page, "Files", [{ id: "f", type: "file" }, { id: "i", type: "image" }]);
  const id = (await line(page, "f"))!.id;
  expect(await card(page, "f")).toMatchObject({ title: "Add a file", card: { quiet: true, taps: true } });
  expect(await ask(page, "page", "thing", id, "tap")).toEqual({ pick: "file" });
  expect((await ask(page, "page", "take", id, "Huge.mov", "video/quicktime", 300_000_000, 0, "") as { say: string }).say).toContain("larger than");
  const back = await page.evaluate(async (id) => {
    const call = (...v: unknown[]) => (window as unknown as Shell).basedScreens!.act("page", ...v) as Promise<Record<string, unknown>>;
    const size = 4_000_000, bytes = new Uint8Array(size).map((_, i) => (i * 7) % 256), step = 3 << 20;
    const b64 = (part: Uint8Array) => { let s = ""; for (let i = 0; i < part.length; i += 0x8000) s += String.fromCharCode(...part.subarray(i, i + 0x8000)); return btoa(s); };
    const said = [await call("take", id, "Paper samples.zip", "application/zip", size, 0, "")];
    for (let at = 0; at < size; at += step) said.push(await call("take", id, "Paper samples.zip", "application/zip", size, at, b64(bytes.subarray(at, at + step))));
    const got: number[] = [];
    let same = true, at: number | undefined = 0, name = "";
    while (at !== undefined) {
      const piece = await call("file", id, at), raw = atob(piece["data"] as string);
      name = piece["name"] as string;
      for (let i = 0; i < raw.length; i += 997) same &&= raw.charCodeAt(i) === bytes[at + i];
      got.push(raw.length);
      at = piece["next"] as number | undefined;
    }
    return { said, got, same, name };
  }, id);
  expect(back).toEqual({ said: [{}, {}, { done: true }], got: [3 << 20, 4_000_000 - (3 << 20)], same: true, name: "Paper samples.zip" });
  await expect.poll(() => card(page, "f")).toMatchObject({ title: "Paper samples.zip", detail: "3.8 MB", card: { look: "row", taps: true } });
  expect(await ask(page, "page", "thing", id, "tap")).toEqual({ show: "file", name: "Paper samples.zip", source: expect.any(String) });
  // Ein Bild steht danach als Bild da, und die Hülle kann es holen.
  const image = (await line(page, "i"))!.id, dot = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
  const size = Buffer.from(dot, "base64").length;
  expect(await ask(page, "page", "take", image, "Dot.png", "image/png", size, 0, "")).toEqual({});
  expect(await ask(page, "page", "take", image, "Dot.png", "image/png", size, 0, dot)).toEqual({ done: true });
  await expect.poll(async () => (await card(page, "i") as { image?: string } | undefined)?.image).toBeTruthy();
  expect(await ask(page, "page", "image", (await card(page, "i") as { image?: string }).image)).toBe(dot);
  // Löschen über das Menü der Karte, und zurück.
  await ask(page, "page", "thing", id, "delete");
  await expect.poll(() => line(page, "f")).toBeUndefined();
  await edit(page, { op: "undo" });
  await expect.poll(async () => (await card(page, "f"))?.title).toBe("Paper samples.zip");
});

test("Eine Datenbank zeigt ihre ersten Zeilen; Karte und Zeile öffnen", async ({ page }) => {
  const made = await page.evaluate(async () => {
    const { client } = (window as unknown as { __based: Opened }).__based;
    const block = await client.command({ op: "createDatabase", title: "Suppliers" }), { store } = await client.openPage(block), id = store.blocks.get(block)!.props!["databaseID"] as string;
    store.transact("Seed", (tx) => ["Ada", "Ben", "Cleo", "Dan", "Eve", "Finn", "Gus"].forEach((text, i) => tx.put({ kind: "block", data: { id: "row-" + text, type: "page", parent: "d:" + id, sk: "b" + i, text, createdAt: 0, updatedAt: 0, stamp: { millis: 1, counter: 0, node: "seed" } } })));
    return id;
  });
  await open(page, "Studio", [{ id: "d", type: "databaseInline", props: { databaseID: made, viewIDs: ["view-all"] } }, { id: "t", type: "tableOfContents" }, { id: "h", type: "heading1", text: "Rooms" }]);
  // Wie jede Datenbank in einer Seite hat der Block seine eigene Ansicht.
  await page.evaluate(async (made) => {
    const { store } = await (window as unknown as { __based: Opened }).__based.client.openPage(location.hash.replace("#page-", "")), base = { createdAt: 0, updatedAt: 0, stamp: { millis: 1, counter: 0, node: "seed" } };
    store.transact("Seed", (tx) => tx.put({ kind: "view", data: { ...base, id: "view-all", databaseID: made, blockID: [...store.blocks.keys()].find((id) => id.endsWith("-d")), name: "Everyone", type: "list", sortKey: "a0", properties: [{ id: "title", visible: true }] } }));
  }, made);
  await expect.poll(async () => (await card(page, "d"))?.title, { timeout: 15000 }).toBe("Suppliers");
  await expect.poll(async () => (await card(page, "d"))?.detail, { timeout: 15000 }).toBe("Everyone · 7 pages");
  const id = (await line(page, "d"))!.id;
  expect((await card(page, "d"))!.card).toMatchObject({ look: "list", taps: true, more: "2 more", rows: ["Ada", "Ben", "Cleo", "Dan", "Eve"].map((title) => ({ id: "row-" + title, title })) });
  expect((await card(page, "t"))!.card!.rows).toMatchObject([{ title: "Rooms", depth: 0 }]);
  expect(await ask(page, "page", "thing", (await line(page, "t"))!.id, "row", (await line(page, "h"))!.id)).toEqual({ to: (await line(page, "h"))!.id });
  const studio = await page.evaluate(() => location.hash);
  await ask(page, "page", "thing", id, "row", "row-Ben");
  await expect.poll(async () => (await part(page, "page"))?.title).toBe("Ben");
  await page.evaluate((h) => { location.hash = h; }, studio);
  await expect.poll(async () => (await card(page, "d"))?.title, { timeout: 15000 }).toBe("Suppliers");
  await ask(page, "page", "thing", id, "tap");
  await expect.poll(async () => (await bars(page))?.screen, { timeout: 15000 }).toMatch(/^list:/);
  await expect.poll(async () => (await part(page, "list"))?.title).toBe("Suppliers");
});

test("„/“ setzt eine Formel ein, das Blatt nimmt sie an, ein Fehler bleibt im Blatt", async ({ page }) => {
  await open(page, "Maths", [{ id: "a", type: "text", text: "" }]);
  await edit(page, { op: "end" });
  for (const c of "/block eq") { const at = (await text(page))!.caret!.from; await edit(page, { op: "text", from: at, to: at, insert: c }); }
  const hit = async () => (await text(page))!.suggest.find((s) => /equation/i.test(s.title));
  await expect.poll(hit).toBeTruthy();
  await edit(page, { op: "pick", id: (await hit())!.id });
  await expect.poll(async () => (await text(page))!.begin).toBeTruthy();
  const id = (await text(page))!.begin!;
  await ask(page, "page", "thing", id, "tap");
  await expect.poll(async () => (await part(page, "form"))?.title).toBe("Equation");
  await act(page, "form", "set", "text", "\\frac{a}{");
  await act(page, "form", "save");
  await expect.poll(async () => (await part(page, "form"))?.["error"], { timeout: 15000 }).toBeTruthy();
  await act(page, "form", "set", "text", "\\frac{a}{b}");
  await act(page, "form", "save");
  await expect.poll(() => part(page, "form")).toBeNull();
  await expect.poll(async () => (await text(page))!.lines.find((l) => l.id === id)?.thing, { timeout: 15000 }).toMatchObject({ title: "\\frac{a}{b}", card: { look: "picture" } });
});

test("Ein Knopf tut dasselbe wie im Browser; einer ohne Schritte führt in den Editor", async ({ page }) => {
  await open(page, "Buttons", [
    { id: "b", type: "button", props: { buttonLabel: "Add a line", buttonActions: [{ kind: "insertBlocks" }] } }, { id: "k", type: "todo", text: "Call the printer", parent: "b" },
    { id: "h", type: "code", text: "<title>Price list</title><p>Hello</p>", props: { language: "html" } }, { id: "u", type: "hologram" }, { id: "n", type: "button", props: { buttonLabel: "Empty" } },
  ]);
  expect(await card(page, "u")).toMatchObject({ card: { quiet: true } });
  expect(await line(page, "k")).toBeUndefined();
  const out = await ask(page, "page", "thing", (await line(page, "b"))!.id, "tap") as { to?: string };
  await expect.poll(async () => (await text(page))!.lines.map((l) => l.runs?.map((r) => r.t).join("") ?? l.thing!.title)).toContain("Call the printer");
  expect((await text(page))!.lines.some((l) => l.id === out.to)).toBe(true);
  const html = await ask(page, "page", "thing", (await line(page, "h"))!.id, "tap") as { html: string; name: string };
  expect(html.name).toBe("Price list");
  expect(html.html).toContain("Content-Security-Policy");
  await ask(page, "page", "thing", (await line(page, "n"))!.id, "edit");
  await expect(page.getByTestId("block-editor")).toBeVisible();
  await expect.poll(async () => (await bars(page))?.screen).toBeUndefined();
  // „Edit button“ führt zu seinen Einstellungen, nicht nur zur Seite (Astra, 26.12.2026, F023).
  await expect(page.getByLabel("Button name")).toBeVisible();
  // Danach gilt ein neues Ziel auf derselben Seite, nicht mehr der Knopf (Astra Pro V-008).
  await page.evaluate(() => { location.hash += "/" + location.hash.slice("#page-".length) + "-b"; });
  await expect(page.locator(".bx2-flash", { hasText: "Add a line" }).first()).toBeVisible();
});

test("„Edit button“ zeigt den Namen des Knopfs auch, wenn er am Ende einer langen Seite steht (Astra, 27.12.2026, F023)", async ({ page }) => {
  await open(page, "", [...Array.from({ length: 40 }, (_, i) => ({ id: "p" + i, type: "paragraph", text: "Line " + i })), { id: "n", type: "button", text: "" }]);
  await ask(page, "page", "thing", (await line(page, "n"))!.id, "edit");
  await expect(page.getByLabel("Button name")).toBeFocused();
  await page.waitForTimeout(600);
  await expect(page.getByLabel("Button name")).toBeInViewport({ ratio: 1 });
});

test("Ein Transkript ohne seine Besprechung bleibt im Web", async ({ page }) => {
  const id = await page.evaluate(async () => {
    const { client } = (window as unknown as { __based: Opened }).__based;
    const id = await client.command({ op: "createPage" }), { store } = await client.openPage(id);
    store.transact("Seed", (tx) => tx.put({ kind: "block", data: { id: id + "-m", type: "transcript", parent: "b:" + id, sk: "b", createdAt: 0, updatedAt: 0, stamp: { millis: 1, counter: 0, node: "seed" } } }));
    location.hash = "page-" + id;
    return id;
  });
  await expect(page.getByTestId("block-editor")).toBeVisible();
  expect((await part(page, "page"))?.["page"]).not.toBe(id);
  await expect.poll(async () => (await bars(page))?.screen).toBeUndefined();
});

// 27.12.2026, UI-Test im Simulator: Aus „… for Mia“ wurde „… for Mi“, wenn man gleich nach dem Tippen zurückging.
test("Schnell getippt kommt der Titel ganz an, bis zum letzten Buchstaben", async ({ page }) => {
  await open(page, "", [{ id: "a", type: "paragraph", text: "x" }]);
  for (let round = 0; round < 12; round++) {
    const want = `Interview questions for Mia ${round}`;
    await page.evaluate(async ({ want, round }) => {
      for (let n = 1; n <= want.length; n++) {
        void (window as unknown as Shell).basedScreens!.act("page", "title", want.slice(0, n));
        await new Promise((done) => setTimeout(done, (n * 7 + round * 5) % 24));
      }
    }, { want, round });
    await expect.poll(async () => (await part(page, "page"))?.title, { message: `Durchgang ${round}` }).toBe(want);
  }
});
