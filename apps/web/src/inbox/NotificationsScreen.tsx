// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Bereich „Notifications“ (Elija 11.12.2026: Aufbau wie Macro): der Eingang für alles, was passiert ist und ihn
// betrifft. Links die Liste – eine Zeile je Sache, nach Zeit gruppiert, ungelesen mit Punkt –, rechts die Vorschau der
// gewählten Zeile. All, Needs you, Ideas, dazu ein Filter, „Clear“ für mehrere auf einmal. Tasten wie bei Macro: j/k wandern,
// Enter öffnet, e erledigt (mit Undo), l/h klappen einen Stapel. Die Daten liegen als Records im Workspace
// (@based/brain inbox/); gerechnet wird in ./model.ts.
import { dateText, sameJSON } from "@based/core";
import { EmptyDesk } from "../screens/Desk.js";
import { offerUndo } from "../shell/pageUndo.js";
import { useBeeper, focusMessage } from "../messenger/session.js";
import { entries, label, byline, type Message } from "../messenger/model.js";
import { Beeper } from "../messenger/Beeper.js";
import { AreaActions } from "../shell/AreaActions.js";
import { ACTION_KEYS } from "../shell/actionKeys.js";
import { InboxRun } from "../team/InboxRun.js";
import { ideaProgress } from "../capture/filing.js";
import { FilingHint, ideaFiling } from "../capture/FilingDialog.js";
import { CaptureTranscript, IdeaStatus, ideaLabel } from "./CaptureTranscript.js";
import { FileCapture } from "./FileCapture.js";
import { MoveDialog } from "../components/MoveDialog.js";
import { INBOX_CATEGORIES, type NotificationData, inboxRows, kindLabel, rowSummary, shortAge, unreadCount, type InboxCategory, type InboxRow } from "@based/brain";
import { AreaKeys } from "../shell/AreaFootKeys.js";
import { BasedButton, BasedEmpty, BasedInlineForm, BasedLinkRow, BasedFaces, BasedIconButton, BasedListRow, BasedNavRow, BasedPicker, BasedSwitcher, BasedToast, BasedToken } from "@based/ui/astryx";
import { pastedFile } from "./pastedFile.js";
import { memo, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type RefObject } from "react";
import { LateDetail, useLate } from "../shell/LateDetail.js";
import { StatusCircle } from "@based/ui";
import { showMenu, useRowGestures } from "@based/ui/native";
import { useNow } from "../home/hooks.js";
import { VoiceStatus } from "./VoiceStatus.js";
import { CaptureDialog } from "./CaptureDialog.js";
import { Icon } from "../icons.js";
import type { Route } from "../shell/router.js";
import type { ShellState, StoreClient } from "../worker/client.js";
import { PaneDivider } from "../shell/PaneDivider.js";
import { askedPage } from "../home/ApprovalDetails.js";
import { approvalText } from "@based/brain/home";
import { NotifyAbout, NotifyDevice } from "./NotificationOptions.js";
import { asSplit } from "../shell/newTabIntent.js";
import { areaKeysApply, idleFocus } from "../shell/idleFocus.js";
import { overlayOpen } from "../shell/areaKeys.js";
import { categoryIcon, inboxCircle, inboxCountLabel, inboxKey, inboxLines, inboxText, type InboxView, moveSelection, selectionAfterDone, targetLabel, targetRoute } from "./model.js";
import { openTalkOn } from "../components/PageDiscussion.js";
import { inboxTicker } from "./ticker.js";
import { ApprovalDialog } from "./ApprovalDialog.js";
import { useFilingQueue } from "../phone/filingQueue.js";
import { PhoneRequest } from "../phone/PhoneApprovals.js";
import { nativeRows, nativeScreens, symbolLead, useNativePart, type NativeSection } from "../mobile/nativeScreens.js";
import { ALL_PROJECTS, decisionDeck } from "./decisionDeck.js";
import { DecisionReview } from "./DecisionReview.js";
import { decisionRows, forYouRows, hasDecision } from "./forYouRows.js";
import { inboxSections, type InboxFrame } from "./nativeInboxList.js";
import { InboxApproval, useAskedRun, useInboxApproval } from "./InboxApproval.js";
import { SuggestionQueue } from "./ForYouScreen.js";
import { useSnapshot } from "../shell/useSnapshot.js";
import { useAreaView } from "../shell/areaView.js";
import { ActivePane, AreaSidebar, useAreaSidebarShown } from "../shell/areaSidebar.js";
import { shownIn, useBackStep } from "../shell/backSteps.js";
import "./inbox.css";
import { useIsPhone } from "../phone/usePhoneLayout.js";

const ALL = "all";
const UNREAD = "unread";
/** Elijá, 22. 12. 2026: Eingang wie bei Linear. Needs you und Ideas sind Ansichten, der Rest steht im Filter. */
const VIEWS: readonly { id: InboxView; label: string }[] = [{ id: "forYou", label: "For you" }, { id: "all", label: "All" }, { id: "needsYou", label: "Needs you" }, { id: "ideas", label: "Ideas" }];
/** Codex-Review F21: Vorschläge aus For you als letzte Ansicht des Eingangs (nur mit KI). */
const SUGGESTIONS: { id: InboxView; label: string } = { id: "suggestions", label: "Suggestions" };
const VIEW_CATEGORY: Partial<Record<InboxView, InboxCategory>> = { needsYou: "approvals", ideas: "captures" };
const FILTERS = [{ id: ALL, label: "Everything" }, { id: UNREAD, label: "Unread only" }, ...INBOX_CATEGORIES.filter((c) => c.id !== "approvals" && c.id !== "captures")];
const full = (ms: number) => dateText(ms, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

export function NotificationsScreen({ client, state, onNavigate, showSuggestions, request }: { request?: string; showSuggestions: boolean; client: StoreClient; state: ShellState; onNavigate: (r: Route) => void }) {
  const snap = state.agents;
  const now = useNow(30_000);
  // Die Ansicht steht in der Adresse: Zurück geht durch sie.
  const place = useAreaView();
  const view = [...VIEWS, ...(showSuggestions ? [SUGGESTIONS] : [])].find((v) => v.id === place.at)?.id ?? "forYou";
  const setView = (v: InboxView) => { if (v !== view) place.go(v === "forYou" ? undefined : v); };
  const [filter, setFilter] = useState<string>(ALL);
  // Der Filter steht nur unter „All“; anderswo verschwiege er, was im Zähler steht.
  const unreadOnly = view === "all" && filter === UNREAD;
  /** Eine Ansicht mit eigener Art hat Vorrang; der Filter nach Art gilt nur unter „All“. */
  const category = VIEW_CATEGORY[view] ?? (view === "all" && filter !== ALL && !unreadOnly ? filter as InboxCategory : undefined);
  const [selected, setSelected] = useState<string>();
  // Review 3, Restarbeit 3: Mehrfachauswahl (X, ⇧X bis hierher, ⌘A alle) – E erledigt alle auf einmal, ein Undo
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const anchor = useRef<string | undefined>(undefined);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  /** In diesem Besuch gelesen: bleibt unter „Unread only“ stehen, bis man den Bereich verlässt. */
  const [held, setHeld] = useState<ReadonlySet<string>>(new Set());
  const [toast, setToast] = useState<{ text: string; undo?: () => void }>();
  const [review, setReview] = useState(false);
  const [capture, setCapture] = useState<{ file?: File; text?: string; seq?: number }>();
  const writable = state.status.state !== "readonly";
  const [settings, setSettings] = useState<boolean | "beeper">(false);
  const beeper = useBeeper();
  const messages = useMemo(() => beeper?.threads.length && (view === "forYou" || (view === "all" && filter === ALL))
    ? entries(beeper.threads, view, now) : [], [beeper, view, filter, now]);
  useEffect(() => { if (beeper?.target) setSettings("beeper"); }, [beeper?.target]);
  const showMessage = (message: Message) => { if (focusMessage(message)) setSettings("beeper"); };
  const closeMessages = () => { focusMessage(); setSettings(false); };
  const listRef = useRef<HTMLUListElement>(null);
  const phone = useIsPhone();
  const rootRef = useRef<HTMLDivElement>(null);
  const hasRows = (snap?.notifications?.length ?? 0) > 0;
  const sideShown = useAreaSidebarShown();
  const activePane = useContext(ActivePane);

  // Der Bereich nimmt den Fokus, damit die Tasten ohne Klick gelten: die Liste, sobald es sie gibt.
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root || (document.activeElement && root.contains(document.activeElement) && document.activeElement !== root)) return;
    (listRef.current ?? root).focus({ preventScroll: true });
  }, [hasRows]);

  const loadError = useSnapshot(client, "agents", state.ready && !snap);
  useEffect(() => { if (state.ready) void inboxTicker(client).tick(); }, [state.ready, snap === undefined, client]);

  const notifications = snap?.notifications ?? [];
  const captures = useMemo(() => new Map(notifications.filter(n => n.data.kind === "capture").map(n => [n.id, n])), [notifications]);
  const [project, setProject] = useState(ALL_PROJECTS);
  const [reviewKey, setReviewKey] = useState<string>();
  const waitingRows = useMemo(() => decisionRows(notifications), [notifications]);
  const deck = useMemo(() => snap && view === "needsYou" ? decisionDeck(snap, project, waitingRows) : undefined, [snap, project, waitingRows, view]);
  const decisions = useMemo(() => deck?.cards.map(c => c.row) ?? [], [deck]);
  const all = useMemo(() => view === "needsYou" ? decisions : view === "forYou" ? forYouRows(notifications)
    : inboxRows(notifications, category ? { categories: [category] } : {}), [notifications, category, view, decisions]);
  const rows = useMemo(() => (unreadOnly ? all.filter((r) => r.unseen || held.has(r.key)) : all), [all, unreadOnly, held]);
  const lines = useMemo(() => inboxLines(rows, now), [rows, now]);
  const keys = useMemo(() => rows.map((r) => r.key), [rows]);
  const unread = useMemo(() => unreadCount(notifications), [notifications]);
  const waiting = waitingRows.length;
  const total = useMemo(() => inboxRows(notifications).length, [notifications]);
  // Die Nachricht nennt nur die Handlung („Wants to move a page to the Trash“); welche Seite, sagt der Lauf.
  const runs = useMemo(() => new Map(snap?.runs.map((r) => [r.id, r])), [snap?.runs]);
  const asks = (h: InboxRow["head"]) => {
    const run = h.kind === "needsYou" && h.target?.type === "run" ? runs.get(h.target.id) : undefined;
    const ask = run?.data.status === "needsYou" ? run.data.approval : undefined;
    return ask ? approvalText(ask.name, ask.arguments, askedPage(ask.arguments)) : undefined;
  };
  const current = rows.find((r) => r.key === selected);
  // Remember visible rows, not their indices. A priority change or parallel answer can move the list.
  const returnToList = useRef<{ top: number; visible: { row: Element; offset: number }[] } | undefined>(undefined);
  const beginReview = () => {
    const list = listRef.current;
    if (list) {
      const bounds = list.getBoundingClientRect();
      const visible = [];
      for (const row of list.querySelectorAll("[data-key]")) {
        const rect = row.getBoundingClientRect();
        if (rect.top >= bounds.bottom) break;
        if (rect.bottom > bounds.top) visible.push({ row, offset: rect.top - bounds.top });
      }
      returnToList.current = { top: list.scrollTop, visible };
    }
    setReviewKey(current?.key ?? rows[0]?.key);
  };
  useLayoutEffect(() => {
    if (reviewKey) return;
    const saved = returnToList.current, list = listRef.current;
    returnToList.current = undefined;
    if (!saved || !list) return;
    const first = saved.visible.find(({ row }) => list.contains(row));
    if (first) list.scrollTop += first.row.getBoundingClientRect().top - list.getBoundingClientRect().top - first.offset;
    else list.scrollTop = saved.top;
  }, [reviewKey]);
  // In der iPhone-App zeichnet SwiftUI die Liste (mobile/nativeScreens.ts). Eine Freigabe kommt dort als Blatt darüber,
  // jede andere Nachricht öffnet sich hier.
  const drawn = phone && nativeScreens() && !settings;
  const asked = useAskedRun(client, state, current?.head.target);
  const sheet = drawn ? asked : undefined;

  // Die erste Taste zeigt nur die Markierung, die Fläche daneben klappt im nächsten Bild auf (ihr Aufbau samt neuer
  // Zeilenbreite kostete in WebKit 40 bis 60 ms). Ein Klick, eine schmale Ansicht und das Schließen warten nie.
  const latePreview = useRef(false);
  const opened = useLate(!!current && !sheet, latePreview.current && !!current);
  const wasOpen = useRef(false);
  useEffect(() => { wasOpen.current = opened; }, [opened]);

  // Schmal ersetzt die Vorschau die Liste (mit eigenem „Back“); breit steht sie daneben und ist kein Schritt.
  useBackStep(!!current && !sheet, () => setSelected(undefined), () => shownIn(rootRef.current, ".inbox-back"));
  const currentCapture = current && captures.get(current.head.id)?.data;
  // Marking a notification read updates the record, not the attempt. The server
  // reuses the run ID across retries but stamps each completion separately.
  const failedRun = currentCapture?.captureIdea?.status === "failed" ? currentCapture.captureIdea.runID : undefined;
  const failedAt = failedRun ? snap?.runs.find(r => r.id === failedRun)?.data.endedAt : undefined;

  /** Das laufende „Done“ oder „Clear“; `true`, wenn es ankam. */
  const settling = useRef<Promise<boolean>>(undefined);
  // Vorschau = gelesen (die ganze Zeile).
  useEffect(() => {
    if (!current?.unseen) return;
    const { key, ids } = current;
    let live = true;
    // Ging „Done“ für die Zeile davor nicht, springt die Auswahl zurück: diese hier hat dann niemand gelesen (Astra, E1-014).
    void (settling.current ?? Promise.resolve(true)).then((ok) => {
      if (!live || !ok) return;
      setHeld((h) => (h.has(key) ? h : new Set([...h, key])));
      void client.agents({ op: "inboxSeen", ids }).catch(() => undefined);
    });
    return () => { live = false; };
  }, [current?.key, current?.unseen, client]);

  useEffect(() => {
    if (selected) listRef.current?.querySelector(`[data-key="${CSS.escape(selected)}"]`)?.scrollIntoView({ block: "nearest" });
  }, [selected, opened]);
  // Schmal verschwindet die Liste hinter der Vorschau und mit ihr der Fokus: E, U und Enter gelten weiter.
  useLayoutEffect(() => {
    const root = rootRef.current, list = listRef.current;
    if (!root || (!idleFocus(document.activeElement) && document.activeElement !== list)) return;
    if (current) { if (!list?.getClientRects().length) root.focus({ preventScroll: true }); }
    // Leere Ansicht (Ideas ohne Einträge): die Liste ist weg, der Bereich hält die Tasten – 1 führt zurück zu All
    else if (document.activeElement !== list && hasRows) (list ?? root).focus({ preventScroll: true });
  }, [current?.key, hasRows, rows.length > 0, view]);

  // Der erste Klick eines Doppelklicks holt die Vorschau unter den Zeiger: so lange nimmt sie keine Klicks an, damit der
  // zweite die Meldung öffnet und nicht auf „Allow“ landet.
  const fresh = useRef<InboxRow | undefined>(undefined);
  const panesRef = useRef<HTMLDivElement>(null);
  const pick = (row: InboxRow) => {
    latePreview.current = false;
    if (!current) {
      fresh.current = row;
      panesRef.current?.setAttribute("data-fresh", "");
      setTimeout(() => { fresh.current = undefined; panesRef.current?.removeAttribute("data-fresh"); }, 500);
    }
    setSelected(row.key);
  };

  const open = useCallback((row: InboxRow) => {
    const capture = captures.get(row.head.id)?.data;
    const page = capture && ideaProgress(capture).pageID;
    if (page) return onNavigate({ name: "page", id: page });
    const target = row.head.target;
    if (row.head.kind === "needsYou" && target?.type === "run" && snap?.runs.some(r => r.id === target.id && r.data.kind === "request")) {
      onNavigate({ name: "notifications", request: target.id });
      return;
    }
    const route = targetRoute(target);
    // Ein Kommentar zur ganzen Seite hat keine Stelle im Text: die Seite geht mit ihren Kommentaren auf.
    if (row.head.kind === "comment" && route?.name === "page" && !route.block) openTalkOn(route.id);
    if (route) onNavigate(route);
  }, [onNavigate, snap, captures]);

  // Der Rückweg steht sofort in der gemeinsamen Liste (shell/pageUndo.ts), nicht erst mit der Antwort: Z oder ⌘Z direkt
  // nach E geht so nicht verloren. Der Hinweis kommt, sobald wirklich etwas erledigt ist.
  const last = useRef<(() => void) | undefined>(undefined);
  const settle = useCallback((run: () => Promise<string[]>, text: (n: number) => string) => {
    // Der Hinweis davor zeigt „Undo Z“, Z meint ab jetzt aber diesen Schritt (Astra, E1-016).
    setToast(undefined);
    let job = run(), nothing = false, settled: string[] | undefined;
    const say = (ids: string[]) => { nothing = !ids.length; settled = ids; if (ids.length && last.current === back) setToast({ text: text(ids.length), undo: () => { back(); if (last.current === back) last.current = undefined; } }); };
    const undo = async () => { setToast(undefined); const ids = await job.catch(() => []); if (ids.length) await client.agents({ op: "inboxUndo", ids }); };
    const back = offerUndo(undefined, undo, { label: text(1), valid: () => !nothing,
      // Noch einmal genau dieselben: „Clear all“ nähme sonst mit, was inzwischen neu kam (Astra, E1-018).
      redo: () => (job = settled ? client.agents<string[]>({ op: "inboxDone", ids: settled }) : run()) });
    last.current = back;
    const arrived = job.then((ids) => { say(ids); return true; }, () => {
      nothing = true;
      if (last.current === back) last.current = undefined;
      setToast({ text: "Couldn’t save that. Nothing was changed. Try again." });
      return false;
    });
    settling.current = arrived;
    void arrived.then(() => { if (settling.current === arrived) settling.current = undefined; });
    return arrived;
  }, [client]);
  /** Wartet noch auf eine Entscheidung: Beiseitelegen entscheidet nichts, die Freigabe bleibt auf Home stehen. */
  const waits = useCallback((row: InboxRow) => { const t = row.head.target; return row.head.kind === "needsYou" && t?.type === "run" && !!snap?.runs.some((r) => r.id === t.id && r.data.status === "needsYou"); }, [snap]);
  const done = useCallback((row: InboxRow) => {
    // Am Schreibtisch bleibt eine offene Freigabe stehen, bis man sie beantwortet (Astra, 26.12.2026, Befund 2).
    if (!writable) { setToast({ text: "This workspace is read-only here." }); return; }
    if (!phone && waits(row)) { setToast({ text: "Still waiting for your answer. Allow or deny it first." }); return; }
    const next = selectionAfterDone(keys, row.key);
    const mine = settle(() => client.agents<string[]>({ op: "inboxDone", ids: row.ids }), () => waits(row) ? "Hidden here. Still waiting on Home." : "Marked as done");
    setSelected((s) => (s === row.key ? next : s));
    // „Try again“ meint dieselbe Zeile: die Auswahl geht zu ihr zurück, außer man ist schon woanders.
    void mine.then((ok) => { if (!ok) setSelected((s) => (s === next ? row.key : s)); });
  }, [client, keys, phone, settle, waits, writable]);

  // Am Telefon: links wischen erledigt, rechts wischen öffnet, langes Drücken zeigt das Menü der Zeile.
  const rowOf = (el: Element | null) => rows.find((r) => r.key === el?.closest<HTMLElement>(".inbox-row")?.dataset.key);
  useRowGestures(rootRef, phone ? { row: ".inbox-row", at: (el) => {
    const row = rowOf(el);
    return row && {
      left: { ...(waits(row) ? { label: "Hide" } : { label: "Done", tone: "done" as const }), leaves: true, run: () => done(row) },
      right: { label: "Open", run: () => open(row) },
    };
  } } : undefined);
  const rowMenu = (e: MouseEvent<HTMLElement>) => {
    const row = rowOf(e.target as Element);
    if (!row) return;
    e.preventDefault();
    showMenu([
      { label: "Open", icon: "expand", run: () => open(row) },
      ...(!writable || !phone && waits(row) ? [] : [{ label: "Mark done", icon: "check" as const, hint: "E", run: () => done(row) }]),
      { separator: true },
      { label: picked.has(row.key) ? "Deselect" : "Select", icon: "selectAll", hint: "X", run: () => setPicked((p) => { const n = new Set(p); if (n.has(row.key)) n.delete(row.key); else n.add(row.key); return n; }) },
    ], { x: e.clientX, y: e.clientY }, { label: "Notification actions", scrollWith: e.currentTarget });
  };

  // Feste Griffe für die Zeilen: sonst zeichnete jede Auswahl (J, K) und jede Meldung alle Zeilen neu.
  const act = useRef<RowActions>(undefined!);
  act.current = {
    select: pick, open, done,
    toggle: (row) => setExpanded((x) => { const n = new Set(x); if (n.has(row.key)) n.delete(row.key); else n.add(row.key); return n; }),
  };

  const undo = useCallback(() => { last.current?.(); last.current = undefined; }, []);

  const clear = (scope: { sinceMs?: number }) => {
    if (view === "forYou") {
      // Only touch the visible snapshot. A new arrival or a hidden routine must survive Clear.
      const ids = rows.filter(r => !hasDecision(r))
        .flatMap(r => r.items.filter(item => item.atMs >= (scope.sinceMs ?? 0)).map(item => item.id));
      if (ids.length) void settle(() => client.agents<string[]>({ op: "inboxDone", ids }), n => n === 1 ? "Cleared 1 notification" : `Cleared ${n} notifications`);
      return;
    }
    const filter = { ...scope, ...(unreadOnly ? { unreadOnly: true } : {}), ...(category ? { categories: [category] } : {}), keep: rows.filter(hasDecision).flatMap((r) => r.ids) };
    void settle(() => client.agents<string[]>({ op: "inboxClear", scope: filter }), (n) => (n === 1 ? "Cleared 1 notification" : `Cleared ${n} notifications`));
    setSelected(undefined);
  };

  // Auswahl nur, was noch in der Liste steht
  // „Suggestions“ zeigt diese Zeilen nicht: Eine Auswahl dort erledigte Unsichtbares (Astra, S8-004).
  useEffect(() => { if (view === "suggestions") setPicked((p) => (p.size ? new Set() : p)); }, [view]);
  useEffect(() => { setPicked((p) => (([...p].some((k) => !keys.includes(k))) ? new Set([...p].filter((k) => keys.includes(k))) : p)); }, [keys]);
  const doneMany = useCallback((pickedKeys: readonly string[]) => {
    if (!writable) { setToast({ text: "This workspace is read-only here." }); return; }
    const chosen = rows.filter((r) => pickedKeys.includes(r.key)), free = chosen.filter((r) => !hasDecision(r)), left = chosen.length - free.length;
    setPicked(new Set());
    if (!chosen.length) return;
    const rest = left ? ` ${left} still ${left === 1 ? "waits" : "wait"} for your answer.` : "";
    if (!free.length) { setToast({ text: "Review the pending questions and approvals first." }); return; }
    void settle(() => client.agents<string[]>({ op: "inboxDone", ids: free.flatMap((r) => r.ids) }), () => (free.length === 1 ? "Marked as done" : `Marked ${free.length} as done`) + (rest && "." + rest))
      .then((ok) => { if (!ok) setPicked(new Set(pickedKeys)); });
  }, [client, rows, settle, writable]);

  const handleKey = (e: { key: string; repeat: boolean; metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean; defaultPrevented: boolean; target: EventTarget | null; preventDefault: () => void }, insideRoot: boolean) => {
    const el = e.target instanceof HTMLElement ? e.target : null;
    if (e.defaultPrevented || !el || el.closest("input, textarea, [contenteditable=true], .based-form, dialog, [role=dialog], [role=alertdialog], [role=menu]")) return;
    if (!insideRoot && (!areaKeysApply(el) || overlayOpen() || document.documentElement.dataset.chord)) return;
    if (e.key === "q" && writable && !e.repeat && !e.metaKey && !e.ctrlKey && !e.altKey) {
      e.preventDefault();
      setCapture({});
      return;
    }
    // Gehalten erledigte E sonst eine Zeile nach der anderen (Astra, E1-015).
    if (e.repeat && e.key.toLowerCase() === "e" && !e.metaKey && !e.ctrlKey && !e.altKey) { e.preventDefault(); return; }
    if (view !== "suggestions" && !e.altKey) {
      const k = e.key.toLowerCase();
      if (k === "x" && !e.metaKey && !e.ctrlKey && current && selected) {
        e.preventDefault();
        const from = e.shiftKey && anchor.current && keys.includes(anchor.current) ? anchor.current : undefined;
        setPicked((p) => {
          const n = new Set(p);
          if (from) { const a = keys.indexOf(from), b = keys.indexOf(selected); for (const key of keys.slice(Math.min(a, b), Math.max(a, b) + 1)) n.add(key); }
          else if (n.has(selected)) n.delete(selected); else n.add(selected);
          return n;
        });
        if (!from) anchor.current = selected;
        return;
      }
      if (k === "a" && (e.metaKey || e.ctrlKey) && !e.shiftKey) { e.preventDefault(); setPicked(new Set(keys)); return; }
      if (picked.size > 0 && k === "e" && !e.metaKey && !e.ctrlKey) { e.preventDefault(); doneMany([...picked]); return; }
      if (picked.size > 0 && e.key === "Escape") { e.preventDefault(); setPicked(new Set()); return; }
    }
    // Enter und Leertaste auf einem Knopf gehören dem Knopf
    if ((e.key === "Enter" || e.key === " ") && el.closest("button, a[href], [role=button], [role=tab], [role=radio]")) return;
    // Pfeile außerhalb von .inbox gehören Leisten, Reitern oder Bäumen (z. B. Seitenbaum, Tabbar).
    if (!insideRoot && e.key.startsWith("Arrow") && el.closest("nav.sidebar, [role=tree], [role=tablist], [role=radiogroup], .tabbar")) return;
    const k = inboxKey(e);
    if (!k) return;
    if (k.do === "view" && k.view === "suggestions" && !showSuggestions) return;
    if (view === "suggestions") {
      // die Vorschlags-Liste hat ihre eigenen Tasten; hier nur der Wechsel der Ansicht
      if (k.do !== "view") return;
      setView(k.view);
      e.preventDefault();
      return;
    }
    switch (k.do) {
      // Steht die Vorschau daneben, folgt sie ein Bild später (shell/LateDetail.tsx); schmal ersetzt sie die Liste sofort.
      case "move": latePreview.current = !!panesRef.current && getComputedStyle(panesRef.current).getPropertyValue("--beside").trim() === "1"; setSelected(moveSelection(keys, selected, k.by)); break;
      case "open": if (!current) return; if (k.beside) asSplit(() => open(current)); else open(current); break;
      case "done": if (current) done(current); else return; break;
      // Nicht am gezeichneten Hinweis prüfen: zwischen Antwort und Zeichnen gäbe es sonst eine Lücke, in der Z verloren geht.
      case "undo": undo(); break;
      case "expand": if (current && current.items.length > 1) setExpanded((x) => { const n = new Set(x); if (k.open) n.add(current.key); else n.delete(current.key); return n; }); else return; break;
      case "view": setView(k.view); break;
      case "clearSelection": if (selected) setSelected(undefined); else return; break;
    }
    e.preventDefault();
    listRef.current?.focus({ preventScroll: true });
  };
  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (!e.currentTarget.contains(e.target as Node)) return;
    handleKey(e, true);
  };
  const keyRef = useRef(handleKey);
  keyRef.current = handleKey;
  useEffect(() => {
    if (!activePane) return;
    const onWinKey = (e: globalThis.KeyboardEvent) => {
      const root = rootRef.current;
      if (!root || e.isComposing || root.contains(e.target as Node)) return;
      const myPanel = root.closest(".panel");
      const targetPanel = e.target instanceof Element ? e.target.closest(".panel") : null;
      if (myPanel && targetPanel && targetPanel !== myPanel) return;
      keyRef.current(e, false);
    };
    window.addEventListener("keydown", onWinKey);
    return () => window.removeEventListener("keydown", onWinKey);
  }, [activePane]);

  const views = [...VIEWS.map((v) => (v.id === "needsYou" && waiting ? { ...v, label: `${v.label} ${waiting}` } : v)), ...(showSuggestions ? [SUGGESTIONS] : [])];
  const suffix = unreadOnly ? " unread" : category || view === "forYou" ? " shown" : "";
  const empty = total === 0
    ? { title: "You're all caught up", text: "Paste a link or screenshot, drop a document here, or capture a note. Agent requests and results also appear here." }
    : view === "forYou" ? { title: "You’re caught up", text: "Open All to see routine updates." }
    : view === "needsYou" && project !== ALL_PROJECTS ? { title: "No decisions in this project", text: "Choose All projects to see other decisions." }
    : view === "needsYou" ? { title: "Nothing needs you", text: "Approvals and questions from agents appear here." }
    : view === "ideas" ? { title: "No ideas waiting", text: "Press Q to write one down, or record it on your phone." }
    : unreadOnly
      ? { title: "Nothing unread", text: "Everything here has been read. Set the filter to Everything to see it." }
      : { title: "No notifications match these filters", text: "Change the filter to see the rest." };

  const listed = drawn && (!current || !!sheet);
  const nativeFrame: InboxFrame | undefined = listed ? { title: "Inbox", views, view, onView: (v) => { setView(v as InboxView); setSelected(undefined); }, onRefresh: async () => { await client.syncNow(); await inboxTicker(client).tick(); } } : undefined;
  const nativeList = nativeRows(), queue = useFilingQueue();
  const filed: NativeSection[] = queue ? [{ id: "filing", title: "Quick notes", rows: [nativeList.row({ id: "filing-queue", title: queue.title, lead: symbolLead("inbox"), ...(queue.count ? { end: String(queue.count) } : {}) }, () => queue.open())] }] : [];
  useNativePart("inbox", !nativeFrame || view === "suggestions" || !snap ? undefined : {
    title: nativeFrame.title, views, view, ...(view === "all" ? { filters: FILTERS.map((f) => ({ id: f.id, label: f.label })), filter }
      : deck && (waiting || project !== ALL_PROJECTS) ? { filters: deck.options, filter: project } : {}),
    sections: [...(messages.length ? [{ id: "beeper", title: "Beeper", rows: messages.map(({ thread, message, reason }, i) =>
      nativeList.row({ id: "beeper-" + i, title: label(thread.chat), detail: [reason, byline(message), message.text?.slice(0, 120)].filter(Boolean).join(" · "), lead: symbolLead("chat") }, () => showMessage(message))) }] : []), ...inboxSections(lines, now, captures).map((s) => ({ ...s, rows: s.rows.map(({ of, ...row }) => nativeList.row(row, () => setSelected(row.id), [
      { id: "done", ...(waits(of) ? { label: "Hide", symbol: "eye.slash", quiet: true as const } : { label: "Done", symbol: "checkmark" }), edge: "trailing", leaves: true, run: () => done(of) },
      { id: "open", label: "Open", symbol: "arrow.up.forward", edge: "leading", run: () => open(of) },
    ])) })), ...filed],
    ...(rows.length || filed.length || messages.length ? {} : { empty: { title: empty.title, text: empty.text.replace("Press Q to write one down, or record it on your phone.", "Record one or type it with the microphone below.") } }),
  }, { ...nativeList.on, view: nativeFrame?.onView ?? (() => undefined), filter: id => { if (deck?.options.some(p => p.id === id)) setProject(id); else if (view === "all" && FILTERS.some(f => f.id === id)) setFilter(id); }, refresh: nativeFrame?.onRefresh ?? (() => undefined) });

  return (
    <div className="inbox" {...(listed ? { "data-native-page": "inbox" } : {})} onPaste={(e) => {
      if (!writable || capture || (e.target as HTMLElement).closest("input,textarea,[contenteditable=true],[role=dialog]")) return;
      const file = pastedFile(e.clipboardData);
      const text = e.clipboardData.getData("text/plain");
      if (file || text.trim()) { e.preventDefault(); setCapture(file ? { file } : { text }); }
    }} onDragOver={(e) => { if (writable && e.dataTransfer.types.includes("Files")) e.preventDefault(); }}
      onDrop={(e) => {
        if (!writable || !e.dataTransfer.files.length) return;
        e.preventDefault();
        if (e.dataTransfer.files.length > 1) { setToast({ text: "Drop one file at a time." }); return; }
        const file = e.dataTransfer.files[0]!;
        setCapture((now) => ({ ...now, file }));
      }} data-testid="notifications-screen" tabIndex={-1} ref={rootRef} data-open={opened ? "" : undefined} onKeyDown={onKeyDown}>
      {/* 13.12.2026: Der Bereich Inbox hat eine Leiste, egal ob Notifications oder For you offen ist. Vorher stand hier
          der Seitenbaum und bei For you plötzlich die Inbox-Leiste – die Seitenleiste wechselte die Bedeutung im selben Bereich. */}
      <AreaSidebar label="Inbox" sub={<>
          <BasedNavRow label="Notifications" current {...(unread ? { count: unread } : {})} onClick={() => undefined} testID="inbox-nav-notifications" />
          {showSuggestions ? <BasedNavRow label="Suggestion lists" onClick={() => onNavigate({ name: "foryou", at: "today" })} testID="inbox-nav-foryou" /> : null}
          {showSuggestions ? <BasedNavRow label="Your routines" count={snap?.schedules.length ?? 0} onClick={() => onNavigate({ name: "team", tab: "routines" })} /> : null}
      </>} />
      <AreaActions count={<p className="t-meta area-count" data-head-count="" data-testid="notifications-count">{snap ? view === "forYou" ? inboxCountLabel(rows.length + messages.length, rows.filter(r => r.unseen).length) : inboxCountLabel(total + messages.length, unread) : ""}</p>}
        // Eine Idee heißt überall „New idea“ (Home, Eingang, „Create“) und hat dieselbe Taste Q.
        main={writable ? { label: "New idea", keys: "Q", onClick: () => setCapture({}) } : undefined}
        more={[
          // Vorschläge haben ihre eigene Liste: „Clear“ träfe hier die Meldungen, die man gerade nicht sieht.
          ...(view === "suggestions" || view === "needsYou" ? [] : [{ label: `Clear today${suffix}`, description: "Everything since midnight", onSelect: () => { const d = new Date(); clear({ sinceMs: new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() }); }, disabled: rows.length === 0 || !writable },
          { label: `Clear all${suffix}`, description: "You can undo this right after", onSelect: () => clear({}), disabled: rows.length === 0 || !writable },
          {}]),
          { label: "AI requests…", description: "What connected AI apps ask to change", onSelect: () => setReview(true) },
          { label: "Beeper messages…", onSelect: () => setSettings("beeper") },
          { label: "Notification settings…", onSelect: () => setSettings(true) },
        ]}>
        {showSuggestions && !sideShown ? <BasedButton label="Suggestion lists" variant="ghost" onClick={() => onNavigate({ name: "foryou", at: "today" })} /> : null}
      </AreaActions>
      {capture ? <CaptureDialog key={capture.seq ?? 0} client={client} initial={capture} inline={!phone} onClose={(page, next) => {
        // Eine Datei, die beim Speichern dazukam, ist die nächste Idee.
        setCapture((now) => (next ? { file: next, seq: (now?.seq ?? 0) + 1 } : undefined));
        if (page) { setFilter(ALL); setView("all"); setSelected("page:" + page); }
      }} /> : null}
      {settings === "beeper" ? <BasedInlineForm title="Beeper messages" onClose={closeMessages} actions={<BasedButton label="Close" onClick={closeMessages} />}><Beeper state={state} navigate={onNavigate} /></BasedInlineForm> : settings ? <Settings client={client} muted={snap?.inboxPrefs?.muted ?? []} onClose={() => setSettings(false)} /> : null}
      <div className="form-behind" hidden={!!settings}>
      <div className="inbox-bar">
        <BasedSwitcher label="Show" value={view} onChange={(v) => setView(v as InboxView)} testID="notifications-views"
          items={views} />
        {view === "needsYou" && !drawn && deck && (waiting || project !== ALL_PROJECTS) ? <>
          <BasedPicker label="Project" options={deck.options} value={project} onChange={setProject} defaultValue={ALL_PROJECTS} testID="notifications-project" />
          <BasedButton label="Review one by one" disabled={!rows.length} onClick={beginReview} />
        </> : null}
        {view !== "all" ? null : <BasedPicker label="Filter" options={FILTERS} value={filter} onChange={setFilter} defaultValue={ALL} testID="notifications-type" />}
      </div>
      {!drawn && messages.slice(0, 2).map(({ thread, message, reason }) =>
        <BasedLinkRow key={JSON.stringify([message.accountID, message.chatID, message.id])}
          label={label(thread.chat)} meta={reason ?? "Beeper"} snippet={byline(message) + " · " + (message.text ?? "No text").slice(0, 120)}
          onClick={() => showMessage(message)} />)}
      {messages.length > 2 && !drawn && <BasedPicker label={"Beeper · " + messages.length} value="" options={[
        { id: "", label: view === "forYou" ? "Open conversations" : "Messages" },
        ...messages.map(({ thread, message, reason }, i) => ({ id: String(i), label: [reason, label(thread.chat), byline(message), message.text?.slice(0, 90)].filter(Boolean).join(" · ") })),
      ]} onChange={id => { const hit = id && messages[Number(id)]; if (hit) showMessage(hit.message); }} />}
      {picked.size > 0 && view !== "suggestions" ? (
          <div className="inbox-picked" role="toolbar" aria-label="Selection" data-testid="notifications-picked">
            <span className="t-label">{picked.size} selected</span>
            {writable ? <BasedButton label="Mark done" keys={ACTION_KEYS.done} onClick={() => doneMany([...picked])} /> : null}
            <BasedButton label="Clear" variant="ghost" keys="Escape" onClick={() => setPicked(new Set())} />
          </div>
        ) : null}
      {view === "suggestions" ? <SuggestionQueue client={client} state={state} onNavigate={onNavigate} frame={nativeFrame} /> : <div ref={panesRef} className="inbox-panes" onDoubleClick={(e) => { if (fresh.current && e.target === e.currentTarget) open(fresh.current); }}>
        {rows.length === 0 ? messages.length ? null : (
          <div className="inbox-empty">
            {snap ? <BasedEmpty testID="notifications-empty" figure={<EmptyDesk area="inbox" />} title={empty.title} description={empty.text} /> : loadError ?? <p className="t-desc" role="status">Loading…</p>}
          </div>
        ) : (
          <>
                        <ul className="inbox-list" role="listbox" aria-multiselectable="true" aria-label="Notifications" tabIndex={0} ref={listRef} onContextMenu={rowMenu} aria-activedescendant={current ? `inbox-row-${current.key}` : undefined} data-testid="notifications-list" data-list-keys="open beside done select">
              {lines.map((line) => line.kind === "divider" ? (
                <li key={"d:" + line.label} role="presentation" className="inbox-divider t-meta">{line.label}</li>
              ) : (
                <Row key={line.row.key} act={act} asks={asks(line.row.head)} capture={captures.get(line.row.head.id)?.data} row={line.row} age={shortAge(line.row.atMs, now)}
                  waits={waits(line.row)} fixed={!writable} now={expanded.has(line.row.key) ? now : undefined} selected={line.row.key === selected} picked={picked.has(line.row.key)} />
              ))}
            </ul>
            {opened ? <PaneDivider initial={0.4} label="Resize list and preview" storageKey="based.inbox.share" /> : null}
            <section className="inbox-preview" aria-label="Preview" data-testid="notifications-preview">
              <LateDetail id={sheet ? "sheet" : opened ? current?.key : undefined} late={latePreview.current && wasOpen.current}>
              {sheet && state.agents ? <PhoneRequest key={"sheet-" + sheet.id} client={client} snap={state.agents} runID={sheet.id} approvals={sheet.approvals} writable={writable} onOpen={() => { setSelected(undefined); onNavigate({ name: "agent", id: sheet.id }); }} onClose={() => setSelected(undefined)} /> : current && opened ? <Preview row={current} client={client} state={state} onNavigate={onNavigate} onSetup={() => onNavigate({ name: "settings", page: "meetings" })} onFiling={ideaFiling.open} capture={currentCapture} revision={failedAt ?? 0} writable={writable} onOriginal={() => {
                const route = targetRoute(current.head.target);
                if (route) onNavigate(route);
              }} onBack={() => setSelected(undefined)} onOpen={() => open(current)} onDone={!phone && waits(current) ? undefined : () => done(current)} say={setToast} /> : (
                <div className="inbox-empty">
                  <strong>No notification selected</strong>
                  <p className="t-desc">Pick a notification to see it here.</p>
                </div>
              )}
              </LateDetail>
            </section>
          </>
        )}
      </div>}
      {total > 0 && view !== "suggestions" ? <AreaKeys testID="notifications-keys" hints={[{ keys: "J / K", label: "move" }, { keys: "Enter", label: "open" }, { keys: "E", label: "done" }, { keys: "X", label: "select" }, { keys: ACTION_KEYS.undo, label: "undo" }, { keys: showSuggestions ? "0 – 4" : "0 – 3", label: "switch view" }]} /> : null}
      </div>
      <BasedToast open={!!toast} onClose={() => setToast(undefined)} {...(toast?.undo ? { action: <BasedButton label="Undo" keys={ACTION_KEYS.undo} variant="ghost" onClick={() => toast.undo!()} /> } : {})} testID="notifications-toast">{toast?.text}</BasedToast>
      {reviewKey && view === "needsYou" && !drawn && deck && snap ? <DecisionReview client={client} snap={snap} cards={deck.cards} initial={reviewKey}
        writable={writable} onClose={() => setReviewKey(undefined)} onNavigate={onNavigate} /> : null}
      {review || request ? <ApprovalDialog key={request} client={client} snapshot={snap} request={request} onClose={() => {
        setReview(false);
        if (request) onNavigate({ name: "notifications" });
      }} /> : null}
    </div>
  );
}

interface RowActions { select: (row: InboxRow) => void; open: (row: InboxRow) => void; done: (row: InboxRow) => void; toggle: (row: InboxRow) => void }

interface RowProps {
  act: RefObject<RowActions>;
  /** Worum die Freigabe bittet, mit dem Namen der Seite. */
  asks: string | undefined;
  capture: NotificationData | undefined;
  row: InboxRow;
  /** Alter als Text: die Uhr des Bereichs zeichnet nur Zeilen neu, deren Text sich ändert. */
  age: string;
  /** Nur aufgeklappt gesetzt: die Uhr für die früheren Einträge darunter. */
  now: number | undefined;
  selected: boolean;
  picked: boolean;
  /** Eine offene Freigabe am Schreibtisch: erst antworten, dann verschwindet sie; kein „Mark done“. */
  waits: boolean;
  /** Der Workspace ist hier nur lesbar. */
  fixed: boolean;
}

/** Jeder neue Stand des Workers bringt lauter neue Objekte: verglichen wird der Inhalt, sonst zeichnete „gelesen“ alle Zeilen neu. */
const sameRowProps = (a: RowProps, b: RowProps): boolean => a.asks === b.asks && a.age === b.age && a.now === b.now && a.selected === b.selected && a.picked === b.picked && a.waits === b.waits && a.fixed === b.fixed
  && (a.row === b.row || sameJSON(a.row, b.row)) && (a.capture === b.capture || sameJSON(a.capture, b.capture));

const Row = memo(function Row({ act, asks, capture, row, age, now, selected, picked, waits, fixed }: RowProps) {
  const expanded = now !== undefined;
  const h = row.head;
  const more = row.items.length - 1;
  const stage = capture?.captureIdea?.status === "failed" ? "Failed" : capture && ideaLabel(capture);
  const text = inboxText(asks ? { ...h, body: asks } : h);
  // Zwei Zeilen wie bei Linear (Elijá, 22. 12. 2026): oben worum es geht, darunter was passiert ist; links wer es war.
  const who = h.actor && h.actor.kind !== "system" ? h.actor.name : undefined;
  const circle = inboxCircle(h.kind);
  return (
    <BasedListRow as="li" id={`inbox-row-${row.key}`} option selected={selected} ariaLabel={stage ? rowSummary(row) + ", " + stage : rowSummary(row)} {...(stage ? { state: stage } : {})} className="inbox-row" lines={2} title={text.title}
      icon={circle ? <StatusCircle state={circle} size={18} /> : who ? <BasedFaces names={[who]} /> : <Icon name={categoryIcon(h.category)} size={16} />} iconTone={h.category === "approvals" ? "ink" : "muted"} unread={row.unseen} description={text.detail} meta={age}
      data={{ key: row.key, kind: h.kind, picked: picked ? "" : undefined }} onClick={() => act.current.select(row)} onDoubleClick={() => act.current.open(row)}
      extra={more > 0 ? (
        <span className="inbox-stack" onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
          <BasedButton label={expanded ? "Hide" : `+${more}`} variant="ghost" ariaLabel={expanded ? "Hide earlier notifications" : `Show ${more} earlier ${more === 1 ? "notification" : "notifications"}`} onClick={() => act.current.toggle(row)} />
        </span>
      ) : undefined}
      actions={waits || fixed ? undefined : <BasedIconButton label="Mark done" tooltip="Mark done (E)" icon={<Icon name="check" />} onClick={() => act.current.done(row)} />}
      below={expanded ? row.items.slice(1).map((i) => (
        <span key={i.id} className="inbox-earlier">
          <span className="inbox-line1"><span className="inbox-subject">{i.title}</span><span className="t-meta inbox-time">{shortAge(i.atMs, now)}</span></span>
          {i.body ? <span className="t-desc inbox-body">{i.body}</span> : null}
        </span>
      )) : undefined} />
  );
}, sameRowProps);

function Preview({ row, client, state, onNavigate, capture, revision, writable, onOriginal, onSetup, onFiling, onBack, onOpen, onDone, say }: { state: ShellState; onNavigate: (r: Route) => void; onSetup: () => void; onFiling: () => void; row: InboxRow; client: StoreClient; capture: NotificationData | undefined; revision: number; writable: boolean; onOriginal: () => void; onBack: () => void; onOpen: () => void; /** Fehlt, solange eine Freigabe wartet: erst antworten. */ onDone: (() => void) | undefined; say: (toast: { text: string; undo?: () => void }) => void }) {
  const h = row.head;
  const data = writable ? capture : undefined;
  const filed = capture && ideaProgress(capture).pageID;
  const canOpen = targetRoute(h.target) !== undefined;
  const waiting = useInboxApproval(client, state, h.target);
  const pending = writable && h.kind === "needsYou" ? waiting : undefined;
  // Anfragen von AI-Apps entscheidet man am Telefon hier, mit derselben Karte wie auf Home (Elijá, 24.12.2026: „sachen approven“).
  const phone = useIsPhone();
  const request = phone && h.target?.type === "run" && state.agents?.runs.some((r) => r.id === h.target?.id && r.data.kind === "request" && r.data.status === "needsYou") ? h.target.id : undefined;
  // Eine festgehaltene Idee, um die sich noch keine Ablage kümmert (keine Regel am Server, kein Datei-Ziel).
  // Hat die Idee einen Stand vom Server, sagt `IdeaStatus` selbst, warum sie liegt (ein Hinweis, nicht zwei).
  const unfiled = writable && data?.kind === "capture" && !filed && !data.captureIdea && !data.captureFiling && !data.captureFile?.mime?.startsWith("audio/");
  // „You can file it from Inbox“ steht beim Festhalten: Ohne Regel am Server legt man die Idee hier von Hand ab.
  const page = writable && data?.kind === "capture" && !filed && h.target?.type === "page" ? h.target.id : undefined;
  const [filing, setFiling] = useState<string>();
  return (
    <article className="inbox-detail" data-testid="notifications-detail">
      <div className="inbox-back"><BasedButton label="Back" variant="ghost" icon={<Icon name="back" size={16} />} onClick={onBack} /></div>
      <header className="inbox-detail-head">
        <span className="inbox-detail-meta"><BasedToken label={kindLabel(h.kind)} /><span className="t-meta">{full(row.atMs)}</span></span>
        {/* Die Karte der Anfrage nennt Titel, Empfänger und Text schon selbst. */}
        {request ? null : <h2 className="t-heading">{h.subject ?? h.title}</h2>}
        {h.subject && !request ? <p className="inbox-detail-who">{h.kind === "due" && h.body ? h.title + " · " + h.body : h.title}</p> : null}
      </header>
      {h.body && !pending && !request && !(h.subject && h.kind === "due") ? <p className="inbox-detail-body">{h.body}</p> : null}
      {capture ? <IdeaStatus key={h.id + ":" + capture.captureIdea?.runID + ":" + revision} revision={revision} id={h.id} data={capture} writable={writable} onFiling={onFiling} /> : null}
      {request && state.agents ? <PhoneRequest key={"request-" + h.id} client={client} snap={state.agents} runID={request} writable={writable} onOpen={onOpen} /> : null}
      {pending && !request ? <InboxApproval key={"approval-" + h.id} client={client} state={state} pending={pending} onNavigate={onNavigate} /> : null}
      <VoiceStatus withProgress={!!capture?.captureIdea && capture.captureIdea.status !== "waiting"} data={capture} />
      <div className="inbox-detail-actions">
        {request ? null : <InboxRun key={h.id} notificationID={h.id} client={client} writable={writable} />}
        {filed || canOpen ? <BasedButton label={filed ? "Open filed idea" : targetLabel(h.target)} onClick={onOpen} /> : null}
        {filed && canOpen ? <BasedButton label="Open original" onClick={onOriginal} /> : null}
        {page ? <BasedButton label="Move to…" onClick={() => setFiling(page)} /> : null}
        {data?.kind === "capture" && data.captureFile?.mime?.startsWith("audio/") ? (
          <CaptureTranscript key={"transcript-" + h.id} client={client} data={data} onSetup={onSetup} />
        ) : null}
        {data?.captureFiling && !(data.kind === "capture" && data.captureFile?.mime?.startsWith("audio/")) ? <span role="status" className="t-desc">
          {data.captureFiling.status === "copied" ? "Filed automatically" : data.captureFiling.status === "pending" ? "Waiting for file sync" : "Automatic copy failed"}
          {" · " + data.captureFiling.folder + " / " + data.captureFiling.filename}
          {data.captureFiling.reason ? " · " + data.captureFiling.reason : ""}
        </span> : null}
        {data?.kind === "capture" && data.captureFile && data.captureFiling?.status !== "pending" ? <FileCapture key={h.id} client={client} file={data.captureFile} suggestion={data.captureSuggestion} /> : null}
        {/* Solange eine Freigabe offen ist, gibt es hier nur die eine Entscheidung (24.12.2026). */}
        {pending || !writable || !onDone ? null : <BasedButton label="Mark done" keys={ACTION_KEYS.done} onClick={onDone} />}
      </div>
      {unfiled ? <FilingHint /> : null}
      {page && filing === page ? <MoveDialog client={client} state={state} ids={[page]} onClose={() => setFiling(undefined)} onMoved={() => {
        // Zwei Schritte: verschoben ist sie schon, nur das Erledigen kann noch scheitern (Astra, E1-027).
        void client.agents({ op: "inboxDone", ids: row.ids }).catch(() => say({ text: "Moved. Marking it as done didn’t work, press E to try again." }));
      }} /> : null}
      {row.items.length > 1 ? (
        <section className="inbox-detail-earlier" aria-label="Earlier">
          <h3 className="t-meta">Earlier</h3>
          <ul className="group">
            {row.items.slice(1).map((i) => (
              <li key={i.id} className="row">
                <span className="grow inbox-text"><strong>{i.title}</strong>{i.body ? <span className="t-desc">{i.body}</span> : null}</span>
                <span className="t-meta">{full(i.atMs)}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </article>
  );
}

function Settings({ client, muted, onClose }: { client: StoreClient; muted: readonly InboxCategory[]; onClose: () => void }) {
  return (
    <BasedInlineForm onClose={onClose} title="Notification settings" subtitle="Choose what shows up here. What you turn off creates no notification at all." testID="notifications-settings"
      actions={<BasedButton label="Done" variant="primary" onClick={onClose} />}>
      <fieldset className="team-members">
        <legend className="t-meta">Notify me about</legend>
        <NotifyAbout client={client} muted={muted} />
      </fieldset>
      <fieldset className="team-members">
        <legend className="t-meta">On this device</legend>
        <NotifyDevice />
      </fieldset>
    </BasedInlineForm>
  );
}
