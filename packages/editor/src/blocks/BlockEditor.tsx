// ADR 0016: Block-Editor nach dem Anytype-Prinzip (Clean-Room). Die Seite ist der Baum der Block-Records; jeder
// Textblock hat ein eigenes contenteditable, dessen DOM nur aus dem Modell geschrieben wird. Eingaben werden als
// Befehle aus @based/core ausgeführt (ein Befehl = ein Undo-Schritt). Griff, Ziehen und Blockauswahl liegen in einer
// eigenen Schicht: der Griff sitzt an der ersten Zeile, Ziehziele werden beim Start einmal vermessen und danach nur
// gegen diesen Zwischenspeicher geprüft (höchstens einmal pro Frame), Auswahl ist eine Menge von Block-IDs.
import { convertCalloutIcon, importedCalloutIcon } from "@based/core";
import { boardEmbedView, setBoardEmbedView, type Camera, isBoardPage, blockCommands as cmd, blocksToMarkdown, containingPage, trashedRoot, unsyncCopy, type SyncedPasteProblem, noteBreadcrumb, textStats, BUTTON_ACTION_KINDS, buttonActionName, buttonLabel, effectiveButtonActions, isKnownButtonAction, runButton, setButton, withoutStep, type ButtonAction, type ButtonEffect, type ButtonPause, dateParts, withDateParts, type DateParts, CODE_LANGUAGES, codeLanguageID, codePreviewKind, codeView, type CodeView, createLinkedView, wikilinkBefore, pageIDOfLink, embedTarget, syncedOriginal, syncedPasteProblem, plainText, previewFile, renamePage, previewKind, type FilePreview, type Block, type RichText, type BlockDropZone, type EditorFocus, type EditorTextRange, type WorkspaceStore } from "@based/core";
import { mermaidPreview } from "./mermaid.js";
import { appearanceKey, watchAppearance } from "./hostAppearance.js";
import { HTML_DOCUMENT_HEIGHT, HTML_PREVIEW_HEIGHT, htmlPreviewDoc, htmlPreviewHeight, htmlThemeAt, hostFontFaces, hostScheme, isHtmlDocument, rememberHeight, rememberedHeight } from "./htmlPreview.js";
import { isEmojiIcon, type ObjectMentionRef, type PageDirectory } from "../ui/env.js";
import { createContext, Fragment, memo, useId, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ComponentProps, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import type { PageEditorProps } from "../ui/props.js";
import { ASSET_URL_PREFIX, SYNC_CLIPBOARD_PREFIX, syncSourceFromClipboard } from "./prefixes.js";
import { rememberSyncClipboard } from "../ui/syncClipboard.js";
import { ChevronIcon, PlusIcon } from "../ui/icons.js";
import { MenuIcon, menuIconMarkup, type MenuIconName } from "../ui/menuIcons.js";
import { DateField, MenuGlyph, TimeField, useRowGestures } from "@based/ui/native";
import { EmojiPicker } from "../ui/EmojiPicker.js";
import { ImageViewer, imageAt, type ImageView } from "../ui/ImageViewer.js";
import { PageOutline } from "../ui/Outline.js";
import { DatabasePicker, MovePicker, PageTargetPicker, type DatabaseRef, type DatabaseSource } from "../ui/MovePicker.js";
import { EmbedFrame } from "../ui/EmbedFrame.js";
import { fetchBookmarkPreview } from "../ui/linkPreview.js";
import { BasedButton, BasedDialog, BasedIconButton, BasedMediaPlayer, BasedMenuOption } from "@based/ui/astryx";
import { comboLabel, drawEverything, useSlices } from "@based/ui";
import { IconView, onPhosphorLoaded, phosphorMarkup } from "../ui/phosphor.js";
import { blockSubs } from "./blockSubs.js";
import { HostRenders } from "./hostRenders.js";
import { blockDirection } from "./direction.js";
import { EditorController, isEmptyLine, ownsInput, rebaseRange, scrollParent, shiftOffset, textDelta, typedAt, type Caret } from "./controller.js";
import { caretOnEdgeLine, caretX, fillMention, fillObjectMention, followLink, objectMenuIcon, offsetAt, offsetOf, renderRich, selectionIn, typedLink, type MentionInfo } from "./dom.js";
import { SLASH_ITEMS, filterSlash, slashItemsFor, type SlashItem } from "./slash.js";
import { BlockIcon } from "./icons.js";
import { followSteps } from "./stepKeys.js";
import { SELECTION_ACTIONS, WRITE_ACTIONS, readableDiff, type AIAction, type AITurn, type EditorAI } from "../ui/ai.js";
import { findMentions, placeMention, type MentionItem } from "./mentions.js";
import { PresenceLayer, usePeers, useRealtime } from "./realtime.js";
import { highlightCode } from "./highlight.js";
import { MeetingBlock } from "./meeting.js";
import { anchorAt, CommentMark, CommentPlaces, useCommentPlaces } from "./comments.js";
import { attachBlockEditorProbe } from "../ui/probe.js";
import "../styles.css";
import "./blocks.css";

const isHtmlFile = (f: File) => f.type === "text/html" || /\.html?$/i.test(f.name);

/** Die jüngste Datei, die je Block gelesen wird: Eine früher gewählte, die später fertig wird, ersetzt sie nicht mehr. */
const htmlReads = new Map<string, File>();
/** Text einer HTML-Datei. `block`: dessen Code sie ersetzen soll. `undefined`: nicht lesbar (mit Hinweis) oder überholt. */
async function readHtmlFile(block: string | undefined, file: File, notify: (message: string) => void): Promise<string | undefined> {
  if (block) htmlReads.set(block, file);
  const latest = () => !block || htmlReads.get(block) === file;
  try {
    const text = await file.text();
    return latest() ? text : undefined;
  } catch {
    if (latest()) notify(`“${file.name}” couldn’t be read. Try again.`);
    return undefined;
  } finally {
    if (block && latest()) htmlReads.delete(block);
  }
}

/**
 * Einem gedrückten Zeiger folgen, bis er loslässt. Bricht das System die Geste ab oder verliert das Fenster den Fokus,
 * kommt `end(undefined)`: Dann gilt nichts von dem, was unterwegs zu sehen war.
 */
function followPointer(doc: Document, pointerId: number, move: (e: PointerEvent) => void, end: (e: PointerEvent | undefined) => void) {
  const mine = (fn: (e: PointerEvent) => void) => (e: PointerEvent) => { if (e.pointerId === pointerId) fn(e); };
  const onMove = mine(move), onUp = mine((e) => stop(e)), onCancel = mine(() => stop(undefined)), onBlur = () => stop(undefined);
  const stop = (e: PointerEvent | undefined) => {
    doc.removeEventListener("pointermove", onMove);
    doc.removeEventListener("pointerup", onUp);
    doc.removeEventListener("pointercancel", onCancel);
    doc.defaultView?.removeEventListener("blur", onBlur);
    end(e);
  };
  doc.addEventListener("pointermove", onMove);
  doc.addEventListener("pointerup", onUp);
  doc.addEventListener("pointercancel", onCancel);
  doc.defaultView?.addEventListener("blur", onBlur);
}

interface Ctx {
  ctrl: EditorController;
  store: WorkspaceStore;
  props: PageEditorProps;
  editable: boolean;
  places: CommentPlaces;
  /** Kurzer Hinweis unten im Fenster (z. B. „Moved to …“, abgelehnter Synced Block). */
  notify: (message: string) => void;
}
const EditorCtx = createContext<Ctx | null>(null);
/**
 * Der Kontext des Editors. Er bleibt derselbe, solange sich kein Wert der props ändert (`useStableProps`) – wer ihn
 * liest, zeichnet also nicht bei jeder Taste neu. Nur für Bausteine, die alles, was sie aus dem Store zeigen, selbst
 * abonnieren (`useBlock`, `useKids`, `useHasKids` …): Blockliste, Blockzeile, Rand, Textfeld. Die gibt es je Block
 * einmal; hingen sie am Zeichnen der Hülle, kostete jede Taste alle Blöcke der Seite (18.11.: 2 000 Blöcke ≈ 49 ms
 * je Taste in Chromium, 300 Blöcke in WebKit p50 83 ms).
 */
const useCtx = () => useContext(EditorCtx)!;
/** Meldet jedes Zeichnen, das von der Hülle kommt (ihre props sind dann ein neues Objekt), siehe `useLiveCtx`. */
const HostRenderCtx = createContext(new HostRenders());
/**
 * Wie `useCtx`, zeichnet aber wie bisher bei jedem Zeichnen der Hülle neu (die Seite zeichnet bei jeder Änderung am
 * Store und am Seitenverzeichnis). Für alle übrigen Bausteine: Sie lesen beim Zeichnen auch Dinge, die sie nicht
 * abonniert haben (Titel verlinkter Seiten, Dateien, Tabellenzeilen …), und es gibt sie nur vereinzelt je Seite.
 */
const useLiveCtx = () => {
  const host = useContext(HostRenderCtx);
  useSyncExternalStore(host.subscribe, host.get);
  return useContext(EditorCtx)!;
};

/** Dieselben props, solange kein Wert sich ändert (die Hülle reicht bei jedem Zeichnen ein neues Objekt). */
function useStableProps<T extends object>(props: T): T {
  const ref = useRef(props);
  const prev = ref.current as Record<string, unknown>, next = props as Record<string, unknown>;
  if (prev !== next) {
    const keys = Object.keys(next);
    if (keys.length !== Object.keys(prev).length || keys.some((k) => !Object.is(prev[k], next[k]))) ref.current = props;
  }
  return ref.current;
}

// MARK: Store-Abos (pro Block nur, was sich an ihm ändert)

const subs = new WeakMap<WorkspaceStore, (fn: () => void) => () => void>();
function storeSubscribe(store: WorkspaceStore) {
  let s = subs.get(store);
  if (!s) {
    s = (fn) => store.observe(() => fn());
    subs.set(store, s);
  }
  return s;
}
const useSelf = (store: WorkspaceStore, id: string) => useCallback((fn: () => void) => blockSubs(store).onBlock(id, fn), [store, id]);
const useKidList = (store: WorkspaceStore, id: string) => useCallback((fn: () => void) => blockSubs(store).onKids(id, fn), [store, id]);
const useBlock = (store: WorkspaceStore, id: string) => useSyncExternalStore(useSelf(store, id), () => store.blocks.get(id));
const useKids = (store: WorkspaceStore, id: string): string[] => {
  const key = useSyncExternalStore(useKidList(store, id), () =>
    store.children("b:" + id).filter((k) => store.blocks.get(k)?.trashedAt === undefined).join("\n"));
  return useMemo(() => (key ? key.split("\n") : []), [key]);
};
/** Hat der Block sichtbare Kinder? Eigenes Abo: ein neues Kind ändert den Block selbst nicht. */
const useHasKids = (store: WorkspaceStore, id: string): boolean => useSyncExternalStore(useCallback((fn: () => void) => {
  const subs = blockSubs(store), a = subs.onBlock(id, fn), b = subs.onKids(id, fn);
  return () => { a(); b(); };
}, [store, id]), () => {
  const b = store.blocks.get(id);
  return b !== undefined && cmd.visibleChildren(store, b).length > 0;
});
/** Welche Kinder nummerierte Listen sind (als Text): wechselt ein Nachbar den Typ, zählt die Liste neu. */
const useNumbering = (store: WorkspaceStore, parent: string): string => useSyncExternalStore(useKidList(store, parent), () => {
  let key = "";
  for (const k of store.children("b:" + parent)) {
    const b = store.blocks.get(k);
    if (b && b.trashedAt === undefined) key += b.type === "numberedList" ? "1" : "0";
  }
  return key;
});
const useSelected = (ctrl: EditorController, id: string) => useSyncExternalStore(ctrl.subscribe, () => ctrl.isSelected(id));

const PLACEHOLDER: Record<string, string> = {
  heading1: "Heading 1", heading2: "Heading 2", heading3: "Heading 3", heading4: "Heading 4", bulletedList: "List", numberedList: "List",
  todo: "To-do", toggle: "Toggle", quote: "Empty quote", callout: "Callout", code: "Code",
};

/** Textfeld der Auswahl. Beim Lesen hat es keinen Fokus; dort zählt, wo die Auswahl beginnt. */
function selectedField(doc: Document, editable: boolean): HTMLElement | null | undefined {
  if (editable) return doc.activeElement as HTMLElement | null;
  const sel = doc.getSelection();
  const node = sel?.rangeCount ? sel.getRangeAt(0).startContainer : undefined;
  return (node instanceof Element ? node : node?.parentElement)?.closest<HTMLElement>("[data-editable-id]");
}

/** Auswahl im Feld. Beim Lesen reicht sie oft darüber hinaus (Doppelklick auf das letzte Wort); dann zählt der Teil im Feld. */
function selectedText(field: HTMLElement, editable: boolean): { from: number; to: number } | undefined {
  if (editable) return selectionIn(field);
  const sel = field.ownerDocument.getSelection();
  if (!sel?.rangeCount) return undefined;
  const r = sel.getRangeAt(0);
  return { from: offsetOf(field, r.startContainer, r.startOffset), to: offsetOf(field, r.endContainer, r.endOffset) };
}

// MARK: Editor

// ref 72035782249b
/** Warum eine Datei nicht kam: ist sie zu groß, hilft kein zweiter Versuch, dann steht der Grund da. */
const notAdded = (file: File, e: unknown) => e instanceof Error && e.message.includes("is larger than") ? e.message : `“${file.name}” couldn’t be added. Try again.`;

export function BlockEditor(props: PageEditorProps) {
  const { store, pageID } = props;
  const editable = props.editable ?? true;
  const ctrl = useMemo(() => new EditorController(store, pageID), [store, pageID]);
  const rootRef = useRef<HTMLDivElement>(null);
  const [slash, setSlash] = useState<SlashState | undefined>();
  const [menu, setMenu] = useState<{ id: string; x: number; y: number; view?: "turn" } | undefined>();
  // BSD-407: Blockmenü „Move to“ – Zielseite wählen (MovePicker wie im alten Editor).
  const [moving, setMoving] = useState<string[] | undefined>();
  // BSD-407 Teil 3: Slash „Linked view of database“ – Datenbank wählen, Ansicht hinter (oder an Stelle von) Block `after`.
  const [linking, setLinking] = useState<{ after: string; replace: boolean } | undefined>();
  const databases = useMemo(() => props.databases ?? storeDatabases(store), [props.databases, store]);
  const pickDatabase = async (req: { after: string; replace: boolean }, db: DatabaseRef) => {
    setLinking(undefined);
    const before = plainText(store.blocks.get(req.after)?.text);
    let ok = store.databases.has(db.id);
    if (!ok && databases.include) ok = await databases.include(db.id).catch(() => false);
    const a = store.blocks.get(req.after);
    const made = ok && a ? createLinkedView(store, db.id, a.parent, "table", { position: { after: req.after } }) : undefined;
    if (!made) { notify("Couldn’t add the database. Try again."); return; }
    // Während die Datenbank geholt wurde, kann in der Zeile etwas gelandet sein: dann bleibt sie stehen.
    if (req.replace && isEmptyLine(store, req.after)) store.transact("Remove empty block", (tx) => tx.remove(`block:${req.after}`));
    // Wer während des Ladens weiterschreibt, behält seine Schreibmarke: Sonst löschte die nächste Rücktaste die Ansicht.
    const active = rootRef.current?.ownerDocument.activeElement;
    const writing = active?.matches("[contenteditable]:not([contenteditable=false]), input, textarea");
    if (writing && (ctrl.caret?.id !== req.after || plainText(store.blocks.get(req.after)?.text) !== before)) return;
    ctrl.select([made.blockID]);
  };
  // Nach dem Schließen des Blockmenüs (Fokus lag im Suchfeld): Fokus zurück auf den Rahmen, solange Blöcke gewählt sind.
  const closeMenu = useCallback(() => {
    setMenu(undefined);
    setTimeout(() => {
      const root = rootRef.current;
      const active = root?.ownerDocument.activeElement;
      if (root && ctrl.selected.length && (!active || active === root.ownerDocument.body)) root.focus({ preventScroll: true });
    }, 0);
  }, [ctrl]);
  const [toolbar, setToolbar] = useState<{ x: number; y: number } | undefined>();
  // BSD-407 Teil 6.6: „Ask AI“ (Leertaste auf leerer Zeile, Slash, Formatleiste) – nur mit `props.ai` (AI-Schalter an)
  const [aiReq, setAIReq] = useState<AIState | undefined>();
  const slashItems_ = useMemo(() => slashItemsFor(props.ai !== undefined, props.hiddenBlocks), [props.ai, props.hiddenBlocks]);
  const slashAll = useRef(slashItems_);
  slashAll.current = slashItems_;
  const openAI = (anchor: string, selection?: Caret) => {
    const el = rootRef.current?.querySelector<HTMLElement>(`[data-block-id="${CSS.escape(anchor)}"] > .bx2-row`);
    const r = el?.getBoundingClientRect();
    const whole = selection ? plainText(store.blocks.get(selection.id)?.text) : "";
    const text = selection ? whole.slice(selection.from, selection.to) : undefined;
    setToolbar(undefined);
    setAIReq({ key: ++requests, anchor, ...(selection && text ? { selection: { ...selection, text, whole } } : {}), x: r?.left ?? 100, y: (r?.bottom ?? 100) + 6 });
  };
  const slashRef = useRef(slash);
  slashRef.current = slash;
  const [mention, setMention] = useState<MentionState | undefined>();
  const mentionRef = useRef(mention);
  mentionRef.current = mention;
  const [link, setLinkState] = useState<{ caret: Caret; /** Text des Blocks beim Öffnen. */ whole: string; x: number; y: number; value: string } | undefined>();

  useLayoutEffect(() => {
    ctrl.root = rootRef.current;
    return () => { ctrl.root = null; };
  }, [ctrl]);

  // BSD-319: „Report a problem“ – die Shell zeichnet Transaktionen der Seite und die Schreibmarke auf (ohne Sonde: nichts).
  useEffect(() => attachBlockEditorProbe({
    rootID: pageID,
    store,
    selection: () => {
      if (ctrl.selected.length) return { type: "blocks", anchor: 0, head: 0, blocks: [...ctrl.selected] };
      const root = rootRef.current;
      const active = root?.ownerDocument.activeElement;
      const field = active && root?.contains(active) ? active.closest<HTMLElement>("[data-editable-id]") : null;
      const id = field?.dataset.editableId;
      const s = field && id ? selectionIn(field) : undefined;
      if (id && s) return { type: "text", block: id, anchor: s.backward ? s.to : s.from, head: s.backward ? s.from : s.to };
      if (ctrl.caret) return { type: "text", block: ctrl.caret.id, anchor: ctrl.caret.from, head: ctrl.caret.to };
      return { type: "none", anchor: 0, head: 0 };
    },
    setSelection: (sel) => {
      if (sel.type === "blocks") {
        const ids = (sel.blocks ?? []).filter((id) => store.blocks.has(id));
        if (ids.length) ctrl.select(ids);
        return ids.length > 0;
      }
      if (!sel.block || !store.blocks.has(sel.block)) return false;
      ctrl.setCaret({ id: sel.block, from: Math.min(sel.anchor, sel.head), to: Math.max(sel.anchor, sel.head) });
      return true;
    },
    selectedBlocks: () => ctrl.selected,
  }), [ctrl, store, pageID]);

  // Titel ↔ Text wie Notion (PageView): „bx:focus“ kommt vom Titel (Enter, ↓, Klick unter die Seite).
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const on = (e: Event) => {
      const d = (e as CustomEvent<{ at: "start" | "end"; insert?: boolean; text?: string; title?: { full: string; before: string }; titled?: boolean }>).detail;
      e.preventDefault();
      const order = ctrl.order();
      if (d.at === "start") {
        if (d.insert && editable) {
          const insert = () => cmd.insertBlock(store, { inside: pageID, at: "start" }, "text", d.text ? { text: d.text } : {});
          const t = d.title;
          if (t && store.blocks.get(pageID)?.type === "page") {
            // Enter mitten im Titel: Titel und neue Zeile sind ein Schritt. Als zwei Schritte nahm ⌘Z nur die Zeile zurück,
            // und die Wörter hinter der Schreibmarke waren weg. Das eben Getippte kann hier noch fehlen: erst nachziehen.
            store.atomic("Rename", () => renamePage(store, pageID, t.full), { undoable: false });
            run(store.atomic("Split title", () => { renamePage(store, pageID, t.before); return insert(); }));
            d.titled = true;
          } else run(insert());
          const f = store.children("b:" + pageID)[0];
          if (f) ctrl.setCaret({ id: f, from: 0, to: 0 });
          return;
        }
        const first = order.find((x) => cmd.isTextBlock(store.blocks.get(x)));
        if (first) ctrl.setCaret({ id: first, from: 0, to: 0 });
        else if (editable) run(cmd.insertBlock(store, { inside: pageID, at: "start" }, "text"));
        return;
      }
      onTailClick();
    };
    root.addEventListener("bx:focus", on);
    return () => root.removeEventListener("bx:focus", on);
  });
  /** Am Anfang der Seite nach oben: in den Titel (PageView fängt „bx:leave-top“). */
  const leaveTop = (): boolean => !(rootRef.current?.dispatchEvent(new CustomEvent("bx:leave-top", { bubbles: true, cancelable: true })) ?? true);

  // BSD-407 Teil 3: Fokus in einer Einbettung (Zelle einer Inline-Datenbank, Bildunterschrift …) beendet die Blockauswahl
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const onFocusIn = (e: FocusEvent) => {
      const t = e.target instanceof Element ? e.target : null;
      if (t?.closest("[data-embed]") && !t.closest(".bx2-menu")) ctrl.clearSelection();
    };
    root.addEventListener("focusin", onFocusIn);
    return () => root.removeEventListener("focusin", onFocusIn);
  }, [ctrl]);

  // BSD-407 Teil 3: schwebende Gliederung am rechten Rand wie im alten Editor (PageOutline misst die Blöcke im Rahmen)
  const [rootEl, setRootEl] = useState<HTMLDivElement | null>(null);
  useEffect(() => setRootEl(rootRef.current), []);

  // BSD-407 Teil 3: Erwähnungen zeigen Titel, Icon und Papierkorb live (Seitenverzeichnis der Hülle, Phosphor-Icons)
  const propsRef = useRef(props);
  propsRef.current = props;
  useEffect(() => {
    let frame = 0;
    const refresh = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => { frame = 0; refreshMentions(rootRef.current, propsRef.current); });
    };
    const offs = [onPhosphorLoaded(refresh), props.pages?.subscribe(refresh), props.objects?.subscribe?.(refresh)];
    return () => { cancelAnimationFrame(frame); for (const off of offs) off?.(); };
  }, [props.pages, props.objects]);

  // BSD-101: zu einem Block springen. Mit einem Ziel steht die ganze Seite schon da (`whole` in BlockList).
  useEffect(() => {
    if (!props.focusBlock) return;
    const el = rootRef.current?.querySelector<HTMLElement>(`[data-block-id="${CSS.escape(props.focusBlock)}"]`);
    if (!el) return;
    el.scrollIntoView({ block: "center" });
    el.classList.add("bx2-flash");
    const t = setTimeout(() => el.classList.remove("bx2-flash"), 1600);
    return () => clearTimeout(t);
  }, [props.focusBlock]);

  const run = useCallback((f: EditorFocus | undefined) => ctrl.apply(f), [ctrl]);
  // BSD-407 Teil 4: Hinweis am Editor (wie im alten Editor), verschwindet nach ein paar Sekunden
  const [notice, setNotice] = useState<string | undefined>();
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const notify = useCallback((message: string) => {
    setNotice(message);
    clearTimeout(noticeTimer.current);
    noticeTimer.current = setTimeout(() => setNotice(undefined), 5000);
  }, []);
  useEffect(() => () => clearTimeout(noticeTimer.current), []);
  /** ⌘B/⌘I/… über die Auswahl im Block (ohne Auswahl: nichts – das übernimmt „stored“). */
  const format = (c: Caret, key: cmd.MarkKey) => (c.from === c.to ? undefined : cmd.formatText(store, [R(c)], key));

  // MARK: Eingabe (beforeinput – das Modell entscheidet, das DOM folgt)

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const idOf = (t: EventTarget | null) => (t instanceof Element ? t.closest<HTMLElement>("[data-editable-id]")?.dataset.editableId : undefined);

    const onBeforeInput = (e: InputEvent) => {
      const id = idOf(e.target);
      if (!id) return;
      if (!editable) { e.preventDefault(); return; }
      if (e.inputType === "insertCompositionText" || e.inputType === "insertFromComposition" || e.inputType === "deleteCompositionText") return;
      const c = ctrl.readCaret(id);
      if (!c) return;
      const el = ctrl.editable(id)!;
      const tr = e.getTargetRanges?.()[0];
      const target: Caret = tr ? { id, from: offsetOf(el, tr.startContainer, tr.startOffset), to: offsetOf(el, tr.endContainer, tr.endOffset) } : c;
      e.preventDefault();
      switch (e.inputType) {
        case "insertText": {
          const data = e.data ?? "";
          // BSD-407 Teil 6.6: Leertaste auf leerer Textzeile öffnet „Ask AI“ (wie im alten Editor, nur mit eingerichtetem Modell)
          const ai = propsRef.current.ai;
          if (data === " " && ai && ai.available?.() !== false && c.from === 0 && c.to === 0 && store.blocks.get(id)?.type === "text" && textLen(store, id) === 0) {
            openAI(id);
            break;
          }
          // BSD-90 Teil 2 / BSD-407 Teil 3: „[[Titel]]“ fertig getippt → Seiten-Erwähnung (vorhandene oder neue Seite)
          const wiki = data === "]" && c.from === c.to && props.pages && store.blocks.get(id)?.type !== "code" ? wikilinkBefore(plainText(store.blocks.get(id)?.text).slice(0, c.from)) : undefined;
          if (wiki) {
            setMention(undefined);
            run(cmd.replaceText(store, { blockId: id, from: wiki.start, to: c.from }, "", { coalesce: null }));
            void resolveWikilink(id, wiki.start, wiki.title);
            break;
          }
          const st = ctrl.stored && ctrl.stored.id === c.id && ctrl.stored.at === c.from && c.from === c.to ? ctrl.stored.marks : undefined;
          const f = cmd.replaceText(store, R(c), data, st !== undefined ? { marks: (st ?? {}) as cmd.Marks } : {});
          const pos = f && "offset" in f ? f.offset : undefined;
          if (st !== undefined && pos !== undefined) ctrl.stored = { id: c.id, at: pos, marks: st };
          else ctrl.stored = undefined;
          run(f);
          // Kürzel am Blockanfang („## “, „- “, „---“, „```“), sonst Inline-Markdown beim schließenden Zeichen
          const block = pos !== undefined && (data === " " || data === "-" || data === "`") ? cmd.applyMarkdownShortcut(store, c.id, pos) : undefined;
          if (block) run(block);
          else if (pos !== undefined && (data === "*" || data === "`" || data === "~" || data === "_")) {
            const s = cmd.applyInlineMarkdown(store, c.id, pos);
            if (s) {
              run(s);
              if ("offset" in s) ctrl.stored = { id: s.blockId, at: s.offset, marks: null };
            }
          }
          menusAfter(id, data, pos, !!block);
          break;
        }
        case "insertReplacementText": {
          const t = e.dataTransfer?.getData("text/plain") ?? e.data ?? "";
          run(cmd.replaceText(store, R(target), t, { coalesce: null }));
          break;
        }
        case "insertParagraph":
          run(cmd.splitBlock(store, c.id, c.from, c.to));
          break;
        case "insertLineBreak":
          run(cmd.replaceText(store, R(c), "\n"));
          break;
        case "deleteContentBackward":
          run(cmd.deleteBackward(store, R(c)));
          if (slashRef.current) updateSlash(id);
          if (mentionRef.current) updateMention(id);
          break;
        case "deleteContentForward":
          run(cmd.deleteForward(store, R(c)));
          break;
        case "deleteWordBackward": case "deleteSoftLineBackward": case "deleteHardLineBackward":
        case "deleteWordForward": case "deleteSoftLineForward": case "deleteHardLineForward": case "deleteContent": case "deleteByCut":
          if (target.from !== target.to) run(cmd.deleteBackward(store, R(target)));
          else run(e.inputType.endsWith("Forward") ? cmd.deleteForward(store, R(c)) : cmd.deleteBackward(store, R(c)));
          if (slashRef.current) updateSlash(id);
          break;
        case "formatBold": run(format(c, "b")); break;
        case "formatItalic": run(format(c, "i")); break;
        case "formatUnderline": run(format(c, "u")); break;
        case "formatStrikeThrough": run(format(c, "s")); break;
        case "historyUndo": undo(); break;
        case "historyRedo": redo(); break;
        case "insertFromDrop": {
          const t = e.dataTransfer?.getData("text/plain");
          if (t) run(cmd.replaceText(store, R(target), t.replace(/\r\n?/g, "\n"), { coalesce: null }));
          break;
        }
        default:
          break;
      }
    };

    /** Nach getipptem Text: „/“ und „@“ öffnen ihr Menü, ein offenes sucht weiter. */
    const menusAfter = (id: string, data: string, pos: number | undefined, block = false) => {
      const b = store.blocks.get(id), text = plainText(b?.text);
      // Nur am Anfang eines Wortes und nie im Code (wie in der iPhone-App): „ada@example.com“, „100 km/h“ und
      // „@media“ sind Text. Sonst nähme das nächste Enter einen Eintrag aus dem Menü.
      const starts = pos !== undefined && b?.type !== "code" && (pos === 1 || /[\s(]/.test(text[pos - 2] ?? ""));
      if (data === "/" && starts && !block) openSlash(id, pos - 1);
      else if (slashRef.current) updateSlash(id);
      if (data === "@" && starts && props.pages) openMention(id, pos - 1);
      else if (data === "[" && pos !== undefined && pos >= 2 && b?.type !== "code" && props.pages && text[pos - 2] === "[") openMention(id, pos - 2, "[[");
      else if (mentionRef.current) updateMention(id);
    };

    const onCompositionStart = (e: CompositionEvent) => {
      const id = idOf(e.target);
      if (!id) return;
      ctrl.composing = id;
      ctrl.composeStart = ctrl.readCaret(id);
    };
    const onCompositionEnd = (e: CompositionEvent) => {
      const id = idOf(e.target);
      ctrl.composing = undefined;
      const start = ctrl.composeStart;
      ctrl.composeStart = undefined;
      if (!id || !start || start.id !== id) return;
      const el = ctrl.editable(id);
      if (e.data) {
        const f = cmd.replaceText(store, R(start), e.data);
        run(f);
        // Tottasten der deutschen Tastatur („`“, „´“ + e) kommen als Komposition: Kürzel und Menüs gelten auch dann.
        const pos = f && "offset" in f ? f.offset : undefined;
        if (pos === undefined) return;
        const block = e.data === "`" ? cmd.applyMarkdownShortcut(store, id, pos) : undefined;
        const s = block || (e.data !== "`" && e.data !== "~") ? undefined : cmd.applyInlineMarkdown(store, id, pos);
        if (block) run(block);
        else if (s) {
          run(s);
          if ("offset" in s) ctrl.stored = { id: s.blockId, at: s.offset, marks: null };
        }
        menusAfter(id, e.data, pos, !!block);
      }
      else if (el) {
        renderRich(el, store.blocks.get(id)?.text, atomRenderer(props));
        ctrl.setCaret(start);
      }
    };

    // BSD-407 Teil 3: ⇧⌘V fügt als Klartext ein (wie im alten Editor): die Taste merkt sich die Zeit, das folgende
    // „paste“ gilt dann als Klartext (`plainOnly`: keine Überschrift, keine Liste aus Markdown-Zeichen, kein HTML).
    let plainPasteAt = 0;
    const onPlainKey = (e: KeyboardEvent) => {
      if (e.shiftKey && (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "v") plainPasteAt = Date.now();
    };
    const onPaste = (e: ClipboardEvent) => {
      paste(e);
      // Eingefügtes gehört wie Getipptes zur Suche eines offenen Menüs
      const open = slashRef.current?.id ?? mentionRef.current?.id;
      if (open === undefined) return;
      if (slashRef.current) updateSlash(open);
      if (mentionRef.current) updateMention(open);
    };
    const paste = (e: ClipboardEvent) => {
      const id = idOf(e.target);
      const data = e.clipboardData;
      const plainOnly = Date.now() - plainPasteAt < 1000;
      plainPasteAt = 0;
      if (!data || !editable || ownsInput(e.target)) return;
      const anchor = id ?? ctrl.selected[ctrl.selected.length - 1];
      if (!anchor) return;
      e.preventDefault();
      let based: cmd.BasedClipboard | undefined;
      try {
        const raw = data.getData(cmd.BASED_CLIPBOARD_MIME);
        const v: unknown = raw ? JSON.parse(raw) : undefined;
        if (cmd.isBasedClipboard(v)) based = v;
      } catch { based = undefined; }
      const text = data.getData("text/plain");
      const html = data.getData("text/html");
      // BSD-407: „based-sync:<id>“ (Copy and sync) → synchronisierte Kopie hinter dem Block (leere Zeile: an ihrer Stelle)
      const syncSrc = !based ? syncSourceFromClipboard(text) : undefined;
      if (syncSrc) { void pasteSynced(anchor, syncSrc); return; }
      const files = !html && !based ? Array.from(data.files ?? []) : [];
      if (files.length && props.uploadFile) { insertFiles(anchor, files); return; }
      const content: cmd.PasteContent = plainOnly ? { text: text || undefined, plainOnly: true } : { based, text: text || undefined, html: html || undefined };
      const opts = { pageExists: (x: string) => store.blocks.has(x) || props.pages?.get(x) !== undefined };
      const c = id ? ctrl.readCaret(id) : undefined;
      if (!c) { run(cmd.insertContentAfter(store, anchor, content, opts)); return; }
      // Etappe 1 (12.12.2026): ein Link auf eine Seite (`based://page/<id>`, App-Adresse mit `#page-<id>`) wird zur
      // Erwähnung, wie @ – so wird „Copy link“ aus Seitenleiste, Rechtsklick oder Chat hier wieder ein Verweis.
      const linked = !based && !plainOnly && c.from === c.to ? pageIDOfLink(text) : undefined;
      const linkedTitle = linked ? props.pages?.get(linked)?.title ?? (store.blocks.has(linked) ? plainText(store.blocks.get(linked)!.text) : undefined) : undefined;
      if (linked && linkedTitle !== undefined) {
        run(cmd.replaceText(store, R(c), [{ t: linkedTitle || "Untitled", m: {}, mention: { page: { _0: linked } } }], { coalesce: null }));
        return;
      }
      // URL über markiertem Text: Link setzen (wie Notion)
      if (!plainOnly && c.from !== c.to && /^https?:\/\/\S+$/.test(text.trim())) { run(cmd.formatText(store, [R(c)], "link", text.trim())); return; }
      // BSD-407: nackte URL in eine leere Zeile → Web-Bookmark (wie der alte Editor; Vorschau holt der Block selbst)
      const blk = store.blocks.get(c.id);
      if (!based && !plainOnly && /^https?:\/\/\S+$/.test(text.trim()) && blk?.type === "text" && plainText(blk.text).length === 0) {
        const f = cmd.convertEmptyBlock(store, c.id, "bookmark", { url: text.trim() });
        if (f) { run(f); return; }
      }
      // Nackte URL mitten im Text: ein Link, kein toter Text (außer in Code und bei „Paste as plain text“)
      if (!based && !plainOnly && blk && blk.type !== "code" && /^https?:\/\/\S+$/.test(text.trim())) {
        run(cmd.replaceText(store, R(c), [{ t: text.trim(), m: { link: text.trim() } }], { coalesce: null }));
        return;
      }
      run(cmd.insertContent(store, R(c), content, opts));
    };

    const pasteSynced = async (anchor: string, source: string) => {
      if (!store.blocks.has(source) && props.loadSynced) await props.loadSynced(source).catch(() => false);
      const problem = syncedPasteProblem(store, source, pageID);
      if (problem) { notify(PASTE_PROBLEMS[problem]); return; }
      const original = syncedOriginal(store, source)!;
      const a = store.blocks.get(anchor);
      const empty = a?.type === "text" && plainText(a.text).length === 0 && store.children("b:" + anchor).length === 0;
      const f = empty ? cmd.convertEmptyBlock(store, anchor, "syncedBlock", { syncSource: original }) : cmd.insertBlock(store, { after: anchor }, "syncedBlock", { props: { syncSource: original } });
      if (f) run(f);
    };

    // Dateien einfügen (Zwischenablage, Ablegen): je Datei ein Block ihrer Art sofort, Hochladen danach
    const insertFiles = (anchor: string, files: readonly File[]): string => {
      let after = anchor;
      for (const file of files) {
        const type = fileBlockType(file);
        const a = store.blocks.get(after);
        const empty = after === anchor && a?.type === "text" && plainText(a.text).length === 0;
        const f = empty ? cmd.convertEmptyBlock(store, after, type) : cmd.insertBlock(store, { after }, type);
        if (!f) return after;
        run(f);
        after = f.blockId;
        const release = props.keepOpen?.();
        void props.uploadFile?.(file, f.blockId)
          .then((url) => {
            // Inzwischen von Hand ein anderes gewählt: Das spätere gilt, auch wenn dieses hier länger lud (Astra, R8-007).
            const now = store.blocks.get(f.blockId)?.props;
            if (now?.asset || now?.url) return;
            cmd.setBlockProps(store, [f.blockId], uploadedProps(url, file), type === "image" ? "Add image" : "Upload");
          })
          .catch((e: unknown) => notify(notAdded(file, e)))
          .finally(release);
      }
      return after;
    };
    // Abgelegte Dateien in ihrer Reihenfolge. BSD-535: eine HTML-Datei (z. B. ein exportiertes Artefakt) wird ein
    // HTML-Block mit dem Ergebnis; auf einem Codeblock abgelegt, ersetzt die erste dessen Code.
    const dropFiles = async (at: string | undefined, files: readonly File[]) => {
      const code = at !== undefined && store.blocks.get(at)?.type === "code";
      const pages = new Map<File, string>();
      if (files.some(isHtmlFile)) {
        const release = props.keepOpen?.();
        try {
          for (const [i, file] of files.entries()) {
            if (!isHtmlFile(file)) continue;
            const html = await readHtmlFile(code && i === 0 ? at : undefined, file, notify);
            if (html !== undefined) pages.set(file, html);
          }
        } finally { release?.(); }
      }
      const there = at !== undefined && store.blocks.get(at)?.trashedAt === undefined && store.blocks.has(at) ? at : undefined;
      let after = there ?? ctrl.order().at(-1);
      for (const [i, file] of files.entries()) {
        const html = pages.get(file);
        if (isHtmlFile(file) ? html === undefined : !props.uploadFile) {
          if (!isHtmlFile(file)) notify(`“${file.name}” can’t be added here.`);
          continue;
        }
        // Ganz leere Seite: Die Datei ist ihr erster Block
        if (after === undefined) {
          const first = cmd.insertBlock(store, { inside: pageID }, "text");
          if (!first) return;
          after = first.blockId;
        }
        if (html === undefined) { after = insertFiles(after, [file]); continue; }
        const f = cmd.placeHTMLFile(store, after, html, { replace: code && i === 0 && after === there });
        if (!f) { notify("This HTML file is too large (over 2 MB)."); continue; }
        run(f);
        after = f.blockId;
      }
    };
    // Markierten Text ziehen: der Browser würde an der neuen Stelle einfügen, ohne ihn an der alten wegzunehmen (jede
    // seiner Änderungen hält der Editor an). Also macht der Editor beides selbst, in einem Schritt.
    let dragged: Caret | undefined;
    const onDragStart = (e: DragEvent) => {
      const id = idOf(e.target instanceof Element ? e.target : (e.target as Node | null)?.parentElement ?? null);
      const c = id && editable && !e.dataTransfer?.files.length ? ctrl.readCaret(id) : undefined;
      dragged = c && c.from !== c.to ? c : undefined;
    };
    const onDragEnd = () => { dragged = undefined; };
    const dropText = (e: DragEvent): boolean => {
      const from = dragged;
      dragged = undefined;
      const id = idOf(e.target), el = id ? ctrl.editable(id) : undefined;
      // Mit ⌥ (Strg) wird kopiert: das kann der Browser.
      if (!from || !id || !el || e.altKey || e.ctrlKey) return false;
      const offset = offsetAt(el, e.clientX, e.clientY);
      if (offset === undefined) return false;
      e.preventDefault();
      run(cmd.moveText(store, { blockId: from.id, from: from.from, to: from.to }, { blockId: id, offset }));
      return true;
    };
    const onDrop = (e: DragEvent) => {
      if (dropText(e)) return;
      let files = Array.from(e.dataTransfer?.files ?? []);
      if (!files.length || !editable) return;
      // Das erste Bild auf einem Bildblock ersetzt oder füllt ihn (ImageBlock), die übrigen kommen darunter
      if (props.uploadFile && files[0]!.type.startsWith("image/") && e.target instanceof Element && e.target.closest("figure.bx2-image")) files = files.slice(1);
      if (!files.length || (!props.uploadFile && !files.some(isHtmlFile))) return;
      e.preventDefault();
      void dropFiles(e.target instanceof Element ? e.target.closest<HTMLElement>("[data-block-id]")?.dataset.blockId : undefined, files);
    };
    const onDragOver = (e: DragEvent) => {
      if (!editable || !e.dataTransfer?.types.includes("Files")) return;
      // Bilder nur mit Hochladen; HTML-Dateien (BSD-535) immer – sonst öffnete der Browser die Datei selbst
      if (props.uploadFile || Array.from(e.dataTransfer.items ?? []).some((i) => i.type === "text/html")) e.preventDefault();
    };

    const onCopy = (e: ClipboardEvent) => {
      if (!ctrl.selected.length || !e.clipboardData || ownsInput(e.target)) return;
      e.preventDefault();
      writeBlocksClipboard(store, ctrl.selected, e.clipboardData);
      if (e.type === "cut" && editable) {
        const f = cmd.deleteBlocks(store, ctrl.selected);
        ctrl.clearSelection();
        run(f);
      }
    };

    root.addEventListener("beforeinput", onBeforeInput);
    root.addEventListener("compositionstart", onCompositionStart);
    root.addEventListener("compositionend", onCompositionEnd);
    root.addEventListener("paste", onPaste);
    root.addEventListener("keydown", onPlainKey, true);
    // ⌘A außerhalb des Editors (Seitenrand, Titel, nichts im Fokus): die Shell bittet um „alle Blöcke“.
    const onSelectAll = () => {
      const all = ctrl.order();
      if (all.length === 0) return;
      ctrl.select(all);
      root.focus({ preventScroll: true });
    };
    root.addEventListener("based:select-all-blocks", onSelectAll);
    root.addEventListener("copy", onCopy);
    root.addEventListener("cut", onCopy);
    root.addEventListener("dragstart", onDragStart);
    root.addEventListener("dragend", onDragEnd);
    root.addEventListener("drop", onDrop);
    root.addEventListener("dragover", onDragOver);
    return () => {
      root.removeEventListener("beforeinput", onBeforeInput);
      root.removeEventListener("compositionstart", onCompositionStart);
      root.removeEventListener("compositionend", onCompositionEnd);
      root.removeEventListener("paste", onPaste);
      root.removeEventListener("based:select-all-blocks", onSelectAll);
      root.removeEventListener("keydown", onPlainKey, true);
      root.removeEventListener("copy", onCopy);
      root.removeEventListener("cut", onCopy);
      root.removeEventListener("dragstart", onDragStart);
      root.removeEventListener("dragend", onDragEnd);
      root.removeEventListener("drop", onDrop);
      root.removeEventListener("dragover", onDragOver);
    };
  }, [ctrl, store, pageID, editable]);

  // Schreibt ein anderes Fenster im selben Block, wandert die eigene Schreibmarke mit ihrem Wort mit
  useEffect(() => store.observe((c) => {
    const id = ctrl.caret?.id;
    if (c.origin !== "remote" || !id || !c.keys.includes(`block:${id}` as (typeof c.keys)[number])) return;
    ctrl.textArrived(id, plainText(store.blocks.get(id)?.text));
  }), [store, ctrl]);

  // Nach Undo/Redo bleibt die Schreibmarke, wo sie war; ist ihr Block weg (z. B. Einfügen zurückgenommen), kommt sie
  // ans Ende des letzten Textblocks – der Fokus bleibt im Editor, das nächste ⌘⇧Z/⌘Z kommt an (BSD-407 Teil 3)
  const restoreCaret = (keep: Caret | undefined) => {
    if (keep && store.blocks.get(keep.id)?.trashedAt === undefined && store.blocks.has(keep.id)) { ctrl.setCaret(clampCaret(store, keep)); return; }
    if (!keep) return;
    const texts = ctrl.order().filter((x) => cmd.isTextBlock(store.blocks.get(x)));
    const last = texts[texts.length - 1];
    if (last) ctrl.setCaret(endCaret(store, last));
    else rootRef.current?.focus({ preventScroll: true });
  };
  const undo = () => {
    const keep = ctrl.caret;
    store.undo();
    restoreCaret(keep);
  };
  const redo = () => {
    const keep = ctrl.caret;
    store.redo();
    restoreCaret(keep);
  };

  // MARK: Slash-Menü

  const openSlash = (id: string, at: number) => {
    const el = ctrl.editable(id);
    if (!el) return;
    setSlash({ id, at, query: "", index: 0, ...menuAnchor(el) });
  };
  const updateSlash = (id: string) => {
    const s = slashRef.current;
    if (!s || s.id !== id) return;
    const text = plainText(store.blocks.get(id)?.text);
    const c = ctrl.caret;
    if (!c || c.from <= s.at || text[s.at] !== "/") { setSlash(undefined); return; }
    const query = text.slice(s.at + 1, c.from);
    if (/\s\s/.test(query) || query.length > 24) { setSlash(undefined); return; }
    setSlash({ ...s, query, index: 0 });
  };
  /** Erstes Textfeld eines eingebetteten Blocks (Titel der Inline-Datenbank), sobald er gezeichnet ist. Steht die
   *  Schreibmarke inzwischen woanders (anderer Titel, anderer Block), bleibt sie dort: sonst landet der Text im neuen Feld. */
  const focusEmbedField = (id: string, tries = 20, held = document.activeElement) => {
    const active = document.activeElement;
    if (active && active !== held && active !== document.body && active !== rootRef.current) return;
    const field = rootRef.current?.querySelector<HTMLElement>(`[data-block-id="${CSS.escape(id)}"] [data-embed] textarea, [data-block-id="${CSS.escape(id)}"] [data-embed] input[type="text"]`);
    if (field) field.focus();
    else if (tries > 0) setTimeout(() => focusEmbedField(id, tries - 1, held), 50);
  };
  const chooseSlash = (item: SlashItem) => {
    const s = slashRef.current;
    setSlash(undefined);
    if (!s) return;
    noteBreadcrumb("slash " + item.label); // BSD-418: fester Name, kein Inhalt
    const b = store.blocks.get(s.id);
    if (!b) return;
    // Ein anderer hat davor geschrieben oder „/…“ ist weg: nur das eigene Getippte verschwindet, nie fremder Text.
    const typed = "/" + s.query;
    const at = typedAt(plainText(b.text), s.at, typed, ctrl.caret?.id === s.id ? ctrl.caret.from : undefined);
    if (at === undefined) return;
    cmd.replaceText(store, { blockId: s.id, from: at, to: at + typed.length }, "");
    const empty = textLen(store, s.id) === 0;
    // Ersetzt (also entfernt) wird der Block nur ohne eingerückte Blöcke darunter, sonst verlören sie ihren Platz.
    const bare = empty && store.children("b:" + s.id).length === 0;
    if (item.ai) {
      ctrl.setCaret({ id: s.id, from: at, to: at });
      setTimeout(() => openAI(s.id), 0);
      return;
    }
    if (item.inline === "equation") {
      // erst nach dem Enter des Slash-Menüs öffnen, sonst nimmt das Textfeld den Fokus gleich wieder
      ctrl.setCaret({ id: s.id, from: at, to: at });
      setTimeout(() => openEquation(s.id, at, at, ""), 0);
      return;
    }
    if (item.page) {
      const created = item.page(store, bare ? s.id : undefined, s.id);
      if (created && props.onOpenPage) props.onOpenPage(created);
      return;
    }
    if (item.columns) {
      run(cmd.insertColumns(store, s.id, item.columns, bare));
      return;
    }
    if (item.linkDatabase) {
      setLinking({ after: s.id, replace: bare });
      return;
    }
    if (item.create) {
      const created = item.create(store, s.id, bare);
      if (created && item.caret) ctrl.setCaret({ id: created, from: 0, to: 0 });
      // Tabelle: gleich in die erste Zelle, sonst ginge das Getippte an ihr vorbei
      else if (created && item.type === "table") requestAnimationFrame(() => rootRef.current?.querySelector<HTMLElement>(`[data-block-id="${created}"] [data-cell="0:0"]`)?.focus());
      else if (created) ctrl.select([created]);
      // Neue Datenbank: gleich benennen. Ohne das gingen die nächsten Tasten ins Leere (der Block war nur markiert).
      if (created && item.type === "databaseInline") focusEmbedField(created);
      return;
    }
    const f = empty ? cmd.convertEmptyBlock(store, s.id, item.type, item.props ?? {}) : cmd.insertBlock(store, { after: s.id }, item.type, item.props ? { props: item.props } : {});
    if (item.setup && f && "blockId" in f) freshButtons.add(f.blockId);
    run(f);
  };

  // MARK: Inline-Gleichung (BSD-407)

  const [eqEdit, setEqEdit] = useState<{ key: number; id: string; from: number; to: number; whole: string; value: string; x: number; y: number } | undefined>();
  const openEquation = (id: string, from: number, to: number, value: string) => {
    const el = ctrl.editable(id);
    const atom = el && to > from ? [...el.querySelectorAll<HTMLElement>(".bx2-eq")].find((a) => offsetOf(el, a, 0) === from) : undefined;
    const r = (atom ?? el)?.getBoundingClientRect();
    const sel = !atom ? el?.ownerDocument.getSelection() : null;
    const caret = sel?.rangeCount ? sel.getRangeAt(0).getBoundingClientRect() : undefined;
    const box = caret && (caret.width || caret.height) ? caret : r;
    setEqEdit({ key: ++requests, id, from, to, whole: plainText(store.blocks.get(id)?.text), value, x: box?.left ?? 100, y: (box?.bottom ?? 100) + 6 });
  };
  const commitEquation = (value: string | undefined) => {
    const e = eqEdit;
    setEqEdit(undefined);
    if (!e) return;
    const v = value?.trim();
    const now = rebaseRange(e.whole, plainText(store.blocks.get(e.id)?.text), e.from, e.to);
    if (!now) return;
    if (v === undefined || (v === "" && now.from === now.to)) { ctrl.setCaret({ id: e.id, from: now.to, to: now.to }); return; }
    run(cmd.replaceText(store, { blockId: e.id, ...now }, v ? [{ t: v, m: {}, eq: v }] : "", { coalesce: null }));
  };

  // MARK: @-Erwähnungen

  const openMention = (id: string, at: number, trigger: "@" | "[[" = "@") => {
    const el = ctrl.editable(id);
    if (!el) return;
    const st: MentionState = { id, at, trigger, query: "", index: 0, ...menuAnchor(el), items: [] };
    mentionRef.current = st;
    setMention(st);
    void searchMention(st);
  };
  const mentionsFor = (st: MentionState) => findMentions(store, pageID, st.query, { pages: props.pages, objects: props.objects, wiki: st.trigger === "[[", mayCreate: editable });
  const searchMention = async (st: MentionState) => {
    const items = await mentionsFor(st);
    const cur = mentionRef.current;
    if (!cur || cur.id !== st.id || cur.at !== st.at || cur.query !== st.query) return;
    setMention({ ...cur, items, found: st.query, index: 0 });
  };
  const updateMention = (id: string) => {
    const s = mentionRef.current;
    if (!s || s.id !== id) return;
    const text = plainText(store.blocks.get(id)?.text);
    const c = ctrl.caret;
    if (!c || c.from < s.at + s.trigger.length || text.slice(s.at, s.at + s.trigger.length) !== s.trigger) { setMention(undefined); return; }
    const query = text.slice(s.at + s.trigger.length, c.from).replace(/\]\]$/, "");
    if (/\s\s/.test(query) || query.length > 40) { setMention(undefined); return; }
    const next = { ...s, query };
    mentionRef.current = next;
    setMention(next);
    void searchMention(next);
  };
  // „[[Titel]]“: Seite mit genau diesem Titel erwähnen, sonst anlegen. Suche und Anlegen sind asynchron; die Erwähnung
  // kommt an die Stelle von „[[Titel]]“ (nicht an die Schreibmarke), die eigene Schreibmarke rückt mit.
  const resolveWikilink = async (id: string, at: number, title: string) => {
    const pages = props.pages;
    if (!pages) return;
    const release = props.keepOpen?.();
    try { await placeWikilink(pages, id, at, title); } finally { release?.(); }
  };
  const placeWikilink = async (pages: PageDirectory, id: string, at: number, title: string) => {
    const before = plainText(store.blocks.get(id)?.text);
    // Ohne Suche weiß niemand, ob es die Seite schon gibt: Dann bleibt der Wortlaut stehen, statt sie doppelt anzulegen.
    const found = await pages.search(title).catch(() => undefined);
    if (!found) notify("Couldn’t look up the page. Your text stays as it is.");
    const lower = title.toLowerCase();
    const hit = found?.find((p) => !p.trashed && !p.missing && (p.title || "").trim().toLowerCase() === lower);
    const target = hit?.id ?? (found && pages.create ? await pages.create(title).catch(() => undefined) : undefined);
    const b = store.blocks.get(id);
    if (!b || b.trashedAt !== undefined) return;
    const text = plainText(b.text);
    // Inzwischen kann davor oder dahinter weitergeschrieben sein: Die Stelle rückt mit.
    const pos = Math.min(shiftOffset(at, textDelta(before, text), true), text.length);
    const runs: cmd.Run[] = target
      ? [{ t: hit?.title || title, m: {}, mention: { page: { _0: target } } }, ...(/^\s/.test(text.slice(pos)) ? [] : [{ t: " ", m: {} }])]
      : [{ t: `[[${title}]]`, m: {} }];
    const len = runs.reduce((n, r) => n + r.t.length, 0);
    ctrl.shiftCaret(id, [{ retain: pos }, { insert: "x".repeat(len) }]);
    cmd.replaceText(store, { blockId: id, from: pos, to: pos }, runs, { coalesce: null });
  };
  /**
   * Enter kam vor den Treffern: Die Wahl gilt dem, was dasteht. Das Menü geht sofort zu, damit alles Weitere (die nächste
   * Zeile, „/File“) dort landet, wo die Hand schreibt, und nicht in der Suche. Die Erwähnung kommt nach, an ihre Stelle.
   */
  const settleMention = async (st: MentionState) => {
    mentionRef.current = undefined;
    setMention(undefined);
    const release = props.keepOpen?.();
    try {
      const [first] = await mentionsFor(st);
      const b = store.blocks.get(st.id);
      if (first && b && b.trashedAt === undefined) insertChosen(st, first);
    } finally { release?.(); }
  };
  const chooseMention = (item: MentionItem) => {
    const s = mentionRef.current;
    setMention(undefined);
    if (s) insertChosen(s, item);
  };
  const insertChosen = (s: MentionState, item: MentionItem) => {
    const text = plainText(store.blocks.get(s.id)?.text);
    const typed = s.trigger + s.query;
    const from = typedAt(text, s.at, typed, ctrl.caret?.id === s.id ? ctrl.caret.from : undefined);
    if (from === undefined) return;
    let to = from + typed.length;
    if (s.trigger === "[[" && text.slice(to, to + 2) === "]]") to += 2; // automatisch geschlossene Klammern mitnehmen
    // Wer schon weiterschreibt, behält seine Schreibmarke: im selben Block rückt sie mit, in einem anderen bleibt sie.
    const mine = ctrl.caret, onward = mine !== undefined && (mine.id !== s.id || mine.from !== to || mine.to !== to);
    const placed = placeMention(store, pageID, { blockId: s.id, from, to }, item);
    if (!onward) run(placed);
    else if (mine.id === s.id) {
      const by = mine.from >= to ? textLen(store, s.id) - text.length : 0;
      ctrl.setCaret({ id: s.id, from: mine.from + by, to: mine.to + by });
    }
  };

  // MARK: Datums-Erwähnung bearbeiten (BSD-407 Teil 6.4: Tag, Ende, Uhrzeit, Erinnerung – wie im alten Editor)

  const [dateEdit, setDateEdit] = useState<{ id: string; from: number; x: number; y: number } | undefined>();
  const changeDate = (d: { id: string; from: number }, value: DateMentionValue) => {
    // Das Ende steht im Datum selbst: Ein anderer kann es inzwischen durch ein kürzeres ersetzt haben.
    const label = dateRunAt(store.blocks.get(d.id)?.text, d.from)?.t;
    if (label === undefined) { setDateEdit(undefined); return; }
    run(cmd.replaceText(store, { blockId: d.id, from: d.from, to: d.from + label.length }, [{ t: label, m: {}, mention: { date: { _0: value } } }], { coalesce: "date:" + d.id + ":" + d.from }));
  };

  // MARK: Link (⌘K)

  const openLink = (c: Caret) => {
    const doc = rootRef.current!.ownerDocument;
    const r = doc.getSelection()?.rangeCount ? doc.getSelection()!.getRangeAt(0).getBoundingClientRect() : undefined;
    const b = store.blocks.get(c.id);
    const current = linkIn(b?.text, c.from, c.to);
    setLinkState({ caret: c, whole: plainText(b?.text), x: r?.left ?? 100, y: (r?.bottom ?? 100) + 8, value: typeof current === "string" ? current : "" });
  };
  const commitLink = (value: string | undefined) => {
    const l = link;
    setLinkState(undefined);
    if (!l) return;
    // Ein anderer kann im selben Block geschrieben haben: Der Link gehört dem markierten Text, nicht der alten Stelle.
    const now = rebaseRange(l.whole, plainText(store.blocks.get(l.caret.id)?.text), l.caret.from, l.caret.to);
    if (!now) {
      if (value !== undefined) notify("The selected text changed in the meantime, so the link wasn’t set.");
      return;
    }
    const c = { id: l.caret.id, ...now };
    if (value !== undefined) {
      cmd.formatText(store, [R(c)], "link", typedLink(value) || false);
      ctrl.setCaret({ id: c.id, from: c.to, to: c.to });
    } else ctrl.setCaret(c);
  };

  // MARK: Tastatur

  const onKeyDown = (e: React.KeyboardEvent) => {
    const mod = e.metaKey || e.ctrlKey;
    if (e.target instanceof HTMLElement && e.target.matches(".bx2-mention[role=link]")) {
      if (e.key === "Enter" && !mod && !e.altKey && !e.shiftKey && !e.nativeEvent.isComposing) {
        e.preventDefault();
        e.stopPropagation();
        const { object, page, missing } = e.target.dataset;
        if (object) props.objects?.open(object);
        else if (page && missing !== "true") props.onOpenPage?.(page);
      }
      return;
    }
    const s = slashRef.current;
    if (s) {
      const items = filterSlash(slashAll.current, s.query);
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        const n = items.length || 1;
        setSlash({ ...s, index: (s.index + (e.key === "ArrowDown" ? 1 : n - 1)) % n });
        return;
      }
      if (e.key === "Enter" || e.key === "Tab") {
        const item = items[s.index];
        if (item) { e.preventDefault(); chooseSlash(item); return; }
        // BSD-305: ohne Treffer schließt das Menü; Enter wirkt dann wie sonst (neue Zeile), Tab bleibt im Feld
        setSlash(undefined);
        if (e.key === "Tab") { e.preventDefault(); return; }
      }
      if (e.key === "Escape") { e.preventDefault(); setSlash(undefined); return; }
    }
    const m = mentionRef.current;
    // Die gezeigten Treffer gehören noch zur vorigen Eingabe: auf die neuen warten, statt jemand anderen einzusetzen.
    if (m && (m.query || m.found) && m.found !== m.query && (e.key === "Enter" || e.key === "Tab")) {
      e.preventDefault();
      void settleMention(m);
      return;
    }
    if (m && m.items.length) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        const n = m.items.length;
        setMention({ ...m, index: (m.index + (e.key === "ArrowDown" ? 1 : n - 1)) % n });
        return;
      }
      if (e.key === "Enter" || e.key === "Tab") { e.preventDefault(); chooseMention(m.items[m.index]!); return; }
    }
    if (m && e.key === "Escape") { e.preventDefault(); setMention(undefined); return; }
    // ⌘⌥T gilt überall im Editor (auch nach einem Klick auf einen Pfeil)
    if (e.code === "KeyT" && blockShortcut(e, [])) return;
    const target = e.target as HTMLElement;
    // Eingabefelder in Blöcken (Gleichung, Link, Datenbank-Zellen) behalten ihre Tasten
    if (target.matches("input, textarea, select") || (target.isContentEditable && !target.dataset.editableId)) return;
    const id = target.dataset.editableId;
    if (id) return onFieldKey(e, id, mod);
    if (ctrl.selected.length) return onSelectionKey(e, mod);
    // Weder Schreibmarke noch Auswahl, der Fokus aber im Editor (alles rückgängig gemacht, die Seite ist leer):
    // ohne das nähme niemand ⌘⇧Z an, und der gelöschte Text käme nicht zurück.
    const key = e.key.toLowerCase();
    if (mod && !e.altKey && editable && target === rootRef.current && (key === "z" || (key === "y" && !e.metaKey))) {
      e.preventDefault();
      if (e.shiftKey || key === "y") redo(); else undo();
      const last = ctrl.order().filter((x) => cmd.isTextBlock(store.blocks.get(x))).at(-1);
      if (last) ctrl.setCaret(endCaret(store, last));
    }
  };

  /** ⌘/ (wie Notion): Blockmenü per Tastatur – am Block, an dem man steht bzw. an den ausgewählten Blöcken. */
  const openMenuByKey = (e: React.KeyboardEvent, ids: readonly string[]): boolean => {
    if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey || !(e.code === "Slash" || e.key === "/") || !editable || !ids.length) return false;
    e.preventDefault();
    const id = ids[0]!;
    const el = rootRef.current?.querySelector<HTMLElement>(`.bx2-block[data-block-id="${CSS.escape(id)}"]`);
    const r = el?.getBoundingClientRect();
    setSlash(undefined);
    setToolbar(undefined);
    ctrl.select([...ids]);
    rootRef.current?.focus({ preventScroll: true });
    setMenu({ id, x: Math.round(r?.left ?? 0), y: Math.round((r?.top ?? 0) + Math.min(r?.height ?? 0, 28)) });
    return true;
  };

  /** ⌘⌥0–9 (wie Notion): Text, H1–H3, To-do, Liste, Nummern, Toggle, Code, Seite. ⌘⌥T: alle Toggles auf/zu. */
  const blockShortcut = (e: React.KeyboardEvent, ids: readonly string[]): boolean => {
    if (!(e.metaKey || e.ctrlKey) || !e.altKey || !editable) return false;
    if (e.code === "KeyT") {
      e.preventDefault();
      const toggles = ctrl.order().map((x) => store.blocks.get(x)!).filter((x) => cmd.isToggle(x));
      const anyClosed = toggles.some((x) => x.props?.isOpen !== true);
      const all = [...store.children("b:" + pageID)].flatMap(function walk(x: string): string[] { return [x, ...store.children("b:" + x).flatMap(walk)]; }).filter((x) => cmd.isToggle(store.blocks.get(x)!));
      cmd.setBlockProps(store, all, { isOpen: anyClosed ? true : undefined }, anyClosed ? "Expand all" : "Collapse all");
      return true;
    }
    const m = /^Digit([0-9])$/.exec(e.code);
    if (!m) return false;
    const types = ["text", "heading1", "heading2", "heading3", "todo", "bulletedList", "numberedList", "toggle", "code", "page"] as const;
    const type = types[Number(m[1])]!;
    e.preventDefault();
    const targets = ids.filter((x) => cmd.isTextBlock(store.blocks.get(x)));
    if (targets.length === 0) return true;
    if (type === "page") {
      // BSD-407: ⌘⌥9 – jeder Textblock wird an seiner Stelle zur Unterseite (Titel = Text, Kinder = Inhalt).
      const pages = targets.flatMap((x) => cmd.turnIntoPage(store, x) ?? []);
      if (pages.length) ctrl.select(pages);
      return true;
    }
    const c = ctrl.caret;
    cmd.turnInto(store, targets, type);
    if (c && targets.includes(c.id)) ctrl.setCaret(clampCaret(store, c));
    return true;
  };

  const onFieldKey = (e: React.KeyboardEvent, id: string, mod: boolean) => {
    const el = ctrl.editable(id);
    if (!el) return;
    const c = ctrl.readCaret(id);
    if (!c) return;
    const len = textLen(store, id);
    const key = e.key;
    if (blockShortcut(e, [id])) return;
    if (openMenuByKey(e, [id])) return;
    // WebKit schickt am Anfang/Ende eines Felds kein beforeinput (nichts zu löschen) – hier selbst behandeln
    if (key === "Backspace" && !mod && !e.altKey && c.from === 0 && c.to === 0) {
      e.preventDefault();
      // Leere erste Zeile: in den Titel (der leere Block bleibt nicht stehen, wenn noch etwas folgt)
      if (len === 0 && store.blocks.get(id)?.type === "text" && ctrl.order()[0] === id && leaveTop()) {
        if (editable && ctrl.order().length > 1) cmd.deleteBlocks(store, [id]);
        ctrl.caret = undefined;
        return;
      }
      if (editable) run(cmd.deleteBackward(store, R(c)));
      return;
    }
    if (key === "Delete" && !mod && !e.altKey && c.from === len && c.to === len) {
      e.preventDefault();
      if (editable) run(cmd.deleteForward(store, R(c)));
      return;
    }
    if (key === "Tab") {
      e.preventDefault();
      if (!editable) return;
      if (e.shiftKey) cmd.outdentBlocks(store, [id]);
      else cmd.indentBlocks(store, [id]);
      ctrl.setCaret(c);
      return;
    }
    if (key === "Escape") {
      e.preventDefault();
      setToolbar(undefined);
      ctrl.select([id]);
      return;
    }
    if (mod && !e.altKey) {
      const k = key.toLowerCase();
      const mark = k === "b" ? "b" : k === "i" ? "i" : k === "u" ? "u" : k === "e" ? "c" : e.shiftKey && k === "s" ? "s" : e.shiftKey && k === "x" ? "s" : undefined;
      if (mark && !(e.shiftKey && (k === "b" || k === "i" || k === "u" || k === "e"))) {
        e.preventDefault();
        if (!editable) return;
        if (c.from === c.to) {
          // ohne Auswahl: gilt für die nächsten Zeichen an dieser Stelle (wie Notion)
          const base = ctrl.stored && ctrl.stored.id === c.id && ctrl.stored.at === c.from ? ctrl.stored.marks ?? {} : { ...cmd.marksAt(cmd.runsOf(store.blocks.get(id)?.text), c.from) };
          const next: Record<string, unknown> = { ...base };
          if (next[mark]) delete next[mark];
          else next[mark] = true;
          ctrl.stored = { id: c.id, at: c.from, marks: Object.keys(next).length ? next : null };
          return;
        }
        run(format(c, mark));
        return;
      }
      if ((k === "z" || k === "y") && !editable) { e.preventDefault(); return; }
      if (k === "z") { e.preventDefault(); if (e.shiftKey) redo(); else undo(); return; }
      if (k === "k" && editable && c.from !== c.to) { e.preventDefault(); e.stopPropagation(); openLink(c); return; }
      if (k === "y") { e.preventDefault(); redo(); return; }
      if (k === "a" && c.from === 0 && c.to === len) {
        e.preventDefault();
        ctrl.select(ctrl.order());
        return;
      }
      if (k === "d" && editable) {
        e.preventDefault();
        const [copy] = duplicate(store, [id]);
        if (copy) ctrl.setCaret({ id: copy, from: c.from, to: c.to });
        return;
      }
      if (key === "Enter" && editable) {
        e.preventDefault();
        const b = store.blocks.get(id)!;
        if (b.type === "todo") cmd.setChecked(store, id, !b.props?.checked);
        else if (cmd.isToggle(b)) cmd.setBlockProps(store, [id], { isOpen: !b.props?.isOpen }, "Toggle");
        return;
      }
      if (e.shiftKey && (key === "ArrowUp" || key === "ArrowDown") && editable) {
        e.preventDefault();
        if (cmd.moveBlocksBy(store, [id], key === "ArrowUp" ? "up" : "down")) ctrl.setCaret(c);
        return;
      }
    }
    if (key === "ArrowUp" || key === "ArrowDown") {
      const dir = key === "ArrowUp" ? -1 : 1;
      if (!caretOnEdgeLine(el, dir < 0 ? "first" : "last")) return;
      if (e.shiftKey) {
        const n = ctrl.order();
        const other = n[n.indexOf(id) + dir];
        if (other) { e.preventDefault(); ctrl.selectRange(id, other); }
        return;
      }
      if (e.altKey || mod) return;
      const next = ctrl.neighbourText(id, dir);
      if (!next) {
        if (dir < 0 && ctrl.order()[0] === id && leaveTop()) e.preventDefault();
        return;
      }
      e.preventDefault();
      const x = caretX(el) ?? el.getBoundingClientRect().left;
      ctrl.setCaret({ id: next, from: 0, to: 0 }, { x, edge: dir < 0 ? "last" : "first" });
      return;
    }
    // Von rechts nach links geschrieben führt der linke Pfeil im Text weiter, der rechte zurück.
    const back = el.closest(".bx2-row")?.getAttribute("dir") === "rtl" ? "ArrowRight" : "ArrowLeft";
    if ((key === "ArrowLeft" || key === "ArrowRight") && c.from === c.to && c.from === (key === back ? 0 : len)) {
      if (e.shiftKey || e.altKey || mod) return;
      const dir = key === back ? -1 : 1;
      const next = ctrl.neighbourText(id, dir);
      if (!next) return;
      e.preventDefault();
      ctrl.setCaret(dir < 0 ? endCaret(store, next) : { id: next, from: 0, to: 0 });
    }
  };

  const onSelectionKey = (e: React.KeyboardEvent, mod: boolean) => {
    const sel = ctrl.selected;
    const key = e.key;
    const order = ctrl.order();
    if (blockShortcut(e, sel)) return;
    if (openMenuByKey(e, sel)) return;
    if (key === "Escape") { e.preventDefault(); ctrl.clearSelection(); return; }
    if ((key === "Backspace" || key === "Delete") && editable) {
      e.preventDefault();
      const f = cmd.deleteBlocks(store, sel);
      ctrl.clearSelection();
      run(f);
      return;
    }
    if (key === "Enter") {
      e.preventDefault();
      const first = sel.find((x) => cmd.isTextBlock(store.blocks.get(x)));
      if (first) ctrl.setCaret(endCaret(store, first));
      // Bild, Trennlinie, Inhaltsverzeichnis … haben keinen Text: Enter schreibt darunter weiter
      else if (editable && sel.length) run(cmd.insertBlock(store, { after: sel[sel.length - 1]! }, "text"));
      return;
    }
    if (key === "Tab" && editable) {
      e.preventDefault();
      if (e.shiftKey) cmd.outdentBlocks(store, sel);
      else cmd.indentBlocks(store, sel);
      ctrl.select(sel);
      return;
    }
    if (mod && key.toLowerCase() === "a") { e.preventDefault(); ctrl.select(order); return; }
    if (mod && key.toLowerCase() === "d" && editable) { e.preventDefault(); ctrl.select(duplicate(store, sel)); return; }
    if (mod && e.shiftKey && key.toLowerCase() === "p" && editable && props.pages) { e.preventDefault(); setMoving([...sel]); return; }
    if (mod && e.shiftKey && (key === "ArrowUp" || key === "ArrowDown") && editable) {
      e.preventDefault();
      cmd.moveBlocksBy(store, sel, key === "ArrowUp" ? "up" : "down");
      ctrl.select(sel);
      return;
    }
    if (mod && key.toLowerCase() === "z") {
      e.preventDefault();
      if (!editable) return;
      if (e.shiftKey) store.redo(); else store.undo();
      // Verschwinden dabei die ausgewählten Blöcke (Duplizieren zurückgenommen), geht die Auswahl zum Block davor:
      // sonst wäre nichts mehr ausgewählt, und die nächste Taste ginge ins Leere.
      const now = ctrl.order(), left = sel.filter((x) => now.includes(x));
      if (left.length === sel.length) return;
      const before = order.slice(0, order.indexOf(sel[0]!)).reverse().find((x) => now.includes(x)) ?? now[0];
      if (left.length) ctrl.select(left);
      else if (before) ctrl.select([before]);
      else ctrl.clearSelection();
      return;
    }
    if (key === "ArrowUp" || key === "ArrowDown") {
      e.preventDefault();
      const dir = key === "ArrowUp" ? -1 : 1;
      if (e.shiftKey) {
        const anchor = ctrl.anchor ?? sel[0]!;
        // Es bewegt sich immer die Kante gegenüber dem Anker, auch zurück auf ihn zu
        const first = sel[0]!, last = sel[sel.length - 1]!;
        const headEdge = anchor === first ? last : anchor === last ? first : dir < 0 ? first : last;
        const head = order[order.indexOf(headEdge) + dir];
        if (head) ctrl.selectRange(anchor, head);
        return;
      }
      const edge = dir < 0 ? sel[0]! : sel[sel.length - 1]!;
      // Blöcke in einem Meeting-Abschnitt stehen nicht in der Seitenreihenfolge: dort im Abschnitt bleiben
      const next = order.includes(edge) ? order[order.indexOf(edge) + dir] : (dir < 0 ? cmd.previousVisible(store, edge) : cmd.nextVisible(store, edge));
      ctrl.select([next ?? edge]);
    }
  };

  // Slash- und @-Menü schließen, wenn man daneben klickt oder die Schreibmarke den Block verlässt (wie Notion).
  // Der eingetippte Text („/abc“) bleibt stehen; nur das Menü geht zu.
  const popupOpen = slash !== undefined || mention !== undefined;
  useEffect(() => {
    if (!popupOpen) return;
    const doc = rootRef.current?.ownerDocument;
    if (!doc) return;
    const close = () => { setSlash(undefined); setMention(undefined); };
    const onDown = (e: PointerEvent) => {
      const t = e.target instanceof Element ? e.target : null;
      if (t?.closest("[data-testid=slash-menu], [data-testid=mention-menu]")) return;
      close();
    };
    const onSel = () => {
      const open = slashRef.current ?? mentionRef.current;
      if (!open) return;
      const active = doc.activeElement as HTMLElement | null;
      if (active?.dataset?.editableId !== open.id) close();
    };
    const onBlur = () => close();
    doc.addEventListener("pointerdown", onDown, true);
    doc.addEventListener("selectionchange", onSel);
    doc.defaultView?.addEventListener("blur", onBlur);
    return () => {
      doc.removeEventListener("pointerdown", onDown, true);
      doc.removeEventListener("selectionchange", onSel);
      doc.defaultView?.removeEventListener("blur", onBlur);
    };
  }, [popupOpen]);

  // MARK: Auswahlleiste für Text (B I U S Code)

  useEffect(() => {
    const doc = rootRef.current?.ownerDocument;
    if (!doc) return;
    const onSel = () => {
      const active = selectedField(doc, editable);
      const id = active?.dataset?.editableId;
      if (!active || !id || !rootRef.current?.contains(active)) { setToolbar(undefined); return; }
      const s = selectedText(active, editable);
      if (!s) return;
      if (editable || s.from !== s.to) ctrl.caret = { id, from: s.from, to: s.to };
      if (s.from === s.to || store.blocks.get(id)?.type === "code") { setToolbar(undefined); return; }
      const r = doc.getSelection()!.getRangeAt(0).getBoundingClientRect();
      setToolbar({ x: r.left + r.width / 2, y: r.top });
    };
    doc.addEventListener("selectionchange", onSel);
    return () => doc.removeEventListener("selectionchange", onSel);
  }, [ctrl, store, editable]);

  // MARK: Kommentare an einer Textstelle

  const places = useMemo(() => new CommentPlaces(), []);
  useCommentPlaces(places, store, rootEl, props.comments);
  const comment = props.onComment ? () => {
    // Die Auswahl selbst fragen: `selectionchange` kommt später als eine schnell folgende Taste.
    const field = rootRef.current && selectedField(rootRef.current.ownerDocument, editable);
    const s = field && rootRef.current!.contains(field) ? selectedText(field, editable) : undefined;
    const at = s && s.from !== s.to ? anchorAt(store, field!.dataset.editableId!, s.from, s.to) : undefined;
    if (!at) return false;
    setToolbar(undefined);
    // Nach dem Kommentar kommt der Fokus hierher zurück: ohne Auswahl, sonst ersetzte die nächste Taste die Stelle.
    if (editable) ctrl.setCaret({ id: at.blockID, from: s!.to, to: s!.to });
    else field!.ownerDocument.getSelection()?.removeAllRanges();
    props.onComment!(at);
    return true;
  } : undefined;
  const commentRef = useRef(comment);
  commentRef.current = comment;
  useEffect(() => {
    const win = rootRef.current?.ownerDocument.defaultView;
    // Vor allen anderen: ⌘⇧M meint die markierte Stelle, solange es eine gibt.
    const key = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && !e.altKey && e.code === "KeyM" && commentRef.current?.()) { e.preventDefault(); e.stopPropagation(); }
    };
    win?.addEventListener("keydown", key, true);
    return () => win?.removeEventListener("keydown", key, true);
  }, []);

  // MARK: Zeiger: Hover, Ziehen am Griff, Rechteck-Auswahl, Ziehen über Blöcke

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    let hovered: HTMLElement | null = null;
    const onOver = (e: MouseEvent) => {
      const b = (e.target as Element).closest?.<HTMLElement>(".bx2-block");
      if (b === hovered) return;
      hovered?.removeAttribute("data-hover");
      hovered = b && root.contains(b) ? b : null;
      hovered?.setAttribute("data-hover", "");
    };
    const onLeave = () => { hovered?.removeAttribute("data-hover"); hovered = null; };
    root.addEventListener("mouseover", onOver);
    root.addEventListener("mouseleave", onLeave);
    return () => { root.removeEventListener("mouseover", onOver); root.removeEventListener("mouseleave", onLeave); };
  }, []);

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    const t = e.target as HTMLElement;
    // Wie Notion: Sind Blöcke gewählt, erweitert ⇧-Klick die Auswahl bis zum geklickten Block, ⌘-Klick nimmt ihn
    // dazu oder heraus.
    const mod = e.metaKey || e.ctrlKey;
    if (ctrl.selected.length && (e.shiftKey || mod) && !t.closest("button, a, input, select, textarea, [data-embed], .bx2-menu")) {
      const id = t.closest<HTMLElement>(".bx2-block")?.dataset.blockId;
      if (id && rootRef.current?.contains(t)) {
        e.preventDefault();
        if (e.shiftKey) ctrl.selectRange(ctrl.anchor ?? ctrl.selected[0]!, id);
        else ctrl.select(ctrl.isSelected(id) ? ctrl.selected.filter((x) => x !== id) : [...ctrl.selected, id], ctrl.anchor);
        rootRef.current?.focus({ preventScroll: true });
        return;
      }
    }
    const handle = t.closest<HTMLElement>("[data-handle]");
    if (handle) return startHandle(e, handle.dataset.handle!);
    const field = t.closest<HTMLElement>("[data-editable-id]");
    // BSD-407 Teil 3: Klick auf eine Seiten-Erwähnung öffnet die Seite (wie im alten Editor und in Notion);
    // mit ⇧ bleibt es eine Textauswahl
    const mention = t.closest<HTMLElement>(".bx2-mention[data-page]");
    if (field && mention && !e.shiftKey && props.onOpenPage) {
      e.preventDefault();
      if (mention.dataset.missing !== "true") props.onOpenPage(mention.dataset.page!);
      return;
    }
    // Etappe 3: Erwähnung eines Dings (Aufgabe, Person, Call …) öffnet es in der App
    const thing = t.closest<HTMLElement>(".bx2-mention[data-object]");
    if (field && thing && !e.shiftKey && props.objects) {
      e.preventDefault();
      props.objects.open(thing.dataset.object!);
      return;
    }
    const dateAtom = t.closest<HTMLElement>(".bx2-mention[data-date]");
    if (field && dateAtom && editable && !e.shiftKey) {
      e.preventDefault();
      const from = offsetOf(field, dateAtom, 0);
      const r = dateAtom.getBoundingClientRect();
      setDateEdit({ id: field.dataset.editableId!, from, x: r.left, y: r.bottom + 6 });
      return;
    }
    const eq = t.closest<HTMLElement>(".bx2-eq");
    if (field && eq && editable) {
      // Inline-Gleichung bearbeiten: Klick öffnet das TeX-Feld
      e.preventDefault();
      const from = offsetOf(field, eq, 0);
      const id = field.dataset.editableId!, to = from + Number(eq.dataset.len ?? 0), value = eq.dataset.tex ?? eq.textContent ?? "";
      const other = eq.ownerDocument.activeElement?.closest(".bx2-eq-popover");
      if (!other) { openEquation(id, from, to, value); return; }
      // Eine andere Formel ist noch offen: erst sie übernehmen (beim Verlassen), dann diese an ihrer neuen Stelle öffnen
      const whole = plainText(store.blocks.get(id)?.text);
      (eq.ownerDocument.activeElement as HTMLElement).blur();
      setTimeout(() => {
        const now = rebaseRange(whole, plainText(store.blocks.get(id)?.text), from, to);
        if (now) openEquation(id, now.from, now.to, value);
      }, 0);
      return;
    }
    if (field) {
      // BSD-531: rechts neben dem Ende des Textes (auch in einer leeren Zeile) beginnt Ziehen eine Rechteck-Auswahl wie
      // auf dem Board; ein bloßer Klick setzt den Cursor ans Ende. Wer im Text beginnt, markiert weiter Text.
      const ownRow = field.closest<HTMLElement>(".bx2-row");
      const isRowField = ownRow?.querySelector(":scope > [data-editable-id], :scope > .bx2-field-wrap > [data-editable-id]") === field;
      if (editable && isRowField && !e.shiftKey && pastTextEnd(field, e.clientX, e.clientY)) {
        e.preventDefault();
        const id = field.dataset.editableId!;
        startMarquee(e, { additive: mod, onClick: () => ctrl.setCaret(endCaret(store, id)) });
        return;
      }
      ctrl.clearSelection();
      return startTextDrag(e, field.dataset.editableId!);
    }
    if (t.closest("button, a, input, select, textarea, [data-embed], .bx2-menu")) {
      // BSD-407 Teil 3: Klick in eine Einbettung (Datenbank, Tabelle, Bild …) beendet eine Blockauswahl – sonst bliebe
      // der Block beim Bearbeiten darin getönt (Feinschliff Inline-Datenbank)
      if (t.closest("[data-embed]") && !t.closest(".bx2-menu") && ctrl.selected.length) ctrl.clearSelection();
      return;
    }
    // Leere Fläche unter dem letzten Block einer Spalte (die kürzere Spalte reicht bis zum Ende der Zeile): wie Notion
    // dort weiterschreiben – in einen leeren Absatz am Ende der Spalte, sonst einen neuen.
    // BSD-531: Ziehen beginnt auch hier eine Rechteck-Auswahl (wie auf dem Board); nur ein bloßer Klick schreibt weiter.
    const colTail = t.closest<HTMLElement>(".bx2-col-tail");
    if (colTail && editable) {
      e.preventDefault();
      const col = colTail.closest<HTMLElement>(".bx2-column")?.dataset.columnId;
      startMarquee(e, { additive: e.shiftKey || mod, onClick: () => { if (col) focusEndOf(col); } });
      return;
    }
    // Klick rechts neben dem Text einer Zeile: Cursor ans Ende; Ziehen von dort: Rechteck-Auswahl (BSD-531)
    const row = t.closest<HTMLElement>(".bx2-row");
    const rowField = row?.querySelector<HTMLElement>(":scope > [data-editable-id], :scope > .bx2-field-wrap > [data-editable-id]");
    if (rowField && editable) {
      e.preventDefault();
      const id = rowField.dataset.editableId!;
      startMarquee(e, { additive: e.shiftKey || mod, onClick: () => ctrl.setCaret(endCaret(store, id)) });
      return;
    }
    startMarquee(e, { additive: e.shiftKey || mod });
  };

  /** Zeilen aller Blöcke einmal vermessen (Inhalts-Koordinaten des Scrollbereichs). */
  const measure = (exclude: ReadonlySet<string>): Measured[] => {
    drawEverything();
    const root = rootRef.current!;
    const scroller = scrollParent(root) ?? root.ownerDocument.documentElement;
    const sb = scroller.getBoundingClientRect();
    const out: Measured[] = [];
    for (const el of Array.from(root.querySelectorAll<HTMLElement>(".bx2-block"))) {
      const id = el.dataset.blockId!;
      if (el.closest("[data-dragging]") || exclude.has(id)) continue;
      const row = el.querySelector<HTMLElement>(":scope > .bx2-row") ?? el;
      const r = row.getBoundingClientRect();
      const whole = el.getBoundingClientRect();
      const b = store.blocks.get(id);
      out.push({
        id, el,
        top: r.top - sb.top + scroller.scrollTop, bottom: r.bottom - sb.top + scroller.scrollTop,
        wholeBottom: whole.bottom - sb.top + scroller.scrollTop,
        left: r.left, right: r.right,
        nestable: cmd.canNestUnder(b),
        columnable: isColumnable(store, id, pageID),
      });
    }
    return out;
  };

  /** Blöcke ziehen, gleich ob am Griff mit der Maus (`startHandle`) oder am Telefon mit dem Finger (`useRowGestures`). */
  const beginDrag = (id: string, start: { x: number; y: number }, columns = true) => {
    const root = rootRef.current!;
    const doc = root.ownerDocument;
    const scroller = scrollParent(root) ?? doc.documentElement;
    const ids = ctrl.isSelected(id) ? [...ctrl.selected] : [id];
    let dragging = false;
    let rows: Measured[] = [];
    let drop: { id: string; side: BlockDropZone } | undefined;
    let frame = 0;
    let last = start;
    const indicator = doc.createElement("div");
    indicator.className = "bx2-drop";
    const ghost = doc.createElement("div");
    ghost.className = "bx2-ghost";
    // BSD-532: eine durchsichtige Decke trägt den Greif-Cursor – statt „.bx2-is-dragging *“, das beim Start jedes
    // Element der Seite neu berechnete (300 Blöcke: Start 100 → 25 ms in Chromium). Darunter ruht auch das Überfahren.
    const cover = doc.createElement("div");
    cover.className = "bx2-drag-cover";
    let cancelled = false;

    const update = () => {
      frame = 0;
      const sb = scroller.getBoundingClientRect();
      // Auto-Scroll am Rand
      const edge = 56;
      if (last.y < sb.top + edge) scroller.scrollTop -= Math.ceil((sb.top + edge - last.y) / 4);
      else if (last.y > sb.bottom - edge) scroller.scrollTop += Math.ceil((last.y - (sb.bottom - edge)) / 4);
      const y = last.y - sb.top + scroller.scrollTop;
      drop = dropTarget(rows, last.x, y);
      ghost.style.transform = `translate(${last.x + 12}px, ${last.y + 8}px)`;
      if (!drop) { indicator.style.display = "none"; }
      else {
        const m = rows.find((r) => r.id === drop!.id)!;
        const top = (drop.side === "before" ? m.top : drop.side === "left" || drop.side === "right" ? m.top : m.wholeBottom) - scroller.scrollTop + sb.top;
        indicator.style.display = "block";
        if (drop.side === "left" || drop.side === "right") {
          indicator.className = "bx2-drop bx2-drop-v";
          indicator.style.left = `${(drop.side === "left" ? m.left - 6 : m.right + 4)}px`;
          indicator.style.top = `${top}px`;
          indicator.style.height = `${m.bottom - m.top}px`;
          indicator.style.width = "";
        } else {
          indicator.className = "bx2-drop";
          const indent = drop.side === "inside" ? 28 : 0;
          indicator.style.left = `${m.left + indent}px`;
          indicator.style.top = `${top - 2}px`;
          indicator.style.width = `${m.right - m.left - indent}px`;
          indicator.style.height = "";
        }
      }
      if (dragging && (last.y < sb.top + edge || last.y > sb.bottom - edge)) frame = requestAnimationFrame(update);
    };
    const move = (x: number, y: number) => {
      if (cancelled) return;
      last = { x, y };
      if (!dragging) {
        if (Math.hypot(x - start.x, y - start.y) < 4) return;
        dragging = true;
        for (const x of ids) root.querySelector<HTMLElement>(`[data-block-id="${CSS.escape(x)}"]`)?.setAttribute("data-dragging", "");
        rows = measure(new Set(ids));
        if (!columns) for (const r of rows) r.columnable = false;
        ghost.textContent = ids.map((x) => plainText(store.blocks.get(x)?.text) || labelOf(store.blocks.get(x))).join(" · ").slice(0, 80) || "Block";
        doc.body.append(cover, indicator, ghost);
        doc.documentElement.classList.add("bx2-is-dragging");
      }
      if (!frame) frame = requestAnimationFrame(update);
    };
    const cleanup = () => {
      doc.removeEventListener("keydown", onKey, true);
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
      indicator.remove();
      ghost.remove();
      cover.remove();
      doc.documentElement.classList.remove("bx2-is-dragging");
      root.querySelectorAll("[data-dragging]").forEach((x) => x.removeAttribute("data-dragging"));
    };
    // BSD-532: Esc bricht das Ziehen ab – nichts bewegt sich, die Auswahl bleibt.
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key !== "Escape" || !dragging) return;
      ev.preventDefault();
      ev.stopPropagation();
      cancelled = true;
      cleanup();
    };
    const finish = (at: { x: number; y: number }) => {
      if (cancelled) return;
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
      // letzte Position sicher auswerten (schnelle Bewegungen, gedrosseltes rAF)
      if (dragging) { last = at; update(); if (frame) cancelAnimationFrame(frame); }
      cleanup();
      if (!dragging) {
        // Klick auf den Griff: Block wählen und Blockmenü öffnen (die Seite bewegt sich nicht)
        ctrl.select(ids);
        setMenu({ id, ...at });
        return;
      }
      if (drop && editable) {
        cmd.moveBlocks(store, ids, drop.id, drop.side);
        ctrl.select(ids);
      }
    };
    doc.addEventListener("keydown", onKey, true);
    return { move, finish, cancel: () => { cancelled = true; cleanup(); }, last: () => last };
  };

  const startHandle = (e: React.PointerEvent, id: string) => {
    e.preventDefault();
    e.stopPropagation();
    const doc = rootRef.current!.ownerDocument;
    const drag = beginDrag(id, { x: e.clientX, y: e.clientY });
    followPointer(doc, e.pointerId, (ev) => drag.move(ev.clientX, ev.clientY), (ev) => { if (ev) drag.finish({ x: ev.clientX, y: ev.clientY }); else drag.cancel(); });
  };

  // Telefon und Tablet: langes Drücken auf Kästchen, Punkt oder Nummer hebt den Block an, loslassen ohne Bewegung öffnet
  // das Blockmenü. Im Text selbst wählt langes Drücken weiter Wörter aus.
  useRowGestures(rootRef, editable && touchScreen() ? { row: ".bx2-block[data-block-id]", ghost: null, at: (el, hit) => {
    const id = el.dataset.blockId!;
    if (!hit.closest(".bx2-marker") || hit.closest(".bx2-toggle")) return undefined;
    return {
      menu: (x, y) => { ctrl.select([id]); setMenu({ id, x, y }); },
      lift: () => {
        const r = el.getBoundingClientRect();
        const drag = beginDrag(id, { x: r.left, y: r.top }, false); // Spalten entstehen am schmalen Schirm nur aus Versehen
        return { move: drag.move, drop: () => drag.finish(drag.last()), cancel: drag.cancel };
      },
    };
  } } : undefined);

  /** Text-Auswahl, die einen anderen Block erreicht, wird zur Blockauswahl (wie Notion). */
  const startTextDrag = (e: React.PointerEvent, origin: string) => {
    const doc = rootRef.current?.ownerDocument;
    if (!doc) return; // die Seite wird gerade verlassen (Astra, 27.12.2026, M208)
    let blocks = false;
    const onMove = (ev: PointerEvent) => {
      if ((ev.buttons & 1) === 0) return done();
      const over = doc.elementFromPoint(ev.clientX, ev.clientY)?.closest<HTMLElement>(".bx2-block");
      const id = over?.dataset.blockId;
      if (!id || !rootRef.current?.contains(over!)) return;
      const originEl = rootRef.current.querySelector(`[data-block-id="${CSS.escape(origin)}"]`);
      if (id === origin || originEl?.contains(over!) || over!.contains(originEl)) {
        if (blocks && id === origin) { blocks = false; ctrl.clearSelection(); }
        return;
      }
      blocks = true;
      ctrl.selectRange(origin, id);
      doc.getSelection()?.removeAllRanges();
    };
    const done = () => {
      doc.removeEventListener("pointermove", onMove);
      doc.removeEventListener("pointerup", done);
    };
    void e;
    doc.addEventListener("pointermove", onMove);
    doc.addEventListener("pointerup", done);
  };

  const cancelMarquee = useRef<(() => void) | undefined>(undefined);
  useEffect(() => () => cancelMarquee.current?.(), [ctrl]);

  /**
   * BSD-531: Im Seitenrand zählt die Höhe, in der Seite der aufgezogene Bereich.
   * Nur die getroffenen Zeilen markieren. Während des Ziehens keine React-Runde pro Bild.
   * Die Auswahl im Controller bleibt bis zum Loslassen erhalten, auch bei Abbruch mit Esc.
   */
  const startMarquee = (e: Pick<PointerEvent, "clientX" | "clientY" | "pointerId">, opts: { additive?: boolean; fromMargin?: boolean; outside?: boolean; onClick?: () => void } = {}) => {
    cancelMarquee.current?.();
    const root = rootRef.current;
    if (!root) return;
    const doc = root.ownerDocument;
    const scroller = scrollParent(root) ?? doc.documentElement;
    const startY = e.clientY - scroller.getBoundingClientRect().top + scroller.scrollTop;
    const startX = e.clientX;
    const base = new Set(opts.additive ? ctrl.selected : []);
    const baseAnchor = ctrl.anchor;
    let rows: Measured[] | undefined;
    let frame = 0;
    let last = { x: e.clientX, y: e.clientY };
    let current = [...ctrl.selected];
    const painted = new Map<string, HTMLElement>();
    const paint = (ids: readonly string[]) => {
      if (ids.length === current.length && ids.every((id, i) => current[i] === id)) return;
      current = [...ids];
      const want = new Set(cmd.topLevel(store, ids));
      for (const [id, el] of painted) if (!want.has(id)) { el.removeAttribute("data-selected"); painted.delete(id); }
      for (const r of rows ?? []) if (want.has(r.id) && !painted.has(r.id)) { r.el.setAttribute("data-selected", ""); painted.set(r.id, r.el); }
    };
    const update = () => {
      frame = 0;
      const sb = scroller.getBoundingClientRect();
      const edge = 48;
      const previousScroll = scroller.scrollTop;
      if (last.y < sb.top + edge) scroller.scrollTop -= Math.ceil((sb.top + edge - last.y) / 3);
      else if (last.y > sb.bottom - edge) scroller.scrollTop += Math.ceil((last.y - (sb.bottom - edge)) / 3);
      // Finish scroll reads before paint changes data-selected and invalidates styles.
      const scrollTop = scroller.scrollTop;
      const y = last.y - sb.top + scrollTop;
      const top = Math.min(startY, y), bottom = Math.max(startY, y);
      const left = Math.min(startX, last.x), right = Math.max(startX, last.x);
      const all = [...base];
      for (const r of rows!) {
        if (r.bottom > top && r.top < bottom && (opts.fromMargin || (r.right > left - 400 && r.left < right + 400)) && !base.has(r.id)) all.push(r.id);
      }
      paint(all);
      // Am Anfang oder Ende der Seite keine weiteren Bilder im Leerlauf anfordern.
      if (previousScroll !== scrollTop) frame = requestAnimationFrame(update);
    };
    const onMove = (ev: PointerEvent) => {
      if (ev.pointerId !== e.pointerId) return;
      last = { x: ev.clientX, y: ev.clientY };
      if (!rows) {
        if (Math.hypot(ev.clientX - startX, ev.clientY - e.clientY) < 4) return;
        rows = measure(new Set());
        for (const r of rows) if (r.el.hasAttribute("data-selected")) painted.set(r.id, r.el);
        const active = doc.activeElement as HTMLElement | null;
        if (active?.isContentEditable) active.blur();
        doc.getSelection()?.removeAllRanges();
        root.classList.add("bx2-is-selecting");
      }
      if (!frame) frame = requestAnimationFrame(update);
    };
    const cleanup = () => {
      doc.removeEventListener("pointermove", onMove);
      doc.removeEventListener("pointerup", done);
      doc.removeEventListener("pointercancel", done);
      doc.removeEventListener("keydown", onKey, true);
      doc.defaultView?.removeEventListener("blur", cancel);
      if (frame) cancelAnimationFrame(frame);
      root.classList.remove("bx2-is-selecting");
      cancelMarquee.current = undefined;
    };
    const cancel = () => {
      if (rows) paint(ctrl.selected);
      cleanup();
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key !== "Escape" || !rows) return;
      ev.preventDefault();
      ev.stopPropagation();
      cancel();
    };
    const done = (ev: PointerEvent) => {
      if (ev.pointerId !== e.pointerId) return;
      if (ev.type === "pointercancel") return cancel();
      if (rows) {
        if (frame) cancelAnimationFrame(frame);
        last = { x: ev.clientX, y: ev.clientY };
        update();
        cleanup();
        // Die Vorschau bleibt beim Übergang zu React sichtbar, kein kurzes Entfärben.
        if (current.length) ctrl.select(current, base.size ? baseAnchor : undefined);
        else ctrl.clearSelection();
        return;
      }
      cleanup();
      // Ein bloßer Klick gehört der Seite (z. B. Cursor ans Zeilenende).
      if (!opts.additive) ctrl.clearSelection();
      if (opts.onClick) return opts.onClick();
      if (!ctrl.selected.length && !opts.outside) root.focus({ preventScroll: true });
    };
    cancelMarquee.current = cancel;
    doc.addEventListener("pointermove", onMove);
    doc.addEventListener("pointerup", done);
    doc.addEventListener("pointercancel", done);
    doc.addEventListener("keydown", onKey, true);
    doc.defaultView?.addEventListener("blur", cancel);
  };

  // Rechteck-Auswahl auch aus dem Seitenrand (links/rechts neben der Textspalte und darunter), wie in Notion.
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    // nächster Scrollbereich (auch wenn die Seite gerade kurz ist und nichts rollt)
    let scroller = root.parentElement;
    while (scroller && !/(auto|scroll)/.test(getComputedStyle(scroller).overflowY)) scroller = scroller.parentElement;
    if (!scroller) return;
    const onDown = (e: PointerEvent) => {
      if (e.button !== 0 || e.defaultPrevented) return;
      const t = e.target instanceof Element ? e.target : null;
      if (!t || root.contains(t) || !scroller.contains(t)) return;
      if (t.closest("button, a, input, textarea, select, label, [contenteditable], [role=menu], [role=dialog], [role=toolbar], [data-embed], [data-no-marquee], .bx2-menu")) return;
      // Elija 17.11., wie in Notion: Ziehen beginnt überall auf der Seite – auch über dem Titel, auf der Metazeile oder
      // den Backlinks – und wählt immer nur Blöcke. Titel, Knöpfe und Links (oben ausgenommen) behalten ihre Klicks;
      // Text der Oberfläche wird dabei nie markiert (styles.css: nicht markierbar).
      const r = root.getBoundingClientRect();
      // kein preventDefault: der Klick selbst (ohne Ziehen) bleibt für die Seite
      startMarquee(e, { additive: e.shiftKey || e.metaKey || e.ctrlKey, fromMargin: e.clientX < r.left || e.clientX > r.right, outside: true });
    };
    scroller.addEventListener("pointerdown", onDown);
    return () => scroller.removeEventListener("pointerdown", onDown);
  // startMarquee liest nur Refs und den Controller
  }, [ctrl]);

  /** Klick unter den letzten Block (der Seite oder einer Spalte): in einen leeren Absatz am Ende, sonst einen anlegen. */
  const focusEndOf = (parent: string) => {
    if (!editable) return;
    const kids = store.children("b:" + parent).filter((k) => store.blocks.get(k)?.trashedAt === undefined);
    const last = kids[kids.length - 1];
    const lb = last ? store.blocks.get(last) : undefined;
    if (lb && lb.type === "text" && plainText(lb.text).length === 0) { ctrl.setCaret({ id: last!, from: 0, to: 0 }); return; }
    run(cmd.insertBlock(store, { inside: parent }, "text"));
  };
  const onTailClick = () => focusEndOf(pageID);
  // Elija 22.11.2026: eine leere Seite sagt, wie man anfängt (der Hinweis steht in der Fläche unter dem Titel).
  // (nicht useHasKids: die Seite selbst zählt als „undurchsichtig“ und hätte danach nie Kinder)
  const hasBlocks = useSyncExternalStore(useKidList(store, pageID), () => store.children("b:" + pageID).some((k) => store.blocks.get(k)?.trashedAt === undefined));
  const empty = useBlock(store, pageID) !== undefined && !hasBlocks;

  // BSD-344: Luft unter der letzten Zeile wie Notion – aber nur, wenn der Inhalt schon den größten Teil des Fensters
  // füllt (kurze Seiten rollen sonst ohne Grund). Gemessen wird die Oberkante der Fläche unter dem letzten Block; die
  // hängt nicht von deren eigener Höhe ab, also kein Hin und Her.
  const [long, setLong] = useState(false);
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    let scroller: HTMLElement | null = root.parentElement;
    while (scroller && !/(auto|scroll)/.test(getComputedStyle(scroller).overflowY)) scroller = scroller.parentElement;
    const measure = () => {
      const tail = root.querySelector<HTMLElement>(":scope > .bx2-tail");
      if (!tail || !scroller) return setLong(false);
      const top = tail.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop;
      setLong(top > scroller.clientHeight * 0.75);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(root);
    if (scroller) ro.observe(scroller);
    return () => ro.disconnect();
  }, []);
  const stableProps = useStableProps(props);
  // Als Abo und nicht als Wert im Kontext: Wechselt ein Kontextwert, geht React bei jeder Taste durch jeden Block der
  // Seite, um Leser zu suchen (2 000 Blöcke: ~4 ms), auch wenn es keinen gibt.
  const hostRenders = useMemo(() => new HostRenders(), []);
  useLayoutEffect(() => hostRenders.drawn(props), [hostRenders, props]);
  const ctx = useMemo<Ctx>(() => ({ ctrl, store, props: stableProps, editable, notify, places }), [ctrl, store, stableProps, editable, notify, places]);
  // Links im Text: ⌘-Klick öffnet sie. Ein einfacher Klick setzt beim Schreiben die Schreibmarke; auf gesperrten Seiten ist
  // es ein gewöhnlicher Link.
  const onLinkClick = (e: React.MouseEvent) => {
    const a = editable && e.target instanceof Element ? e.target.closest<HTMLAnchorElement>("[data-editable-id] a[href]") : null;
    if (!a) return;
    e.preventDefault();
    if (e.metaKey || e.ctrlKey) followLink(a.ownerDocument, a.getAttribute("href")!);
  };
  // ADR 0016 (E7): Echtzeit-Text und Präsenz über /collab (Dokument `text:<seite>`)
  const presence = useRealtime(store, pageID, props.collab, ctrl, props.me);
  const [peerShown, setPeerShown] = useState<{ client: number }>();
  usePeers(presence, props.me, (client, block) => {
    ctrl.editable(block)?.scrollIntoView({ block: "center" });
    setPeerShown({ client });
  }, props.onPeers);
  const slashItems = slash ? filterSlash(slashItems_, slash.query) : [];

  return (
    <EditorCtx.Provider value={ctx}>
    <HostRenderCtx.Provider value={hostRenders}>
      <div ref={rootRef} className={"bx2-editor" + (props.className ? " " + props.className : "")} data-testid="block-editor" data-root={pageID} data-theme={props.theme} data-collab={presence ? "" : undefined} data-long={long ? "" : undefined} data-empty={empty && editable ? "" : undefined}
        tabIndex={-1} onKeyDown={onKeyDown} onPointerDown={onPointerDown} onClick={onLinkClick} writingsuggestions="false">
        <BlockList parent={pageID} depth={0} />
        {editable ? <div className="bx2-tail" onClick={onTailClick} data-testid="block-editor-tail" data-hint={document.documentElement.hasAttribute("data-phone") ? "Write something…" : "Write something, or press / for commands"} /> : null}
        {presence ? <PresenceLayer presence={presence} ctrl={ctrl} store={store} root={rootRef.current} me={props.me} shown={peerShown} /> : null}
      </div>
      {props.outline === false ? null : <PageOutline store={store} pageID={pageID} container={rootEl} />}
      {slash && (slashItems.length || slash.query) ? <SlashMenu items={slashItems} state={slash} onChoose={chooseSlash} onHover={(i) => setSlash({ ...slash, index: i })} /> : null}
      {eqEdit ? <EquationPopover key={eqEdit.key} x={eqEdit.x} y={eqEdit.y} initial={eqEdit.value} onDone={commitEquation} /> : null}
      {menu ? <BlockMenu id={menu.id} x={menu.x} y={menu.y} view0={menu.view} onClose={closeMenu} onMove={props.pages ? setMoving : undefined} /> : null}
      {moving && props.pages ? (
        <MovePicker pages={props.pages} selfID={pageID} moving={moving} onClose={() => setMoving(undefined)}
          onPick={(page) => void (async () => {
            setMoving(undefined);
            const last = await props.pages?.lastChildKey?.(page.id).catch(() => undefined);
            if (cmd.moveBlocksToPage(store, moving, page.id, last)) {
              ctrl.clearSelection();
              notify("Moved to " + (page.title || "Untitled"));
            }
          })()} />
      ) : null}
      {linking ? <DatabasePicker source={databases} onClose={() => { const l = linking; setLinking(undefined); ctrl.setCaret({ id: l.after, from: textLen(store, l.after), to: textLen(store, l.after) }); }} onPick={(d) => void pickDatabase(linking, d)} /> : null}
      {mention && mention.items.length ? <MentionMenu state={mention} onChoose={chooseMention} onHover={(i) => setMention({ ...mention, index: i })} /> : null}
      {dateEdit ? <DatePopover key={dateEdit.id + ":" + dateEdit.from} state={dateEdit} onChange={(v) => changeDate(dateEdit, v)} onClose={() => setDateEdit(undefined)} /> : null}
      {link ? <LinkPopover x={link.x} y={link.y} value={link.value} onDone={commitLink} /> : null}
      {aiReq && props.ai ? <BlockAIBox key={aiReq.key} ai={props.ai} req={aiReq} onClose={() => setAIReq(undefined)} /> : null}
      {toolbar && editable && ctrl.caret && ctrl.caret.from !== ctrl.caret.to ? <FormatBar x={toolbar.x} y={toolbar.y} caret={ctrl.caret} onMark={(m) => { const c = ctrl.caret; if (c) run(format(c, m)); }}
        onLink={() => { const c = ctrl.caret; if (c && c.from !== c.to) openLink(c); }}
        onEquation={() => { const c = ctrl.caret; if (c && c.from !== c.to) openEquation(c.id, c.from, c.to, plainText(store.blocks.get(c.id)?.text).slice(c.from, c.to)); }}
        onTurn={() => { const c = ctrl.caret; if (!c || !toolbar) return; setMenu({ id: c.id, x: Math.max(8, toolbar.x - 160), y: toolbar.y + 4, view: "turn" }); }}
        onComment={comment}
        onAI={props.ai ? () => { const c = ctrl.caret; if (c && c.from !== c.to) openAI(c.id, c); } : undefined}
        onColor={(color) => { const c = ctrl.caret; if (c && c.from !== c.to) run(cmd.formatText(store, [R(c)], "color", color ?? false)); }} /> : null}
      {toolbar && !editable && comment ? (
        <div className="bx2-menu bx2-formatbar" role="toolbar" aria-label="Selected text" data-testid="read-bar" style={{ left: toolbar.x, top: Math.max(8, toolbar.y - 48) }} onPointerDown={(e) => e.preventDefault()}>
          <BasedButton variant="ghost" label="Comment" icon={<MenuIcon name="comment" />} onClick={comment} />
        </div>
      ) : null}
      {notice ? (
        <div className="bx-notice" role="status" data-testid="editor-notice">
          <span>{notice}</span>
          <BasedButton variant="ghost" label="Dismiss" onClick={() => setNotice(undefined)} />
        </div>
      ) : null}
    </HostRenderCtx.Provider>
    </EditorCtx.Provider>
  );
}

declare module "react" {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  interface HTMLAttributes<T> {
    writingsuggestions?: "true" | "false";
  }
}

// MARK: Ziehen – Ziel aus den vermessenen Zeilen

interface Measured {
  id: string;
  el: HTMLElement;
  top: number;
  bottom: number;
  wholeBottom: number;
  left: number;
  right: number;
  nestable: boolean;
  columnable: boolean;
}

/** Reine Regel: welcher Block, welche Seite. Exportiert für Tests. */
export function dropTarget(rows: readonly Pick<Measured, "id" | "top" | "bottom" | "wholeBottom" | "left" | "right" | "nestable" | "columnable">[], x: number, y: number): { id: string; side: BlockDropZone } | undefined {
  if (!rows.length) return undefined;
  // Zeilen, die horizontal passen (Spalten nebeneinander), dann die mit dem kleinsten Abstand in y
  const near = rows.filter((r) => x >= r.left - 48 && x <= r.right + 48);
  const pool = near.length ? near : rows;
  let best = pool[0]!;
  let bestD = Infinity;
  for (const r of pool) {
    const d = y < r.top ? r.top - y : y > r.bottom ? y - r.bottom : 0;
    // innerste Zeile bevorzugen (kleinere Höhe bei gleichem Abstand)
    if (d < bestD || (d === bestD && r.bottom - r.top < best.bottom - best.top)) { best = r; bestD = d; }
  }
  const r = best;
  if (r.columnable && y >= r.top && y <= r.bottom) {
    if (x < r.left + 24) return { id: r.id, side: "left" };
    if (x > r.right - 24) return { id: r.id, side: "right" };
  }
  const upper = y < (r.top + r.bottom) / 2;
  if (upper) return { id: r.id, side: "before" };
  if (r.nestable && x > r.left + 48) return { id: r.id, side: "inside" };
  return { id: r.id, side: "after" };
}

/** Spalten nur für Blöcke direkt auf der Seite oder direkt in einer Spalte. */
function isColumnable(store: WorkspaceStore, id: string, pageID: string): boolean {
  const b = store.blocks.get(id);
  if (!b) return false;
  if (b.parent === "b:" + pageID) return true;
  const p = store.blocks.get(b.parent.slice(2));
  return p?.type === "column";
}

// MARK: Blöcke

const BlockList = memo(function BlockList({ parent, depth }: { parent: string; depth: number }) {
  const { store, props } = useCtx();
  const kids = useKids(store, parent);
  useNumbering(store, parent);
  // Lange Seiten: zuerst der Anfang, der Rest nach dem ersten Bild (packages/ui/src/drawing.ts). Ein Sprungziel braucht gleich alles.
  const drawn = useSlices(kids.length, { list: parent, whole: props.focusBlock !== undefined });
  let num = 0;
  return (
    <>
      {(drawn < kids.length ? kids.slice(0, drawn) : kids).map((k) => {
        const t = store.blocks.get(k)?.type;
        num = t === "numberedList" ? num + 1 : 0;
        return <BlockView key={k} id={k} depth={depth} number={num} />;
      })}
    </>
  );
});

/** Bedienung mit dem Finger (Telefon, Tablet): dann gibt es keinen Griff beim Überfahren. */
const touchScreen = () => typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;

const BlockView = memo(function BlockView({ id, depth, number }: { id: string; depth: number; number: number }) {
  const { store, ctrl, places, props } = useCtx();
  const b = useBlock(store, id);
  const selected = useSelected(ctrl, id);
  const hasKids = useHasKids(store, id);
  if (!b || b.trashedAt !== undefined) return null;
  if (b.type === "columnList") return <Columns block={b} depth={depth} />;
  // Kinder eines Buttons sind seine Vorlage („Insert blocks“) – sie stehen in der Einrichtung, nicht unter dem Button
  const showKids = hasKids && b.type !== "callout" && b.type !== "syncedBlock" && b.type !== "table" && b.type !== "button";
  const color = typeof b.props?.color === "string" && b.props.color !== "default" ? b.props.color : undefined;
  // Abschnitt (Entscheidung 14. 11.): Toggle-Überschrift mit Hintergrundfarbe färbt den ganzen Block samt Inhalt als Fläche.
  const section = sectionColor(b);
  return (
    <div className={"bx2-block" + (section ? " bx2-section bx2-color-" + section : "")} data-block-id={id} data-type={b.type} data-selected={selected ? "" : undefined} data-depth={depth}>
      <Gutter id={id} />
      <div className={"bx2-row" + (color && !section ? " bx2-color-" + color : "")} dir={blockDirection(b)}>
        <BlockContent block={b} depth={depth} number={number} />
        <CommentMark id={id} places={places} onOpen={props.onOpenComments} />
      </div>
      {showKids ? <ChildList id={id} depth={depth + 1} /> : null}
    </div>
  );
});

/** Hintergrundfarbe eines Abschnitts: Toggle-Überschrift (H1–H3) mit „…Background“-Farbe, sonst undefined. */
export function sectionColor(b: { type: string; props?: Record<string, unknown> | undefined }): string | undefined {
  const c = b.props?.color;
  return /^heading[1-3]$/.test(b.type) && b.props?.toggleable === true && typeof c === "string" && c.endsWith("Background") ? c : undefined;
}

/** BSD-407 Teil 5: Abschnitt eines Meetings (Notizen, Zusammenfassung) – Klick in die freie Fläche schreibt am Ende weiter. */
function MeetingSection({ id, depth, placeholder }: { id: string; depth: number; placeholder: string | undefined }) {
  const { store, ctrl, editable } = useLiveCtx();
  const kids = useKids(store, id);
  const onClick = (e: React.MouseEvent) => {
    if (!editable || (e.target as Element).closest("[data-editable-id], button, input, a, [data-embed]:not(.bx2-meet)")) return;
    const row = (e.target as Element).closest<HTMLElement>(".bx2-block");
    const rowID = row && e.currentTarget.contains(row) ? row.dataset.blockId : undefined;
    if (rowID && cmd.isTextBlock(store.blocks.get(rowID))) { ctrl.setCaret(endCaret(store, rowID)); return; }
    const last = kids[kids.length - 1];
    const lb = last ? store.blocks.get(last) : undefined;
    if (lb && lb.type === "text" && textLen(store, lb.id) === 0) ctrl.setCaret({ id: lb.id, from: 0, to: 0 });
    else ctrl.apply(cmd.insertBlock(store, { inside: id, at: "end" }, "text"));
  };
  return (
    <div className="bx-meet-doc bx2-meet-doc" data-section-id={id} onClick={onClick}>
      {kids.length ? <BlockList parent={id} depth={depth} /> : placeholder ? <span className="bx2-meet-placeholder">{placeholder}</span> : null}
    </div>
  );
}

function ChildList({ id, depth }: { id: string; depth: number }) {
  const { store } = useCtx();
  const kids = useKids(store, id);
  if (!kids.length) return null;
  return <div className="bx2-children"><BlockList parent={id} depth={depth} /></div>;
}

/**
 * Plus und Griff sind Masken (blocks.css), keine SVGs: Beide stehen an jedem Block, und WebKit sucht für jedes Teil
 * eines SVGs alle Regeln der App neu ab. Neun Teile je Block waren dort die halbe Rechenzeit beim Öffnen einer Seite
 * mit 2 000 Blöcken und beim Schließen eines Dialogs darüber (26.12.2026).
 */
function Gutter({ id }: { id: string }) {
  const { store, ctrl, editable } = useCtx();
  if (!editable) return null;
  const add = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const b = store.blocks.get(id);
    if (b && b.type === "text" && plainText(b.text).length === 0) { ctrl.setCaret({ id, from: 0, to: 0 }); return; }
    ctrl.apply(cmd.insertBlock(store, { after: id }, "text"));
  };
  return (
    <div className="bx2-gutter" contentEditable={false}>
      <button type="button" className="bx2-gutter-btn" aria-label="Add block below" tabIndex={-1} onPointerDown={(e) => e.stopPropagation()} onClick={add}>
        <span className="bx2-gutter-plus" aria-hidden="true" />
      </button>
      <button type="button" className="bx2-gutter-btn bx2-grip" aria-label="Drag to move, click for options" tabIndex={-1} data-handle={id} data-testid="block-handle">
        <span className="bx2-gutter-grip" aria-hidden="true" />
      </button>
    </div>
  );
}

function Columns({ block, depth }: { block: Block; depth: number }) {
  const { store, ctrl } = useLiveCtx();
  const cols = useKids(store, block.id);
  const selected = useSelected(ctrl, block.id);
  return (
    <div className="bx2-block bx2-columns-block" data-block-id={block.id} data-type="columnList" data-selected={selected ? "" : undefined} data-depth={depth}>
      <div className="bx2-columns">
        {cols.map((c, i) => <Column key={c} id={c} depth={depth} next={cols[i + 1]} />)}
      </div>
    </div>
  );
}

/** Trenner zwischen zwei Spalten: Ziehen verteilt die Breite der beiden neu (ein Undo-Schritt am Ende). */
function ColumnResizer({ left, right }: { left: string; right: string }) {
  const { store, editable } = useLiveCtx();
  const onDown = (e: React.PointerEvent) => {
    if (!editable) return;
    e.preventDefault();
    e.stopPropagation();
    const sep = e.currentTarget as HTMLElement;
    const l = sep.parentElement as HTMLElement | null;
    const r = l?.nextElementSibling as HTMLElement | null;
    if (!l || !r) return;
    const lw = l.getBoundingClientRect().width, rw = r.getBoundingClientRect().width;
    const lr = Number(l.style.flexGrow) || 1, rr = Number(r.style.flexGrow) || 1;
    const total = lw + rw, sumR = lr + rr, startX = e.clientX;
    const was: [string, string] = [l.style.flexGrow, r.style.flexGrow];
    let ratios: [number, number] = [lr, rr];
    const doc = sep.ownerDocument;
    const move = (ev: PointerEvent) => {
      const nl = Math.min(Math.max(lw + ev.clientX - startX, total * 0.15), total * 0.85);
      ratios = [(nl / total) * sumR, ((total - nl) / total) * sumR];
      l.style.flexGrow = String(ratios[0]);
      r.style.flexGrow = String(ratios[1]);
    };
    doc.documentElement.classList.add("bx2-col-resizing");
    followPointer(doc, e.pointerId, move, (ev) => {
      doc.documentElement.classList.remove("bx2-col-resizing");
      if (ev) cmd.setColumnRatios(store, new Map([[left, ratios[0]], [right, ratios[1]]]));
      else [l.style.flexGrow, r.style.flexGrow] = was;
    });
  };
  return <div className="bx2-col-resize" role="separator" aria-orientation="vertical" aria-label="Resize columns" contentEditable={false} onPointerDown={onDown} />;
}

function Column({ id, depth, next }: { id: string; depth: number; next: string | undefined }) {
  const { store, editable } = useLiveCtx();
  const b = useBlock(store, id);
  const ratio = typeof b?.props?.ratio === "number" && b.props.ratio > 0 ? b.props.ratio : 1;
  return (
    <div className="bx2-column" data-column-id={id} style={{ flexGrow: ratio }}>
      <BlockList parent={id} depth={depth} />
      {editable ? <div className="bx2-col-tail" data-testid="column-tail" aria-hidden /> : null}
      {next ? <ColumnResizer left={id} right={next} /> : null}
    </div>
  );
}

/**
 * Inhalt einer Zeile. Die Textarten (Absatz, Überschrift, Liste, To-do, Toggle, Zitat, Trenner) stehen hier – sie
 * zeigen nur ihren eigenen Block und zeichnen nicht bei jeder Taste irgendwo auf der Seite neu. Alles andere zeichnet
 * `OtherContent` wie bisher mit der Hülle.
 */
function BlockContent({ block: b, depth, number }: { block: Block; depth: number; number: number }) {
  const { store, editable } = useCtx();
  switch (b.type) {
    case "heading1": case "heading2": case "heading3": case "heading4":
      if (b.props?.toggleable) {
        return (
          <>
            <button type="button" className="bx2-marker bx2-toggle" data-open={b.props?.isOpen ? "" : undefined} aria-label={b.props?.isOpen ? "Collapse" : "Expand"} aria-expanded={b.props?.isOpen === true}
              onClick={() => cmd.setBlockProps(store, [b.id], { isOpen: b.props?.isOpen ? undefined : true }, "Toggle")}>
              <ChevronIcon />
            </button>
            <HeadingField block={b} />
          </>
        );
      }
      return <HeadingField block={b} />;
    case "text": case "quote":
      return <TextField block={b} />;
    case "bulletedList":
      return <><span className="bx2-marker" contentEditable={false}>{["•", "◦", "▪"][depth % 3]}</span><TextField block={b} /></>;
    case "numberedList":
      return <><span className="bx2-marker bx2-number" contentEditable={false}>{numberLabel(number, depth)}.</span><TextField block={b} /></>;
    case "todo":
      return (
        <>
          <span className="bx2-marker" contentEditable={false}>
            <input type="checkbox" className="bx2-check" checked={b.props?.checked === true} disabled={!editable} aria-label="Done"
              onChange={() => cmd.setChecked(store, b.id, !b.props?.checked)} />
          </span>
          <TextField block={b} />
        </>
      );
    case "toggle":
      return (
        <>
          <button type="button" className="bx2-marker bx2-toggle" data-open={b.props?.isOpen ? "" : undefined} aria-label={b.props?.isOpen ? "Collapse" : "Expand"} aria-expanded={b.props?.isOpen === true}
            onClick={() => cmd.setBlockProps(store, [b.id], { isOpen: !b.props?.isOpen }, "Toggle")}>
            <ChevronIcon />
          </button>
          <TextField block={b} />
        </>
      );
    case "divider":
      return <hr className="bx2-divider" />;
    default:
      return <OtherContent block={b} depth={depth} />;
  }
}

function OtherContent({ block: b, depth }: { block: Block; depth: number }) {
  const { store, props, editable } = useLiveCtx();
  switch (b.type) {
    case "code":
      return <CodeBlock block={b} />;
    case "callout": {
      const imported = importedCalloutIcon(b);
      return (
        <div className="bx2-callout">
          {imported ? <span className="bx2-callout-icon"><IconView icon={imported} fallback="💡" /></span> : <CalloutIcon block={b} />}
          <div className="bx2-callout-body">
            {imported ? <ImportedIconTitle block={b} /> : <TextField block={b} />}
            <ChildList id={b.id} depth={depth + 1} />
          </div>
        </div>
      );
    }
    case "page": case "databasePage": case "linkToPage": {
      const target = b.type === "linkToPage" ? b.props?.linkTarget : b.id;
      if (b.type === "page" && isBoardPage(b) && props.renderBoard) return <BoardBlock block={b} />;
      return <PageLink target={target} />;
    }
    case "databaseInline": {
      const dbID = b.props?.databaseID;
      const viewIDs = b.props?.viewIDs ?? [];
      return (
        <div className="bx2-embed bx2-database" data-embed="" contentEditable={false}>
          {dbID && props.renderDatabase ? props.renderDatabase({ blockID: b.id, databaseID: dbID, viewID: viewIDs[0] ?? "", viewIDs }) : <span className="bx2-muted">Database</span>}
        </div>
      );
    }
    case "image":
      return <ImageBlock block={b} />;
    case "equation":
      return <EquationBlock block={b} />;
    case "bookmark": case "embed": {
      const url = b.props?.url ?? "";
      if (!url) return <UrlPrompt block={b} />;
      // BSD-407: bekannte Anbieter (YouTube, Vimeo, Loom, Figma, …) als iframe, alles andere als Karte
      const frame = b.type === "embed" ? embedTarget(url) : undefined;
      if (frame) return <EmbedFrame target={frame} url={url} source={props.embedSource} fallback={<BookmarkCard block={b} url={url} />} />;
      return <BookmarkCard block={b} url={url} />;
    }
    case "video": case "audio": case "file": case "pdf":
      return <FileBlock block={b} />;
    case "table":
      return <TableBlock block={b} />;
    case "tableOfContents":
      return <TableOfContents />;
    case "button":
      return <ButtonBlock block={b} depth={depth} />;
    case "meeting":
      // BSD-407 Teil 5: Aufnahme, Notizen, Zusammenfassung, Transkript (Notizen/Zusammenfassung sind Blöcke dieses Editors)
      return <MeetingBlock id={b.id} store={store} editable={editable} host={props.meeting} pages={props.pages} onOpenPage={props.onOpenPage}
        renderSection={(section, placeholder) => <MeetingSection id={section} depth={depth + 1} placeholder={placeholder} />} />;
    case "syncedBlock":
      return <SyncedBlockView block={b} depth={depth} />;
    default:
      return <div className="bx2-embed bx2-unsupported" data-embed="" contentEditable={false}>{labelOf(b)}<span className="bx2-muted"> · in the new editor soon</span></div>;
  }
}

const PASTE_PROBLEMS: Record<SyncedPasteProblem, string> = {
  noSource: "That synced block no longer exists.",
  alreadyOnPage: "This synced block is already on this page.",
  insideItself: "A synced block can't be placed inside itself.",
};

/**
 * Synced Block (BSD-407 Teil 4, wie im alten Editor): das Original zeigt seine Kinder, eine Kopie die des Originals
 * (bearbeitbar). Kopie: „Original in <Seite>“ öffnet die Seite des Originals, „Unsync“ macht den Inhalt zu eigenen
 * Blöcken (Kern unsyncCopy, ein Undo-Schritt). Liegt das Original im Papierkorb, zeigt die Kopie einen Hinweis.
 */
function SyncedBlockView({ block: b, depth }: { block: Block; depth: number }) {
  const { store, props, editable } = useLiveCtx();
  const raw = typeof b.props?.syncSource === "string" ? b.props.syncSource : undefined;
  const isCopy = raw !== undefined && raw !== b.id;
  const missing = isCopy && !store.blocks.has(raw);
  const source = isCopy && !missing ? raw : b.id;
  const trashed = isCopy && !missing ? trashedRoot(store, raw) : undefined;
  const home = isCopy && !missing ? containingPage(store, raw) : undefined;
  const dir = props.pages;
  const homeRef = useSyncExternalStore(dir ? dir.subscribe : storeSubscribe(store), () => (home ? dir?.get(home) : undefined));
  const homeTitle = home ? (homeRef && !homeRef.missing ? homeRef.title : plainText(store.blocks.get(home)?.text)) || "Untitled" : undefined;
  return (
    <div className="bx2-embed bx2-synced" data-embed="" data-synced-copy={isCopy ? "" : undefined} data-trashed={trashed ? "true" : undefined}>
      {isCopy ? (
        <div className="bx2-synced-bar" contentEditable={false}>
          {home && !trashed ? <BasedButton variant="ghost" label={"Original in " + homeTitle} onClick={() => props.onOpenPage?.(home)} /> : null}
          {editable ? <BasedButton variant="ghost" label="Unsync" onClick={() => unsyncCopy(store, b.id)} /> : null}
        </div>
      ) : null}
      {trashed ? (
        <div className="bx2-synced-note" role="status" contentEditable={false}>
          The original of this synced block is in the Trash{homeTitle ? ` (${homeTitle})` : ""}. Restore it there, or unsync to keep the content here.
        </div>
      ) : null}
      {missing ? <span className="bx2-muted">The original synced block was deleted.</span> : <ChildList id={source} depth={depth + 1} />}
      {!missing && !store.children("b:" + source).length ? <span className="bx2-muted">Synced block</span> : null}
    </div>
  );
}

/** BSD-407 Teil 3: Überschriften sind für Hilfstechnik Überschriften (Rolle `heading`, Ebene), das Feld bleibt Textfeld. */
function HeadingField({ block: b }: { block: Block }) {
  return <div className="bx2-field-wrap" role="heading" aria-level={Number(b.type.slice(-1)) || 1}><TextField block={b} /></div>;
}

function numberLabel(n: number, depth: number): string {
  const k = Math.max(1, n);
  if (depth % 3 === 1) return String.fromCharCode(96 + (((k - 1) % 26) + 1));
  if (depth % 3 === 2) return ["i", "ii", "iii", "iv", "v", "vi", "vii", "viii", "ix", "x"][(k - 1) % 10]!;
  return String(k);
}

/**
 * Board mitten in der Seite (Elija 17./18.11.): Kopfzeile wie eine Seite – Icon (änderbar, Standard Board-Icon) und
 * Titel (öffnet das Board) –, rechts die Sperre. Gesperrt bleibt die Fläche auf ihrem Ausschnitt stehen und die Seite
 * scrollt darüber hinweg; ein Doppelklick betritt sie, Esc oder ein Klick daneben verlässt sie wieder.
 */
function BoardBlock({ block: b }: { block: Block }) {
  const { store, editable, props } = useLiveCtx();
  const [picking, setPicking] = useState(false);
  const [entered, setEntered] = useState(false);
  const read = useRef<(() => Camera) | undefined>(undefined);
  const root = useRef<HTMLDivElement>(null);
  const view = boardEmbedView(b);
  const locked = view !== undefined;
  const frozen = locked && !entered;
  useEffect(() => {
    if (!entered) return;
    const down = (e: PointerEvent) => { if (!root.current?.contains(e.target as Node)) setEntered(false); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape" && root.current?.contains(document.activeElement)) setEntered(false); };
    document.addEventListener("pointerdown", down, true);
    document.addEventListener("keydown", key, true);
    return () => { document.removeEventListener("pointerdown", down, true); document.removeEventListener("keydown", key, true); };
  }, [entered]);
  const bindCamera = useCallback((r: (() => Camera) | undefined) => { read.current = r; }, []);
  const camera = useMemo(() => (view ? { x: view.x, y: view.y, zoom: view.zoom } : undefined), [view?.x, view?.y, view?.zoom]);
  const embed = useMemo(() => ({ camera, frozen, bindCamera }), [camera, frozen, bindCamera]);
  const icon = typeof b.props?.icon === "string" ? b.props.icon : undefined;
  const title = plainText(b.text);
  const toggleLock = () => {
    if (locked) { setBoardEmbedView(store, b.id, undefined); return; }
    const c = read.current?.();
    if (!c) return;
    setBoardEmbedView(store, b.id, { x: Math.round(c.x * 100) / 100, y: Math.round(c.y * 100) / 100, zoom: c.zoom });
    setEntered(false);
  };
  return (
    <div ref={root} className="bx2-embed bx2-board" data-embed="" data-no-marquee="" contentEditable={false} data-testid="board-block" data-locked={locked ? "" : undefined} data-entered={entered ? "" : undefined}>
      <div className="bx2-board-head">
        <span className="bx2-board-icon">
          <BasedIconButton label="Change icon" disabled={!editable} icon={<IconView icon={icon} fallback={<MenuIcon name="board" />} />} onClick={() => setPicking(true)} />
          {picking ? (
            <EmojiPicker className="bx-callout-picker" current={icon} onClose={() => setPicking(false)}
              onPick={(e) => { setPicking(false); cmd.setBlockProps(store, [b.id], { icon: e ?? undefined }, e ? "Change icon" : "Remove icon"); }} />
          ) : null}
        </span>
        <span className="bx2-board-title"><BasedButton label={title || "Untitled"} variant="ghost" ariaLabel={`Open ${title || "Untitled"}`} onClick={() => props.onOpenPage?.(b.id)} /></span>
        {editable ? (
          <span className="bx2-board-tools">
            {entered ? <BasedButton label="Done" variant="ghost" onClick={() => setEntered(false)} /> : null}
            <BasedIconButton label={locked ? "Unlock view" : "Lock view"} tooltip={locked ? "Unlock view" : "Lock view here"} pressed={locked} testID="board-lock"
              icon={<MenuIcon name={locked ? "lock" : "unlock"} />} onClick={toggleLock} />
          </span>
        ) : null}
      </div>
      <div className="bx2-board-frame">
        <div className="bx2-board-body" {...(frozen ? { inert: true } : {})}>{props.renderBoard?.({ blockID: b.id, pageID: b.id, embed })}</div>
        {frozen ? <div className="bx2-board-shield" data-testid="board-shield" title="Double-click to enter" onDoubleClick={() => setEntered(true)} /> : null}
      </div>
    </div>
  );
}

function PageLink({ target }: { target: string | undefined }) {
  const { store, props } = useLiveCtx();
  const dir = props.pages;
  const ref = useSyncExternalStore(dir ? dir.subscribe : storeSubscribe(store), () => (target ? dir?.get(target) : undefined));
  const local = target ? store.blocks.get(target) : undefined;
  const title = ref?.title ?? (local ? plainText(local.text) : "") ?? "";
  const icon = ref?.icon ?? (typeof local?.props?.icon === "string" ? local.props.icon : undefined);
  return (
    <button type="button" className="bx2-pagelink" data-embed="" contentEditable={false} onClick={() => target && props.onOpenPage?.(target)}>
      <span className="bx2-pagelink-icon" aria-hidden="true"><IconView icon={icon} fallback={<MenuIcon name={isBoardPage(local) ? "board" : "page"} />} /></span>
      <span className="bx2-pagelink-title">{title || "Untitled"}</span>
    </button>
  );
}

/**
 * Web-Bookmark als Karte. BSD-407 (wie BSD-209 im alten Editor): „Fetch preview“ holt Titel und Beschreibung nur auf
 * ausdrücklichen Klick und nur, wo die Hülle das kann (Desktop, Test-Haken); Fehler stehen als Satz unter der Karte.
 */
function BookmarkCard({ block: b, url }: { block: Block; url: string }) {
  const { store, editable, props } = useLiveCtx();
  const meta = b.props?.bookmark;
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | undefined>();
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const fetchLink = props.fetchLinkPreview;
  const fetchPreview = async () => {
    if (busy || !fetchLink) return;
    setBusy(true);
    setNote(undefined);
    await fetchBookmarkPreview(url, {
      fetch: fetchLink,
      exists: () => mounted.current && store.blocks.get(b.id)?.trashedAt === undefined && store.blocks.has(b.id),
      apply: (m) => cmd.setBlockProps(store, [b.id], { bookmark: m }, "Fetch preview"),
      notify: (m) => { if (mounted.current) setNote(m); },
    });
    if (mounted.current) setBusy(false);
  };
  const card = (
    <a className="bx2-bookmark" href={url} target="_blank" rel="noopener noreferrer">
      <span className="bx2-bookmark-title">{meta?.title || url || labelOf(b)}</span>
      {meta?.summary ? <span className="bx2-bookmark-summary">{meta.summary}</span> : null}
      {meta?.title || !url ? <span className="bx2-bookmark-url">{url}</span> : null}
    </a>
  );
  return (
    <div className="bx2-embed bx2-bookmark-block" data-embed="" contentEditable={false}>
      {card}
      {editable && fetchLink ? (
        <span className="bx2-bookmark-actions">
          <BasedButton variant="ghost" busy={busy} onClick={() => void fetchPreview()}
            label={busy ? "Fetching preview…" : meta?.title ? "Refresh preview" : "Fetch preview"} />
          {note ? <span className="bx2-muted" role="status">{note}</span> : null}
        </span>
      ) : null}
    </div>
  );
}

/** Ausrichtung eines Bildes (Record `props.align`, wie Swift und der alte Editor): links ist die Vorgabe (kein Wert). */
export function imageAlign(v: unknown): "left" | "center" | "right" {
  return v === "center" || v === "right" ? v : "left";
}

const ALIGN_ICON = { left: "alignLeft", center: "alignCenter", right: "alignRight" } as const;

function ImageBlock({ block: b }: { block: Block }) {
  const raw = b.props?.asset ? ASSET_URL_PREFIX + b.props.asset.id : b.props?.url;
  const src = useFileURL(raw);
  const width = typeof b.props?.width === "number" ? b.props.width : undefined;
  const align = imageAlign(b.props?.align);
  const { store, props, editable, ctrl, notify } = useLiveCtx();
  // nach einer Aktion am Bild ist es gewählt und der Editor hat den Fokus: ⌘Z/⇧⌘Z, Entf und Pfeile wirken (wie Notion)
  const selectSelf = () => { ctrl.select([b.id]); ctrl.root?.focus({ preventScroll: true }); };
  const input = useRef<HTMLInputElement>(null);
  const replaceInput = useRef<HTMLInputElement>(null);
  const captionRef = useRef<HTMLInputElement>(null);
  /** Wird gerade beschriftet, bleibt das Feld auch, solange ein anderswo getauschtes Bild lädt (Astra, S8-002). */
  const [captioning, setCaptioning] = useState(false);
  const fig = useRef<HTMLElement>(null);
  const [busy, setBusy] = useState(false);
  const [live, setLive] = useState<number | undefined>();
  // BSD-407 Teil 3: Doppelklick zeigt das Bild groß (wie im alten Editor, BSD-168/290); Teil 6.3 auch per Knopf
  const [viewing, setViewing] = useState<ImageView | undefined>();
  const closeViewer = useCallback(() => setViewing(undefined), []);
  /** Der jüngste Upload zählt: Ein älterer, der länger braucht, ersetzt ihn nicht mehr. */
  const uploads = useRef(0);
  const upload = async (f: File | undefined, label = "Add image") => {
    if (!f || !props.uploadFile) return;
    const mine = ++uploads.current;
    setBusy(true);
    const release = props.keepOpen?.();
    try {
      const url = await props.uploadFile(f, b.id);
      // Ersetzen: die neue Datei gilt, ein älterer Verweis fällt weg (ein Undo-Schritt)
      if (mine === uploads.current) cmd.setBlockProps(store, [b.id], uploadedProps(url, f), label);
    } catch (e) { notify(notAdded(f, e));
    } finally { if (mine === uploads.current) setBusy(false); release?.(); }
  };
  // Breite am Rand ziehen (wie Notion); gespeichert in Pixeln, ein Undo-Schritt beim Loslassen. Mittig wächst das Bild
  // nach beiden Seiten (doppelter Weg), sonst nur zur gezogenen Seite.
  const startResize = (e: React.PointerEvent, side: "left" | "right") => {
    e.preventDefault();
    e.stopPropagation();
    const img = fig.current?.querySelector("img");
    const host = fig.current?.parentElement;
    if (!img || !host) return;
    const x0 = e.clientX, w0 = img.getBoundingClientRect().width, max = host.getBoundingClientRect().width;
    const factor = (align === "center" ? 2 : 1) * (side === "left" ? -1 : 1);
    let w = w0;
    const move = (ev: PointerEvent) => { w = Math.round(Math.max(80, Math.min(max, w0 + (ev.clientX - x0) * factor))); setLive(w); };
    followPointer(img.ownerDocument, e.pointerId, move, (ev) => {
      setLive(undefined);
      if (!ev) return;
      if (w !== w0) cmd.setBlockProps(store, [b.id], { width: w }, "Resize image");
      selectSelf();
    });
  };
  const caption = b.props?.caption !== undefined ? plainText(b.props.caption) : undefined;
  const shown = live ?? width;
  const setAlign = (a: "left" | "center" | "right") => { cmd.setBlockProps(store, [b.id], { align: a === "left" ? undefined : a }, "Align image"); selectSelf(); };
  const download = () => {
    if (!src) return;
    const a = (fig.current?.ownerDocument ?? document).createElement("a");
    a.href = src;
    a.download = b.props?.asset?.name ?? (b.props?.url && !b.props.url.startsWith("blob:") ? b.props.url.split("/").pop()?.split("?")[0] : undefined) ?? "image";
    a.rel = "noopener";
    a.click();
  };
  return (
    <figure ref={fig} className="bx2-embed bx2-image" data-embed="" contentEditable={false} data-url={raw} data-align={align}
      onDragOver={(e) => { if (editable && props.uploadFile && e.dataTransfer.types.includes("Files")) e.preventDefault(); }}
      onDrop={(e) => { const f = e.dataTransfer.files[0]; if (editable && f?.type.startsWith("image/")) { e.preventDefault(); void upload(f); } }}>
      {src ? (
        <span className="bx2-image-frame" style={shown ? { width: shown } : undefined}>
          <img src={src} alt={caption ?? ""} draggable={false} onDoubleClick={(e) => { const v = imageAt(e.target); if (v) { e.preventDefault(); setViewing(v); } }} />
          {editable ? (
            <>
              <span className="bx2-image-handle bx2-image-handle-left" role="separator" aria-orientation="vertical" aria-label="Drag the left edge to resize" onPointerDown={(e) => startResize(e, "left")} />
              <span className="bx2-image-handle" role="separator" aria-orientation="vertical" aria-label="Resize image" onPointerDown={(e) => startResize(e, "right")} />
            </>
          ) : null}
          {/* BSD-407 Teil 6.3: Bildleiste wie im alten Editor – Ausrichtung, Beschriftung, Ersetzen, Herunterladen, Vollbild */}
          <span className="bx2-image-tools" role="toolbar" aria-label="Image" data-testid="image-toolbar" onMouseDown={(e) => e.preventDefault()}>
            {editable ? (["left", "center", "right"] as const).map((a) => (
              <BasedIconButton key={a} label={`Align ${a}`} pressed={align === a} icon={<MenuIcon name={ALIGN_ICON[a]} />} onClick={() => setAlign(a)} />
            )) : null}
            {editable ? <BasedIconButton label="Caption" icon={<MenuIcon name="caption" />} onClick={() => { captionRef.current?.focus(); }} /> : null}
            {editable && props.uploadFile ? <BasedIconButton label={busy ? "Uploading…" : "Replace image"} disabled={busy} icon={<MenuIcon name="sync" />} onClick={() => replaceInput.current?.click()} /> : null}
            <BasedIconButton label="Download" icon={<MenuIcon name="download" />} onClick={download} />
            <BasedIconButton label="View full size" icon={<MenuIcon name="expand" />} onClick={() => src && setViewing({ src, alt: caption ?? "" })} />
            {editable && props.uploadFile ? <input ref={replaceInput} type="file" accept="image/*" hidden aria-label="Replace image file" onChange={(e) => { void upload(e.target.files?.[0], "Replace image"); e.target.value = ""; }} /> : null}
          </span>
        </span>
      ) : raw ? (
        // BSD-407 Teil 3: Bild mit Datei, die (noch) nicht auf diesem Gerät ist – kein „Add an image“, sondern der
        // Platzhalter der Hülle (assetBridge: Zustand am <img>, Hinweis am Block mit `data-url`, assets.css)
        <span className="bx2-image-frame" style={shown ? { width: shown } : undefined}><img alt={caption ?? ""} draggable={false} /></span>
      ) : (
        <span className="bx2-image-empty">
          <button type="button" className="bx2-placeholder-btn" disabled={!editable || !props.uploadFile || busy} onClick={() => input.current?.click()}>
            {busy ? "Uploading…" : "Add an image"}
            <input ref={input} type="file" accept="image/*" hidden onChange={(e) => { void upload(e.target.files?.[0]); e.target.value = ""; }} />
          </button>
          {editable ? (
            // BSD-407: Bild per Link (wie „Embed link“ im alten Editor) – Enter übernimmt die Adresse
            <input className="bx2-link-input" aria-label="Image link" placeholder="…or paste an image link" onKeyDown={(e) => {
              if (e.key !== "Enter") return;
              e.preventDefault();
              const u = e.currentTarget.value.trim();
              if (u) cmd.setBlockProps(store, [b.id], { url: /^[a-z]+:/i.test(u) ? u : "https://" + u }, "Add image link");
            }} />
          ) : null}
        </span>
      )}
      {(src || captioning) && (caption !== undefined || editable) ? (
        <DraftInput ref={captionRef} onHeld={setCaptioning} className="bx2-caption" aria-label="Caption" placeholder={editable ? "Add a caption" : ""} readOnly={!editable} value={caption ?? ""}
          onCommit={(v) => { cmd.setBlockProps(store, [b.id], { caption: v || undefined }, "Caption"); }}
          onKeyDown={(e) => { if (e.key === "Enter" || e.key === "Escape") { e.preventDefault(); (e.target as HTMLInputElement).blur(); } }} />
      ) : null}
      {viewing ? <ImageViewer view={viewing} onClose={closeViewer} /> : null}
    </figure>
  );
}

function useFileURL(raw: string | undefined): string | undefined {
  const { props } = useLiveCtx();
  // Zu welcher Datei die Adresse gehört: Bis die neue gelesen ist, gälte sonst die alte unter dem neuen Namen.
  const [found, setFound] = useState<{ raw: string; src: string | undefined }>();
  const stored = !!raw?.startsWith(ASSET_URL_PREFIX) && !!props.resolveFileUrl;
  useEffect(() => {
    if (!raw || !stored) return;
    let alive = true;
    void props.resolveFileUrl!(raw).then((src) => { if (alive) setFound({ raw, src }); }).catch(() => undefined);
    return () => { alive = false; };
  }, [raw, stored, props]);
  return stored ? (found?.raw === raw ? found?.src : undefined) : raw;
}

function UrlPrompt({ block: b }: { block: Block }) {
  const { store, editable } = useLiveCtx();
  const [v, setV] = useState("");
  const save = () => { const u = v.trim(); if (u) cmd.setBlockProps(store, [b.id], { url: /^[a-z]+:/i.test(u) ? u : "https://" + u }, "Add link"); };
  return (
    <div className="bx2-embed bx2-url" data-embed="" contentEditable={false}>
      <input autoFocus={editable} className="bx2-link-input" aria-label={b.type === "embed" ? "Embed link" : "Bookmark link"} placeholder={b.type === "embed" ? "Paste a link to embed…" : "Paste a link to create a bookmark…"}
        readOnly={!editable} value={v} onChange={(e) => setV(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); save(); } }} />
    </div>
  );
}

/**
 * BSD-407 Teil 4: hochgeladene Datei als Record-Felder. Dateien in der Ablage stehen kanonisch in `asset` (Name, Typ,
 * Größe – wie Swift, Importer und der alte Editor); bis jetzt schrieb der Block-Editor nur `url: "based-asset:<id>"`
 * (ohne Namen; solche Blöcke werden weiter gelesen). Andere Adressen bleiben `url`.
 */
export function uploadedProps(url: string, f: { name: string; type: string; size: number }): { url?: string; asset?: { id: string; name: string; mime?: string; size?: number } } {
  if (!url.startsWith(ASSET_URL_PREFIX)) return { url, asset: undefined };
  return { asset: { id: url.slice(ASSET_URL_PREFIX.length), name: f.name, ...(f.type ? { mime: f.type } : {}), size: Math.round(f.size) }, url: undefined };
}

/** Welcher Block eine eingefügte oder abgelegte Datei zeigt. */
export function fileBlockType(f: { type: string; name: string }): "image" | "video" | "audio" | "pdf" | "file" {
  for (const kind of ["image", "video", "audio"] as const) if (f.type.startsWith(kind + "/")) return kind;
  return f.type === "application/pdf" || /\.pdf$/i.test(f.name) ? "pdf" : "file";
}

function FileBlock({ block: b }: { block: Block }) {
  const raw = b.props?.asset ? ASSET_URL_PREFIX + b.props.asset.id : b.props?.url;
  const src = useFileURL(raw);
  const { store, props, editable, notify } = useLiveCtx();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  if (!raw) {
    const accept = b.type === "video" ? "video/*" : b.type === "audio" ? "audio/*" : b.type === "pdf" ? "application/pdf" : undefined;
    const upload = async (f: File | undefined) => {
      if (!f || !props.uploadFile) return;
      setBusy(true);
      const release = props.keepOpen?.();
      try { cmd.setBlockProps(store, [b.id], uploadedProps(await props.uploadFile(f, b.id), f), "Upload"); }
      catch (e) { notify(notAdded(f, e)); }
      finally { setBusy(false); release?.(); }
    };
    return (
      <div className="bx2-embed bx2-image" data-embed="" contentEditable={false}>
        <button type="button" className="bx2-placeholder-btn" disabled={!editable || !props.uploadFile || busy} onClick={() => input.current?.click()}>
          {busy ? "Uploading…" : "Upload " + labelOf(b).toLowerCase()}
          <input ref={input} type="file" accept={accept} hidden onChange={(e) => { void upload(e.target.files?.[0]); e.target.value = ""; }} />
        </button>
      </div>
    );
  }
  const name = b.props?.asset?.name ?? (b.props?.url ? b.props.url.split("/").pop() : undefined) ?? labelOf(b);
  // BSD-447: Based-Leiste statt der Browser-Steuerung (System-Element)
  if ((b.type === "video" || b.type === "audio") && src) return <div className="bx2-embed" data-embed="" contentEditable={false}><BasedMediaPlayer src={src} kind={b.type === "video" ? "video" : "audio"} label={name} testID="media-player" /></div>;
  // BSD-407: PDF mit Vorschau (wie der alte Editor); der Link darunter öffnet es ganz
  if (b.type === "pdf" && src) {
    return (
      <div className="bx2-embed bx2-pdf" data-embed="" contentEditable={false}>
        <object className="bx2-pdf-frame" data={src} type="application/pdf" aria-label="PDF preview"><a href={src} target="_blank" rel="noopener noreferrer">Open PDF</a></object>
        <a className="bx2-file" href={src} target="_blank" rel="noopener noreferrer"><span className="bx2-file-name">{name}</span></a>
      </div>
    );
  }
  const link = (
    <a className="bx2-embed bx2-file" data-embed="" contentEditable={false} data-url={raw} href={src} target="_blank" rel="noopener noreferrer" download={b.type === "file" ? name : undefined}>
      <span className="bx2-file-icon" aria-hidden="true"><MenuIcon name={b.type === "pdf" ? "page" : "file"} /></span><span className="bx2-file-name">{name}</span>
    </a>
  );
  // BSD-260 Teil 17: Text-, Code- und CSV-Dateien aus der Ablage zeigen unter dem Link eine Vorschau (Kern previewFile);
  // fremde Adressen werden nicht abgerufen.
  const previewable = b.type === "file" && b.props?.asset !== undefined && (previewKind(name, b.props.asset.mime) === "text" || previewKind(name, b.props.asset.mime) === "csv");
  if (!previewable || !src) return link;
  return <div className="bx2-embed bx2-file-wrap" data-embed="" contentEditable={false}>{link}<FilePreviewView name={name} mime={b.props?.asset?.mime} src={src} /></div>;
}

/** Vorschau-Grenzen im Block: klein halten, die ganze Datei öffnet der Link. */
const BLOCK_PREVIEW = { maxBytes: 64 * 1024, maxRows: 20, maxColumns: 12 } as const;

function FilePreviewView({ name, mime, src }: { name: string; mime: string | undefined; src: string }) {
  const [preview, setPreview] = useState<FilePreview>();
  useEffect(() => {
    let alive = true;
    void fetch(src).then((r) => r.arrayBuffer()).then((buf) => {
      if (alive) setPreview(previewFile({ name, ...(mime ? { mime } : {}), bytes: new Uint8Array(buf) }, BLOCK_PREVIEW));
    }).catch(() => undefined);
    return () => { alive = false; };
  }, [src, name, mime]);
  if (preview?.kind === "text") {
    return <pre className="bx2-file-preview" data-testid="file-preview" data-kind="text">{preview.text}{preview.truncated ? "\n…" : ""}</pre>;
  }
  if (preview?.kind === "csv") {
    return (
      <div className="bx2-file-preview" data-testid="file-preview" data-kind="csv">
        <table className="bx2-file-table">
          <thead><tr>{preview.header.map((h, i) => <th key={i}>{h}</th>)}</tr></thead>
          <tbody>{preview.rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j}>{c}</td>)}</tr>)}</tbody>
        </table>
        {preview.truncated ? <span className="bx2-file-more">Preview shows the first rows. Open the file for everything.</span> : null}
      </div>
    );
  }
  return null;
}

/**
 * Eine Zelle. Sie speichert beim Tippen (wie jedes Textfeld), nicht erst beim Verlassen: sonst war das zuletzt
 * Getippte nach einem Neuladen weg. Das DOM schreibt sie nur neu, wenn der Text von außen kommt, damit die
 * Schreibmarke stehen bleibt.
 */
function TableCell({ text, label, at, onFocus, onText, onKeyDown }: { text: string; label: string; at: string; onFocus: () => void; onText: (text: string) => void; onKeyDown: (e: React.KeyboardEvent<HTMLElement>) => void }) {
  const ref = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (el && (el.textContent ?? "") !== text) el.textContent = text;
  }, [text]);
  const save = (e: { currentTarget: HTMLElement; nativeEvent?: Event }) => {
    if (!(e.nativeEvent as InputEvent | undefined)?.isComposing) onText(e.currentTarget.textContent ?? "");
  };
  return (
    <span ref={ref} className="bx2-cell" dir="auto" contentEditable="plaintext-only" suppressContentEditableWarning role="textbox" aria-label={label} data-cell={at}
      onFocus={onFocus} onInput={save} onBlur={(e) => onText(e.currentTarget.textContent ?? "")} onKeyDown={onKeyDown} />
  );
}

function TableBlock({ block: b }: { block: Block }) {
  const { store, editable, ctrl } = useLiveCtx();
  // BSD-407 Teil 3: gemeinsames Format – Zeilen sind Kind-Blöcke `tableRow` mit `cells` (Kern `tableModel`); neu zeichnen,
  // wenn sich eine Zeile ändert
  useSyncExternalStore(storeSubscribe(store), () => store.revision);
  const m = cmd.tableModel(store, b.id) ?? { cols: 1, rows: [], header: false };
  const rows = m.rows.length ? m.rows : [{ cells: Array.from({ length: m.cols }, () => "" as RichText) }];
  // Zelle bearbeiten: als Klartext; Formatierung außerhalb der geänderten Stelle bleibt (Kern setTableCell)
  const setCell = (i: number, j: number, text: string) => {
    if (m.rows.length === 0) { if (text) { cmd.addTableRow(store, b.id); cmd.setTableCell(store, b.id, 0, j, text); } return; }
    cmd.setTableCell(store, b.id, i, j, text);
  };
  // BSD-407: Zeile/Spalte der zuletzt bearbeiteten Zelle löschen (die letzte bleibt)
  // Gemerkt wird die Zeile selbst, nicht ihre Nummer: kommt von anderswo eine davor dazu, bleibt es dieselbe.
  const [picked, setAt] = useState<{ i: number; j: number; row?: string | undefined } | undefined>();
  const pickedRow = !picked ? -1 : picked.row ? m.rows.findIndex((r) => r.id === picked.row) : picked.i;
  const at = picked && pickedRow >= 0 && pickedRow < rows.length && picked.j < m.cols ? { i: pickedRow, j: picked.j } : undefined;
  // Spalten haben keine Kennung: ist eine weg, gilt die gemerkte Nummer nicht mehr. Eine alte flache Tabelle bekommt
  // ihre Zeilen erst beim ersten Bearbeiten, dann wird die Kennung nachgetragen.
  const cols = useRef(m.cols);
  const tableRef = useRef<HTMLTableElement>(null);
  const lateRow = picked && !picked.row ? m.rows[picked.i]?.id : undefined;
  useLayoutEffect(() => {
    if (m.cols < cols.current) {
      setAt(undefined);
      // Das Feld unter der Schreibmarke gehört jetzt womöglich einer anderen Spalte: Das nächste Zeichen darf nicht hinein.
      const active = tableRef.current?.ownerDocument.activeElement;
      if (active instanceof HTMLElement && active.dataset.cell && tableRef.current!.contains(active)) active.blur();
    }
    else if (lateRow) setAt((p) => (p && !p.row ? { ...p, row: lateRow } : p));
    cols.current = m.cols;
  }, [m.cols, lateRow]);
  const deleteRow = () => { if (at) cmd.deleteTableRow(store, b.id, at.i); setAt(undefined); };
  const deleteColumn = () => { if (at) cmd.deleteTableColumn(store, b.id, at.j); setAt(undefined); };
  // Tastatur wie Notion: Tab/⇧Tab zur nächsten/vorigen Zelle (Tab in der letzten Zelle legt eine Zeile an),
  // ↑/↓ eine Zeile, ←/→ am Textrand in die Nachbarzelle, Enter eine Zeile tiefer, Escape wählt den Tabellenblock.
  const focusCell = (i: number, j: number, where: "start" | "end") => {
    const go = (): boolean => {
      const el = tableRef.current?.querySelector<HTMLElement>(`[data-cell="${i}:${j}"]`);
      if (!el) return false;
      el.focus({ preventScroll: true });
      el.scrollIntoView({ block: "nearest", inline: "nearest" });
      const doc = el.ownerDocument;
      const r = doc.createRange();
      r.selectNodeContents(el);
      r.collapse(where === "start");
      doc.getSelection()?.removeAllRanges();
      doc.getSelection()?.addRange(r);
      return true;
    };
    // Sofort, damit schnell Getipptes nicht noch in der alten Zelle landet; nur eine neue Zeile muss erst gezeichnet sein.
    if (!go()) requestAnimationFrame(go);
  };
  /** Über den Rand der Tabelle hinaus in den Text davor oder dahinter. */
  const leave = (dir: -1 | 1): boolean => {
    const next = ctrl.neighbourText(b.id, dir);
    if (next) ctrl.setCaret(dir < 0 ? endCaret(store, next) : { id: next, from: 0, to: 0 });
    return !!next;
  };
  const cellKey = (e: React.KeyboardEvent<HTMLElement>, i: number, j: number) => {
    // Enter, Pfeile und Escape gehören der Kandidatenliste, solange die Eingabemethode arbeitet
    if (e.nativeEvent.isComposing) return;
    const el = e.currentTarget;
    const cols = m.cols, last = rows.length - 1;
    const mod = e.metaKey || e.ctrlKey;
    if (e.key === "Tab" && !mod && !e.altKey) {
      e.preventDefault();
      const flat = i * cols + j + (e.shiftKey ? -1 : 1);
      if (flat < 0) return;
      if (flat >= rows.length * cols) {
        el.blur();
        cmd.addTableRow(store, b.id);
        focusCell(rows.length, 0, "start");
        return;
      }
      focusCell(Math.floor(flat / cols), flat % cols, "end");
      return;
    }
    if (e.key === "Escape") {
      e.preventDefault();
      el.blur();
      ctrl.select([b.id]);
      ctrl.root?.focus({ preventScroll: true });
      return;
    }
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      if (i < last) focusCell(i + 1, j, "end");
      else if (!leave(1)) ctrl.apply(cmd.insertBlock(store, { after: b.id }, "text"));
      return;
    }
    if (e.shiftKey || e.altKey || mod) return;
    if ((e.key === "ArrowUp" && i === 0) || (e.key === "ArrowDown" && i === last)) { if (leave(i === 0 && e.key === "ArrowUp" ? -1 : 1)) e.preventDefault(); return; }
    if (e.key === "ArrowUp" && i > 0) { e.preventDefault(); focusCell(i - 1, j, "end"); return; }
    if (e.key === "ArrowDown" && i < last) { e.preventDefault(); focusCell(i + 1, j, "end"); return; }
    if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      const s = el.ownerDocument.getSelection();
      if (!s?.rangeCount || !s.isCollapsed) return;
      const pre = el.ownerDocument.createRange();
      pre.selectNodeContents(el);
      pre.setEnd(s.getRangeAt(0).endContainer, s.getRangeAt(0).endOffset);
      const at_ = pre.toString().length, len = (el.textContent ?? "").length;
      if (e.key === "ArrowLeft" && at_ === 0 && (j > 0 || i > 0)) { e.preventDefault(); focusCell(j > 0 ? i : i - 1, j > 0 ? j - 1 : cols - 1, "end"); }
      if (e.key === "ArrowRight" && at_ === len && (j < cols - 1 || i < last)) { e.preventDefault(); focusCell(j < cols - 1 ? i : i + 1, j < cols - 1 ? j + 1 : 0, "start"); }
    }
  };
  const cell = (c: RichText | undefined, i: number, j: number) => {
    const content = editable ? (
      <TableCell text={plainText(c)} label={`Row ${i + 1}, column ${j + 1}`} at={`${i}:${j}`}
        onFocus={() => setAt({ i, j, row: m.rows[i]?.id })} onText={(text) => setCell(i, j, text)} onKeyDown={(e) => cellKey(e, i, j)} />
    ) : plainText(c);
    const rowID = m.rows[i]?.id, color = cmd.tableCellColor(b.props, rowID ? store.blocks.get(rowID)?.props : undefined, j), look = color ? { className: "bx2-color-" + color } : {};
    return m.header && i === 0 ? <th key={j} {...look}>{content}</th> : <td key={j} {...look}>{content}</td>;
  };
  return (
    <div className="bx2-embed bx2-table-wrap" data-embed="" contentEditable={false}>
      <table className="bx2-table" ref={tableRef}>
        <tbody>
          {rows.map((r, i) => <tr key={"id" in r && r.id ? r.id : i}>{r.cells.map((c, j) => cell(c, i, j))}</tr>)}
        </tbody>
      </table>
      {editable ? (
        <span className="bx2-table-tools">
          <button type="button" className="bx2-table-add" onClick={() => cmd.addTableRow(store, b.id)} aria-label="Add row">+ Row</button>
          <button type="button" className="bx2-table-add" onClick={() => cmd.addTableColumn(store, b.id)} aria-label="Add column">+ Column</button>
          {at ? (
            <>
              <BasedButton variant="ghost" label="Delete row" disabled={rows.length <= 1} onClick={deleteRow} />
              <BasedButton variant="ghost" label="Delete column" disabled={m.cols <= 1} onClick={deleteColumn} />
            </>
          ) : null}
        </span>
      ) : null}
    </div>
  );
}

function TableOfContents() {
  const { store, ctrl } = useLiveCtx();
  useSyncExternalStore(storeSubscribe(store), () => store.revision);
  const heads = ctrl.order().map((id) => store.blocks.get(id)!).filter((x) => /^heading[1-3]$/.test(x.type));
  return (
    <nav className="bx2-embed bx2-toc" data-embed="" contentEditable={false} aria-label="Table of contents">
      {heads.length ? heads.map((h) => (
        <button key={h.id} type="button" className={"bx2-toc-item bx2-toc-" + h.type} onClick={() => (drawEverything(), ctrl.root?.querySelector(`[data-block-id="${CSS.escape(h.id)}"]`))?.scrollIntoView({ block: "start", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" })}>
          {plainText(h.text) || "Untitled"}
        </button>
      )) : <span className="bx2-muted">Add headings to build a table of contents.</span>}
    </nav>
  );
}

// MARK: Ask AI (BSD-407 Teil 6.6, wie AIBox im alten Editor; Einfügen und Ersetzen sind je ein Befehl = ein Undo-Schritt)

/** Jede Anfrage bekommt ihr eigenes Feld: Entwurf und Antwort einer früheren gehören nicht zur neuen Stelle. */
let requests = 0;
interface AIState { key: number; anchor: string; /** `whole`: der ganze Block beim Öffnen, um die Auswahl nach fremden Änderungen wiederzufinden. */
  selection?: { id: string; from: number; to: number; text: string; whole: string }; x: number; y: number }
/** Eine Anfrage: Anweisung, Art (ersetzen oder daneben stellen) und die Versuche davor (Nachschärfen). */
interface AIRun { prompt: string; kind: AIAction["kind"]; history: AITurn[] }
type AIPhase = { phase: "ask" } | ({ phase: "busy"; text: string } & AIRun) | ({ phase: "done"; text: string } & AIRun) | ({ phase: "failed"; message: string } & AIRun);

/** Vorher/Nachher: Entferntes durchgestrichen, Neues mit dem Marker (Agentenarbeit), Gleiches normal. */
function AIDiff({ old, text }: { old: string; text: string }) {
  const parts = readableDiff(old, text);
  // Umschreiben: alt und neu als eigene Absätze untereinander; Korrektur: Wort-Diff im Fluss
  const whole = parts.length === 2 && parts[0]![0] === "removed" && parts[1]![0] === "added" && parts[0]![1] === old;
  return <>{parts.map(([k, s], i) => k === "same" ? <Fragment key={i}>{s}</Fragment> : <span key={i} className={(k === "removed" ? "bx2-ai-removed" : "bx2-ai-added") + (whole ? " bx2-ai-whole" : "")} data-diff={k}>{s}</span>)}</>;
}

function BlockAIBox({ ai, req, onClose }: { ai: EditorAI; req: AIState; onClose: () => void }) {
  const { store, ctrl, props, notify } = useLiveCtx();
  const [prompt, setPrompt] = useState("");
  const [refine, setRefine] = useState("");
  const [state, setState] = useState<AIPhase>({ phase: "ask" });
  const abort = useRef<AbortController | undefined>(undefined);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => () => abort.current?.abort(), []);
  // Fokus nach dem Wechsel der Phase auf das, was man jetzt braucht (Feld oder erster Knopf)
  // Wer inzwischen woanders weiterschreibt, behält seinen Fokus.
  useLayoutEffect(() => {
    const active = box.current?.ownerDocument.activeElement;
    if (state.phase !== "ask" && active && active !== active.ownerDocument.body && !box.current!.contains(active)) return;
    box.current?.querySelector<HTMLElement>("input, button")?.focus({ preventScroll: true });
  }, [state.phase]);
  const sel = req.selection;
  const run = (r: AIRun) => {
    if (!r.prompt.trim()) return;
    abort.current?.abort();
    const ctl = (abort.current = new AbortController());
    setRefine("");
    setState({ phase: "busy", text: "", ...r });
    const page = blocksMarkdown(store, store.children("b:" + props.pageID));
    const live = (soFar: string) => { if (!ctl.signal.aborted) setState((s) => (s.phase === "busy" ? { ...s, text: soFar } : s)); };
    ai.write({ prompt: r.prompt, selection: sel?.text, page, ...(r.history.length ? { history: r.history } : {}) }, ctl.signal, live).then(
      (text) => { if (!ctl.signal.aborted) setState({ phase: "done", text, ...r }); },
      (e: unknown) => { if (!ctl.signal.aborted) setState({ phase: "failed", message: e instanceof Error ? e.message : String(e), ...r }); },
    );
  };
  const action = (a: AIAction) => run({ prompt: a.prompt, kind: sel ? a.kind : "answer", history: [] });
  const ask = () => run({ prompt, kind: sel ? "edit" : "answer", history: [] });
  const again = () => { if (state.phase === "done" || state.phase === "failed") run({ prompt: state.prompt, kind: state.kind, history: state.history }); };
  const sharpen = () => {
    if (state.phase !== "done" || !refine.trim()) return;
    run({ prompt: refine, kind: state.kind, history: [...state.history, { prompt: state.prompt, text: state.text }] });
  };
  // Ersetzen nur, wenn die Antwort die Auswahl ändert; Erklärungen und Zusammenfassungen kommen darunter
  const replaces = state.phase === "done" && !!sel && state.kind === "edit";
  const alive = (id: string) => { const b = store.blocks.get(id); return b !== undefined && b.trashedAt === undefined; };
  /** Die Auswahl, wo sie jetzt steht; `undefined`, wenn der markierte Text inzwischen ein anderer ist. */
  const selectionNow = () => {
    const r = sel && alive(sel.id) ? rebaseRange(sel.whole, plainText(store.blocks.get(sel.id)?.text), sel.from, sel.to) : undefined;
    return sel && r ? { id: sel.id, ...r } : undefined;
  };
  const finish = (mode: "replace" | "below") => {
    if (state.phase !== "done") return;
    const md = state.text.trim();
    onClose();
    if (!md) return;
    if (mode === "replace") {
      const at = selectionNow();
      if (at) { ctrl.apply(cmd.insertContent(store, { blockId: at.id, from: at.from, to: at.to }, { text: md })); return; }
      // Fremde Änderung im markierten Text: nichts überschreiben, die Antwort steht darunter
      notify("The selected text changed in the meantime, so the answer was added below it.");
    }
    const anchor = alive(req.anchor) ? req.anchor : ctrl.order().at(-1) ?? req.anchor;
    const a = store.blocks.get(anchor);
    const empty = a?.type === "text" && plainText(a.text).length === 0;
    ctrl.apply(empty ? cmd.insertContent(store, { blockId: anchor, from: 0, to: 0 }, { text: md }) : cmd.insertContentAfter(store, anchor, { text: md }));
  };
  const discard = () => {
    abort.current?.abort();
    onClose();
    if (cmd.isTextBlock(store.blocks.get(req.anchor))) ctrl.setCaret(selectionNow() ?? endCaret(store, req.anchor));
  };
  useEffect(() => {
    const doc = box.current?.ownerDocument;
    const off = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node) && state.phase === "ask" && !prompt) onClose(); };
    doc?.addEventListener("pointerdown", off, true);
    return () => doc?.removeEventListener("pointerdown", off, true);
  }, [onClose, state.phase, prompt]);
  const onKey = (e: ReactKeyboardEvent) => {
    e.stopPropagation();
    const mod = e.metaKey || e.ctrlKey;
    if (e.key === "Escape") { e.preventDefault(); discard(); }
    else if (state.phase === "done" && mod && e.key === "Enter") { e.preventDefault(); finish(replaces && !e.shiftKey ? "replace" : "below"); }
    else if ((state.phase === "done" || state.phase === "failed") && e.altKey && e.code === "KeyR") { e.preventDefault(); again(); }
  };
  const preview = state.phase === "busy" || state.phase === "done" ? (
    <div className="bx2-ai-preview" data-testid="ai-preview" aria-live="polite">
      {sel && state.kind === "edit" ? <AIDiff old={sel.text} text={state.text} /> : state.text}
    </div>
  ) : null;
  return (
    <div ref={box} className="bx2-menu bx2-ai" role="dialog" aria-label="Ask AI" data-testid="ai-box" style={{ left: req.x, top: Math.min(req.y, window.innerHeight - 220) }} onKeyDown={onKey}>
      {state.phase === "ask" ? (
        <>
          <input className="bx2-link-input bx2-ai-input" aria-label="Ask AI" placeholder={sel ? "Ask AI to edit…" : "Ask AI to write…"} value={prompt}
            onChange={(e) => setPrompt(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.metaKey && !e.ctrlKey) { e.preventDefault(); ask(); } }} />
          <span className="bx2-ai-actions" role="group" aria-label={sel ? "Edit selection" : "Write"}>
            {(sel ? SELECTION_ACTIONS : WRITE_ACTIONS).map((a) => <BasedButton key={a.label} variant="ghost" label={a.label} onClick={() => action(a)} />)}
          </span>
        </>
      ) : state.phase === "busy" ? (
        <>
          {preview}
          <span className="bx2-ai-status" role="status" aria-busy="true">Writing…<BasedButton variant="ghost" label="Stop" keys="Escape" onClick={discard} /></span>
        </>
      ) : state.phase === "failed" ? (
        <>
          <span className="bx2-ai-status" role="alert">{state.message}</span>
          <span className="bx2-ai-actions"><BasedButton label="Try again" keys="Alt+R" onClick={again} /><BasedButton variant="ghost" label="Discard" keys="Escape" onClick={discard} /></span>
        </>
      ) : (
        <>
          {preview}
          <input className="bx2-link-input bx2-ai-input" aria-label="Tell AI what to change" placeholder="Tell AI what to change…" value={refine}
            onChange={(e) => setRefine(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.metaKey && !e.ctrlKey) { e.preventDefault(); sharpen(); } }} />
          <span className="bx2-ai-actions">
            {replaces ? <BasedButton variant="primary" label="Replace selection" keys="Mod+Enter" onClick={() => finish("replace")} /> : null}
            <BasedButton variant={replaces ? "secondary" : "primary"} label={sel ? "Insert below" : "Insert"} keys={replaces ? "Mod+Shift+Enter" : "Mod+Enter"} onClick={() => finish("below")} />
            <BasedButton variant="ghost" label="Try again" keys="Alt+R" onClick={again} />
            <BasedButton variant="ghost" label="Discard" keys="Escape" onClick={discard} />
          </span>
        </>
      )}
    </div>
  );
}

// MARK: Button-Block (BSD-407 Teil 6.5, wie der alte Editor und Swift: Schritte über runButton/setButton im Kern)

/** Buttons, die gerade per Slash-Menü entstanden sind: die Einrichtung geht gleich auf. */
const freshButtons = new Set<string>();

function ButtonBlock({ block: b, depth }: { block: Block; depth: number }) {
  const { store, props, editable, ctrl } = useLiveCtx();
  const [editing, setEditing] = useState(() => editable && freshButtons.delete(b.id));
  const [led, setLed] = useState(false);
  const [pause, setPause] = useState<ButtonPause | undefined>();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | undefined>();
  const pageExists = (id: string) => {
    if (store.blocks.has(id)) return store.blocks.get(id)?.trashedAt === undefined;
    const ref = props.pages?.get(id);
    return !(ref?.missing || ref?.trashed);
  };
  const apply = (effects: ButtonEffect[]) => {
    for (const e of effects) {
      switch (e.kind) {
        case "needsSetup":
          if (editable) setEditing(true);
          setNote("This button needs setting up.");
          break;
        case "open":
          props.onOpenPage?.(e.id);
          break;
        case "openURL":
          globalThis.open?.(/^[a-z][a-z0-9+.-]*:/i.test(e.url) ? e.url : "https://" + e.url, "_blank", "noopener,noreferrer");
          break;
        case "focusEnd":
          // die eingefügten Blöcke sind schon im Store; nach dem Zeichnen die Schreibmarke ans Ende des letzten
          setTimeout(() => { if (cmd.isTextBlock(store.blocks.get(e.id))) ctrl.setCaret(endCaret(store, e.id)); }, 0);
          break;
      }
    }
  };
  const running = useRef(false);
  const lastStart = useRef(0);
  const run = async (from = 0, added: Record<number, string> = {}) => {
    // Ein Lauf auf einmal: run wartet ggf. auf fremde Datenbanken (include) – ein zweiter Klick in der Zeit lief sonst doppelt.
    if (running.current) return;
    // Offene Rückfrage: Nur „Continue“ macht weiter, ein Neustart fügte die Schritte davor ein zweites Mal ein.
    if (from === 0 && pause) return;
    // BSD-419: Läuft der Knopf ohne Warten durch, ist `running` schon wieder frei, wenn ein zweites Klick-Ereignis derselben
    // Betätigung ankommt (Knopf zeichnet sich mit „busy“ neu, Zeiger- und Klick-Ereignis lösen beide aus) – die Vorlage
    // stand dann doppelt da. Ein neuer Lauf erst 400 ms nach dem letzten Start (Fortsetzen nach einer Rückfrage zählt nicht).
    if (from === 0 && Date.now() - lastStart.current < 400) return;
    if (from === 0) lastStart.current = Date.now();
    running.current = true;
    setPause(undefined);
    setNote(undefined);
    setBusy(true);
    try {
      // Seiten-Repliken kennen fremde Datenbanken nicht: Ziele von „Add page to“ erst holen
      for (const a of effectiveButtonActions(store.blocks.get(b.id)?.props).slice(from)) {
        if (a.kind === "addPage" && a.targetID && !store.databases.has(a.targetID)) await props.databases?.include?.(a.targetID).catch(() => false);
      }
      const r = runButton(store, b.id, { from, added, pageExists });
      apply(r.effects);
      if (r.pause) setPause(r.pause);
    } finally { running.current = false; setBusy(false); }
  };
  useEffect(() => { if (editable && wanted === b.id) { wanted = undefined; setLed(true); setEditing(true); } }, [b.id, editable]);
  return (
    <div className="bx2-embed bx2-btn" data-embed="" contentEditable={false} data-editing={editing ? "" : undefined}>
      <span className="bx2-btn-row">
        <BasedButton label={buttonLabel(b)} busy={busy} disabled={!editable || pause !== undefined} onClick={() => void run()} />
        {editable ? <BasedButton label={editing ? "Done" : "Edit"} variant="ghost" ariaLabel={editing ? "Close button settings" : "Edit button"} onClick={() => setEditing((o) => !o)} /> : null}
        {note ? <span className="bx2-muted" role="status">{note}</span> : null}
      </span>
      {pause ? (
        <span className="bx2-btn-confirm" role="alertdialog" aria-label="Confirm">
          <span>{pause.message}</span>
          <BasedButton label="Cancel" variant="ghost" onClick={() => setPause(undefined)} />
          <BasedButton label="Continue" variant="primary" onClick={() => void run(pause.next, pause.added)} />
        </span>
      ) : null}
      {editing ? <ButtonSetup block={b} depth={depth} led={led} onDone={() => { setLed(false); setEditing(false); }} /> : null}
    </div>
  );
}

/** Knopf, dessen Einstellungen beim nächsten Zeichnen offen stehen: Die iPhone-App führt über „Edit button“ hierher.
 *  Ohne Kennung gilt der Wunsch nicht mehr (die Seite wurde verlassen, bevor der Knopf da war). */
let wanted: string | undefined;
export function openButtonSetup(id: string | undefined) { wanted = id; }

/** Je Schritt ein fester Schlüssel: Nimmt ein anderes Gerät einen Schritt davor weg, zieht ein angefangenes Feld mit (Astra, S8-001). */
function useStepKeys(steps: readonly ButtonAction[]): readonly number[] {
  const texts = steps.map((st) => JSON.stringify(st)), now = texts.join("\n");
  const [held, setHeld] = useState(() => ({ now, texts, keys: texts.map((_, i) => i), next: texts.length }));
  if (held.now === now) return held.keys;
  const { keys, next } = followSteps(held.texts, held.keys, texts, held.next);
  setHeld({ now, texts, keys, next });
  return keys;
}

function ButtonSetup({ block: b, depth, led, onDone }: { block: Block; depth: number; /** Aus der iPhone-App hierher geführt. */ led: boolean; onDone: () => void }) {
  const { store, props, ctrl, notify } = useLiveCtx();
  const name = useRef<HTMLInputElement>(null);
  // WebKit rollt zu einem Feld, das ohne Tipp den Fokus bekommt, nicht von selbst hin. Es stand unter dem Rand. Die Seite schiebt sich noch herein, deshalb danach noch einmal.
  useEffect(() => {
    if (!led) return;
    const show = () => name.current?.scrollIntoView({ block: "center" }), later = setTimeout(show, 400);
    show();
    return () => clearTimeout(later);
  }, [led]);
  /** Nur Getipptes: Solange hier niemand schreibt, gilt der Name aus dem Block (Astra, S8-007). */
  const [label, setLabel] = useState<string>();
  const steps = effectiveButtonActions(b.props);
  const keys = useStepKeys(steps);
  const [picking, setPicking] = useState<{ step: number; /** Die Schritte beim Öffnen: Sie haben keine Kennung, nur ihren Platz. */ steps: string; kind: "database" | "page" } | undefined>();
  const [dbTitles, setDbTitles] = useState<Record<string, string>>({});
  const kids = useKids(store, b.id);
  const databases = props.databases ?? storeDatabases(store);
  const save = (actions: ButtonAction[]) => setButton(store, b.id, { actions });
  const change = (i: number, patch: Partial<ButtonAction>) => {
    save(steps.map((st, n) => {
      if (n !== i) return st;
      const out = { ...st, ...patch } as ButtonAction;
      for (const [k, v] of Object.entries(patch)) if (v === undefined || v === "") delete (out as Record<string, unknown>)[k];
      return out;
    }));
  };
  const pick = (targetID: string) => {
    if (!picking) return;
    setPicking(undefined);
    if (JSON.stringify(steps) === picking.steps) change(picking.step, { targetID });
    else notify("The steps changed in the meantime. Choose again.");
  };
  const addSteps = steps.flatMap((st, n) => (st.kind === "addPage" ? [n] : []));
  const hasTemplate = steps.some((st) => st.kind === "insertBlocks");
  const dbTitle = (id: string) => { const db = store.databases.get(id); return db ? plainText(db.title) || "Untitled" : dbTitles[id] ?? "Database"; };
  const pageTitle = (id: string) => { const ref = props.pages?.get(id); if (ref?.missing) return "Page not found"; return ref?.title || plainText(store.blocks.get(id)?.text) || "Untitled"; };
  return (
    <div className="bx2-btn-setup" role="group" aria-label="Button settings" onKeyDown={(e) => { if (e.key !== "Escape" && !(e.target as Element).closest(".bx2-btn-template")) e.stopPropagation(); }}>
      <label className="bx2-btn-field">
        <span className="bx2-btn-caption">Button name</span>
        <input className="bx2-link-input" value={label ?? b.props?.buttonLabel ?? ""} placeholder="Button" aria-label="Button name" ref={name} autoFocus
          onBlur={() => setLabel(undefined)}
          onChange={(e) => { setLabel(e.target.value); setButton(store, b.id, { label: e.target.value }, "button-label:" + b.id); }}
          onKeyDown={(e) => { if (e.key === "Enter") onDone(); }} />
      </label>
      <span className="bx2-btn-caption">When clicked</span>
      <ol className="bx2-btn-steps">
        {steps.map((st, i) => (
          <li key={keys[i]} className="bx2-btn-step" data-kind={st.kind}>
            {isKnownButtonAction(st.kind) ? (
              <select className="bx2-link-input bx2-btn-kind" aria-label={`Step ${i + 1}`} value={st.kind} onChange={(e) => save(steps.map((x, n) => (n === i ? ({ kind: e.target.value } as ButtonAction) : x)))}>
                {BUTTON_ACTION_KINDS.map((k) => <option key={k} value={k}>{buttonActionName(k)}</option>)}
              </select>
            ) : <span className="bx2-muted">{buttonActionName(st.kind)} ({st.kind})</span>}
            {st.kind === "addPage" ? (
              <>
                <BasedButton label={st.targetID ? dbTitle(st.targetID) : "Choose a database…"} onClick={() => setPicking({ step: i, steps: JSON.stringify(steps), kind: "database" })} />
                <DraftInput className="bx2-link-input" aria-label="Page name" placeholder="Page name" value={st.title ?? ""} onCommit={(title) => change(i, { title })} />
              </>
            ) : null}
            {st.kind === "openPage" ? <BasedButton label={st.targetID ? pageTitle(st.targetID) : "Choose a page…"} onClick={() => setPicking({ step: i, steps: JSON.stringify(steps), kind: "page" })} /> : null}
            {st.kind === "openAdded" ? (
              <select className="bx2-link-input" aria-label="Which page" value={st.step === undefined ? "" : String(st.step)}
                onChange={(e) => change(i, { step: e.target.value === "" ? undefined : Number(e.target.value) })}>
                <option value="">Last added page</option>
                {addSteps.filter((n) => n < i).map((n) => <option key={n} value={String(n)}>Page from step {n + 1}</option>)}
              </select>
            ) : null}
            {st.kind === "openURL" ? (
              <DraftInput className="bx2-link-input" aria-label="Link" placeholder="https://…" value={st.url ?? ""} onCommit={(url) => change(i, { url: url.trim() })} />
            ) : null}
            {st.kind === "confirm" ? (
              <DraftInput className="bx2-link-input" aria-label="Message" placeholder="Are you sure?" value={st.message ?? ""} onCommit={(message) => change(i, { message })} />
            ) : null}
            {st.kind === "insertBlocks" ? <span className="bx2-muted">Inserts the blocks below after the button.</span> : null}
            <BasedIconButton label={`Remove step ${i + 1}`} icon={<span aria-hidden="true">×</span>} onClick={() => save(withoutStep(steps, i))} />
          </li>
        ))}
      </ol>
      <span className="bx2-btn-actions">
        <select className="bx2-link-input bx2-btn-add" aria-label="Add step" value="" onChange={(e) => { if (e.target.value) save([...steps, { kind: e.target.value } as ButtonAction]); }}>
          <option value="">+ Add step</option>
          {BUTTON_ACTION_KINDS.map((k) => <option key={k} value={k}>{buttonActionName(k)}</option>)}
        </select>
        <BasedButton label="Done" variant="primary" onClick={onDone} />
      </span>
      {hasTemplate ? (
        <div className="bx2-btn-template" aria-label="Blocks to insert" data-testid="button-template">
          <span className="bx2-btn-caption">Blocks to insert</span>
          {kids.length ? <BlockList parent={b.id} depth={depth + 1} /> : (
            <BasedButton variant="ghost" label="Add a block" onClick={() => {
              ctrl.apply(cmd.insertBlock(store, { inside: b.id }, "text"));
            }} />
          )}
        </div>
      ) : null}
      {picking?.kind === "database" ? (
        <DatabasePicker source={databases} onClose={() => setPicking(undefined)} onPick={(db) => {
          setDbTitles((t) => ({ ...t, [db.id]: db.title }));
          pick(db.id);
        }} />
      ) : null}
      {picking?.kind === "page" && props.pages ? (
        <PageTargetPicker pages={props.pages} onClose={() => setPicking(undefined)} onPick={(pg) => pick(pg.id)} />
      ) : null}
    </div>
  );
}

/** Eingabefeld, das beim Verlassen speichert. Kommt vorher ein neuer Stand (anderes Gerät), bleibt das Getippte stehen. */
function DraftInput({ value, onCommit, onHeld, ref, ...rest }: Omit<ComponentProps<"input">, "value" | "defaultValue" | "onChange" | "onFocus" | "onBlur"> & { value: string; onCommit: (value: string) => void; /** Der Cursor steht darin. */ onHeld?: (held: boolean) => void }) {
  const [draft, setDraft] = useState<string>();
  return <input ref={ref} {...rest} value={draft ?? value} onChange={(e) => setDraft(e.target.value)}
    onFocus={() => onHeld?.(true)} onBlur={() => { onHeld?.(false); setDraft(undefined); if (draft !== undefined && draft !== value) onCommit(draft); }} />;
}

// Feld für eine Inline-Gleichung: Enter übernimmt, Escape bricht ab, leer + Enter entfernt sie.
function EquationPopover({ x, y, initial, onDone }: { x: number; y: number; initial: string; onDone: (value: string | undefined) => void }) {
  const [v, setV] = useState(initial);
  const done = useRef(false);
  const finish = (value: string | undefined) => { if (!done.current) { done.current = true; onDone(value); } };
  return (
    <div className="bx2-menu bx2-eq-popover" role="dialog" aria-label="Inline equation" data-testid="inline-equation" style={{ left: x, top: Math.min(y, window.innerHeight - 120) }}>
      <input autoFocus className="bx2-link-input" aria-label="TeX" placeholder="E = mc^2" value={v} onChange={(e) => setV(e.target.value)}
        onBlur={() => finish(v)}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Enter") { e.preventDefault(); finish(v); }
          else if (e.key === "Escape") { e.preventDefault(); finish(undefined); }
        }} />
    </div>
  );
}

function EquationBlock({ block: b }: { block: Block }) {
  const { store, props, editable, notify } = useLiveCtx();
  const expr = b.props?.expression ?? "";
  const [editing, setEditing] = useState(expr === "" && editable);
  // Nur Getipptes ist ein Entwurf; `base` ist die Formel, auf der es aufbaut.
  const [typed, setTyped] = useState<{ draft: string; base: string }>();
  const draft = typed?.draft ?? expr;
  const save = () => {
    setEditing(false);
    setTyped(undefined);
    if (!typed || draft === expr) return;
    if (expr === typed.base) cmd.setBlockProps(store, [b.id], { expression: draft }, "Edit equation");
    // Ein anderer hat die Formel inzwischen geändert: beide bleiben stehen
    else if (draft.trim()) {
      cmd.insertBlock(store, { after: b.id }, "equation", { props: { expression: draft } });
      notify("This equation changed in the meantime, so yours was added below it.");
    }
  };
  const shown = editing ? draft : expr;
  return (
    <div className="bx2-embed bx2-equation" data-embed="" contentEditable={false} onClick={() => editable && !editing && setEditing(true)}>
      {/* BSD-407 Teil 3: beim Bearbeiten zeigt die Formel den Entwurf (Vorschau beim Tippen, wie im alten Editor) */}
      {shown ? (props.renderEquation ? props.renderEquation({ expression: shown, displayMode: true }) : <code>{shown}</code>) : <span className="bx2-muted">Add a TeX equation</span>}
      {editing ? (
        <textarea autoFocus className="bx2-link-input bx2-eq-input" aria-label="TeX" value={draft} placeholder="E = mc^2" onChange={(e) => setTyped({ draft: e.target.value, base: typed?.base ?? expr })} onBlur={save}
          onKeyDown={(e) => { if ((e.key === "Enter" && (e.metaKey || e.ctrlKey)) || e.key === "Escape") { e.preventDefault(); e.stopPropagation(); save(); } }} />
      ) : null}
    </div>
  );
}

function ImportedIconTitle({ block }: { block: Block }) {
  const { store, editable } = useLiveCtx();
  const [source, setSource] = useState(false);
  return <>
    {editable && <BasedButton variant="ghost" label="Convert imported icon" onClick={() => convertCalloutIcon(store, block)} />}
    <BasedButton variant="ghost" label={source ? "Hide source" : "Show source"} onClick={() => setSource(!source)} />
    {source && <TextField block={block} />}
  </>;
}

function CalloutIcon({ block: b }: { block: Block }) {
  const { store, editable } = useLiveCtx();
  const [open, setOpen] = useState(false);
  const icon = typeof b.props?.icon === "string" ? b.props.icon : "💡";
  return (
    <span className="bx2-callout-icon" contentEditable={false}>
      <button type="button" className="bx2-icon-btn" aria-label="Change icon" disabled={!editable} onClick={() => setOpen(true)}><IconView icon={icon} fallback="💡" /></button>
      {open ? (
        <EmojiPicker className="bx-callout-picker" current={icon} onClose={() => setOpen(false)}
          onPick={(e) => { setOpen(false); cmd.setBlockProps(store, [b.id], { icon: e ?? undefined }, "Change icon"); }} />
      ) : null}
    </span>
  );
}

/** Zuletzt mit dem Kopierknopf eines Codeblocks kopiert (für Tests und Umgebungen ohne Zwischenablage-Recht). */
export let lastCodeCopy = "";

/**
 * BSD-407 Teil 6.2: Leiste oben rechts im Codeblock wie Notion und der alte Editor – Sprache, „Wrap code“ (an/aus) und
 * „Copy code“. Umbruch und Kopieren erscheinen beim Überfahren oder mit Tastaturfokus; die Leiste verschiebt nichts.
 */
const CODE_VIEW_BUTTONS: readonly { view: CodeView; label: string; icon: MenuIconName }[] = [
  { view: "code", label: "Show code", icon: "code" },
  { view: "split", label: "Show code and result", icon: "viewSplit" },
  { view: "preview", label: "Show result only", icon: "viewPreview" },
];

/**
 * Codeblock. Sprachen mit Ergebnis (HTML, Mermaid) haben drei Ansichten wie Notion: Code, Code + Ergebnis, nur Ergebnis.
 * In „nur Ergebnis“ ist der Code ausgeblendet, bleibt aber erreichbar (Pfeiltasten, Knopf „Show code“) und erscheint,
 * solange die Schreibmarke darin steht.
 */
function CodeBlock({ block: b }: { block: Block }) {
  const { store, editable, ctrl } = useLiveCtx();
  const wrapRef = useRef<HTMLDivElement>(null);
  const [editing, setEditing] = useState(false);
  const [full, setFull] = useState(false);
  const code = plainText(b.text);
  const kind = codePreviewKind(b.props?.language);
  const view = codeView(b.props);
  const hasResult = kind !== undefined && (kind === "html" ? code.trim().length > 0 : code.length > 0);
  const showResult = hasResult && view !== "code";
  const codeHidden = showResult && view === "preview" && !editing;
  const inField = (t: EventTarget) => t instanceof Element && t.closest("[data-editable-id]") !== null;
  const setView = (v: CodeView) => {
    cmd.setBlockProps(store, [b.id], { codeView: v }, "Code view");
    if (v !== "preview") wrapRef.current?.querySelector<HTMLElement>(":scope > [data-editable-id]")?.focus({ preventScroll: true });
    else if (wrapRef.current?.contains(document.activeElement)) (document.activeElement as HTMLElement | null)?.blur?.();
  };
  // BSD-407 Teil 6.2: Umbruch nur mit `wrap: true` (Standard ohne Umbruch wie Notion, Entscheidung BSD-340)
  return (
    <div ref={wrapRef} className="bx2-codewrap" data-wrap={b.props?.wrap === true ? "" : undefined} data-view={view}
      data-code-hidden={codeHidden ? "" : undefined} data-testid="code-block"
      onFocus={(e) => { if (inField(e.target)) setEditing(true); }} onBlur={(e) => { if (inField(e.target)) setEditing(false); }}>
      <TextField block={b} />
      <CodeTools block={b} view={hasResult ? view : undefined} onView={setView} onFull={hasResult ? () => setFull(true) : undefined} />
      {showResult && kind === "mermaid" ? <MermaidPreview code={code} /> : null}
      {showResult && kind === "html" ? (
        <HtmlPreview code={code} size={{ width: b.props?.width, height: b.props?.height }}
          {...(editable ? { onResize: (s: HtmlSize) => { cmd.setBlockProps(store, [b.id], { width: s.width, height: s.height }, "Resize HTML"); ctrl.select([b.id]); } } : {})} />
      ) : null}
      {hasResult ? (
        <BasedDialog open={full} onClose={() => setFull(false)} title={kind === "html" ? "HTML" : "Diagram"} width={960} testID="code-full-view">
          {full ? (kind === "html" ? <HtmlPreview code={code} fill /> : <MermaidPreview code={code} />) : null}
        </BasedDialog>
      ) : null}
    </div>
  );
}

function CodeTools({ block: b, view, onView, onFull }: { block: Block; view?: CodeView | undefined; onView?: (v: CodeView) => void; onFull?: (() => void) | undefined }) {
  const { store, editable } = useLiveCtx();
  const wrap = b.props?.wrap === true;
  const [copied, setCopied] = useState<"ok" | "failed" | undefined>();
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(undefined), 1500);
    return () => clearTimeout(t);
  }, [copied]);
  const copy = () => {
    lastCodeCopy = plainText(store.blocks.get(b.id)?.text);
    const clip = globalThis.navigator?.clipboard;
    if (!clip) { setCopied("failed"); return; }
    void clip.writeText(lastCodeCopy).then(() => setCopied("ok"), () => setCopied("failed"));
  };
  return (
    <span className="bx2-code-tools" contentEditable={false}>
      <CodeLanguage block={b} />
      <span className="bx2-code-actions" onMouseDown={(e) => e.preventDefault() /* Schreibmarke bleibt, wo sie ist */}>
        {editable && view && onView ? CODE_VIEW_BUTTONS.map((v) => (
          <BasedIconButton key={v.view} label={v.label} pressed={view === v.view} icon={<MenuIcon name={v.icon} />} testID={`code-view-${v.view}`} onClick={() => onView(v.view)} />
        )) : null}
        {onFull ? <BasedIconButton label="Open full view" icon={<MenuIcon name="expand" />} testID="code-full" onClick={onFull} /> : null}
        {editable && codePreviewKind(b.props?.language) === "html" ? <HtmlFileButton block={b} /> : null}
        {editable ? (
          <BasedIconButton label="Wrap code" pressed={wrap} icon={<MenuIcon name="wrap" />}
            onClick={() => cmd.setBlockProps(store, [b.id], { wrap: !wrap }, "Wrap code")} />
        ) : null}
        <BasedIconButton label={copied === "ok" ? "Copied" : copied === "failed" ? "Couldn’t copy" : "Copy code"} icon={<MenuIcon name={copied === "ok" ? "check" : "duplicate"} />} onClick={copy} />
      </span>
    </span>
  );
}

/** BSD-535: HTML-Datei öffnen – ersetzt den Code des HTML-Blocks (ein Undo-Schritt). */
function HtmlFileButton({ block: b }: { block: Block }) {
  const { store, notify } = useLiveCtx();
  const input = useRef<HTMLInputElement>(null);
  const open = async (f: File | undefined) => {
    if (!f) return;
    const html = await readHtmlFile(b.id, f, notify);
    if (html === undefined) return;
    if (!cmd.placeHTMLFile(store, b.id, html, { replace: true })) notify("This HTML file is too large (over 2 MB).");
  };
  return (
    <>
      <BasedIconButton label="Open HTML file…" icon={<MenuIcon name="file" />} testID="code-open-html" onClick={() => input.current?.click()} />
      <input ref={input} type="file" accept=".html,.htm,text/html" hidden data-testid="code-open-html-input"
        onChange={(e) => { void open(e.currentTarget.files?.[0]); e.currentTarget.value = ""; }} />
    </>
  );
}

function CodeLanguage({ block: b }: { block: Block }) {
  const { store, editable } = useLiveCtx();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  // BSD-343 / BSD-407 Teil 3: Kurznamen aus Markdown/Notion („ts“, „js“, „py“) zeigen die Sprache (gespeichert bleibt der Wert)
  const cur = codeLanguageID(b.props?.language) ?? b.props?.language;
  const name = CODE_LANGUAGES.find((l) => l.id === cur)?.name ?? (cur || "Plain text");
  const list = CODE_LANGUAGES.filter((l) => !q || l.name.toLowerCase().includes(q.toLowerCase()) || l.aliases?.some((a) => a.startsWith(q.toLowerCase())));
  const pick = (id: string | undefined) => {
    setOpen(false);
    setQ("");
    cmd.setBlockProps(store, [b.id], { language: id }, "Code language");
  };
  return (
    <span className="bx2-code-lang" contentEditable={false}>
      <button type="button" className="bx2-code-lang-btn" disabled={!editable} aria-haspopup="listbox" onClick={() => setOpen((o) => !o)}>{name}</button>
      {open ? (
        <span className="bx2-menu bx2-code-menu" role="listbox" aria-label="Language">
          <input autoFocus className="bx2-menu-search" aria-label="Search languages" placeholder="Search…" value={q} onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); setOpen(false); } else if (e.key === "Enter") { e.preventDefault(); pick(list[0]?.id); } }} onBlur={() => setTimeout(() => setOpen(false), 120)} />
          <button type="button" role="option" aria-selected={!cur} className="bx2-menu-item" onMouseDown={(e) => e.preventDefault()} onClick={() => pick(undefined)}><span className="bx2-menu-text">Plain text</span>{!cur ? <span className="bx2-menu-check" aria-hidden="true">✓</span> : null}</button>
          {list.filter((l) => l.name !== "Plain text").slice(0, 40).map((l) => (
            <button key={l.id} type="button" role="option" aria-selected={cur === l.id} className="bx2-menu-item" onMouseDown={(e) => e.preventDefault()} onClick={() => pick(l.id)}><span className="bx2-menu-text">{l.name}</span>{cur === l.id ? <span className="bx2-menu-check" aria-hidden="true">✓</span> : null}</button>
          ))}
        </span>
      ) : null}
    </span>
  );
}

function MermaidPreview({ code }: { code: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const host = ref.current;
    if (!host) return;
    const t = setTimeout(() => host.replaceChildren(mermaidPreview(code)), 250);
    return () => clearTimeout(t);
  }, [code]);
  return <div ref={ref} className="bx2-mermaid" contentEditable={false} data-embed="" />;
}

/**
 * Hell/Dunkel plus ein Schlüssel für alles, was das Ergebnis als festen Wert übernimmt (Stil, Dichte, Seitenschrift).
 * Nur auf `data-theme` zu hören reicht nicht: nach Bold → Default blieb im Rahmen die Bold-Schrift stehen.
 */
function useHostAppearance(host: React.RefObject<HTMLElement | null>): { scheme: "light" | "dark"; key: string } {
  const read = () => ({ scheme: hostScheme(), key: hostScheme() + "/" + appearanceKey(document, host.current) });
  const [state, setState] = useState(read);
  useEffect(() => {
    const update = () => setState((cur) => { const next = read(); return next.key === cur.key ? cur : next; });
    update();
    return watchAppearance(update, host.current);
  }, []);
  return state;
}

/**
 * Ergebnis eines HTML-Codeblocks (htmlPreview.ts): Rahmen mit sandbox ohne same-origin, CSP, kein Netz, auf einer
 * Based-Karte. Schnipsel mit Innenabstand in Schrift und Farbe der Seite, ganze Dateien bis an den Rand; Höhe nach dem
 * Inhalt; `fill` (Vollansicht) füllt stattdessen den Dialog.
 */
/** BSD-535: von Hand gezogene Größe des HTML-Ergebnisses (Pixel); fehlt = volle Breite, Höhe nach Inhalt. */
interface HtmlSize { width?: number | undefined; height?: number | undefined }

function HtmlPreview({ code, fill = false, size, onResize }: { code: string; fill?: boolean; size?: HtmlSize; onResize?: (s: HtmlSize) => void }) {
  const host = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const { scheme, key: appearance } = useHostAppearance(host);
  const [doc, setDoc] = useState<string>();
  const [height, setHeight] = useState<number | undefined>(() => rememberedHeight(code));
  const [live, setLive] = useState<HtmlSize>();
  const document_ = isHtmlDocument(code);
  const codeRef = useRef(code);
  codeRef.current = code;
  // Breite am rechten Rand, Höhe am unteren Rand ziehen (wie Bild/Embed); ein Undo-Schritt beim Loslassen.
  const startResize = (e: React.PointerEvent, axis: "x" | "y") => {
    e.preventDefault();
    e.stopPropagation();
    const el = host.current;
    const box = el?.getBoundingClientRect();
    const max = el?.parentElement?.getBoundingClientRect().width;
    if (!el || !box || !max || !onResize) return;
    const x0 = e.clientX, y0 = e.clientY;
    const h0 = frame.current?.getBoundingClientRect().height ?? box.height;
    let next: HtmlSize = { width: size?.width, height: size?.height };
    const move = (ev: PointerEvent) => {
      if (axis === "x") next = { ...next, width: Math.round(Math.max(160, Math.min(max, box.width + ev.clientX - x0))) };
      else next = { ...next, height: Math.round(Math.max(HTML_PREVIEW_HEIGHT.min, Math.min(HTML_PREVIEW_HEIGHT.max * 2, h0 + ev.clientY - y0))) };
      setLive(next);
    };
    followPointer(el.ownerDocument, e.pointerId, move, (ev) => {
      setLive(undefined);
      if (ev && (next.width !== size?.width || next.height !== size?.height)) onResize(next);
    });
  };
  const shown = fill ? undefined : live ?? size;
  const fixedHeight = shown?.height;
  const first = useRef(true);
  useEffect(() => {
    const el = host.current;
    if (!el) return;
    let live = true;
    // Schriften der Seite kommen eingebettet mit (der Rahmen hat kein Netz); beim zweiten Mal aus dem Zwischenspeicher.
    const make = () => {
      const theme = htmlThemeAt(el);
      void hostFontFaces(el.ownerDocument, theme).then((fontFaces) => { if (live) setDoc(htmlPreviewDoc(code, { ...theme, fontFaces })); });
    };
    if (first.current) { first.current = false; make(); return () => { live = false; }; }
    const t = setTimeout(make, 250);
    return () => { live = false; clearTimeout(t); };
  }, [code, appearance]);
  useEffect(() => {
    if (fill) return;
    const onMessage = (e: MessageEvent) => {
      if (!frame.current || e.source !== frame.current.contentWindow) return;
      const h = htmlPreviewHeight(e.data);
      if (h === undefined) return;
      setHeight(h);
      rememberHeight(codeRef.current, h);
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [fill]);
  return (
    <div ref={host} className="bx2-html-preview" contentEditable={false} data-embed="" data-fill={fill ? "" : undefined}
      data-document={document_ ? "" : undefined}
      data-sized={height !== undefined || fixedHeight !== undefined || document_ ? "" : undefined} data-testid="html-preview"
      style={shown?.width ? { width: shown.width } : undefined}>
      {doc !== undefined ? (
        <iframe ref={frame} className="bx-html-preview" sandbox="allow-scripts" referrerPolicy="no-referrer" title="HTML preview" srcDoc={doc}
          style={{ colorScheme: scheme, ...(fill ? {} : { height: fixedHeight ?? height ?? (document_ ? HTML_DOCUMENT_HEIGHT : undefined) }) }} />
      ) : null}
      {onResize && !fill ? (
        <>
          <span className="bx2-html-handle bx2-html-handle-x" role="separator" aria-orientation="vertical" aria-label="Drag to change the width" data-testid="html-resize-x" onPointerDown={(e) => startResize(e, "x")} />
          <span className="bx2-html-handle bx2-html-handle-y" role="separator" aria-orientation="horizontal" aria-label="Drag to change the height" data-testid="html-resize-y" onPointerDown={(e) => startResize(e, "y")} />
        </>
      ) : null}
    </div>
  );
}

function labelOf(b: Block | undefined): string {
  if (!b) return "Block";
  return b.type.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/^./, (c) => c.toUpperCase());
}

// MARK: Textfeld

const atomRenderer = (props: PageEditorProps) => ({
  pageTitle: (id: string) => props.pages?.get(id)?.title,
  page: (id: string): MentionInfo | undefined => mentionInfo(props, id),
  object: (link: string) => props.objects?.get(link),
  ...(props.renderEquationHTML ? { equationHTML: (tex: string) => props.renderEquationHTML!(tex, () => refreshEquations(props)) } : {}),
});

/** BSD-407 Teil 3: Icon, Titel und Papierkorb einer erwähnten Seite (Seitenverzeichnis der Hülle, sonst der eigene Store). */
function mentionInfo(props: PageEditorProps, id: string): MentionInfo | undefined {
  const ref = props.pages?.get(id);
  const local = props.store.blocks.get(id);
  if (!ref && !local) return undefined;
  const live = ref && !ref.missing ? ref : undefined;
  const raw = live ? live.icon : local ? (typeof local.props?.icon === "string" ? local.props.icon : undefined) : undefined;
  const svg = phosphorMarkup(raw);
  // BSD-347: ohne eigenes Icon das Linien-Icon „page“/„database“ wie in der Seitenleiste (kein Emoji)
  const fallback = menuIconMarkup((live?.kind ?? (local?.type === "databasePage" ? "database" : "page")) === "database" ? "database" : "page");
  const icon = svg ? { text: svg, svg: true } : isEmojiIcon(raw) ? { text: raw } : { text: fallback, svg: true };
  const title = live?.title || (local ? plainText(local.text).trim() || "Untitled" : undefined);
  return {
    title, icon,
    missing: ref ? ref.missing === true && !local : false,
    trashed: ref?.trashed === true || (local ? local.trashedAt !== undefined : false),
  };
}

/** Seitenverzeichnis oder Phosphor-Icons geändert: Erwähnungen dieses Editors neu zeichnen (nur ihr Inneres). */
function refreshMentions(root: HTMLElement | null, props: PageEditorProps) {
  if (!root) return;
  const atoms = atomRenderer(props);
  for (const el of root.querySelectorAll<HTMLElement>(".bx2-mention[data-page]")) fillMention(el, atoms);
  for (const el of root.querySelectorAll<HTMLElement>(".bx2-mention[data-object]")) fillObjectMention(el, atoms);
}

// KaTeX kam nach: alle Inline-Gleichungen der Editoren neu zeichnen (nur das Innere der Atome, die Länge bleibt).
function refreshEquations(props: PageEditorProps) {
  for (const el of document.querySelectorAll<HTMLElement>(".bx2-eq[data-tex]")) {
    const html = props.renderEquationHTML?.(el.dataset.tex!, () => undefined);
    if (html) el.innerHTML = html;
  }
}

const TextField = memo(function TextField({ block }: { block: Block }) {
  const { ctrl, props, editable } = useCtx();
  const ref = useRef<HTMLDivElement>(null);
  // BSD-400: Die Hülle reicht bei jeder Taste neue props. Hingen die Felder daran, schrieb jede Taste alle Felder der
  // Seite neu (300 Blöcke: ~10 ms JS und erzwungenes Layout je Taste). Erwähnungen und Gleichungen zeichnen sich über
  // eigene Abos neu (refreshMentions, refreshEquations) – hier zählt nur, ob es einen Gleichungs-Renderer gibt.
  const propsRef = useRef(props);
  propsRef.current = props;
  const hasEquations = props.renderEquationHTML !== undefined;
  useLayoutEffect(() => {
    const el = ref.current;
    ctrl.register(block.id, el);
    return () => { ctrl.register(block.id, null); ctrl.shown.delete(block.id); };
  }, [ctrl, block.id]);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || ctrl.composing === block.id) return;
    renderRich(el, block.text, atomRenderer(propsRef.current));
    ctrl.shown.set(block.id, plainText(block.text));
    if (plainText(block.text).length === 0) el.setAttribute("data-empty", "");
    else el.removeAttribute("data-empty");
    ctrl.restore(block.id);
    if (block.type === "code") highlightCode(block.id, el, plainText(block.text), block.props?.language);
  }, [block.text, ctrl, block.id, props.pages, hasEquations, block.type, block.props?.language]);
  useEffect(() => () => highlightCode(block.id, null, "", undefined), [block.id]);
  const cls = "bx2-field bx2-t-" + block.type + (block.type === "todo" && block.props?.checked ? " bx2-done" : "");
  return (
    <div ref={ref} className={cls} data-editable-id={block.id} contentEditable={editable} suppressContentEditableWarning
      spellCheck={block.type === "code" ? false : undefined /* BSD-407 Teil 3: sonst gilt die Einstellung (body) */} role="textbox" aria-multiline="true" aria-label={PLACEHOLDER[block.type] ?? "Text"}
      data-placeholder={PLACEHOLDER[block.type] ?? "Type '/' for commands"} writingsuggestions="false" />
  );
});

// MARK: Menüs

function menuAnchor(field: HTMLElement) {
  const selection = field.ownerDocument.getSelection();
  const caret = selection?.rangeCount && field.contains(selection.anchorNode) ? selection.getRangeAt(0).getBoundingClientRect() : null;
  const box = caret && (caret.width || caret.height) ? caret : field.getBoundingClientRect();
  return { x: box.left, y: box.bottom + 6, above: box.top - 6 };
}

function revealSelection(el: HTMLElement) {
  // Nur den Ausschnitt des Menüs bewegen. scrollIntoView scrollt auch die Schreibfläche.
  const option = el.querySelector<HTMLElement>("[aria-selected=true]");
  if (option) {
    const box = option.getBoundingClientRect(), list = el.getBoundingClientRect();
    el.scrollTop += Math.floor(Math.min(0, box.top - list.top)) || Math.ceil(Math.max(0, box.bottom - list.bottom));
  }
}

interface SlashState { id: string; at: number; query: string; index: number; x: number; y: number; above?: number }

/**
 * Hält ein Menü am Cursor ganz im Fenster (gemessen, nicht geschätzt): rückt nach links, wenn rechts kein Platz ist.
 * BSD-498: Mit `above` (Oberkante der Zeile) klappt es über die Zeile, wenn unten zu wenig und oben mehr Platz ist –
 * statt sich über die Zeile zu legen, in der man tippt. Die gewählte Seite bleibt beim Filtern gleich.
 */
function useFitInWindow(ref: { current: HTMLElement | null }, state: SlashState | MentionState, count: number) {
  const { ctrl } = useLiveCtx();
  const { id, index } = state;
  const menuID = useId();
  const fieldSize = useRef<{ width: number; height: number } | undefined>(undefined);
  const position = useRef({ x: state.x, y: state.y, above: state.above });
  const side = useRef<{ y: number; up: boolean } | undefined>(undefined);
  useLayoutEffect(() => {
    const el = ref.current, field = ctrl.editable(id);
    if (!el || !field) return;
    field.setAttribute("aria-controls", menuID);
    const fit = () => {
      const { x, y, above } = position.current;
      const pad = 8;
      // A transformed side peek establishes its own fixed-position origin. Measure it in
      // viewport coordinates before converting the caret position to local offsets.
      el.style.maxHeight = "";
      el.style.left = "0";
      el.style.top = "0";
      const r = el.getBoundingClientRect();
      el.style.left = `${Math.max(pad, Math.min(x, window.innerWidth - r.width - pad)) - r.left}px`;
      const bottom = window.innerHeight - pad;
      const anchor = Math.min(y, bottom);
      const top = Math.max(pad, Math.min(above ?? anchor, bottom));
      const below = bottom - anchor;
      if (side.current?.y !== y) side.current = { y, up: above !== undefined && r.height > below && top - pad > below };
      const up = side.current.up;
      const height = Math.min(r.height, above === undefined ? bottom - pad : up ? top - pad : below);
      if (height < r.height) el.style.maxHeight = `${Math.max(0, height)}px`;
      el.style.top = `${(up ? top - height : Math.max(pad, Math.min(anchor, bottom - height))) - r.top}px`;
      revealSelection(el);
    };
    const resize = () => {
      position.current = menuAnchor(field);
      side.current = undefined;
      fit();
    };
    fit();
    // Der Titel passt seine Höhe erst nach dem Fensterereignis an.
    const heading = field.closest("article")?.querySelector("h1");
    let height = heading?.getBoundingClientRect().height;
    const observer = new ResizeObserver(() => {
      const next = heading?.getBoundingClientRect().height;
      const size = field.getBoundingClientRect();
      if (height === next && fieldSize.current?.width === size.width && fieldSize.current.height === size.height) return;
      height = next;
      fieldSize.current = size;
      resize();
    });
    if (!field.closest("[data-phone]")) {
      fieldSize.current ??= field.getBoundingClientRect();
      observer.observe(field);
      if (heading) observer.observe(heading);
    }
    window.addEventListener("resize", resize);
    return () => {
      observer.disconnect();
      field.removeAttribute("aria-controls");
      field.removeAttribute("aria-activedescendant");
      window.removeEventListener("resize", resize);
    };
  }, [ref, id, ctrl, menuID, count]);
  useLayoutEffect(() => {
    const field = ctrl.editable(id);
    if (count) field?.setAttribute("aria-activedescendant", menuID + "-" + index);
    if (ref.current) revealSelection(ref.current);
  }, [ref, ctrl, id, index, count, menuID]);
  return menuID;
}

function SlashMenu({ items, state, onChoose, onHover }: { items: SlashItem[]; state: SlashState; onChoose: (i: SlashItem) => void; onHover: (i: number) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const menuID = useFitInWindow(ref, state, items.length);
  let group = "";
  return (
    <div ref={ref} id={menuID} className="bx2-menu bx2-slash" role="listbox" aria-label="Blocks" data-testid="slash-menu" style={{ left: state.x, top: state.y }} onPointerDown={(e) => e.preventDefault()}>
      {/* BSD-305: ohne Treffer ein Hinweis statt verschwindendem Menü (wie Notion) */}
      {items.length === 0 ? <div className="bx2-menu-empty" role="status">No results</div> : null}
      {items.map((it, i) => {
        const head = it.group !== group ? (group = it.group) : undefined;
        return (
          <div key={it.type + it.label}>
            {head ? <div className="bx2-menu-label">{head}</div> : null}
            <BasedMenuOption id={menuID + "-" + i} selected={i === state.index} index={i} className="bx2-menu-item" onHover={onHover} onClick={() => onChoose(it)}>
              <span className="bx2-menu-icon" aria-hidden="true"><BlockIcon name={it.icon} /></span>
              <span className="bx2-menu-text">{it.label}</span>
              {it.hint ? <span className="bx2-menu-hint">{it.hint}</span> : null}
            </BasedMenuOption>
          </div>
        );
      })}
    </div>
  );
}

// MARK: Blockmenü (BSD-407 Teil 6.1: Icons, Kopf/Fuß und Glas wie das Seitenmenü „…“ und der alte Editor)

/** Name des Blocktyps für den Kopf des Blockmenüs („Heading 2“, „To-do list“, „Toggle heading 1“ …). */
export function blockTypeLabel(b: Pick<Block, "type" | "props"> | undefined): string {
  if (!b) return "Block";
  const toggle = b.props?.toggleable === true;
  const hit = SLASH_ITEMS.find((s) => s.type === b.type && (s.props?.toggleable === true) === toggle && s.props?.color === undefined && !s.props?.language);
  return hit?.label ?? labelOf(b as Block);
}

/** Sekunden seit 2001-01-01 (Swift) → Datum. */
const SWIFT_EPOCH = 978307200;

/** BSD-622: Kürzel aus der Register-Schreibweise („Mod+Shift+P“) in der Schreibweise des Systems – „⇧⌘P“ auf dem Mac,
 *  „Ctrl+Shift+P“ sonst (wie Tastenkappen, Übersicht und Kontextmenü; @based/ui keys.ts). */
function keyHint(combo: string): string {
  const nav = (globalThis.navigator ?? {}) as { platform?: string; userAgent?: string };
  return comboLabel(combo, /Mac|iPhone|iPad/.test(nav.platform ?? "") || /Mac OS X|iPhone|iPad/.test(nav.userAgent ?? ""));
}

/** Zeile in einem Editor-Menü: Icon links in einer Spalte, Text, Kürzel rechts – wie `.menu-item` der App. */
function MenuRow({ icon, label, hint, danger, sub, role = "menuitem", checked, onSelect }: {
  icon: ReactNode; label: string; hint?: string | undefined; danger?: boolean | undefined; sub?: boolean | undefined;
  role?: "menuitem" | "menuitemradio"; checked?: boolean | undefined; onSelect: () => void;
}) {
  return (
    <div role={role} tabIndex={-1} aria-checked={role === "menuitemradio" ? checked === true : undefined} aria-haspopup={sub ? "menu" : undefined}
      className={"bx2-menu-item" + (danger ? " bx2-menu-danger" : "")} onClick={onSelect}>
      <span className="bx2-menu-glyph" aria-hidden="true">{icon}</span>
      <span className="bx2-menu-text">{label}</span>
      {hint ? <span className="bx2-menu-hint">{hint}</span> : null}
      {sub ? <span className="bx2-menu-sub" aria-hidden="true"><ChevronIcon /></span> : null}
    </div>
  );
}

function BlockMenu({ id, x, y, view0, onClose, onMove }: { id: string; x: number; y: number; view0?: "turn" | undefined; onClose: () => void; onMove?: ((ids: string[]) => void) | undefined }) {
  const { store, ctrl, editable, props } = useLiveCtx();
  const ref = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<"main" | "color" | "turn">(view0 ?? "main");
  // BSD-407: Suchfeld wie im alten Blockmenü – Tippen filtert, Enter führt den ersten Treffer aus, ↓ geht in die
  // Liste, Escape leert erst das Feld und schließt dann.
  const [query, setQuery] = useState("");
  const queryRef = useRef(query);
  queryRef.current = query;
  // Wer schon gesucht hat, leert mit ⌫ das Feld: ein Druck zu viel (oder die gehaltene Taste) löscht dann keinen Block.
  const searched = useRef(false);
  useEffect(() => {
    const doc = ref.current?.ownerDocument;
    const off = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) onClose(); };
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      if (queryRef.current !== "") { e.preventDefault(); setQuery(""); ref.current?.querySelector<HTMLInputElement>(".bx2-menu-search")?.focus(); }
      else onClose();
    };
    doc?.addEventListener("pointerdown", off, true);
    doc?.addEventListener("keydown", key, true);
    return () => { doc?.removeEventListener("pointerdown", off, true); doc?.removeEventListener("keydown", key, true); };
  }, [onClose]);
  const ids = ctrl.isSelected(id) ? [...ctrl.selected] : [id];
  const b = store.blocks.get(id);
  // BSD-407 Teil 6.7 (BSD-418): feste Namen als Schritt vor einem Hänger, nie Inhalte
  const act = (f: () => void, name = "action") => () => { noteBreadcrumb("block menu " + name); f(); onClose(); };
  const turnable = ids.every((x) => cmd.isTextBlock(store.blocks.get(x)));
  const style = { left: x + 8, top: Math.min(y, window.innerHeight - 360) };
  // Feinschliff: das Menü liegt links neben dem Griff (wie Notion) und verdeckt den eigenen Block nicht; ist links kein
  // Platz (schmales Fenster), dann unter der Zeile. Immer ganz im Fenster.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const pad = 8;
    el.style.maxHeight = "";
    const m = el.getBoundingClientRect();
    const row = el.ownerDocument.querySelector(`[data-block-id="${CSS.escape(id)}"] > .bx2-row`)?.getBoundingClientRect();
    // oben bündig mit dem Griff (er sitzt an der ersten Zeile, bei Überschriften also unter dem Rand der Zeile)
    const grip = el.ownerDocument.querySelector(`[data-handle="${CSS.escape(id)}"]`)?.getBoundingClientRect();
    const vw = el.ownerDocument.documentElement.clientWidth;
    const vh = el.ownerDocument.documentElement.clientHeight;
    let left = x - pad - m.width;
    let top = grip ? grip.top : row ? row.top : y;
    if (left < pad) {
      left = Math.min(Math.max(pad, x - pad), vw - m.width - pad);
      top = row ? row.bottom + 4 : y + pad;
    }
    // reicht der Platz unter dem Griff, bleibt das Menü oben bündig und rollt in sich (statt nach oben zu springen)
    const room = vh - pad - top;
    if (m.height > room && room >= 240) el.style.maxHeight = `${room}px`;
    else top = Math.max(pad, Math.min(top, vh - m.height - pad));
    el.style.left = `${left}px`;
    el.style.top = `${top}px`;
  }, [id, x, y, view]);
  // Untermenü: Fokus auf den ersten Eintrag (Tastatur geht weiter)
  useEffect(() => {
    if (view !== "main") ref.current?.querySelector<HTMLElement>("[role^=menuitem]")?.focus({ preventScroll: true });
  }, [view]);
  const items = () => [...(ref.current?.querySelectorAll<HTMLElement>("[role^=menuitem]") ?? [])];
  const onKey = (e: ReactKeyboardEvent) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const all = items();
      const i = all.indexOf(e.target as HTMLElement);
      const next = e.target instanceof HTMLInputElement ? (e.key === "ArrowDown" ? 0 : all.length - 1) : i + (e.key === "ArrowDown" ? 1 : -1);
      if (next < 0) ref.current?.querySelector<HTMLInputElement>(".bx2-menu-search")?.focus();
      else all[Math.min(next, all.length - 1)]?.focus();
    } else if ((e.key === "Backspace" || e.key === "Delete") && e.target instanceof HTMLInputElement && queryRef.current === "" && !searched.current && !e.repeat && editable) {
      // Griff geklickt, Suchfeld leer: ⌫/Entf löscht den Block (wie Notion; das Menü zeigt „Del“ als Kürzel)
      e.preventDefault();
      act(() => { const f = cmd.deleteBlocks(store, ids); ctrl.clearSelection(); ctrl.apply(f); }, "Delete")();
    } else if (e.key === "Enter" && e.target instanceof HTMLInputElement) {
      e.preventDefault();
      if (queryRef.current.trim() !== "") items()[0]?.click();
    } else if ((e.key === "Enter" || e.key === " " || (e.key === "ArrowRight" && (e.target as HTMLElement).getAttribute("aria-haspopup"))) && (e.target as HTMLElement).matches?.("[role^=menuitem]")) {
      e.preventDefault();
      (e.target as HTMLElement).click();
    } else if (e.key === "ArrowLeft" && view !== "main") {
      e.preventDefault();
      setView("main");
    }
  };
  const shell = (label: string, children: ReactNode) => (
    <div ref={ref} className="bx2-menu bx2-blockmenu" role="menu" aria-label={label} data-testid="block-menu" style={style} onKeyDown={onKey}>{children}</div>
  );
  if (view === "color") {
    const current = typeof b?.props?.color === "string" ? b.props.color : "default";
    const item = (c: string, label: string) => (
      <MenuRow key={c} role="menuitemradio" checked={current === c} label={label}
        icon={<span className={"bx2-swatch bx2-color-" + c}>A</span>}
        onSelect={act(() => cmd.setBlockProps(store, ids, { color: c === "default" ? undefined : c }, "Color"), "Color")} />
    );
    return shell("Color", (
      <>
        <div className="bx2-menu-label">Text color</div>
        {BLOCK_COLORS.map((c) => item(c, c === "default" ? "Default" : c[0]!.toUpperCase() + c.slice(1)))}
        <div className="bx2-menu-sep" role="separator" />
        <div className="bx2-menu-label">Background</div>
        {BLOCK_COLORS.filter((c) => c !== "default").map((c) => item(c + "Background", c[0]!.toUpperCase() + c.slice(1) + " background"))}
      </>
    ));
  }
  // „Page“ (⌘⌥9) steht wie im alten Editor unter „Turn into“.
  // BSD-407 Teil 4: auch „Block equation“ (Text wird TeX) wie im alten Editor.
  const targets = editable && turnable ? SLASH_ITEMS.filter((s) => (s.type === "page" && !s.create) || s.type === "equation" || (cmd.TEXT_TYPES.has(s.type) && !s.page && s.props?.color === undefined && !s.props?.language)) : [];
  const runTurn = (s: (typeof SLASH_ITEMS)[number]) => {
    if (s.type === "equation") return void ctrl.apply(cmd.turnIntoEquation(store, ids));
    if (s.type !== "page") return void cmd.turnInto(store, ids, s.type, s.props ?? {});
    const pages = ids.flatMap((x) => cmd.turnIntoPage(store, x) ?? []);
    if (pages.length) ctrl.select(pages);
  };
  const isCurrent = (s: (typeof SLASH_ITEMS)[number]) => b?.type === s.type && (b.props?.toggleable === true) === (s.props?.toggleable === true);
  const turnRow = (s: (typeof SLASH_ITEMS)[number]) => (
    <MenuRow key={s.type + s.label} role="menuitemradio" checked={isCurrent(s)} label={s.label} icon={<BlockIcon name={s.icon} />} onSelect={act(() => runTurn(s), "Turn into " + s.label)} />
  );
  if (view === "turn") return shell("Turn into", <><div className="bx2-menu-label">Turn into</div>{targets.map(turnRow)}</>);

  const link = props.blockLink?.(id);
  const copyOut = (text: string, note: string) => { if (props.onCopy) props.onCopy(text, note); else void navigator.clipboard?.writeText(text).catch(() => undefined); };
  type Action = { label: string; icon: string; hint?: string; run: () => void; sub?: true; danger?: true; group: "turn" | "edit" | "copy" };
  const actions: Action[] = [];
  if (targets.length) actions.push({ group: "turn", label: "Turn into", icon: "turnInto", sub: true, run: () => setView("turn") });
  // Eine Datenbank hat keine Textfarbe: der Eintrag färbte nur die Fläche hinter Tabelle und Werkzeugen.
  if (editable && !ids.every((x) => store.blocks.get(x)?.type === "databaseInline")) actions.push({ group: "turn", label: "Color", icon: "palette", sub: true, run: () => setView("color") });
  if (b?.type === "databaseInline" && ids.length === 1 && props.onOpenPage) actions.push({ group: "edit", label: "Open as full page", icon: "expand", run: () => props.onOpenPage?.(id) });
  // BSD-622: ohne Kürzel – ⌥⇧L war nirgends belegt. Die übrigen in der Schreibweise des Systems (keyHint).
  if (link) actions.push({ group: "edit", label: "Copy link to block", icon: "link", run: () => copyOut(link, "Link copied.") });
  if (editable) {
    actions.push(
      { group: "edit", label: "Duplicate", icon: "duplicate", hint: keyHint("Mod+D"), run: () => ctrl.select(duplicate(store, ids)) },
      ...(onMove ? [{ group: "edit" as const, label: "Move to", icon: "move", hint: keyHint("Mod+Shift+P"), run: () => onMove(ids) }] : []),
      { group: "edit", label: "Move up", icon: "up", hint: keyHint("Mod+Shift+ArrowUp"), run: () => { cmd.moveBlocksBy(store, ids, "up"); ctrl.select(ids); } },
      { group: "edit", label: "Move down", icon: "down", hint: keyHint("Mod+Shift+ArrowDown"), run: () => { cmd.moveBlocksBy(store, ids, "down"); ctrl.select(ids); } },
      { group: "edit", label: "Delete", icon: "trash", hint: keyHint("Backspace"), danger: true, run: () => { const f = cmd.deleteBlocks(store, ids); ctrl.clearSelection(); ctrl.apply(f); } },
    );
  }
  actions.push({ group: "copy", label: "Copy as Markdown", icon: "export", run: () => copyOut(blocksMarkdown(store, ids), "Copied as Markdown.") });
  if (editable) {
    // BSD-407: „Copy and sync“ – Blöcke werden zum Original eines Synced Blocks, der Verweis kommt in die Zwischenablage
    actions.push({ group: "copy", label: "Copy and sync", icon: "sync", run: () => {
      const original = cmd.wrapInSyncedBlock(store, ids);
      if (!original) return;
      const text = SYNC_CLIPBOARD_PREFIX + original;
      rememberSyncClipboard(text);
      copyOut(text, "Copied. Paste it on another page to keep both in sync.");
      ctrl.select([original]);
    } });
  }
  const q = query.trim().toLowerCase();
  const hit = (label: string) => q === "" || label.toLowerCase().includes(q);
  const shown = actions.filter((a) => hit(a.label));
  // Mit Suchtext stehen passende Ziele von „Turn into“ direkt in der Liste (z. B. „page“ → Turn into Page).
  const turns = q !== "" ? targets.filter((s) => hit(s.label)) : [];
  const row = (a: Action) => (
    <MenuRow key={a.label} label={a.label} hint={a.hint} danger={a.danger} sub={a.sub} icon={<MenuGlyph name={a.icon} />} onSelect={a.sub ? a.run : act(a.run, a.label)} />
  );
  const groups = (["turn", "edit", "copy"] as const).map((g) => shown.filter((a) => a.group === g)).filter((g) => g.length > 0);
  return shell("Block", (
    <>
      <input className="bx2-menu-search" type="text" placeholder="Search actions…" aria-label="Search actions" value={query} autoFocus
        autoComplete="off" spellCheck={false} onChange={(e) => { searched.current = true; setQuery(e.target.value); }} />
      {q === "" ? <div className="bx2-menu-label" data-testid="block-menu-head">{ids.length > 1 ? `${ids.length} blocks` : blockTypeLabel(b)}</div> : null}
      {groups.map((g, i) => (
        <Fragment key={g[0]!.group}>
          {i > 0 && q === "" ? <div className="bx2-menu-sep" role="separator" /> : null}
          {g.map(row)}
        </Fragment>
      ))}
      {turns.length > 0 ? (
        <>
          <div className="bx2-menu-label">Turn into</div>
          {turns.map(turnRow)}
        </>
      ) : null}
      {groups.length === 0 && turns.length === 0 ? <div className="bx2-menu-empty" role="status">No actions</div> : null}
      {q === "" && ids.length === 1 ? <BlockMenuFoot block={b} /> : null}
    </>
  ));
}

/** Fuß des Blockmenüs wie im alten Editor: „Last edited …“ und Wort-/Zeichenzahl des Blocks. */
function BlockMenuFoot({ block: b }: { block: Block | undefined }) {
  if (!b) return null;
  const at = b.updatedAt;
  const when = typeof at === "number" && at > 0
    ? new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "short" }).format(new Date((at + SWIFT_EPOCH) * 1000))
    : undefined;
  const text = cmd.isTextBlock(b) ? plainText(b.text) : undefined;
  const stats = text !== undefined ? textStats([text]) : undefined;
  if (!when && !stats) return null;
  return (
    <div className="bx2-menu-foot" data-testid="block-menu-foot">
      {when ? <span>Last edited {when}</span> : null}
      {stats ? <span>{stats.words} {stats.words === 1 ? "word" : "words"} · {stats.characters} {stats.characters === 1 ? "character" : "characters"}</span> : null}
    </div>
  );
}

const BLOCK_COLORS = ["default", "gray", "brown", "orange", "yellow", "green", "blue", "purple", "pink", "red"] as const;

type FormatMark = "b" | "i" | "u" | "s" | "c";

/**
 * Formatleiste über markiertem Text (BSD-407 Teil 2g): Fläche wie die anderen Editor-Menüs, Knöpfe als Based-Icon-
 * Knöpfe mit Namen, Tooltip mit Kürzel und gedrücktem Zustand. Links der Blocktyp mit „Turn into“ (heißt wie im
 * Blockmenü, BSD-341), dann Ask AI, Fett/Kursiv/Unterstrichen/Durchgestrichen, Inline-Code und Inline-Gleichung
 * (BSD-342), Link, Textfarbe.
 */
function FormatBar({ x, y, caret, onMark, onColor, onAI, onComment, onLink, onEquation, onTurn }: {
  x: number; y: number; caret: Caret;
  onMark: (m: FormatMark) => void; onColor: (color: string | undefined) => void; onAI?: (() => void) | undefined; onComment?: (() => void) | undefined;
  onLink: () => void; onEquation: () => void; onTurn: () => void;
}) {
  const { store } = useLiveCtx();
  useSyncExternalStore(storeSubscribe(store), () => store.revision);
  const [colors, setColors] = useState(false);
  const b = store.blocks.get(caret.id);
  const runs = cmd.runsOf(b?.text);
  const on = (key: FormatMark | "link") => caret.from !== caret.to && cmd.hasMark(runs, caret.from, caret.to, key);
  const items: { m: FormatMark; icon: MenuIconName; label: string; key: string }[] = [
    { m: "b", icon: "bold", label: "Bold", key: keyHint("Mod+B") }, { m: "i", icon: "italic", label: "Italic", key: keyHint("Mod+I") },
    { m: "u", icon: "underline", label: "Underline", key: keyHint("Mod+U") }, { m: "s", icon: "strike", label: "Strikethrough", key: keyHint("Mod+Shift+S") },
    { m: "c", icon: "code", label: "Code", key: keyHint("Mod+E") },
  ];
  const turnable = cmd.isTextBlock(b);
  return (
    <div className="bx2-menu bx2-formatbar" role="toolbar" aria-label="Format" data-testid="format-bar" style={{ left: x, top: Math.max(8, y - 48) }} onPointerDown={(e) => { if (!(e.target as HTMLElement).closest("input")) e.preventDefault(); }}>
      {turnable ? (
        <BasedButton variant="ghost" label={blockTypeLabel(b)} ariaLabel={"Turn into · " + blockTypeLabel(b)} icon={<MenuIcon name="turn" />} onClick={onTurn} />
      ) : null}
      {onAI ? <BasedButton variant="ghost" label="Ask AI" onClick={onAI} /> : null}
      {onComment ? <BasedIconButton label="Comment" tooltip={`Comment (${keyHint("Mod+Shift+M")})`} icon={<MenuIcon name="comment" />} onClick={onComment} testID="format-comment" /> : null}
      <span className="bx2-format-sep" aria-hidden="true" />
      {items.map((it) => <BasedIconButton key={it.m} label={it.label} tooltip={`${it.label} (${it.key})`} pressed={on(it.m)} icon={<MenuIcon name={it.icon} />} onClick={() => onMark(it.m)} testID={"format-" + it.m} />)}
      <BasedIconButton label="Equation" tooltip="Equation" icon={<MenuIcon name="sqrt" />} onClick={onEquation} testID="format-equation" />
      <BasedIconButton label="Link" tooltip="Link (⌘K)" pressed={on("link")} icon={<MenuIcon name="link" />} onClick={onLink} testID="format-link" />
      <BasedIconButton label="Text color" tooltip="Text color" icon={<MenuIcon name="textColor" />} menu={{ expanded: colors }} onClick={() => setColors((c) => !c)} testID="format-color" />
      {colors ? (
        <div className="bx2-menu bx2-color-menu" role="menu" aria-label="Text color">
          <div className="bx2-menu-label">Text color</div>
          {BLOCK_COLORS.map((c) => (
            <MenuRow key={c} label={c === "default" ? "Default" : c[0]!.toUpperCase() + c.slice(1)} icon={<span className={"bx2-swatch bx2-color-" + c}>A</span>}
              onSelect={() => { setColors(false); onColor(c === "default" ? undefined : c); }} />
          ))}
          <div className="bx2-menu-sep" role="separator" />
          <div className="bx2-menu-label">Background</div>
          {BLOCK_COLORS.filter((c) => c !== "default").map((c) => (
            <MenuRow key={c + "Background"} label={c[0]!.toUpperCase() + c.slice(1) + " background"} icon={<span className={"bx2-swatch bx2-color-" + c + "Background"}>A</span>}
              onSelect={() => { setColors(false); onColor(c + "Background"); }} />
          ))}
        </div>
      ) : null}
    </div>
  );
}

interface DateMentionValue { start: number; end?: number; includeTime?: boolean; remind?: boolean }

/** Wähler einer Datums-Erwähnung: Tag, Ende (Bereich), Uhrzeit und „Remind me“; Änderungen gelten sofort (ein Undo-Schritt je Feld). */
/** Das Datum, das genau an `from` beginnt. */
function dateRunAt(text: RichText | undefined, from: number): cmd.Run | undefined {
  let pos = 0;
  for (const r of cmd.runsOf(text)) {
    if (pos === from && (r.mention as { date?: unknown } | undefined)?.date) return r;
    if (pos > from) return undefined;
    pos += r.t.length;
  }
  return undefined;
}

function DatePopover({ state, onChange, onClose }: { state: { id: string; from: number; x: number; y: number }; onChange: (v: DateMentionValue) => void; onClose: () => void }) {
  const { store } = useLiveCtx();
  const ref = useRef<HTMLDivElement>(null);
  const b = useBlock(store, state.id);
  const value = (dateRunAt(b?.text, state.from)?.mention as { date?: { _0?: DateMentionValue } } | undefined)?.date?._0;
  useEffect(() => {
    const doc = ref.current?.ownerDocument;
    const off = (e: PointerEvent) => {
      const t = e.target as Element;
      if (!ref.current?.contains(t) && !t.closest?.(".nf-layer")) onClose();
    };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape" && !doc?.querySelector(".nf-layer")) { e.stopPropagation(); onClose(); } };
    doc?.addEventListener("pointerdown", off, true);
    doc?.addEventListener("keydown", key, true);
    return () => { doc?.removeEventListener("pointerdown", off, true); doc?.removeEventListener("keydown", key, true); };
  }, [onClose]);
  if (!value || typeof value.start !== "number") return null;
  const v = value;
  const parts = dateParts(v);
  const set = (patch: Partial<DateParts>) => onChange(withDateParts(v, { ...parts, ...patch }));
  const hasEnd = parts.endDay !== undefined;
  const remind = v.remind === true;
  const check = (label: string, on: boolean, change: (on: boolean) => void) => (
    <label className="bx2-date-check"><input type="checkbox" checked={on} onChange={(e) => change(e.target.checked)} /><span>{label}</span></label>
  );
  return (
    <div ref={ref} className="bx2-menu bx2-date-pop" role="dialog" aria-label="Date options" data-testid="date-popover" style={{ left: state.x, top: Math.min(state.y, window.innerHeight - 240) }}>
      <span className="bx2-date-row">
        <DateField className="bx2-link-input" aria-label="Start day" value={parts.startDay} onChange={(startDay) => set({ startDay })} />
        {parts.includeTime ? <TimeField className="bx2-link-input" aria-label="Start time" value={parts.startTime} onChange={(startTime) => set({ startTime })} /> : null}
      </span>
      {hasEnd ? (
        <span className="bx2-date-row">
          <DateField className="bx2-link-input" aria-label="End day" value={parts.endDay ?? ""} onChange={(endDay) => set({ endDay })} />
          {parts.includeTime ? <TimeField className="bx2-link-input" aria-label="End time" value={parts.endTime ?? parts.startTime} onChange={(endTime) => set({ endTime })} /> : null}
        </span>
      ) : null}
      {check("End date", hasEnd, (on) => set(on ? { endDay: parts.startDay, endTime: parts.startTime } : { endDay: undefined, endTime: undefined }))}
      {check("Include time", parts.includeTime, (on) => set({ includeTime: on, startTime: on && parts.startTime === "00:00" ? "09:00" : parts.startTime }))}
      {check("Remind me", remind, (on) => { const next: DateMentionValue = { ...v }; if (on) next.remind = true; else delete next.remind; onChange(next); })}
      <span className="bx2-muted bx2-date-note">Saved with the date. Notifications come later.</span>
    </div>
  );
}
// `trigger`: „@“ (Seiten und Daten) oder „[[“ (nur Seiten, wie im alten Editor).
interface MentionState { id: string; at: number; trigger: "@" | "[["; query: string; index: number; x: number; y: number; above?: number; items: MentionItem[]; /** Suche, zu der `items` gehört. */ found?: string; }

function MentionMenu({ state, onChoose, onHover }: { state: MentionState; onChoose: (r: MentionItem) => void; onHover: (i: number) => void }) {
  const firstDate = state.items.findIndex((x) => x.kind === "date");
  const ref = useRef<HTMLDivElement>(null);
  const menuID = useFitInWindow(ref, state, state.items.length);
  return (
    <div ref={ref} id={menuID} className="bx2-menu bx2-slash" role="listbox" aria-label="Mention a page" data-testid="mention-menu" style={{ left: state.x, top: state.y }} onPointerDown={(e) => e.preventDefault()}>
      {state.items.length && state.items[0]!.kind === "page" ? <div className="bx2-menu-label">Link to page</div> : null}
      {state.items.map((it, i) => (
        <Fragment key={it.kind === "page" ? it.ref.id : it.kind === "object" ? it.ref.link : it.kind === "new" ? "new" : "d" + it.label}>
          {it.kind === "object" && (i === 0 || state.items[i - 1]!.kind !== "object" || (state.items[i - 1] as { ref: ObjectMentionRef }).ref.noun !== it.ref.noun) ? <div className="bx2-menu-label">{it.ref.group ?? it.ref.noun}</div> : null}
          {i === firstDate ? <div className="bx2-menu-label">Date</div> : null}
          {it.kind === "new" ? <div className="bx2-menu-label">New</div> : null}
          {it.kind === "new" ? (
            <BasedMenuOption id={menuID + "-" + i} selected={i === state.index} index={i} className="bx2-menu-item" title={it.title} onHover={onHover} onClick={() => onChoose(it)}>
              <span className="bx2-menu-icon" aria-hidden="true"><PlusIcon /></span>
              <span className="bx2-menu-text">New page “{it.title}”</span>
              <span className="bx2-menu-hint">Subpage</span>
            </BasedMenuOption>
          ) : it.kind === "object" ? (
            <BasedMenuOption id={menuID + "-" + i} selected={i === state.index} index={i} className="bx2-menu-item" title={it.ref.detail || it.ref.title} link={it.ref.link} onHover={onHover} onClick={() => onChoose(it)}>
              <span className="bx2-menu-icon" aria-hidden="true"><MenuIcon name={objectMenuIcon(it.ref.link)} /></span>
              <span className="bx2-menu-text">{it.ref.title || "Untitled"}</span>
              {/* Unterscheidet gleiche Namen (zwei „Max Muster“): Firma, Adresse oder Datum */}
              {it.ref.detail ? <span className="bx2-menu-hint bx2-menu-path">{it.ref.detail}</span> : null}
            </BasedMenuOption>
          ) : it.kind === "page" ? (
            <BasedMenuOption id={menuID + "-" + i} selected={i === state.index} index={i} className="bx2-menu-item" title={it.ref.title} onHover={onHover} onClick={() => onChoose(it)}>
              <span className="bx2-menu-icon" aria-hidden="true"><IconView icon={it.ref.icon} fallback={<BlockIcon name="page" />} /></span>
              <span className="bx2-menu-text">{it.ref.title || "Untitled"}</span>
              {it.ref.path ? <span className="bx2-menu-hint bx2-menu-path">{it.ref.path}</span> : null}
            </BasedMenuOption>
          ) : (
            <BasedMenuOption id={menuID + "-" + i} selected={i === state.index} index={i} className="bx2-menu-item" title={it.label} onHover={onHover} onClick={() => onChoose(it)}>
              <span className="bx2-menu-icon" aria-hidden="true"><MenuIcon name={it.remind === true ? "bell" : "calendar"} /></span>
              <span className="bx2-menu-text">{it.label}</span>
            </BasedMenuOption>
          )}
        </Fragment>
      ))}
    </div>
  );
}

function LinkPopover({ x, y, value, onDone }: { x: number; y: number; value: string; onDone: (v: string | undefined) => void }) {
  const [v, setV] = useState(value);
  const box = useRef<HTMLDivElement>(null);
  // Verlässt der Fokus das ganze Fenster, schließt es; von Feld zu Knopf (Tab) bleibt es offen. Ist nur die App
  // gewechselt, um die Adresse zu kopieren, ebenfalls.
  const left = () => { const doc = box.current?.ownerDocument; if (doc?.hasFocus() && !box.current!.contains(doc.activeElement)) onDone(undefined); };
  const target = typedLink(v);
  return (
    <div ref={box} onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) left(); }} onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); onDone(undefined); } }} className="bx2-menu bx2-link" role="dialog" aria-label="Link" data-testid="link-popover" style={{ left: x, top: Math.min(y, window.innerHeight - 80) }}>
      <input autoFocus className="bx2-link-input" placeholder="Paste or type a link" aria-label="Link" value={v} onChange={(e) => setV(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.nativeEvent.isComposing) { e.preventDefault(); onDone(v); }
        }} />
      {value ? (["Open link", "Remove link"] as const).map((label) => (
        <button key={label} type="button" className="bx2-menu-item" onPointerDown={(e) => e.preventDefault()}
          onClick={(e) => { if (label === "Remove link") { onDone(""); return; } if (!target) return; followLink(e.currentTarget.ownerDocument, target); onDone(v === value ? undefined : v); }}>
          <span className="bx2-menu-text">{label}</span>
        </button>
      )) : null}
    </div>
  );
}

// MARK: Hilfen

const R = (c: Caret): EditorTextRange => ({ blockId: c.id, from: c.from, to: c.to });
const textLen = (store: WorkspaceStore, id: string) => plainText(store.blocks.get(id)?.text).length;

/**
 * BSD-531: Liegt der Punkt hinter dem Ende des Textes eines Feldes – rechts neben der letzten Zeile oder in einem leeren
 * Feld? Dort beginnt Ziehen eine Rechteck-Auswahl statt einer Textmarkierung (wie Notion). Ein Feld, dessen Text gar
 * keine Zeile hat (leer), zählt ganz als „dahinter“.
 */
export function pastTextEnd(field: HTMLElement, x: number, y: number): boolean {
  if (!field.textContent) return true;
  const range = field.ownerDocument.createRange();
  range.selectNodeContents(field);
  const rects = [...range.getClientRects()].filter((r) => r.width > 0 || r.height > 0);
  if (rects.length === 0) return true;
  const lastLine = rects.reduce((a, r) => (r.bottom > a.bottom + 1 || (Math.abs(r.bottom - a.bottom) <= 1 && r.right > a.right) ? r : a));
  // nur die letzte Zeile; darüber gehört der Raum rechts noch zum umbrechenden Text
  if (y < lastLine.top - 1) return false;
  return x > lastLine.right + 8;
}

function endCaret(store: WorkspaceStore, id: string): Caret {
  const n = textLen(store, id);
  return { id, from: n, to: n };
}
function clampCaret(store: WorkspaceStore, c: Caret): Caret {
  const n = textLen(store, c.id);
  return { id: c.id, from: Math.min(c.from, n), to: Math.min(c.to, n) };
}

/** Link im Bereich (für ⌘K: vorhandene URL vorbelegen). */
function linkIn(text: Block["text"], from: number, to: number): string | undefined {
  let pos = 0;
  for (const r of cmd.runsOf(text)) {
    const end = pos + r.t.length;
    if (end > from && pos < Math.max(to, from + 1) && typeof r.m.link === "string") return r.m.link;
    pos = end;
  }
  return undefined;
}

/** Duplizieren (⌘D) und die Kopien zurückgeben (zum Auswählen). */
function duplicate(store: WorkspaceStore, ids: readonly string[]): string[] {
  const roots = cmd.topLevel(store, ids);
  const last = roots[roots.length - 1];
  if (!last) return [];
  const parent = store.blocks.get(last)!.parent;
  const before = new Set(store.children(parent));
  cmd.duplicateBlocks(store, roots);
  return store.children(parent).filter((x) => !before.has(x));
}

// MARK: Zwischenablage

/** Blöcke (mit Kindern) als Markdown – für ⌘C bei Blockauswahl und „Copy as Markdown“ im Blockmenü (Kern, mit Formatierung). */
const blocksMarkdown = (store: WorkspaceStore, ids: readonly string[]) => blocksToMarkdown(store, ids);

/** Blockauswahl kopieren: Based-intern (Records mit allem darin) und Markdown als Klartext. */
function writeBlocksClipboard(store: WorkspaceStore, ids: readonly string[], data: DataTransfer) {
  const roots = cmd.topLevel(store, ids);
  data.setData("text/plain", blocksMarkdown(store, ids));
  data.setData(cmd.BASED_CLIPBOARD_MIME, JSON.stringify(cmd.copyBlocks(store, roots)));
}

export type { ReactNode };

/** Ohne Quelle der Hülle: Datenbanken, die der Store des Editors kennt (wie der alte Editor). */
function storeDatabases(store: WorkspaceStore): DatabaseSource {
  return {
    list: (q) => Promise.resolve([...store.databases.values()]
      .map((db) => ({ id: db.id, title: plainText(db.title) || "Untitled" }))
      .filter((db) => db.title.toLowerCase().includes(q.trim().toLowerCase()))
      .sort((a, b) => a.title.localeCompare(b.title))),
  };
}
