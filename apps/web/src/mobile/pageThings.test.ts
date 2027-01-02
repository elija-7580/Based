// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// @vitest-environment jsdom
import { blockCommands as cmd, MemoryPersistence, plainText, WorkspaceStore, type Block, type BlockProps, type WireRecord } from "@based/core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Drawn } from "./nativePaint.js";
import { nativePageFits, PageText, type NativeThing, type PagePatch } from "./pageText.js";
import { htmlTitle, PageThings, TAKE_MAX, type PageThingsHost } from "./pageThings.js";

// Gemalt wird im Browser (apps/web/e2e/phone-native-things.spec.ts); hier zählt, was daraus für die Karte folgt.
const drawn = vi.hoisted(() => ({ out: undefined as Drawn | undefined, then: [] as (() => void)[] }));
vi.mock("./nativePaint.js", () => ({
  mathSource: (tex: string) => "paint:math:light:" + tex, diagramSource: (code: string) => "paint:mermaid:light:" + code,
  painted: (_: string, then: () => void) => { if (!drawn.out) drawn.then.push(then); return drawn.out; },
}));

const block = (id: string, type: string, sk: string, props?: BlockProps, text?: string, parent = "b:P"): WireRecord =>
  ({ kind: "block", data: { id, type, parent, sk, ...(text === undefined ? {} : { text }), ...(props ? { props } : {}), createdAt: 0, updatedAt: 0, stamp: { millis: 1, counter: 0, node: "x" } } as Block });

function open(records: WireRecord[], over: Partial<PageThingsHost> = {}) {
  let now = 1000;
  const store = new WorkspaceStore({ persistence: new MemoryPersistence([block("P", "page", "a0", undefined, "Page", "w"), ...records]), node: "n", now: () => (now += 10) });
  const calls: string[] = [], sent: PagePatch[] = [];
  const things = new PageThings({
    store, pageID: "P", readOnly: () => false, page: (id) => plainText(store.blocks.get(id)?.text), pageExists: (id) => store.blocks.has(id), include: async () => false, later: () => { calls.push("later"); },
    open: (id) => { calls.push("open " + id); }, form: (f) => { calls.push(f.kind); }, web: () => { calls.push("web"); }, confirm: async () => true, recording: () => false,
    asset: async () => ({ error: "Offline" }), upload: async () => "based-asset:new", html: (code) => "<!doctype html>" + code, ...over,
  });
  const lead = { symbol: "doc.text" };
  const text = new PageText({ store, pageID: "P", send: (p) => { sent.push(p); }, page: (id) => ({ title: plainText(store.blocks.get(id)?.text), lead }), slash: [], slashLead: () => lead, mentions: async () => ({ items: [], failed: false }), mentionLead: () => lead, open: () => undefined, things });
  text.start();
  const lines = () => { text.later(); return sent; };
  return { store, things, text, calls, sent, lines, thing: (id: string): NativeThing | undefined => { const f = cmd.flatPage(store, "P"); return things.describe(store.blocks.get(id)!, f); } };
}

// Node kennt keinen FileReader; die Bytes sind dieselben.
vi.stubGlobal("FileReader", class {
  result = ""; onload?: () => void;
  readAsDataURL(b: Blob) { void b.arrayBuffer().then((a) => { this.result = "data:;base64," + Buffer.from(a).toString("base64"); this.onload?.(); }); }
});

beforeEach(() => { drawn.out = undefined; drawn.then = []; });

describe("Blöcke ohne Text", () => {
  it("lässt keine Seite wegen einer Art fallen, die es nicht kennt; ein Transkript ohne Besprechung bleibt im Web", () => {
    const a = open([block("x", "hologram", "a0"), block("c", "breadcrumb", "a1")]);
    expect(nativePageFits(a.store, "P")).toBe(true);
    expect(a.thing("x")).toMatchObject({ title: "Hologram", card: { look: "row", quiet: true } });
    expect(a.thing("x")!.card!.taps).toBeUndefined();
    expect(nativePageFits(open([block("m", "meeting", "a0"), block("t", "transcript", "a0", { segments: [] }, undefined, "b:m")]).store, "P")).toBe(true);
    expect(nativePageFits(open([block("t", "transcript", "a0")]).store, "P")).toBe(false);
  });

  it("nennt Dateien mit Name und Größe und fragt leere nach ihrem Inhalt", async () => {
    const a = open([
      block("f", "file", "a0", { asset: { id: "1", name: "Plan.xlsx", mime: "application/vnd.ms-excel", size: 20_480 } }), block("p", "pdf", "a1", { asset: { id: "2", name: "Lease.pdf", size: 3_250_586 } }),
      block("s", "audio", "a2", { asset: { id: "3", name: "Memo.m4a" } }), block("v", "video", "a3", { url: "https://cdn.example.org/a/tour%20one.mp4?x=1" }), block("e", "image", "a4"),
      block("big", "video", "a5", { asset: { id: "4", name: "Film.mov", size: 400_000_000 } }), block("i", "image", "a6", { asset: { id: "5", name: "Desk.jpg" } }),
    ]);
    expect(a.thing("f")).toMatchObject({ title: "Plan.xlsx", detail: "20 KB", lead: { symbol: "tablecells" }, card: { look: "row", taps: true } });
    expect(a.thing("p")).toMatchObject({ title: "Lease.pdf", detail: "PDF · 3.1 MB" });
    expect(a.thing("s")).toMatchObject({ title: "Memo.m4a", card: { look: "audio" } });
    expect(a.thing("v")).toMatchObject({ title: "tour one.mp4", detail: "cdn.example.org", card: { look: "video" } });
    expect(a.thing("e")).toMatchObject({ title: "Add an image", card: { look: "row", quiet: true, taps: true } });
    expect(await a.things.act("e", "tap")).toEqual({ pick: "image" });
    expect(await a.things.act("s", "tap")).toEqual({ show: "audio", name: "Memo.m4a", source: "3" });
    expect(await a.things.act("v", "tap")).toEqual({ show: "video", name: "Video", url: "https://cdn.example.org/a/tour%20one.mp4?x=1", source: "https://cdn.example.org/a/tour%20one.mp4?x=1" });
    const hush = vi.spyOn(a.things.meetings!, "hush");
    expect((await a.things.act("big", "tap")).say).toContain("larger than 250 MB");
    expect(hush).not.toHaveBeenCalled();
    // Ein hochgeladenes Bild trägt nur `asset`, keine Adresse.
    expect(a.sent[0]!.lines.at(-1)!.thing).toMatchObject({ image: "based-asset:5" });
  });

  it("spielt nichts, während aufgenommen wird, und sagt es", async () => {
    const a = open([block("s", "audio", "a0", { asset: { id: "3", name: "Memo.m4a" } })], { recording: () => true });
    expect(await a.things.act("s", "tap")).toEqual({ say: "Stop the recording first. Then this plays." });
  });

  it("gibt eine Datei in Stücken heraus und nimmt sie in Stücken an", async () => {
    const bytes = new Uint8Array(7 * 1024 * 1024).map((_, i) => i % 251);
    let loads = 0, taken: File | undefined;
    const a = open([block("f", "file", "a0", { asset: { id: "1", name: "Big.bin" } }), block("e", "file", "a1")], {
      asset: async () => { loads++; return { bytes: bytes.buffer }; }, upload: async (f) => { taken = f; return "based-asset:sha"; },
    });
    const parts: Uint8Array[] = [];
    for (let at: number | undefined = 0; at !== undefined;) {
      const piece = await a.things.file("f", at);
      if ("error" in piece) throw new Error(piece.error);
      expect(piece).toMatchObject({ name: "Big.bin", size: bytes.length });
      parts.push(Uint8Array.from(atob(piece.data), (c) => c.charCodeAt(0)));
      at = piece.next;
    }
    expect(parts.length).toBe(3);
    expect(loads).toBe(1);
    expect(Buffer.compare(Buffer.concat(parts), Buffer.from(bytes))).toBe(0);

    expect((await a.things.take("e", "Huge.zip", "", TAKE_MAX + 1, 0, "")).say).toContain("larger than");
    expect(await a.things.take("e", "Notes.txt", "text/plain", 5, 0, "")).toEqual({});
    expect(await a.things.take("e", "Notes.txt", "text/plain", 5, 0, btoa("hel"))).toEqual({});
    expect(await a.things.take("e", "Notes.txt", "text/plain", 5, 3, btoa("lo"))).toEqual({ done: true });
    expect(await taken!.text()).toBe("hello");
    expect(a.store.blocks.get("e")!.props!.asset).toEqual({ id: "sha", name: "Notes.txt", mime: "text/plain", size: 5 });
    expect(await a.things.file("gone", 0)).toEqual({ error: "This file is gone." });
  });

  it("zeigt eine Formel als Bild, sobald es da ist, und bis dahin ihren Text", () => {
    const a = open([block("q", "equation", "a0", { expression: "a^2" }), block("z", "equation", "a1", { expression: "" })]);
    expect(a.thing("q")).toMatchObject({ title: "a^2", card: { look: "words", taps: true } });
    drawn.out = { size: [40, 20] };
    for (const then of drawn.then) then();
    expect(a.calls).toContain("later");
    expect(a.thing("q")).toMatchObject({ title: "a^2", card: { look: "picture", image: "paint:math:light:a^2", size: [40, 20] } });
    drawn.out = { error: "Expected }" };
    expect(a.thing("q")).toMatchObject({ detail: "Expected }", card: { look: "words" } });
    expect(a.thing("z")).toMatchObject({ title: "Add an equation", card: { quiet: true } });
  });

  it("öffnet HTML abgeschottet und Diagramme groß; „Edit code“ steht im Menü", async () => {
    const a = open([block("h", "code", "a0", { language: "html" }, "<title>Price &amp; plan</title><p>Hi</p>"), block("m", "code", "a1", { language: "mermaid" }, "graph TD\nA-->B"), block("n", "code", "a2", { language: "html" }, "")]);
    expect(a.thing("h")).toMatchObject({ title: "Price & plan", detail: "HTML page" });
    expect((await a.things.act("h", "tap")).html).toContain("<!doctype html><title>");
    drawn.out = { size: [100, 80] };
    expect(await a.things.act("m", "tap")).toEqual({ image: "paint:mermaid:light:graph TD\nA-->B", name: "Diagram" });
    await a.things.act("m", "edit");
    await a.things.act("n", "tap");
    expect(a.calls).toEqual(["code", "code"]);
    expect(a.thing("m")!.card!.menu!.map((m) => m.label)).toEqual(["Edit code", "Duplicate", "Delete"]);
    expect(htmlTitle("<h1>Big <b>news</b></h1>")).toBe("Big news");
    expect(htmlTitle("<!-- <title>Alt</title> --><title>Neu</title>")).toBe("Neu");
    expect(htmlTitle("<script>s = '<!--'</script><title>Neu</title><!-- Ende -->")).toBe("Neu");
    expect(htmlTitle("<!--><title>Neu</title><!-- Ende -->")).toBe("Neu");
    expect(htmlTitle("<style-guide></style-guide><title>Neu</title><style></style>")).toBe("Neu");
    expect(htmlTitle('<svg><script href="a.js"/><title>Neu</title><script></script></svg>')).toBe("Neu");
    expect(htmlTitle("<title>A &lt; B &#39;x&#39; &uuml;ber&nbsp;&amp;lt;</title>")).toBe("A < B 'x' über &lt;");
  });

  it("liest den Kartentitel hinter einem langen eingebetteten Favicon", () => {
    const html = '<link rel="icon" href="data:image/png;base64,' + "A".repeat(220_000) + '"><title>Winter garden</title>';
    expect(open([block("h", "code", "a0", { language: "html" }, html)]).thing("h")?.title).toBe("Winter garden");
  });

  it("nimmt ohne Titel auch eine späte erste Überschrift", () => {
    expect(htmlTitle("<meta charset=utf-8>".repeat(12_000) + "<h2>Winter <b>garden</b></h2><h3>Later</h3>")).toBe("Winter garden");
  });

  it("nimmt den Namen eines Symbols nur, wenn die Seite selbst keinen hat", () => {
    const icon = '<svg viewBox="0 0 9 9"><title>Menu icon</title><path d="M0 0"/></svg>';
    expect(htmlTitle(`${icon}<h1>Winter garden</h1>`)).toBe("Winter garden");
    expect(htmlTitle(`${icon}<title>Plants</title><h1>Winter garden</h1>`)).toBe("Plants");
    expect(htmlTitle(`<svg><svg><title>Inner</title></svg><title>Outer</title></svg><h2>Winter garden</h2>`)).toBe("Winter garden");
    expect(htmlTitle(`${icon}<p>Text</p>`)).toBe("Menu icon");
    expect(htmlTitle(`<h1> ${icon} </h1>`)).toBe("Menu icon");
    expect(htmlTitle(`<svg><title>Open</title><h1>Winter garden</h1>`)).toBe("Open");
  });

  it("hält nur ein echtes <svg> für eine Zeichnung", () => {
    expect(htmlTitle("<svg-icon><h1>Garden</h1></svg-icon>")).toBe("Garden");
    expect(htmlTitle('<div title="<svg>"><h1>Garden</h1></div><svg></svg>')).toBe("Garden");
    expect(htmlTitle("<svg/><h1>Garden</h1><svg></svg>")).toBe("Garden");
    expect(htmlTitle('<svg viewBox="0 0 9 9" /><h1>Garden</h1><svg><title>Icon</title></svg>')).toBe("Garden");
    expect(htmlTitle("<title-bar>Menu</title><h1-big>Large</h1><h1>Garden</h1>")).toBe("Garden");
  });

  it("liest an spitzen Klammern in Attributen vorbei", () => {
    expect(htmlTitle('<h1 title="a<b">Text</h1>')).toBe("Text");
    expect(htmlTitle("<h1 title='a>b'>One <a title=\"c<d\">two</a></h1>")).toBe("One two");
    expect(htmlTitle('<title data-x="a<b">Plants</title>')).toBe("Plants");
  });

  it("sucht den Titel auch in kaputten großen Dateien schnell", () => {
    // Je Form quadratisch gesucht dauerte 1 MB mehrere Sekunden.
    for (const piece of ["<script>", "<script ", "<!-- ", "<title", "<title>", "<h1>", "<svg>", "<svg></svg>", '<h1 "', `<h1 "'`, "<h1 '\"' ", '<h1 a="b" ', "</svg>", "<svg/>", '<svg "', `<svg "'`, "<svg-", '<a b="<svg>">']) {
      const since = performance.now();
      htmlTitle("<p>" + piece.repeat(1_000_000 / piece.length));
      expect(performance.now() - since, piece).toBeLessThan(2000);
    }
  });

  it("liest den Titel einer HTML-Seite nur neu, wenn sie sich ändert", async () => {
    const read = vi.spyOn(DOMParser.prototype, "parseFromString");
    try {
      const html = (title: string) => `<title>${title} &amp; co</title>`;
      const a = open([block("c", "code", "a0", { language: "html" }, html("Plants")), block("t", "text", "a1", undefined, "One")]);
      expect(a.thing("c")!.title).toBe("Plants & co");
      const before = read.mock.calls.length;
      cmd.setBlockText(a.store, "t", "Two");
      await Promise.resolve();
      expect(a.thing("c")!.title).toBe("Plants & co");
      expect(read.mock.calls.length, "andere Zeile geändert").toBe(before);
      cmd.setBlockText(a.store, "c", html("Trees"));
      await Promise.resolve();
      expect(a.sent.at(-1)!.lines[0]!.thing!.title).toBe("Trees & co");
    } finally { read.mockRestore(); }
  });

  it("führt im Inhaltsverzeichnis zu jeder Überschrift und folgt ihren Namen", async () => {
    const a = open([block("t", "tableOfContents", "a0"), block("h", "heading1", "a1", undefined, "Start"), block("k", "heading3", "a2", undefined, "Detail"), block("z", "heading4", "a3", undefined, "Fine print")]);
    expect(a.sent[0]!.lines[0]!.thing!.card!.rows).toEqual([{ id: "h", title: "Start", depth: 0 }, { id: "k", title: "Detail", depth: 2 }, { id: "z", title: "Fine print", depth: 3 }]);
    cmd.setBlockText(a.store, "h", "Begin");
    await Promise.resolve();
    expect(a.sent.at(-1)!.lines[0]!.thing!.card!.rows![0]!.title).toBe("Begin");
    expect(await a.things.act("t", "row", "k")).toEqual({ to: "k" });
  });

  it("führt die Schritte eines Knopfs aus und hält bei einer Rückfrage an", async () => {
    let yes = false;
    const steps = { buttonLabel: "Add line", buttonActions: [{ kind: "confirm", message: "Sure?" }, { kind: "insertBlocks" }, { kind: "openURL", url: "example.org" }] } as unknown as BlockProps;
    const a = open([block("b", "button", "a0", steps), block("k", "text", "a0", undefined, "New line", "b:b"), block("n", "button", "a1", { buttonLabel: "Empty" })], { confirm: async () => yes });
    expect(a.thing("b")).toMatchObject({ title: "Add line", card: { look: "button", taps: true } });
    expect(a.sent[0]!.lines.map((l) => l.id)).toEqual(["b", "n"]);
    vi.useFakeTimers({ now: 10_000 });
    try {
      expect(await a.things.act("b", "tap")).toEqual({});
      expect(cmd.flatPage(a.store, "P").length).toBe(2);
      yes = true;
      // Gleich noch einmal: derselbe Tipp, nichts geschieht.
      expect(await a.things.act("b", "tap")).toEqual({});
      vi.advanceTimersByTime(500);
      const out = await a.things.act("b", "tap");
      const made = cmd.flatPage(a.store, "P")[1]!;
      expect(plainText(made.block.text)).toBe("New line");
      expect(out).toEqual({ to: made.id, open: "https://example.org" });
      vi.advanceTimersByTime(500);
      await a.things.act("n", "tap");
      expect(a.calls).toContain("web");
    } finally { vi.useRealTimers(); }
  });

  it("lässt zwei verschiedene Knöpfe kurz nacheinander beide laufen", async () => {
    const go = (url: string) => ({ buttonActions: [{ kind: "openURL", url }] }) as unknown as BlockProps;
    const a = open([block("b", "button", "a0", go("one.example")), block("c", "button", "a1", go("two.example"))]);
    vi.useFakeTimers({ now: 10_000 });
    try {
      expect(await a.things.act("b", "tap")).toEqual({ open: "https://one.example" });
      vi.advanceTimersByTime(200);
      expect(await a.things.act("c", "tap")).toEqual({ open: "https://two.example" });
      expect(await a.things.act("b", "tap")).toEqual({});
    } finally { vi.useRealTimers(); }
  });

  it("startet nicht, was der Knopf beim Tippen noch nicht zeigte", async () => {
    const go = (url: string) => ({ buttonActions: [{ kind: "openURL", url }] }) as unknown as BlockProps;
    const a = open([block("b", "button", "a0", go("one.example"))]), shown = a.thing("b")!.card!.plan;
    a.store.transact("Edit", (tx) => tx.update("b", (b) => { b.props = go("two.example"); }));
    expect(await a.things.act("b", "tap", null, shown)).toEqual({ say: "This button was changed. Tap it again to run it." });
    expect(await a.things.act("b", "tap", null, a.thing("b")!.card!.plan)).toEqual({ open: "https://two.example" });
  });

  it("führt nach der Rückfrage nichts aus, was nicht bestätigt wurde", async () => {
    const steps = (text: string) => ({ buttonLabel: "Go", buttonActions: [{ kind: "confirm", message: text }, { kind: "openURL", url: "example.org" }] }) as unknown as BlockProps;
    let still = false, during = () => undefined as void;
    const a = open([block("b", "button", "a0", steps("Sure?"))], { readOnly: () => still, confirm: async () => { during(); return true; } });
    vi.useFakeTimers({ now: 10_000 });
    try {
      during = () => { a.store.transact("Edit", (tx) => tx.update("b", (b) => { b.props = steps("Other"); })); };
      expect(await a.things.act("b", "tap")).toEqual({ say: "This button was changed. Tap it again to run it." });
      vi.advanceTimersByTime(500);
      during = () => { still = true; };
      expect(await a.things.act("b", "tap")).toEqual({});
    } finally { vi.useRealTimers(); }
  });

  it("zeigt unter einer Kopie den Inhalt des Originals und führt zu seiner Seite", async () => {
    const a = open([block("Q", "page", "a1", undefined, "Rules", "w"), block("o", "syncedBlock", "a0", { syncSource: "o" }, undefined, "b:Q"), block("x", "text", "a0", undefined, "Shared", "b:o"), block("s", "syncedBlock", "a0", { syncSource: "o" }), block("l", "syncedBlock", "a1", { syncSource: "lost" })]);
    expect(a.sent[0]!.lines.map((l) => [l.id, l.depth])).toEqual([["s", 0], ["x", 1], ["l", 0]]);
    expect(a.thing("s")).toMatchObject({ detail: "Original in Rules", card: { taps: true } });
    expect(a.thing("s")!.card!.menu!.map((m) => m.id)).toContain("unsync");
    await a.things.act("s", "tap");
    expect(a.calls).toContain("open Q");
    expect(a.thing("l")).toMatchObject({ detail: "The original was deleted." });
  });

  it("führt von einer Kopie auf derselben Seite zum Original", async () => {
    const a = open([block("o", "syncedBlock", "a0", { syncSource: "o" }), block("s", "syncedBlock", "a1", { syncSource: "o" })]);
    expect(a.thing("s")).toMatchObject({ detail: "The original is on this page", card: { taps: true } });
    expect(await a.things.act("s", "tap")).toEqual({ to: "o" });
    expect(a.thing("o")!.card!.taps).toBeUndefined();
  });

  it("lädt eine fehlende Datenbank auf einen Tipp noch einmal", async () => {
    let tries = 0;
    const a = open([block("d", "databaseInline", "a0", { databaseID: "D" })], { include: async () => { tries++; return false; } });
    await new Promise((r) => setTimeout(r, 0));
    expect(a.thing("d")).toMatchObject({ detail: "This database is not on this device. Tap to try again.", card: { taps: true } });
    expect(tries).toBe(1);
    expect(await a.things.act("d", "tap")).toEqual({});
    expect(a.thing("d")).toMatchObject({ detail: "Loading…" });
    expect(tries).toBe(2);
    expect(a.calls.filter((c) => c.startsWith("open"))).toEqual([]);
  });

  it("bietet nach dem Entsperren wieder an, was sich tun lässt", async () => {
    let still = true;
    const a = open([block("e", "file", "a0")], { readOnly: () => still });
    expect(a.sent[0]!.lines[0]!.thing!.title).toBe("No file yet");
    still = false;
    a.text.unpeek();
    await Promise.resolve();
    expect(a.sent.at(-1)!.lines[0]!.thing!.title).toBe("Add a file");
  });

  it("nimmt zwei Dateien zugleich an und gibt eine abgebrochene frei", async () => {
    const taken: string[] = [];
    let loads = 0;
    const a = open([block("e", "file", "a0"), block("m", "file", "a1"), block("f", "file", "a2", { asset: { id: "1", name: "Big.bin" } })], {
      upload: async (f) => { taken.push(f.name + ":" + await f.text()); return "based-asset:" + f.name; }, asset: async () => { loads++; return { bytes: new Uint8Array(6 * 1024 * 1024).buffer }; } });
    const take = (id: string, name: string, at: number, data: string) => a.things.take(id, name, "text/plain", 2, at, data && btoa(data));
    await take("e", "A", 0, ""); await take("m", "B", 0, "");
    expect([await take("e", "A", 0, "a"), await take("m", "B", 0, "x"), await take("e", "A", 1, "b"), await take("m", "B", 1, "y")]).toEqual([{}, {}, { done: true }, { done: true }]);
    expect(taken).toEqual(["A:ab", "B:xy"]);
    await a.things.file("f", 0);
    a.things.release("f");
    await a.things.file("f", 0);
    expect(loads).toBe(2);
  });

  it("ändert auf einer Seite nur zum Lesen nichts und bietet es nicht an", async () => {
    const a = open([block("e", "image", "a0"), block("b", "button", "a1"), block("q", "equation", "a2", { expression: "x" })], { readOnly: () => true });
    expect(a.thing("e")).toEqual({ title: "No image yet", lead: { symbol: "photo" }, card: { look: "row", quiet: true } });
    expect(a.thing("b")!.card).toEqual({ look: "button", quiet: true });
    for (const id of ["e", "b", "q"]) for (const what of ["tap", "delete", "duplicate"]) expect(await a.things.act(id, what)).toEqual({});
    expect(cmd.flatPage(a.store, "P").length).toBe(3);
    expect(a.calls).toEqual([]);
    expect((await a.things.take("e", "a.png", "image/png", 3, 0, "")).say).toBeTruthy();
  });

  it("ändert nichts mehr an einem Block, der inzwischen auf einer anderen Seite steht", async () => {
    const a = open([block("Q", "page", "a1", undefined, "Other", "w"), block("i", "file", "a0", { asset: { id: "1", name: "A.bin" } }), block("q", "equation", "a1", { expression: "x" })]);
    a.store.transact("Move", (tx) => { for (const id of ["i", "q"]) tx.update(id, (b) => { b.parent = "b:Q"; }); });
    for (const id of ["i", "q"]) for (const what of ["delete", "duplicate", "tap"]) expect(await a.things.act(id, what)).toEqual({});
    expect(a.store.children("b:Q")).toEqual(["i", "q"]);
    expect(a.store.blocks.get("i")!.trashedAt).toBeUndefined();
    expect(a.calls).toEqual([]);
  });

  it("mischt nie zwei Fassungen einer Datei", async () => {
    const a = open([block("f", "file", "a0", { asset: { id: "1", name: "Big.bin" } })], { asset: async (id) => ({ bytes: new Uint8Array(6 * 1024 * 1024).fill(Number(id)).buffer }) });
    const first = await a.things.file("f", 0);
    if ("error" in first) throw new Error(first.error);
    cmd.setBlockProps(a.store, ["f"], { asset: { id: "2", name: "Big.bin" } });
    expect(await a.things.file("f", first.next!)).toEqual({ error: "This file was replaced while it loaded. Open it again." });
    // Von vorn geöffnet kommt die neue, ganz.
    const again = await a.things.file("f", 0);
    if ("error" in again) throw new Error(again.error);
    expect(atob(again.data).charCodeAt(0)).toBe(2);
    expect(await a.things.file("f", again.next!)).toMatchObject({ size: 6 * 1024 * 1024 });
  });

  it("überschreibt keine Datei, die ein anderes Gerät inzwischen hinzugefügt hat", async () => {
    let during = () => undefined as void;
    const a = open([block("Q", "page", "a1", undefined, "Other", "w"), block("e", "file", "a0"), block("m", "file", "a1")], { upload: async () => { during(); return "based-asset:mine"; } });
    expect(await a.things.take("e", "A.txt", "text/plain", 1, 0, "")).toEqual({});
    during = () => { cmd.setBlockProps(a.store, ["e"], { asset: { id: "theirs", name: "B.txt" } }); };
    expect((await a.things.take("e", "A.txt", "text/plain", 1, 0, btoa("a"))).say).toContain("already has a file");
    expect(a.store.blocks.get("e")!.props!.asset!.id).toBe("theirs");
    // Auch eine spätere Auswahl fragt gleich beim ersten Stück.
    expect((await a.things.take("e", "C.txt", "text/plain", 1, 0, "")).say).toContain("already has a file");
    expect(await a.things.take("m", "A.txt", "text/plain", 1, 0, "")).toEqual({});
    during = () => { a.store.transact("Move", (tx) => tx.update("m", (b) => { b.parent = "b:Q"; })); };
    expect((await a.things.take("m", "A.txt", "text/plain", 1, 0, btoa("a"))).say).toBe("This block is gone.");
    expect(a.store.blocks.get("m")!.props?.asset).toBeUndefined();
  });

  it("legt eine Datei nur in einen Block der Art, für die sie gewählt wurde", async () => {
    const a = open([block("p", "pdf", "a0"), block("q", "pdf", "a1")]), turn = (id: string) => a.store.transact("Turn", (tx) => tx.update(id, (b) => { b.type = "audio"; }));
    // Vor dem ersten Stück: Die Hülle nennt, wofür gewählt wurde.
    turn("p");
    expect((await a.things.take("p", "A.pdf", "application/pdf", 2, 0, "", "pdf")).say).toBe("This block is gone.");
    // Zwischen zwei Stücken, auch ohne diese Angabe.
    expect(await a.things.take("q", "A.pdf", "application/pdf", 2, 0, "")).toEqual({});
    turn("q");
    expect((await a.things.take("q", "A.pdf", "application/pdf", 2, 0, btoa("ab"))).say).toBe("This block is gone.");
    for (const id of ["p", "q"]) expect(a.store.blocks.get(id)!.props?.asset).toBeUndefined();
    // Eine neue Auswahl gilt der neuen Art.
    expect(await a.things.take("q", "A.m4a", "audio/mp4", 2, 0, "")).toEqual({});
  });

  it("lässt die Stücke eines abgebrochenen Hochladens los", async () => {
    const a = open([block("e", "file", "a0")]);
    await a.things.take("e", "A", "", 4, 0, "");
    await a.things.take("e", "A", "", 4, 0, btoa("ab"));
    a.things.release("e");
    expect((await a.things.take("e", "A", "", 4, 2, btoa("cd"))).say).toContain("couldn’t be added");
  });

  it("lädt die Datei, die angetippt wurde, und keine, die sie inzwischen ersetzt hat", async () => {
    const a = open([block("s", "audio", "a0", { asset: { id: "1", name: "A.m4a" } }), block("u", "file", "a1", { url: "based-asset:7" })], { asset: async () => ({ bytes: new Uint8Array(3).buffer }) });
    expect(a.thing("s")!.card!.source).toBe("1");
    const { source } = await a.things.act("s", "tap");
    expect(await a.things.file("s", 0, source)).toMatchObject({ name: "A.m4a" });
    cmd.setBlockProps(a.store, ["s"], { asset: { id: "2", name: "B.m4a" } });
    expect(a.thing("s")!.card!.source).toBe("2");
    expect(await a.things.file("s", 0, source)).toEqual({ error: "This file was replaced while it loaded. Open it again." });
    expect(await a.things.file("s", 0)).toMatchObject({ name: "B.m4a" });
    expect(await a.things.file("u", 0, (await a.things.act("u", "tap")).source)).toMatchObject({ size: 3 });
  });

  it("nennt jede Karte bei ihrem Namen, auch wenn zwei dieselbe Datei zeigen", async () => {
    const a = open([block("f", "file", "a0", { asset: { id: "1", name: "A.bin", mime: "a/a" } }), block("g", "file", "a1", { asset: { id: "1", name: "B.txt", mime: "b/b" } })], { asset: async () => ({ bytes: new Uint8Array(6 * 1024 * 1024).buffer }) });
    const first = await a.things.file("f", 0);
    expect(first).toMatchObject({ name: "A.bin", type: "a/a" });
    expect(await a.things.file("g", 0)).toMatchObject({ name: "B.txt", type: "b/b" });
    expect(await a.things.file("f", (first as { next: number }).next)).toMatchObject({ name: "A.bin", type: "a/a" });
  });

  it("bietet auf einer gesperrten Seite kein Diagramm an, das sich nicht zeigen lässt", () => {
    const a = open([block("m", "code", "a0", { language: "mermaid" }, "graph")], { readOnly: () => true });
    drawn.out = { error: "Parse error" };
    expect(a.thing("m")!.card).toEqual({ look: "words" });
    drawn.out = { size: [10, 10] };
    expect(a.thing("m")!.card).toMatchObject({ look: "picture", taps: true });
  });
});
