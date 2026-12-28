// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { boardObjectToBlock, createBoardPage, encodeInk, MemoryPersistence, parseWBObject, WorkspaceStore, type WBObject } from "@based/core";
import { BoardSession, boardInks, boardTaskAt, namedTheme, type BoardOp, type BoardTheme } from "@based/editor";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BoardFeed, boardFits, BoardHand, type BoardCam, type BoardDraft, type BoardItem, type BoardPatch, type BoardStroke } from "./boardFeed.js";

const FILLS = { gray: "#eee", blue: "#def" }, PENS = { ink: "#111", red: "#d00" }, MARKS = { sky: "#cde", rose: "#fcd" };
const THEME: BoardTheme = {
  bg: "#fff", dot: "#ddd", ink: "#111", muted: "#666", card: "#fff", raised: "#eee", line: "#ddd", border: "#ccc", select: "#05f", selectFill: "#cdf", peer: "#0a0", marker: "#fc0", noteInk: "#111",
  font: "x", mono: "y", dark: false, notes: FILLS, fills: FILLS, pens: PENS, highlights: MARKS,
};
const CAM: BoardCam = [0, 0, 1, 400, 700];
const made = (raw: Record<string, unknown>) => parseWBObject({ z: "a0", x: 0, y: 0, w: 100, h: 80, rot: 0, ...raw })!;
const note = (id: string, x: number, y: number, z = "a0", extra: Record<string, unknown> = {}) => made({ id, kind: "note", x, y, z, ...extra });

/** Was die Hülle nach allen Stücken hält. Ohne neue Schritte bleiben die alten. */
class Shell {
  sent: BoardPatch[] = [];
  items = new Map<string, BoardItem>();
  take = (p: BoardPatch) => {
    this.sent.push(p);
    if (p.first) this.items.clear();
    for (const id of p.gone) this.items.delete(id);
    for (const i of p.set) { const old = this.items.get(i.id); expect(i.ops ?? old?.ops, i.id).toBeDefined(); this.items.set(i.id, { ...i, ops: i.ops ?? old!.ops! }); }
  };
}
let stop: (() => void)[] = [];
function open(objs: WBObject[] = [], shell = new Shell()) {
  let t = 1000;
  const store = new WorkspaceStore({ persistence: new MemoryPersistence(), node: "local", now: () => t++ }), page = createBoardPage(store, { title: "Board" });
  if (objs.length) store.transact("seed", (tx) => { for (const o of objs) tx.put({ kind: "block", data: boardObjectToBlock(o, page, store.now()) }); });
  const session = new BoardSession(store, page), opened: string[] = [];
  const hand = new BoardHand(session, { taskAt: boardTaskAt, onOpenPage: (id) => opened.push(id), onOpenFile: (o) => opened.push(o.id) });
  const titles = new Map<string, string>();
  const feed = new BoardFeed(hand.ctl, { page, send: shell.take, theme: () => namedTheme(THEME), words: { title: (id) => titles.get(id) }, inks: () => ({ colors: boardInks(THEME), dark: false }) });
  const off = hand.ctl.subscribe(() => feed.later());
  hand.see(CAM);
  feed.start();
  shell.sent.length = 0;
  stop.push(() => { off(); feed.stop(); hand.ctl.destroy(); session.destroy(); });
  return { store, page, session, hand, ctl: hand.ctl, feed, shell, opened, titles };
}
const line = (id: string, extra: Partial<BoardStroke> = {}): BoardStroke => ({ id, page: "board", tool: "pen", color: "red", width: 1, zoom: 1, points: Array.from({ length: 20 }, (_, i) => [10 + i * 5, 40 + (i % 3) * 6, 0.5]).flat(), ...extra });
const kinds = (ops: BoardOp[] | undefined) => ops?.map((o) => o[0]);
let ids = 0;
const id = () => `stroke-${++ids}`;

beforeEach(() => { stop = []; });
afterEach(() => { for (const s of stop) s(); vi.useRealTimers(); });

describe("Board für die Hülle: Stücke", () => {
  it("das erste Stück trägt alles, mit Farben als Namen und Maßen ab der Ecke des Objekts", () => {
    const shell = new Shell(), { feed } = open([note("n", 300, 200, "a0", { text: "Hello", style: { color: "blue" } }), made({ id: "f", kind: "frame", z: "Zz", x: 0, y: 0, w: 900, h: 600, text: "Plan" })], shell);
    feed.start();
    const first = shell.sent[0]!;
    expect(first).toMatchObject({ first: true, rev: 1, background: "dots", inks: { ink: "#111", "fill.blue": "#def", "pen.red": "#d00" } });
    const n = shell.items.get("n")!;
    expect(n).toMatchObject({ at: [300, 200], size: [100, 80], label: "Sticky note: Hello", far: { ink: "fill.blue", least: 8, flat: true } });
    expect(n.ops![0]![1]).toBe("fill.blue");
    // Haarlinie: Breite 0, die Hülle macht einen Bildpunkt daraus.
    expect(n.ops![1]!.slice(0, 3)).toEqual(["line", "line", 0]);
    expect(n.ops!.find((o) => o[0] === "text")).toEqual(["text", "ink", "Hello", 14, 24.5, 15, 500, ""]);
  });

  it("ein großes Board kommt in mehreren Stücken und ist erst mit dem letzten vollständig", () => {
    const shell = new Shell(), { feed } = open(Array.from({ length: 1000 }, (_, i) => note("n" + i, i * 10, 0)), shell);
    feed.start();
    expect(shell.sent.map((p) => [p.rev, p.set.length, p.first ?? false, p.more ?? false])).toEqual([[1, 400, true, true], [2, 400, false, true], [3, 200, false, false]]);
    expect(shell.items.size).toBe(1000);
  });

  it("ein abgelehntes Stück eines alten Anfangs zählt nicht noch einmal", () => {
    const shell = new Shell(), { feed } = open(Array.from({ length: 900 }, (_, i) => note("n" + i, i * 10, 0)), shell);
    feed.start();
    const old = [...shell.sent];
    expect(old.map((p) => feed.runs(p))).toEqual([true, true, true]);
    feed.start();
    expect(old.map((p) => feed.runs(p))).toEqual([false, false, false]);
    expect(feed.runs(shell.sent.at(-1)!)).toBe(true);
  });

  it("eine Änderung schickt nur dieses Objekt; Verschobenes kommt ohne seine Schritte, seine Verbindung mit", () => {
    const { ctl, feed, shell } = open([note("a", 0, 0), note("b", 300, 0, "a1"), note("c", 0, 300, "a2"), made({ id: "l", kind: "connector", z: "a3", from: { id: "a", side: "auto" }, to: { id: "b", side: "auto" }, shape: "curved" })]);
    ctl.pointerDown({ x: 50, y: 40 });
    ctl.pointerUp({ x: 50, y: 40 });
    ctl.nudge({ x: 0, y: 40 });
    feed.flush();
    const set = shell.sent.flatMap((p) => p.set);
    expect(set.map((i) => i.id).sort()).toEqual(["a", "l"]);
    expect(set.find((i) => i.id === "a")).toMatchObject({ at: [0, 40] });
    expect(set.find((i) => i.id === "a")!.ops).toBeUndefined();
    expect(set.find((i) => i.id === "l")!.ops!.length).toBeGreaterThan(0);
    expect(shell.sent.at(-1)!.over).toMatchObject({ selection: [0, 40, 100, 80], handles: true });
    shell.sent.length = 0;
    feed.flush();
    expect(shell.sent).toEqual([]);
  });

  it("mit einem Ende geht auch die Verbindung, Rückgängig bringt beide wieder", () => {
    const { ctl, session, feed, shell } = open([note("a", 0, 0), note("b", 300, 0, "a1"), made({ id: "l", kind: "connector", z: "a3", from: { id: "a", side: "auto" }, to: { id: "b", side: "auto" }, shape: "straight" })]);
    session.remove(["a"]);
    feed.flush();
    expect(shell.sent.at(-1)!.gone.sort()).toEqual(["a", "l"]);
    ctl.undo();
    feed.flush();
    expect([...shell.items.keys()].sort()).toEqual(["a", "b", "l"]);
  });

  it("ein umbenannter Seitentitel und ein geänderter Untergrund kommen an", () => {
    const { feed, shell, titles, session } = open([made({ id: "p", kind: "page", ref: "page-1", text: "Old", w: 240, h: 72, style: { full: false } })]);
    titles.set("page-1", "Trip to Graz");
    feed.flush();
    expect(shell.items.get("p")!.label).toBe("Page: Trip to Graz");
    expect(JSON.stringify(shell.items.get("p")!.ops)).toContain("Trip to Graz");
    session.setBackground("grid");
    feed.flush();
    expect(shell.sent.at(-1)).toMatchObject({ background: "grid", set: [] });
  });

  it("Bilder und PDF-Seiten kommen als Quelle, mit dem Platzhalter für die Zeit davor", () => {
    const { feed, shell } = open([made({ id: "i", kind: "image", ref: "based-asset:abc", style: { name: "cat.png" } }), made({ id: "d", kind: "file", ref: "based-asset:def", z: "a1", w: 560, h: 700, style: { name: "plan.pdf", view: "pdf", page: 2 } })]);
    feed.start();
    const image = shell.items.get("i")!.ops![0]!;
    expect(image.slice(0, 6)).toEqual(["image", "based-asset:abc", 0, 0, 100, 80]);
    expect(JSON.stringify(image[6])).toContain("cat.png");
    const page = shell.items.get("d")!.ops!;
    expect(kinds(page)).toEqual(["fill", "image", "line"]);
    expect(page[1]![1]).toBe("board-pdf:2:based-asset:def");
    expect(JSON.stringify(page[1]![6])).toContain("page 2");
  });

  it("ein Strich geht als gepackter Umriss, gestreckt auf seine heutige Größe", () => {
    const ink = encodeInk([{ x: 0, y: 0, p: 0.5 }, { x: 50, y: 10, p: 0.5 }, { x: 100, y: 0, p: 0.5 }]);
    const { feed, shell } = open([made({ id: "s", kind: "ink", w: 200, h: 20, ink, style: { color: "red", width: 2.6, bw: 100, bh: 10 } }), made({ id: "m", kind: "ink", z: "a1", w: 100, h: 10, ink, style: { color: "nope", width: 16, bw: 100, bh: 10, tool: "hl" } })]);
    feed.start();
    const [pen] = shell.items.get("s")!.ops!, [mark] = shell.items.get("m")!.ops!;
    expect(pen!.slice(0, 2)).toEqual(["pen", "pen.red"]);
    const bytes = Uint8Array.from(atob(pen![4] as string), (c) => c.charCodeAt(0)), view = new DataView(bytes.buffer), xs = Array.from({ length: bytes.length / 4 }, (_, i) => view.getInt16(i * 4, true) * (pen![3] as number));
    expect(Math.max(...xs)).toBeGreaterThan(195);
    expect(mark!.slice(0, 3)).toEqual(["mark", "mark.sky", 16]);
  });
});

describe("Board für die Hülle: Finger", () => {
  it("ein Strich liegt unter seiner eigenen Kennung und kommt nie doppelt, auch nicht nach Rückgängig", () => {
    const { hand, ctl, session, feed, shell } = open(), one = id();
    ctl.setTool("note");
    expect(hand.stroke(line(one, { zoom: 2 }))).toBe(true);
    feed.flush();
    expect(shell.items.has(one)).toBe(true);
    expect(session.get(one)).toMatchObject({ kind: "ink", style: { color: "red", width: 2.6, sim: true } });
    // Was inzwischen gewählt ist, bleibt: Der Strich bringt seinen Stift selbst mit.
    expect(ctl.tool).toBe("note");
    expect(ctl.pen).toEqual({ color: "ink", width: 1 });
    expect(ctl.camera).toEqual({ x: 0, y: 0, zoom: 1 });
    expect(hand.stroke(line(one))).toBe(true);
    ctl.undo();
    expect(hand.stroke(line(one))).toBe(true);
    expect(session.objects).toEqual([]);
  });

  it("mit dem Pencil zählt der Druck; still gehalten wird der Strich zur Form, die vorher als Vorschau kam", () => {
    const { hand, session } = open(), a = id(), b = id();
    expect(hand.stroke(line(a, { pen: true }))).toBe(true);
    expect(session.get(a)!.style!.sim).toBeUndefined();
    const straight = Array.from({ length: 12 }, (_, i) => [i * 20, 0, 0.5]).flat();
    expect(hand.shape(straight)).toEqual({ kind: "line", at: [0, 0, 220, 0] });
    expect(hand.stroke(line(b, { points: straight, held: true }))).toBe(true);
    const box = Array.from({ length: 40 }, (_, i) => { const t = (i / 39) * Math.PI * 2; return [200 + Math.cos(t) * 80, 200 + Math.sin(t) * 60, 0.5]; }).flat(), c = id();
    expect(hand.shape(box)?.kind).toBe("oval");
    expect(hand.stroke(line(c, { points: box, held: true }))).toBe(true);
    expect(session.get(c)).toMatchObject({ kind: "shape", style: { shape: "oval" } });
  });

  it("ein Punkt ist auch ein Strich: i-Punkte und Satzzeichen gehen nicht verloren", () => {
    const { hand, session } = open(), one = id();
    expect(hand.stroke(line(one, { points: [40, 40, 0.5] }))).toBe(true);
    expect(session.get(one)).toMatchObject({ kind: "ink" });
  });

  it("ein nachgereichter Strich beendet keine Präsentation: Er wartet und kommt danach (Astra Pro P7-014)", () => {
    const { hand, ctl, session } = open([made({ id: "f", kind: "frame", w: 900, h: 600 }), made({ id: "g", kind: "frame", z: "a1", x: 1000, w: 900, h: 600 })]), one = id();
    ctl.present(1);
    expect(hand.stroke(line(one))).toBeNull();
    expect(ctl.presenting).toBe(1);
    expect(session.get(one)).toBeUndefined();
    ctl.present(undefined);
    expect(hand.stroke(line(one))).toBe(true);
    expect(session.get(one)).toMatchObject({ kind: "ink" });
  });

  it("ein nur lesbares Board nimmt keinen Strich an und sagt es", () => {
    const { hand, session } = open();
    session.setLocked(true);
    expect(hand.stroke(line(id()))).toBe(false);
    expect(session.objects).toEqual([]);
  });

  it("Tipp wählt, der zweite öffnet das Textfeld, daneben hebt auf", () => {
    const { hand, ctl } = open([note("a", 100, 100)]);
    expect(hand.tap(150, 140, CAM, false)).toBe("chosen");
    expect(hand.tap(150, 140, CAM, true)).toBe("edit");
    expect(ctl.editing).toMatchObject({ id: "a", kind: "note" });
    ctl.commitEdit("Hi");
    // Knapp daneben trifft ein Finger noch.
    ctl.clearSelection();
    expect(hand.tap(92, 140, CAM, false)).toBe("chosen");
    expect(hand.tap(350, 600, CAM, false)).toBe("empty");
    expect(hand.tap(350, 600, CAM, true)).toBe("empty");
    expect(ctl.editing).toBeUndefined();
  });

  it("die Auswahl zieht mit, auch wo der Finger zwischen ihren Objekten liegt; Abbruch lässt alles liegen", () => {
    const { hand, ctl, session, feed, shell } = open([note("a", 0, 0), note("b", 250, 300, "a1")]);
    ctl.selectAll();
    hand.touch("down", [200, 200], CAM, true);
    hand.touch("move", [220, 210, 230, 230], CAM, true);
    feed.flush();
    expect(shell.items.get("a")!.at).toEqual([30, 30]);
    hand.touch("cancel", [], CAM, true);
    feed.flush();
    expect(shell.items.get("a")!.at).toEqual([0, 0]);
    hand.touch("down", [200, 200], CAM, true);
    hand.touch("up", [240, 210], CAM, true);
    expect(session.get("b")).toMatchObject({ x: 290, y: 310 });
    ctl.undo();
    expect(session.get("b")).toMatchObject({ x: 250, y: 300 });
  });

  it("was unter dem Radierer liegt, verschwindet sofort und geht mit dem Loslassen", () => {
    const { hand, ctl, session, feed, shell } = open(), one = id();
    hand.stroke(line(one));
    ctl.setTool("eraser");
    hand.touch("down", [30, 30], CAM, false);
    hand.touch("move", [30, 60], CAM, false);
    feed.flush();
    expect(shell.items.has(one)).toBe(false);
    expect(session.get(one)).toBeDefined();
    hand.touch("up", [30, 60], CAM, false);
    expect(session.get(one)).toBeUndefined();
  });

  it("VoiceOver wählt genau das genannte Objekt, auch unter einem anderen", () => {
    const { hand, ctl } = open([note("low", 100, 100, "a0"), note("top", 100, 100, "a1")]);
    expect(hand.tap(150, 140, CAM, false)).toBe("chosen");
    expect([...ctl.selection]).toEqual(["top"]);
    expect(hand.pick("low")).toBe("chosen");
    expect([...ctl.selection]).toEqual(["low"]);
    expect(hand.pick("gone")).toBe("empty");
    expect([...ctl.selection]).toEqual(["low"]);
  });

  it("getippter Text überlebt, dass sein Feld ohne ihn zugeht", () => {
    const { hand, ctl, session } = open([note("a", 100, 100), note("b", 300, 100, "a1"), made({ id: "f", kind: "frame", z: "Zz", w: 900, h: 600 })]);
    ctl.startEdit("a");
    hand.type("Half a thought", 40);
    ctl.present(0);
    expect(session.get("a")).toMatchObject({ text: "Half a thought" });
    ctl.present(undefined);
    // Eine Sperre nimmt gerade nichts an: Er kommt nach, wenn sie fällt.
    ctl.startEdit("b");
    hand.type("Later", 40);
    session.setLocked(true);
    expect(ctl.editing).toBeUndefined();
    expect(session.get("b")!.kind === "note" && session.get("b")).not.toHaveProperty("text", "Later");
    session.setLocked(false);
    expect(session.get("b")).toMatchObject({ text: "Later" });
    expect(ctl.editing).toBeUndefined();
    // Löscht jemand das Objekt, während hier geschrieben wird, bleibt das Geschriebene als eigener Text (B6-005).
    ctl.startEdit("a");
    hand.type("Too late", 40);
    session.remove(["a"]);
    expect(session.get("a")).toBeUndefined();
    expect(session.objects.filter((o) => o.kind === "text")).toMatchObject([{ text: "Too late" }]);
    // War es schon übernommen, holt ein Nachzügler nichts Gelöschtes zurück.
    ctl.startEdit("b");
    const b = ctl.editing!;
    hand.write("Final", 40);
    session.remove(["b"]);
    hand.rest(b, "Final!", 40);
    expect(session.objects.map((o) => o.kind)).toEqual(["frame", "text"]);
  });

  it("ein gesperrt verlassenes Board gibt den Text beim nächsten Öffnen zurück (Astra Pro P7-002)", () => {
    const { store, page, session, hand, ctl } = open([note("a", 100, 100, "a0", { text: "Old" }), note("b", 300, 100, "a1", { text: "Mine" })]);
    let kept: BoardDraft[] = [];
    // Wie im Speicher des Geräts: Nichts darin ist noch dasselbe Objekt.
    const drafts = { read: () => JSON.parse(JSON.stringify(kept)) as BoardDraft[], write: (d: BoardDraft[]) => { kept = d; } };
    const again = (locked: boolean) => { const s = new BoardSession(store, page); s.setLocked(locked); const h = new BoardHand(s, { drafts, taskAt: boardTaskAt, onOpenPage: () => undefined, onOpenFile: () => undefined }); stop.push(() => { h.ctl.destroy(); s.destroy(); }); return { s, h }; };
    const first = again(false);
    first.h.ctl.startEdit("a");
    first.h.type("Draft 17", 40);
    first.s.setLocked(true);
    first.h.leave();
    expect(kept.map((d) => d.text)).toEqual(["Draft 17"]);
    // Noch gesperrt: Er wartet weiter.
    again(true).h.leave();
    expect(kept).toHaveLength(1);
    const { s } = again(false);
    expect(s.get("a")).toMatchObject({ text: "Draft 17" });
    expect(kept).toEqual([]);
    // Schrieb dort inzwischen jemand anderes, bleibt beides.
    const third = again(false);
    third.h.ctl.startEdit("b");
    third.h.type("Mine and more", 40);
    third.s.setLocked(true);
    third.h.leave();
    ctl.startEdit("b");
    hand.write("Theirs", 40);
    const last = again(false).s;
    expect(last.get("b")).toMatchObject({ text: "Theirs" });
    expect(last.objects.filter((o) => o.kind === "text")).toMatchObject([{ text: "Mine and more" }]);
    expect(session.objects).toHaveLength(3);
  });

  it("auch der Text im offenen Feld überlebt das Ende der App (Astra B6-004)", () => {
    const { store, page, session } = open([note("a", 100, 100, "a0", { text: "Old" })]);
    let kept: BoardDraft[] = [];
    const drafts = { read: () => JSON.parse(JSON.stringify(kept)) as BoardDraft[], write: (d: BoardDraft[]) => { kept = d; } };
    // Ohne `leave`: So endet eine App, die iOS im Hintergrund beendet.
    const again = () => { const s = new BoardSession(store, page), h = new BoardHand(s, { drafts, taskAt: boardTaskAt, onOpenPage: () => undefined, onOpenFile: () => undefined }); stop.push(() => { h.ctl.destroy(); s.destroy(); }); return h; };
    const first = again();
    first.ctl.startEdit("a");
    first.type("Old", 40);
    expect(kept).toEqual([]);
    first.type("Old and new", 40);
    expect(kept.map((d) => d.text)).toEqual(["Old and new"]);
    again();
    expect(session.get("a")).toMatchObject({ text: "Old and new" });
    expect(kept).toEqual([]);
    // Ein neuer Text genauso, und nur einmal.
    const third = again();
    third.ctl.startText({ x: 0, y: 500 });
    third.type("Fresh", 24);
    again();
    again();
    expect(session.objects.filter((o) => o.kind === "text")).toMatchObject([{ text: "Fresh" }]);
    // Übernommen liegt nichts mehr auf dem Gerät.
    const last = again();
    last.ctl.startEdit("a");
    last.type("Done", 40);
    last.write("Done", 40);
    expect(kept).toEqual([]);
  });

  it("wegen einer Sperre gewarteter Text bleibt, auch wenn sein Objekt inzwischen weg ist (Astra Pro R7-002)", () => {
    const { session, hand, ctl } = open([note("a", 100, 100)]);
    ctl.startEdit("a");
    hand.type("Draft 17", 40);
    session.setLocked(true);
    session.setLocked(false);
    expect(session.get("a")).toMatchObject({ text: "Draft 17" });
    let kept: BoardDraft[] = [{ of: { id: "gone", kind: "note", rect: { x: 10, y: 20, w: 200, h: 80 }, text: "Old", n: 0 } as unknown as BoardDraft["of"], text: "Draft 18", height: 40 }];
    const more = open([]), h = new BoardHand(more.session, { drafts: { read: () => kept, write: (d) => { kept = d; } }, taskAt: boardTaskAt, onOpenPage: () => undefined, onOpenFile: () => undefined });
    stop.push(() => h.ctl.destroy());
    expect(more.session.objects).toMatchObject([{ kind: "text", text: "Draft 18" }]);
    expect(kept).toEqual([]);
  });

  it("was nach „Done“ noch getippt wurde, kommt nach, auch neben einem offenen Feld (Astra Pro P7-003)", () => {
    const { hand, ctl, session } = open([note("a", 100, 100), note("b", 300, 100, "a1")]);
    ctl.startEdit("a");
    const a = ctl.editing!;
    hand.write("A", 40);
    ctl.startEdit("b");
    hand.type("Other", 40);
    const b = ctl.editing;
    hand.rest(a, "AB", 40);
    expect(session.get("a")).toMatchObject({ text: "AB" });
    expect(ctl.editing).toBe(b);
    hand.leave();
    expect(session.get("b")).toMatchObject({ text: "Other" });
    // Dasselbe noch einmal ist nichts Neues.
    ctl.undo();
    ctl.undo();
    hand.rest(a, "AB ", 40);
    expect(session.get("a")).not.toHaveProperty("text", "AB");
    // Gesperrt wartet es; ein neuer Text entsteht nur einmal.
    ctl.startText({ x: 0, y: 500 });
    const c = ctl.editing!;
    hand.write("New", 24);
    session.setLocked(true);
    hand.rest(c, "New words", 24);
    session.setLocked(false);
    expect(session.objects.filter((o) => o.kind === "text")).toMatchObject([{ text: "New words" }]);
  });

  it("gesperrt liegt wieder die Auswahl in der Hand: Eine Leiste, um sie zu wechseln, gibt es dann nicht", () => {
    const { hand, ctl, session } = open([note("a", 100, 100)]);
    ctl.setTool("lasso");
    session.setLocked(true);
    expect(ctl.tool).toBe("select");
    expect(hand.tap(150, 140, CAM, false)).toBe("chosen");
  });

  it("eine Seite als kleine Karte öffnet sich mit dem zweiten Tipp", () => {
    const { hand, opened } = open([made({ id: "p", kind: "page", ref: "page-1", text: "Trip", w: 240, h: 72, style: { full: false } })]);
    expect(hand.tap(50, 30, CAM, false)).toBe("chosen");
    expect(hand.tap(50, 30, CAM, true)).toBe("open");
    expect(opened).toEqual(["page-1"]);
  });
});

describe("Board für die Hülle: Was nur das Web zeigen kann", () => {
  const fits = (...objs: WBObject[]) => { const { store, page, session } = open(objs); return boardFits(store, page, session); };
  it("lebende Inhalte", () => {
    expect(fits(note("a", 0, 0), made({ id: "p", kind: "page", ref: "x", style: { full: false } }), made({ id: "t", kind: "file", ref: "y", style: { view: "text" } }))).toBe(true);
    expect(fits(made({ id: "p", kind: "page", ref: "x", style: { full: true } }))).toBe(false);
    for (const view of ["html", "video", "audio"]) expect(fits(made({ id: "f", kind: "file", ref: "x", style: { view } })), view).toBe(false);
  });
  it("ein Objekt, das diese Version nicht lesen kann", () => {
    const { store, page, session } = open([note("a", 0, 0)]);
    store.transact("newer", (tx) => { const b = boardObjectToBlock(note("z", 0, 0), page, store.now()); tx.put({ kind: "block", data: { ...b, props: { ...b.props, wb: { x: "nowhere" } } as typeof b.props } }); });
    expect(session.byID.has("z")).toBe(false);
    expect(boardFits(store, page, session)).toBe(false);
  });
});
