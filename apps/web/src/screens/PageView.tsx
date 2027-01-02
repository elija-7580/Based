// Seite: Vor/Zurück, Breadcrumb, Titel, Metazeile; Inhalt im Steckplatz für @based/editor (bis dahin Lese-Darstellung),
// Datenbankseiten im Steckplatz für @based/database-ui (bis dahin Platzhalter). Die Inhalte kommen aus einer
// Seiten-Replik (StoreClient.openPage), der Titel aus der Titel-Tabelle des Workers.
import { showMessage } from "../shell/prompts.js";
import { TODAY_NAME } from "../shell/names";
import { PageAssignment } from "../components/PageAssignment.js";
import { HistoryButtons } from "../shell/AreaTopbar.js";
import { BasedAsk, BasedButton, BasedKeys, BasedPageHeader, BasedPresence, BasedDetailPanel, SystemMenuSource } from "@based/ui/astryx";
import { systemUI, type MenuEntry } from "@based/ui/native";
import { VoiceStatus, voiceReceipt } from "../inbox/VoiceStatus.js";
import { WorkspaceAction } from "../components/WorkspaceAction.js";
import { jobs, type Job } from "../shell/workspaceJobs.js";
import { guarded } from "../shell/ViewBoundary.js";
import { useDraftOwner } from "../shell/draftGuard.js";
import { BasedIconButton } from "@based/ui/astryx";
import { blockCommands, BOARD_BACKGROUNDS, boardBackground, setBoardBackground, importPendingSource, WORKSPACE_RUNS_DATABASE_ID, isBoardPage, pageBlocks, pageFormat, pageTextStats, rowsOf, sectionKey, setPageFormat, setPageIcon, subtree, type Outline, type PageFont, type BoardBackground, type PageFormatPatch, type WorkspaceStore } from "@based/core";
import { drawEverything } from "@based/ui";
import { EmojiPicker, IconView, openButtonSetup, type BoardFind, placeThreads, isDrawableIcon, isEmojiIcon, isOutlineHidden, setOutlineHidden, type PagePeer } from "@based/editor";
import { dueRule } from "@based/brain/home";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type MouseEvent, type ReactNode, type RefObject } from "react";
import { backgroundPart } from "../shell/part.js";
import { flushSync } from "react-dom";
import { isChatPanelOpen, subscribeChatPanel, toggleChatPanel } from "../chat/panel.js";
import { BlockView } from "../components/BlockView.js";
import { assets } from "../assetBridge.js";
import { EmbeddedPage } from "../components/Embedded.js";
import { pickPage } from "../shell/pagePick.js";
import { aiSetting } from "../shell/ai.js";
import { useAskChat } from "../chat/askMarked.js";
import { useHandwriting } from "../chat/handwriting.js";
import { startPage } from "../shell/storage.js";
import { firstDaysOn } from "../home/firstDays.js";
import { hasAddressBar, openPageWindow } from "../desktop.js";
import { FindBar } from "../components/FindBar.js";
import { BoardView, ExportDialog, MoveDialog, VersionHistory } from "../components/viewParts.js";
import { CoverPicker, PageCoverBand, uploadPageIcon, useImageURL } from "../components/PageCover.js";
import { ShareButton, SharePanel } from "../components/Share.js";
import { openPhoneAsk } from "../phone/phoneEvents.js";
import { PageDiscussion, type PageTalk, type TalkRequest } from "../components/PageDiscussion.js";
import { commandVisible, featureVisible } from "../shell/beta.js";
import { syncLabel } from "../shell/syncText.js";
import { Icon, type IconName } from "../icons.js";
import { PageTile } from "../components/PageTile.js";
import { pageTone } from "../home/pageTone.js";
import { TodoRing } from "../components/TodoRing.js";
import { NativeFieldsWaiting } from "../mobile/NativeFields.js";
import { NativeGone } from "../mobile/NativeGone.js";
import { useDatabaseName } from "../mobile/NativeName.js";
import { NativePage, pageDrawnNatively } from "../mobile/NativePage.js";
import { NativeBoard } from "../mobile/NativeBoard.js";
import { useNativePicks } from "../mobile/nativeForm.js";
import { nativeScreens } from "../mobile/nativeScreens.js";
import { hasPagesAround, pagesAround } from "../shell/sidebarModel.js";
import { IMPORTING, noteDeed, pageNotes, restoredText, type PageStanding } from "../mobile/pageNotes.js";
import { useIsPhone } from "../phone/usePhoneLayout.js";
import { hybridImport } from "../worker/notionHybridClient.js";
import { fromSwift, longDate, relative } from "../shell/format.js";
import { guestHome, guestKnownTitle, guestStillComing, guestMayEdit, guestNoticeParts, guestRole, isGuest, mayDeleteForever, noteGuestTitle } from "../shell/guest.js";
import { GuestGone } from "../shell/GuestEmpty.js";
import { MissingPage, useTextArriving } from "../shell/MissingPage.js";
import { restoreTargets } from "../shell/guestTrash.js";
import { linkOf } from "../shell/objects.js";
import { copyWithNote } from "../components/CopyNote.js";
import { routeToHash, type PaneHistory, type Route } from "../shell/router.js";
import { FIND_EVENT, type ShortcutAction } from "../shell/shortcuts.js";
import { slots } from "../slots.js";
import { editable, letThrough, stopTypedAhead, takeFreshPage, takeTypedAhead } from "../shell/freshPage.js";
import { typeLines } from "./typedRest.js";
import { trashPages } from "../shell/pageUndo.js";
import { LiveState, useShell, useTitle, useTitles } from "../shell/shellState.js";
import type { PageReplica, ShellState, StoreClient } from "../worker/client.js";
import type { HistoryRestoreResult } from "../worker/protocol.js";
import "./pageView.css";

// Nachgeladen: Die Liste zieht Agenten-Code mit, den die Beta nie laden darf (BSD-595, e2e/beta-build.spec.ts).
const FirstDays = backgroundPart("First days", () => import("../home/FirstDaysList.js").then((m) => m.FirstDays));

interface Props {
  splitMenu?: React.ReactNode;
  client: StoreClient;
  state: ShellState;
  pageID: string;
  /** Verlauf des Tabs, den diese Fläche zeigt (in der geteilten Ansicht hat jede Hälfte ihren eigenen). */
  history: PaneHistory;
  onOpenPage: (id: string) => void;
  onNavigate: (r: Route) => void;
  /** BSD-101: Sprungziel aus einem Block-Link. */
  focusBlock?: string | undefined;
}

const noop = () => () => undefined;
/** Alles läuft oder kommt gleich von selbst an: dazu steht nichts im Kopf. */
const QUIET_SYNC = new Set(["synced", "local", "syncing", "starting"]);

function useRevision(store: WorkspaceStore | undefined) {
  return useSyncExternalStore(store ? (fn) => store.observe(() => fn()) : noop, () => store?.revision ?? -1);
}

/** Höchstens so oft wird „Edited …“ neu gerechnet, solange sich die Seite ändert (die Anzeige ist minutengenau). */
const EDITED_REFRESH_MS = 1000;
const NOT_RESTORED = "This page could not be restored. Try again.";

/**
 * „Edited …“ der Seite. `lastEdited` läuft über den ganzen Teilbaum der Replik – bei einer Seite mit 2 000 Unterseiten
 * ~30 ms, und die Seite zeichnet bei jeder Taste neu. Deshalb höchstens einmal je Sekunde gerechnet; ändert sich die
 * Seite dazwischen, kommt der neue Stand spätestens eine Sekunde später (eigener Neuzeichen-Anstoß).
 */
function useLastEdited(store: WorkspaceStore | undefined, pageID: string, revision: number): number | undefined {
  const cache = useRef<{ store: WorkspaceStore; pageID: string; revision: number; at: number; value: number | undefined } | undefined>(undefined);
  const [, refresh] = useState(0);
  const c = cache.current;
  const now = performance.now();
  let value: number | undefined;
  let stale = false;
  if (!store) value = undefined;
  else if (c && c.store === store && c.pageID === pageID && (c.revision === revision || now - c.at < EDITED_REFRESH_MS)) {
    value = c.value;
    stale = c.revision !== revision;
  } else {
    value = lastEdited(store, pageID);
    cache.current = { store, pageID, revision, at: now, value };
  }
  const due = stale && c ? Math.max(0, EDITED_REFRESH_MS - (now - c.at)) : undefined;
  useEffect(() => {
    if (due === undefined) return;
    const t = setTimeout(() => refresh((n) => n + 1), due + 1);
    return () => clearTimeout(t);
  }, [due === undefined, revision]); // ein Anstoß je neuem Stand
  return value;
}

export const PageView = guarded("PageView", PageViewContent);
function PageViewContent({ splitMenu, client, state, pageID, history, onOpenPage, onNavigate, focusBlock }: Props) {
  const [replica, setReplica] = useState<PageReplica | undefined>();
  const [failed, setFailed] = useState<string | undefined>();
  const [attempt, setAttempt] = useState(0);
  const [exporting, setExporting] = useState(false);
  const [sharing, setSharing] = useState(false);
  useEffect(() => {
    let alive = true;
    let opened: PageReplica | undefined;
    client.openPage(pageID).then((r) => {
      if (alive) {
        opened = r;
        setReplica(r);
      } else r.close();
    }, (e: Error) => alive && setFailed(e.message));
    return () => {
      alive = false;
      opened?.close();
    };
  }, [client, pageID, attempt]);
  const revision = useRevision(replica?.store);
  const [menu, setMenu] = useState<{ top: number; right: number } | undefined>();
  const [job, setJob] = useState<Job>();
  const [assignment, setAssignment] = useState<string>();
  const assignTrigger = useRef<HTMLSpanElement>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [moving, setMoving] = useState(false);
  const [restored, setRestored] = useState<HistoryRestoreResult | undefined>();
  useSyncExternalStore(history.subscribe, () => `${history.canBack}${history.canForward}`);

  // BSD-206: Suchen in der Seite (⌘F, ⌘G / ⇧⌘G).
  const article = useRef<HTMLElement>(null);
  // Der Artikel kann später kommen (iOS zeichnet die Seite, bis „Edit button“ den Editor öffnet).
  const [articleNode, setArticleNode] = useState<HTMLElement | null>(null);
  const holdArticle = useCallback((el: HTMLElement | null) => { article.current = el; setArticleNode(el); }, []);
  const [boardFind, setBoardFind] = useState<BoardFind | undefined>();
  const [find, setFind] = useState<{ focus: number; step: { n: number; delta: 1 | -1 } } | undefined>();
  useEffect(() => {
    const on = (e: Event) => {
      // Zwei Seiten nebeneinander: nur die aktive Hälfte sucht.
      if (article.current?.closest(".panel[data-pane]:not([data-active])")) return;
      const a = (e as CustomEvent<ShortcutAction>).detail;
      e.preventDefault();
      drawEverything(); // gesucht wird im DOM: eine lange Seite, die eben aufgeht, muss dafür ganz dastehen
      // Sofort zeichnen: das Feld hat den Fokus, bevor die nächste Taste kommt.
      // BSD-421: ⌘F ein zweites Mal (Fokus im Suchfeld) schließt die Leiste wieder.
      const inBar = document.activeElement?.closest("[data-testid=find-bar]") != null;
      flushSync(() => setFind((f) => {
        if (a.kind === "find" && f && inBar) return undefined;
        if (a.kind === "findStep" && f) return { ...f, step: { n: f.step.n + 1, delta: a.delta } };
        return { focus: (f?.focus ?? 0) + 1, step: f?.step ?? { n: 0, delta: 1 } };
      }));
    };
    window.addEventListener(FIND_EVENT, on);
    return () => window.removeEventListener(FIND_EVENT, on);
  }, []);
  // Kommentare: das Fenster öffnet der Kopf, der Text (Stelle markieren, Knopf am Block) oder ⌘⇧M.
  const [talkRequest, setTalkRequest] = useState<TalkRequest>();
  const [talk, setTalk] = useState<PageTalk>();
  // Die Kommentare werden nach jedem neuen Stand des Workers gelesen. Sind es dieselben, bleibt es dasselbe Objekt:
  // sonst zeichnete der Editor jedes Mal alle Blöcke der Seite neu.
  const onTalk = useCallback((next: PageTalk) => setTalk((old) => (old && JSON.stringify(old) === JSON.stringify(next) ? old : next)), []);
  const [talkPlace, setTalkPlace] = useState<HTMLElement | null>(null);
  const onComment = useCallback((anchor: { blockID: string; quote: string; start: number }) => setTalkRequest({ anchor }), []);
  const onOpenComments = useCallback((threads: string[]) => setTalkRequest({ threads }), []);
  const talks = useRef(false);
  /** Steht der Wortlaut noch auf der Seite? Wo iOS sie zeichnet, sagt es der Speicher: Dort gibt es keinen Text zum Nachsehen. */
  const quoteGone = (anchor: { blockID: string; quote: string; start: number }) => !!store && !placeThreads(store, [{ ...anchor, id: "", count: 1 }], () => pageBlocks(store, pageID).map((b) => b.id)).length;
  const revealThread = (id: string) => {
    const block = article.current?.querySelector(`[data-comments~="${CSS.escape(id)}"]`)?.closest<HTMLElement>("[data-block-id]");
    return block ? () => {
      block.scrollIntoView({ block: "center" });
      block.classList.add("bx2-flash");
      setTimeout(() => block.classList.remove("bx2-flash"), 1600);
    } : undefined;
  };
  /** Welche Gespräche gerade im Text stehen. Der Editor zeichnet sie; ändert sich etwas daran, erfahren es die Kommentare. */
  const placed = useMemo(() => ({
    get: () => [...article.current?.querySelectorAll<HTMLElement>("[data-comments]") ?? []].map((el) => el.dataset.comments).join("|"),
    subscribe: (changed: () => void) => {
      if (!article.current) return () => undefined;
      const seen = new MutationObserver(changed);
      seen.observe(article.current, { subtree: true, childList: true, attributes: true, attributeFilter: ["data-comments"] });
      return () => seen.disconnect();
    },
  }), []);
  const jumpTo = (selector: string) => {
    const target = article.current?.querySelector<HTMLElement>(selector);
    if (!target || !target.getClientRects().length) return false;
    target.focus({ preventScroll: true });
    (target.closest(".task-activity-compose") ?? target).scrollIntoView({ block: "center" });
    return true;
  };
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const el = article.current;
      if (!el || e.defaultPrevented || e.isComposing || !(e.metaKey || e.ctrlKey) || e.getModifierState("AltGraph") ||
        (!document.activeElement?.contains(el) && !el.contains(document.activeElement)) ||
        el.closest("[data-phone], [inert], [aria-hidden=true], .panel[data-pane]:not([data-active])") ||
        document.activeElement?.closest("[role=dialog], [role=menu], [role=listbox]")) return;
      const links = e.altKey && !e.shiftKey && e.code === "KeyB" && (e.metaKey || e.key.toLowerCase() === "b");
      const comment = !e.altKey && e.shiftKey && e.code === "KeyM";
      if ((links && jumpTo(".backlinks button")) || (comment && jumpTo(".task-activity-compose textarea"))) e.preventDefault();
      else if (comment && talks.current) { e.preventDefault(); setTalkRequest("all"); }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);
  const findRoot = useRef(() => article.current).current;
  // Wie Notion: ↑ in der ersten Textzeile (oder Rücktaste in einer leeren ersten Zeile) geht in den Titel.
  useEffect(() => {
    const el = articleNode;
    if (!el) return;
    const on = (e: Event) => {
      const field = el.querySelector<HTMLTextAreaElement>(".title-input");
      if (!field) return;
      e.preventDefault();
      field.focus();
      field.setSelectionRange(field.value.length, field.value.length);
    };
    el.addEventListener("bx:leave-top", on);
    return () => el.removeEventListener("bx:leave-top", on);
  }, [articleNode]);

  // Wer diese Seite gerade auch offen hat (Echtzeit-Text)
  const [peers, setPeers] = useState<PagePeer[]>([]);
  const store = replica?.store;
  const page = store?.blocks.get(pageID);
  // Bei einem direkten Treffer enthält die Replik mitunter nur die Zeile.
  // Dasselbe Schema wie im Peek laden, ohne alle Geschwister zu öffnen.
  const parentID = page?.parent.startsWith("d:") ? page.parent.slice(2) : undefined;
  const parentDB = parentID ? store?.databases.get(parentID) : undefined;
  const Properties = slots.DatabaseView;
  const [schemaAttempt, setSchemaAttempt] = useState(0);
  const [schemaError, setSchemaError] = useState(false);
  useEffect(() => {
    if (!parentID || parentDB || !Properties) return;
    let live = true;
    setSchemaError(false);
    void client.relationTarget(pageID, parentID).then(found => {
      if (live && !found) setSchemaError(true);
    }, () => { if (live) setSchemaError(true); });
    return () => { live = false; };
  }, [client, pageID, parentID, parentDB, Properties, schemaAttempt]);
  const guest = isGuest();
  // Gast-Tab: verschwindet die offene Seite (der Besitzer hat sie gelöscht), bleibt ihr letzter Titel stehen.
  const liveTitle = useTitle(client, pageID);
  useEffect(() => { if (guest && page) noteGuestTitle(pageID, liveTitle ?? ""); }, [guest, page, pageID, liveTitle]);
  const goneTitle = guest && store && !page ? guestKnownTitle(pageID) : undefined;
  const title = liveTitle ?? goneTitle ?? "";
  const outline = state.outline;
  const storeLocked = useShell(client, (s) => s.status.state === "readonly");
  const trashed = page?.trashedAt !== undefined;
  // BSD-201: Seiten-Optionen (Icon, Schrift, Small text, Full width, Sperre) aus den Block-Props.
  const format = store && page ? pageFormat(store, pageID) : { font: "default" as const, smallText: false, fullWidth: false, locked: false };
  const icon = typeof page?.props?.icon === "string" && isDrawableIcon(page.props.icon) ? page.props.icon : undefined;
  const [iconPicker, setIconPicker] = useState(false);
  // BSD-201 Teil 2: Bild als Icon (Swift PageIcon.asset / .url) und Cover.
  const rawIcon = page?.props?.icon as { asset?: { id: string; name: string }; url?: string } | string | undefined;
  const iconImage = rawIcon && typeof rawIcon === "object" ? (rawIcon.asset ? { asset: rawIcon.asset } : rawIcon.url ? { url: rawIcon.url } : undefined) : undefined;
  const iconImageURL = useImageURL(iconImage);
  const [coverPicker, setCoverPicker] = useState(false);
  const iconFile = useRef<HTMLInputElement>(null);
  const storeReadOnly = trashed || storeLocked;
  // BSD-317: Seite aus dem Notion-Import, deren Inhalt noch nachgeladen wird – gesperrt, Öffnen zieht sie vor.
  const pendingImport = importPendingSource(page) !== undefined;
  useEffect(() => { if (pendingImport) hybridImport.prioritize(pageID); }, [pendingImport, pageID]);
  // BSD-235: Gast mit „Can view“/„Can comment“ liest nur (Elternseite aus der Seitenleiste, Zeilen über ihre Datenbank).
  const parentOf = (id: string) => {
    const viaOutline = outline?.nodes[id]?.parent;
    if (viaOutline) return viaOutline;
    const b = store?.blocks.get(id);
    if (b?.parent.startsWith("d:")) return store?.databases.get(b.parent.slice(2))?.blockID;
    return b?.parent.startsWith("b:") ? store?.containingPage(b.parent.slice(2)) : undefined;
  };
  const guestReadOnly = !guestMayEdit(pageID, parentOf);
  const readOnly = storeReadOnly || format.locked || pendingImport || guestReadOnly;
  // Gast-Tab: der Kopf sagt, wessen Seite das ist und was der Gast darf („Shared by Acme · Can edit“). Gibt es die
  // Seite bei ihm nicht mehr, darf er dort auch nichts: dann steht nur, von wem sie kam.
  const sharedNotice = guest ? guestNoticeParts(store && !page ? undefined : guestRole(pageID, parentOf)) : undefined;

  // Breadcrumb: Abschnitt und Elternseiten aus der Seitenleisten-Struktur.
  const crumbs: { id?: string; section?: string; label: string }[] = [];
  const node = outline?.nodes[pageID];
  // BSD-168: Datenbank-Zeilen fehlen in der Seitenleisten-Struktur – ihre Kette (Datenbankseite, Seiten darüber)
  // fragt die Seite beim Worker nach.
  const [rowChain, setRowChain] = useState<string[]>();
  const outsideOutline = outline !== undefined && !node;
  useEffect(() => {
    if (!outsideOutline) return setRowChain(undefined);
    let live = true;
    void client.command<string[]>({ op: "pageAncestors", id: pageID }).then((c) => { if (live) setRowChain(c); }, () => undefined);
    return () => { live = false; };
    // Nur eine Zeile hängt an allen Titeln (eine neue Elternzeile meldet sich so); jede andere Seite bleibt beim Sync still.
  }, [client, pageID, outsideOutline, outsideOutline && state.titles]);
  const nameOf = (id: string) => client.getState().titles.get(id) ?? "Untitled";
  if (!node && rowChain) for (const id of rowChain) crumbs.push({ id, label: nameOf(id) });
  if (node) {
    const chain: string[] = [];
    for (let p = node.parent, n = 0; p && n < 100; p = outline?.nodes[p]?.parent, n++) chain.unshift(p);
    const section = outline?.sections.find((s) => s.id === node.section);
    // Elija 22.11.2026 (wie auf der Website „Private / Projects“): der Abschnitt steht immer im Pfad, auch wenn es nur einen gibt.
    // Ein Gast sieht keinen Abschnitt des Besitzers („Private /“): sein Pfad beginnt bei der geteilten Seite.
    if (section && !guest) crumbs.push({ label: section.name, section: sectionKey(section.id) });
    for (const id of chain) crumbs.push({ id, label: nameOf(id) });
  }
  useTitles(client, crumbs.map((c) => c.id));

  const [crumbMenu, setCrumbMenu] = useState<CrumbMenuState | undefined>();
  const toggleCrumb = (e: MouseEvent<HTMLElement>, m: Omit<CrumbMenuState, "top" | "left">) => {
    const r = e.currentTarget.getBoundingClientRect();
    setCrumbMenu((open) => (open?.key === m.key ? undefined : { ...m, top: r.bottom + 4, left: r.left }));
  };
  useEffect(() => { setCrumbMenu(undefined); setJob(undefined); }, [pageID]);
  const titleWanted = useRef<Element | null | undefined>(undefined);
  const focusTitle = () => {
    const field = article.current?.querySelector<HTMLTextAreaElement>(".title-input");
    if (!field) return;
    // Lädt die Seite noch, ist das Feld gesperrt und nähme den Fokus nicht an: dann, sobald sie da ist.
    titleWanted.current = field.disabled ? document.activeElement : undefined;
    if (field.disabled) return;
    field.focus({ preventScroll: true });
    field.setSelectionRange(field.value.length, field.value.length);
    field.scrollIntoView({ block: "center" });
  };

  const favorite = outline?.favorites.includes(pageID) ?? false;
  const phone = useIsPhone();
  const chatOpen = useSyncExternalStore(subscribeChatPanel, isChatPanelOpen);
  const ai = useSyncExternalStore(aiSetting.subscribe, aiSetting.get);
  const isHome = useSyncExternalStore(startPage.subscribe, ai ? startPage.withAgents : startPage.get) === pageID;
  // BSD-255: eine Inline-Datenbank lässt sich per „Open as full page“ wie eine Datenbankseite öffnen.
  const dbID = page?.type === "databasePage" || page?.type === "databaseInline" ? page.props?.databaseID : undefined;
  const editedAt = useLastEdited(store, pageID, revision);
  const edited = store && page ? editedLabel(editedAt) : undefined;
  // Datumstexte sind teuer (~0,4 ms), und die Seite zeichnet bei jeder Taste.
  const created = useMemo(() => (page ? `Created ${longDate(fromSwift(page.createdAt))}` : undefined), [page?.createdAt]);

  const board = isBoardPage(page);
  const marked = useAskChat(pageID, client, board && ai), handwriting = useHandwriting(client);
  const mayAssign = !!page && !parentID && !guest && ai && state.ready, canAssign = mayAssign && !readOnly;
  // Schon offen bleibt das Formular auch im Schreibschutz stehen, sonst wäre der Text weg.
  const assigning = mayAssign && assignment === pageID;
  const closeAssignment = () => {
    setAssignment(undefined);
    requestAnimationFrame(() => assignTrigger.current?.querySelector("button")?.focus({ preventScroll: true }));
  };
  const assign = canAssign && !assigning ? <span ref={assignTrigger} className={board ? "board-assign" : "page-assign"}>
    {board ? <BasedIconButton label="Assign to agent…" tooltip="Assign a task from this board" icon={<Icon name="tasks" size={18} />} onClick={() => setAssignment(pageID)} />
      : <BasedButton label="Assign to agent…" variant="ghost" onClick={() => setAssignment(pageID)} />}
  </span> : null;
  // iPhone-App: Seiten zeichnet iOS. Kommentare und Auftrag liegen als Blatt darüber (mobile/NativePanel.tsx).
  // Was es nur im Editor des Webs gibt (einen Knopf einrichten), öffnet diese eine Seite dort, bis man sie verlässt.
  const [plain, setPlain] = useState<string>(), [aim, setAim] = useState<string>(), [around, setAround] = useState(false);
  useEffect(() => () => { setPlain(undefined); setAround(false); openButtonSetup(undefined); }, [pageID]);
  // Ein neues Ziel auf derselben Seite (Suche, Erwähnung) geht dem Knopf vor, zu dem „Edit button“ geführt hat.
  useEffect(() => () => setAim(undefined), [pageID, focusBlock]);
  // Neues Gerät: Die Seite steht schon in der Seitenleiste, ihr Text ist noch unterwegs.
  const arriving = useTextArriving(replica, !!store && page?.type === "page" && store.children("b:" + pageID).length === 0);
  const native = !arriving && nativeScreens() && !!store && !!page && phone && plain !== pageID && pageDrawnNatively(store, page, readOnly);
  // Der Stand von jetzt, nicht der beim Zeichnen: Danach entscheidet sich, ob ein Tipp in der iPhone-App noch gilt.
  const standing = (): PageStanding => {
    const now = store?.blocks.get(pageID);
    return { trashed: now?.trashedAt !== undefined, forever: mayDeleteForever(), locked: !!now && !!store && pageFormat(store, pageID).locked, mayUnlock: client.getState().status.state !== "readonly" && !guestReadOnly,
      importing: importPendingSource(now) !== undefined, shared: sharedNotice, ...(native && restored ? { restored: { copied: restored.copied } } : {}) };
  };
  // Genau die Wiederherstellung, nicht das Letzte, was seither irgendwo geschah.
  const undoRestore = () => {
    const step = restored?.step;
    setRestored(undefined);
    void (step ? client.command<boolean>({ op: "undoStep", step }) : Promise.resolve(false)).catch(() => false)
      .then((ok) => { if (!ok) client.showNotice("This page has changed since, so the restore stays. Version history still has the earlier version."); });
  };
  const onNote = async (note: string, pressed: string) => {
    const deed = noteDeed(standing(), note, pressed);
    if (deed === "restore") void restoreTargets(client, [pageID], outline?.trash ?? []).then((ids) => client.command({ op: "restore", ids })).catch(() => client.showNotice(NOT_RESTORED));
    else if (deed === "forever") {
      const yes = await systemUI()?.confirm({ title: "Delete this page forever?", message: "This can't be undone.", action: "Delete forever", danger: true }).catch(() => false);
      if (!yes || noteDeed(standing(), note, pressed) !== "forever") return;
      void client.command({ op: "deleteForever", ids: [pageID] });
      onNavigate({ name: "trash" });
    } else if (deed === "unlock" && store) setPageFormat(store, pageID, { locked: false });
    else if (deed === "undo") undoRestore();
    else if (deed === "dismiss") setRestored(undefined);
  };
  // Ein gesperrtes Board zeigt iOS auch, dort lässt es sich nur ansehen. Was nur das Web zeigen kann, meldet NativeBoard selbst.
  // „Pages around this one“ ist in der iPhone-App ein Blatt: Die Seitenleiste des Webs läge über dem Schirm und bekäme keinen Tipp.
  const hasNear = nativeScreens() && hasPagesAround(state.outline, pageID);
  const near = hasNear && around ? pagesAround(state.outline, pageID).map((s) => ({ title: s.title, choices: s.ids.map((id) => ({ id, label: state.titles.get(id) || "Untitled", symbol: state.outline?.nodes[id]?.kind === "database" ? "tablecells" : "doc.text", run: () => onOpenPage(id) })) })) : [];
  useNativePicks(around && near.length ? { id: "around", title: "Pages around this one", sections: near } : undefined, () => setAround(false));
  const nativeBoard = !arriving && nativeScreens() && phone && !!store && !!page && page.type === "page" && isBoardPage(page) && !trashed && !guest && !pendingImport && !restored && plain !== pageID;
  const discussed = featureVisible("sharing") && page?.type === "page" && !trashed && !board && !parentID;
  talks.current = discussed;
  const { rename, sheet: naming } = useDatabaseName({ client, pageID, title, may: !!dbID && phone && nativeScreens() && !!page && !readOnly });
  const loading = !store && !failed;
  useEffect(() => { titleWanted.current = undefined; }, [pageID]);
  useEffect(() => {
    if (loading || titleWanted.current === undefined) return;
    const was = titleWanted.current;
    titleWanted.current = undefined;
    if (document.activeElement === was) focusTitle(); // inzwischen woanders hin geklickt: dort bleiben
  }, [loading]);
  let body;
  if (failed) body = <><p className="t-desc" role="alert">Couldn't open this page: {failed} <BasedButton label="Try again" onClick={() => { setFailed(undefined); setAttempt((n) => n + 1); }} /></p>{phone && nativeScreens() ? <NativeGone pageID={pageID} title="Couldn’t open this page" text={failed} symbol="exclamationmark.triangle" action={{ label: "Try again", run: () => { setFailed(undefined); setAttempt((n) => n + 1); } }} /> : null}</>;
  else if (!store) body = <p className="t-desc page-opening" aria-busy="true">Opening…</p>;
  else if (!page && guest && guestStillComing(pageID, state.status.sync ?? state.status.state)) body = <p className="t-desc page-opening" aria-busy="true">Opening…</p>;
  else if (!page && guest) {
    // Der Besitzer hat die Seite gelöscht (oder aus dem geteilten Bereich genommen): sagen, was los ist, und den Weg
    // weiter zeigen. Kommt sie zurück, zeichnet dieselbe Ansicht sie wieder – ohne Neuladen.
    const home = guestHome();
    const homeThere = home !== undefined && home !== pageID && !!outline?.nodes[home];
    body = <GuestGone pageID={pageID} known={goneTitle !== undefined} home={homeThere ? { title: state.titles.get(home) ?? "", open: () => onOpenPage(home) } : undefined} />;
  }
  else if (!page) body = <MissingPage client={client} pageID={pageID} native={phone && nativeScreens()} />;
  else if (arriving) body = <MissingPage client={client} pageID={pageID} arriving native={phone && nativeScreens()} />;
  else if (nativeBoard) body = <NativeBoard key={pageID} handwriting={handwriting} store={store} pageID={pageID} title={title || "Untitled"} readOnly={readOnly} titles={state.titles} onOpenPage={(id) => onOpenPage(id)} onWeb={() => setPlain(pageID)} stepPage={(id, step) => client.command({ op: "boardPage", id, step })} />;
  else if (board) {
    // BSD-264: Board-Seite – die Fläche füllt das Panel (kein Seitenkopf; umbenennen über die Seitenleiste).
    // BSD-266: Dateien auf dem Board liegen im selben Dateispeicher wie Bilder im Editor (nur die Adresse im Record).
    const files = assets();
    body = <BoardView store={store} bindFind={setBoardFind} pageID={pageID} readOnly={readOnly} onOpenPage={(id) => onOpenPage(id)} pageTitles={state.titles} pickPage={pickPage} keepOpen={() => client.holdPage(pageID)} notify={(text) => void showMessage(text, { title: "Board" })} onAsk={marked?.onAskBoard} stepPage={(id, step) => client.command({ op: "boardPage", id, step })} handwriting={handwriting} onCopy={(text) => void copyWithNote(text, "Text copied.")}
      renderPage={(id, editable) => <EmbeddedPage client={client} pageID={id} editable={editable} onOpenPage={onOpenPage} />}
      {...(files ? { uploadFile: (f: File) => files.uploadFile(f), resolveFileUrl: (u: string, wanted?: () => boolean) => files.resolveFileUrl(u, wanted) } : {})} />;
  } else if (dbID) {
    const View = slots.DatabaseView;
    body = View
      ? <View store={store} blockID={pageID} databaseID={dbID} historyEntry={history.route} readOnly={readOnly} onOpenPage={onOpenPage} asPage
        native={{ page: pageID, title: title || "Untitled", icon: isEmojiIcon(icon) ? icon : undefined, notes: pageNotes(standing()), onNote: (note, pressed) => void onNote(note, pressed), onRename: rename }} />
      : <DatabasePlaceholder store={store} databaseID={dbID} title={title} />;
  } else {
    const Editor = slots.PageEditor;
    const Activity = page?.parent.startsWith("d:") ? slots.RowActivity : undefined;
    const RunBody = page?.parent === "d:" + WORKSPACE_RUNS_DATABASE_ID ? slots.RunBody : undefined;
    const text = Editor
          ? <Editor store={store} pageID={pageID} readOnly={readOnly} onOpenPage={onOpenPage} focusBlock={aim ?? focusBlock} onPeers={setPeers}
            {...(discussed ? { comments: talk?.threads, onOpenComments, ...(talk?.canComment ? { onComment } : {}) } : {})} />
          : <BlockView store={store} pageID={pageID} readOnly={readOnly} onOpenPage={onOpenPage} />;
    body = (
      <>
        {RunBody ? <RunBody rowID={pageID} readOnly={readOnly} onOpenPage={onOpenPage}>{text}</RunBody> : text}
        {Activity ? <Activity focusPost={focusBlock} key={pageID} rowID={pageID} readOnly={readOnly} /> : null}
      </>
    );
  }

  /** Nichts, was hier etwas ändert: Der Gast darf es nicht, oder die Daten sind gerade nur lesbar (Astra, 27.12.2026, E14-028). */
  const fixed = guestReadOnly || storeLocked;
  const pageMenu = (): PageMenuContent => ({
    onHistory: () => { setMenu(undefined); setHistoryOpen(true); },
    outline: store && page && !dbID && !board && !readOnly ? { hidden: isOutlineHidden(store, pageID), toggle: () => { setMenu(undefined); setOutlineHidden(store, pageID, !isOutlineHidden(store, pageID)); } } : undefined,
    options: store && page && !storeReadOnly && !guestReadOnly ? { format, isDatabase: dbID !== undefined || board, isBoard: board, set: (patch) => setPageFormat(store, pageID, patch),
      onHome: dbID !== undefined && store.databases.has(dbID) && dueRule(store.databases.get(dbID)!) ? page.props?.format?.hideOnHome !== true : undefined } : undefined,
    board: board && store && !readOnly ? { background: boardBackground(store, pageID), set: (bg) => setBoardBackground(store, pageID, bg) } : undefined,
    actions: page && !trashed ? {
      jobs: guest || readOnly || board ? [] : ["recall", "add_log"],
      run: setJob,
      assign: assign ? () => setAssignment(pageID) : undefined,
      copyLink: () => void copyWithNote(linkOf({ type: "page", id: pageID })),
      openWindow: phone ? undefined : () => void openPageWindow(routeToHash({ name: "page", id: pageID }), title),
      rename,
      // Die Kopie öffnen: von der Seite aus wäre sonst nicht zu sehen, dass etwas geschehen ist.
      duplicate: fixed ? undefined : () => void client.command<string[]>({ op: "duplicate", ids: [pageID] }).then(([copy]) => { if (copy) onNavigate({ name: "page", id: copy }); }),
      template: guest || storeReadOnly || !commandVisible("templates") ? undefined : () => onNavigate({ name: "templates", from: pageID }),
      move: fixed ? undefined : () => setMoving(true),
      favorite: guest || storeLocked ? undefined : { on: favorite, toggle: () => void client.command({ op: "favorite", ids: [pageID], on: !favorite }) },
      // Ein Eintrag einer Datenbank steht nicht in der Seitenleiste und kann deshalb nicht Home sein.
      home: guest || (outsideOutline && !isHome) ? undefined : { on: isHome, dashboard: ai, toggle: () => startPage.set(isHome ? undefined : pageID) },
      share: phone && !guest && featureVisible("sharing") ? () => setSharing(true) : undefined,
      tree: nativeScreens() ? (hasNear ? () => setAround(true) : undefined) : phone ? () => document.querySelector<HTMLElement>("[data-testid=sidebar-show]")?.click() : undefined,
      exportPage: () => setExporting(true),
      find: () => setFind((f) => ({ focus: (f?.focus ?? 0) + 1, step: f?.step ?? { n: 0, delta: 1 } })),
      stats: store && !dbID && !board ? pageTextStats(store, pageID) : undefined,
      board,
      trash: fixed ? undefined : () => { void trashPages(client, [pageID], pageID).then((gone) => { if (!gone) onOpenPage(pageID); }); onNavigate({ name: "home" }); },
      edited,
      created,
    } : undefined,
  });
  return (
    <>
      {native ? <NativePage key={pageID} client={client} store={store} page={page} title={title} readOnly={readOnly} notes={pageNotes(standing())} onNote={(note, pressed) => void onNote(note, pressed)} find={find?.focus} onOpenPage={onOpenPage} onWeb={(id) => { openButtonSetup(id); setAim(id); setPlain(pageID); }} /> : null}
      {native && parentID && Properties ? parentDB
        ? <Properties key={"native-" + pageID} drawn rowID={pageID} databaseID={parentDB.id} blockID={parentDB.blockID} store={store} readOnly={readOnly} onOpenPage={onOpenPage} />
        : <NativeFieldsWaiting rowID={pageID} failed={schemaError} onRetry={() => setSchemaAttempt((n) => n + 1)} /> : null}
      {native && parentID && slots.RowActivity ? <slots.RowActivity key={"native-below-" + pageID} drawn focusPost={focusBlock} rowID={pageID} readOnly={readOnly} /> : null}
      <BasedPageHeader className="topbar page-topbar t-desc" title={title || "Untitled"}
        current={<a href={"#" + routeToHash({ name: "page", id: pageID })} className="crumb-destination" onClick={e => {
          e.preventDefault();
          if (board || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) onOpenPage(pageID);
          else focusTitle();
        }}>{title || "Untitled"}</a>}
        history={<HistoryButtons history={history} />} path={<>
          {/* BSD-301: tiefe Seiten – erster und die zwei letzten Vorfahren, dazwischen „…“ (wie Notion); jeder Teil
              kürzt mit „…“, der volle Name steht im Tooltip. Ein Klick klappt die Seite mit ihren Unterseiten auf
              (wie Notion), „…“ die ausgelassenen Vorfahren. */}
          {(crumbs.length > 3 ? [crumbs[0]!, { label: "…", hidden: crumbs.slice(1, -2) }, ...crumbs.slice(-2)] : crumbs).map((c, i) => (
            <span key={i} className="crumb" data-tight={crumbs.filter((x) => x.id).length > 2 ? "" : undefined}>
              {"hidden" in c ? (
                <button type="button" className="crumb-link crumb-more" aria-label="Show hidden pages" title={c.hidden.map((h) => h.label).join(" / ")} data-menu-trigger="" aria-haspopup="menu"
                  aria-expanded={crumbMenu?.key === "more"} onClick={(e) => toggleCrumb(e, { key: "more", pages: c.hidden.flatMap((h) => (h.id ? [h.id] : [])) })}>…</button>
              ) : (
                <button type="button" className={c.id ? "crumb-link" : "crumb-link crumb-text"} aria-label={c.label} data-tip={c.label}
                  data-menu-trigger="" aria-haspopup="menu" aria-expanded={crumbMenu?.key === (c.id ?? c.section)}
                  onKeyDown={e => { if (c.id && e.key === "Enter" && e.shiftKey) { e.preventDefault(); onOpenPage(c.id); } }}
                  aria-keyshortcuts={c.id ? "Shift+Enter" : undefined} onClick={e => {
                    const key = c.id ?? c.section!;
                    toggleCrumb(e, { key, ...(c.id ? { self: c.id } : {}), pages: outline?.children[key] ?? [] });
                  }}>
                  {c.id ? <CrumbIcon node={outline?.nodes[c.id]} /> : null}<span className="crumb-label">{c.label}</span>
                </button>
              )}
              <span aria-hidden="true">/</span>
            </span>
          ))}
        </>}>
        <LiveState client={client}>{({ status, status: { state: sync } }) =>
          // Gespeichert ist der Normalfall und bleibt still. Wann zuletzt, steht im Menü der Seite.
          <span className="spacer" data-testid="page-edited" title={sharedNotice && sync === "memory" ? "Edits go directly to the owner’s server. Nothing is stored on this device." : undefined}>{QUIET_SYNC.has(sync) ? null : sharedNotice && sync === "memory" ? <span className="guest-notice" data-testid="guest-notice">{sharedNotice.may ? <><span className="guest-from">{sharedNotice.from} · </span>{sharedNotice.may}</> : sharedNotice.from}</span> : syncLabel(status)}</span>}</LiveState>
        {/* Eigene Gruppe: am Telefon eine Kapsel rechts oben (phone/console.css), am Rechner einfach die Knöpfe. */}
        {/* Am Telefon ist im Kopf kein Platz dafür; die Schreibmarken im Text zeigen es auch dort. */}
        {phone ? null : <BasedPresence peers={peers} />}
        <span className="page-tools">
        {board ? assign : null}
        {page && !trashed ? (
          <>
            {discussed && <PageDiscussion key={pageID} pageID={pageID} client={client} place={talkPlace} text={{ ...(native || nativeBoard ? { gone: quoteGone } : {}), request: talkRequest, onRequest: setTalkRequest, onTalk, reveal: revealThread, placed }} />}
            {/* BSD-402: Gäste teilen nicht weiter und haben keine Favoriten. */}
            {guest ? null : (
              <>
                <BasedIconButton testID="page-favorite" label={favorite ? "Remove from Favorites" : "Add to Favorites"} tooltip="Favorite" pressed={favorite} icon={<Icon name="star" size={18} filled={favorite} />}
                  onClick={() => void client.command({ op: "favorite", ids: [pageID], on: !favorite })} />
                {/* BSD-460: Teilen ist nicht in der Beta (Beta-Gate). */}
                {featureVisible("sharing") && !phone ? <ShareButton pageID={pageID} title={title} onNavigate={onNavigate} /> : null}
              </>
            )}
            {/* BSD-168: AI-Knopf wie Swift NotionChrome – öffnet/schließt das Chat-Panel (⌘J), aktiv solange es offen ist. */}
            {ai ? (
              phone ? <BasedIconButton label="Ask about this page" testID="topbar-ai" icon={<Icon name="chat" size={18} />} onClick={() => openPhoneAsk()} />
                : <BasedIconButton label="AI chat" tooltip="AI chat (⌘J)" pressed={chatOpen} testID="topbar-ai" icon={<Icon name="chat" size={18} filled={chatOpen} />} onClick={toggleChatPanel} />
            ) : null}
          </>
        ) : null}
        {/* Geteilte Ansicht direkt vor „More“, wie im Kopf jedes Bereichs (22.12.2026). Eine Stelle, ob die Seite schon
            geladen ist oder nicht: sonst wird der Knopf beim Laden neu gebaut und ein gerade geöffnetes Menü geht zu. */}
        {splitMenu ? <span className="page-split">{splitMenu}</span> : null}
        {page && !trashed ? (
          <>
            {/* 22. 11. 2026 (wie basednotes.app): Export und Papierkorb stehen nur noch im •••-Menü. */}
            {dbID && phone ? <BasedIconButton label="New row" testID="phone-new-row" icon={<Icon name="plus" size={24} />}
              onClick={() => document.querySelector<HTMLButtonElement>(".panel .dbui-split > .dbui-chip.primary")?.click()} /> : null}
            <SystemMenuSource entries={() => pageMenuEntries(pageMenu())}><BasedIconButton label="Page menu" tooltip="More" menu={{ expanded: menu !== undefined }} icon={<Icon name="more" size={18} />} onClick={(el) => {
              const r = el.getBoundingClientRect();
              setMenu(menu ? undefined : { top: r.bottom + 4, right: window.innerWidth - r.right });
            }} /></SystemMenuSource>
          </>
        ) : null}
        </span>
      </BasedPageHeader>
      {assigning ? <PageAssignment key={pageID} client={client} pageID={pageID} snap={state.agents}
        kind={board ? "whiteboard" : dbID ? "database" : "page"} close={closeAssignment} onNavigate={onNavigate} /> : null}
      {crumbMenu && outline ? <CrumbMenu menu={crumbMenu} outline={outline} titles={state.titles} current={pageID} onClose={() => setCrumbMenu(undefined)} onOpen={(id) => { setCrumbMenu(undefined); if (id === pageID && !board) focusTitle(); else onOpenPage(id); }} /> : null}
      {menu ? (
        <PageMenu pos={menu} onClose={() => setMenu(undefined)} {...pageMenu()} />
      ) : null}
      {sharing ? <SharePanel pageID={pageID} title={title} onNavigate={onNavigate} onClose={() => setSharing(false)} /> : null}
      {job && page && !guest && !readOnly ? <WorkspaceAction key={pageID} job={job} id={pageID} client={client} close={() => setJob(undefined)} onNavigate={onNavigate} /> : null}
      {moving && outline && !fixed ? (
        <MoveDialog client={client} state={state} ids={[pageID]} onClose={() => setMoving(false)} />
      ) : null}
      {historyOpen ? (
        <VersionHistory client={client} pageID={pageID} current={store} onClose={() => setHistoryOpen(false)} onRestored={(r) => {
          setHistoryOpen(false);
          setRestored(r);
        }} />
      ) : null}
      {restored && !native ? (
        <div className="vh-toast" role="status" data-testid="restored-banner">
          <span>{restoredText(restored.copied)}</span>
          <button type="button" className="btn" onClick={undoRestore}>Undo</button>
          <button type="button" className="btn ghost" onClick={() => setRestored(undefined)}>Dismiss</button>
        </div>
      ) : null}
      {trashed ? (
        <TrashedBanner key={pageID} client={client} pageID={pageID} trash={outline?.trash ?? []} onDeleted={() => onNavigate({ name: "trash" })} />
      ) : null}
      {find && !native ? <FindBar root={findRoot} focusSignal={find.focus} step={find.step} board={board ? boardFind : undefined} onClose={() => setFind(undefined)} /> : null}
      {/* Kommentare stehen neben dem Text, bei wenig Platz darüber (components/pageDiscussion.css). */}
      {discussed && talkRequest && page && !trashed ? <aside className="page-talk" aria-label="Page comments" ref={setTalkPlace} /> : null}
      {board ? <div className="page-board" data-testid="page-content">{body}</div> : native ? null : (
      <article ref={holdArticle} className={dbID ? "page page-database" : "page"} onMouseDown={(e) => {
        // Wie Notion: Klick in die leere Fläche unter dem Inhalt setzt die Schreibmarke ans Ende (neue Zeile, wenn
        // die letzte nicht leer ist).
        if (e.button !== 0 || readOnly || dbID) return;
        const t = e.target as Element;
        const bodyEl = e.currentTarget.querySelector(".page-body");
        // Menüs des Editors sind Portale: ihre Klicks kommen in React hier an, liegen im DOM aber außerhalb der Seite.
        if (!bodyEl || !e.currentTarget.contains(t) || t.closest(".bx2-editor, button, input, textarea, select, a, [role=menu], [role=dialog], [role=listbox]")) return;
        if (e.clientY > bodyEl.getBoundingClientRect().bottom && intoBody(e.currentTarget, { at: "end" })) e.preventDefault();
      }} data-font={format.font} data-small-text={format.smallText ? "" : undefined}
        data-full-width={format.fullWidth ? "" : undefined} data-locked={format.locked ? "" : undefined}>
        {store && page && page.props?.cover ? <PageCoverBand store={store} pageID={pageID} readOnly={readOnly} position={typeof page.props?.format?.coverPosition === "number" ? page.props.format.coverPosition : 0.5} /> : null}
        <div className="page-grid">
          {isHome && !ai && !phone && !dbID && firstDaysOn() ? <FirstDays client={client} state={state} ai={false} onOpenPage={onOpenPage} onNavigate={onNavigate} /> : null}
          <div className="page-head" data-object={"page:" + pageID}>
            {/* Solange die Seite lädt, hält eine leere Zeile den Platz frei – sonst springt der Titel beim Öffnen.
                Beim Gast auch, wenn er nur lesen darf: sein Titel steht dann dort, wo er mit „Can edit“ steht, statt
                dicht unter der Kopfzeile, und springt nicht, wenn der Besitzer die Rolle ändert. */}
            {(loading && !storeLocked) || (guest && store && (!page || (readOnly && !icon && !iconImage))) ? <div className="page-icon-row" aria-hidden="true" /> : null}
            {icon || iconImage || (!readOnly && page) ? (
              <div className="page-icon-row">
                {icon ? (
                  <button type="button" className="page-icon" aria-label="Page icon" aria-haspopup="dialog" disabled={readOnly} onClick={() => setIconPicker((o) => !o)}><IconView icon={icon} fallback={null} /></button>
                ) : iconImage ? (
                  <button type="button" className="page-icon" aria-label="Page icon" aria-haspopup="dialog" disabled={readOnly} onClick={() => setIconPicker((o) => !o)}>
                    {iconImageURL ? <img className="page-icon-img" src={iconImageURL} alt="" data-testid="page-icon-image" /> : null}
                  </button>
                ) : (
                  <button type="button" className="page-sign" data-tone={pageTone(pageID)} data-theme="light" aria-label="Add icon" title="Add icon" onClick={() => setIconPicker(true)}><PageTile database={!!page?.props?.databaseID} /></button>
                )}
                {!readOnly && page && !page.props?.cover ? <button type="button" className="page-add-icon btn ghost" onClick={() => setCoverPicker((o) => !o)}>Add cover</button> : null}
                {assign}
                {page && !dbID ? <span className="page-links-jump"><BasedButton variant="ghost" label="Backlinks" keys="Mod+Alt+B" onClick={() => jumpTo(".backlinks button")} /></span> : null}
                {parentID && !readOnly && <span className="page-comment-jump"><BasedButton variant="ghost" label="Comment" keys="Mod+Shift+M" onClick={() => jumpTo(".task-activity-compose textarea")} /></span>}
                {iconPicker && !readOnly ? (
                  <>
                    <button type="button" className="btn ghost" onClick={() => iconFile.current?.click()}>Upload image</button>
                    <input ref={iconFile} type="file" accept="image/*" hidden data-testid="icon-file" onChange={async (e) => {
                      const input = e.currentTarget, f = input.files?.[0];
                      try { if (f && store && await uploadPageIcon(store, pageID, f)) setIconPicker(false); }
                      catch { client.showNotice("Couldn’t save this image. Try again."); }
                      finally { input.value = ""; }
                    }} />
                  </>
                ) : null}
                {iconPicker && store ? (
                  <EmojiPicker className="page-icon-picker" current={icon} onClose={() => setIconPicker(false)}
                    onPick={(e) => { setPageIcon(store, pageID, e); setIconPicker(false); }} />
                ) : null}
                {coverPicker && store ? <CoverPicker store={store} pageID={pageID} hasCover={false} onClose={() => setCoverPicker(false)} /> : null}
              </div>
            ) : null}
            {pendingImport ? (
              <div className="page-locked t-desc" role="status" data-testid="import-pending">
                <Icon name="history" size={14} /> {IMPORTING}
              </div>
            ) : null}
            {format.locked ? (
              <div className="page-locked t-desc" role="status">
                <Icon name="lock" size={14} /> Locked
                {!storeReadOnly && !guestReadOnly && store ? <button type="button" className="btn ghost" onClick={() => setPageFormat(store, pageID, { locked: false })}>Unlock</button> : null}
              </div>
            ) : null}
            <BasedDetailPanel title={<PhoneTitle ring={phone && store && !dbID ? <TodoRing store={store} pageID={pageID} /> : null} on={phone}>
              <TitleField key={pageID} loading={loading} id={pageID} title={title} readOnly={readOnly || !page} {...(store && !dbID && !board ? { onBody: (text: string) => { blockCommands.insertBlock(store, { inside: pageID, at: "start" }, "text", { text }); } } : {})} onRename={(t, expectedTitle) => client.command<boolean>({ op: "rename", id: pageID, title: t, expectedTitle })} />
            </PhoneTitle>} fields={parentID && Properties && store && (
              parentDB ? <Properties key={"properties-" + pageID} rowID={pageID} databaseID={parentDB.id} blockID={parentDB.blockID}
                store={store} readOnly={readOnly} onOpenPage={onOpenPage} />
                : <p role="status" className="t-desc">{schemaError ? <>Properties unavailable. <BasedButton label="Try again" onClick={() => setSchemaAttempt(n => n + 1)} /></> : "Loading properties…"}</p>
            )} />
            <LiveState client={client}>{({ agents }) => <VoiceStatus data={voiceReceipt(agents, pageID)} onOpen={onOpenPage} />}</LiveState>
          </div>
          <div className="page-body" data-testid="page-content">{body}</div>
        </div>
      </article>
      )}
      {naming}
      {exporting ? <ExportDialog client={client} pageID={pageID} onClose={() => setExporting(false)} /> : null}
    </>
  );
}

/** Eine Seite im Papierkorb. Wie dort (BSD-505) fragt „Delete forever“ an Ort und Stelle nach: ein Klick löscht nichts. */
export function TrashedBanner({ client, pageID, trash, onDeleted }: { client: StoreClient; pageID: string; trash: readonly { id: string }[]; onDeleted: () => void }) {
  const [asking, setAsking] = useState(false);
  const [deleting, setDeleting] = useState(false);
  // Erst die Antwort, dann der Papierkorb: Scheitert es, bleibt die Seite mit der Frage stehen (Astra, E14-029).
  const remove = async () => {
    if (deleting) return;
    setDeleting(true);
    try { await client.command({ op: "deleteForever", ids: [pageID], trashedOnly: true }); }
    catch { client.showNotice("Couldn’t delete this page. Try again."); setDeleting(false); return; }
    onDeleted();
  };
  return (
    <div className="trash-banner" role="status">
      <span>This page is in the Trash.</span>
      {asking ? (
        <BasedAsk label="Delete forever" ariaLabel="Delete this page forever" onCancel={() => { if (!deleting) setAsking(false); }} onConfirm={() => void remove()} />
      ) : (
        <>
          <BasedButton label="Restore" onClick={() => void restoreTargets(client, [pageID], trash).then((ids) => client.command({ op: "restore", ids })).catch(() => client.showNotice(NOT_RESTORED))} />
          {mayDeleteForever() ? <BasedButton label="Delete forever" variant="ghost" onClick={() => setAsking(true)} /> : null}
        </>
      )}
    </div>
  );
}

/** Menü der Kopfzeile: Fokus auf den ersten Eintrag, ↑/↓ wandern, Escape und Klick daneben schließen. */
function useMenuKeys(ref: RefObject<HTMLDivElement | null>, onClose: () => void) {
  const close = useRef(onClose);
  useLayoutEffect(() => { close.current = onClose; }, [onClose]);
  useLayoutEffect(() => {
    const trigger = document.activeElement;
    ref.current?.querySelector<HTMLButtonElement>("[role=menuitem]")?.focus({ preventScroll: true });
    const down = (e: globalThis.MouseEvent) => {
      const t = e.target as Element;
      if (!ref.current?.contains(t) && !t.closest?.("[data-menu-trigger]")) close.current();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        close.current();
        if (trigger instanceof HTMLElement) trigger.focus({ preventScroll: true });
      }
      // BSD-238: ↑/↓ zwischen den Einträgen.
      else if ((e.key === "ArrowDown" || e.key === "ArrowUp") && ref.current?.contains(document.activeElement)) {
        const items = [...ref.current.querySelectorAll<HTMLElement>("[role^=menuitem]")];
        const i = items.indexOf(document.activeElement as HTMLElement);
        items[(i + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length]?.focus();
        e.preventDefault();
      }
    };
    window.addEventListener("mousedown", down);
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("mousedown", down);
      window.removeEventListener("keydown", key);
    };
  }, [ref]);
}

/** Aufgeklappter Breadcrumb-Teil: die Seite selbst (`self`) und darunter ihre Unterseiten bzw. die ausgelassenen Vorfahren. */
interface CrumbMenuState { key: string; self?: string; pages: readonly string[]; top: number; left: number }

/** So viele Unterseiten zeigt das Breadcrumb-Menü sofort; der Rest hinter „N more“. */
const CRUMB_MENU_FIRST = 5;

function CrumbIcon({ node }: { node: Outline["nodes"][string] | undefined }) {
  return <span className="crumb-icon" aria-hidden="true"><IconView icon={node?.icon} fallback={<PageTile database={node?.kind === "database"} />} /></span>;
}

function CrumbMenu({ menu, outline, titles, current, onClose, onOpen }: { menu: CrumbMenuState; outline: Outline; titles: ReadonlyMap<string, string>; current: string; onClose: () => void; onOpen: (id: string) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useMenuKeys(ref, onClose);
  const [all, setAll] = useState(false);
  useLayoutEffect(() => {
    if (all) ref.current?.querySelectorAll<HTMLElement>("[role=menuitem]")[(menu.self ? 1 : 0) + CRUMB_MENU_FIRST]?.focus();
  }, [all, menu.self]);
  const shown = all ? menu.pages : menu.pages.slice(0, CRUMB_MENU_FIRST);
  const rest = menu.pages.length - shown.length;
  const row = (id: string, self: boolean) => (
    <button key={id} type="button" role="menuitem" className="menu-item crumb-menu-item" aria-current={id === current ? "page" : undefined} data-self={self ? "" : undefined} title={titles.get(id) ?? "Untitled"} onClick={() => onOpen(id)}>
      <CrumbIcon node={outline.nodes[id]} /><span className="crumb-menu-title">{titles.get(id) ?? "Untitled"}</span>
      <span aria-hidden="true" className="page-crumb-key"><BasedKeys keys="Enter" /></span>
    </button>
  );
  return (
    <div ref={ref} role="menu" aria-label="Pages" className="menu crumb-menu" data-testid="crumb-menu" style={{ top: menu.top, left: menu.left }}>
      {!menu.self && !shown.length ? <p className="menu-foot t-meta">No pages here yet.</p> : null}
      {menu.self ? row(menu.self, true) : null}
      {menu.self && shown.length ? <div className="menu-sep" role="separator" /> : null}
      {shown.map((id) => row(id, false))}
      {rest > 0 ? <button type="button" role="menuitem" className="menu-item crumb-menu-more" onClick={() => setAll(true)}>{rest} more</button> : null}
    </div>
  );
}

/** Seitenmenü (⋯) in der Kopfzeile. */
interface PageOptionsMenu {
  format: ReturnType<typeof pageFormat>; isDatabase: boolean; isBoard?: boolean; set: (patch: PageFormatPatch) => void;
  /** Datenbank mit Datum und Status oder Checkbox: ob ihre fälligen Zeilen auf Home stehen (24.12.2026). */
  onHome?: boolean | undefined;
}
/** Board-Einstellungen im •••-Menü (Elija 17.11.: Untergrund gehört hierher, mit Vorschau). */
interface BoardMenuOptions { background: BoardBackground; set: (bg: BoardBackground) => void }

/** Eintrag mit Häkchen im •••-Menü der Seite (Small text, Full width, Show on Home, Lock page). */
function CheckItem({ icon, label, checked, onClick }: { icon: IconName; label: string; checked: boolean; onClick: () => void }) {
  return (
    <button type="button" role="menuitemcheckbox" aria-checked={checked} className="menu-item" onClick={onClick}>
      <Icon name={icon} size={18} />{label}{checked ? <span className="menu-check" aria-hidden="true">✓</span> : null}
    </button>
  );
}

const FONTS: readonly { id: PageFont; label: string }[] = [{ id: "default", label: "Default" }, { id: "serif", label: "Serif" }, { id: "mono", label: "Mono" }];

/** BSD-204: Seitenaktionen im •••-Menü (wie Notion): Link kopieren, Duplizieren, Verschieben, Favorit, Export, Papierkorb. */
interface PageActions {
  jobs: Job[];
  run: (job: Job) => void;
  /** Auch hier, weil der Knopf über dem Titel nur beim Überfahren erscheint und am Handy fehlt (22.12.2026). */
  assign?: (() => void) | undefined;
  copyLink: () => void;
  /** Fehlt am Telefon: dort gibt es ein Fenster. */
  openWindow?: (() => void) | undefined;
  /** BSD-402: ohne Schreibrecht (Gast mit Nur-Lesen-Link) fehlen Duplizieren, Verschieben und Papierkorb. */
  duplicate?: (() => void) | undefined;
  /** Nur in der App und nur für Datenbanken: Dort zeigt der Kopf kein Feld für den Namen (#682). */
  rename?: (() => void) | undefined;
  /** Seite als Vorlage behalten; nicht für Gäste. */
  template?: (() => void) | undefined;
  move?: (() => void) | undefined;
  /** BSD-402: Gäste haben keine Favoriten (der Gast-Arbeitsbereich lebt nur im Speicher). */
  favorite?: { on: boolean; toggle: () => void } | undefined;
  /** Elija 24.12.2026: Home dort wählen, wo die Seite offen ist – dieselben Worte wie im Rechtsklick der Seitenleiste. */
  home?: { on: boolean; dashboard: boolean; toggle: () => void } | undefined;
  /** Nur am Telefon: dort stehen „Share“ und der Seitenbaum im Menü statt im Kopf. */
  share?: (() => void) | undefined;
  tree?: (() => void) | undefined;
  exportPage: () => void;
  find: () => void;
  /** Board-Seite: kein „Find in page“, keine Wortzahl (Menüs je Seitentyp, Elija 17.11.). */
  board?: boolean;
  /** Wortzahl (nur Seiten mit Text). */
  stats?: { words: number; characters: number } | undefined;
  trash?: (() => void) | undefined;
  /** „Edited …“ als Fußzeile. */
  edited?: string | undefined;
  created?: string | undefined;
}

/** Letzte Änderung an der Seite oder ihrem Inhalt (Swift-Zeit), `undefined` ohne Zeitstempel. */
function lastEdited(store: WorkspaceStore, pageID: string): number | undefined {
  let t = store.blocks.get(pageID)?.updatedAt;
  for (const id of subtree(store, pageID, false)) {
    const u = store.blocks.get(id)?.updatedAt;
    if (u !== undefined && (t === undefined || u > t)) t = u;
  }
  return t;
}

/** „Edited just now“, „Edited 5 min ago“, „Edited yesterday“, „Edited 3 Nov“. */
export function editedLabel(t: number | undefined, now = new Date()): string | undefined {
  if (t === undefined || !(t > 0)) return undefined;
  const r = relative(fromSwift(t), now);
  if (r === "just now") return "Edited just now";
  if (r === "Yesterday") return "Edited yesterday";
  if (/^\d+ (min|h)$/.test(r)) return `Edited ${r} ago`;
  return `Edited ${r}`;
}

const count = (n: number, unit: string) => `${n.toLocaleString("en-US")} ${unit}${n === 1 ? "" : "s"}`;

/** Reihe von Wahlknöpfen mit kleiner Vorschau im •••-Menü (Schrift, Untergrund eines Boards). */
function ChoiceRow({ label, items, checked, onPick, className }: {
  label: string; items: readonly { id: string; label: string; sample: React.ReactNode; attrs?: Record<string, string> }[];
  checked: string; onPick: (id: string) => void; className?: string;
}) {
  return (
    <div className={"page-font-row" + (className ? " " + className : "")} role="group" aria-label={label}>
      {items.map((it) => (
        <button key={it.id} type="button" role="menuitemradio" aria-checked={checked === it.id} className="page-font" {...it.attrs} onClick={() => onPick(it.id)}>
          {it.sample}{it.label}
        </button>
      ))}
    </div>
  );
}

interface PageMenuContent {
  onHistory: () => void;
  outline?: { hidden: boolean; toggle: () => void } | undefined;
  options?: PageOptionsMenu | undefined;
  actions?: PageActions | undefined;
  board?: BoardMenuOptions | undefined;
}

/** Was man mit der Seite tun kann, in der Reihenfolge des Menüs. */
function pageCommands(actions: PageActions | undefined) {
  const commands: { label: string; icon: IconName; run: () => void; keys?: string }[] = [];
  if (actions) {
    // Am Telefon steht „Share“ hier statt im Kopf, und die Seiten rundherum gibt es nur auf Wunsch.
    if (actions.share) commands.push({ label: "Share…", icon: "teamspace", run: actions.share });
    if (actions.tree) commands.push({ label: "Pages around this one", icon: "sidebar", run: actions.tree });
    commands.push({ label: "Copy link", icon: "link", run: actions.copyLink, ...(hasAddressBar() ? {} : { keys: "Mod+L" }) });
    if (actions.openWindow) commands.push({ label: "Open in new window", icon: "expand", run: actions.openWindow });
    if (!actions.board) commands.push({ label: "Find in page", icon: "search", run: actions.find, keys: "Mod+F" });
    if (actions.assign) commands.push({ label: "Assign to agent…", icon: "agent", run: actions.assign });
    if (actions.jobs.includes("recall")) commands.push({ label: jobs.recall + "…", icon: "search", run: () => actions.run("recall") });
    if (actions.rename) commands.push({ label: "Rename…", icon: "edit", run: actions.rename });
    if (actions.duplicate) commands.push({ label: "Duplicate", icon: "duplicate", run: actions.duplicate });
    if (actions.template) commands.push({ label: "Save as template…", icon: "template", run: actions.template });
    if (actions.move) commands.push({ label: "Move to…", icon: "move", run: actions.move });
    if (actions.favorite) commands.push({ label: actions.favorite.on ? "Remove from Favorites" : "Add to Favorites", icon: "star", run: actions.favorite.toggle });
    if (actions.home) commands.push({ label: actions.home.on ? (actions.home.dashboard ? `Use ${TODAY_NAME} as Home` : "Remove as Home") : "Set as Home", icon: "home", run: actions.home.toggle });
    for (const job of actions.jobs) {
      if (job === "recall") continue;
      commands.push({ label: jobs[job] + "…", icon: "history", run: () => actions.run(job) });
    }
    commands.push({ label: "Export…", icon: "export", run: actions.exportPage });
  }
  return commands;
}

/** Dasselbe Menü für die iPhone-App: dort öffnet es iOS (mobile/nativeBars.ts). */
export function pageMenuEntries({ onHistory, outline, options, actions, board }: PageMenuContent): MenuEntry[] {
  const { format, set } = options ?? {};
  const foot = [actions?.stats ? count(actions.stats.words, "word") : "", actions?.edited ?? "", actions?.created ?? ""].filter(Boolean).join(" · ");
  return [
    ...pageCommands(actions).map(({ label, icon, run }) => ({ label, icon, run })),
    { separator: true },
    { label: "Version history", icon: "restore", run: onHistory },
    ...(outline ? [{ label: outline.hidden ? "Show outline" : "Hide outline", icon: "outline", run: outline.toggle }] : []),
    ...(board ? [{ heading: "Background" }, ...BOARD_BACKGROUNDS.map((b) => ({ label: b.label, checked: board.background === b.id, run: () => board.set(b.id) }))] : []),
    ...(options && !options.isDatabase ? [{ heading: "Font" }, ...FONTS.map((f) => ({ label: f.label, checked: format!.font === f.id, run: () => set!({ font: f.id }) }))] : []),
    { separator: true },
    ...(options && !options.isDatabase ? [{ label: "Small text", icon: "textSize", checked: format!.smallText, run: () => set!({ smallText: !format!.smallText }) }] : []),
    ...(options && !options.isBoard ? [{ label: "Full width", icon: "width", checked: format!.fullWidth, run: () => set!({ fullWidth: !format!.fullWidth }) }] : []),
    ...(options?.onHome !== undefined ? [{ label: "Show on Home", icon: "home", checked: options.onHome, run: () => set!({ hideOnHome: options.onHome }) }] : []),
    ...(options ? [{ label: "Lock page", icon: "lock", checked: format!.locked, run: () => set!({ locked: !format!.locked }) }] : []),
    ...(foot ? [{ heading: foot }] : [{ separator: true as const }]),
    ...(actions?.trash ? [{ label: "Move to Trash", icon: "trash", danger: true, run: actions.trash }] : []),
  ];
}

function PageMenu({ pos, onClose, onHistory, outline, options, actions, board }: PageMenuContent & { pos: { top: number; right: number }; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useMenuKeys(ref, onClose);
  const commands = pageCommands(actions);
  return (
    <div ref={ref} role="menu" aria-label="Page menu" className="menu page-menu" style={{ top: pos.top, right: pos.right, maxHeight: `calc(100vh - ${pos.top}px - var(--space-2))` }}>
      {commands.map(command => (
        <button key={command.label} type="button" role="menuitem" className="menu-item" onClick={() => { onClose(); command.run(); }}>
          <Icon name={command.icon} size={18} />{command.label}
          {command.keys ? <span className="menu-kbd t-meta"><BasedKeys keys={command.keys} /></span> : null}
        </button>
      ))}
      {commands.length ? <div className="menu-sep" role="separator" /> : null}
      {board ? (
        <>
          <p className="menu-label t-meta">Background</p>
          <ChoiceRow label="Background" className="page-bg-row" items={BOARD_BACKGROUNDS.map((b) => ({ id: b.id, label: b.label, sample: <span className="page-bg-sample" data-bg={b.id} aria-hidden="true" />, attrs: { "data-testid": `board-bg-${b.id}` } }))}
            checked={board.background} onPick={(id) => board.set(id as BoardBackground)} />
          <div className="menu-sep" role="separator" />
        </>
      ) : null}
      <button type="button" role="menuitem" className="menu-item" onClick={onHistory}><Icon name="restore" size={18} />Version history</button>
      {outline ? <button type="button" role="menuitem" className="menu-item" onClick={outline.toggle}><Icon name="outline" size={18} />{outline.hidden ? "Show outline" : "Hide outline"}</button> : null}
      {options ? (
        <>
          {!options.isDatabase ? (
            <ChoiceRow label="Font" items={FONTS.map((f) => ({ id: f.id, label: f.label, sample: <span className="page-font-sample" aria-hidden="true">Ag</span>, attrs: { "data-font": f.id } }))}
              checked={options.format.font} onPick={(id) => options.set({ font: id as PageFont })} />
          ) : null}
          {!options.isDatabase ? (
            <CheckItem icon="textSize" label="Small text" checked={options.format.smallText} onClick={() => options.set({ smallText: !options.format.smallText })} />
          ) : null}
          {!options.isBoard ? (
            <CheckItem icon="width" label="Full width" checked={options.format.fullWidth} onClick={() => options.set({ fullWidth: !options.format.fullWidth })} />
          ) : null}
          {options.onHome !== undefined ? (
            <CheckItem icon="home" label="Show on Home" checked={options.onHome} onClick={() => options.set({ hideOnHome: options.onHome })} />
          ) : null}
          <CheckItem icon="lock" label="Lock page" checked={options.format.locked} onClick={() => { options.set({ locked: !options.format.locked }); onClose(); }} />
        </>
      ) : null}
      {actions && (actions.trash || actions.stats || actions.edited) ? (
        <>
          <div className="menu-sep" role="separator" />
          {actions.trash ? <button type="button" role="menuitem" className="menu-item danger" onClick={() => { onClose(); actions.trash?.(); }}><Icon name="trash" size={18} />Move to Trash</button> : null}
          {actions.stats ? <p className="menu-foot t-meta" data-testid="page-menu-words">{count(actions.stats.words, "word")} · {count(actions.stats.characters, "character")}</p> : null}
          {actions.created ? <p className="menu-foot t-meta" data-testid="page-menu-created">{actions.created}</p> : null}
          {actions.edited ? <p className="menu-foot t-meta" data-testid="page-menu-edited">{actions.edited}</p> : null}
        </>
      ) : null}
    </div>
  );
}

/**
 * Titel als Eingabefeld; Änderungen gehen sofort an den Worker (dort zu einem Undo-Schritt zusammengefasst).
 * BSD-301: ein mehrzeiliges Feld, das mit dem Text wächst – lange Titel brechen um wie in Notion, statt rechts
 * abgeschnitten zu werden. Enter beendet die Eingabe (kein Zeilenumbruch im Titel).
 */
/** Fokus in den Text der Seite geben (Ereignis „bx:focus“ des Editors). `false`: kein Editor da oder nicht übernommen. */
function intoBody(from: Element, detail: { at: "start" | "end"; insert?: boolean; text?: string; title?: { full: string; before: string }; titled?: boolean }): boolean {
  const host = from.closest(".page")?.querySelector(".page-body .bx2-editor");
  return host ? !host.dispatchEvent(new CustomEvent("bx:focus", { cancelable: true, detail })) : false;
}

/** Steht die Schreibmarke in der letzten Zeile des (evtl. umbrochenen) Titels? Einzeilig: immer. */
function onLastLine(el: HTMLTextAreaElement): boolean {
  const line = parseFloat(getComputedStyle(el).lineHeight);
  if (!(line > 0) || el.scrollHeight < line * 1.5) return true;
  return el.selectionEnd === el.value.length;
}

/** Am Telefon teilt sich der Titel die Zeile mit dem Ring der To-dos. */
function PhoneTitle({ on, ring, children }: { on: boolean; ring: ReactNode; children: ReactNode }) {
  return on ? <div className="page-title-line">{children}{ring}</div> : children;
}

export function TitleField({ id, title, readOnly, onRename, onBody, loading }: {
  loading: boolean; id: string; title: string; readOnly: boolean; onRename: (t: string, expected: string) => Promise<boolean>;
  /** Text für die erste Zeile der Seite, wenn die Schreibmarke dort nicht hinkam. */
  onBody?: (text: string) => void;
}) {
  const [conflict, showConflict] = useState(false);
  /** Der Titel im Feld ist abgelehnt. Gilt sofort, auch bevor der Hinweis gezeichnet ist (#978: das Neuladen sieht gleich nach). */
  const refused = useRef(false);
  /** Der Titel, den der Store kannte, als er zum ersten Mal ablehnte: Nur über den schreibt „Save“, nie über einen fremden. */
  const known = useRef<string | undefined>(undefined);
  const setConflict = (on: boolean, expected?: string) => {
    refused.current = on;
    known.current = on ? known.current ?? expected : undefined;
    showConflict(on);
  };
  /** Zählt, was im Feld geändert wurde: Was während „Save“ dazukommt, ist noch nicht gespeichert. */
  const revision = useRef(0);
  /** Noch nicht bestätigte Umbenennungen: Bis dahin gilt, was hier steht, kein Zwischenstand vom Worker (Astra, E14-002). */
  const waiting = useRef(0);
  const saved = useRef(title);
  saved.current = title;
  const rename = (next: string, expected: string) => {
    waiting.current += 1;
    void onRename(next, expected).catch(() => false).then((ok) => {
      waiting.current -= 1;
      if (!ok) setConflict(true, expected);
      // Alles bestätigt, und inzwischen steht ein Titel da, den niemand hier getippt hat: Er gilt.
      else if (!waiting.current && !focused.current && !ours.current.has(saved.current)) setValue(saved.current === "Untitled" ? "" : saved.current);
    });
  };
  const [value, setValue] = useState(title === "Untitled" ? "" : title);
  const useSaved = () => { setValue(saved.current === "Untitled" ? "" : saved.current); setConflict(false); };
  useDraftOwner({
    label: value.trim() || "Page title", id, dirty: () => refused.current, discard: useSaved,
    save: async () => {
      if (readOnly) return false;
      const sent = revision.current;
      if (!await onRename(value, known.current ?? saved.current)) return false;
      if (sent === revision.current) { setConflict(false); return true; }
      known.current = value;
      return false;
    },
  });
  const focused = useRef(false);
  /** Seit dem Fokus etwas geändert? */
  const typed = useRef(false);
  /** Titel, die seit dem Fokus von hier kamen: Jeder andere stammt von woanders (Astra, R8-005). */
  const ours = useRef(new Set<string>());
  const selectFresh = useRef(false);
  const field = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    // Steht hier nur die Schreibmarke, gilt der neue Titel auch jetzt: Enter schriebe sonst den alten zurück.
    if (!(typed.current && (focused.current || waiting.current)) && !conflict) setValue(title === "Untitled" ? "" : title);
  }, [title, id]);
  // BSD-482: eben angelegte Seite → Schreibmarke in den Titel (sobald das Feld bearbeitbar ist)
  // – außer man ist schon im Text der Seite (Klick in die Seite, bevor der Titel bearbeitbar wurde)
  // BSD-645: was man getippt hat, bevor das Feld da war, kommt jetzt hinein (Enter dazwischen: in die erste Zeile des Textes).
  // BSD-644: Ist inzwischen ein Dialog oder Menü offen (⌘K gleich nach ⌥⌘N), behält er den Fokus – sonst ging Esc an den
  // Titel und Quick Find blieb offen.
  useLayoutEffect(() => {
    if (readOnly || !takeFreshPage(id)) return;
    const ahead = takeTypedAhead(id);
    const el = field.current;
    if (ahead?.title) {
      focused.current = true; // der Wert vom Worker („Untitled …“) soll das Getippte nicht überschreiben
      typed.current = true;
      setValue(ahead.title);
      rename(ahead.title, title);
    }
    // Kommt die Schreibmarke nicht in den Text dieser Seite, steht das Getippte trotzdem dort, genau einmal (Astra, E14-012).
    const keepBody = () => { stopTypedAhead(id); if (ahead?.body) onBody?.(ahead.body); };
    const busy = document.activeElement?.closest(".page-body, [role=dialog], [role=menu], [role=listbox]");
    if (busy || !el) {
      keepBody();
      focused.current = document.activeElement === el;
      return;
    }
    selectFresh.current = !ahead;
    el.focus();
    if (ahead) ours.current.add(ahead.title);
    if (ahead) {
      const end = ahead.title.length;
      el.setSelectionRange(end, end);
      // Der Editor hängt sich erst nach diesem Feld ein: bis er die Schreibmarke nimmt, fängt freshPage weiter auf.
      if (ahead.body !== undefined) {
        // Danach setzt der Editor die Schreibmarke im nächsten Bild: erst dann den Rest des Getippten dort einfügen.
        let tries = 0;
        // Der Text dieser Seite, nicht der, in dem die Schreibmarke gerade steht (zweites Fenster daneben).
        const body = el.closest(".page")?.querySelector(".page-body");
        const typeRest = () => {
          const now = document.activeElement;
          const waiting = !body?.contains(now) && (now === el || !editable(now));
          if (el.isConnected && waiting && ++tries < 60) return void requestAnimationFrame(typeRest);
          // Bis die letzte Zeile steht, fängt freshPage weiter auf: sonst überholte die nächste Taste das Aufgefangene.
          // Was nicht mehr hineinging, kommt über das Modell in die Seite (Astra, E14-012).
          typeLines(body, ahead, () => { stopTypedAhead(id); if (ahead.body) onBody?.(ahead.body); }, letThrough);
        };
        const into = () => {
          if (document.activeElement !== el) return keepBody(); // inzwischen woanders hin geklickt
          if (intoBody(el, { at: "start", insert: true })) return typeRest();
          if (++tries < 60) requestAnimationFrame(into);
          else keepBody();
        };
        into();
      }
      return;
    }
    // BSD-617: Steht schon ein Titel da (neue Datenbank: „Untitled database“), ist er markiert – Tippen ersetzt ihn.
    // Direkt vor der ersten Eingabe, ohne zwischen Fokus und Auswahl einen Frame zu verlieren.
    el.select();
  }, [id, readOnly]);
  useLayoutEffect(() => {
    const el = field.current;
    if (!el) return;
    const fit = () => {
      el.style.height = "auto";
      el.style.height = `${el.scrollHeight}px`;
    };
    fit();
    if (selectFresh.current && document.activeElement === el) el.select();
    const ro = typeof ResizeObserver === "function" ? new ResizeObserver(fit) : undefined;
    ro?.observe(el);
    return () => ro?.disconnect();
  }, [value]);
  return (
    <>
    {conflict && <section role="alert" className="t-desc">
      Title not saved. Copy your draft or use the saved title.
      <BasedButton label="Use saved title" variant="ghost" onClick={useSaved} />
    </section>}
    <h1 className="t-title page-title">
      <textarea
        ref={field}
        dir="auto"
        aria-label="Page title"
        disabled={loading}
        aria-busy={loading || undefined}
        className="title-input title-wrap"
        placeholder="Untitled"
        rows={1}
        value={value}
        readOnly={readOnly}
        onFocus={() => { focused.current = true; if (!waiting.current) typed.current = false; ours.current = new Set([title, value, "Untitled"]); }}
        onBlur={() => {
          focused.current = false;
          selectFresh.current = false;
          // Woanders umbenannt, während hier nur die Schreibmarke stand: der neue Titel gilt.
          if (!typed.current && !conflict) setValue(title === "Untitled" ? "" : title);
        }}
        onChange={(e) => {
          const next = e.target.value.replace(/[\r\n]+/g, " ");
          selectFresh.current = false;
          typed.current = true;
          revision.current += 1;
          ours.current.add(next);
          setValue(next);
          if (!refused.current) rename(next, value);
        }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing || e.metaKey || e.ctrlKey || e.altKey) return;
          const el = e.currentTarget;
          // Wie Notion: Enter legt unter dem Titel eine neue erste Zeile an (mit dem Text hinter der Schreibmarke),
          // ↓ in der letzten Zeile des Titels geht in den Text. Eine Datenbank übernimmt den Fokus selbst.
          if (e.key === "Enter") {
            e.preventDefault();
            const table = el.closest(".page-database")?.querySelector<HTMLElement>('.shell-database.full [data-row-entry-start]');
            if (table && !table.dispatchEvent(new Event("dbui:enter", { cancelable: true }))) return;
            const before = value.slice(0, el.selectionStart), after = readOnly ? "" : value.slice(el.selectionEnd);
            const split = !readOnly && before !== value;
            // Woanders umbenannt, seit hier getippt wurde: Enter fragt, statt den fremden Titel zu überschreiben.
            const foreign = refused.current || (typed.current && !ours.current.has(title));
            if (foreign) setConflict(true, value);
            const detail: Parameters<typeof intoBody>[1] = { at: "start", insert: true, text: after, ...(split && !foreign ? { title: { full: value, before } } : {}) };
            if (!intoBody(el, detail)) el.blur();
            else if (split) {
              typed.current = true;
              revision.current += 1;
              ours.current.add(before);
              setValue(before);
              if (!foreign && !detail.titled) rename(before, value);
            }
          } else if (e.key === "ArrowDown" && !e.shiftKey && onLastLine(el) && intoBody(el, { at: "start" })) e.preventDefault();
        }}
      />
    </h1>
    </>
  );
}

/** Bis @based/database-ui eingesteckt ist: Titel und Zeilenzahl. */
function DatabasePlaceholder({ store, databaseID, title }: { store: WorkspaceStore; databaseID: string; title: string }) {
  const db = store.databases.get(databaseID);
  const rows = db ? rowsOf(store, databaseID).length : 0;
  const views = [...store.views.values()].filter((v) => v.databaseID === databaseID).length;
  return (
    <div className="group db-placeholder" data-testid="database-placeholder">
      <div className="row">
        <span className="tile"><Icon name="database" /></span>
        <span className="grow">
          <strong>{title || "Untitled database"}</strong>
          <span className="t-desc" style={{ display: "block" }}>{rows} {rows === 1 ? "row" : "rows"} · {views} {views === 1 ? "view" : "views"} · table view coming with the database package</span>
        </span>
      </div>
    </div>
  );
}

