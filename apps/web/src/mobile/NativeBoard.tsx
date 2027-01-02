// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Whiteboard-Seite in der iPhone-App (BoardScreen.swift, BoardField.swift). Hier steht, was die Leisten zeigen: dieselben
// Werkzeuge, Farben und Befehle wie in BoardView.tsx. Was auf der Fläche liegt, schickt boardFeed.ts daneben her.
import { boardPagesWithoutCard, insertBoardPageCards, isShape, type WorkspaceStore } from "@based/core";
import {
  type StepBoardPage, BOARD_TOOLS, boardCameras, boardSelectionActions, boardInks, BoardPdfCache, BoardSession, BoardTextCache, boardTaskAt, COLOR_NAMES, FILL_COLORS, HIGHLIGHT_WIDTHS, highlightPalette, isEditTool, LINE_SHAPES, loadPresets,
  namedTheme, PDF_SOURCE, PEN_COLORS, PEN_WIDTHS, PRESETS_MAX, readBoardFiles, readBoardTheme, renderInkPicture, ROW_LABEL, samePreset, saveBoardFile, shellFonts, STROKE_COLORS, storePresets, watchAppearance, WIDTH_NAMES,
  type BoardSelectionAction, type HandwritingReader, type BoardTheme, type BoardTool, type ColorRow, type InkPreset,
} from "@based/editor";
import { useEffect, useEffectEvent, useRef, useState, type RefObject } from "react";
import { assets } from "../assetBridge.js";
import { isGuest } from "../shell/guest.js";
import { pickPage } from "../shell/pagePick.js";
import { showMessage } from "../shell/prompts.js";
import { deviceNode } from "../shell/storage.js";
import { BoardFeed, boardFits, BoardHand, editOf, presetOf, type BoardCam, type BoardDraft, type BoardDrafts, type BoardPatch, type BoardStroke } from "./boardFeed.js";
import { readOnBoard } from "./boardReading.js";
import { picture } from "./nativePicture.js";
import { sendPart, useNativePart, type NativeAction, type NativeEmpty } from "./nativeScreens.js";

export interface NativeInk { id: string; label: string; /** Name in `inks` des ersten Stücks. */ ink: string; on?: true }
export interface NativeBoardModel {
  page: string; title: string; readOnly?: true; count: number; empty?: NativeEmpty;
  tool: string; /** Fehlt, wenn das Board nur zu lesen ist. `kind` sagt, was ein Finger damit tut: tippen, zeichnen, ziehen oder nur schieben. */
  tools?: { id: string; label: string; symbol: string; kind: "tap" | "draw" | "drag" | "move"; group?: true }[]; /** Seite und Dateien lassen sich hinzufügen. */ adds?: { id: "page" | "file"; label: string; symbol: string }[];
  /** Zeichenwerkzeug: Farben, Stärken (Welt-px), gemerkte Stifte. */
  pen?: { color: string; ink: string; width: number; colors: NativeInk[]; widths: { id: number; label: string; size: number }[]; saved: { /** Werkzeug, Farbe und Stärke: Der Listenplatz kann beim Tipp schon einem anderen gehören. */ id: string; label: string; ink: string; width: number; marker?: true; on?: true }[]; saves?: true; snap?: boolean };
  /** Auswahl: Farbreihen und was sich mit ihr tun lässt. */
  chosen?: { /** Wechselt mit der Auswahl und kommt mit jedem Befehl für sie zurück. */ key: number; title: string; rows: { id: string; label: string; colors: NativeInk[] }[]; actions: NativeAction[] };
  undo?: true; redo?: true; /** So viele Folien (Frames) gibt es. */ slides?: number; present?: { at: number; of: number; title: string; /** x, y, Breite und Höhe des Frames: Was daneben liegt, bleibt weg. */ box?: number[] };
  edit?: ReturnType<typeof editOf>; /** Wechselt `rev`, fährt die Hülle dorthin. */ look?: { x: number; y: number; zoom: number; rev: number };
  /** Dateien, die gerade in den Speicher gehen. */ busy?: number;
}

/** Namen, unter denen die Hülle die Zeichen der Werkzeuge kennt (apps/mobile/ios/signs.mjs). */
const SYMBOLS: Record<BoardTool, string> = {
  select: "cursorarrow", hand: "hand.draw", pen: "pencil.tip", highlighter: "highlighter", eraser: "eraser", lasso: "lasso", text: "character.textbox", note: "note", shape: "square.on.circle",
  connector: "arrow.up.right", frame: "rectangle.dashed",
};
const DO_SYMBOLS: Record<BoardSelectionAction["id"], string> = { read: "pencil.tip", cleanUp: "square.on.circle", toPage: "doc.badge.plus", linkPage: "link", ask: "text.bubble" };
const KINDS: Record<BoardTool, "tap" | "draw" | "drag" | "move"> = {
  select: "tap", hand: "move", pen: "draw", highlighter: "draw", eraser: "drag", lasso: "drag", text: "tap", note: "drag", shape: "drag", connector: "drag", frame: "drag",
};
/** Größer nimmt der Dateispeicher nichts an (wie pageThings.ts). */
const TAKE_MAX = 100 * 1024 * 1024;
const inkOf = (row: ColorRow, c: string) => `${row === "fill" ? "fill" : row === "highlight" ? "mark" : "pen"}.${c}`;

const presetID = (s: InkPreset) => `${s.tool}.${s.color}.${s.width}`;

/** CSS-Farbe als #rrggbbaa. Eine Leinwand kennt jede Schreibweise, auch gemischte Farben aus den Tokens. */
function hexes(inks: Record<string, string>): Record<string, string> {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1;
  const pen = canvas.getContext("2d", { willReadFrequently: true });
  if (!pen) return {};
  return Object.fromEntries(Object.entries(inks).map(([name, css]) => {
    pen.clearRect(0, 0, 1, 1);
    pen.fillStyle = "gray";
    pen.fillStyle = css;
    pen.fillRect(0, 0, 1, 1);
    return [name, "#" + [...pen.getImageData(0, 0, 1, 1).data].map((v) => v.toString(16).padStart(2, "0")).join("")];
  }));
}

/** Text eines Boards, den noch niemand übernommen hat, nur auf diesem Gerät: je Kennung des Geräts wie die angefangene Notiz (phone/noteDraft.ts). */
export function boardDrafts(pageID: string): BoardDrafts | undefined {
  const device = isGuest() ? undefined : deviceNode.get(), at = `based:unsent-board:${device}:${pageID}`;
  if (!device) return undefined;
  return {
    read: () => { try { const kept: unknown = JSON.parse(localStorage.getItem(at) ?? "[]"); return Array.isArray(kept) ? kept as BoardDraft[] : []; } catch { return []; } },
    write: (drafts) => { try { if (drafts.length) localStorage.setItem(at, JSON.stringify(drafts)); else localStorage.removeItem(at); } catch { /* Ohne Speicher gilt der Entwurf, solange das Board offen ist. */ } },
  };
}

interface Props { store: WorkspaceStore; pageID: string; title: string; readOnly: boolean; titles: ReadonlyMap<string, string>; onOpenPage: (id: string) => void; /** Dieses Board im Web zeigen. */ onWeb: () => void; stepPage?: StepBoardPage | undefined; /** Liest Handschrift; ohne fehlt der Eintrag. */ handwriting?: HandwritingReader | undefined }

/** Eine Sitzung lebt so lange wie ihr Board; mit ihr das Rückgängig. */
export function NativeBoard(p: Props) {
  const { store, pageID, readOnly } = p;
  const [hand, setHand] = useState<BoardHand>(), place = useRef<HTMLDivElement>(null);
  const web = useEffectEvent(() => p.onWeb()), openPage = useEffectEvent((id: string) => p.onOpenPage(id));
  useEffect(() => {
    const session = new BoardSession(store, pageID);
    session.setLocked(readOnly);
    const made = new BoardHand(session, {
      camera: boardCameras.get(pageID), drafts: boardDrafts(pageID), taskAt: boardTaskAt, onOpenPage: (id) => openPage(id),
      onOpenFile: (o) => saveBoardFile(o, (ref) => assets()?.resolveFileUrl(ref) ?? Promise.reject(new Error("no file store"))),
    });
    made.ctl.onNotice = (text) => void showMessage(text, { title: "Board" });
    // Fehlende Karten von Unterseiten, wie in BoardView: einmal, ohne eigenen Schritt im Rückgängig.
    if (!readOnly) {
      const missing = boardPagesWithoutCard(store, pageID);
      if (missing.length > 0) store.transact("Board pages", (tx) => insertBoardPageCards(store, tx, pageID, missing), { undoable: false });
    }
    if (boardFits(store, pageID, session)) setHand(made); else web();
    return () => {
      made.leave();
      if (made.ctl.laidOut) boardCameras.set(pageID, made.ctl.camera);
      made.ctl.destroy();
      session.destroy();
      setHand(undefined);
    };
  }, [store, pageID]);
  useEffect(() => { hand?.session.setLocked(readOnly); }, [hand, readOnly]);
  // Das Zeichen steht sofort da: Sonst zeigte die Hülle für einen Augenblick das Web.
  return <div ref={place} hidden data-native-page={"board:" + pageID}>{hand ? <Surface key={pageID} {...p} hand={hand} place={place} /> : null}</div>;
}

function Surface({ store, pageID, title, titles, onWeb, stepPage, handwriting, hand, place }: Props & { hand: BoardHand; place: RefObject<HTMLDivElement | null> }) {
  const { ctl, session } = hand;
  const [, draw] = useState(0);
  const [presets, setPresets] = useState<InkPreset[]>(loadPresets);
  const [busy, setBusy] = useState(0);
  const feed = useRef<BoardFeed | undefined>(undefined), pdf = useRef<BoardPdfCache | undefined>(undefined);
  const edits = useRef<{ of: typeof ctl.editing; key: number }>({ of: undefined, key: 0 });
  /** Felder, die schon zu sind, nach ihrer Nummer: Die Hülle schickt den Rest, den sie noch hatte. */
  const ended = useRef(new Map<number, NonNullable<typeof ctl.editing>>());
  const picks = useRef<{ of: typeof ctl.selection; key: number }>({ of: ctl.selection, key: 1 });
  /** Die Kamera, die die Hülle hat. Steht der Controller woanders, soll sie dorthin fahren. */
  const seen = useRef<string>(undefined), look = useRef<NativeBoardModel["look"]>(undefined);
  const taking = useRef<{ name: string; type: string; size: number; at: number; parts: Uint8Array<ArrayBuffer>[] }>(undefined);
  const nameOf = useEffectEvent((id: string) => titles.get(id)), web = useEffectEvent(() => onWeb());
  const at = () => `${ctl.camera.x},${ctl.camera.y},${ctl.camera.zoom}`;

  useEffect(() => {
    const files = (ref: string) => assets()?.resolveFileUrl(ref);
    let theme: BoardTheme | undefined, raw: BoardTheme | undefined, failed = 0, failedAt = 0, due = false, alive = true, checked = session.version;
    // Am Ort des Boards gelesen: Am Telefon haben die Tokens dort andere Werte als an der ganzen Seite.
    const read = () => { raw = readBoardTheme(place.current ?? document.body); theme = namedTheme(raw); shellFonts(); };
    // Gefragt wird nach jeder Datei des Boards, nicht nur nach sichtbaren: Keine darf eine andere verdrängen.
    const texts = new BoardTextCache(files, () => feed.current?.later(), Number.MAX_SAFE_INTEGER);
    const made = new BoardFeed(ctl, {
      page: pageID, theme: () => { if (!theme) read(); return theme!; }, inks: () => { if (!raw) read(); return { colors: hexes(boardInks(raw!)), dark: raw!.dark }; },
      words: { text: texts.get, title: (id) => nameOf(id) },
      // Die Hülle hat den Anschluss verloren (neu geladen, weggeräumt): noch einmal von vorn. Kennt sie Boards gar nicht, zeigt es das Web.
      send: (patch: BoardPatch) => sendPart("objects", patch, () => { if (!alive || feed.current !== made || !made.runs(patch)) return; /* Ging es dazwischen gut, zählt es von vorn. */ if (Date.now() - failedAt > 10_000) failed = 0; failedAt = Date.now(); if (++failed > 2) web(); else if (patch.first) window.setTimeout(() => alive && made.start(), 200); else made.start(); }),
    });
    feed.current = made;
    pdf.current = new BoardPdfCache(files, () => undefined);
    made.start();
    const later = () => {
      made.later();
      if (due) return;
      due = true;
      queueMicrotask(() => {
        due = false;
        if (!alive) return;
        // Inzwischen liegt etwas da, das nur das Web zeigen kann.
        if (checked !== session.version) { checked = session.version; if (!boardFits(store, pageID, session)) { web(); return; } }
        if (seen.current !== undefined && seen.current !== at() && !ctl.busy) { seen.current = at(); look.current = { ...ctl.camera, rev: (look.current?.rev ?? 0) + 1 }; }
        draw((n) => n + 1);
      });
    };
    const off = ctl.subscribe(later), offLook = watchAppearance(() => { theme = raw = undefined; made.start(); });
    // Ein umbenannter Seitentitel steht gleich auf seiner Karte, auch ohne eigenen Record auf dem Board.
    return () => { alive = false; off(); offLook(); made.stop(); texts.destroy(); pdf.current?.destroy(); feed.current = undefined; };
  }, [ctl, session, store, pageID]);
  useEffect(() => { feed.current?.later(); }, [titles]);

  if (edits.current.of !== ctl.editing && edits.current.of) ended.current.set(edits.current.key, edits.current.of);
  if (edits.current.of !== ctl.editing) edits.current = { of: ctl.editing, key: edits.current.key + 1 };
  if (picks.current.of !== ctl.selection) picks.current = { of: ctl.selection, key: picks.current.key + 1 };
  /** Gilt ein Befehl noch der Auswahl, zu der er dastand? */
  const meant = (key?: number) => key === undefined || (key === picks.current.key && picks.current.of === ctl.selection);
  const edit = editOf(ctl, edits.current.key), locked = session.readOnly, size = ctl.selection.size;
  const drawing = ctl.tool === "pen" || ctl.tool === "highlighter", now = presetOf(ctl), marker = ctl.tool === "highlighter";
  const slides = ctl.slides(), slide = ctl.presenting === undefined ? undefined : slides[ctl.presenting], files = assets();
  const only = size === 1 ? session.get([...ctl.selection][0]!) : undefined;
  const save = (next: InkPreset[]) => { setPresets(next); storePresets(next); };

  const actions: (NativeAction & { run: (choice?: string) => unknown })[] = [
    ...(!locked && only && ["note", "shape", "text", "frame", "connector"].includes(only.kind) ? [{ id: "text", label: only.kind === "connector" ? "Edit label" : "Edit text", symbol: "character.textbox", run: () => { ctl.startEdit(only.id); ctl.refresh(); } }] : []),
    ...(only?.kind === "page" && only.ref ? [{ id: "open", label: "Open page", symbol: "doc.text", run: () => ctl.keyDown({ key: "Enter" }) }] : []),
    ...(only && isShape(only) && (only.kind === "file" || only.kind === "image") ? [{ id: "save", label: "Save file", symbol: "square.and.arrow.down", run: () => saveBoardFile(only, (ref) => assets()?.resolveFileUrl(ref) ?? Promise.reject(new Error("no file store"))) }] : []),
    ...(locked ? [] : [
      ...(ctl.selectionLineShape === null ? [] : [{ id: "line", label: "Line", symbol: "arrow.up.right", choices: LINE_SHAPES.map(([id, label]) => ({ id, label, ...(ctl.selectionLineShape === id ? { on: true as const } : {}) })), run: (shape?: string) => ctl.setLineShape(shape as "curved") }]),
      ...boardSelectionActions(ctl, { store, pageID, pickPage, titleOf: (id) => titles.get(id), stepPage, onRead: handwriting && ((ink) => void readOnBoard(handwriting, () => renderInkPicture(ctl.strokesOf(ink)), (text) => ctl.convertToText(ink, text))) }).map(({ id, label, run }) => ({ id, label, symbol: DO_SYMBOLS[id], run })),
      { id: "duplicate", label: "Duplicate", symbol: "plus.square.on.square", run: () => ctl.duplicateSelection() },
      { id: "front", label: "Bring to front", symbol: "arrow.up", run: () => ctl.reorder("front") },
      { id: "back", label: "Send to back", symbol: "arrow.down", run: () => ctl.reorder("back") },
      { id: "lock", label: ctl.selectionLocked ? "Unlock" : "Lock in place", symbol: "lock", run: () => ctl.setLocked(!ctl.selectionLocked) },
      { id: "delete", label: "Delete", symbol: "trash", danger: true as const, run: () => ctl.deleteSelection() },
    ]),
  ];
  const colorsOf = (row: ColorRow) => (row === "stroke" ? STROKE_COLORS : row === "fill" ? FILL_COLORS : highlightPalette());

  useNativePart("board", {
    page: pageID, title, count: session.objects.length, tool: ctl.tool, ...(locked ? { readOnly: true as const } : {}),
    ...(session.objects.length === 0 && !ctl.editing ? { empty: { title: "Nothing on this board yet", text: locked ? "This board is read only." : "Draw with a finger or a pen, or add a sticky note." } } : {}),
    ...(locked ? {} : {
      tools: BOARD_TOOLS.map((t) => ({ id: t.id, label: t.label, symbol: SYMBOLS[t.id], kind: KINDS[t.id], ...(t.group ? { group: true as const } : {}) })),
      adds: [{ id: "page" as const, label: "Page", symbol: "doc.badge.plus" }, ...(files ? [{ id: "file" as const, label: "Image or file", symbol: "photo" }] : [])],
    }),
    ...(drawing && !locked ? { pen: {
      color: now.color, ink: inkOf(marker ? "highlight" : "stroke", now.color), width: now.width,
      colors: (marker ? highlightPalette() : PEN_COLORS).map((c) => ({ id: c, label: COLOR_NAMES[c] ?? c, ink: inkOf(marker ? "highlight" : "stroke", c), ...(now.color === c ? { on: true as const } : {}) })),
      widths: WIDTH_NAMES.map((label, id) => ({ id, label, size: (marker ? HIGHLIGHT_WIDTHS : PEN_WIDTHS)[id] ?? 2.6 })),
      saved: presets.map((s) => ({ id: presetID(s), label: `${COLOR_NAMES[s.color] ?? s.color} ${s.tool}, ${(WIDTH_NAMES[s.width] ?? "Medium").toLowerCase()}`, ink: inkOf(s.tool === "pen" ? "stroke" : "highlight", s.color), width: s.width, ...(s.tool === "highlighter" ? { marker: true as const } : {}), ...(samePreset(s, now) ? { on: true as const } : {}) })),
      ...(presets.length < PRESETS_MAX && !presets.some((s) => samePreset(s, now)) ? { saves: true as const } : {}), ...(marker ? {} : { snap: ctl.snapShapes }),
    } } : {}),
    ...(size && !ctl.editing && ctl.presenting === undefined && (ctl.tool === "select" || locked) ? { chosen: {
      key: picks.current.key, title: size === 1 ? "1 object" : `${size} objects`,
      rows: locked ? [] : ctl.colorRows().map((row) => ({ id: row, label: ROW_LABEL[row], colors: colorsOf(row).map((c) => ({ id: c, label: COLOR_NAMES[c] ?? c, ink: inkOf(row, c), ...(ctl.selectionColor(row) === c ? { on: true as const } : {}) })) })),
      actions: actions.map(({ run: _, ...a }) => a),
    } } : {}),
    ...(!locked && session.canUndo ? { undo: true as const } : {}), ...(!locked && session.canRedo ? { redo: true as const } : {}),
    ...(slides.length ? { slides: slides.length } : {}), ...(ctl.presenting === undefined ? {} : { present: { at: ctl.presenting + 1, of: slides.length, title: slide?.text ?? "Frame", ...(slide ? { box: [slide.x, slide.y, slide.w, slide.h] } : {}) } }),
    ...(edit ? { edit } : {}), ...(look.current ? { look: look.current } : {}), ...(busy ? { busy } : {}),
  }, {
    // Die Hülle sagt, welchen Ausschnitt sie zeigt. Beim ersten Mal zählt nur die Größe: Den Anfang bestimmt der Controller.
    // `start`: Die Hülle hat den Anfang noch nicht, auch wenn er schon einmal hinausging.
    camera: (cam: BoardCam, start?: boolean) => {
      if (start || seen.current === undefined) { ctl.setViewport({ w: cam[3], h: cam[4] }); seen.current = ""; ctl.refresh(); return; }
      hand.see(cam);
      if (ctl.presenting === undefined) seen.current = at();
    },
    fit: () => { ctl.fit(); ctl.refresh(); },
    // `null`: jetzt nicht (gesperrt, oder es lässt sich gerade nichts speichern), die Hülle behält ihn und fragt wieder. `undone`: Er lag da und wurde zurückgenommen.
    stroke: (s: BoardStroke) => {
      if (s.page !== pageID) return null;
      const saved = hand.stroke(s);
      if (saved === null) return null;
      feed.current?.flush();
      if (!saved) return session.readOnly ? null : false;
      return session.byID.has(s.id) || "undone";
    },
    shape: (points: number[]) => hand.shape(points),
    touch: (phase: string, points: number[], cam: BoardCam, grab: boolean) => { if (phase === "down") seen.current = `${cam[0]},${cam[1]},${cam[2]}`; hand.touch(phase, points, cam, grab); feed.current?.flush(); return true; },
    tap: (x: number, y: number, cam: BoardCam, again: boolean) => { if (ctl.presenting === undefined) seen.current = `${cam[0]},${cam[1]},${cam[2]}`; const did = hand.tap(x, y, cam, again); feed.current?.flush(); return did; },
    pick: (id: string) => { const did = hand.pick(id); feed.current?.flush(); return did; },
    tool: (id: string) => { const tool = BOARD_TOOLS.find((t) => t.id === id)?.id; if (tool && !(locked && isEditTool(tool))) ctl.setTool(tool); },
    ink: (patch: { color?: string; width?: number }) => ctl.setInkStyle(patch),
    // Ob der Stift gewählt oder vergessen wird, sagt die Hülle: So stand es beim Tipp da.
    saved: (id: string, forget: boolean) => { const s = presets.find((q) => presetID(q) === id); if (!s) return; if (forget) save(presets.filter((q) => !samePreset(q, s))); else ctl.useInk(s); },
    save: () => { const s = presetOf(ctl); if (presets.length < PRESETS_MAX && !presets.some((q) => samePreset(q, s))) save([...presets, s]); },
    snap: () => { ctl.snapShapes = !ctl.snapShapes; ctl.refresh(); },
    color: (row: ColorRow, c: string, key?: number) => { if (meant(key)) ctl.setColor(row, c); },
    action: (id: string, choice?: string, key?: number) => { if (!meant(key)) return; hand.leave(); actions.find((a) => a.id === id)?.run(choice || undefined); },
    // Was im Textfeld steht, gilt, bevor etwas anderes geschieht.
    clear: (key?: number) => { if (meant(key)) ctl.clearSelection(); }, all: () => ctl.selectAll(), undo: () => { hand.leave(); ctl.undo(); }, redo: () => { hand.leave(); ctl.redo(); },
    present: (on: boolean) => { hand.leave(); ctl.present(on ? 0 : undefined); },
    // Ein Feld, das es nicht mehr gibt, hat auch keinen Text mehr abzugeben.
    write: (key: number, text: string, height: number, next: boolean) => {
      if (key !== edits.current.key || !ctl.editing || edits.current.of !== ctl.editing) return false;
      hand.write(text, height, next);
      return true;
    },
    // Jeder Tastendruck: Wer mitten im Wort zurückgeht, verliert nichts.
    draft: (key: number, text: string, height: number) => { if (key === edits.current.key && edits.current.of === ctl.editing) hand.type(text, height); },
    rest: (key: number, text: string, height: number) => { const of = key === edits.current.key ? edits.current.of : ended.current.get(key); if (of) hand.rest(of, text, height); return !!of; },
    page: () => { if (!locked) void pickPage().then((id) => { if (id && id !== pageID && !session.readOnly) ctl.addPage(id, titles.get(id) ?? "", undefined, false); }); },
    image: async (source: string) => {
      if (!source.startsWith(PDF_SOURCE)) return picture(source);
      const [, page, ref] = /^(\d+):(.*)$/.exec(source.slice(PDF_SOURCE.length)) ?? [];
      return page && ref ? await pdf.current?.picture(ref, Number(page)) ?? null : null;
    },
    // Eine gewählte Datei, Stück für Stück wie in pageThings.ts; die erste Frage kommt ohne Inhalt.
    // `page`: für dieses Board. Liegt inzwischen ein anderes offen, landet darauf nichts Fremdes.
    take: async (name: string, type: string, total: number, from: number, data: string, page?: string) => {
      const again = { say: `“${name}” couldn’t be added. Try again.` };
      if (page !== undefined && page !== pageID) return again;
      if (locked || !files) return { say: "This board is read only." };
      if (!data && from === 0) {
        taking.current = undefined;
        if (total <= 0) return { say: `“${name}” is empty.` };
        if (total > TAKE_MAX) return { say: `“${name}” is larger than 100 MB. Files of that size can’t be stored.` };
        taking.current = { name, type, size: total, at: 0, parts: [] };
        return {};
      }
      const t = taking.current;
      if (!t || t.name !== name || t.at !== from) return again;
      const part = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
      // Mehr als angekündigt: Die Datei hat sich beim Lesen geändert.
      if (t.at + part.length > t.size) { taking.current = undefined; return again; }
      t.parts.push(part);
      t.at += part.length;
      if (t.at < t.size) return {};
      taking.current = undefined;
      setBusy((n) => n + 1);
      try {
        const done = await readBoardFiles([new File(t.parts, t.name, { type: t.type })], (f) => files.uploadFile(f));
        return done.length && ctl.addFiles(done).length ? { done: true } : again;
      } finally { setBusy((n) => n - 1); }
    },
  }, onWeb);
  return null;
}
