// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Whiteboard in der iPhone-App (BoardField.swift): was auf der Fläche liegt, geht als Stücke hinüber, was der Finger tut,
// kommt als Absicht zurück. Modell, Regeln, Rückgängig und Speichern bleiben Sitzung und Controller des Editors; hier wird
// nur übersetzt. Ein Stück nennt, was sich geändert hat (`set`, `gone`), nie das ganze Board. Verschobenes kommt ohne seine
// Zeichenschritte, die hat die Hülle schon.
import { isBoardObjectBlock, isConnector, isShape, recognizeShape, type Camera, type WBObject, type WBShape, type WorkspaceStore } from "@based/core";
import { BoardController, boardTextHeight, connectorOps, describeObject, EDIT_TYPE, farOf, isEmbed, shapeOps, SNAP_HOLD_MS, type BoardFar, type BoardOp, type BoardSession, type BoardTheme, type BoardTool, type BoardWords, type InkPreset } from "@based/editor";

export interface BoardItem {
  id: string; z: string; /** Linke obere Ecke und Größe, Welt-px. */ at: [number, number]; size: [number, number]; rot?: number;
  /** Für VoiceOver. */ label: string; far?: BoardFar; /** Fehlt: unverändert. */ ops?: BoardOp[]; /** Verbindungen liegen nicht unter dem Finger, bevor man sie trifft. */ line?: true;
}
/** Was über den Objekten liegt: Auswahl, Aufziehen, Verbindung in Arbeit. Rechtecke als x y w h. */
export interface BoardOver { selection?: number[]; handles?: true; marquee?: number[]; link?: { from: number[]; to: number[]; target?: number[] } }
export interface BoardPatch {
  page: string; feed: string; rev: number; /** Ein neuer Anfang: Was die Hülle hatte, gilt nicht mehr. */ first?: true; /** Es kommt noch etwas, bevor das Board vollständig ist. */ more?: true;
  set: BoardItem[]; gone: string[]; over: BoardOver;
  /** Nur im ersten Stück und wenn es sich ändert. */ inks?: Record<string, string>; dark?: boolean; background?: string;
}
export interface BoardFeedHost {
  page: string; send(patch: BoardPatch): void;
  theme(): BoardTheme; words: BoardWords; inks(): { colors: Record<string, string>; dark: boolean };
}
/** Kamera der Hülle: Weltpunkt links oben und Zoom, dazu die freie Fläche in Bildschirm-px. */
export type BoardCam = [x: number, y: number, zoom: number, w: number, h: number];

/** So viele Objekte gehen höchstens in ein Stück: die Brücke bleibt frei für den Finger. */
const PIECE = 400;
let feeds = 0;
const rect = (r: { x: number; y: number; w: number; h: number }) => [r.x, r.y, r.w, r.h];

/** Zeichnet das Web dieses Board selbst? Lebende Inhalte (ganze Seiten, HTML, Video, Audio) kann nur es zeigen, und Unlesbares darf nicht still fehlen. */
export function boardFits(store: WorkspaceStore, pageID: string, session: Pick<BoardSession, "objects" | "byID">): boolean {
  if (session.objects.some(isEmbed)) return false;
  return store.children("b:" + pageID).every((id) => { const b = store.blocks.get(id); return !b || b.trashedAt !== undefined || !isBoardObjectBlock(b) || session.byID.has(id); });
}

interface Held { o: WBObject; a?: WBObject | undefined; b?: WBObject | undefined; extra: string }
const sameLook = (a: WBShape, b: WBShape) => a.kind === b.kind && a.w === b.w && a.h === b.h && a.text === b.text && a.ref === b.ref && a.ink === b.ink && (a.style === b.style || JSON.stringify(a.style) === JSON.stringify(b.style));

export class BoardFeed {
  private feed = "";
  private rev = 0;
  private held = new Map<string, Held>();
  private over = "";
  private background = "";
  private due = false;
  private dead = false;
  constructor(private readonly ctl: BoardController, private readonly host: BoardFeedHost) {}

  /** Von vorn, auch wenn sich die Farben geändert haben: Name und Deckkraft stecken in den Schritten. */
  start() {
    this.feed = `${Date.now().toString(36)}-${++feeds}`;
    this.rev = 0;
    this.held.clear();
    this.over = this.background = "";
    this.flush(true);
  }
  stop() { this.dead = true; }
  /** Gehört dieses Stück noch dazu? Lehnt die Hülle eines ab, lehnt sie auch alle danach ab: Neu begonnen wird nur einmal. */
  runs(patch: BoardPatch): boolean { return !this.dead && patch.feed === this.feed; }
  /** Bald: Mehrere Änderungen desselben Augenblicks gehen zusammen. */
  later() {
    if (this.due || !this.feed) return;
    this.due = true;
    queueMicrotask(() => { this.due = false; this.flush(); });
  }

  flush(first = false) {
    if (this.dead || !this.feed) return;
    const scene = this.ctl.scene(), theme = this.host.theme(), set: BoardItem[] = [], gone: string[] = [];
    for (const o of scene.byID.values()) {
      if (scene.erasing?.has(o.id)) continue;
      const old = this.held.get(o.id), extra = this.extra(o, scene.editing === o.id);
      const a = isConnector(o) ? scene.byID.get(o.from.id) : undefined, b = isConnector(o) ? scene.byID.get(o.to.id) : undefined;
      if (old && old.o === o && old.extra === extra && old.a === a && old.b === b) continue;
      const item = this.item(o, scene.byID, theme, scene.editing === o.id, old?.extra === extra && isShape(o) && isShape(old.o) && sameLook(old.o, o));
      if (!item) continue;
      this.held.set(o.id, { o, a, b, extra });
      set.push(item);
    }
    for (const [id, old] of this.held) {
      const c = old.o, now = scene.byID.get(id);
      // Einer Verbindung kann auch nur ein Ende fehlen.
      if (now && !scene.erasing?.has(id) && !(isConnector(c) && !(scene.byID.has(c.from.id) && scene.byID.has(c.to.id)))) continue;
      gone.push(id);
      this.held.delete(id);
    }
    const over = this.overlay(scene), overText = JSON.stringify(over), turned = overText !== this.over, ground = scene.background !== this.background;
    if (!first && !set.length && !gone.length && !turned && !ground) return;
    this.over = overText;
    this.background = scene.background;
    const inks = first ? this.host.inks() : undefined;
    for (let i = 0; i === 0 || i < set.length; i += PIECE) {
      const last = i + PIECE >= set.length;
      this.host.send({
        page: this.host.page, feed: this.feed, rev: ++this.rev, ...(first && i === 0 ? { first: true as const, inks: inks!.colors, dark: inks!.dark } : {}), ...(last ? {} : { more: true as const }),
        set: set.slice(i, i + PIECE), gone: i === 0 ? gone : [], over, ...(ground && i === 0 ? { background: scene.background } : {}),
      });
    }
  }

  /** Was außer dem Objekt selbst sein Bild bestimmt. */
  private extra(o: WBObject, editing: boolean): string {
    if (editing) return "editing";
    if (o.kind === "page" && o.ref) return this.host.words.title?.(o.ref) ?? "";
    if (o.kind === "file" && o.style?.view === "text" && o.ref) return this.host.words.text?.(o.ref, String(o.style.name ?? "")) ? "read" : "";
    return "";
  }

  private item(o: WBObject, byID: ReadonlyMap<string, WBObject>, theme: BoardTheme, editing: boolean, moved: boolean): BoardItem | undefined {
    if (isConnector(o)) {
      const line = connectorOps(o, byID, theme, editing);
      return line && { id: o.id, z: o.z, ...line, label: describeObject(o), line: true };
    }
    const far = farOf(o, theme), title = o.kind === "page" && o.ref ? this.host.words.title?.(o.ref) : undefined;
    return {
      id: o.id, z: o.z, at: [o.x, o.y], size: [o.w, o.h], ...(o.rot ? { rot: o.rot } : {}), label: title ? `Page: ${title}` : describeObject(o), ...(far ? { far } : {}),
      ...(moved ? {} : { ops: shapeOps(o, theme, this.host.words, editing) }),
    };
  }

  private overlay(scene: ReturnType<BoardController["scene"]>): BoardOver {
    const c = scene.connecting;
    return {
      ...(scene.selectionBounds ? { selection: rect(scene.selectionBounds) } : {}), ...(scene.handles ? { handles: true as const } : {}), ...(scene.marquee ? { marquee: rect(scene.marquee) } : {}),
      ...(c ? { link: { from: rect(c.from), to: [c.to.x, c.to.y], ...(c.target ? { target: rect(c.target) } : {}) } } : {}),
    };
  }
}

/** Ein fertiger Strich der Hülle: Weltpunkte als x y Druck. `id` vergibt sie, damit ein wiederholter Strich nicht zweimal daliegt. */
export interface BoardStroke { id: string; /** Für dieses Board. Liegt inzwischen ein anderes offen, behält ihn die Hülle. */ page: string; tool: "pen" | "highlighter"; color: string; width: number; zoom: number; points: number[]; /** Vom Pencil, mit Druck. */ pen?: boolean; /** Am Ende still gehalten. */ held?: boolean }
export type BoardTap = "empty" | "chosen" | "edit" | "open" | "done";
/** Was hier schon lag, auch wenn es inzwischen rückgängig gemacht ist: Die Hülle fragt nach einem Neuladen noch einmal nach. */
const known = new Set<string>();
/** So weit daneben trifft ein Finger noch. */
const REACH = 12;

type BoardEdit = NonNullable<BoardController["editing"]>;
/** Text, den noch niemand übernommen hat, mit dem Feld, in dem er stand. */
export interface BoardDraft { of: BoardEdit; text: string; height: number; /** Nur ein Nachzügler von etwas, das schon übernommen war: Ist sein Objekt weg, bleibt es weg. */ after?: true }
/** Wo Texte liegen, die noch niemand übernommen hat, auch der im offenen Feld: Sie überdauern Seite und App. */
export interface BoardDrafts { read(): BoardDraft[]; write(drafts: BoardDraft[]): void }
const trimmed = (text: string) => text.replace(/\s+$/, "");

/** Führt aus, was der Finger meint, über dieselben Wege wie Maus und Stift im Browser. */
export class BoardHand {
  private next: string | undefined;
  private at: number | undefined;
  private lastTap = 0;
  private opened = false;
  private draft: BoardDraft | undefined;
  /** Ihr Feld ist zu, ohne dass jemand sie übernahm. */
  private waiting: BoardDraft[] = [];
  private readonly drafts: BoardDrafts | undefined;
  private saving = false;
  /** Was aus einem Feld wurde: Die Hülle kann noch Buchstaben nachreichen (`rest`). */
  private readonly written = new WeakMap<BoardEdit, { id: string | undefined; text: string }>();
  readonly ctl: BoardController;

  constructor(readonly session: BoardSession, options: { camera?: Camera | undefined; drafts?: BoardDrafts | undefined; taskAt: (o: WBShape, world: { x: number; y: number }) => number | undefined; onOpenPage(id: string): void; onOpenFile(o: WBShape): void }) {
    this.ctl = new BoardController(session, {
      camera: options.camera, taskAt: options.taskAt, now: () => this.at ?? Date.now(),
      newID: () => { const id = this.next ?? globalThis.crypto.randomUUID().toLowerCase(); this.next = undefined; return id; },
      onOpenPage: (id) => { this.opened = true; options.onOpenPage(id); }, onOpenFile: (o) => { this.opened = true; options.onOpenFile(o); },
    });
    this.drafts = options.drafts;
    this.waiting = this.drafts?.read() ?? [];
    this.ctl.subscribe(() => {
      this.rescue();
      // Ohne Leiste käme niemand mehr vom Lasso oder der Hand weg, und ein Tipp wählte nichts.
      if (session.readOnly && this.ctl.tool !== "select") this.ctl.setTool("select");
    });
    // Beim letzten Mal war das Board noch gesperrt, als es zuging.
    this.rescue();
  }

  /** Das Feld ging zu, ohne dass jemand den Text übernahm (Präsentieren, eine Sperre): Er kommt nach, sobald es geht. */
  private rescue() {
    const { draft, ctl, session } = this;
    if (this.saving) return;
    if (draft && draft.of !== ctl.editing) { this.draft = undefined; this.wait(draft); }
    if (session.readOnly || !this.waiting.length) return;
    const all = this.waiting, open = ctl.editing, chosen = ctl.selection;
    this.waiting = [];
    this.saving = true;
    try {
      for (const late of all) {
        const { of, text, height } = late, o = of.id === undefined ? undefined : session.get(of.id);
        // Hat jemand anderes das Objekt gelöscht, während hier geschrieben wurde, wird es ein eigener Text.
        if (of.id !== undefined && !o && late.after) continue;
        const now = o && ((isConnector(o) ? o.label : o.text) ?? "");
        // Steht dort inzwischen etwas anderes, überschreibt es niemand: Der Text kommt daneben.
        ctl.editing = of.id !== undefined && !o ? { id: undefined, kind: "text", rect: of.rect, text: "", n: of.n } : now === undefined || trimmed(now) === trimmed(of.text) ? of : { id: undefined, kind: "text", rect: { ...of.rect, y: of.rect.y + of.rect.h + 16 }, text: "", n: of.n };
        this.commit(of, text, height);
      }
      // Was gerade geschrieben wird, bleibt offen.
      if (open) { ctl.editing = open; ctl.selection = chosen; }
    } finally { this.saving = false; }
    this.store();
    if (open) ctl.refresh();
  }
  /** iOS beendet die App im Hintergrund, ohne zu fragen: Auch der Text im offenen Feld liegt dann schon auf dem Gerät. */
  private store() {
    const { draft } = this;
    this.drafts?.write(draft && trimmed(draft.text) !== trimmed(draft.of.text) ? [...this.waiting, draft] : this.waiting);
  }
  private wait(draft: BoardDraft) {
    if (trimmed(draft.text) === trimmed(draft.of.text)) return;
    this.waiting = [...this.waiting.filter((d) => d.of !== draft.of), draft];
    this.store();
  }
  /** Übernimmt, was im offenen Feld stand. */
  private commit(of: BoardEdit, text: string, height: number, next = false) {
    const { ctl } = this, e = ctl.editing, id = ctl.commitEdit(text, { height: (e?.kind === "text" ? boardTextHeight(trimmed(text), e.rect.w) : undefined) ?? height, next });
    const known = this.written.get(of);
    if (known) Object.assign(known, { id, text }); else this.written.set(of, { id, text });
  }

  see(cam: BoardCam) {
    const [x, y, zoom, w, h] = cam;
    this.ctl.setViewport({ w, h });
    if (this.ctl.presenting === undefined) this.ctl.showCamera({ x, y, zoom });
  }

  /** `true`: er liegt auf dem Board. `false`: Das Board nimmt gerade nichts an. `null`: Er wartet, bis die Präsentation vorbei ist. */
  stroke(s: BoardStroke): boolean | null {
    const { ctl, session } = this;
    if (known.has(s.id) || session.byID.has(s.id)) return true;
    if (session.readOnly || s.points.length < 3) return false;
    if (ctl.presenting !== undefined) return null;
    const { camera, tool, pen, highlighter } = ctl;
    this.at = Date.now();
    this.next = s.id;
    try {
      ctl.showCamera({ x: 0, y: 0, zoom: s.zoom });
      ctl.useInk({ tool: s.tool, color: s.color, width: s.width });
      const point = (i: number) => ({ x: s.points[i]! * s.zoom, y: s.points[i + 1]! * s.zoom, ...(s.pen ? { pressure: s.points[i + 2]! } : {}) });
      ctl.pointerDown(point(0));
      for (let i = 3; i + 2 < s.points.length; i += 3) ctl.pointerMove(point(i));
      if (s.held) this.at += SNAP_HOLD_MS;
      ctl.pointerUp(point(s.points.length - 3));
    } finally {
      this.at = this.next = undefined;
      // Der Finger kann schon weiter sein: Werkzeug, Stift und Ausschnitt stehen, wie sie vorher standen.
      ctl.pen = pen;
      ctl.highlighter = highlighter;
      ctl.setTool(tool);
      ctl.showCamera(camera);
    }
    if (!session.byID.has(s.id)) return false;
    known.add(s.id);
    return true;
  }

  /** Zu welcher Form ein still gehaltener Strich würde. */
  shape(points: number[]): { kind: string; at: number[] } | null {
    if (!this.ctl.snapShapes) return null;
    const all = Array.from({ length: Math.floor(points.length / 3) }, (_, i) => ({ x: points[i * 3]!, y: points[i * 3 + 1]! })), found = recognizeShape(all);
    if (!found) return null;
    const from = all[0]!, to = all.at(-1)!;
    return { kind: found.kind, at: found.kind === "line" ? [from.x, from.y, to.x, to.y] : rect(found.bounds) };
  }

  /** Ein Finger, der zieht: Auswahl, Größe, Lasso, Radierer, neue Objekte, Verbindungen. `points` in Bildschirm-px, x y hintereinander. */
  touch(phase: string, points: number[], cam: BoardCam, grab: boolean): void {
    const { ctl } = this;
    if (phase === "cancel") { ctl.cancel(); return; }
    if (phase === "down") this.see(cam);
    const last = points.length - 2;
    if (last < 0) return;
    if (phase === "down") ctl.pointerDown({ x: points[0]!, y: points[1]!, ...(grab ? { grab: true } : {}) });
    for (let i = phase === "down" ? 2 : 0; i <= last; i += 2) ctl.pointerMove({ x: points[i]!, y: points[i + 1]! });
    if (phase === "up") ctl.pointerUp({ x: points[last]!, y: points[last + 1]! });
  }

  /** Was im Textfeld der Hülle steht, noch nicht übernommen. */
  type(text: string, height: number) { this.draft = this.ctl.editing && { of: this.ctl.editing, text, height }; this.store(); }
  /** Übernimmt den Text. `next`: gleich der nächste Zettel daneben. */
  write(text: string, height: number, next = false) {
    const of = this.ctl.editing;
    this.draft = undefined;
    if (of) this.commit(of, text, height, next);
    this.store();
  }
  /** Das Board geht zu, auch mitten im Schreiben: Was dasteht, gilt. Nimmt es nichts an, wartet es auf dem Gerät. */
  leave() { if (this.draft && this.draft.of === this.ctl.editing && !this.session.readOnly) this.write(this.draft.text, this.draft.height); else this.rescue(); }
  /** Das Feld in der Hülle ging zu, und darin stand mehr, als hier ankam. */
  rest(of: BoardEdit, text: string, height: number) {
    if (of === this.ctl.editing) { this.type(text, height); return; }
    const done = this.written.get(of);
    if (done && trimmed(done.text) === trimmed(text)) return;
    // Ein geleerter Text ging als Objekt weg: Was danach noch kam, wird ein neuer.
    const now = done ? { ...of, id: of.kind === "text" && !trimmed(done.text) ? undefined : done.id, text: done.text } : of;
    if (done) this.written.set(now, done);
    this.wait({ of: now, text, height, ...(done ? { after: true as const } : {}) });
    this.rescue();
  }

  /** VoiceOver meint ein Objekt und keine Stelle: In seiner Mitte kann ein anderes darüber liegen. */
  pick(id: string): BoardTap {
    const { ctl } = this;
    if (ctl.presenting !== undefined || !this.session.byID.has(id)) return "empty";
    ctl.clearSelection();
    ctl.selection = new Set([id]);
    ctl.refresh();
    return "chosen";
  }

  /** `again`: der zweite Tipp eines Doppeltipps. Ob es einer ist, weiß die Hülle; hier zählt nur die Stelle. */
  tap(x: number, y: number, cam: BoardCam, again: boolean): BoardTap {
    const { ctl } = this;
    if (ctl.presenting !== undefined) { ctl.pointerDown({ x, y }); return "done"; }
    this.see(cam);
    this.opened = false;
    if (again && ctl.tool === "select" && ctl.selection.size === 0) return "empty";
    const now = Date.now();
    this.at = again ? this.lastTap + 1 : now;
    this.lastTap = now;
    const before = ctl.session.version;
    try {
      ctl.pointerDown({ x, y, reach: REACH });
      ctl.pointerUp({ x, y });
    } finally { this.at = undefined; }
    if (ctl.editing) return "edit";
    if (this.opened) return "open";
    if (ctl.session.version !== before) return "done";
    return ctl.selection.size ? "chosen" : "empty";
  }
}

/** Was die Hülle für ein Textfeld wissen muss. `key` wechselt mit jedem Feld: Eine späte Antwort trifft nie ein anderes. */
export function editOf(ctl: BoardController, key: number) {
  const e = ctl.editing;
  if (!e) return undefined;
  const type = EDIT_TYPE[e.kind], o = e.id ? ctl.session.get(e.id) : undefined;
  const ink = o && (o.kind === "shape" || o.kind === "text") && o.style?.color ? `pen.${String(o.style.color)}` : "ink";
  return { key, kind: e.kind, at: rect(e.rect), text: e.text, ...type, ink, ...(e.kind === "shape" || e.kind === "connector" ? { center: true as const } : {}), ...(e.kind === "frame" || e.kind === "connector" ? { single: true as const } : {}), ...(e.kind === "note" ? { next: true as const } : {}) };
}

export const presetOf = (ctl: BoardController): InkPreset => { const tool = ctl.tool === "highlighter" ? "highlighter" : "pen"; return { tool, ...ctl[tool] }; };
export type { BoardTool };
