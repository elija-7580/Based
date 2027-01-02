// @vitest-environment jsdom
// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Astras zweite Durchsicht des Whiteboards (E13, 27.12.2026): je Punkt der Ablauf, der Text, Objekte oder Bilder kostete.
import { afterEach, describe, expect, it, vi } from "vitest";
import { createBoardPage, MemoryPersistence, WorkspaceStore, type WBObject, type WBShape } from "@based/core";
import { BoardController, NOTE_SIZE, TEXT_LINE, TEXT_MAX, type BoardScene } from "../src/whiteboard/controller.js";
import { BoardImageCache } from "../src/whiteboard/images.js";
import { boardTaskAt, boardTextHeight, fitting, layoutMarkdown } from "../src/whiteboard/markdown.js";
import { drawBoardObjects, wrapText, type BoardTheme } from "../src/whiteboard/render.js";
import { BoardSession } from "../src/whiteboard/session.js";
import { fitLayers, saveBoardFile } from "../src/whiteboard/surface.js";
import { BoardTextCache } from "../src/whiteboard/texts.js";

const note = (id: string, x = 0, y = 0, more: Partial<WBShape> = {}): WBObject => ({ id, kind: "note", z: "a" + id, x, y, w: 100, h: 80, rot: 0, ...more }) as WBObject;

function setup(objs: WBObject[] = []) {
  let clock = 1, n = 0, t = 0;
  const store = new WorkspaceStore({ persistence: new MemoryPersistence(), node: "local", now: () => clock++ });
  const page = createBoardPage(store);
  const session = new BoardSession(store, page), other = new BoardSession(store, page);
  const opened: string[] = [];
  const ctl = new BoardController(session, { newID: () => `o${++n}`, camera: { x: 0, y: 0, zoom: 1 }, now: () => t, taskAt: boardTaskAt, onOpenFile: (o) => opened.push(o.id) });
  ctl.setViewport({ w: 1000, h: 700 });
  if (objs.length) session.add(objs);
  const at = (id: string) => session.get(id) as WBShape | undefined;
  return { store, page, session, other, ctl, at, opened, texts: () => session.objects.map((o) => (o as WBShape).text).sort(), tick: (ms: number) => { t += ms; } };
}
type C = ReturnType<typeof setup>["ctl"];
const press = (c: C, x: number, y: number) => { c.pointerDown({ x, y, button: 0 }); c.pointerUp({ x, y }); };
const patch = (s: BoardSession, id: string, f: Record<string, unknown>) => s.patch(new Map([[id, f]]));
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe("Getipptes geht nicht verloren", () => {
  it("E13-001: wird gesperrt, während jemand tippt, kommt der Text nach dem Entsperren aufs Board", () => {
    const { ctl, session, at, page, store } = setup([note("a")]);
    const said = vi.fn();
    ctl.onNotice = said;
    ctl.startEdit("a");
    ctl.draftEdit("alpha");
    session.setLocked(true);
    expect(ctl.editing).toBeUndefined();
    expect(at("a")!.text).toBeUndefined();
    expect(said).toHaveBeenCalledWith(expect.stringContaining("kept"));
    session.setLocked(false);
    expect(at("a")!.text).toBe("alpha");
    // Auch wenn das Board dazwischen zuging und das Objekt inzwischen fehlt.
    ctl.startEdit("a");
    ctl.draftEdit("beta");
    session.setLocked(true);
    ctl.destroy();
    const again = new BoardSession(store, page);
    again.remove(["a"]);
    new BoardController(again, { camera: { x: 0, y: 0, zoom: 1 } }).resumeHeld();
    expect(again.objects.map((o) => (o as WBShape).text)).toEqual(["beta"]);
  });

  it("E13-002: eine von Hand bearbeitete Fassung daneben wird nicht überschrieben", () => {
    const { ctl, other, session, texts } = setup([note("a", 0, 0, { text: "Start" })]);
    ctl.startEdit("a");
    ctl.draftEdit("A1");
    patch(other, "a", { text: "B1" });
    ctl.saveDraft();
    expect(texts()).toEqual(["A1", "B1"]);
    const copy = session.objects.find((o) => o.id !== "a")!.id;
    patch(other, copy, { text: "Handarbeit" });
    patch(other, "a", { text: "B2" });
    ctl.commitEdit("A2");
    expect(texts()).toEqual(["A2", "B2", "Handarbeit"]);
    const boxes = session.objects.map((o) => (o as WBShape).x);
    expect(new Set(boxes).size).toBe(3);
  });

  it("E13-012: Leeren und die erste Taste sind nach der Tipp-Pause gesichert; danach geht es im selben Feld weiter", () => {
    const { ctl, at, session, texts } = setup([note("a", 0, 0, { text: "weg" }), { ...note("t", 300, 0), kind: "text", text: "frei", style: { color: "red" } } as WBObject]);
    ctl.startEdit("a");
    ctl.draftEdit("");
    ctl.saveDraft();
    expect(at("a")!.text).toBeUndefined();
    ctl.commitEdit("");
    // Freier Text: Er bleibt stehen, solange das Feld offen ist, und verschwindet erst beim Verlassen.
    ctl.startEdit("t");
    ctl.draftEdit("");
    ctl.saveDraft();
    expect(at("t")).toMatchObject({ style: { color: "red" } });
    ctl.draftEdit("neu");
    ctl.saveDraft();
    expect(at("t")!.text).toBe("neu");
    ctl.draftEdit("");
    ctl.saveDraft();
    ctl.commitEdit("");
    expect(at("t")).toBeUndefined();
    ctl.setTool("text");
    ctl.keyDown({ key: "x" });
    expect(ctl.unsaved).toBe(true);
    ctl.saveDraft(true);
    expect(texts()).toContain("x");
    ctl.draftEdit("");
    ctl.saveDraft(true);
    expect(session.objects.map((o) => o.id)).toEqual(["a"]);
    ctl.draftEdit("doch");
    ctl.commitEdit("doch");
    expect(texts()).toContain("doch");
  });

  it("E13-009: mehr als 20 000 Zeichen kommen vollständig an, mit einem Schritt zurück", () => {
    const { ctl, session } = setup();
    ctl.addText("a".repeat(TEXT_MAX) + "ENDE");
    expect(session.objects.map((o) => (o as WBShape).text).join("")).toBe("a".repeat(TEXT_MAX) + "ENDE");
    const [one, two] = session.objects as WBShape[];
    expect(two!.y).toBeGreaterThan(one!.y + one!.h);
    ctl.undo();
    expect(session.objects).toHaveLength(0);
  });

  it("E13-017: N und lostippen beginnt einen Zettel; N und Enter nimmt gleich Text an", () => {
    const { ctl, session } = setup();
    ctl.keyDown({ key: "n" });
    ctl.keyDown({ key: "n", repeat: true });
    expect(session.objects).toHaveLength(0);
    ctl.pointer = { x: 300, y: 200 };
    expect(ctl.keyDown({ key: "P", shift: true })).toBe(true);
    expect(ctl.editing).toMatchObject({ kind: "note", typed: "P" });
    expect(session.objects[0]).toMatchObject({ x: 300 - NOTE_SIZE.w / 2, y: 200 - NOTE_SIZE.h / 2 });
    ctl.commitEdit("Plan");
    ctl.keyDown({ key: "n" });
    ctl.keyDown({ key: "Enter" });
    expect(ctl.editing?.kind).toBe("note");
    ctl.commitEdit("Zwei");
    expect(session.objects.map((o) => (o as WBShape).text)).toEqual(["Plan", "Zwei"]);
  });
});

describe("Nur das Gemeinte ändert sich", () => {
  it("E13-004: Rechtsklick mit der Hand oder der Leertaste wählt, was darunter liegt", () => {
    for (const hand of [(c: C) => c.keyDown({ key: "h" }), (c: C) => c.keyDown({ key: " " })]) {
      const { ctl, session } = setup([note("a"), note("b", 300)]);
      press(ctl, 50, 40);
      hand(ctl);
      ctl.pointerDown({ x: 350, y: 40, button: 2 });
      expect([...ctl.selection]).toEqual(["b"]);
      ctl.deleteSelection();
      expect(session.objects.map((o) => o.id)).toEqual(["a"]);
    }
  });

  it("E13-005: ein fertiger Upload lässt ein offenes Feld, Auswahl und Ausschnitt in Ruhe", () => {
    const { ctl, session } = setup([note("a")]);
    const before = ctl.handled;
    ctl.startEdit("a");
    expect(ctl.handled).not.toBe(before);
    ctl.addFiles([{ ref: "r", name: "Plan.pdf", mime: "application/pdf", size: 1 }], undefined, true);
    expect(session.objects).toHaveLength(2);
    expect(ctl.editing?.id).toBe("a");
    expect([...ctl.selection]).toEqual(["a"]);
    expect(ctl.announcement).toBe("Added Plan.pdf");
  });

  it("E13-006: Ziehen auf zwei Geräten zugleich: beide Bewegungen gelten, ein neuer Pin hält", () => {
    const { ctl, other, at, session } = setup([note("a"), note("b", 300)]);
    ctl.pointerDown({ x: 50, y: 40, button: 0 });
    ctl.pointerMove({ x: 80, y: 40 });
    patch(other, "a", { y: 40 });
    ctl.pointerMove({ x: 110, y: 40 });
    ctl.pointerUp({ x: 110, y: 40 });
    expect(at("a")).toMatchObject({ x: 60, y: 40 });
    ctl.pointerDown({ x: 110, y: 80, button: 0 });
    ctl.pointerMove({ x: 150, y: 80 });
    patch(other, "a", { style: { pin: true } });
    ctl.pointerUp({ x: 150, y: 80 });
    expect(at("a")).toMatchObject({ x: 60, y: 40 });
    // Größe ändern: wer inzwischen anders liegt, wird nicht mitskaliert.
    press(ctl, 350, 40);
    ctl.pointerDown({ x: 400, y: 80, button: 0 });
    ctl.pointerMove({ x: 450, y: 120 });
    patch(other, "b", { x: 320 });
    ctl.pointerUp({ x: 450, y: 120 });
    expect(at("b")).toMatchObject({ x: 320, w: 100 });
    // Radierer: inzwischen festgesteckt bleibt.
    ctl.setTool("pen");
    ctl.pointerDown({ x: 100, y: 400, button: 0 });
    for (let x = 110; x <= 300; x += 10) ctl.pointerMove({ x, y: 400 + (x % 20) });
    ctl.pointerUp({ x: 300, y: 400 });
    const ink = session.objects.find((o) => o.kind === "ink")!;
    ctl.setTool("eraser");
    ctl.pointerDown({ x: 200, y: 380, button: 0 });
    ctl.pointerMove({ x: 200, y: 430 });
    patch(other, ink.id, { style: { ...ink.style, pin: true } });
    ctl.pointerUp({ x: 200, y: 430 });
    expect(at(ink.id)).toBeDefined();
  });

  it("E13-007: Festgestecktes lässt sich weder mit T noch mit Enter ändern, auch nicht mitten im Schreiben", () => {
    const free = { ...note("t"), kind: "text", text: "bleibt" } as WBObject;
    const { ctl, at, other, texts } = setup([{ ...free, style: { pin: true } } as WBObject, note("n", 300, 0, { text: "alt" })]);
    ctl.setTool("text");
    press(ctl, 50, 13);
    expect(ctl.editing?.id).toBeUndefined();
    ctl.commitEdit("");
    ctl.pointerDown({ x: 50, y: 13, button: 2 });
    expect(ctl.keyDown({ key: "Enter" })).toBe(false);
    expect(ctl.announcement).toContain("locked");
    expect(at("t")!.text).toBe("bleibt");
    ctl.startEdit("n");
    patch(other, "n", { style: { pin: true } });
    ctl.commitEdit("neu");
    expect(texts()).toEqual(["alt", "bleibt", "neu"]);
  });

  it("E13-008: eine Aufgabe hakt nur ein einfacher Klick auf ein sichtbares Kästchen ab", () => {
    const { ctl, at } = setup([note("a", 0, 0, { text: "- [ ] Milch" })]);
    const spot = { x: 21, y: 24 };
    expect(ctl.cursorAt(spot)).toBe("pointer");
    ctl.pointerDown({ ...spot, button: 0 });
    ctl.cancel();
    expect(at("a")!.text).toBe("- [ ] Milch");
    ctl.pointerDown({ ...spot, button: 0 });
    ctl.pointerMove({ x: 121, y: 24 });
    ctl.pointerUp({ x: 121, y: 24 });
    expect(at("a")).toMatchObject({ x: 100, text: "- [ ] Milch" });
    press(ctl, 121, 24);
    expect(at("a")!.text).toBe("- [x] Milch");
    ctl.showCamera({ x: 100, y: 0, zoom: 0.25 });
    press(ctl, 5, 6);
    expect(at("a")!.text).toBe("- [x] Milch");
  });

  it("E13-020: Pfeiltasten nehmen den Inhalt eines Frames mit wie das Ziehen", () => {
    const { ctl, at } = setup([{ ...note("f"), kind: "frame", w: 400, h: 300, text: "F" } as WBObject, note("in", 50, 100), note("pin", 200, 100, { style: { pin: true } })]);
    ctl.pointerDown({ x: 10, y: 280, button: 0 });
    ctl.pointerUp({ x: 10, y: 280 });
    expect([...ctl.selection]).toEqual(["f"]);
    for (let i = 0; i < 5; i++) ctl.keyDown({ key: "ArrowRight", shift: true });
    expect([at("f")!.x, at("in")!.x, at("pin")!.x]).toEqual([50, 100, 200]);
  });

  it("E13-026: festmachen lässt sich nur, was eine eigene Lage hat", () => {
    const { ctl, session } = setup([note("a"), note("b", 300)]);
    session.add([{ id: "c", kind: "connector", z: "b", from: { id: "a", side: "auto" }, to: { id: "b", side: "auto" }, shape: "curved" }]);
    ctl.showFound("c");
    expect(ctl.canLock).toBe(false);
    ctl.selectAll();
    expect(ctl.canLock).toBe(true);
  });
});

describe("Lage und Aussehen", () => {
  it("E13-013: ein Bild liegt an derselben Stelle, ob das Board offen blieb oder nicht", () => {
    const file = { ref: "r", name: "a.png", mime: "image/png", size: 1, width: 200, height: 100 };
    const { ctl, store, page, session } = setup();
    ctl.addFiles([file], { x: 400, y: 300 });
    expect(session.objects[0]).toMatchObject({ y: 250 });
    const late = new BoardController(new BoardSession(store, page), { camera: ctl.camera });
    late.setViewport(ctl.viewport);
    late.addFiles([file], { x: 400, y: 300 });
    expect((session.objects as WBShape[]).map((o) => o.y)).toEqual([250, 250]);
  });

  it("E13-018: der nächste Zettel mit Tab kommt ins Bild", () => {
    const { ctl } = setup([note("a", 895)]);
    ctl.startEdit("a");
    ctl.commitEdit("alpha", { next: true });
    const r = ctl.editing!.rect, v = ctl.visible();
    expect(r.x + r.w).toBeLessThanOrEqual(v.x + v.w);
  });

  it("E13-019: nach dem Rollen beginnt der Text unter dem Zeiger", () => {
    const { ctl } = setup();
    ctl.pointer = { x: 500, y: 350 };
    ctl.wheel({ x: 500, y: 350, deltaX: 0, deltaY: 900, zoom: false });
    ctl.setTool("text");
    ctl.keyDown({ key: "x" });
    expect(ctl.editing!.rect.y).toBe(1250 - TEXT_LINE / 2);
  });

  it("E13-021: eingefügte Überschriften sind so hoch, wie sie gezeichnet werden", () => {
    const { ctl, session } = setup();
    ctl.addText("# A\n# B");
    const o = session.objects[0] as WBShape;
    expect(o.h).toBeGreaterThanOrEqual(boardTextHeight("# A\n# B", o.w)!);
    expect(o.h).toBeGreaterThan(2 * TEXT_LINE);
  });

  it("E13-022, E13-023: ein sehr langes Wort bleibt im Feld, ohne je Zeile alles zu messen", () => {
    const m = (s: string) => s.length * 10;
    expect(wrapText(m, "ID " + "W".repeat(25), 100)).toEqual(["ID", "W".repeat(10), "W".repeat(10), "W".repeat(5)]);
    expect(wrapText(m, "W".repeat(25) + " b", 100)).toEqual(["W".repeat(10), "W".repeat(10), "WWWWW b"]);
    expect(wrapText(m, "a b\n\n  c", 100)).toEqual(["a b", "", "  c"]);
    expect(fitting(m, "🙂🙂", 15)).toBe(2);
    let calls = 0, chars = 0;
    const layout = layoutMarkdown((_f, s) => { calls += 1; chars += s.length; return s.length; }, "# " + "W".repeat(10_000), 20, { size: 10, weight: 400, lineHeight: 1.4, font: "f", mono: "m" });
    expect(layout.lines).toHaveLength(500);
    expect(calls).toBeLessThan(10_000);
    expect(chars).toBeLessThan(200_000);
  });

  it("E13-027: wird die gezeigte Folie woanders gelöscht, kommt die nächste und am Ende die Fläche", () => {
    const frame = (id: string, x: number) => ({ ...note(id, x), kind: "frame", w: 300, h: 200, text: id }) as WBObject;
    const { ctl, other } = setup([frame("eins", 0), frame("zwei", 500)]);
    const before = ctl.camera;
    ctl.present(1);
    other.add([frame("null", -500)]);
    expect(ctl.presenting).toBe(2);
    other.remove(["null", "zwei"]);
    expect(ctl.presenting).toBe(0);
    expect(ctl.announcement).toContain("eins");
    other.remove(["eins"]);
    expect(ctl.presenting).toBeUndefined();
    expect(ctl.camera).toEqual(before);
  });

  it("E13-028: eine eingerastete Form behält die Farbe des Stifts", () => {
    const { ctl, session, tick } = setup();
    ctl.useInk({ tool: "pen", color: "red", width: 1 });
    const loop = Array.from({ length: 50 }, (_, i) => ({ x: 400 + Math.cos((i / 49) * Math.PI * 2) * 120, y: 300 + Math.sin((i / 49) * Math.PI * 2) * 70 }));
    ctl.pointerDown({ ...loop[0]!, button: 0 });
    for (const p of loop.slice(1)) ctl.pointerMove(p);
    tick(600);
    ctl.tick();
    ctl.pointerUp(loop.at(-1)!);
    expect(session.objects[0]).toMatchObject({ kind: "shape", style: { shape: "oval", color: "red" } });
  });
});

/** Zeichenfläche, die Texte und Punkte notiert. */
function canvas() {
  const texts: string[] = [], points: [number, number][] = [];
  const known: Record<string, unknown> = { measureText: (s: string) => ({ width: s.length * 7 }), fillText: (s: string) => texts.push(s), moveTo: (x: number, y: number) => points.push([x, y]), lineTo: (x: number, y: number) => points.push([x, y]) };
  const ctx = new Proxy(known, { get: (t, k) => t[k as string] ?? (() => undefined), set: () => true }) as unknown as CanvasRenderingContext2D;
  return { ctx, texts, points };
}
const theme = { notes: {}, pens: {}, highlights: {}, fills: {}, font: "f" } as unknown as BoardTheme;
const size = { w: 1000, h: 700 };

describe("Zeichnen", () => {
  it("E13-024: über das Ende gerollt, bewegt schon die erste Gegenbewegung den Text", () => {
    const { ctl } = setup([{ ...note("f"), kind: "file", w: 300, h: 200, ref: "r", style: { view: "text", name: "a.txt" } } as WBObject]);
    press(ctl, 50, 60);
    const preview = { lines: Array.from({ length: 30 }, (_, i) => ({ text: `Zeile ${i}` })), chat: false, more: false };
    const draw = () => { const c = canvas(); drawBoardObjects(c.ctx, ctl.scene() as BoardScene, theme, size, 1, { image: () => undefined, text: () => preview as never }); return c.texts; };
    draw();
    for (let i = 0; i < 5; i++) ctl.wheel({ x: 50, y: 60, deltaX: 0, deltaY: 1000, zoom: false });
    const end = draw();
    expect(end).toContain("Zeile 29");
    ctl.wheel({ x: 50, y: 60, deltaX: 0, deltaY: -40, zoom: false });
    expect(draw()).not.toEqual(end);
    expect(ctl.previewScroll.get("f")).toBe(30 * 18 - (200 - 40 - 14) - 40);
  });

  it("E13-025: eine zu schmale Karte und eine ohne freien Platz sagen, was zu tun ist", () => {
    const card = (w: number, view: string) => ({ ...note("f"), kind: "file", w, h: 300, ref: "r", style: { view, name: "a" } }) as WBObject;
    const says = (o: WBObject, embeds = true) => { const { ctl } = setup([o]), c = canvas(); drawBoardObjects(c.ctx, ctl.scene(), theme, size, 1, { image: () => undefined, ...(embeds ? { embeds: true as const } : {}) }); return c.texts.join(" "); };
    expect(says(card(170, "video"))).toContain("widen this card");
    expect(says(card(400, "html"))).toContain("Select to show this file");
    expect(says(card(400, "html"), false)).not.toContain("Select");
    expect(says({ ...card(170, ""), kind: "page", style: { full: true } } as WBObject)).toContain("widen this card");
    expect(says({ ...card(400, ""), kind: "page", style: { full: true } } as WBObject)).toContain("Select to show this page");
  });

  it("E13-029: die Spitze einer senkrechten Winkellinie zeigt in ihre Richtung", () => {
    for (const [from, to, sign] of [["a", "b", -1], ["b", "a", 1]] as const) {
      const { ctl, session } = setup([note("a"), note("b", 0, 300)]);
      session.add([{ id: "c", kind: "connector", z: "b", from: { id: from, side: from === "a" ? "bottom" : "top" }, to: { id: to, side: to === "a" ? "bottom" : "top" }, shape: "elbow" } as WBObject]);
      const c = canvas();
      drawBoardObjects(c.ctx, ctl.scene(), theme, size, 1);
      const [left, tip, right] = c.points.slice(-3);
      expect(Math.sign(left![1] - tip![1])).toBe(sign);
      expect(left![1]).toBeCloseTo(right![1]);
    }
  });
});

describe("Vorschauen", () => {
  const blob = () => vi.fn(async () => ({ blob: async () => new Blob(["Hallo"]) }));

  it("E13-010: mehr sichtbare Bilder, als in den Speicher sollen, kommen zur Ruhe und werden dafür kleiner", async () => {
    vi.stubGlobal("fetch", blob());
    const refs = Array.from({ length: 5 }, (_, i) => `r${i}`), sides: number[] = [];
    const cache: BoardImageCache = new BoardImageCache(async (r) => r, () => draw(), async (_b, side) => { sides.push(side); return { width: side, height: side, close: vi.fn() } as unknown as ImageBitmap; }, 2);
    let shown = refs;
    const draw = () => { cache.begin(); return shown.map(cache.get); };
    draw();
    await vi.waitFor(() => expect(draw().every(Boolean)).toBe(true));
    await new Promise((r) => setTimeout(r, 30));
    expect(sides).toEqual([512, 512, 512, 512, 512]);
    // Wenige zu sehen: Jetzt ist Platz für die ganze Größe, auch das nur einmal.
    shown = ["r0"];
    draw();
    await vi.waitFor(() => expect(sides).toHaveLength(6));
    draw();
    await new Promise((r) => setTimeout(r, 30));
    expect(sides.at(-1)).toBe(2048);
    expect(sides).toHaveLength(6);
    expect(cache.size).toBeLessThanOrEqual(2);
    cache.destroy();
  });

  it("E13-014: was einmal nicht kam, erscheint später von selbst; bis dahin steht dort, was los ist", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("fetch", blob());
    let offline = true;
    const resolve = async (r: string) => { if (offline) throw new Error("offline"); return r; };
    const texts: BoardTextCache = new BoardTextCache(resolve, () => { texts.begin(); texts.get("t", "a.txt"); });
    const images: BoardImageCache = new BoardImageCache(resolve, () => { images.begin(); images.get("i"); }, async () => ({ width: 1, height: 1, close: vi.fn() }) as unknown as ImageBitmap);
    texts.get("t", "a.txt");
    images.get("i");
    await vi.advanceTimersByTimeAsync(10);
    expect(texts.failed("t")).toBe(true);
    offline = false;
    await vi.advanceTimersByTimeAsync(2100);
    vi.useRealTimers();
    await vi.waitFor(() => { expect(texts.get("t", "a.txt")?.lines[0]?.text).toBe("Hallo"); expect(images.get("i")).toBeDefined(); });
    expect(texts.failed("t")).toBe(false);
    texts.destroy();
    images.destroy();
  });

  it("E13-015: kommt eine Datei beim Doppelklick nicht, steht ihr Name da", async () => {
    const said = vi.fn(), o = { ...note("f"), kind: "file", ref: "r", style: { name: "Plan.pdf" } } as WBShape;
    saveBoardFile(o, async () => { throw new Error("offline"); }, said);
    await vi.waitFor(() => expect(said).toHaveBeenCalledWith(expect.stringContaining("Plan.pdf")));
  });

  it("zeichnet die ganze Fläche, auch wenn nur die Zwischenebene neu ist", () => {
    const canvas = { width: 800, height: 400 }, layer = { width: 300, height: 150 };
    expect(fitLayers([canvas, layer], 800, 400)).toBe(true);
    expect(layer).toEqual({ width: 800, height: 400 });
    expect(fitLayers([canvas, layer], 800, 400)).toBe(false);
  });
});
