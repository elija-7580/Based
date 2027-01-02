// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// BSD-268 (Whiteboard 6): das Menü zum Lasso – aufräumen, Seite daraus machen, Seite verknüpfen. Ohne Handschrifterkennung.
import { describe, expect, it } from "vitest";
import {
  boardObjectsOf, boardObjectToBlock, boardPagesWithoutCard, createBoardPage, createPage, deleteForever, inkPointsOf, insertPageFromBoard, isBoardPage, MemoryPersistence, parseWBObject, plainText, restorePages, trashPages, WorkspaceStore,
  type WBObject, type WBShape,
} from "@based/core";
import { BoardController } from "../src/whiteboard/controller.js";
import { boardSelectionActions, type StepBoardPage } from "../src/whiteboard/LassoMenu.js";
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

  it("lässt kleine runde Buchstaben Handschrift sein", () => {
    const { ctl, draw, lasso } = setup();
    for (const r of [10, 14, 20]) draw(ring(100 + r * 6, 200, r));
    lasso(40, 40, 500, 400);
    expect(ctl.selection.size).toBe(3);
    expect(ctl.canCleanUp).toBe(false);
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

  const link = (id: string, from: string, to: string, label?: string, z = "b0") => parseWBObject({ id, kind: "connector", from: { id: from }, to: { id: to }, ...(label ? { label } : {}), z })!;
  const pageOf = (w: ReturnType<typeof setup>, card: string) => (w.session.get(card) as WBShape).ref!;
  const innerOf = (w: ReturnType<typeof setup>, card: string) => boardObjectsOf(w.store, w.store.children("b:" + pageOf(w, card)).find((id) => isBoardPage(w.store.blocks.get(id)))!);

  it("mit dem Lasso umkreiste Zettel ziehen samt Verbindung und Beschriftung auf das Board der Seite", () => {
    const w = setup([note("a", 100, 100, "Draft"), note("b", 300, 100, "Review", "a1"), link("k", "a", "b", "then approve")]);
    w.lasso(40, 40, 460, 300);
    expect([...w.ctl.selection].sort()).toEqual(["a", "b"]);
    expect(w.ctl.selectionText).toContain("then approve");
    const card = w.ctl.turnIntoPage(w.make)!;
    expect(plainText(w.store.blocks.get(pageOf(w, card))!.text)).toBe("Draft");
    const inner = innerOf(w, card);
    expect(inner.filter((o) => o.kind === "note").map((o) => (o as WBShape).text).sort()).toEqual(["Draft", "Review"]);
    expect(inner.find((o) => o.kind === "connector")).toMatchObject({ label: "then approve" });
    expect(w.session.objects).toHaveLength(1);
    w.ctl.undo();
    expect(w.session.objects.map((o) => o.id).sort()).toEqual(["a", "b", "k"]);
  });

  it("ein Frame nimmt Inhalt und Verbindungen mit; Gesperrtes darin bleibt samt Verbindung dazu auf dem Board", () => {
    const frame = parseWBObject({ id: "f", kind: "frame", x: 50, y: 50, w: 600, h: 300, z: "Zz", text: "Flow" })!;
    const w = setup([frame, note("a", 100, 100, "Draft"), note("b", 300, 100, "Review", "a1"), note("pin", 500, 100, "Fixed", "a2", { style: { pin: true } }), link("k", "a", "b", "then approve"), link("p", "b", "pin", "see", "b1")]);
    w.ctl.showFound("f");
    const card = w.ctl.turnIntoPage(w.make)!;
    expect(innerOf(w, card).filter((o) => o.kind === "connector").map((o) => (o as { label?: string }).label)).toEqual(["then approve"]);
    expect(w.session.objects.map((o) => o.id).sort()).toEqual([card, "p", "pin"].sort());
    expect(w.session.get("p")).toMatchObject({ from: { id: card }, to: { id: "pin" }, label: "see" });
  });

  it("Verbindungen nach außen hängen danach an der Karte, auch in Gegenrichtung", () => {
    const w = setup([note("a", 100, 100, "Draft"), note("out", 700, 500, "Ship", "a1"), link("k", "a", "out", "later"), link("m", "out", "a", "back", "b1")]);
    w.lasso(40, 40, 260, 260);
    expect([...w.ctl.selection]).toEqual(["a"]);
    const card = w.ctl.turnIntoPage(w.make)!;
    expect(w.session.get("k")).toMatchObject({ from: { id: card }, to: { id: "out" }, label: "later" });
    expect(w.session.get("m")).toMatchObject({ from: { id: "out" }, to: { id: card }, label: "back" });
    w.ctl.undo();
    expect(w.session.get("k")).toMatchObject({ from: { id: "a" }, to: { id: "out" } });
  });

  it("Gesperrtes bleibt bei „alles auswählen“ liegen, auch eine Verbindung dazwischen", () => {
    const pin = { style: { pin: true } };
    const w = setup([note("a", 100, 100, "Move"), note("p", 300, 100, "Keep", "a1", pin), note("q", 500, 100, "Too", "a2", pin), link("k", "p", "q", "stay")]);
    w.ctl.selectAll();
    const card = w.ctl.turnIntoPage(w.make)!;
    expect(w.session.objects.map((o) => o.id).sort()).toEqual([card, "k", "p", "q"].sort());
  });

  const firstLines: [string, string, string, [string, string][]][] = [
    ["Codeblock", "```js\nlet a = 1\n```", "Notes", [["code", "let a = 1"]]],
    ["erledigte Aufgabe", "- [x] Call Mia\nAt noon", "Call Mia", [["todo", "Call Mia"], ["text", "At noon"]]],
    ["Aufzählung", "- One\n- Two", "One", [["bulletedList", "One"], ["bulletedList", "Two"]]],
    ["schlichter Text", "Plan\nTwo days", "Plan", [["text", "Two days"]]],
  ];
  it.each(firstLines)("erste Zeile: %s", (_, text, title, blocks) => {
    const w = setup([note("a", 100, 100, text)]);
    w.ctl.selectAll();
    const sub = pageOf(w, w.ctl.turnIntoPage(w.make)!);
    expect(w.store.blocks.get(sub)!.text).toBe(title);
    const kids = w.store.children("b:" + sub).map((id) => w.store.blocks.get(id)!);
    expect(kids.map((b) => [b.type, plainText(b.text)])).toEqual(blocks);
    if (text.startsWith("- [x]")) expect(kids[0]!.props?.checked).toBe(true);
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

describe("Turn into page: ⌘Z und ⇧⌘Z nehmen die Seite mit", () => {
  const settle = () => new Promise((r) => setTimeout(r));
  function made(stepPage?: StepBoardPage) {
    const w = setup([note("a", 100, 100, "Plan\nTwo days")]);
    const notices: string[] = [];
    w.ctl.onNotice = (text) => notices.push(text);
    w.ctl.selectAll();
    boardSelectionActions(w.ctl, { store: w.store, pageID: w.page, stepPage }).find((a) => a.id === "toPage")!.run();
    const card = w.session.objects[0] as WBShape;
    return { ...w, notices, card: card.id, sub: card.ref!, trashed: () => w.store.blocks.get(card.ref!)?.trashedAt !== undefined };
  }

  it("räumt die unberührte Seite in den Papierkorb und holt sie wieder", async () => {
    const w = made();
    for (let i = 0; i < 2; i++) {
      w.ctl.undo();
      await settle();
      expect(w.trashed()).toBe(true);
      expect(w.session.objects.map((o) => o.id)).toEqual(["a"]);
      expect(boardPagesWithoutCard(w.store, w.page)).toEqual([]); // nach dem Neuladen keine zweite Karte
      w.ctl.redo();
      await settle();
      expect(w.trashed()).toBe(false);
      expect(w.session.objects.map((o) => o.id)).toEqual([w.card]);
    }
    expect(w.notices).toEqual([]);
  });

  /** Mehrere Zettel; `page()` macht aus der Auswahl eine Seite wie im Menü und gibt sie samt Karte zurück. */
  function board(objs: WBObject[]) {
    const w = setup(objs), notices: string[] = [];
    w.ctl.onNotice = (text) => notices.push(text);
    const page = () => {
      const before = new Set(w.session.objects.map((o) => o.id));
      boardSelectionActions(w.ctl, { store: w.store, pageID: w.page }).find((a) => a.id === "toPage")!.run();
      const card = w.session.objects.find((o) => !before.has(o.id) && o.kind === "page") as WBShape;
      return { card: card.id, id: card.ref! };
    };
    return { ...w, notices, page, boardID: w.page, ids: () => w.session.objects.map((o) => o.id).sort(), trashed: (id: string) => w.store.blocks.get(id)?.trashedAt !== undefined };
  }
  const line = (id: string, from: string, to: string) => parseWBObject({ id, kind: "connector", from: { id: from }, to: { id: to }, z: "b0" })!;

  it("auch mit einer Verbindung nach außen, mehrmals hin und her, auch ohne Warten dazwischen", async () => {
    for (const wait of [settle, async () => undefined]) {
      const w = board([note("a", 100, 100, "Draft"), note("out", 700, 500, "Outside", "a1"), line("k", "a", "out")]);
      w.lasso(40, 40, 260, 260);
      expect([...w.ctl.selection]).toEqual(["a"]);
      const p = w.page();
      for (let i = 0; i < 4; i++) {
        w.ctl.undo();
        await wait();
        expect(w.ids()).toEqual(["a", "k", "out"]);
        expect(w.session.get("k")).toMatchObject({ from: { id: "a" }, to: { id: "out" } });
        if (wait === settle) expect(w.trashed(p.id)).toBe(true);
        w.ctl.redo();
        await wait();
        expect(w.ids()).toEqual([p.card, "k", "out"].sort());
        expect(w.session.get("k")).toMatchObject({ from: { id: p.card } });
        if (wait === settle) expect(w.trashed(p.id)).toBe(false);
      }
      w.ctl.undo();
      await settle();
      expect(w.trashed(p.id)).toBe(true);
      expect(w.notices).toEqual([]);
    }
  });

  // Alles, was das Board selbst mit der Kennung der Seite oder ihrer Karte schreibt, darf sie nicht „benutzt“ aussehen lassen.
  const shapeAt = (id: string, kind: string, more: Record<string, unknown> = {}) => parseWBObject({ id, kind, x: 700, y: 500, w: 200, h: 150, z: "a1", ...more })!;
  const partners: [string, WBObject][] = [
    ["Zettel", note("out", 700, 500, "Outside", "a1")],
    ["Seitenkarte", shapeAt("out", "page", { ref: "ROADMAP", text: "Roadmap" })],
    ["Rahmen", shapeAt("out", "frame", { text: "Flow" })],
    ["Bild", shapeAt("out", "image", { ref: "based-file:x" })],
  ];
  const lines: [string, WBObject[]][] = [
    ["Karte an der Quelle", [line("k", "a", "out")]],
    ["Karte am Ziel", [line("k", "out", "a")]],
    ["mehrere Verbindungen in beide Richtungen", [line("k", "a", "out"), line("m", "out", "a"), line("n", "a", "out")]],
  ];
  const cases = partners.flatMap(([who, out]) => lines.map(([how, ks]) => [who, how, out, ks] as const));
  const draft = (out: WBObject, ks: readonly WBObject[]) => {
    const w = board([note("a", 100, 100, "Draft"), out, ...ks]);
    w.lasso(40, 40, 260, 260);
    expect([...w.ctl.selection]).toEqual(["a"]);
    return w;
  };
  it.each(cases)("drei Runden hin und her: %s, %s", async (_, __, out, ks) => {
    for (const wait of [settle, async () => undefined]) {
      const w = draft(out, ks), before = w.ids(), p = w.page();
      await wait();
      for (let i = 0; i < 3; i++) {
        w.ctl.undo();
        await wait();
        expect(w.ids()).toEqual(before);
        if (wait === settle) expect(w.trashed(p.id)).toBe(true);
        w.ctl.redo();
        await wait();
        expect(w.ids()).toEqual([...before.filter((id) => id !== "a"), p.card].sort());
        if (wait === settle) expect(w.trashed(p.id)).toBe(false);
      }
      w.ctl.undo();
      await settle();
      expect(w.trashed(p.id)).toBe(true);
      expect(w.notices).toEqual([]);
    }
  });

  it("nach „Link a page“ am selben Zettel", async () => {
    const w = board([note("a", 100, 100, "Draft")]);
    w.ctl.selectAll();
    w.ctl.linkPage("ROADMAP", "Roadmap");
    w.lasso(40, 40, 260, 260);
    expect([...w.ctl.selection]).toEqual(["a"]);
    const p = w.page();
    for (let i = 0; i < 3; i++) {
      w.ctl.undo();
      await settle();
      expect(w.trashed(p.id)).toBe(true);
      w.ctl.redo();
      await settle();
      expect(w.trashed(p.id)).toBe(false);
    }
    expect(w.notices).toEqual([]);
  });

  it("zwei verbundene Zettel werden nacheinander zu Seiten: beide gehen und kommen wieder", async () => {
    for (const wait of [settle, async () => undefined]) {
      const w = board([note("a", 100, 100, "First"), note("b", 700, 500, "Second", "a1"), line("k", "a", "b"), line("m", "b", "a")]);
      w.lasso(40, 40, 260, 260);
      const one = w.page();
      await wait();
      w.lasso(640, 440, 260, 260);
      expect([...w.ctl.selection]).toEqual(["b"]);
      const two = w.page();
      await wait();
      expect(w.store.blocks.get("k")!.props).toMatchObject({ linkSource: one.id, linkTarget: two.id });
      for (let i = 0; i < 3; i++) {
        w.ctl.undo();
        await wait();
        if (wait === settle) expect([w.trashed(one.id), w.trashed(two.id)]).toEqual([false, true]);
        w.ctl.undo();
        await settle();
        expect([w.trashed(one.id), w.trashed(two.id)]).toEqual([true, true]);
        expect(w.ids()).toEqual(["a", "b", "k", "m"]);
        w.ctl.redo();
        await wait();
        w.ctl.redo();
        await settle();
        expect([w.trashed(one.id), w.trashed(two.id)]).toEqual([false, false]);
        expect(w.ids()).toEqual([one.card, two.card, "k", "m"].sort());
      }
      expect(w.notices).toEqual([]);
    }
  });

  // Gegenfälle: in einem anderen Fenster wirklich benutzt (kein Schritt dieses Boards).
  const uses: [string, (w: ReturnType<typeof board>, id: string) => void][] = [
    ["darin geschrieben", (w, id) => w.store.transact("t", (tx) => tx.update(id, (b) => { b.text = "Renamed"; }))],
    ["auf einer anderen Seite erwähnt", (w, id) => {
      const other = createPage(w.store, { title: "Notes" }), now = w.store.now();
      w.store.transact("t", (tx) => tx.put({ kind: "block", data: { id: "MENTION", type: "text", parent: "b:" + other, sk: "a0", text: [{ t: "x", mention: { page: { _0: id } } }], createdAt: now, updatedAt: now } }));
    }],
    ["in der Beschriftung der Verbindung erwähnt", (w, id) => w.store.transact("t", (tx) => tx.update("k", (b) => { b.text = `see based://page/${id}`; }))],
    ["im Gegenstück erwähnt", (w, id) => w.store.transact("t", (tx) => tx.update("out", (b) => { b.text = `see based://page/${id}`; }))],
    ["zweite Karte derselben Seite", (w, id) => w.store.transact("t", (tx) => tx.put({ kind: "block", data: boardObjectToBlock(shapeAt("again", "page", { ref: id, text: "Draft" }), w.boardID, w.store.now()) }))],
  ];
  it.each(partners.flatMap(([who, out]) => uses.map(([how, use]) => [who, how, out, use] as const)))("bleibt stehen: Gegenstück %s, %s", async (_, __, out, use) => {
    for (const round of [0, 1]) { // gleich und nach einer Runde ⌘Z/⇧⌘Z
      const w = draft(out, [line("k", "a", "out")]), p = w.page();
      await settle();
      for (let i = 0; i < round; i++) {
        w.ctl.undo();
        await settle();
        w.ctl.redo();
        await settle();
      }
      use(w, p.id);
      w.ctl.undo();
      await settle();
      expect(w.trashed(p.id)).toBe(false);
      expect(w.ids()).toContain(p.card);
      expect(w.notices).toEqual(["The new page has changed since, so it stays on the board."]);
    }
  });

  it("zwei Seiten hintereinander, die Karte der ersten steckt in der zweiten: beide gehen und kommen wieder", async () => {
    for (const wait of [settle, async () => undefined]) {
      const w = board([note("a", 100, 100, "First"), note("b", 400, 100, "Second", "a1")]);
      w.lasso(40, 40, 260, 260);
      const one = w.page();
      await wait();
      w.ctl.selectAll();
      const two = w.page();
      await wait();
      for (let i = 0; i < 2; i++) {
        w.ctl.undo();
        await wait();
        w.ctl.undo();
        await settle();
        expect([w.trashed(one.id), w.trashed(two.id)]).toEqual([true, true]);
        expect(w.ids()).toEqual(["a", "b"]);
        w.ctl.redo();
        await wait();
        w.ctl.redo();
        await settle();
        expect([w.trashed(one.id), w.trashed(two.id)]).toEqual([false, false]);
        expect(w.ids()).toEqual([two.card]);
      }
      expect(w.notices).toEqual([]);
    }
  });

  it("endgültig gelöscht: ⇧⌘Z lässt den Zettel liegen und sagt es", async () => {
    const w = made();
    w.ctl.undo();
    await settle();
    deleteForever(w.store, [w.sub]);
    for (let i = 1; i <= 2; i++) {
      w.ctl.redo();
      await settle();
      expect(w.session.objects.map((o) => o.id)).toEqual(["a"]);
      expect(w.notices).toEqual(Array(i).fill("The new page was deleted for good, so the board stays as it was."));
    }
  });

  it("endgültig gelöscht und gleich weitergemacht: nichts Fremdes zurücknehmen, sondern sagen, wie es zurückkommt", async () => {
    const w = made();
    w.ctl.undo();
    await settle();
    deleteForever(w.store, [w.sub]);
    w.ctl.redo();
    w.session.add([note("new", 600, 100, "New")]);
    await settle();
    expect(w.session.objects.map((o) => o.id).sort()).toEqual([w.card, "new"].sort());
    expect(w.notices).toEqual(["The new page was deleted for good. Undo to get back what was on the board."]);
    w.ctl.undo();
    w.ctl.undo();
    await settle();
    expect(w.session.objects.map((o) => o.id)).toEqual(["a"]);
    w.ctl.redo();
    w.ctl.undo(); // gleich wieder zurück: nichts mehr zu sagen
    await settle();
    expect(w.session.objects.map((o) => o.id)).toEqual(["a"]);
    expect(w.notices).toHaveLength(1);
  });

  it("woanders zurückgeholt und beschrieben: ⇧⌘Z und ⌘Z räumen den neuen Text nicht weg", async () => {
    const w = made();
    w.ctl.undo();
    await settle();
    restorePages(w.store, [w.sub]);
    w.store.transact("type", (tx) => tx.update(w.store.children("b:" + w.sub)[0]!, (b) => { b.text = "Three days"; }));
    w.ctl.redo();
    await settle();
    w.ctl.undo();
    await settle();
    expect(w.trashed()).toBe(false);
    expect(w.session.objects.map((o) => o.id).sort()).toEqual(["a", w.card].sort());
    expect(w.notices).toEqual(["The new page has changed since, so it stays on the board."]);
  });

  it("lässt eine inzwischen bearbeitete Seite auf dem Board und sagt es", async () => {
    const w = made();
    await settle();
    const line = w.store.children("b:" + w.sub)[0]!;
    w.store.transact("type", (tx) => tx.update(line, (b) => { b.text = "Three days"; }));
    w.ctl.undo();
    await settle();
    expect(w.trashed()).toBe(false);
    expect(w.session.objects.map((o) => o.id).sort()).toEqual(["a", w.card].sort());
    expect(w.notices).toEqual(["The new page has changed since, so it stays on the board."]);
    w.ctl.redo();
    await settle();
    expect(w.session.objects.map((o) => o.id)).toEqual([w.card]);
    expect(w.trashed()).toBe(false);
  });

  it("gelöschte Karte: ⌘Z holt erst sie, dann geht die Seite; selbst Weggeräumtes stört nicht", async () => {
    const w = made();
    w.ctl.deleteSelection();
    await settle();
    expect(w.trashed()).toBe(false);
    w.ctl.undo();
    await settle();
    expect(w.trashed()).toBe(false);
    trashPages(w.store, [w.sub]);
    w.ctl.undo();
    await settle();
    expect(w.notices).toEqual([]);
    expect(w.session.objects.map((o) => o.id)).toEqual(["a"]);
  });

  it("scheitert das Wegräumen, sagt es das Board", async () => {
    const w = made((id, step) => (step.do === "trash" ? Promise.reject(new Error("offline")) : Promise.resolve(id)));
    w.ctl.undo();
    await settle();
    expect(w.notices).toEqual(["Could not update the new page. Check it in the sidebar or in Trash."]);
  });
});
