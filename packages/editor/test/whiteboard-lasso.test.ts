// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// BSD-268 (Whiteboard 6): das Menü zum Lasso – aufräumen, Seite daraus machen, Seite verknüpfen. Ohne Handschrifterkennung.
import { describe, expect, it } from "vitest";
import {
  boardObjectsOf, boardObjectToBlock, boardPagesWithoutCard, createBoardPage, inkPointsOf, insertPageFromBoard, isBoardPage, MemoryPersistence, parseWBObject, plainText, WorkspaceStore,
  type WBObject, type WBShape,
} from "@based/core";
import { BoardController } from "../src/whiteboard/controller.js";
import { BoardSession } from "../src/whiteboard/session.js";

type Pt = [number, number];
const note = (id: string, x: number, y: number, text: string, z = "a0", extra: Record<string, unknown> = {}): WBObject => parseWBObject({ id, kind: "note", x, y, w: 100, h: 80, z, text, ...extra })!;

function setup(objs: WBObject[] = []) {
  let clock = 1, n = 0;
  const store = new WorkspaceStore({ persistence: new MemoryPersistence(), node: "local", now: () => clock++ });
  const page = createBoardPage(store, { title: "Board" });
  if (objs.length) store.transact("seed", (tx) => { for (const o of objs) tx.put({ kind: "block", data: boardObjectToBlock(o, page, store.now()) }); });
  const session = new BoardSession(store, page);
  const newID = () => `o${++n}`;
  const ctl = new BoardController(session, { newID, camera: { x: 0, y: 0, zoom: 1 }, now: () => 0 });
  ctl.setViewport({ w: 1000, h: 700 });
  const drag = (pts: Pt[]) => {
    const at = ([x, y]: Pt) => ({ x, y, button: 0 });
    ctl.pointerDown(at(pts[0]!));
    for (const p of pts.slice(1)) ctl.pointerMove(at(p));
    ctl.pointerUp(at(pts.at(-1)!));
  };
  const draw = (pts: Pt[], tool: "pen" | "highlighter" = "pen") => { ctl.setTool(tool); drag(pts); return session.objects.at(-1)!.id; };
  const lasso = (x: number, y: number, w: number, h: number) => { ctl.setTool("lasso"); drag([[x, y], [x + w, y], [x + w, y + h], [x, y + h], [x, y]]); };
  const make = (ids: ReadonlySet<string>) => store.transact("Turn into page", (tx) => insertPageFromBoard(store, tx, page, session.objects, ids, newID));
  return { store, page, session, ctl, draw, lasso, make };
}

/** Wackliger Strich entlang der Ecken. */
function along(corners: Pt[], wobble = 2): Pt[] {
  const out: Pt[] = [];
  for (let i = 1; i < corners.length; i++) {
    const [a, b] = [corners[i - 1]!, corners[i]!];
    for (let k = 0; k < 20; k++) out.push([a[0] + ((b[0] - a[0]) * k) / 20 + Math.sin(k) * wobble, a[1] + ((b[1] - a[1]) * k) / 20 + Math.cos(k) * wobble]);
  }
  return [...out, corners.at(-1)!];
}
const box = (x: number, y: number, w: number, h: number) => along([[x, y], [x + w, y], [x + w, y + h], [x, y + h], [x, y]]);
const ring = (x: number, y: number, r: number): Pt[] => Array.from({ length: 50 }, (_, i) => [x + Math.cos((i / 49) * Math.PI * 2) * r + Math.sin(i * 2), y + Math.sin((i / 49) * Math.PI * 2) * r * 0.7]);
const scribble = (x: number, y: number): Pt[] => Array.from({ length: 40 }, (_, i) => [x + i * 4, y + Math.sin(i) * 20]);

describe("Lasso-Menü: wann es da ist", () => {
  it("nach dem Lasso ja, nach jeder anderen Auswahl nein", () => {
    const { ctl, draw, lasso } = setup();
    draw(scribble(100, 200));
    lasso(60, 120, 260, 160);
    expect(ctl.lassoed).toBe(true);
    ctl.selectAll();
    expect(ctl.lassoed).toBe(false);
    lasso(60, 120, 260, 160);
    ctl.keyDown({ key: "Escape" });
    expect(ctl.lassoed).toBe(false);
  });
});

describe("Clean up shapes", () => {
  it("macht aus wackligen Strichen Rechteck, Oval und gerade Linie; ein Schritt zurück bringt die Tinte wieder", () => {
    const { ctl, session, draw, lasso } = setup();
    const ids = [draw(box(100, 100, 160, 90)), draw(ring(400, 150, 60)), draw(along([[100, 300], [400, 330]], 1.5))];
    lasso(40, 40, 500, 400);
    expect([...ctl.selection].sort()).toEqual([...ids].sort());
    expect(ctl.canCleanUp).toBe(true);
    expect(ctl.cleanUpShapes()).toBe(true);
    const objs = session.objects as WBShape[];
    expect(objs.map((o) => [o.kind, o.style?.shape])).toEqual([["shape", "rect"], ["shape", "oval"], ["ink", undefined]]);
    expect(inkPointsOf(objs[2]!.ink!)).toHaveLength(2);
    expect(Math.abs(objs[0]!.w - 160)).toBeLessThan(10);
    expect(ctl.announcement).toBe("Cleaned up 3 shapes");
    expect(ctl.selection.size).toBe(3);
    expect(ctl.lassoed).toBe(true);
    expect(ctl.canCleanUp).toBe(false);
    ctl.undo();
    expect([...session.objects.map((o) => o.id)].sort()).toEqual([...ids].sort());
  });

  it("lässt Handschrift, Textmarker und Gesperrtes in Ruhe", () => {
    const { ctl, session, draw, lasso } = setup();
    draw(scribble(100, 200));
    draw(box(100, 300, 160, 90), "highlighter");
    lasso(40, 40, 500, 500);
    expect(ctl.selection.size).toBe(2);
    expect(ctl.canCleanUp).toBe(false);
    expect(ctl.cleanUpShapes()).toBe(false);
    expect(session.objects.every((o) => o.kind === "ink")).toBe(true);
    const id = draw(box(100, 450, 160, 90));
    session.patch(new Map([[id, { style: { ...(session.get(id) as WBShape).style, pin: true } }]]));
    ctl.selectAll();
    expect(ctl.canCleanUp).toBe(false);
  });

  it("Verbindungen hängen danach an der neuen Form, Farbe und Ebene bleiben", () => {
    const { ctl, session, draw } = setup([note("n", 500, 100, "Next")]);
    ctl.setInkStyle({ color: "blue" });
    const ink = draw(box(100, 100, 160, 90));
    const z = session.get(ink)!.z;
    session.add([parseWBObject({ id: "k", kind: "connector", from: { id: ink }, to: { id: "n" }, z: "zz" })!]);
    ctl.selectAll();
    ctl.cleanUpShapes();
    const shape = session.objects.find((o) => o.kind === "shape")!;
    expect(shape).toMatchObject({ z, style: { shape: "rect" } });
    expect(session.get("k")).toMatchObject({ from: { id: shape.id }, to: { id: "n" } });
  });
});

describe("Turn into page", () => {
  it("Zettel werden Text in Leserichtung, Tinte liegt als Board in der Seite; die Karte ersetzt die Auswahl", () => {
    const { store, page, ctl, session, draw, lasso, make } = setup([note("b", 300, 100, "- [ ] Call Mia\n- Book room"), note("a", 100, 100, "# Offsite **plan**\nTwo days", "a1"), note("out", 700, 500, "Stays", "a2")]);
    draw(scribble(120, 300));
    lasso(40, 40, 460, 400);
    expect(ctl.selection.size).toBe(3);
    const card = ctl.turnIntoPage(make)!;
    const sub = (session.get(card) as WBShape).ref!;
    expect(store.blocks.get(sub)).toMatchObject({ type: "page", parent: "b:" + page, text: "Offsite plan" });
    const blocks = store.children("b:" + sub).map((id) => store.blocks.get(id)!);
    expect(blocks.map((b) => [b.type, plainText(b.text)])).toEqual([["text", "Two days"], ["todo", "Call Mia"], ["bulletedList", "Book room"], ["page", "Drawing"]]);
    expect(isBoardPage(blocks[3])).toBe(true);
    expect(boardObjectsOf(store, blocks[3]!.id).map((o) => o.kind)).toEqual(["ink"]);
    expect(session.objects.map((o) => o.id).sort()).toEqual([card, "out"].sort());
    expect(boardPagesWithoutCard(store, page)).toEqual([]);
    expect(ctl.announcement).toBe("Turned into the page “Offsite plan”");
    ctl.undo();
    expect(session.objects).toHaveLength(4);
    expect(session.get(card)).toBeUndefined();
  });

  it("verbundene Zettel ziehen samt Verbindung auf das Board der Seite", () => {
    const k = parseWBObject({ id: "k", kind: "connector", from: { id: "a" }, to: { id: "b" }, label: "then", z: "a2" })!;
    const { store, ctl, session, make } = setup([note("a", 100, 100, "Draft"), note("b", 300, 100, "Review", "a1"), k]);
    ctl.selectAll();
    const sub = (session.get(ctl.turnIntoPage(make)!) as WBShape).ref!;
    expect(plainText(store.blocks.get(sub)!.text)).toBe("Draft");
    const inner = boardObjectsOf(store, store.children("b:" + sub)[0]!);
    expect(inner.map((o) => o.kind).sort()).toEqual(["connector", "note", "note"]);
    expect(session.objects).toHaveLength(1);
  });

  it("nur Tinte heißt „Drawing“; Gesperrtes, eine einzelne Seitenkarte und nur lesen gehen nicht", () => {
    const { store, ctl, session, draw, lasso, make } = setup([note("locked", 700, 400, "Keep", "a0", { style: { pin: true } })]);
    draw(scribble(100, 200));
    lasso(60, 120, 260, 160);
    const card = ctl.turnIntoPage(make)!;
    expect(plainText(store.blocks.get((session.get(card) as WBShape).ref!)!.text)).toBe("Drawing");
    expect(ctl.canTurnIntoPage).toBe(false); // die Karte selbst
    ctl.clearSelection();
    expect(ctl.canTurnIntoPage).toBe(false);
    ctl.selectAll();
    session.setLocked(true);
    expect(ctl.canTurnIntoPage).toBe(false);
    expect(ctl.turnIntoPage(make)).toBeUndefined();
  });
});

describe("Link a page", () => {
  it("legt die Karte rechts daneben und verbindet sie mit dem nächsten Objekt; ein Schritt zurück nimmt beides", () => {
    const { ctl, session } = setup([note("a", 100, 100, "Left"), note("b", 300, 120, "Right", "a1")]);
    ctl.selectAll();
    const card = ctl.linkPage("p1", "Roadmap")!;
    expect(session.get(card)).toMatchObject({ kind: "page", ref: "p1", text: "Roadmap", x: 480, style: { full: false } });
    expect(session.objects.find((o) => o.kind === "connector")).toMatchObject({ from: { id: "b" }, to: { id: card } });
    ctl.undo();
    expect(session.objects).toHaveLength(2);
  });
  it("ist die Auswahl inzwischen weg, kommt die Karte allein in die Mitte", () => {
    const { ctl, session } = setup();
    expect(ctl.linkPage("p1", "Roadmap", new Set(["gone"]))).toBeDefined();
    expect(session.objects.map((o) => o.kind)).toEqual(["page"]);
  });
});
