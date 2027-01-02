// BSD-264 (Whiteboard 2): die Board-Fläche als Ansicht. Dünn: Sitzung (session.ts) hält die Daten, der Controller
// (controller.ts) die Bedienung, render.ts zeichnet. Hier: Canvas an die Größe und Pixeldichte anpassen, Zeiger, Rad
// und Tasten weiterreichen, die schwebenden Pillen (Werkzeuge, Hinweis, Zoom, Undo) und die Minimap.
import { useEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { registerContextItems } from "@based/ui/native";
import { BasedButton, BasedIconButton } from "@based/ui/astryx";
import { boardPagesWithoutCard, continueList, insertBoardPageCards, isShape, screenToWorld, zoomLabel, type BoardRect, type Camera, type Point, type WBShape, type WorkspaceStore } from "@based/core";
import { BlockIcon, type BlockIconName } from "../blocks/icons.js";
import { BOARD_TOOLS, BoardController, FILL_COLORS, isEditTool, minimapTransform, PEN_COLORS, SNAP_HOLD_MS, STROKE_COLORS, type BoardFile, type BoardTool, type ColorRow } from "./controller.js";
import { BoardImageCache } from "./images.js";
import { BoardPdfCache } from "./pdf.js";
import { BoardTextCache } from "./texts.js";
import { EMBED_MIN_WIDTH, PREVIEW_HEADER } from "./render.js";
import { retryDelay } from "./retry.js";
import { boardTaskAt, boardTextHeight } from "./markdown.js";
import { PASTE_TEXT_MAX } from "./controller.js";
import { drawBoardObjects, drawBoardOverlay, drawLiveInk, drawMinimap, fillToken, highlightToken, penToken, readBoardTheme, type BoardTheme } from "./render.js";
import { BoardSession } from "./session.js";
import { boardCameras as cameras, COLOR_NAMES, EDIT_TYPE, fitLayers, highlightPalette, isEmbed, LINE_SHAPES, loadPresets, PRESETS_MAX, readBoardFiles, ROW_LABEL, samePreset, saveBoardFile, storePresets, WIDTH_NAMES, type InkPreset } from "./surface.js";
import { boardSelectionActions, LassoMenu, placeLassoMenu, placeReading, type BoardAsk, type StepBoardPage } from "./LassoMenu.js";
import { ReadingPanel } from "./ReadingPanel.js";
import { InkReading } from "../handwriting/reading.js";
import { renderInkPicture } from "../handwriting/picture.js";
import type { HandwritingReader } from "../handwriting/reader.js";
import "./board.css";

export interface BoardViewProps {
  /** Replik der Seite (wie beim Editor): die Board-Seite und ihre Objekte. */
  store: WorkspaceStore;
  pageID: string;
  readOnly: boolean;
  /** Dateispeicher der App (wie im Editor): Datei ablegen → Adresse; Adresse → abrufbare URL. Ohne: keine Dateien. */
  uploadFile?: (file: File) => Promise<string>;
  /** `wanted`: ob das Board die Datei noch zeigen will. Solange, wird weiter versucht, sie zu laden. */
  resolveFileUrl?: (url: string, wanted?: () => boolean) => Promise<string>;
  /** Seitenkarte öffnen (Doppelklick, Enter). */
  onOpenPage?: (pageID: string) => void;
  /** Titel aller Seiten (ID → Titel): Seitenkarten zeigen den heutigen Titel. */
  pageTitles?: ReadonlyMap<string, string>;
  /** Seite wählen wie mit ⌘K (Suche der App); `undefined`: abgebrochen. */
  pickPage?: () => Promise<string | undefined>;
  /** Eine Seite als ganze, bearbeitbare Seite auf dem Board zeigen (Editor der App). `editable`: die Karte ist gewählt. */
  renderPage?: (pageID: string, editable: boolean) => ReactNode;
  /** Die Replik der Seite offen halten, solange eine Datei unterwegs ist (wie im Editor). */
  keepOpen?: () => () => void;
  /** Meldung, wenn das Board schon nicht mehr zu sehen ist. */
  notify?: (text: string) => void;
  /** „Ask“ zur Auswahl: öffnet den Chat damit. Ohne fehlt der Eintrag. */
  onAsk?: ((ask: BoardAsk) => void) | undefined;
  /** Liest Handschrift (BSD-268). Ohne fehlt „Read handwriting“. */
  handwriting?: HandwritingReader | undefined;
  /** Kopieren mit Rückmeldung; ohne direkt in die Zwischenablage. */
  onCopy?: ((text: string) => void) | undefined;
  /** ⌘Z nach „Turn into page“ räumt auch die Seite weg (im ganzen Workspace, nicht nur in der Replik). */
  stepPage?: StepBoardPage | undefined;
  /** Board mitten in einer Seite (Elija 18.11.): gesperrter Ausschnitt und Zugriff auf die Kamera zum Sperren. */
  embed?: BoardEmbed | undefined;
  /** Die Suche „Find in page“ der App: das Board zeichnet seinen Text auf eine Fläche, im DOM steht er nicht. */
  bindFind?: ((find: BoardFind | undefined) => void) | undefined;
}

export interface BoardFind {
  /** Kennungen der Objekte mit `query`, in Leserichtung. */
  find(query: string): string[];
  show(id: string): void;
  subscribe(fn: () => void): () => void;
}

export interface BoardEmbed {
  /** Gesperrter Ausschnitt: die Fläche öffnet dort und springt beim Verlassen dorthin zurück. */
  camera?: Camera | undefined;
  /** Gesperrt und nicht betreten (keine Bedienung; die Hülle legt eine Fläche für den Doppelklick darüber). */
  frozen: boolean;
  /** Die Fläche reicht eine Abfrage ihrer aktuellen Kamera heraus (zum Sperren des Ausschnitts). */
  bindCamera?: ((read: (() => Camera) | undefined) => void) | undefined;
}

interface FileHost {
  upload: ((file: File) => Promise<string>) | undefined; resolve: ((url: string, wanted?: () => boolean) => Promise<string>) | undefined; titles?: ReadonlyMap<string, string> | undefined;
  pickPage?: (() => Promise<string | undefined>) | undefined; renderPage?: ((pageID: string, editable: boolean) => ReactNode) | undefined;
  openPage?: ((pageID: string) => void) | undefined;
  ask?: ((ask: BoardAsk) => void) | undefined; stepPage?: StepBoardPage | undefined;
  copy?: ((text: string) => void) | undefined;
  handwriting?: HandwritingReader | undefined;
  keepOpen?: (() => () => void) | undefined; notify?: ((text: string) => void) | undefined;
  /** Dateien auf ein Board legen, das gerade nicht mehr offen ist. */
  late?: (files: BoardFile[], at: Point | undefined, view: { camera: Camera; viewport: { w: number; h: number } }) => string[];
}

/** Höchstens so viel HTML wird für die Vorschau gelesen, und so viele eingebettete Vorschauen laufen gleichzeitig. */
const HTML_PREVIEW_BYTES = 2 * 1024 * 1024;
const EMBEDS_MAX = 4;
/** Vorschau ohne Netz und ohne Skripte: die Datei darf nichts nachladen und nichts ausführen. */
const HTML_GUARD = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: blob:; media-src data: blob:; style-src 'unsafe-inline'; font-src data:"><base target="_blank">`;
/** Eingebetteter Inhalt einer Vorschau-Karte (HTML, Video, Audio) – nur da, solange die Karte zu sehen ist. */
function BoardEmbed({ obj, camera, active, resolve, renderPage }: { obj: WBShape; camera: Camera; active: boolean; resolve: ((url: string) => Promise<string>) | undefined; renderPage?: ((pageID: string, editable: boolean) => ReactNode) | undefined }) {
  const view = obj.kind === "page" ? "page" : String(obj.style?.view);
  const [src, setSrc] = useState<{ url?: string; html?: string; failed?: boolean }>({});
  const ref = obj.ref;
  // Kam die Datei nicht, nach einer Weile noch einmal, solange die Karte zu sehen ist.
  const [tries, setTries] = useState(0);
  const failed = src.failed === true;
  useEffect(() => {
    if (!failed || !ref || !resolve) return;
    const t = setTimeout(() => setTries((n) => n + 1), retryDelay(tries));
    return () => clearTimeout(t);
  }, [failed, ref, resolve, tries]);
  useEffect(() => {
    let alive = true;
    if (view === "page") return;
    if (!ref || !resolve) { setSrc({ failed: true }); return; }
    void (async () => {
      try {
        const url = await resolve(ref);
        if (view !== "html") { if (alive) setSrc({ url }); return; }
        const blob = await (await fetch(url)).blob();
        const html = await blob.slice(0, HTML_PREVIEW_BYTES).text();
        if (alive) setSrc({ html: HTML_GUARD + html });
      } catch {
        if (alive) setSrc({ failed: true });
      }
    })();
    return () => { alive = false; };
  }, [ref, resolve, view, tries]);
  const style = {
    left: (obj.x - camera.x) * camera.zoom, top: (obj.y + PREVIEW_HEADER - camera.y) * camera.zoom, width: obj.w, height: Math.max(0, obj.h - PREVIEW_HEADER),
    transform: `scale(${camera.zoom})`,
  };
  const name = String(obj.style?.name ?? "File");
  return (
    <div className="wb-embed" data-view={view} data-active={active ? "" : undefined} data-testid="board-embed" style={style}>
      {view === "page" ? (obj.ref && renderPage ? renderPage(obj.ref, active) : <p className="wb-embed-note">This page can't be shown here.</p>)
        : src.failed ? <p className="wb-embed-note">This file can’t be shown right now. Trying again.</p>
        : view === "html" && src.html !== undefined ? <iframe className="wb-embed-frame" title={name} sandbox="" srcDoc={src.html} loading="lazy" referrerPolicy="no-referrer" />
          : view === "video" && src.url ? <video className="wb-embed-media" src={src.url} controls preload="metadata" playsInline aria-label={name} />
            : view === "audio" && src.url ? <audio className="wb-embed-audio" src={src.url} controls preload="metadata" aria-label={name} />
              : <p className="wb-embed-note">Loading…</p>}
    </div>
  );
}

const TOOL_ICONS: Record<BoardTool, BlockIconName> = {
  select: "boardSelect", hand: "boardHand", pen: "boardPen", highlighter: "boardHighlighter", eraser: "boardEraser", lasso: "boardLasso",
  text: "boardText", note: "boardNote", shape: "boardShape", connector: "boardConnector", frame: "boardFrame",
};
const tokenOf = (row: ColorRow, c: string) => (row === "fill" ? fillToken(c) : row === "highlight" ? highlightToken(c) : penToken(c));
/** Hinweise zum Werkzeug: jeder nur beim ersten Mal (Elija 17.11.: „nur einmal als Einleitung“). */
const HINTS_KEY = "based.board.hintsSeen";
function hintSeen(tool: string): boolean {
  try { return (JSON.parse(localStorage.getItem(HINTS_KEY) ?? "[]") as unknown[]).includes(tool); } catch { return false; }
}
function markHintSeen(tool: string) {
  try {
    const seen = new Set(JSON.parse(localStorage.getItem(HINTS_KEY) ?? "[]") as string[]);
    seen.add(tool);
    localStorage.setItem(HINTS_KEY, JSON.stringify([...seen]));
  } catch { /* ohne Speicher: dann eben wieder */ }
}
/** Text-Eingabefeld so hoch wie sein Inhalt. */
const grow = (t: HTMLTextAreaElement) => { t.style.height = "auto"; t.style.height = `${t.scrollHeight}px`; };
/** Steht die Einfügemarke in einer Listenzeile? (Dann rückt Tab ein, statt den nächsten Zettel anzulegen.) */
function listLine(t: HTMLTextAreaElement): boolean {
  const start = t.value.lastIndexOf("\n", t.selectionStart - 1) + 1;
  return /^\s*([-*+]|\d{1,9}[.)])(\s|$)/.test(t.value.slice(start));
}
/** Text im Eingabefeld ersetzen, so dass Rückgängig (⌘Z) es kennt. */
function replaceRange(t: HTMLTextAreaElement, from: number, to: number, text: string, caret?: [number, number]) {
  t.setSelectionRange(from, to);
  const done = text === "" ? from === to || document.execCommand("delete") : document.execCommand("insertText", false, text);
  if (!done) t.setRangeText(text, from, to, "end");
  if (caret) t.setSelectionRange(caret[0], caret[1]);
}
/**
 * Markdown-Tasten im Eingabefeld (Elija 18.11.): Enter setzt Listen fort (leerer Punkt beendet sie), Tab/⇧Tab rückt
 * Listenzeilen ein und aus, ⌘B/⌘I/⌘E/⌘⇧X umschließen die Auswahl mit **, *, ` bzw. ~~. `true`: erledigt.
 */
function markdownKey(e: ReactKeyboardEvent<HTMLTextAreaElement>): boolean {
  const t = e.currentTarget;
  const { selectionStart: a, selectionEnd: b, value } = t;
  const lineStart = value.lastIndexOf("\n", a - 1) + 1;
  const mod = e.metaKey || e.ctrlKey;
  if (e.key === "Enter" && !mod && !e.shiftKey && !e.altKey && a === b && !e.nativeEvent.isComposing) {
    const lineEnd = value.indexOf("\n", a) === -1 ? value.length : value.indexOf("\n", a);
    if (a !== lineEnd) return false;
    const next = continueList(value.slice(lineStart, a));
    if (!next) return false;
    if ("end" in next) replaceRange(t, lineStart, a, "");
    else replaceRange(t, a, a, `\n${next.insert}`);
    return true;
  }
  if (e.key === "Tab" && !mod && !e.altKey && listLine(t)) {
    const end = value.indexOf("\n", b) === -1 ? value.length : value.indexOf("\n", b);
    const block = value.slice(lineStart, end);
    const lines = block.split("\n");
    const changed = lines.map((l) => (e.shiftKey ? l.replace(/^( {1,2}|\t)/, "") : `  ${l}`)).join("\n");
    if (changed === block) return true;
    const first = changed.split("\n")[0]!.length - lines[0]!.length;
    replaceRange(t, lineStart, end, changed, [Math.max(lineStart, a + first), b + (changed.length - block.length)]);
    return true;
  }
  if (!mod || e.altKey) return false;
  const k = e.key.toLowerCase();
  const wrap = k === "b" && !e.shiftKey ? "**" : k === "i" && !e.shiftKey ? "*" : k === "e" && !e.shiftKey ? "`" : k === "x" && e.shiftKey ? "~~" : undefined;
  if (!wrap) return false;
  const inner = value.slice(a, b);
  // Schon umschlossen: wieder lösen.
  if (value.slice(a - wrap.length, a) === wrap && value.slice(b, b + wrap.length) === wrap) {
    replaceRange(t, a - wrap.length, b + wrap.length, inner, [a - wrap.length, b - wrap.length]);
  } else replaceRange(t, a, b, `${wrap}${inner}${wrap}`, [a + wrap.length, b + wrap.length]);
  return true;
}
/** Sobald in dieser Sitzung ein Stift benutzt wurde, verschiebt der Finger (statt zu zeichnen). */
let penSeen = false;
/** Obergrenze der Canvas-Pixel: große Bildschirme mit hoher Dichte zeichnen mit etwas weniger Auflösung statt zu ruckeln. */
const MAX_CANVAS_PIXELS = 9_000_000;
const isApple = () => typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform ?? "");
const modKey = (key: string) => (isApple() ? `⌘${key}` : `Ctrl+${key}`);

/** Safari meldet Pinch als eigene Gesten-Ereignisse (kein Strg+Rad). */
interface GestureEvent extends UIEvent { scale: number; clientX: number; clientY: number }

export function BoardView({ store, pageID, readOnly, uploadFile, resolveFileUrl, onOpenPage, pageTitles, pickPage, renderPage, keepOpen, notify, onAsk, stepPage, handwriting, onCopy, embed, bindFind }: BoardViewProps) {
  const embedCamera = useRef(embed?.camera);
  embedCamera.current = embed?.camera;
  const openPage = useRef(onOpenPage);
  openPage.current = onOpenPage;
  const [ctl, setCtl] = useState<BoardController>();
  const late: FileHost["late"] = (files, at, view) => {
    const session = new BoardSession(store, pageID);
    session.setLocked(readOnly);
    const controller = new BoardController(session, { camera: view.camera });
    try {
      controller.setViewport(view.viewport);
      return controller.addFiles(files, at);
    } finally { controller.destroy(); session.destroy(); }
  };
  const host = useRef<FileHost>({ upload: uploadFile, resolve: resolveFileUrl, titles: pageTitles, pickPage, renderPage });
  host.current = { upload: uploadFile, resolve: resolveFileUrl, titles: pageTitles, pickPage, renderPage, openPage: onOpenPage, ask: onAsk, stepPage, handwriting, copy: onCopy, keepOpen, notify, late };
  useEffect(() => {
    const session = new BoardSession(store, pageID);
    const controller = new BoardController(session, {
      camera: embedCamera.current ?? cameras.get(pageID),
      onOpenPage: (id) => openPage.current?.(id),
      taskAt: boardTaskAt,
      onOpenFile: (o) => saveBoardFile(o, host.current.resolve, (text) => controller.onNotice?.(text)),
    });
    setCtl(controller);
    return () => {
      // Nur merken, wenn die Fläche je eine Größe hatte (StrictMode räumt einmal ab, bevor es ein Layout gab).
      if (controller.laidOut) cameras.set(pageID, controller.camera);
      controller.destroy();
      session.destroy();
      setCtl(undefined);
    };
  }, [store, pageID]);
  // Seite nur lesbar (Papierkorb, gesperrt, Gast): die Sitzung nimmt dann keine Änderungen an.
  useEffect(() => { ctl?.session.setLocked(readOnly); if (!readOnly) ctl?.resumeHeld(); }, [ctl, readOnly]);
  // Gesperrter Ausschnitt: beim Verlassen (wieder gesperrt) zurück auf den Ausschnitt; Kamera zum Sperren herausreichen.
  const frozen = embed?.frozen === true;
  const lockedAt = embed?.camera;
  useEffect(() => { if (ctl && frozen && lockedAt) ctl.showCamera(lockedAt); }, [ctl, frozen, lockedAt?.x, lockedAt?.y, lockedAt?.zoom]);
  useEffect(() => {
    if (!ctl || !bindFind) return;
    // Nur Änderungen am Inhalt, nicht jede Bewegung der Kamera
    bindFind({ find: (q) => ctl.find(q, host.current.titles), show: (id) => ctl.showFound(id), subscribe: (fn) => ctl.session.subscribe(fn) });
    return () => bindFind(undefined);
  }, [ctl, bindFind]);
  const bind = embed?.bindCamera;
  useEffect(() => {
    if (!ctl || !bind) return;
    bind(() => ctl.camera);
    return () => bind(undefined);
  }, [ctl, bind]);
  // Elija 18.11.: Unterseiten, die schon vor dem Fix in der Seitenleiste angelegt wurden, beim Öffnen einmal als Karte
  // aufs Board legen (feste Karten-ID: kein Doppel, eine gelöschte Karte kommt nicht wieder). Kein eigener Undo-Schritt.
  useEffect(() => {
    if (!ctl || readOnly) return;
    const missing = boardPagesWithoutCard(store, pageID);
    if (missing.length > 0) store.transact("Board pages", (tx) => insertBoardPageCards(store, tx, pageID, missing), { undoable: false });
  }, [ctl, store, pageID, readOnly]);
  return ctl ? <BoardSurface key={pageID} store={store} ctl={ctl} host={host} pageID={pageID} titles={pageTitles} /> : <div className="wb-root" aria-busy="true" />;
}

function BoardSurface({ store, ctl, host, pageID, titles }: { store: WorkspaceStore; ctl: BoardController; host: { current: FileHost }; pageID: string; titles: ReadonlyMap<string, string> | undefined }) {
  // Seitenkarte: Suche in den Titeln (lokal, ohne Anfrage), höchstens ein paar Treffer.
  // Seite wählen wie mit ⌘K (Suche der App), dann als ganze Seite aufs Board.
  const choosePage = () => {
    const pick = host.current.pickPage;
    if (!pick || ctl.readOnly) return;
    void pick().then((id) => {
      if (id && id !== pageID) ctl.addPage(id, titles?.get(id) ?? "");
      root.current?.focus({ preventScroll: true });
    });
  };
  // Ein umbenannter Seitentitel soll auf seiner Karte gleich stimmen.
  useEffect(() => { ctl.refresh(); }, [ctl, titles]);
  const [presets, setPresets] = useState<InkPreset[]>(loadPresets);
  const savePresets = (next: InkPreset[]) => { setPresets(next); storePresets(next); };
  const picker = useRef<HTMLInputElement>(null);
  // Gleichbleibende Funktion für die eingebetteten Vorschauen (die App reicht bei jedem Zeichnen eine neue herein).
  const resolveFile = useRef((url: string) => host.current.resolve?.(url, () => !!root.current?.isConnected) ?? Promise.reject(new Error("no file store"))).current;
  const [busyFiles, setBusyFiles] = useState(0);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const [notice, setNotice] = useState<string>();
  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(undefined), 6000);
    return () => clearTimeout(t);
  }, [notice]);
  /** Ist das Board schon zu, sagt es die App. */
  const notify = (text: string) => { if (alive.current) setNotice(text); else host.current.notify?.(text); };
  useEffect(() => { ctl.onNotice = setNotice; return () => { ctl.onNotice = (text) => host.current.notify?.(text); }; }, [ctl, host]);
  /** Dateien in den Speicher legen und als Objekte ablegen (`at`: Stelle auf der Fläche in CSS-px, sonst Mitte). */
  const addFiles = async (list: readonly File[], at?: { x: number; y: number }) => {
    const upload = host.current.upload;
    if (!upload || ctl.readOnly || list.length === 0) return;
    setBusyFiles((n) => n + list.length);
    // Die Stelle gilt so, wie das Board beim Ablegen stand: bis die Datei da ist, kann man es verschoben haben.
    const place = at ? screenToWorld(ctl.camera, at) : undefined;
    // Der Weg zu diesem Board, gemerkt vor dem Warten: Danach zeigt dieselbe Ansicht vielleicht ein anderes (Astra, E13-003).
    const view = { camera: ctl.camera, viewport: ctl.viewport }, late = host.current.late, handled = ctl.handled;
    const release = host.current.keepOpen?.();
    const failed: string[] = [];
    try {
      const done = await readBoardFiles(list, upload, failed);
      // Hat inzwischen jemand weitergearbeitet, bleiben Auswahl, Werkzeug und ein offenes Textfeld unberührt.
      // Ist eine andere Seite offen, kommen die Dateien trotzdem auf dieses Board.
      const added = done.length === 0 ? [] : alive.current ? ctl.addFiles(done, place, ctl.handled !== handled || ctl.editing !== undefined) : late?.(done, place, view) ?? [];
      if (done.length > 0 && added.length === 0) notify(`The board is read only now, so ${done.length === 1 ? `“${done[0]!.name}” was` : `${done.map((f) => f.name).join(", ")} were`} not added. Unlock it and add ${done.length === 1 ? "it" : "them"} again.`);
      else if (failed.length) notify(failed.length === 1 ? `“${failed[0]}” couldn’t be added. Try again.` : `${failed.length} files couldn’t be added: ${failed.join(", ")}. Try again.`);
    } finally {
      release?.();
      setBusyFiles((n) => n - list.length);
    }
  };
  const root = useRef<HTMLDivElement>(null);
  // Give keyboard users an immediate target when a board opens (WebKit does not always tab to a new application region).
  useEffect(() => {
    const frame = requestAnimationFrame(() => root.current?.focus({ preventScroll: true }));
    return () => cancelAnimationFrame(frame);
  }, []);
  const canvas = useRef<HTMLCanvasElement>(null);
  const minimap = useRef<HTMLCanvasElement>(null);
  // Die Pillen hängen an wenigen Werten; die Fläche selbst zeichnet ohne React (requestAnimationFrame).
  const session = ctl.session;
  // Eingebettete Vorschauen (HTML, Video, Audio) sind echte Elemente über der Fläche: nur die sichtbaren, nur wenn
  // sie groß genug sind, höchstens EMBEDS_MAX. Gibt es auf dem Board keine, kostet das nichts.
  const embedCount = useRef({ version: -1, any: false });
  const visibleEmbeds = (): WBShape[] => {
    if (embedCount.current.version !== session.version) embedCount.current = { version: session.version, any: session.objects.some(isEmbed) };
    if (!embedCount.current.any || ctl.viewport.w <= 0) return [];
    const all = ctl.scene().objects.filter((o): o is WBShape => isShape(o) && isEmbed(o) && o.w * ctl.camera.zoom >= EMBED_MIN_WIDTH);
    if (all.length <= EMBEDS_MAX) return all;
    // Die gewählte Karte ist immer dabei, sonst käme man an die fünfte nie heran.
    const first = all.filter((o) => ctl.selection.has(o.id)), rest = all.filter((o) => !ctl.selection.has(o.id));
    const keep = new Set([...first, ...rest.reverse()].slice(0, EMBEDS_MAX));
    return all.filter((o) => keep.has(o));
  };
  const embedKey = () => {
    const list = visibleEmbeds();
    return list.length === 0 ? "" : `${ctl.camera.x},${ctl.camera.y},${ctl.camera.zoom}|${ctl.busy ? 1 : 0}|${list.map((o) => `${o.id}:${o.x},${o.y},${o.w},${o.h}`).join(";")}`;
  };
  useSyncExternalStore(ctl.subscribe, () =>
    [ctl.tool, zoomLabel(ctl.camera.zoom), session.canUndo, session.canRedo, session.objects.length, ctl.selection.size, ctl.announcement, ctl.hint,
      ctl.snapShapes, ctl.presenting, ctl.busy ? 1 : 0, ctl.selection.size ? [...ctl.selection].join(",") + ctl.session.version : "", ctl.camera.x, ctl.camera.y, ctl.camera.zoom, ctl.pen.color, ctl.pen.width, ctl.highlighter.color, ctl.highlighter.width, ctl.shapeKind, embedKey(), ctl.editing ? `${ctl.editing.id ?? "new"}@${ctl.camera.x},${ctl.camera.y}` : ""].join("|"));
  const readOnly = ctl.readOnly;
  // Hinweis zum Werkzeug: beim ersten Mal ein paar Sekunden, danach nie wieder.
  const [hintFor, setHintFor] = useState<string | undefined>(() => (hintSeen(ctl.tool) ? undefined : ctl.tool));
  useEffect(() => {
    if (hintSeen(ctl.tool)) return;
    setHintFor(ctl.tool);
    markHintSeen(ctl.tool);
    const t = window.setTimeout(() => setHintFor(undefined), 5000);
    return () => window.clearTimeout(t);
  }, [ctl.tool]);
  // „Nur lesen“ ist kein Tipp, sondern der Zustand: der bleibt stehen.
  const hint = readOnly ? ctl.hint : hintFor === ctl.tool ? ctl.hint : undefined;
  const editRef = useRef<HTMLTextAreaElement>(null);
  const editKey = ctl.editing ? `${ctl.editing.id ?? "new"}` : "";
  // Fokus ins Textfeld, sobald es da ist – auch wenn der Klick, der es geöffnet hat, noch läuft.
  useEffect(() => {
    if (!editKey) return;
    const f = () => { const t = editRef.current; if (t && document.activeElement !== t) { t.focus({ preventScroll: true }); const n = t.value.length; t.setSelectionRange(n, n); } };
    f();
    const r = requestAnimationFrame(f);
    return () => cancelAnimationFrame(r);
  }, [editKey]);
  const embeds = visibleEmbeds();

  useEffect(() => {
    const el = root.current, cv = canvas.current, mm = minimap.current;
    if (!el || !cv) return;
    const ctx = cv.getContext("2d");
    const mctx = mm?.getContext("2d") ?? null;
    if (!ctx) return;
    let theme: BoardTheme = readBoardTheme(el);
    let frame = 0;
    let dpr = 1;
    let mmSize = { w: 0, h: 0 };
    let lastPointer = { x: -1, y: -1 };
    // Ebene mit Untergrund und Objekten. Solange nur der laufende Strich wächst, wird sie nicht neu gezeichnet:
    // je Bild ein Kopieren plus ein Strich – das hält das Schreiben auch auf schwachen Geräten flüssig.
    const layer = document.createElement("canvas");
    const lctx = layer.getContext("2d");
    let layerKey = "";
    let themeVersion = 0;
    // Bilder: erst laden, wenn sie zu sehen sind; verkleinert entpackt; begrenzte Zahl im Speicher.
    const loaded = () => { layerKey = ""; schedule(); };
    const imageCache = new BoardImageCache((ref, wanted) => host.current.resolve?.(ref, wanted), loaded);
    const textCache = new BoardTextCache((ref, wanted) => host.current.resolve?.(ref, wanted), loaded);
    const pdfCache = new BoardPdfCache((ref, wanted) => host.current.resolve?.(ref, wanted), loaded);
    const images = { begin: () => { imageCache.begin(); textCache.begin(); pdfCache.begin(); }, get: { embeds: true as const, image: imageCache.get, text: textCache.get, textFailed: textCache.failed, pdf: pdfCache.get, title: (id: string) => host.current.titles?.get(id) }, destroy: () => { imageCache.destroy(); textCache.destroy(); pdfCache.destroy(); } };

    const draw = () => {
      frame = 0;
      const size = ctl.viewport;
      if (size.w <= 0 || size.h <= 0) return;
      const scene = ctl.scene();
      const live = ctl.liveInk;
      if (lctx && layer.width > 0) {
        const key = `${ctl.version}|${session.version}|${layer.width}x${layer.height}|${themeVersion}`;
        if (key !== layerKey) { images.begin(); drawBoardObjects(lctx, scene, theme, size, dpr, images.get); layerKey = key; }
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.drawImage(layer, 0, 0);
      } else { images.begin(); drawBoardObjects(ctx, scene, theme, size, dpr, images.get); }
      if (live) drawLiveInk(ctx, live, theme, scene.camera, dpr);
      drawBoardOverlay(ctx, scene, theme, dpr, session.peers());
      el.style.cursor = ctl.cursorAt(lastPointer);
      if (mctx && mm && mmSize.w > 0) drawMinimap(mctx, session.objects, ctl.extent(), ctl.visible(), theme, mmSize, dpr);
    };
    function schedule() { frame ||= requestAnimationFrame(draw); }

    const resize = () => {
      const r = el.getBoundingClientRect();
      const w = Math.round(r.width), h = Math.round(r.height);
      dpr = Math.min(3, window.devicePixelRatio || 1);
      if (w * h * dpr * dpr > MAX_CANVAS_PIXELS) dpr = Math.max(1, Math.sqrt(MAX_CANVAS_PIXELS / Math.max(1, w * h)));
      if (fitLayers([cv, layer], Math.round(w * dpr), Math.round(h * dpr))) layerKey = "";
      if (mm) {
        mmSize = { w: mm.clientWidth, h: mm.clientHeight };
        mm.width = Math.round(mmSize.w * dpr);
        mm.height = Math.round(mmSize.h * dpr);
      }
      ctl.setViewport({ w, h });
      schedule();
    };
    const ro = new ResizeObserver(resize);
    ro.observe(el);
    resize();
    // Pixeldichte ändert sich beim Wechsel des Bildschirms oder Browser-Zoom.
    let dprQuery = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
    const onDpr = () => {
      dprQuery.removeEventListener("change", onDpr);
      dprQuery = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
      dprQuery.addEventListener("change", onDpr);
      resize();
    };
    dprQuery.addEventListener("change", onDpr);
    // Hell/Dunkel, Stil, Akzent: die Tokens hängen an Attributen der Wurzel.
    const themeWatch = new MutationObserver(() => { theme = readBoardTheme(el); themeVersion += 1; schedule(); });
    themeWatch.observe(document.documentElement, { attributes: true });
    themeWatch.observe(document.body, { attributes: true });
    const scheme = window.matchMedia("(prefers-color-scheme: dark)");
    const onScheme = () => { theme = readBoardTheme(el); themeVersion += 1; schedule(); };
    scheme.addEventListener("change", onScheme);
    // Leinwand-Text zeichnet mit der Schrift, die gerade geladen ist, und zeichnet nie von selbst nach: kommt eine
    // Schrift später an (Font „Based“, anderer Zeichenbereich), neu messen und zeichnen – sonst bliebe die Ersatzschrift.
    const fontSet = (document as Document & { fonts?: FontFaceSet }).fonts;
    fontSet?.addEventListener("loadingdone", onScheme);

    const off = ctl.subscribe(schedule);

    const at = (e: { clientX: number; clientY: number }) => {
      const r = el.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };
    const input = (e: PointerEvent, pan = false) => ({
      ...at(e), button: e.button, shift: e.shiftKey, alt: e.altKey, mod: e.metaKey || e.ctrlKey, pan,
      // Druck nur vom Stift: Maus und Finger melden feste Werte, daraus würde ein starrer Strich.
      ...(e.pointerType === "pen" ? { pressure: e.pressure } : {}),
      // Umgedrehter Stift / Radier-Taste (button 5 bzw. Bit 32).
      eraser: e.pointerType === "pen" && (e.button === 5 || (e.buttons & 32) !== 0),
    });
    // Finger: einer bedient (oder verschiebt, wenn ein Stift im Spiel ist), zwei zoomen und verschieben.
    const touches = new Map<number, { x: number; y: number }>();
    let active: number | undefined; // Zeiger, dem die laufende Geste gehört
    let penDown = false;
    let pinch: { dist: number; mid: { x: number; y: number } } | undefined;
    const pinchState = () => {
      const [a, b] = [...touches.values()];
      return a && b ? { dist: Math.hypot(a.x - b.x, a.y - b.y), mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } } : undefined;
    };
    const onDown = (e: PointerEvent) => {
      if (e.target !== cv) return; // Pillen und Minimap gehören sich selbst
      // Kein Standard-Fokuswechsel: sonst nimmt der Browser einem gerade geöffneten Textfeld den Fokus wieder weg
      // (Text-Werkzeug: klicken, tippen – es passierte nichts, Elija 17.11.).
      if (e.button !== 1) e.preventDefault();
      // Der Klick auf die Fläche beendet das Schreiben. Weil er den Fokus nicht wechselt, muss das Feld ihn hier abgeben:
      // sonst löste ein Doppelklick die offene Bearbeitung ab, und der Text wäre weg.
      if (ctl.editing) editRef.current?.blur();
      if (!ctl.editing) el.focus({ preventScroll: true });
      lastPointer = at(e);
      if (e.pointerType === "touch") {
        if (penDown) return; // Handballen neben dem Stift
        touches.set(e.pointerId, at(e));
        cv.setPointerCapture(e.pointerId);
        if (touches.size === 2) {
          ctl.cancel(); // der halbe Strich des ersten Fingers zählt nicht
          active = undefined;
          pinch = pinchState();
          return;
        }
        if (touches.size > 2) return;
        const drawing = ctl.tool === "pen" || ctl.tool === "highlighter" || ctl.tool === "eraser" || ctl.tool === "lasso";
        ctl.pointerDown(input(e, penSeen && drawing));
        active = ctl.busy ? e.pointerId : undefined;
        return;
      }
      if (e.pointerType === "pen") {
        penSeen = true;
        penDown = true;
        // Finger, die schon aufliegen, gehören zum Handballen.
        if (touches.size) { touches.clear(); pinch = undefined; ctl.cancel(); }
      }
      ctl.pointerDown(input(e));
      if (ctl.busy) { cv.setPointerCapture(e.pointerId); active = e.pointerId; }
      if (e.button === 1) e.preventDefault(); // kein Autoscroll-Kompass
    };
    let snapTimer = 0;
    const onMove = (e: PointerEvent) => {
      lastPointer = at(e);
      ctl.pointer = lastPointer;
      // Snap shapes: kurz nach der letzten Bewegung nachsehen, ob der Stift still liegt (dann Vorschau der Form).
      if (ctl.inking) { clearTimeout(snapTimer); snapTimer = window.setTimeout(() => ctl.tick(), SNAP_HOLD_MS + 20); }
      if (e.pointerType === "touch" && touches.has(e.pointerId)) {
        touches.set(e.pointerId, at(e));
        if (pinch && touches.size >= 2) {
          const now = pinchState()!;
          if (pinch.dist > 0 && now.dist > 0) ctl.pinch(now.dist / pinch.dist, now.mid);
          ctl.panScreen(now.mid.x - pinch.mid.x, now.mid.y - pinch.mid.y);
          pinch = now;
          return;
        }
      }
      if (ctl.busy && e.pointerId === active) {
        // Der Browser fasst schnelle Bewegungen zusammen; für die Tinte zählt jeder einzelne Punkt.
        const parts = ctl.inking && typeof e.getCoalescedEvents === "function" ? e.getCoalescedEvents() : [];
        if (parts.length > 1) for (const part of parts) ctl.pointerMove(input(part));
        else ctl.pointerMove(input(e));
      } else if (!ctl.busy) {
        session.setCursor(screenToWorld(ctl.camera, lastPointer));
        el.style.cursor = ctl.cursorAt(lastPointer);
      }
    };
    const release = (e: PointerEvent) => {
      if (e.pointerType === "pen") penDown = false;
      if (touches.delete(e.pointerId) && touches.size < 2) pinch = undefined;
      if (cv.hasPointerCapture(e.pointerId)) cv.releasePointerCapture(e.pointerId);
    };
    const onUp = (e: PointerEvent) => {
      const mine = ctl.busy && e.pointerId === active;
      release(e);
      if (!mine) return;
      active = undefined;
      ctl.pointerUp(input(e));
    };
    const onCancel = (e: PointerEvent) => {
      release(e);
      if (e.pointerId === active || active === undefined) { active = undefined; ctl.cancel(); }
    };
    const onLeave = () => { ctl.pointer = undefined; session.setCursor(undefined); };
    // Rad: selbst behandeln und nicht weiterreichen – sonst rollt die Seite und das waagrechte Wischen der App
    // (Zurück/Vor, shell/historyGestures.ts) greift mitten im Verschieben der Fläche.
    const onWheel = (e: WheelEvent) => {
      // In einer bedienbaren Einbettung (gewählte Seite, HTML) rollt deren Inhalt.
      if (e.target instanceof Element && e.target.closest(".wb-embed[data-active]") && !(e.ctrlKey || e.metaKey)) { e.stopPropagation(); return; }
      // Auch über den Pillen: sonst blättert ein Wisch, der dort beginnt, in der App zurück.
      e.preventDefault();
      e.stopPropagation();
      const k = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? ctl.viewport.h : 1;
      ctl.wheel({ ...at(e), deltaX: (e.shiftKey && e.deltaX === 0 ? e.deltaY : e.deltaX) * k, deltaY: (e.shiftKey && e.deltaX === 0 ? 0 : e.deltaY) * k, zoom: e.ctrlKey || e.metaKey });
    };
    let lastScale = 1;
    const onGestureStart = (e: Event) => { e.preventDefault(); lastScale = 1; };
    const onGestureChange = (e: Event) => {
      e.preventDefault();
      const g = e as GestureEvent;
      if (g.scale > 0) ctl.pinch(g.scale / lastScale, at(g));
      lastScale = g.scale || 1;
    };
    cv.addEventListener("pointerdown", onDown);
    cv.addEventListener("pointermove", onMove);
    cv.addEventListener("pointerup", onUp);
    cv.addEventListener("pointercancel", onCancel);
    cv.addEventListener("pointerleave", onLeave);
    el.addEventListener("wheel", onWheel, { passive: false });
    el.addEventListener("gesturestart", onGestureStart);
    el.addEventListener("gesturechange", onGestureChange);
    const onBlur = () => ctl.blur();
    el.addEventListener("blur", onBlur);

    // Dateien: auf die Fläche ziehen oder einfügen.
    const hasFiles = (t: DataTransfer | null) => !!t && [...t.types].includes("Files");
    const onDragOver = (e: DragEvent) => { if (hasFiles(e.dataTransfer) && host.current.upload && !ctl.readOnly) { e.preventDefault(); e.dataTransfer!.dropEffect = "copy"; } };
    const onDrop = (e: DragEvent) => {
      if (!hasFiles(e.dataTransfer) || !host.current.upload || ctl.readOnly) return;
      e.preventDefault();
      e.stopPropagation();
      void addFiles([...e.dataTransfer!.files], at(e));
    };
    const onPaste = (e: ClipboardEvent) => {
      if (e.target instanceof HTMLTextAreaElement || (e.target instanceof Element && e.target.closest(".wb-embed"))) return;
      if (ctl.readOnly) return;
      const list = [...(e.clipboardData?.files ?? [])];
      if (list.length > 0) {
        if (!host.current.upload) return;
        e.preventDefault();
        void addFiles(list);
        return;
      }
      // Text: kurz als Text-Objekt, lang (ein Log, ein Chat-Verlauf) als Datei mit Vorschau – so bleibt das Board klein.
      const text = e.clipboardData?.getData("text/plain") ?? "";
      if (text.trim() === "") return;
      e.preventDefault();
      if (text.length <= PASTE_TEXT_MAX || !host.current.upload) ctl.addText(text);
      else void addFiles([new File([text], /^\s*[{[]/.test(text) ? "Pasted text.jsonl" : "Pasted text.txt", { type: "text/plain" })]);
    };
    el.addEventListener("dragover", onDragOver);
    el.addEventListener("drop", onDrop);
    el.addEventListener("paste", onPaste);

    return () => {
      el.removeEventListener("dragover", onDragOver);
      el.removeEventListener("drop", onDrop);
      el.removeEventListener("paste", onPaste);
      clearTimeout(snapTimer);
      images.destroy();
      if (frame) cancelAnimationFrame(frame);
      ro.disconnect();
      themeWatch.disconnect();
      dprQuery.removeEventListener("change", onDpr);
      scheme.removeEventListener("change", onScheme);
      fontSet?.removeEventListener("loadingdone", onScheme);
      off();
      cv.removeEventListener("pointerdown", onDown);
      cv.removeEventListener("pointermove", onMove);
      cv.removeEventListener("pointerup", onUp);
      cv.removeEventListener("pointercancel", onCancel);
      cv.removeEventListener("pointerleave", onLeave);
      el.removeEventListener("wheel", onWheel);
      el.removeEventListener("gesturestart", onGestureStart);
      el.removeEventListener("gesturechange", onGestureChange);
      el.removeEventListener("blur", onBlur);
    };
  }, [ctl, session]);

  // „Read handwriting“: gilt den Strichen von eben. Eine andere Auswahl oder ein anderes Werkzeug schließt und bricht ab.
  const [reading, setReading] = useState<{ run: InkReading; ink: readonly WBShape[]; selection: ReadonlySet<string> }>();
  const readInk = (reader: HandwritingReader) => (ink: readonly WBShape[]) => {
    const run = new InkReading(reader, () => renderInkPicture(ctl.strokesOf(ink)));
    setReading({ run, ink, selection: ctl.selection });
    void run.prepare();
  };
  // Nimmt jemand anderes Striche weg, bleibt das Fenster mit dem gelesenen Text stehen.
  const readingStays = (r: NonNullable<typeof reading>) => r.selection === ctl.selection || ((r.run.state.step === "done" || r.run.state.step === "reading") && ctl.selection.size < r.selection.size && [...r.selection].every((id) => ctl.selection.has(id) === (session.get(id) !== undefined)));
  const readingNow = reading && ctl.tool === "select" && readingStays(reading) ? reading : undefined;
  useEffect(() => { if (reading && !readingNow) setReading(undefined); }, [reading, readingNow]);
  useEffect(() => (reading ? () => reading.run.close() : undefined), [reading]);
  /** Was mit der Auswahl geht (BSD-268): nach dem Lasso als Leiste, sonst im Rechtsklick-Menü. */
  const selectionActions = () => boardSelectionActions(ctl, {
    store, pageID, pickPage: host.current.pickPage, titleOf: (id) => host.current.titles?.get(id), onAsk: host.current.ask, stepPage: host.current.stepPage, onRead: host.current.handwriting && readInk(host.current.handwriting), focus: () => root.current?.focus({ preventScroll: true }),
  });
  const openPageOf = (id: string) => host.current.openPage?.(id);
  // Rechtsklick: Based-Menü mit den Befehlen für die Auswahl (nie das Systemmenü).
  useEffect(() => registerContextItems((info) => {
    if (info.target !== canvas.current) return [];
    const some = ctl.selection.size > 0;
    const edit = !readOnly;
    return [
      ...(edit && some ? [
        { label: "Duplicate", icon: "duplicate", hint: modKey("D"), run: () => void ctl.duplicateSelection() },
        { label: "Bring to front", icon: "moveUp", run: () => void ctl.reorder("front") },
        { label: "Send to back", icon: "moveDown", run: () => void ctl.reorder("back") },
        { label: "Delete", icon: "trash", danger: true, run: () => void ctl.deleteSelection() },
        { separator: true as const },
      ] : []),
      ...selectionActions().map(({ label, icon, run }) => ({ label, icon, run })),
      ...(some ? [{ separator: true as const }] : []),
      // BSD-267: Form der gewählten Verbindungen (Häkchen an der gemeinsamen Form).
      ...(edit && ctl.selectionLineShape !== null ? [
        ...LINE_SHAPES.map(([shape, label]) => ({ label, checked: ctl.selectionLineShape === shape, run: () => void ctl.setLineShape(shape) })),
        { separator: true as const },
      ] : []),
      ...(ctl.selectedPage ? [
        ...(edit ? [{ label: ctl.selectedPage.full ? "Show as small card" : "Show the whole page", icon: "page", run: () => void ctl.togglePageFull() }] : []),
        { label: "Open page", icon: "expand", run: () => { const o = ctl.session.get([...ctl.selection][0]!); if (o && o.kind === "page" && o.ref) openPageOf(o.ref); } },
        { separator: true as const },
      ] : []),
      ...(edit && ctl.canLock ? [{ label: ctl.selectionLocked ? "Unlock" : "Lock in place", icon: "lock", run: () => void ctl.setLocked(!ctl.selectionLocked) }, { separator: true as const }] : []),
      ...(ctl.slides().length ? [{ label: "Present", icon: "expand", hint: modKey("↵"), run: () => ctl.present(0) }, { separator: true as const }] : []),
      { label: "Select all", icon: "selectAll", hint: modKey("A"), run: () => ctl.selectAll() },
      { label: "Zoom to fit", hint: modKey("0"), run: () => ctl.fit() },
      { separator: true as const },
    ];
  }), [ctl, readOnly, store, pageID]);

  // Minimap: klicken oder ziehen setzt den Ausschnitt.
  const jump = (e: { clientX: number; clientY: number; currentTarget: HTMLElement }) => {
    const r = e.currentTarget.getBoundingClientRect();
    const t = minimapTransform(ctl.extent(), ctl.visible(), { w: r.width, h: r.height });
    ctl.centerOn({ x: (e.clientX - r.left - t.x) / t.scale, y: (e.clientY - r.top - t.y) / t.scale });
  };

  // Nach einem Klick auf eine Pille geht der Fokus zurück auf die Fläche: V, N, ⌘Z wirken sofort weiter.
  const act = (run: () => void) => { run(); root.current?.focus({ preventScroll: true }); };
  // Farbleiste über der Auswahl: nur mit dem Auswahl-Werkzeug, ohne laufende Geste und ohne Eingabefeld.
  const rows = !readOnly && ctl.tool === "select" && !ctl.busy && !ctl.editing && ctl.presenting === undefined && ctl.selection.size > 0 ? ctl.colorRows() : [];
  const selBounds = rows.length ? ctl.scene().selectionBounds : undefined;
  const selBar = selBounds ? {
    rows,
    x: Math.max(8, Math.min(ctl.viewport.w - 8, (selBounds.x + selBounds.w / 2 - ctl.camera.x) * ctl.camera.zoom)),
    // über der Auswahl; reicht der Platz nicht, darunter
    y: (selBounds.y - ctl.camera.y) * ctl.camera.zoom > 64 ? (selBounds.y - ctl.camera.y) * ctl.camera.zoom - 14 : (selBounds.y + selBounds.h - ctl.camera.y) * ctl.camera.zoom + 58,
  } : undefined;
  // Menü nach dem Lasso: unter der Auswahl, auch unter der Farbleiste, wenn die schon dort liegt; nie in der Werkzeugleiste.
  const lassoActions = ctl.lassoed && ctl.tool === "select" && !ctl.busy ? selectionActions() : [];
  const readBounds = useRef<BoardRect | undefined>(undefined);
  const selectedNow = (lassoActions.length || readingNow) && !ctl.busy ? ctl.scene().selectionBounds : undefined;
  if (!readingNow || selectedNow) readBounds.current = selectedNow;
  const lassoBounds = selectedNow ?? (ctl.busy ? undefined : readBounds.current);
  const lassoAt = lassoBounds ? placeLassoMenu(ctl, lassoBounds, selBar !== undefined) : undefined;
  const empty = session.objects.length === 0 && !ctl.editing;
  const slideCount = session.objects.reduce((n, o) => n + (o.kind === "frame" ? 1 : 0), 0);
  const canFiles = !readOnly && host.current.upload !== undefined;
  const inkTool = ctl.tool === "pen" || ctl.tool === "highlighter";
  const inkStyle = ctl.tool === "highlighter" ? ctl.highlighter : ctl.pen;
  const current: InkPreset = { tool: ctl.tool === "highlighter" ? "highlighter" : "pen", color: inkStyle.color, width: inkStyle.width };
  const edit = ctl.editing;
  const editType = edit ? EDIT_TYPE[edit.kind] : undefined;
  // Text-Objekte wachsen mit: so hoch wie der Text im Eingabefeld – mit Markdown so hoch wie der gesetzte Text, den die
  // Fläche danach zeigt (Überschriften größer, Zaunzeilen weg).
  const heightOf = (el: HTMLTextAreaElement) => (edit?.kind === "text" ? boardTextHeight(el.value.replace(/\s+$/, ""), edit.rect.w) : undefined) ?? el.scrollHeight;
  const typed = (el: HTMLTextAreaElement) => ctl.draftEdit(el.value, heightOf(el));
  // Spätestens 1,5 s nach dem ersten neuen Zeichen sichern, auch wenn ohne Pause weitergetippt wird: Beenden der Mac-App
  // meldet sich beim Fenster nicht mehr.
  useEffect(() => {
    if (!edit) return;
    let last: number | undefined;
    const save = () => ctl.saveDraft(), leave = () => ctl.saveDraft(true);
    const el = editRef.current;
    const later = () => { last ??= window.setTimeout(() => { last = undefined; save(); }, 1500); };
    // Die erste Taste kam schon, bevor es das Feld gab.
    if (ctl.unsaved) later();
    el?.addEventListener("input", later);
    window.addEventListener("pagehide", leave);
    return () => { window.clearTimeout(last); el?.removeEventListener("input", later); window.removeEventListener("pagehide", leave); };
  }, [ctl, edit]);
  const commit = (el: HTMLTextAreaElement, next = false) => {
    const height = heightOf(el);
    ctl.commitEdit(el.value, { height, next });
    if (!next) root.current?.focus({ preventScroll: true });
  };
  return (
    <div ref={root} className="wb-root" tabIndex={0} role="application" aria-label="Board" aria-roledescription="whiteboard" data-testid="board"
      data-tool={ctl.tool} data-editing={edit ? "" : undefined} data-present={ctl.presenting !== undefined ? ctl.presenting + 1 : undefined} data-objects={session.objects.length} data-selected={ctl.selection.size}
      onKeyDown={(e) => {
        // Tasten in den Pillen (Leertaste/Enter auf einem Knopf, Tab zwischen Knöpfen) gehören den Knöpfen.
        if (e.target !== e.currentTarget) return;
        if (ctl.keyDown({ key: e.key, code: e.code, shift: e.shiftKey, alt: e.altKey, mod: e.metaKey || e.ctrlKey, repeat: e.repeat })) {
          e.preventDefault();
          e.stopPropagation();
        } else if (e.key === "@" && host.current.pickPage && !readOnly) {
          e.preventDefault();
          choosePage();
        } else if (e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey && e.key.toLowerCase() === "i" && canFiles) {
          e.preventDefault();
          picker.current?.click();
        }
      }}
      onKeyUp={(e) => ctl.keyUp({ key: e.key })}>
      <canvas ref={canvas} className="wb-canvas" aria-hidden="true" />
      {empty ? (
        <div className="wb-empty">
          <p className="wb-empty-title">Nothing on this board yet</p>
          <p className="wb-empty-text">{readOnly ? "This board is read only." : matchMedia("(pointer: coarse)").matches ? "Pick a tool to draw or write." : "Press P to draw, N for a sticky note, or double-click anywhere to type."}</p>
        </div>
      ) : null}
      {edit && editType ? (
        <textarea key={edit.n} className="wb-edit" data-kind={edit.kind} data-testid="board-edit" aria-label="Text" defaultValue={edit.typed ?? edit.text} autoFocus spellCheck ref={editRef}
          rows={1}
          style={{
            left: (edit.rect.x - ctl.camera.x) * ctl.camera.zoom, top: (edit.rect.y - ctl.camera.y) * ctl.camera.zoom, width: edit.rect.w, height: edit.kind === "text" ? undefined : edit.rect.h,
            minHeight: edit.rect.h, transform: `scale(${ctl.camera.zoom})`, padding: editType.pad, fontSize: editType.size, fontWeight: editType.weight, lineHeight: editType.leading,
          }}
          onFocus={(e) => { const n = e.currentTarget.value.length; e.currentTarget.setSelectionRange(n, n); }}
          onInput={(e) => { if (edit.kind === "text") grow(e.currentTarget); typed(e.currentTarget); }}
          onBlur={(e) => {
            if (ctl.editing !== edit) return;
            // Nur die App gewechselt (⌘Tab): sichern und offen lassen. Der Fokus kommt mit dem Fenster zurück.
            const el = e.currentTarget, doc = el.ownerDocument;
            if (!doc.hasFocus() || doc.activeElement === el) { typed(el); ctl.saveDraft(); } else commit(el);
          }}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "Escape" || (e.key === "Enter" && (e.metaKey || e.ctrlKey || edit.kind === "frame" || edit.kind === "connector"))) { e.preventDefault(); commit(e.currentTarget); }
            else if (e.key === "Tab" && edit.kind === "note" && !listLine(e.currentTarget)) { e.preventDefault(); commit(e.currentTarget, true); }
            else if (edit.kind !== "frame" && edit.kind !== "connector" && markdownKey(e)) { e.preventDefault(); if (edit.kind === "text") grow(e.currentTarget); }
          }} />
      ) : null}
      {embeds.map((o) => (
        <BoardEmbed key={o.id} obj={o} camera={ctl.camera} resolve={resolveFile} renderPage={host.current.renderPage}
          active={ctl.tool === "select" && ctl.selection.size === 1 && ctl.selection.has(o.id) && !ctl.busy} />
      ))}
      {inkTool && !readOnly ? (
        <div className="wb-pill wb-options" role="toolbar" aria-label={ctl.tool === "pen" ? "Pen options" : "Highlighter options"} data-testid="board-options">
          {(ctl.tool === "pen" ? PEN_COLORS : highlightPalette()).map((c) => (
            <BasedIconButton key={c} label={`${COLOR_NAMES[c]} colour`} tooltip={COLOR_NAMES[c]} pressed={inkStyle.color === c} testID={`board-color-${c}`}
              icon={<span className="wb-swatch" data-row={ctl.tool === "pen" ? "stroke" : "highlight"} style={{ background: `var(${ctl.tool === "pen" ? penToken(c) : highlightToken(c)})` }} />}
              onClick={() => act(() => ctl.setInkStyle({ color: c }))} />
          ))}
          <span className="wb-sep" aria-hidden="true" />
          {WIDTH_NAMES.map((name, i) => (
            <BasedIconButton key={name} label={`${name} stroke`} pressed={inkStyle.width === i} testID={`board-width-${i}`}
              icon={<span className="wb-dot" data-size={i} />} onClick={() => act(() => ctl.setInkStyle({ width: i }))} />
          ))}
          <span className="wb-sep" aria-hidden="true" />
          {presets.map((p, i) => {
            const on = samePreset(p, current);
            return (
              <BasedIconButton key={`${p.tool}-${p.color}-${p.width}`} pressed={on} testID={`board-preset-${i}`}
                label={`Saved ${p.tool === "pen" ? "pen" : "highlighter"}: ${COLOR_NAMES[p.color] ?? p.color}, ${WIDTH_NAMES[p.width] ?? "Medium"}`}
                tooltip={on ? "Saved · click again to remove" : `${COLOR_NAMES[p.color] ?? p.color} ${p.tool === "pen" ? "pen" : "highlighter"}, ${(WIDTH_NAMES[p.width] ?? "Medium").toLowerCase()}`}
                icon={<span className="wb-swatch wb-preset" data-tool={p.tool} data-size={p.width} style={{ background: `var(${p.tool === "pen" ? penToken(p.color) : highlightToken(p.color)})` }} />}
                onClick={() => act(() => (on ? savePresets(presets.filter((q) => !samePreset(q, p))) : ctl.useInk(p)))} />
            );
          })}
          {ctl.tool === "pen" ? (
            <BasedButton label="Snap shapes" ariaLabel={`Snap shapes: ${ctl.snapShapes ? "on" : "off"}. Hold still at the end of a stroke to turn it into a line, rectangle or oval.`}
              variant={ctl.snapShapes ? "secondary" : "ghost"} onClick={() => act(() => { ctl.snapShapes = !ctl.snapShapes; ctl.refresh(); })} />
          ) : null}
          {presets.length < PRESETS_MAX && !presets.some((p) => samePreset(p, current)) ? (
            <BasedIconButton label="Save this pen" tooltip="Save this colour and stroke as a favourite" testID="board-preset-save" icon={<BlockIcon name="boardZoomIn" />}
              onClick={() => act(() => savePresets([...presets, current]))} />
          ) : null}
        </div>
      ) : null}
      {notice ? <div className="wb-hint" role="alert" data-testid="board-notice">{notice}</div> : null}
      {hint && !notice ? <div className="wb-hint" aria-hidden="true" data-testid="board-hint">{hint}</div> : null}
      {selBar ? (
        <div className="wb-pill wb-selbar" role="toolbar" aria-label="Selection colour" data-testid="board-selbar" style={{ left: selBar.x, top: selBar.y }}>
          {selBar.rows.flatMap((row, ri) => [
            ...(ri > 0 ? [<span key={row + "-sep"} className="wb-sep" aria-hidden="true" />] : []),
            ...(selBar.rows.length > 1 ? [<span key={row + "-label"} className="wb-selbar-label">{ROW_LABEL[row]}</span>] : []),
            ...(row === "stroke" ? STROKE_COLORS : row === "fill" ? FILL_COLORS : highlightPalette()).map((c) => (
              <BasedIconButton key={row + c} label={`${ROW_LABEL[row]}: ${COLOR_NAMES[c] ?? c}`} tooltip={`${ROW_LABEL[row]} · ${COLOR_NAMES[c] ?? c}`} testID={`board-sel-${row}-${c}`}
                pressed={ctl.selectionColor(row) === c} icon={<span className="wb-swatch" data-row={row} style={{ background: `var(${tokenOf(row, c)})` }} />}
                onClick={() => act(() => void ctl.setColor(row, c))} />
            )),
          ])}
        </div>
      ) : null}
      {lassoBounds && readingNow ? <ReadingPanel reading={readingNow.run} at={placeReading(ctl, lassoBounds, selBar !== undefined)} onClose={() => act(() => setReading(undefined))}
        changed={!ctl.inkStands(readingNow.ink)} onCopy={(text) => { if (host.current.copy) host.current.copy(text); else void navigator.clipboard?.writeText(text).catch(() => undefined); }}
        onReadAgain={host.current.handwriting && ctl.handwriting.length ? () => readInk(host.current.handwriting!)(ctl.handwriting) : undefined}
        onConvert={(text) => act(() => { if (ctl.convertToText(readingNow.ink, text)) setReading(undefined); })} /> : lassoAt ? <LassoMenu actions={lassoActions} {...lassoAt} act={act} /> : null}
      <div className="wb-pill wb-tools" role="toolbar" aria-label="Board tools">
        {BOARD_TOOLS.flatMap((t) => [
          ...(t.group ? [<span key={`${t.id}-sep`} className="wb-sep" aria-hidden="true" />] : []),
          <BasedIconButton key={t.id} label={t.label} tooltip={`${t.label} (${t.key})`} size="md" pressed={ctl.tool === t.id} testID={`board-tool-${t.id}`}
            disabled={readOnly && isEditTool(t.id)} icon={<BlockIcon name={TOOL_ICONS[t.id]} />}
            onClick={() => act(() => ctl.setTool(t.id))} />,
        ])}
        {host.current.pickPage ? (
          <>
            <span className="wb-sep" aria-hidden="true" />
            <BasedIconButton label="Page" tooltip="Page (@) · the whole page, editable on the board" size="md" disabled={readOnly} testID="board-tool-page"
              icon={<BlockIcon name="page" />} onClick={choosePage} />
          </>
        ) : null}
        {host.current.upload ? (
          <>
            {host.current.pickPage ? null : <span className="wb-sep" aria-hidden="true" />}
            <BasedIconButton label={busyFiles > 0 ? "Adding files…" : "Image or file"} tooltip="Image or file (⇧I) · or drop files on the board" size="md" disabled={!canFiles || busyFiles > 0}
              testID="board-tool-file" icon={<BlockIcon name="boardImage" />} onClick={() => picker.current?.click()} />
            <input ref={picker} type="file" multiple hidden aria-label="Add files to the board" data-testid="board-file-input"
              onChange={(e) => { const list = [...(e.target.files ?? [])]; e.target.value = ""; root.current?.focus({ preventScroll: true }); void addFiles(list); }} />
          </>
        ) : null}
      </div>
      <div className="wb-pill wb-history" role="group" aria-label="History">
        <BasedIconButton label="Undo" tooltip={`Undo (${modKey("Z")})`} disabled={readOnly || !session.canUndo} icon={<BlockIcon name="boardUndo" />} testID="board-undo" onClick={() => act(() => ctl.undo())} />
        <BasedIconButton label="Redo" tooltip={`Redo (${isApple() ? "⇧⌘Z" : "Ctrl+Y"})`} disabled={readOnly || !session.canRedo} icon={<BlockIcon name="boardRedo" />} testID="board-redo" onClick={() => act(() => ctl.redo())} />
      </div>
      <div className="wb-corner">
        <div className="wb-minimap" data-testid="board-minimap"
          onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); jump(e); }}
          onPointerMove={(e) => { if (e.currentTarget.hasPointerCapture(e.pointerId)) jump(e); }}>
          <canvas ref={minimap} className="wb-minimap-canvas" role="img" aria-label="Minimap of the board" />
        </div>
        <div className="wb-pill wb-zoom" data-slides={slideCount > 0 ? "" : undefined} role="group" aria-label="Zoom">
          <BasedIconButton label="Zoom out" tooltip={`Zoom out (${modKey("−")})`} icon={<BlockIcon name="boardZoomOut" />} testID="board-zoom-out" onClick={() => act(() => ctl.zoomOut())} />
          <span className="wb-zoom-label" data-testid="board-zoom">{zoomLabel(ctl.camera.zoom)}</span>
          <BasedIconButton label="Zoom in" tooltip={`Zoom in (${modKey("+")})`} icon={<BlockIcon name="boardZoomIn" />} testID="board-zoom-in" onClick={() => act(() => ctl.zoomIn())} />
          <span className="wb-sep" aria-hidden="true" />
          <BasedButton label="Fit" variant="ghost" ariaLabel="Zoom to fit" onClick={() => act(() => ctl.fit())} />
          {slideCount > 0 ? <BasedButton label="Present" variant="ghost" ariaLabel={`Present ${slideCount} frame${slideCount === 1 ? "" : "s"} as slides`} onClick={() => act(() => ctl.present(0))} /> : null}
        </div>
      </div>
      {ctl.presenting !== undefined ? (
        <div className="wb-pill wb-present" role="group" aria-label="Presentation" data-testid="board-present">
          <BasedIconButton label="Previous slide" disabled={ctl.presenting === 0} icon={<BlockIcon name="boardUndo" />} onClick={() => act(() => ctl.present(ctl.presenting! - 1))} />
          <span className="wb-zoom-label">{ctl.presenting + 1} / {slideCount}</span>
          <BasedIconButton label="Next slide" disabled={ctl.presenting + 1 >= slideCount} icon={<BlockIcon name="boardRedo" />} onClick={() => act(() => ctl.present(ctl.presenting! + 1))} />
          <span className="wb-sep" aria-hidden="true" />
          <BasedButton label="Done" variant="ghost" ariaLabel="End presentation" onClick={() => act(() => ctl.present(undefined))} />
        </div>
      ) : null}
      <div className="wb-live" role="status" aria-live="polite">{ctl.announcement}</div>
    </div>
  );
}
