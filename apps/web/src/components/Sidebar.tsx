// Seitenleiste auf echten Daten (seit 22.12.2026 eine beschriftete Leiste): die Bereiche mit ihren Unterseiten, dann
// Favoriten, Teamspaces und Private als virtualisierter Baum (nur sichtbare Zeilen im DOM, Titel getrennt von der
// Struktur), unten Sync-Status, Papierkorb und Einstellungen. Eingeklappt bleibt eine Symbolspalte. Seiten: auf-/zuklappen, neue Seite, umbenennen, Favorit, Papierkorb, Ziehen zum Umsortieren.
import { TODAY_NAME } from "../shell/names";
import { PHONE_LAYOUT_QUERY } from "../phone/usePhoneLayout.js";
import { DropdownMenu } from "@astryxdesign/core/DropdownMenu";
import { VirtualList } from "@based/ui";
import { forYouCount } from "../inbox/forYouRows.js";
import { unreadLabel } from "@based/brain/inbox";
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type DragEvent, type KeyboardEvent, type ReactNode } from "react";
import { requestSettingsSection } from "../shell/quickCommands.js";
import { useLayoutOptions } from "../shell/layoutOptions.js";
import "./workspace.css";
import { hiddenSidebarApps, showSidebarApp } from "../shell/storage.js";
import { BasedMenu, BasedIconButton, BasedNavRow } from "@based/ui/astryx";
import { commandVisible as navCommandVisible, featureVisible } from "../shell/beta.js";
import "./teamspaces.css";
import { Icon, type IconName } from "../icons.js";
import { appIcon } from "../apps/look.js";
import { requestCreate } from "../shell/createIntent.js";
import { WorkspaceMenu } from "./WorkspaceMenu.js";
import { DeleteTeamspaceDialog, MemberAccount, MoveDialog, TeamspaceDialog } from "./viewParts.js";
import type { TeamspaceEdit } from "./TeamspaceDialog.js";
import { routeToHash, type Route } from "../shell/router.js";
import { clockSkewText } from "../screens/settings/clockSkew.js";
import { serverRestarting, SYNC_LABEL, syncConcern, syncText } from "../shell/syncText.js";
import { openPageWindow } from "../desktop.js";
import { asNewTabs, asSplit } from "../shell/newTabIntent.js";
import { download } from "../shell/download.js";
import { outlineNode } from "@based/core";
import { APPS, ancestorsInOutline, dropZone, flattenSidebar, mayDrop, openPages, pickRows, recentRows, rowIndexOf, type SidebarRow } from "../shell/sidebarModel.js";
import { mailUnread } from "../mail/alerts.js";
import { isMemberSession } from "../shell/members.js";
import { guestKeepsTrash, guestMayEdit, guestWorkspaceName, isGuest, leaveGuest } from "../shell/guest.js";
import { collapsedSections, expandedPages, recentPages, sidebarNavPrefs, startPage, syncConfig } from "../shell/storage.js";
import { AreaFamily, AreaName, AreaPlace, useAreaColumnRoom, useAreaSubFilled } from "../shell/areaSidebar.js";
import { CalendarPlaces, TasksPlaces, TeamPlaces } from "../shell/areaPlaces.js";
import { AREA_FAMILY, areaParent, cleanNavPrefs, foldRail, RAIL_PITCH, RAIL_PITCH_NAMED, hideNav, moveNav, NAV, navAvailable, navPlace, navRoute, pinNav, shownLayout, showNav, unpinNav, type NavID, type NavPrefs } from "../shell/sidebarNav.js";
import { resetSidebar } from "../shell/resetSidebar.js";
import { applySidebar, isSidebarToggle, SIDEBAR_DEFAULT, SIDEBAR_MAX, SIDEBAR_MIN, sidebarSize } from "../shell/sidebarSize.js";
import { assetsLabel } from "../assetBridge.js";
import { meetingHost } from "../editorSlot.js";
import { IconView } from "@based/editor";
import { keyLabel } from "../shell/keyHints.js";
import { AI_OPTION } from "../shell/ai.js";
import { PageTile } from "./PageTile.js";
import { LiveState, useShell, useStatus, useTitle } from "../shell/shellState.js";
import type { ShellState, StoreClient } from "../worker/client.js";
import { HybridImportPill } from "./NotionHybrid.js";
import { movedText, runUndoable, trashPages } from "../shell/pageUndo.js";
import { beginDock } from "../shell/docking.js";
import { noteDragStart, releasedAsClick } from "../shell/clickSlop.js";
import { openOverlay } from "@based/ui/native";
import { linkOf } from "../shell/objects.js";
import { composing } from "../shell/composing.js";
import { copyNote, copyWithNote, keepName } from "./CopyNote.js";

/** Nur geschlossene Formen werden im aktiven Zustand gefüllt (Lupe und Zahnrad nicht). */
const FILLABLE = new Set<IconName>(["home", "graph", "trash", "chat", "settings", "library", "search", "bulb", "bell", "inbox", "template"]);
const PRIVATE = "private";
const DRAG_TYPE = "application/x-based-page";
const NAV_DRAG_TYPE = "application/x-based-nav";

/** Zeilenhöhe aus dem Token (`--space-6`), damit Virtualisierung und CSS übereinstimmen. */
function rowHeight(): number {
  if (typeof document === "undefined") return 32;
  const v = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--space-6"));
  return Number.isFinite(v) && v > 0 ? v : 32;
}

interface Props {
  split: boolean;
  client: StoreClient;
  route: Route;
  /** Als Home gewählte Seite (sonst führt Home zum Dashboard). */
  homePage?: string | undefined;
  onHome?: () => void;
  onNavigate: (r: Route) => void;
  onOpenPage: (id: string) => void;
  onNewPage: (opts?: { parent?: string; section?: string }) => Promise<string | undefined>;
  onQuickFind: () => void;
  /** „Create“ oben in der Leiste: öffnet die Liste „New…“ (⌘N). */
  onCreate: () => void;
  /** BSD-317: Stand des Notion-Imports angeklickt. */
  onImportStatus?: (() => void) | undefined;
  /** BSD-281: erweiterter Agenten-Modus („Show agent details“) – nur dann steht Coding in der Leiste. */
  advanced?: boolean;
  /** AI-Schalter (shell/ai.ts): ohne AI keine Einträge Chat, Tasks, Coding. Standard an. */
  ai?: boolean;
}

interface Menu {
  /** Zeile, in der das Menü aufging: dort öffnet „Rename“ das Feld (eine Seite kann mehrfach dastehen). */
  key: string;
  id: string;
  x: number;
  y: number;
}

/** Sprung-Taste des Bereichs (g + Buchstabe, shell/goKeys.ts) für den Tooltip. */
/** „Meetings“ hat eine eigene Sprungtaste (G E, goKeys.ts), weil sie auch ohne den Bereich in der Library landet. */
const jumpOf = (id: NavID) => id === "calls" ? "e" : NAV.find((d) => d.id === id)?.jump;

export function Sidebar({ split, client, route, homePage, onHome: goHome, onNavigate: navigate, onOpenPage: openPage, onNewPage, onQuickFind, onCreate, onImportStatus, advanced = false, ai = true }: Props) {
  // Titel lesen die Zeilen selbst (`PageRow`), Läufe nur die Teile, die sie zeigen: der Sync ändert beides ständig.
  const sourceOutline = useShell(client, (s) => s.outline);
  const hiddenApps = useSyncExternalStore(hiddenSidebarApps.subscribe, hiddenSidebarApps.get);
  const outline = useMemo(() => sourceOutline?.apps && hiddenApps.length
    ? { ...sourceOutline, apps: sourceOutline.apps.filter(app => !hiddenApps.includes(app.id)) }
    : sourceOutline, [sourceOutline, hiddenApps]);
  const status = useStatus(client);
  const [expanded, setExpanded] = useState<Set<string>>(expandedPages.get);
  const [collapsed, setCollapsed] = useState<Set<string>>(collapsedSections.get);
  const [renaming, setRenaming] = useState<string | undefined>();
  const [menu, setMenu] = useState<Menu | undefined>();
  const [drop, setDrop] = useState<{ key: string; zone: "before" | "inside" | "after" } | undefined>();
  const [moving, setMoving] = useState<string[] | undefined>();
  // BSD-203: Mehrfachauswahl (⇧-Klick, ⇧↑/⇧↓) für Sammelaktionen; Esc oder ein normaler Klick hebt sie auf.
  const [picked, setPicked] = useState<ReadonlySet<string>>(() => new Set());
  const pickAnchor = useRef<{ id: string; key?: string } | undefined>(undefined);
  const [editTeamspace, setEditTeamspace] = useState<TeamspaceEdit | undefined>();
  const [deleteTeamspace, setDeleteTeamspace] = useState<{ id: string; name: string; pages: number } | undefined>();
  const dragging = useRef<string | undefined>(undefined);
  const height = useMemo(rowHeight, []);
  const activeID = route.name === "page" ? route.id : undefined;

  // Breite ziehen (gemerkt), ⌘\ blendet die Seitenleiste aus und wieder ein.
  const [width, setWidth] = useState(sidebarSize.width);
  const [hidden, setHidden] = useState(sidebarSize.hidden);
  // BSD-203: eingeklappt → Zeiger an den linken Rand (oder über „Show sidebar“) zeigt sie schwebend (Hover-Peek).
  const [peek, setPeek] = useState(false);
  const peekTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const peekOpen = () => {
    // Touch (iPhone, iPad ohne Maus): ein Tipp löst `mouseenter` aus, aber nie `mouseleave` – die Leiste bliebe über
    // der Seite stehen. Dort öffnet und schließt nur der Knopf („pinned“).
    if (!canHover()) return;
    if (peekTimer.current) clearTimeout(peekTimer.current);
    setPeek(true);
  };
  const peekClose = () => {
    if (peekTimer.current) clearTimeout(peekTimer.current);
    peekTimer.current = setTimeout(() => setPeek(false), 240);
  };
  useEffect(() => () => { if (peekTimer.current) clearTimeout(peekTimer.current); }, []);
  // BSD-309: schmales Fenster (unter 860 px, z. B. halbe Bildschirmbreite am Mac): Die Seitenleiste ist eingeklappt wie
  // mit ⌘\ und schwebt bei Bedarf über der Seite („Show sidebar“, ⌘\, Rand links); die Einstellung „ausgeblendet“
  // bleibt unberührt und gilt wieder, sobald das Fenster breiter ist.
  // Make space for two usable panes. Do not overwrite the user's sidebar preference.
  const narrowDesktop = useNarrowWindow(split ? `(max-width: ${width + 740}px)` : NARROW_WINDOW);
  // Elijá 14.12.2026: im schmalen Fenster bleibt die Icon-Leiste stehen (wie mit ⌘\), nur die Leiste des Bereichs
  // klappt ein und schwebt bei Bedarf. Ganz ein klappt alles erst bei Handybreite.
  const tinyWindow = useNarrowWindow(TINY_WINDOW);
  // Gast-Tab (shell/guestScope.ts): es gibt keine Bereiche, also keine Icon-Leiste. Eingeklappt (⌘\, schmales Fenster)
  // ist die Leiste dann ganz weg wie am Handy, „Show sidebar“ steht oben links über der Seite.
  const guest = isGuest();
  const guestServer = guest ? syncConfig.get() : undefined;
  const memberServer = guestServer && isMemberSession(guestServer) ? guestServer : undefined;
  // Was das Seitenmenü einem Gast anbietet: ohne Bearbeiten-Rolle nur Öffnen, Link und Export (der Server lehnte
  // alles andere ab, die Seite spränge zurück); Favoriten und „Home“ gehören zum Workspace des Besitzers.
  const guestAccess = (id: string): "edit" | "read" | undefined => !guest ? undefined : guestMayEdit(id, (x) => outline?.nodes[x]?.parent) ? "edit" : "read";
  const tiny = tinyWindow || (guest && (hidden || narrowDesktop));
  // „Schmal“ meint das Fenster: dort schwebt die Leiste nur. Hat ein Gast sie im breiten Fenster selbst eingeklappt,
  // stellt „Show sidebar“ (und ⌘\) sie wieder hin.
  const narrow = narrowDesktop || tinyWindow;
  const [pinned, setPinned] = useState(false);
  // Ein Ziel in der schwebenden Leiste gewählt: sie schließt – auch wenn es die schon offene Seite ist (die Route
  // ändert sich dann nicht, am Handy bliebe die Leiste über der Seite stehen).
  const onNavigate: Props["onNavigate"] = (r) => { setPinned(false); navigate(r); };
  const onOpenPage: Props["onOpenPage"] = (...a) => { setPinned(false); return openPage(...a); };
  // The worker publishes its new outline asynchronously. Do not reopen a Home
  // page during the interval between Move to Trash and that publication.
  const removingHome = useRef<string | undefined>(undefined);
  const moveToTrash = (ids: string[]) => {
    const target = homePage && ids.includes(homePage) ? homePage : undefined;
    if (target) removingHome.current = target;
    const open = activeID && ids.includes(activeID) ? activeID : undefined;
    void trashPages(client, ids, open).then((gone) => {
      if (target && removingHome.current === target) removingHome.current = undefined;
      if (!gone && open) openPage(open);
    });
    if (open) onNavigate({ name: "home" });
  };
  const onHome: Props["onHome"] = goHome ? () => {
    setPinned(false);
    if (homePage && removingHome.current === homePage) navigate({ name: "home" });
    else goHome();
  } : undefined;
  const folded = hidden || narrow;
  // Elija 11.12.2026 (Aufbau wie Macro): ⌘\ blendet nur die Leiste des Bereichs aus, die Icon-Leiste bleibt stehen.
  // Im schmalen Fenster ebenso; erst bei Handybreite klappt alles ein.
  const railOnly = folded && !tiny;
  // 22.12.2026 (Elijá, Designsprache Runde 3): offen ist es eine Leiste mit beschrifteten Bereichen. Die schmale
  // Symbolspalte bleibt nur eingeklappt (⌘\, schmales Fenster) stehen.
  const rail = railOnly && !guest;
  const floating = folded && (peek || pinned);
  const narrowRef = useRef(narrow);
  narrowRef.current = narrow;
  useEffect(() => { if (!folded) { setPeek(false); setPinned(false); } }, [folded]);
  // Schwebende Leiste schließt nach dem Öffnen einer Seite, mit Escape und bei Klick daneben.
  useEffect(() => setPinned(false), [route]);
  useEffect(() => {
    if (!pinned) return;
    const onDown = (e: PointerEvent) => {
      const t = e.target as Element | null;
      if (t?.closest(".sidebar, .sidebar-show, [role=menu], [role=dialog]")) return;
      setPinned(false);
    };
    const onEsc = (e: globalThis.KeyboardEvent) => { if (e.key === "Escape" && !openOverlay(document, "[role=menu], [role=dialog]")) setPinned(false); };
    document.addEventListener("pointerdown", onDown, true);
    document.addEventListener("keydown", onEsc);
    return () => { document.removeEventListener("pointerdown", onDown, true); document.removeEventListener("keydown", onEsc); };
  }, [pinned]);
  const drag = useRef<{ x: number; w: number } | undefined>(undefined);
  useEffect(() => applySidebar(width, tiny ? true : folded ? "rail" : false), [width, tiny, folded]);
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (!isSidebarToggle(e)) return;
      e.preventDefault();
      if (narrowRef.current) { setPinned((p) => !p); return; }
      setHidden((h) => {
        sidebarSize.setHidden(!h);
        return !h;
      });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const resize = (w: number) => setWidth(sidebarSize.setWidth(w));

  const setExp = useCallback((f: (s: Set<string>) => void) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      f(next);
      expandedPages.set(next);
      return next;
    });
  }, []);

  // Die aktive Seite ist in der Seitenleiste sichtbar: ihre Vorfahren sind aufgeklappt – aber nur, solange sie offen
  // ist (Elijá 25.11.2026: die Liste wuchs mit jeder besuchten Unterseite, weil das Aufklappen gemerkt wurde). Gemerkt
  // wird nur, was man selbst aufklappt; klappt man einen Vorfahren der offenen Seite zu, bleibt er für sie zu.
  const [dismissed, setDismissed] = useState<{ page: string | undefined; ids: ReadonlySet<string> }>({ page: undefined, ids: new Set() });
  const unfolded = useMemo(
    () => openPages(expanded, outline && activeID ? ancestorsInOutline(outline, activeID) : [], dismissed.page === activeID ? dismissed.ids : undefined),
    [outline, activeID, expanded, dismissed],
  );

  // Elija 24.12.2026: ohne Seitenbaum (Einstellungen → Sidebar) zeigt die Leiste Favorites und Recent.
  const pageTree = useLayoutOptions().pageTree;
  const [history, setHistory] = useState<string[]>(() => recentPages.get().map((r) => r.id));
  useEffect(() => recentPages.subscribe((list) => setHistory(list.map((r) => r.id))), []);
  const [recent, setRecent] = useState<string[]>([]);
  const nextRecent = outline ? recentRows(recent, history, outline) : recent;
  if (nextRecent.length !== recent.length || nextRecent.some((id, i) => id !== recent[i])) setRecent(nextRecent);
  const rows = useMemo(() => (outline ? flattenSidebar(outline, unfolded, collapsed, { guest: isGuest(), ...(pageTree ? {} : { recent }) }) : []), [outline, unfolded, collapsed, pageTree, recent]);
  const pageRows = useMemo(() => rows.flatMap((r) => (r.kind === "page" && !r.key.startsWith("fav/") ? [{ key: r.key, id: r.id }] : [])), [rows]);
  const pick = useCallback((id: string, mode: "toggle" | "range", key: string) => {
    setPicked((prev) => {
      // ⇧-Klick: Bereich vom Anker (zuletzt gewählt, sonst die offene Seite) bis hier – wie im Finder.
      const anchor = pickAnchor.current ?? (activeID ? { id: activeID } : undefined);
      if (mode === "range" && anchor) {
        const ids = pickRows(pageRows, anchor, { id, key });
        if (ids.length) {
          if (!pickAnchor.current) pickAnchor.current = anchor;
          return new Set(ids);
        }
      }
      const next = new Set(prev);
      // Die gerade offene Seite zählt beim ersten ⇧-Klick mit (wie im Finder).
      if (next.size === 0 && activeID && activeID !== id) next.add(activeID);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      pickAnchor.current = { id, key };
      return next;
    });
  }, [pageRows, activeID]);
  const clearPicked = useCallback(() => {
    pickAnchor.current = undefined;
    setPicked((p) => (p.size ? new Set() : p));
  }, []);
  const open = useCallback((id: string) => {
    clearPicked();
    onOpenPage(id);
  }, [clearPicked, onOpenPage]);
  useEffect(() => {
    if (!picked.size) return;
    const onKey = (e: globalThis.KeyboardEvent) => { if (e.key === "Escape" && !menu) clearPicked(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [picked, menu, clearPicked]);
  // Gelöschte oder nicht mehr sichtbare Seiten fallen aus der Auswahl.
  useEffect(() => {
    if (!picked.size || !outline) return;
    // Auch was in einem zugeklappten Ast liegt: eine Sammelaktion träfe sonst Seiten, die man nicht mehr sieht.
    const shown = new Set(rows.flatMap((r) => (r.kind === "page" ? [r.id] : [])));
    const live = [...picked].filter((id) => shown.has(id) && outlineNode(outline, id) && !outline.trash.some((t) => t.id === id));
    if (pickAnchor.current && !shown.has(pickAnchor.current.id)) pickAnchor.current = undefined;
    if (live.length !== picked.size) setPicked(new Set(live));
  }, [outline, picked, rows]);
  // BSD-398: Die aktive Seite wird nur beim Wechsel der Seite in Sicht gerollt (oder sobald ihre Zeile erstmals da
  // ist) – nicht, wenn sich nur ihr Index verschiebt, weil man oberhalb etwas auf- oder zuklappt. Sonst sprang die
  // Liste beim Aufklappen zur aktiven Seite.
  const revealed = useRef<{ id: string | undefined; index: number }>({ id: undefined, index: -1 });
  const reveal = useMemo(() => {
    const r = revealed.current;
    if (r.id !== activeID || r.index < 0) revealed.current = { id: activeID, index: rowIndexOf(rows, activeID) };
    return revealed.current.index;
  }, [rows, activeID]);

  const toggle = useCallback((id: string) => {
    const closing = unfolded.has(id);
    setExp((s) => (closing ? s.delete(id) : s.add(id)));
    setDismissed((d) => {
      const ids = new Set(d.page === activeID ? d.ids : []);
      if (closing) ids.add(id);
      else ids.delete(id);
      return { page: activeID, ids };
    });
  }, [setExp, unfolded, activeID]);
  const toggleSection = useCallback((id: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      collapsedSections.set(next);
      return next;
    });
  }, []);

  const addInside = useCallback(async (parent: string) => {
    setExp((s) => s.add(parent));
    await onNewPage({ parent });
  }, [onNewPage, setExp]);

  const commitRename = useCallback((id: string, title: string) => {
    setRenaming(undefined);
    if (title === (client.getState().titles.get(id) ?? "")) return;
    // Seit das Feld offen ist, kann die Datenbank gesperrt worden sein: Dann steht das Getippte noch im Hinweis.
    const saved = runUndoable(client, { op: "rename", id, title }).catch(() => false);
    void saved.then((ok) => { if (!ok) keepName(title); });
  }, [client]);

  const dropAllowed = (id: string, row: SidebarRow, zone: "before" | "inside" | "after") => mayDrop(outline, id, row, zone, (x) => guestAccess(x) !== "read");
  const onDragOver = (e: DragEvent<HTMLElement>, row: SidebarRow) => {
    if (!dragging.current || !e.dataTransfer.types.includes(DRAG_TYPE)) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const zone = row.kind === "page" ? dropZone(e.clientY - rect.top, rect.height, !row.database) : "inside";
    // Auf sich selbst bleibt erlaubt: ein paar Pixel gezogen und losgelassen ist ein Klick (onDrop).
    if (!(row.kind === "page" && row.id === dragging.current) && !dropAllowed(dragging.current, row, zone)) { if (drop) setDrop(undefined); return; }
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    if (drop?.key !== row.key || drop.zone !== zone) setDrop({ key: row.key, zone });
  };
  const onDrop = (e: DragEvent<HTMLElement>, row: SidebarRow) => {
    const id = dragging.current ?? e.dataTransfer.getData(DRAG_TYPE);
    // Zone aus der Position des Drops selbst (wie in onDragOver), nicht aus dem React-Zustand: unter Last kam der
    // Drop vor dem Neuzeichnen nach dem letzten dragover an, der Zustand war alt und die Seite landete „inside“
    // statt davor (CI, WebKit, shell.spec.ts „Ziehen sortiert um“).
    const rect = e.currentTarget.getBoundingClientRect();
    const zone = row.kind === "page" ? dropZone(e.clientY - rect.top, rect.height, !row.database) : "inside";
    setDrop(undefined);
    dragging.current = undefined;
    if (!id) return;
    e.preventDefault();
    if (row.kind === "page") {
      // Feedback 20. 11.: ein paar Pixel „gezogen“ und auf sich selbst losgelassen = Klick (shell/clickSlop.ts)
      if (row.id === id) {
        if (releasedAsClick(e)) open(id);
        return;
      }
      if (!dropAllowed(id, row, zone)) return;
      if (zone === "inside") setExp((s) => s.add(row.id));
      void runUndoable(client, { op: "drop", ids: [id], target: row.id, zone }, zone === "inside" ? movedText(1, client.getState().titles.get(row.id) || "Untitled") : undefined);
    } else if (!dropAllowed(id, row, zone)) {
      return;
    } else if (row.kind === "header" && row.section) {
      void runUndoable(client, { op: "moveToSection", ids: [id], section: row.section }, movedText(1, row.label));
    } else if (row.kind === "teamspace") {
      void runUndoable(client, { op: "moveToSection", ids: [id], section: row.id }, movedText(1, row.name));
    }
  };

  // Feste Griffe für die Zeilen: sonst zeichnete jede Änderung der Leiste alle Seiten neu.
  const act = useRef<RowActions>(undefined!);
  act.current = {
    open, pick, toggle, add: addInside, rename: commitRename,
    menu: (id, x, y, key) => {
      // Rechtsklick außerhalb der Auswahl: nur diese Seite.
      if (picked.size && !picked.has(id)) clearPicked();
      setMenu({ id, x, y, key });
    },
    cancelRename: () => setRenaming(undefined),
    dragStart: (e, row) => {
      noteDragStart(e);
      dragging.current = row.id;
      beginDock(e, { route: { name: "page", id: row.id } });
      e.dataTransfer.setData(DRAG_TYPE, row.id);
      e.dataTransfer.effectAllowed = "move";
    },
    dragEnd: () => {
      dragging.current = undefined;
      setDrop(undefined);
    },
    dragOver: onDragOver,
    drop: onDrop,
  };

  // Gefüllt ist die Zeile im Baum; steht die Seite nur unter Favorites oder Recent, dann dort die erste.
  const inTree = rowIndexOf(rows, activeID);
  const activeIndex = inTree >= 0 ? inTree : rows.findIndex((r) => r.kind === "page" && r.id === activeID);
  const renderRow = (i: number, style: CSSProperties) => {
    const row = rows[i]!;
    const dropClass = drop?.key === row.key ? ` drop-${drop.zone}` : "";
    if (row.kind === "header") {
      const add = row.group === "teamspaces"
        ? { label: "New teamspace", run: () => setEditTeamspace({ name: "" }) }
        : row.group === APPS ? { label: "New app", run: () => { onNavigate({ name: "apps" }); requestCreate("app"); } }
        : row.section ? { label: `New page in ${row.label}`, run: () => void onNewPage({ section: row.section! }) } : undefined;
      return (
        // BSD-443: im role=tree sind nur Treeitems erlaubt – der Abschnittskopf ist selbst ein (aufklappbarer) Eintrag,
        // ohne aria-level, damit er nicht zwischen den Seiten der obersten Ebene mitgezählt wird.
        <div role="treeitem" aria-expanded={!row.collapsed} aria-selected={false} aria-label={row.label}
          className={"tree-header t-meta" + dropClass} style={style} onDragOver={row.section ? (e) => onDragOver(e, row) : undefined} onDrop={row.section ? (e) => onDrop(e, row) : undefined} onDragLeave={() => setDrop(undefined)}>
          <button type="button" className="tree-header-label" aria-expanded={!row.collapsed} onClick={() => toggleSection(row.group)}>{row.label}</button>
          {row.offerTeamspace ? (
            <DropdownMenu
              hasChevron={false}
              menuWidth={200}
              renderTrigger={(p) => (
                <button type="button" className="tree-action" aria-label={`Section actions for ${row.label}`} title="New teamspace…" {...p}>
                  <Icon name="more" size={16} />
                </button>
              )}
              items={[{ label: "New teamspace…", icon: <Icon name="teamspace" size={16} />, onClick: () => setEditTeamspace({ name: "" }) }]}
            />
          ) : null}
          {add ? (
            <button type="button" className="tree-action" aria-label={add.label} title={add.label} onClick={add.run}>
              <Icon name="plus" size={16} />
            </button>
          ) : null}
        </div>
      );
    }
    if (row.kind === "teamspace") {
      return (
        <div
          role="treeitem"
          aria-level={1}
          aria-expanded={!row.collapsed}
          aria-selected={false}
          aria-label={row.name}
          tabIndex={-1}
          data-teamspace={row.id}
          className={"tree-row tree-teamspace" + dropClass}
          style={{ ...style, paddingLeft: indent(0) }}
          onClick={() => toggleSection(row.id)}
          onDragOver={(e) => onDragOver(e, row)}
          onDrop={(e) => onDrop(e, row)}
          onDragLeave={() => setDrop(undefined)}
        >
          <button type="button" className={"twisty" + (row.collapsed ? "" : " open")} aria-label={row.collapsed ? "Expand" : "Collapse"} tabIndex={-1} onClick={(e) => { e.stopPropagation(); toggleSection(row.id); }}>
            <Icon name="right" size={14} />
          </button>
          <span className="tree-icon" aria-hidden="true"><IconView icon={row.icon} fallback={<Icon name="teamspace" size={16} />} /></span>
          <span className="tree-title" title={row.name}>{row.name}</span>
          <span className="tree-actions" onClick={(e) => e.stopPropagation()}>
            <DropdownMenu
              hasChevron={false}
              menuWidth={200}
              renderTrigger={(p) => (
                <button type="button" className="tree-action" aria-label={`Teamspace actions for ${row.name}`} title="Rename, icon, delete…" {...p}>
                  <Icon name="more" size={16} />
                </button>
              )}
              items={[
                { label: "Edit name and icon…", icon: <Icon name="edit" size={16} />, onClick: () => setEditTeamspace({ id: row.id, name: row.name, ...(row.icon ? { icon: row.icon } : {}) }) },
                { label: "Add a page", icon: <Icon name="plus" size={16} />, onClick: () => { if (row.collapsed) toggleSection(row.id); void onNewPage({ section: row.id }); } },
                { type: "divider" },
                { label: "Delete teamspace…", icon: <Icon name="trash" size={16} />, variant: "destructive", onClick: () => setDeleteTeamspace({ id: row.id, name: row.name, pages: row.count }) },
              ]}
            />
            <button type="button" className="tree-action" aria-label={`New page in ${row.name}`} title="New page" onClick={() => { if (row.collapsed) toggleSection(row.id); void onNewPage({ section: row.id }); }}>
              <Icon name="plus" size={16} />
            </button>
          </span>
        </div>
      );
    }
    if (row.kind === "app") return <AppRow key={row.key} row={row} style={style} active={route.name === "app" && route.id === row.id} onOpen={() => onNavigate({ name: "app", id: row.id })} />;
    if (row.kind === "empty") {
      return <div className="tree-empty t-desc" style={{ ...style, paddingLeft: indent(row.depth) }}>No pages inside</div>;
    }
    return (
      <PageRow
        row={row}
        style={style}
        client={client}
        icon={outlineNode(outline, row.id)?.icon}
        active={row.id === activeID}
        again={row.id === activeID && i !== activeIndex}
        picked={picked.has(row.id)}
        favorite={outline?.favorites.includes(row.id) ?? false}
        renaming={renaming === row.key}
        dropClass={dropClass}
        canAdd={guestAccess(row.id) !== "read"}
        act={act}
      />
    );
  };

  // Expanded shortcuts and the collapsed rail share saved area visibility and order.
  const options = useLayoutOptions();
  const [navPrefs, setNavPrefs] = useState<NavPrefs>(() => cleanNavPrefs(sidebarNavPrefs.get()));
  const [navMenu, setNavMenu] = useState<{ id: NavID; x: number; y: number; opener: HTMLElement } | undefined>();
  const closeNavMenu = useCallback(() => setNavMenu(undefined), []);
  const changeNav = (f: (p: NavPrefs) => NavPrefs) => sidebarNavPrefs.set(f(cleanNavPrefs(sidebarNavPrefs.get())));
  // Eine Wahl, zwei Orte: das Menü hier und die Schalter je Bereich in den Einstellungen.
  useEffect(() => sidebarNavPrefs.subscribe(() => setNavPrefs(cleanNavPrefs(sidebarNavPrefs.get()))), []);
  type NavEntry = { id: NavID; name: string; icon: IconName; cut?: IconName; active: boolean; key?: string; /** Nur was auf einen wartet. */ badge?: string; /** Was die Zahl zählt, für Screenreader („3 unread“). */ badgeLabel?: string; go: () => void };
  // Ungelesene Zeilen im Eingang: die Zahl an „Notifications“ (Stand kommt mit dem agents-Ereignis).
  const personalCount = usePersonalCount(client);
  const mailCount = useSyncExternalStore(mailUnread.subscribe, mailUnread.get);
  const entries: Record<NavID, NavEntry> = {
    search: { id: "search", name: "Search", icon: "search", active: false, key: keyLabel("k"), go: onQuickFind },
    home: { id: "home", name: "Home", icon: "home", cut: "homeDoor", active: (route.name === "home" && !(ai && homePage)) || (homePage !== undefined && route.name === "page" && route.id === homePage), go: onHome ?? (() => onNavigate({ name: "home" })) },
    chat: { id: "chat", name: "Chat", icon: "chat", active: route.name === "chat", key: keyLabel("j"), go: () => onNavigate({ name: "chat" }) },
    projects: { id: "projects", name: "Projects", icon: "folder", active: route.name === "project" || (route.name === "team" && route.tab === "projects"), go: () => onNavigate(navRoute("projects")) },
    tasks: { id: "tasks", name: "Tasks", icon: "tasks", active: route.name === "tasks", go: () => onNavigate({ name: "tasks" }) },
    mail: { id: "mail", name: "Mail", icon: "mail", active: route.name === "mail", ...(mailCount ? { badge: unreadLabel(mailCount), badgeLabel: `${mailCount} unread` } : {}), go: () => onNavigate({ name: "mail" }) },
    calendar: { id: "calendar", name: "Calendar", icon: "calendar", active: route.name === "calendar", go: () => onNavigate({ name: "calendar" }) },
    calls: { id: "calls", name: "Meetings", icon: "phone", active: route.name === "calls" || route.name === "call", go: () => onNavigate({ name: "meetings" }) },
    apps: { id: "apps", name: "Apps", icon: "apps", active: route.name === "apps" || (route.name === "app" && !outline?.apps?.some((a) => a.id === route.id)), go: () => onNavigate({ name: "apps" }) },
    customers: { id: "customers", name: "People", icon: "teamspace", active: route.name === "customers" || route.name === "customer", go: () => onNavigate({ name: "customers" }) },
    team: { id: "team", name: "Agents", icon: "agent", active: (route.name === "team" && route.tab !== "projects") || route.name === "agent", go: () => onNavigate({ name: "team" }) },
    connections: { id: "connections", name: "Connections", icon: "link", active: route.name === "connections", go: () => onNavigate({ name: "connections" }) },
    drive: { id: "drive", name: "Drive", icon: "drive", cut: "driveLight", active: route.name === "drive", go: () => onNavigate({ name: "drive" }) },
    coding: { id: "coding", name: "Coding", icon: "terminal", active: route.name === "coding", go: () => onNavigate({ name: "coding" }) },
    graph: { id: "graph", name: "Graph", icon: "graph", active: route.name === "graph", go: () => onNavigate({ name: "graph" }) },
    templates: { id: "templates", name: "Templates", icon: "template", active: route.name === "templates", go: () => onNavigate({ name: "templates" }) },
    library: { id: "library", name: "Library", icon: "library", active: route.name === "library", go: () => onNavigate({ name: "library" }) },
    trash: { id: "trash", name: "Trash", icon: "trash", active: route.name === "trash", go: () => onNavigate({ name: "trash" }) },
    settings: { id: "settings", name: "Settings", icon: "settings", active: route.name === "settings", key: keyLabel(","), go: () => onNavigate({ name: "settings" }) },
    foryou: { id: "foryou", name: "For you", icon: "bulb", active: route.name === "foryou", go: () => onNavigate({ name: "notifications" }) },
    notifications: { id: "notifications", name: "Inbox", icon: "inbox", active: route.name === "notifications", ...(personalCount ? { badge: unreadLabel(personalCount), badgeLabel: `${personalCount} need you` } : {}), go: () => onNavigate({ name: "notifications" }) },
  };
  const columnRoom = useAreaColumnRoom();
  const subFilled = useAreaSubFilled();
  // Was zu einem Bereich gehört, steht in seiner Spalte daneben. Nur wo für die
  // Spalte kein Platz ist (Icon-Leiste, schmales Fenster) und für Gäste führt weiter „More“ dorthin.
  const familyMode = !rail && !guest && columnRoom;
  // Coding führt „Erweitert“ in der Leiste; über ⌘K oder G K kommt man auch ohne hin, dann steht die Zeile, solange man dort ist.
  const layout = shownLayout(navPrefs, { advanced: advanced || route.name === "coding", ai, workspace: !railOnly, pageTree: options.pageTree || guest });
  const direct = (id: NavID) => layout.top.includes(id) || layout.footer.includes(id);
  // Home ist die frei gewählte Seite, „Today“ (früher Overview) steht daneben: unter dem einen Eintrag Home, in dessen
  // Spalte. Ist Home ausgeblendet, bleibt die eigene Zeile oben, sonst gäbe es keinen Weg dorthin.
  const todayBeside = familyMode && AI_OPTION && ai && !!homePage && direct("home");
  if (todayBeside && route.name === "home") entries.home.active = true;
  // Ein eigener Meetings-Eintrag öffnet #meetings und muss wie bei #calls selbst aktiv sein.
  if (route.name === "meetings" && direct("calls")) entries.calls.active = true;
  // „More“: die selteneren Bereiche. Offen steht der Bereich, in dem man ist, sichtbar über „More“; so ist immer markiert,
  // wo man ist. Meetings steht für Calls (und auf Kanälen ohne Calls für die Meeting-Notizen).
  const listed = (id: NavID) => navAvailable(id, { advanced, ai }) && !direct(id) && !navPrefs.hidden.includes(id);
  const meetings: NavEntry | undefined = (navCommandVisible("calls") ? listed("calls") : featureVisible("meetings"))
    ? { ...entries.calls, active: entries.calls.active || route.name === "meetings" } : undefined;
  // Mit Spalte steht unter „More“ nur, wessen Bereich selbst nicht in der Leiste steht (ausgeblendet, auf diesem Kanal nicht da).
  const orphan = (id: NavID) => !familyMode || !direct(areaParent(id));
  const railTop = layout.top;
  const secondary: NavEntry[] = [
    ...(meetings && orphan("calls") ? [meetings] : []),
    ...(["customers", "drive", "apps", "templates", "graph", "connections"] as const).filter((id) => listed(id) && orphan(id)).map((id) => entries[id]),
    // For you ist eine Unterseite der Inbox; ist die ausgeblendet, bleibt es hier erreichbar.
    ...(listed("foryou") && !direct("notifications") ? [entries.foryou] : []),
  ];
  // Familie des offenen Bereichs für seine Spalte: der Bereich selbst (wenn er keine eigenen Unterseiten zeigt) und was dazugehört.
  const openChild = AREA_FAMILY.flatMap((f) => f.children).map((id) => (id === "calls" && meetings ? meetings : entries[id])).find((n) => n.active);
  // Keep the correct heading even when a hidden destination is opened via a deep link.
  const openTop = entries.chat.active ? "chat" : entries.projects.active ? "projects"
    : openChild ? areaParent(openChild.id) : [...layout.top, ...layout.footer].find((id) => entries[id].active)
      ?? (entries.coding.active ? "coding" : entries.foryou.active ? "notifications" : undefined);
  const familyOf = familyMode ? AREA_FAMILY.find((f) => f.parent === openTop) : undefined;
  const familyRows = (familyOf?.own ? [] : familyOf?.children ?? []).flatMap((id) => (id === "calls" ? (meetings ? [meetings] : []) : listed(id) ? [entries[id]] : []));
  // Die Zeile zurück zum Bereich nur, wenn es ihn auf diesem Kanal und mit diesen Einstellungen gibt.
  const ownPlaces = familyOf?.parent === "team" || familyOf?.parent === "tasks";
  const calendarPlaces = familyOf?.parent === "calendar" && navCommandVisible("calls") && navAvailable("calendar", { advanced, ai });
  const familyHead = !!familyOf && !subFilled && !ownPlaces && navAvailable(familyOf.parent, { advanced, ai });
  // Highlight the parent unless the destination has its own row.
  for (const [child, parent] of [
    ["drive", "library"], ["apps", "library"], ["graph", "library"], ["templates", "library"], ["customers", "library"],
    ["calls", "calendar"], ["foryou", "notifications"], ["connections", "settings"],
  ] as const) {
    if (entries[child].active && !direct(child) && (rail || !secondary.some((n) => n.id === child))) entries[parent].active = true;
  }
  // Meeting-Notizen gehören seit 13.12.2026 zu Calendar (neben Calls), nicht mehr als Reiter in die Library.
  if (route.name === "meetings" && !direct("calls") && (rail || !secondary.some((n) => n.id === "calls"))) entries[navCommandVisible("calls") ? "calendar" : "library"].active = true;
  // In der Symbolspalte gehören Seiten zur Library (13.12.2026: dort war sonst nichts markiert). In der beschrifteten
  // Leiste ist die Seite selbst im Seitenbaum markiert, ein zweiter Bereich dazu verwirrt nur.
  if (route.name === "page" && !entries.home.active && rail) entries.library.active = true;
  // Kleine Fensterhöhe oder viele Bereiche: was oben nicht passt, steht hinter „More“; Trash und Settings bleiben unten.
  const railRef = useRef<HTMLDivElement>(null);
  // Ohne Messung zählt die Fensterhöhe (vorher: alles oben, bis der erste ResizeObserver-Rückruf kam – in WebKit ragte
  // „Customers“ bei 900 × 600 so kurz aus der Leiste). Gemessen wird gleich beim Einhängen und bei jeder Größenänderung.
  const [railHeight, setRailHeight] = useState<number | undefined>(() => (typeof window === "undefined" ? undefined : window.innerHeight));
  useLayoutEffect(() => {
    const el = railRef.current;
    if (!el) return;
    const measure = () => { if (el.clientHeight) setRailHeight(el.clientHeight); };
    measure();
    window.addEventListener("resize", measure);
    const ro = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(measure);
    ro?.observe(el);
    return () => { window.removeEventListener("resize", measure); ro?.disconnect(); };
  }, [railOnly]);
  const [moreAt, setMoreAt] = useState<{ x: number; y: number } | undefined>();
  const closeMore = useCallback(() => setMoreAt(undefined), []);
  useEffect(() => setMoreAt(undefined), [route]);
  // Bei wenig Höhe rollt die Bereichsliste: der offene Bereich bleibt samt seiner gewählten Unterseite sichtbar.
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      const nav = railRef.current;
      if (!nav || nav.scrollHeight <= nav.clientHeight) return;
      const open = [...nav.querySelectorAll<HTMLElement>('[aria-current="page"]')].at(-1);
      open?.scrollIntoView({ block: "nearest" });
    });
    return () => cancelAnimationFrame(frame);
  }, [route, railOnly]);
  const onNavMenu = (id: NavID) => (e: React.MouseEvent) => {
    e.preventDefault();
    setNavMenu({ id, x: e.clientX, y: e.clientY, opener: e.currentTarget as HTMLElement });
  };
  // Einträge ziehen: umsortieren und zwischen oben und Fuß verschieben (pro Gerät gemerkt, wie Anpinnen/Ausblenden).
  const navDragging = useRef<NavID | undefined>(undefined);
  const [navDrop, setNavDrop] = useState<{ id: NavID; side: "before" | "after" } | undefined>();
  const navDrag = (id: NavID, list: "top" | "footer", go: () => void) => {
    const navSide = (e: DragEvent<HTMLElement>): "before" | "after" => {
      const r = e.currentTarget.getBoundingClientRect();
      // The areas read down. The tools at the bottom of the open sidebar read across.
      return (!rail && list === "footer" ? e.clientX < r.left + r.width / 2 : e.clientY < r.top + r.height / 2) ? "before" : "after";
    };
    return {
      draggable: true,
      onDragStart: (e: DragEvent<HTMLElement>) => {
        noteDragStart(e);
        navDragging.current = id;
        if (id !== "search") beginDock(e, { route: id === "home" && homePage ? { name: "page", id: homePage } : navRoute(id) });
        e.dataTransfer.setData(NAV_DRAG_TYPE, id);
        e.dataTransfer.effectAllowed = "move";
      },
      onDragEnd: () => {
        navDragging.current = undefined;
        setNavDrop(undefined);
      },
      onDragOver: (e: DragEvent<HTMLElement>) => {
        if (!navDragging.current) return;
        e.preventDefault();
        // auf sich selbst: Ablegen erlauben (wird zum Klick, siehe onDrop), aber keine Einfügemarke
        if (navDragging.current === id) return;
        e.dataTransfer.dropEffect = "move";
        const side = navSide(e);
        if (navDrop?.id !== id || navDrop.side !== side) setNavDrop({ id, side });
      },
      onDragLeave: () => setNavDrop((d) => (d?.id === id ? undefined : d)),
      onDrop: (e: DragEvent<HTMLElement>) => {
        const moved = navDragging.current;
        // BSD-628: Seite aus der Position des Drops selbst (wie onDragOver), nicht aus dem React-Zustand – unter Last kam
        // der Drop vor dem Neuzeichnen nach dem letzten dragover an, der Zustand war alt (oder leer) und der Eintrag
        // landete „before“ statt „after“ (wie beim Seitenbaum, onDrop oben).
        const side = navSide(e);
        navDragging.current = undefined;
        setNavDrop(undefined);
        if (!moved) return;
        e.preventDefault();
        if (moved === id) {
          if (releasedAsClick(e)) go();
          return;
        }
        const ids = list === "top" ? layout.top : layout.footer;
        const before = side === "before" ? id : ids[ids.indexOf(id) + 1];
        changeNav((p) => moveNav(p, moved, list, before === moved ? ids[ids.indexOf(moved) + 1] : before, { advanced, ai, workspace: !railOnly }));
      },
    };
  };
  const dropClass = (id: NavID) => (navDrop?.id === id ? ` nav-drop-${navDrop.side}` : "");
  // Ein Knopf der Icon-Leiste: Bereiche oben mit Namen unter dem Icon (15.12.2026), Werkzeuge unten nur mit Icon; der
  // Name steht zusätzlich im Tooltip (mit Taste) und für Screenreader im Label.
  // `named`: als Zeile im „More“-Menü, mit Namen neben dem Icon.
  const railButton = (n: NavEntry, list: "top" | "footer", named = false, testID?: string) => (
    <button key={n.id} data-nav-id={n.id} data-testid={testID} type="button" className={named ? "menu-item" : "icon-btn ghost nav-icon rail-btn" + (list === "top" && labelled ? " rail-named" : "") + dropClass(n.id)} aria-label={n.badge ? `${n.name}, ${n.badgeLabel ?? n.badge}` : n.name} title={n.key ? `${n.name} (${n.key})` : jumpOf(n.id) ? `${n.name} (G ${jumpOf(n.id)!.toUpperCase()})` : n.name}
      aria-current={n.active ? "page" : undefined} {...(n.id === "search" && !railOnly ? {} : { onContextMenu: onNavMenu(n.id), "aria-keyshortcuts": "Shift+F10", ...navDrag(n.id, list, n.go) })}
      // Mit der Maus gewählt: der Fokus bleibt nicht auf dem Symbol, sonst öffnet Enter nach j/k wieder den Bereich statt
      // der gewählten Zeile (Home, Tasks, Customers, Calls). Mit der Tastatur gewählt (detail 0) bleibt er in der Leiste.
      onClick={(e) => { n.go(); if (e.detail > 0) e.currentTarget.blur(); }}>
      <Icon name={n.icon} filled={n.active && FILLABLE.has(n.icon)} {...(n.cut ? { cut: n.cut } : {})} size={18} />
      {named ? n.name : list === "top" && (!rail || labelled) ? <span className="rail-label" aria-hidden="true">{n.name}</span> : null}
      {n.badge ? <span className="nav-icon-badge" aria-hidden="true">{n.badge}</span> : null}
    </button>
  );
  // BSD-422: Überfahren oder Tastaturfokus zeigt, was genau los ist (Speicherort, Zustand, Dateien, Uhr, Warnungen);
  // Klick öffnet Einstellungen → Sync. Solange alles in Ordnung ist, steht hier nichts zu sehen: nur Screenreader lesen es.
  // Wer mit eigenem Zugang da ist, hat keinen Link geöffnet.
  const guestLabel = memberServer ? "Shared with you" : "Shared link";
  const concern = syncConcern(status, guest), files = assetsLabel(status.assets);
  const statusText = [concern, files].filter(Boolean).join(" · ");
  const statusData = { "data-testid": "sync-status", "data-state": status.state, "data-sync": status.sync ?? status.state, "data-assets": files || undefined };
  const syncLines = statusText ? syncDetails(status, syncConfig.get()?.url, isGuest()) : [];
  const dot = <span className={"dot" + (concern && status.state !== "offline" && !serverRestarting(status) ? " error-dot" : "")} aria-hidden="true" />;
  const syncStatus = !statusText ? <span className="sr-only" {...statusData}>{guest && status.state === "memory" ? guestLabel : SYNC_LABEL[status.state]}</span> : (
    // Ein Gast hat keine Einstellungen: der Stand steht nur da (die Karte daneben nennt den Server).
    <div {...statusData} className={guest ? "synced t-meta" : "synced"} aria-describedby="sync-card" aria-label={`Sync status: ${statusText}`} role={guest ? "note" : "group"} tabIndex={guest ? 0 : undefined}>
      {guest ? <>{dot}<span className="synced-text">{statusText}</span></> : <BasedNavRow label={statusText} icon={dot} onClick={() => onNavigate({ name: "settings", page: "sync" })} />}
    </div>
  );
  // Karte neben (nicht in) dem Status: der Status kürzt seinen Text (overflow hidden), Tests lesen seinen Text.
  const syncCard = syncLines.length ? (
    <div className="sync-card" id="sync-card" role="tooltip" aria-label={syncLines.map(l => l.label + ": " + l.value).join(". ")} data-testid="sync-card">
      {syncLines.map((l, i) => (
        <div key={l.label + i} className="sync-card-row"><span className="sync-card-label">{l.label}</span><span className="sync-card-value">{l.value}</span></div>
      ))}
    </div>
  ) : null;
  const menuSection = menu ? outline?.nodes[menu.id]?.section : undefined;

  // „Show sidebar“: im schmalen Fenster oben links über der Seite, sonst (⌘\) oben in der Icon-Leiste. Überfahren
  // zeigt die Leiste schwebend, ein Klick stellt sie wieder hin (schmal: hält sie offen).
  // Platz oben: Höhe der Leiste ohne Rand (2 × 12), „Create“ (40 + 4 + 8), „Show sidebar“ und die Fußknöpfe.
  // Namen unter den Icons nur, wenn alle Bereiche damit hineinpassen; sonst (niedriges Fenster) wieder reine Icons, damit
  // nichts hinter „More“ verschwindet, nur weil die Namen Platz brauchen.
  const railRoom = railHeight === undefined ? Infinity : railHeight - 24 - 52 - (railOnly ? RAIL_PITCH : 0) - layout.footer.length * RAIL_PITCH;
  // In der schmalen Höhe 44 statt 52 für die sieben Bereiche, auch mit der zusätzlichen Taste zum Aufklappen.
  const compactNames = options.railLabels && !tiny && (railTop.length <= 7 || layout.footer.length < 3) && railRoom < railTop.length * RAIL_PITCH_NAMED && railRoom >= railTop.length * (RAIL_PITCH + 4);
  const labelled = options.railLabels && (compactNames || railRoom >= railTop.length * RAIL_PITCH_NAMED);
  const railFit = railRoom === Infinity ? Infinity : Math.floor(railRoom / (compactNames ? RAIL_PITCH + 4 : labelled ? RAIL_PITCH_NAMED : RAIL_PITCH));
  const activeNav = railTop.find((id) => entries[id].active);
  const fold = foldRail(railTop, rail ? railFit : Infinity, activeNav, secondary.length > 0);
  const showButton = (className: string) => (
    <button type="button" className={className} aria-label="Show sidebar" title={`Show sidebar (${keyLabel("\\")})`} data-testid="sidebar-show"
      aria-expanded={narrow ? pinned : undefined}
      onMouseEnter={peekOpen} onMouseLeave={peekClose} onClick={() => {
        if (narrow) { setPinned((p) => !p); return; }
        sidebarSize.setHidden(false);
        setHidden(false);
      }}>
      <Icon name="sidebar" size={18} />
    </button>
  );
  // Bereiche der offenen Leiste; ein seltenerer Bereich steht nur da, solange er offen ist. Ist er der einzige (Beta: nur
  // Meetings), steht er immer da: ein „More“ mit einem Eintrag wäre ein Umweg.
  const shownArea = (n: NavEntry) => !rail && (n.active || secondary.length === 1);
  // Elija 24.12.2026 („immer zur gleichen Position, außer ich klappe etwas aus“): Ein seltenerer Bereich bekommt, solange
  // er offen ist, keine zusätzliche Zeile mehr (alles darunter rutschte eine Zeile tiefer). Er steht auf dem Platz von
  // „More“, das daneben als Symbol bleibt. Gibt es nur einen, steht er wie bisher immer da.
  const openMore = secondary.length > 1 ? secondary.find(shownArea) : undefined;
  const areaRows = [...layout.top.map((id) => entries[id]), ...secondary.filter((n) => shownArea(n) && n !== openMore)];
  const MORE_TEST: Partial<Record<NavID, string>> = { calls: "sidebar-meetings", customers: "sidebar-people", drive: "sidebar-drive", graph: "sidebar-graph" };
  const inMore = [...fold.more.map((id) => entries[id]), ...secondary.filter((n) => !shownArea(n))];
  const toggleMore = (el: HTMLElement) => { const r = el.getBoundingClientRect(); setMoreAt((m) => (m ? undefined : { x: r.right + 4, y: r.top })); };
  const navigation = rail ? (
      <div className="rail" data-compact-names={compactNames || undefined} data-testid="rail" ref={railRef}>
        {showButton("icon-btn ghost rail-btn rail-show")}
        {options.create && <HeadAction id="create" className="icon-btn ghost nav-icon rail-btn rail-create" title="Create (C)" testID="rail-create" onClick={onCreate}>
          <Icon name="plus" size={20} />
        </HeadAction>}
        {fold.shown.map((id) => railButton(entries[id], "top"))}
        {inMore.length ? (
          <span className="rail-more">
            <BasedIconButton label="More areas" menu={{ expanded: moreAt !== undefined }} icon={<Icon name="more" />} testID="rail-more" onClick={toggleMore} />
          </span>
        ) : null}
        <span className="rail-gap" aria-hidden="true" />
        <div className="rail-tools" role="group" aria-label="Workspace tools">{layout.footer.map((id) => railButton(entries[id], "footer"))}</div>
      </div>
  ) : (
      <div className="workspace-nav" role="group" aria-label="Areas" data-testid="rail" ref={railRef}>
        {areaRows.map((n) => railButton(n, "top"))}
        {inMore.length ? (
          <span className={"rail-more" + (openMore ? " rail-more-open" : "")}>
            {openMore ? railButton(openMore, "top") : null}
            <HeadAction id="more" className="icon-btn ghost nav-icon rail-btn" title="More areas" testID="rail-more" expanded={moreAt !== undefined} onClick={toggleMore}>
              {openMore ? <Icon name="more" size={18} /> : <><Icon name="more" size={18} /><span className="rail-label">More</span><Icon name="right" size={14} /></>}
            </HeadAction>
          </span>
        ) : null}
      </div>
  );
  return (
    <>
    {tiny ? (
      <>
        <div className="sidebar-peek-zone" aria-hidden="true" data-testid="sidebar-peek-zone" onMouseEnter={peekOpen} onMouseLeave={peekClose} />
        {showButton("sidebar-show icon-btn ghost")}
      </>
    ) : null}
    <nav className={"sidebar" + (tiny && floating ? " peek" : railOnly ? (floating ? " view-peek" : " rail-only") : "")} aria-label="Workspace" hidden={route.name === "settings" || (tiny && !floating)} data-picked={picked.size || undefined}
      onMouseEnter={tiny ? peekOpen : undefined} onMouseLeave={tiny ? peekClose : undefined}>
      {rail && navigation}
      <div className="sidebar-view" onMouseEnter={railOnly ? peekOpen : undefined} onMouseLeave={railOnly ? peekClose : undefined}>
      <div className="workspace-head">
        {guest ? <span className="t-label guest-workspace" data-testid="guest-workspace" title={[guestWorkspaceName(), "On the server, not on this device"].filter(Boolean).join(" · ")}>{guestWorkspaceName() ?? "Shared pages"}</span> :
          <WorkspaceMenu name={outline?.workspaceName.trim() || "Workspace"} route={route} navigate={onNavigate} customize={() => { requestSettingsSection("areas"); onNavigate({ name: "settings", page: "sidebar" }); }} />}
        {guest || !navPrefs.hidden.includes("search") ? <HeadAction id="search" className="icon-btn ghost sidebar-search" title={`Search (${keyLabel("k")})`} onClick={onQuickFind}><Icon name="search" size={16} /></HeadAction> : null}
        {/* sichtbarer Knopf zum Ausblenden – das Kürzel allein findet niemand (und ⌘\ gibt es nicht auf jeder Tastatur) */}
        <button type="button" className="sidebar-hide icon-btn ghost" data-testid="sidebar-hide"
          aria-label={hidden ? "Keep sidebar open" : "Hide sidebar"} title={hidden ? "Keep sidebar open" : `Hide sidebar (${keyLabel("\\")})`}
          onClick={() => {
            sidebarSize.setHidden(!hidden);
            setHidden(!hidden);
          }}>
          <Icon name="sidebar" size={18} />
        </button>
      </div>
      {!guest && options.create ? <HeadAction id="create" className="sidebar-create" size={options.actions} title="Create (C)" testID={railOnly ? "sidebar-create" : "rail-create"} onClick={onCreate}>
        <Icon name="plus" size={16} />Create
      </HeadAction> : null}
      {AI_OPTION && !guest && (!ai || homePage) && !todayBeside ? <BasedNavRow label={TODAY_NAME} current={ai && route.name === "home"} icon={<Icon name="board" size={16} />} onClick={() => onNavigate(ai ? { name: "home" } : { name: "settings", page: "editor" })} testID="sidebar-dashboard" /> : null}
      <RecordingPill onOpenPage={onOpenPage} />
      {!rail && !guest && navigation}
      {todayBeside && entries.home.active ? (
        <AreaFamily label="Home">
          {route.name === "home" ? <AreaPlace name={TODAY_NAME} /> : null}
          <BasedNavRow label="Home" icon={<Icon name="home" size={16} />} current={route.name !== "home"} onClick={entries.home.go} testID="family-home" />
          <BasedNavRow label={TODAY_NAME} icon={<Icon name="board" size={16} />} current={route.name === "home"} onClick={() => onNavigate({ name: "home" })} testID="sidebar-dashboard" />
        </AreaFamily>
      ) : null}
      {openTop ? <AreaName name={entries[openTop].name} /> : null}
      {route.name === "agent" ? <LiveState key="run" client={client}>{({ agents }) => <AreaPlace name={agents?.runs.find((r) => r.id === route.id)?.data.title ?? ""} />}</LiveState> : null}
      {familyMode && route.name === "project" ? <AreaFamily label="Projects">
        <BasedNavRow label="All projects" icon={<Icon name="folder" size={16} />} onClick={entries.projects.go} testID="family-projects" />
        <LiveState client={client}>{({ agents }) => <>{agents?.projects.filter(p => p.data.status === "active" || p.id === route.id).map(p =>
          <BasedNavRow key={p.id} label={p.name} current={p.id === route.id} onClick={() => onNavigate({ name: "project", id: p.id })} />)}</>}</LiveState>
      </AreaFamily> : null}
      {familyOf?.parent === "team" ? <LiveState key="team" client={client}>{({ agents }) => <TeamPlaces snap={agents} route={route} onNavigate={onNavigate} />}</LiveState>
        : familyOf?.parent === "tasks" ? <LiveState key="tasks" client={client}>{({ agents }) => <TasksPlaces snap={agents} route={route} onNavigate={onNavigate} ai={ai} />}</LiveState>
        : calendarPlaces ? <CalendarPlaces route={route} onNavigate={onNavigate} /> : null}
      {familyOf && familyOf.parent !== "team" && !calendarPlaces && (familyRows.length || (familyOf.own && openChild && familyHead)) ? (
        <AreaFamily label={entries[familyOf.parent].name}>
          {familyHead && !openChild ? <AreaPlace name={familyOf.label} /> : null}
          {!familyHead ? null : <BasedNavRow label={familyOf.label} icon={<Icon name={entries[familyOf.parent].icon} size={16} />} current={!openChild} onClick={entries[familyOf.parent].go} testID={"family-" + familyOf.parent} />}
          {/* Neben Unterseiten ohne Zeichen (Reiter von Tasks und Agents) stehen auch diese Zeilen ohne. */}
          {familyRows.map((n) => <BasedNavRow key={n.id} label={n.name} {...(subFilled || ownPlaces ? {} : { icon: <Icon name={n.icon} size={16} /> })} current={n.active} onClick={n.go} testID={"family-" + n.id} />)}
        </AreaFamily>
      ) : null}
      {/* Elija 24.12.2026: Die Leiste bleibt in jedem Bereich gleich. Was ein Bereich selbst braucht (Unterseiten,
          Postfächer, Ordner), steht in seiner eigenen Spalte daneben (shell/areaSidebar.tsx, AreaColumn). */}
      {editTeamspace ? (
        <TeamspaceDialog key={editTeamspace.id ?? "new"} client={client} teamspace={editTeamspace} onClose={() => setEditTeamspace(undefined)} onSaved={() => {
          // neuer Teamspace ist sichtbar: „Teamspaces“ aufklappen
          if (collapsed.has("teamspaces")) toggleSection("teamspaces");
        }} />
      ) : null}
      <VirtualList
        className="tree"
        role="tree"
        aria-label="Pages"
        count={rows.length}
        overscan={3}
        rowHeight={height}
        rowKey={(i) => rows[i]!.key}
        renderRow={renderRow}
        revealIndex={reveal}
      />
      {/* Gast-Tab: statt der Bereiche des Besitzers nur der Weg hinaus in den eigenen Workspace – und der Papierkorb,
          sobald der Gast selbst etwas gelöscht hat (Runde 3): der Server lässt ihm genau das, er holt es dort zurück.
          An älteren Servern verschwindet Gelöschtes nach dem nächsten Sync; dort bleibt die Zeile weg, sie blitzte nur
          kurz auf und führte in eine leere Liste. */}
      {guest ? (
        <div className="area-section sidebar-files" role="group" aria-label="Shared view">
          {guestKeepsTrash() && outline?.trash.length ? <BasedNavRow label="Trash" icon={<Icon name="trash" size={16} />} current={route.name === "trash"} onClick={() => onNavigate({ name: "trash" })} testID="guest-trash" /> : null}
          <BasedNavRow label="Open Based" icon={<Icon name="home" size={16} />} onClick={() => leaveGuest()} testID="guest-leave" />
        </div>
      ) : null}
      {/* Mitglied mit eigenem Konto (24.12.2026): Passwort, zweiter Faktor, abmelden. Gäste über einen Link sehen nichts davon.
          Eigene Zeile: neben „Open Based“ kürzten sich beide gegenseitig. */}
      {memberServer ? <div><MemberAccount server={memberServer} unsent={() => (client.getState().status.unsent ? client.unsentText() : undefined)} onSignedOut={() => leaveGuest()} /></div> : null}
      {onImportStatus && !guest ? <HybridImportPill onOpen={onImportStatus} /> : null}
      <div className="sidebar-foot">
        {!rail && !guest ? <div className="workspace-tools" role="group" aria-label="Workspace tools">
          {layout.footer.map((id) => railButton(entries[id], "footer"))}
        </div> : null}
        <div className="synced-row">{syncStatus}{syncCard}</div>
      </div>
      </div>
      {moreAt && inMore.length ? (
        <MoreMenu at={moreAt} onClose={closeMore}>{inMore.map((n) => railButton(n, "top", true, MORE_TEST[n.id]))}</MoreMenu>
      ) : null}
      {navMenu ? (
        <NavMenu menu={navMenu} shown={layout} searchTop={navPlace("search", navPrefs, { advanced, ai })} advanced={advanced} ai={ai} prefs={navPrefs} onClose={closeNavMenu}
          onPin={() => changeNav((p) => pinNav(p, navMenu.id))} onUnpin={() => changeNav((p) => unpinNav(p, navMenu.id))} onHide={() => changeNav((p) => hideNav(p, navMenu.id))}
          onToggle={(id, on) => changeNav((p) => (on ? showNav(p, id) : hideNav(p, id)))}
          onLower={() => changeNav((p) => moveNav(p, navMenu.id, "footer", undefined, { advanced, ai, workspace: !railOnly }))}
          onReset={resetSidebar} />
      ) : null}
      {menu && picked.size > 1 && picked.has(menu.id) ? (
        <BulkMenu
          menu={menu}
          count={picked.size}
          guest={!guest ? undefined : [...picked].every((id) => guestAccess(id) === "edit") ? "edit" : "read"}
          allFavorite={[...picked].every((id) => outline?.favorites.includes(id))}
          onClose={() => setMenu(undefined)}
          onFavorite={(on) => void client.command({ op: "favorite", ids: [...picked], on })}
          onDuplicate={() => void client.command({ op: "duplicate", ids: [...picked] })}
          onMove={() => setMoving([...picked])}
          onOpenTabs={() => asNewTabs(() => [...picked].forEach((id) => onOpenPage(id)))}
          onCopyLinks={() => void copyPageLinks([...picked])}
          onTrash={() => {
            const ids = [...picked];
            clearPicked();
            moveToTrash(ids);
          }}
        />
      ) : menu ? (
        <PageMenu
          menu={menu}
          guest={guestAccess(menu.id)}
          favorite={outline?.favorites.includes(menu.id) ?? false}
          canNest={outline?.nodes[menu.id]?.kind === "page"}
          onClose={() => setMenu(undefined)}
          onFavorite={(on) => void client.command({ op: "favorite", ids: [menu.id], on })}
          onRename={outlineNode(outline, menu.id)?.nameLocked ? undefined : () => setRenaming(menu.key)}
          onAdd={() => void addInside(menu.id)}
          onMove={() => setMoving([menu.id])}
          onDuplicate={() => void client.command({ op: "duplicate", ids: [menu.id] })}
          onTemplate={navCommandVisible("templates") ? () => onNavigate({ name: "templates", from: menu.id }) : undefined}
          onOpenWindow={() => void openPageWindow(routeToHash({ name: "page", id: menu.id }), client.getState().titles.get(menu.id) ?? "")}
          onOpenTab={() => asNewTabs(() => onOpenPage(menu.id))}
          onOpenSplit={() => asSplit(() => onOpenPage(menu.id))}
          onCopyLink={() => void copyPageLinks([menu.id])}
          onExport={(format) => void exportFromMenu(client, menu.id, format)}
          isHome={homePage === menu.id}
          mayBeHome={outline?.nodes[menu.id] !== undefined}
          onHome={(on) => {
            startPage.set(on ? menu.id : undefined);
            if (on) onOpenPage(menu.id);
            else onNavigate({ name: "home" });
          }}
          dashboard={ai}
          quickMoves={(outline?.nodes[menu.id] && outline.nodes[menu.id]!.parent === undefined ? outline?.sections ?? [] : []).filter((x) => x.id !== menuSection).map((x) => ({ id: x.id, label: `Move to ${x.name}` }))}
          onQuickMove={(section) => void runUndoable(client, { op: "moveToSection", ids: [menu.id], section }, movedText(1, outline?.sections.find((x) => x.id === section)?.name ?? "Private"))}
          onTrash={() => moveToTrash([menu.id])}
        />
      ) : null}
      {moving && outline ? <LiveState client={client}>{(state) => <MoveDialog client={client} state={state} ids={moving} onClose={() => setMoving(undefined)} onMoved={() => clearPicked()} />}</LiveState> : null}
      {deleteTeamspace ? <DeleteTeamspaceDialog client={client} {...deleteTeamspace} onClose={() => setDeleteTeamspace(undefined)} /> : null}
      <div
        className="sidebar-resize"
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize sidebar"
        aria-valuemin={SIDEBAR_MIN}
        aria-valuemax={SIDEBAR_MAX}
        aria-valuenow={width}
        tabIndex={0}
        title={`Drag to resize · Double-click to reset (${keyLabel("\\")} to hide)`}
        data-testid="sidebar-resize"
        onPointerDown={(e) => {
          e.preventDefault();
          drag.current = { x: e.clientX, w: width };
          document.documentElement.dataset.dragging = "";
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          if (drag.current) resize(drag.current.w + e.clientX - drag.current.x);
        }}
        onPointerUp={() => {
          drag.current = undefined;
          delete document.documentElement.dataset.dragging;
        }}
        onPointerCancel={() => {
          drag.current = undefined;
          delete document.documentElement.dataset.dragging;
        }}
        onLostPointerCapture={() => {
          drag.current = undefined;
          delete document.documentElement.dataset.dragging;
        }}
        onDoubleClick={(e) => {
          e.preventDefault();
          resize(SIDEBAR_DEFAULT);
        }}
        data-arrow-nav="off"
        onKeyDown={(e) => {
          if (e.key === "ArrowLeft") resize(width - 16);
          else if (e.key === "ArrowRight") resize(width + 16);
        }}
      />
    </nav>
    </>
  );
}

/** Einrückung; ab der fünften Ebene nur noch Drittel-Schritte, damit auch tief verschachtelte Seiten (BSD-301) ihren
 *  Titel zeigen statt nur Pfeil und Symbol. */
const indent = (depth: number) => `calc(${depth <= 4 ? depth : 4 + (depth - 4) / 3} * var(--space-4) + var(--space-3))`;

type PageRowData = Extract<SidebarRow, { kind: "page" }>;

interface RowActions {
  open: (id: string) => void;
  pick: (id: string, mode: "toggle" | "range", key: string) => void;
  toggle: (id: string) => void;
  add: (id: string) => void;
  menu: (id: string, x: number, y: number, key: string) => void;
  rename: (id: string, title: string) => void;
  cancelRename: () => void;
  dragStart: (e: DragEvent<HTMLElement>, row: PageRowData) => void;
  dragEnd: () => void;
  dragOver: (e: DragEvent<HTMLElement>, row: PageRowData) => void;
  drop: (e: DragEvent<HTMLElement>, row: PageRowData) => void;
}

interface RowProps {
  client: StoreClient;
  act: { readonly current: RowActions };
  row: PageRowData;
  style: CSSProperties;
  icon: string | undefined;
  active: boolean;
  /** Die offene Seite steht schon an einer anderen Stelle gefüllt (Favorites und Baum). */
  again: boolean;
  picked: boolean;
  favorite: boolean;
  renaming: boolean;
  dropClass: string;
  /** Gast ohne Bearbeiten-Rolle: kein „Add a page inside“. */
  canAdd: boolean;
}

/** `row` und `style` entstehen bei jedem Aufbau der Liste neu, meist mit demselben Inhalt. */
const sameFields = (a: object, b: object) => a === b || (Object.keys(a).length === Object.keys(b).length && Object.entries(a).every(([k, v]) => Object.is(v, (b as Record<string, unknown>)[k])));
const sameRow = (a: RowProps, b: RowProps) => (Object.keys(b) as (keyof RowProps)[]).every((k) => (k === "row" || k === "style" ? sameFields(a[k], b[k]) : Object.is(a[k], b[k])));

/** Was im Eingang auf eine Antwort wartet, als Zahl: gezählt wird nur, wenn sich die Meldungen geändert haben. */
function usePersonalCount(client: StoreClient): number {
  const seen = useRef<{ list: unknown; count: number }>({ list: undefined, count: 0 });
  return useShell(client, (s) => {
    const list = s.agents?.notifications;
    if (list !== seen.current.list) seen.current = { list, count: forYouCount(list ?? []) };
    return seen.current.count;
  });
}

/** Export aus dem Seitenmenü: es ist da schon zu, also sagt der Hinweis, wenn nichts oder nicht alles kam. */
export async function exportFromMenu(client: Pick<StoreClient, "exportPage">, id: string, format: "markdown" | "html"): Promise<void> {
  try {
    const file = await client.exportPage(id, format);
    if (file.missingAttachments) copyNote(`Not exported. ${file.summary} Open the page and choose Export… to download it anyway.`);
    else download(file);
  } catch (e) { copyNote(`Couldn’t export this page. ${e instanceof Error ? e.message : String(e)}`); }
}

/** Eine eigene App: öffnet ihre erste Seite. Umbenennen, ordnen und löschen stehen in der App selbst und unter „Apps“. */
function AppRow({ row, style, active, onOpen }: { row: Extract<SidebarRow, { kind: "app" }>; style: CSSProperties; active: boolean; onOpen: () => void }) {
  const showMenu = (el: HTMLElement) => {
    const trigger = el.querySelector<HTMLButtonElement>("button[aria-haspopup=menu]");
    trigger?.focus();
    if (trigger?.getAttribute("aria-expanded") !== "true") trigger?.click();
  };
  return (
    <div role="treeitem" aria-level={1} aria-selected={active} aria-label={row.name} tabIndex={active ? 0 : -1} data-row="" data-testid="sidebar-app"
      className={"tree-row" + (active ? " active" : "")} style={{ ...style, paddingLeft: indent(0) }}
      onContextMenu={e => { e.preventDefault(); e.stopPropagation(); showMenu(e.currentTarget); }}
      onClick={e => { if (e.currentTarget.contains(e.target as Node) && !(e.target as Element).closest("button")) onOpen(); }}
      onKeyDown={e => {
        if (e.target !== e.currentTarget) return;
        if (e.key === "Enter") onOpen();
        if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) {
          e.preventDefault();
          e.stopPropagation();
          showMenu(e.currentTarget);
        }
      }}>
      <span className="twisty" aria-hidden="true" />
      <span className="tree-icon" aria-hidden="true"><Icon name={appIcon(row.icon)} size={16} /></span>
      <span className="tree-title" title={row.name}>{row.name}</span>
      <BasedMenu label={"Actions for " + row.name} icon={<Icon name="more" size={16} />} variant="ghost" align="end" items={[
        { label: "Open", onSelect: onOpen },
        { label: "Remove from sidebar", description: "Keep in Apps", onSelect: () => showSidebarApp(row.id, false) },
      ]} />
    </div>
  );
}

const PageRow = memo(function PageRow(p: RowProps) {
  const { row } = p, title = useTitle(p.client, row.id) ?? "Untitled";
  // Womit das Umbenennen begann: unverändert verlassen schreibt nichts, auch wenn die Seite inzwischen anders heißt.
  const before = useRef<string | undefined>(undefined);
  if (!p.renaming) before.current = undefined;
  else before.current ??= title === "Untitled" ? "" : title;
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget) return;
    if (e.key === "Enter") p.act.current.open(row.id);
    else if (e.key === " " && e.shiftKey) { e.preventDefault(); p.act.current.pick(row.id, "toggle", row.key); }
    else if (e.key === "ArrowRight" && !row.expanded && !row.leaf) p.act.current.toggle(row.id);
    else if (e.key === "ArrowLeft" && row.expanded) p.act.current.toggle(row.id);
  };
  return (
    <div
      role="treeitem"
      aria-level={row.depth + 1}
      aria-expanded={row.hasChildren || row.expanded ? row.expanded : undefined}
      aria-selected={p.active || p.picked}
      aria-label={title}
      tabIndex={p.active ? 0 : -1}
      className={"tree-row" + (p.again ? " active-again" : p.active ? " active" : "") + (p.picked ? " picked" : "") + p.dropClass}
      data-picked={p.picked ? "" : undefined}
      style={{ ...p.style, paddingLeft: indent(row.depth) }}
      draggable={!p.renaming}
      data-row=""
      onClick={(e) => {
        if (e.shiftKey) {
          e.preventDefault();
          p.act.current.pick(row.id, e.altKey ? "toggle" : "range", row.key);
        } else p.act.current.open(row.id);
      }}
      onKeyDown={onKey}
      onDragStart={(e) => p.act.current.dragStart(e, row)}
      onDragEnd={() => p.act.current.dragEnd()}
      onDragOver={(e) => p.act.current.dragOver(e, row)}
      onDrop={(e) => p.act.current.drop(e, row)}
      onContextMenu={(e) => {
        e.preventDefault();
        p.act.current.menu(row.id, e.clientX, e.clientY, row.key);
      }}
    >
      {row.leaf ? <span className="twisty leaf" aria-hidden="true" /> : <button
        type="button"
        className={"twisty" + (row.expanded ? " open" : "")}
        aria-label={row.expanded ? "Collapse" : "Expand"}
        tabIndex={-1}
        onClick={(e) => {
          e.stopPropagation();
          p.act.current.toggle(row.id);
        }}
      >
        <Icon name="right" size={14} />
      </button>}
      <span className="tree-icon" aria-hidden="true"><IconView icon={p.icon} fallback={<PageTile database={row.database} />} /></span>
      {p.renaming ? (
        <input
          className="tree-rename"
          aria-label="Page name"
          defaultValue={before.current}
          autoFocus
          onClick={(e) => e.stopPropagation()}
          onFocus={(e) => e.currentTarget.select()}
          onBlur={(e) => { if (e.currentTarget.value === before.current) p.act.current.cancelRename(); else p.act.current.rename(row.id, e.currentTarget.value); }}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (composing(e)) return;
            if (e.key === "Enter") e.currentTarget.blur();
            else if (e.key === "Escape") p.act.current.cancelRename();
          }}
        />
      ) : (
        <span className="tree-title" title={title}>{title}</span>
      )}
      <span className="tree-actions">
        <button
          type="button"
          className="tree-action"
          aria-label={`Actions for ${title}`}
          title={p.canAdd ? "Delete, rename, favorite…" : "Open, copy link, export…"}
          tabIndex={-1}
          onClick={(e) => {
            e.stopPropagation();
            const r = e.currentTarget.getBoundingClientRect();
            p.act.current.menu(row.id, r.left, r.bottom, row.key);
          }}
        >
          <Icon name="more" size={16} />
        </button>
        {!row.database && !row.leaf && p.canAdd ? (
          <button
            type="button"
            className="tree-action"
            aria-label={`Add a page inside ${title}`}
            title="Add a page inside"
            tabIndex={-1}
            onClick={(e) => {
              e.stopPropagation();
              p.act.current.add(row.id);
            }}
          >
            <Icon name="plus" size={16} />
          </button>
        ) : null}
      </span>
    </div>
  );
}, sameRow);

/** Sammelaktionen für mehrere ausgewählte Seiten (wie Notion). */
/** „Create“ und „Search“ über der Leiste: ein Knopf, je nach Aufbau in der Icon-Leiste oder darüber. */
function HeadAction({ id, className, size, title, testID, expanded, onClick, children }: { id: "create" | "search" | "more"; className: string; size?: string; title: string; testID?: string; /** Öffnet ein Menü (More): offen oder zu. */ expanded?: boolean; onClick: (el: HTMLElement) => void; children: ReactNode }) {
  return <button type="button" className={className} data-size={size} aria-label={{ create: "Create", search: "Search", more: "More areas" }[id]} aria-haspopup={expanded === undefined ? undefined : "menu"} aria-expanded={expanded} title={title} data-testid={testID} data-nav-id={id === "more" ? undefined : id} onClick={(e) => onClick(e.currentTarget)}>{children}</button>;
}

/** Kontextmenü einer Seite: der erste Eintrag hat den Fokus, ↑↓ wandern, Escape und Klick daneben schließen; Escape gibt den Fokus an den Auslöser zurück. */
function useMenuKeys(ref: { current: HTMLElement | null }, onClose: () => void) {
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : undefined;
    ref.current?.querySelector<HTMLButtonElement>("button")?.focus();
    const away = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) close.current(); };
    const keys = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") { close.current(); opener?.focus({ preventScroll: true }); return; }
      if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
      const items = [...(ref.current?.querySelectorAll<HTMLElement>("[role^=menuitem]") ?? [])], i = items.indexOf(document.activeElement as HTMLElement);
      if (!items.length) return;
      e.preventDefault();
      items[e.key === "ArrowDown" ? (i + 1) % items.length : (i <= 0 ? items.length : i) - 1]?.focus();
    };
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", keys);
    return () => { document.removeEventListener("mousedown", away); document.removeEventListener("keydown", keys); };
  }, [ref]);
}

function BulkMenu({ menu, count, guest, allFavorite, onClose, onFavorite, onDuplicate, onMove, onOpenTabs, onCopyLinks, onTrash }: {
  menu: Menu; count: number; guest: "edit" | "read" | undefined; allFavorite: boolean; onClose: () => void;
  onFavorite: (on: boolean) => void; onDuplicate: () => void; onMove: () => void; onOpenTabs: () => void; onCopyLinks: () => void; onTrash: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useMenuKeys(ref, onClose);
  const item = (label: string, icon: IconName, run: () => void) => (
    <button type="button" role="menuitem" className="menu-item" onClick={() => { onClose(); run(); }}>
      <Icon name={icon} size={16} />
      {label}
    </button>
  );
  // BSD-626: wie BSD-288 – unten anstoßend nach oben, höher als das Fenster: rollen.
  const pos = useMenuInWindow(ref, menu);
  return (
    <div ref={ref} role="menu" aria-label={`Actions for ${count} pages`} className="menu" style={pos}>
      <p className="menu-foot t-meta">{count} pages selected</p>
      {guest ? null : item(allFavorite ? "Remove from Favorites" : "Add to Favorites", "star", () => onFavorite(!allFavorite))}
      {guest === "read" ? null : item("Duplicate", "duplicate", onDuplicate)}
      {item("Open in new tabs", "expand", onOpenTabs)}
      {item("Copy links", "link", onCopyLinks)}
      {guest === "read" ? null : item("Move to…", "move", onMove)}
      {guest === "read" ? null : item("Move to Trash", "trash", onTrash)}
    </div>
  );
}

const NO_RECORDING = () => () => undefined;
const NOT_RECORDING = () => undefined;

/** BSD-281: laufende Aufnahme als Pille oben in der Seitenleiste; ein Klick führt zur Seite mit dem Meeting. */
function RecordingPill({ onOpenPage }: { onOpenPage: (id: string) => void }) {
  const host = meetingHost();
  const s = useSyncExternalStore(host?.subscribe ?? NO_RECORDING, host?.getState ?? NOT_RECORDING);
  const page = host?.recordingPage();
  if (!s?.recording || !page) return null;
  const t = Math.max(0, Math.floor(s.elapsed));
  const clock = `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`;
  return (
    <button type="button" className="rec-pill" data-testid="recording-pill" data-paused={s.paused ? "" : undefined} onClick={() => onOpenPage(page)}
      aria-label={`${s.paused ? "Recording paused" : s.transcription === "live" ? "Transcribing" : "Recording"}, ${clock} — open meeting`}>
      <span className="rec-dot" aria-hidden="true" />
      {s.paused ? "Paused" : s.transcription === "live" ? "Transcribing" : "Recording"}
      <span className="t-meta rec-time">{clock}</span>
    </button>
  );
}

/** BSD-281: Rechtsklick auf einen Eintrag der Leiste – oben anpinnen/lösen, ausblenden, und alle Einträge ein-/ausblenden. */
/**
 * BSD-288/625/626: Lage eines Menüs am Mauszeiger, das ganz im Fenster bleibt – stößt es unten an, rückt es nach oben
 * (8 px Rand); ist es höher als das Fenster, rollt es.
 */
function useMenuInWindow(ref: { current: HTMLElement | null }, at: { x: number; y: number }): CSSProperties {
  const [pos, setPos] = useState({ top: at.y, left: at.x });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      const margin = 8;
      const top = Math.max(margin, Math.min(at.y, window.innerHeight - el.offsetHeight - margin));
      const left = Math.max(margin, Math.min(at.x, window.innerWidth - el.offsetWidth - margin));
      setPos(prev => prev.top === top && prev.left === left ? prev : { top, left });
    };
    measure();
    window.addEventListener("resize", measure);
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => { window.removeEventListener("resize", measure); observer.disconnect(); };
  }, [ref, at.x, at.y]);
  return { ...pos, maxHeight: "calc(100vh - var(--space-4))", overflowY: "auto", overscrollBehavior: "contain" };
}

/** „More“ in der Icon-Leiste: die Bereiche, die oben keinen Platz haben, als Menü neben dem Knopf. */
function MoreMenu({ at, onClose, children }: { at: { x: number; y: number }; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Audit A17/A-R7: Esc gibt den Fokus genau an den Knopf „More“ zurück (nicht an die Seite).
    const active = document.activeElement;
    const opener = (active instanceof HTMLElement && active.closest(".rail-more") ? active : document.querySelector<HTMLElement>(".rail-more button, button.rail-more"));
    ref.current?.querySelector<HTMLElement>("[aria-current=page], button")?.focus();
    const away = (e: MouseEvent) => { if (!(e.target as Element | null)?.closest?.("[data-testid=rail-more-menu], .rail-more")) onClose(); };
    const esc = (e: globalThis.KeyboardEvent) => { if (e.key === "Escape") { onClose(); opener?.focus({ preventScroll: true }); } };
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", away); document.removeEventListener("keydown", esc); };
  }, [onClose]);
  const pos = useMenuInWindow(ref, at);
  return <div ref={ref} role="group" aria-label="More areas" className="menu" data-key-layer="" style={pos} data-testid="rail-more-menu">{children}</div>;
}

function NavMenu({ menu, shown, searchTop, advanced, ai, prefs, onClose, onPin, onUnpin, onHide, onToggle, onLower, onReset }: {
  menu: { id: NavID; x: number; y: number; opener: HTMLElement };
  /** Was gerade zu sehen ist (shell/sidebarNav.ts, `shownLayout`); Search steht in der beschrifteten Leiste im Kopf. */
  shown: ReturnType<typeof shownLayout>;
  searchTop: "top" | "footer" | "none";
  advanced: boolean;
  ai: boolean;
  prefs: NavPrefs;
  onClose: () => void;
  onPin: () => void;
  onUnpin: () => void;
  onHide: () => void;
  onToggle: (id: NavID, on: boolean) => void;
  onLower: () => void;
  onReset: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.querySelector<HTMLButtonElement>("button")?.focus();
    const away = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) onClose();
    };
    document.addEventListener("mousedown", away);
    return () => {
      document.removeEventListener("mousedown", away);
    };
  }, [onClose]);
  const run = (f: () => void) => () => {
    onClose();
    f();
  };
  const def = NAV.find((n) => n.id === menu.id)!;
  const visible = new Set<NavID>([...shown.top, ...shown.footer, ...(searchTop !== "none" ? ["search" as const] : [])]);
  const place = shown.top.includes(menu.id) ? "top" : shown.footer.includes(menu.id) ? "footer" : menu.id === "search" ? searchTop : "none";
  // Ohne Seitenbaum bleibt die Library stehen: Weglegen und Ausblenden hätten keine Wirkung und werden nicht angeboten.
  const fixed = (id: NavID) => id === "library" && shown.libraryFixed;
  const pinned = def.home !== "top" && prefs.pinned.includes(menu.id);
  const keyNav = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      onClose();
      menu.opener.focus({ preventScroll: true });
      return;
    }
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const items = [...(ref.current?.querySelectorAll<HTMLButtonElement>("[role^='menuitem']") ?? [])];
    const i = items.indexOf(document.activeElement as HTMLButtonElement);
    items[(i + (e.key === "ArrowDown" ? 1 : items.length - 1)) % items.length]?.focus();
  };
  // BSD-625: wie das Kontextmenü der Seiten (BSD-288) bleibt das Menü ganz im Fenster – die Fußzeile (Library, Trash,
  // Settings) liegt am unteren Rand, dort rückt es nach oben; ist es höher als das Fenster, rollt es.
  const pos = useMenuInWindow(ref, menu);
  return (
    <div ref={ref} role="menu" aria-label={`${def.name} in the sidebar`} className="menu" style={pos} data-testid="nav-menu" onKeyDown={keyNav}>
      {place !== "top" ? <button type="button" role="menuitem" className="menu-item" onClick={run(onPin)}><Icon name="plus" size={16} />Pin to top</button> : null}
      {place === "top" && pinned && !fixed(menu.id) ? <button type="button" role="menuitem" className="menu-item" onClick={run(onUnpin)}><Icon name="back" size={16} />{def.home === "footer" ? "Move back to the bottom" : "Unpin from top"}</button> : null}
      {place === "top" && def.home === "top" && !fixed(menu.id) ? <button type="button" role="menuitem" className="menu-item" onClick={run(onLower)}><Icon name="back" size={16} />Move to the bottom</button> : null}
      {menu.id !== "settings" && !fixed(menu.id) && <button type="button" role="menuitem" className="menu-item" onClick={run(onHide)}><Icon name="close" size={16} />Hide from sidebar</button>}
      {prefs.pinned.length || prefs.hidden.length || prefs.lowered?.length || prefs.order?.length || prefs.footerOrder?.length ? (
        <button type="button" role="menuitem" className="menu-item" onClick={run(onReset)}><Icon name="restore" size={16} />Reset sidebar</button>
      ) : null}
      <div className="menu-sep" role="separator" />
      <span className="menu-label t-meta">Show in sidebar</span>
      {NAV.filter((n) => n.id !== "settings" && !fixed(n.id) && navAvailable(n.id, { advanced, ai })).map((n) => {
        const on = visible.has(n.id);
        return (
          <button key={n.id} type="button" role="menuitemcheckbox" aria-checked={on} className="menu-item" onClick={run(() => onToggle(n.id, !on))}>
            {n.name}<span className="menu-check" aria-hidden="true">{on ? <Icon name="check" size={16} /> : null}</span>
          </button>
        );
      })}
    </div>
  );
}

/**
 * BSD-288: Links auf Seiten (eine pro Zeile) in die Zwischenablage. Seit Etappe 1 (12.12.2026) die eine Adresse
 * `based://page/<id>` statt der Fensteradresse (in der Mac-App `tauri://localhost/#…`, außerhalb nicht zu öffnen):
 * App, Editor, ⌘K und der MCP-Server lösen sie auf. Zum Teilen mit anderen gibt es den Link im Share-Panel.
 */
function copyPageLinks(ids: string[]): Promise<void> {
  return copyWithNote(ids.map((id) => linkOf({ type: "page", id })).join("\n"), ids.length === 1 ? "Link copied." : `${ids.length} links copied.`).then(() => undefined);
}

function PageMenu({ menu, guest, favorite, canNest, onClose, onFavorite, onRename, onAdd, onTrash, onMove, onDuplicate, onTemplate, onOpenWindow, onOpenTab, onOpenSplit, onCopyLink, onExport, isHome, mayBeHome, onHome, dashboard, quickMoves, onQuickMove }: {
  menu: Menu;
  /** Gast-Tab: `edit` darf ändern und löschen, `read` nur öffnen, verlinken, exportieren; `undefined` = Besitzer. */
  guest: "edit" | "read" | undefined;
  favorite: boolean;
  canNest: boolean;
  onClose: () => void;
  onFavorite: (on: boolean) => void;
  onRename: (() => void) | undefined;
  onAdd: () => void;
  onTrash: () => void;
  onMove: () => void;
  onDuplicate: () => void;
  /** Seite als Vorlage behalten (templates/TemplatesScreen.tsx); fehlt, wo es keine Vorlagen gibt. */
  onTemplate: (() => void) | undefined;
  /** BSD-202: in eigenem Fenster (Hülle) bzw. neuem Browser-Fenster. */
  onOpenWindow: () => void;
  /** BSD-288 (wie Swift): neuer Tab, Link kopieren, als Markdown/HTML exportieren. */
  onOpenTab: () => void;
  /** Neben der offenen Ansicht öffnen (geteilte Ansicht, wie ⌥-Klick). */
  onOpenSplit: () => void;
  onCopyLink: () => void;
  onExport: (format: "markdown" | "html") => void;
  /** Diese Seite ist Home bzw. soll es werden (aus: zurück zum Dashboard). */
  isHome: boolean;
  onHome: (on: boolean) => void;
  /** Ein Eintrag einer Datenbank steht nicht im Seitenbaum und kann nicht Home sein. */
  mayBeHome: boolean;
  /** BSD-504: Gibt es ein Dashboard (AI an)? Ohne AI heißt es an der Home-Seite „Remove as Home“ (Home bleibt dann leer, Feedback 20. 11.). */
  dashboard: boolean;
  /** Direkt in einen anderen Abschnitt (Private, Teamspaces) – nur für Seiten der obersten Ebene. */
  quickMoves: { id: string; label: string }[];
  onQuickMove: (section: string) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useMenuKeys(ref, onClose);
  const item = (label: string, icon: IconName, run: () => void) => (
    <button type="button" role="menuitem" className="menu-item" onClick={() => {
      onClose();
      run();
    }}>
      <Icon name={icon} size={16} />
      {label}
    </button>
  );
  // BSD-288: Das Menü bleibt ganz im Fenster – unten anstoßend rückt es nach oben, ist es höher als das Fenster,
  // rollt es (kleinstes Fenster 900 × 600).
  const pos = useMenuInWindow(ref, menu);
  return (
    <div ref={ref} role="menu" aria-label="Page actions" className="menu" style={pos}>
      {guest ? null : item(favorite ? "Remove from Favorites" : "Add to Favorites", "star", () => onFavorite(!favorite))}
      {guest || (!mayBeHome && !isHome) ? null : item(isHome ? (dashboard ? `Use ${TODAY_NAME} as Home` : "Remove as Home") : "Set as Home", "home", () => onHome(!isHome))}
      {guest === "read" || !onRename ? null : item("Rename", "page", onRename)}
      {canNest && guest !== "read" ? item("Add a page inside", "plus", onAdd) : null}
      {guest === "read" ? null : item("Duplicate", "duplicate", onDuplicate)}
      {guest || !onTemplate ? null : item("Save as template…", "template", onTemplate)}
      {item("Open in new tab", "expand", onOpenTab)}
      {item("Open in split view", "split", onOpenSplit)}
      {item("Open in new window", "expand", onOpenWindow)}
      {item("Copy link", "link", onCopyLink)}
      {guest === "read" ? null : item("Move to…", "move", onMove)}
      {guest ? null : quickMoves.slice(0, 4).map((q) => <span key={q.id} style={{ display: "contents" }}>{item(q.label, q.id === PRIVATE ? "lock" : "teamspace", () => onQuickMove(q.id))}</span>)}
      {item("Export as Markdown", "export", () => onExport("markdown"))}
      {item("Export as HTML", "export", () => onExport("html"))}
      {guest === "read" ? null : item("Move to Trash", "trash", onTrash)}
    </div>
  );
}

/** Gibt es einen Zeiger, der schweben kann (Maus, Trackpad)? Ohne `matchMedia` (Tests): ja. */
const canHover = (): boolean => globalThis.matchMedia?.("(hover: hover)")?.matches ?? true;

/** BSD-309: Fenster schmaler als 860 px (dort klappt die Leiste des Bereichs ein, die Icon-Leiste bleibt). */
export const NARROW_WINDOW = "(max-width: 860px)";
/** Handybreite: dort klappt auch die Icon-Leiste ein und schwebt bei Bedarf. */
export const TINY_WINDOW = PHONE_LAYOUT_QUERY;
function useNarrowWindow(media = NARROW_WINDOW): boolean {
  const query = () => globalThis.matchMedia?.(media);
  const [narrow, setNarrow] = useState(() => query()?.matches ?? false);
  useEffect(() => {
    const m = query();
    if (!m) return;
    const f = () => setNarrow(m.matches);
    f();
    m.addEventListener("change", f);
    return () => m.removeEventListener("change", f);
  }, [media]);
  return narrow;
}

/** BSD-422: Zeilen der Sync-Karte am Status in der Seitenleiste – nur, was der Zustand wirklich weiß. */
export function syncDetails(status: ShellState["status"], serverURL: string | undefined, guest = false): { label: string; value: string }[] {
  const out: { label: string; value: string }[] = [];
  let host: string | undefined;
  try { host = serverURL ? new URL(serverURL).host : undefined; } catch { host = serverURL; }
  out.push({ label: "Stored", value: status.state === "memory" || (!status.persistent && status.state !== "starting") ? (status.unsent && host ? "Not on the server yet. Keep this window open." : guest ? "On the server, not on this device" : "In memory only (not saved)") : host ? `This device and ${host}` : "This device only" });
  // Dass beim Gast nichts auf dem Gerät liegt, steht in der Zeile darüber; hier zählt nur der Abgleich.
  const shared = guest && !status.persistent;
  out.push({ label: "Status", value: shared ? syncText({ state: status.sync ?? status.state, ...(status.detail && status.state !== "memory" ? { detail: status.detail.replace(/ · [^·]*$/, "") } : {}) }) : syncText(status) });
  if (!shared && status.sync && status.sync !== status.state) out.push({ label: "Sync", value: SYNC_LABEL[status.sync] });
  if (status.assets) out.push({ label: "Files", value: assetsLabel(status.assets) || "Up to date" });
  if (status.clockSkew) out.push({ label: "Clock", value: clockSkewText(status.clockSkew) });
  for (const w of status.storageWarnings ?? []) out.push({ label: "Warning", value: w });
  return out;
}
