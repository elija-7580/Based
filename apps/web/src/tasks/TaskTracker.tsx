// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Bereich „Tasks“ (Elija 11.12.2026, Stand wie Macro: eine Aufgabe ist ein Dokument mit Eigenschaften): der eine
// Aufgaben-Tracker des Workspaces – eine gewöhnliche Datenbank (createTaskTracker in @based/core) mit festen Kennungen,
// gezeigt mit denselben Ansichten wie jede Datenbankseite (Liste, Board, Gantt, nach Projekt, Kalender). Angelegt wird
// er beim ersten Öffnen des Bereichs; er steht auch als Seite „Tasks“ im Seitenbaum. Trägt man in „Assignee“ einen
// Agenten oder Squad ein, übernimmt der die Aufgabe (packages/brain agents/taskRows.ts).
import { useProjectOnlyRows } from "./personalIssues.js";
import { assignWithUndo } from "../team/unassign.js";
import { isTaskTracker, personRef, pv, setValue, valueCase, type FilterGroup, type WorkspaceStore } from "@based/core";
import { ACTION_KEYS } from "../shell/actionKeys.js";
import { AreaKeys } from "../shell/AreaFootKeys.js";
import { BasedButton } from "@based/ui/astryx";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, useContext } from "react";
import { ActivePane } from "../shell/areaSidebar.js";
import { useNow } from "../home/hooks.js";
import { nativeListPage, type NativeListFrame } from "../mobile/NativeList.js";
import { nativeScreens } from "../mobile/nativeScreens.js";
import { slots } from "../slots.js";
import { AgentBadges } from "./AgentBadges.js";
import { useSame } from "../shell/shellState.js";
import type { PageReplica, ShellState, StoreClient } from "../worker/client.js";
import { idleFocus } from "../shell/idleFocus.js";
import { aiSetting } from "../shell/ai.js";
import { isGuest } from "../shell/guest.js";
import { showMenu } from "@based/ui/native";
import { assignables } from "./assignees.js";

const noop = () => () => undefined;

/** „4 open · 1 in review“ für den Kopf; leer ohne Aufgaben. */
export function taskCount(store: WorkspaceStore, databaseID: string, excludeRows?: ReadonlySet<string>): string {
  const db = store.databases.get(databaseID);
  const status = db?.properties.find((p) => p.type === "status");
  if (!db) return "";
  const last = (status?.statusGroups?.length ?? 0) - 1;
  const review = status?.options?.find((o) => o.name.toLowerCase() === "in review")?.id;
  let open = 0, inReview = 0;
  for (const id of store.children("d:" + databaseID)) {
    const row = store.blocks.get(id);
    if (excludeRows?.has(id) || !row || row.trashedAt !== undefined || row.props?.isTemplate === true) continue;
    const v = status ? valueCase(row.values?.[status.id])?.[1] : undefined;
    if (status && typeof v === "string" && last >= 0 && status.statusGroups![last]!.optionIDs.includes(v)) continue;
    open += 1;
    if (review && v === review) inReview += 1;
  }
  return open === 0 ? "" : `${open} open${inReview ? ` · ${inReview} in review` : ""}`;
}

/** Woran der Fokus in einer Ansicht hängt: das Raster der Tabelle oder eine Karte, Listenzeile, ein Kalendereintrag, Balken. */
const FOCUS_ITEMS = "[role$=grid], .dbui-card-open, .dbui-list-title, .dbui-cal-entry, .dbui-tl-bar";
/** Hier gehören Buchstaben dem Feld, nicht dem Bereich. */
const TYPING = "input, textarea, select, [contenteditable=''], [contenteditable=true], [role=menu], [role=listbox], [role=dialog], .dbui-popover, [data-testid=row-peek]";

/** Aufgabe, auf der der Fokus steht (aktive Zelle der Tabelle, sonst die Karte oder Zeile mit dem Fokus). */
function focusedRow(root: HTMLElement): string | undefined {
  const a = document.activeElement as HTMLElement | null;
  if (!a || !root.contains(a)) return undefined;
  const cell = a.matches("[role$=grid]") ? document.getElementById(a.getAttribute("aria-activedescendant") ?? "") : a;
  return cell?.closest<HTMLElement>("[data-row-id]")?.dataset.rowId;
}

/** Erste Stufe der letzten Statusgruppe („Completed“). */
export function completedOption(store: WorkspaceStore, databaseID: string): { propertyID: string; optionID: string } | undefined {
  const status = store.databases.get(databaseID)?.properties.find((p) => p.type === "status");
  const optionID = status?.statusGroups?.at(-1)?.optionIDs[0];
  return status && optionID ? { propertyID: status.id, optionID } : undefined;
}

/**
 * Tasten des Bereichs (Elija 11.12.2026: alles tastaturbasiert), nach der Regel für Listen in der ganzen App: j/k
 * bewegen, Enter öffnet, e = erledigt, Esc schließt. Sie gelten, solange man nicht tippt – mit dem Fokus in der Ansicht
 * oder nirgends. j/k gehen als Pfeiltasten an die Ansicht (Tabelle, Karten, Balken haben ihre Pfeil-Navigation schon),
 * Enter auf dem Namen öffnet die Aufgabe (auf den anderen Zellen ändert es wie in jeder Tabelle den Wert), n legt eine
 * Aufgabe an, a weist sie zu, 1–9 wechseln die Ansicht. c, / und g/s + Taste gehören der Hülle. Im Register: shell/keymap.ts.
 */
/**
 * Tasten, die nach „n“ kommen, bevor das Namensfeld der neuen Aufgabe den Fokus hat (ein bis drei Frames). Ohne Puffer
 * gingen sie an die Ansicht: aus „Angebot“ wurde „gebot“, und das „n“ legte eine zweite, leere Aufgabe an. Zeichen
 * kommen ins Feld, Enter/Tab/Escape danach an das Feld – in der Reihenfolge, in der sie getippt wurden.
 */
type TypeAhead = { rowID: string; until: number; keys: string[] };
let typeAhead: TypeAhead | undefined;
const TYPE_AHEAD_MS = 600;
const TYPE_AHEAD_KEYS = new Set(["Enter", "Tab", "Escape"]);

function flushTypeAhead(t: TypeAhead) {
  if (typeAhead !== t) return;
  if (performance.now() > t.until) { typeAhead = undefined; return; }
  const field = document.activeElement;
  // The editor is portalled outside the grid. Never replay a task into another editor or search.
  if (field instanceof HTMLInputElement && field.dataset.taskTitleRow === t.rowID) {
    typeAhead = undefined;
    const end = t.keys.findIndex(k => TYPE_AHEAD_KEYS.has(k));
    const text = (end < 0 ? t.keys : t.keys.slice(0, end)).join("");
    if (text) {
      field.setRangeText(text, field.selectionStart ?? field.value.length, field.selectionEnd ?? field.value.length, "end");
      field.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: text }));
    }
    // A boundary key can close this editor. Never send later input to the next focus owner.
    if (end >= 0 && document.activeElement === field) {
      field.dispatchEvent(new KeyboardEvent("keydown", { key: t.keys[end], bubbles: true, cancelable: true }));
    }
    return;
  }
  if (field?.matches("input, textarea, select, [contenteditable=true]")) { typeAhead = undefined; return; }
  requestAnimationFrame(() => flushTypeAhead(t));
}

function trackerKeys(e: KeyboardEvent, root: HTMLElement, store: WorkspaceStore, databaseID: string, readOnly: boolean, create: () => void, assign: ((rowID: string, at: HTMLElement) => void) | undefined) {
  const target = e.target as HTMLElement;
  if (e.isComposing || e.keyCode === 229) {
    // Let the IME cancel its own composition without closing the cell popover.
    if (e.key === "Escape" && target instanceof HTMLInputElement && target.dataset.taskTitleRow) e.stopPropagation();
    return;
  }
  // ⌘A, solange noch nichts den Fokus hat: in die Ansicht gehen und dort alles wählen (sonst fiele die Taste ins Leere).
  if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "a" && !readOnly && !e.defaultPrevented && idleFocus(target) && !document.querySelector("dialog[open], [role=dialog]")) {
    if (!focusView(root)) return;
    e.preventDefault(); e.stopPropagation();
    document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "a", metaKey: e.metaKey, ctrlKey: e.ctrlKey, bubbles: true, cancelable: true }));
    return;
  }
  if (e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented) return;
  const field = target.matches("input, textarea") || target.isContentEditable;
  // Das Feld hat den Fokus, bevor der nächste Frame den Puffer abliefert: erst den Puffer, dann diese Taste.
  if (typeAhead && field) flushTypeAhead(typeAhead);
  // Der Fokus liegt auf der Hälfte selbst (die Hülle fängt ihn dort auf, wenn das fokussierte Element verschwand) – wie body
  if (!idleFocus(target) && !root.contains(target)) return;
  if (typeAhead && performance.now() <= typeAhead.until && !field && (e.key.length === 1 || TYPE_AHEAD_KEYS.has(e.key))) {
    e.preventDefault(); e.stopPropagation();
    typeAhead.keys.push(e.key);
    return;
  }
  // Öffnet die Tabelle gerade ein Feld, gehören die Zeichen schon dem Feld (auch wenn sie noch am Raster ankommen).
  if (target.closest(TYPING) || root.querySelector("[role$=grid][data-editing]")) return;
  const done = () => { e.preventDefault(); e.stopPropagation(); };
  const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  const a = document.activeElement as HTMLElement | null;
  const inView = !!a && root.contains(a) && a.matches(FOCUS_ITEMS);
  if (key === "j" || key === "k") {
    done();
    if (inView) a.dispatchEvent(new KeyboardEvent("keydown", { key: key === "j" ? "ArrowDown" : "ArrowUp", bubbles: true, cancelable: true }));
    else focusView(root);
  } else if (key === "Enter" && !e.shiftKey && inView && a.matches("[role$=grid]")) {
    // Tabelle: Enter auf dem Namen öffnet die Aufgabe (Leertaste der Tabelle); der Name ändert sich mit F2 (Buchstaben sind hier Befehle und schreiben nicht).
    if (!document.getElementById(a.getAttribute("aria-activedescendant") ?? "")?.classList.contains("title")) return;
    done();
    a.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true, cancelable: true }));
  } else if (/^[nex]$/.test(key) && (e.repeat || (e.shiftKey && key !== "x"))) {
    // Gehalten legte N reihenweise Aufgaben an; verbraucht wird die Taste trotzdem, die Tabelle schriebe sie sonst hinein.
    done();
  } else if (key === "n" && !readOnly) {
    done();
    create();
  } else if (key === "s" && !e.shiftKey && !readOnly) {
    // Stand wählen wie in Linear: der Kreis vor dem Namen der aktiven Zeile öffnet sein Menü.
    const row = focusedRow(root);
    const circle = row ? root.querySelector<HTMLElement>(`[data-row-id="${CSS.escape(row)}"] .dbui-row-status`) : null;
    if (!circle) return;
    done();
    if (!e.repeat) circle.click();
  } else if (key === "a" && !e.shiftKey && assign) {
    // Zuweisen wie in jedem Bereich: Menü der Agenten und Squads an der aktiven Zeile.
    const row = focusedRow(root);
    const at = row ? root.querySelector<HTMLElement>(`[data-row-id="${CSS.escape(row)}"]`) : null;
    if (!row || !at) return;
    done();
    if (!e.repeat) assign(row, at);
  } else if (key === "e" && !readOnly && root.querySelector("[data-mark-done] button")) {
    // Mehrere gewählt: alle auf einmal, ein Undo.
    done();
    root.querySelector<HTMLElement>("[data-mark-done] button")!.click();
  } else if (key === "e" && !readOnly) {
    const row = focusedRow(root), to = completedOption(store, databaseID);
    if (!row || !to) return;
    done();
    setValue(store, row, to.propertyID, pv("status", to.optionID));
    // Im Board wandert die Karte in eine andere Spalte und wird neu gebaut: der Fokus geht mit, sonst ist die nächste Taste tot.
    if (inView && !a.matches("[role$=grid]")) followRow(root, row, a);
  } else if (key === "x" && !readOnly) {
    // Markieren wie der Haken vor der Zeile; Shift+X markiert bis zur zuletzt markierten Zeile.
    const row = focusedRow(root);
    const box = row ? root.querySelector<HTMLInputElement>(`[data-row-id="${row}"] .dbui-row-check`) : null;
    if (!box) return;
    done();
    box.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, shiftKey: e.shiftKey }));
  } else if (/^[1-9]$/.test(key)) {
    const tab = root.querySelectorAll<HTMLElement>("[role=tab]")[Number(key) - 1];
    if (!tab) return;
    done();
    openTab(root, tab);
  }
}

/**
 * Fokus der Karte `row` nachtragen, sobald ihr alter Platz `from` verschwindet. Wann das Board neu zeichnet, steht nicht
 * fest (unter Last erst nach mehreren Bildern); wer inzwischen woanders hingeht, behält seinen Fokus.
 */
function followRow(root: HTMLElement, row: string, from: HTMLElement) {
  const until = performance.now() + 1000;
  let lost = 0;
  const look = () => {
    const now = document.activeElement;
    if (now === from && from.isConnected) { if (performance.now() < until) requestAnimationFrame(look); return; }
    if (!idleFocus(now)) return;
    const card = root.querySelector<HTMLElement>(`[data-row-id="${CSS.escape(row)}"]`);
    const item = card?.matches(FOCUS_ITEMS) ? card : card?.querySelector<HTMLElement>(FOCUS_ITEMS);
    if (item) item.focus({ preventScroll: true });
    // Die Ansicht zeigt Erledigtes nicht: dann zum ersten Eintrag.
    else if (++lost > 3) focusView(root);
    else requestAnimationFrame(look);
  };
  requestAnimationFrame(look);
}

/** Ansicht wechseln. Sie bekommt den Fokus, sobald sie gezeichnet ist (j/k gehen sofort weiter), außer jemand ist inzwischen woanders (Astra, E2-032). */
export function openTab(root: HTMLElement, tab: HTMLElement) {
  const from = document.activeElement;
  if (tab.getAttribute("aria-selected") !== "true") tab.click();
  requestAnimationFrame(() => requestAnimationFrame(() => {
    const now = document.activeElement;
    if (now === from || now === tab || idleFocus(now)) focusView(root);
  }));
}

/** Fokus in die Ansicht: das Raster der Tabelle (die erste Zelle wird aktiv) oder der erste Eintrag. */
function focusView(root: HTMLElement): boolean {
  const first = root.querySelector<HTMLElement>(FOCUS_ITEMS);
  first?.focus({ preventScroll: true });
  return !!first;
}

/** Was die Leiste des Bereichs vom Tracker zeigt: seine Ansichten (welche offen ist) und die Projekte mit offenen Aufgaben. */
export interface TrackerNav {
  views: { id: string; name: string; type: string }[];
  current: string | undefined;
  projects: { id: string; name: string; open: number }[];
  /** Property „Project“ (für den Filter aus der Leiste). */
  projectProperty: string | undefined;
  /** Ansicht öffnen (wie ein Klick auf ihren Reiter); der Fokus geht in die Ansicht. */
  show: (viewID: string) => void;
}

/** Projekte (Auswahl-Spalte „Project“) mit der Zahl ihrer offenen Aufgaben, in der Reihenfolge der Optionen. */
export function projectCounts(store: WorkspaceStore, databaseID: string): TrackerNav["projects"] {
  const db = store.databases.get(databaseID);
  const project = db?.properties.find((p) => p.type === "select" && p.name === "Project");
  const status = db?.properties.find((p) => p.type === "status");
  if (!project) return [];
  const closed = new Set(status?.statusGroups?.at(-1)?.optionIDs ?? []);
  const open = new Map<string, number>();
  for (const id of store.children("d:" + databaseID)) {
    const row = store.blocks.get(id);
    if (!row || row.trashedAt !== undefined || row.props?.isTemplate === true) continue;
    const st = status ? valueCase(row.values?.[status.id])?.[1] : undefined;
    if (typeof st === "string" && closed.has(st)) continue;
    const v = valueCase(row.values?.[project.id])?.[1];
    if (typeof v === "string") open.set(v, (open.get(v) ?? 0) + 1);
  }
  return (project.options ?? []).map((o) => ({ id: o.id, name: o.name, open: open.get(o.id) ?? 0 }));
}

/** Filter „nur dieses Projekt“ für alle Ansichten (aus der Leiste); neue Aufgaben bekommen das Projekt mit. */
export function projectScope(propertyID: string, optionID: string): FilterGroup {
  return { combinator: "and", items: [{ condition: { _0: { id: "tasks-project", propertyID, op: "equals", value: { options: { _0: [optionID] } } } } }] };
}

export function TaskTracker({ client, state, onCount, onNav, scope, showIssues, creating, onCreated, native }: { showIssues?: boolean; native?: NativeListFrame | undefined; creating: boolean; onCreated: () => void; client: StoreClient; state: ShellState; onCount: (text: string | undefined) => void; onNav?: (nav: TrackerNav | undefined) => void; scope?: FilterGroup | undefined }) {
  const [tracker, setTracker] = useState<{ blockID: string; trashed: boolean } | null>();
  const [replica, setReplica] = useState<PageReplica>();
  const [failed, setFailed] = useState<string>();
  const now = useNow(60_000);
  const trashedNow = tracker ? state.outline?.trash.some((x) => x.id === tracker.blockID) ?? tracker.trashed : false;

  useEffect(() => {
    if (!state.ready) return;
    let alive = true;
    client.command<{ blockID: string; trashed: boolean } | undefined>({ op: "ensureTasks" }).then((t) => { if (alive) setTracker(t ?? null); }, (e: unknown) => { if (alive) setFailed(e instanceof Error ? e.message : String(e)); });
    return () => { alive = false; };
  }, [client, state.ready]);

  const blockID = tracker && !trashedNow ? tracker.blockID : undefined;
  useEffect(() => {
    if (!blockID) return;
    let alive = true;
    let opened: PageReplica | undefined;
    client.openPage(blockID).then((r) => {
      if (alive) { opened = r; setReplica(r); } else r.close();
    }, (e: Error) => { if (alive) setFailed(e.message); });
    return () => { alive = false; opened?.close(); setReplica(undefined); };
  }, [client, blockID]);

  const store = replica?.store;
  const revision = useSyncExternalStore(store ? (fn) => store.observe(() => fn()) : noop, () => store?.revision ?? -1);
  const block = store && blockID ? store.blocks.get(blockID) : undefined;
  const databaseID = isTaskTracker(block) && typeof block?.props?.databaseID === "string" ? block.props.databaseID : undefined;
  const backlog = useProjectOnlyRows(state.agents);
  const excludeRows = scope || showIssues || !backlog.size ? undefined : backlog;
  const count = useMemo(() => (store && databaseID ? taskCount(store, databaseID, excludeRows) : ""), [store, databaseID, revision, excludeRows]);
  useEffect(() => { onCount(count || undefined); return () => onCount(undefined); }, [count, onCount]);

  // Beim Öffnen des Bereichs steht der Fokus in der Ansicht (wenn er sonst nirgends ist): j/k und die Pfeile gelten sofort.
  const body = useRef<HTMLDivElement>(null);
  const paneActive = useContext(ActivePane);
  const shown = !!store && !!databaseID;
  useEffect(() => {
    if (!paneActive) return;
    return () => { typeAhead = undefined; };
  }, [paneActive]);
  useEffect(() => {
    if (!shown || !paneActive) return;
    const t = setTimeout(() => {
      const a = document.activeElement;
      // Am Telefon gibt es keine Tasten: dort bliebe nur ein Rahmen um die erste Aufgabe.
      if (body.current && idleFocus(a) && !document.documentElement.hasAttribute("data-phone")) {
        focusView(body.current);
        // Niemand hat eine Taste gedrückt: die Zeile ist nur leise getönt, Rahmen und Werkzeuge kommen mit der ersten.
        document.activeElement?.toggleAttribute("data-rest", body.current.contains(document.activeElement));
      }
    }, 0);
    return () => clearTimeout(t);
  }, [shown, paneActive]);

  // Leiste des Bereichs: Ansichten und Projekte. Welche Ansicht offen ist, weiß die Datenbank-Ansicht selbst; hier
  // wird es an ihren Reitern abgelesen (aria-selected), damit Klick, Taste 1–9 und Leiste dasselbe zeigen.
  const [current, setCurrent] = useState<string>();
  useEffect(() => {
    const root = body.current;
    if (!shown || !root) return;
    const read = () => setCurrent(root.querySelector<HTMLElement>("[role=tab][aria-selected=true]")?.dataset.viewId);
    read();
    const seen = new MutationObserver(read);
    seen.observe(root, { subtree: true, childList: true, attributes: true, attributeFilter: ["aria-selected"] });
    return () => seen.disconnect();
  }, [shown]);
  const nav = useMemo<TrackerNav | undefined>(() => {
    if (!store || !databaseID) return undefined;
    const views = [...store.views.values()].filter((v) => v.databaseID === databaseID && v.widgetOf === undefined).map((v) => ({ id: v.id, name: v.name, type: v.type as string }));
    const show = (viewID: string) => {
      const root = body.current;
      const tab = root?.querySelector<HTMLElement>(`[role=tab][data-view-id="${viewID}"]`);
      if (!root || !tab) return;
      openTab(root, tab);
    };
    const projectProperty = store.databases.get(databaseID)?.properties.find((p) => p.type === "select" && p.name === "Project")?.id;
    return { views, current, projects: projectCounts(store, databaseID), projectProperty, show };
  }, [store, databaseID, revision, current]);
  useLayoutEffect(() => { onNav?.(nav); }, [nav, onNav]);
  useEffect(() => () => onNav?.(undefined), [onNav]);

  const readOnly = state.status.state === "readonly";
  const createRow = useRef<(() => boolean) | null>(null);
  const [createError, setCreateError] = useState(false);
  const create = useCallback(() => {
    // The toolbar appends a row synchronously, regardless of view sorting and filters.
    const parent = "d:" + databaseID;
    const last = store?.children(parent).at(-1);
    if (!createRow.current?.()) { setCreateError(true); return; }
    setCreateError(false);
    const rowID = store?.children(parent).at(-1);
    if (rowID && rowID !== last && body.current?.querySelector("[role$=grid]")) {
      const t = (typeAhead = { rowID, until: performance.now() + TYPE_AHEAD_MS, keys: [] });
      requestAnimationFrame(() => flushTypeAhead(t));
    }
  }, [store, databaseID]);
  const ai = useSyncExternalStore(aiSetting.subscribe, aiSetting.get);
  // Dieselbe Liste, solange Agenten und Squads gleich heißen: ein laufender Agent ändert den Stand jede Sekunde.
  const named = useMemo(() => (ai && !readOnly && !isGuest() ? assignables(state.agents) : []), [ai, readOnly, state.agents]);
  const people = useSame(named);
  // Derselbe Weg wie „Assign“ auf Home: ein Lauf an der Aufgabe, der Agent steht danach in ihrem Feld.
  const assign = useMemo(() => (people.length ? (rowID: string, at: HTMLElement) => showMenu(people.map((p) => ({
    label: p.name, ...(p.kind === "squad" ? { hint: "Squad" } : {}),
    run: () => {
      const to = personRef(p.value);
      if (!to) return;
      setAssignError(undefined);
      assignWithUndo(client, rowID, to.kind === "agent" ? { agentID: to.id } : { squadID: to.id }, p.name)
        .catch((e: unknown) => setAssignError(e instanceof Error ? e.message : String(e)));
    },
  })), at, { label: "Assign to" }) : undefined), [people, client]);
  const [assignError, setAssignError] = useState<string>();
  const handled = useRef(false);
  useEffect(() => {
    if (!creating) { handled.current = false; return; }
    if (handled.current || (!shown && !failed && tracker !== null && !trashedNow)) return;
    handled.current = true;
    onCreated();
    if (shown && paneActive && !readOnly) create();
  }, [creating, shown, failed, tracker, trashedNow, paneActive, readOnly, create, onCreated]);
  // The grid can receive a shortcut before passive effects run. Install its handler before paint.
  useLayoutEffect(() => {
    if (!paneActive) return;
    if (!store || !databaseID) return;
    const on = (e: KeyboardEvent) => { if (body.current) trackerKeys(e, body.current, store, databaseID, readOnly, create, assign); };
    window.addEventListener("keydown", on, true);
    return () => window.removeEventListener("keydown", on, true);
  }, [store, databaseID, readOnly, paneActive, create, assign]);

  // Die Ansicht zeichnet nur mit den Aufgaben neu, nicht mit jedem Schritt eines Agenten oder jeder Minute der Uhr.
  const View = slots.DatabaseView, frame = nativeScreens() ? native : undefined;
  const view = useMemo(() => (store && blockID && databaseID && View
    ? <View createRowRef={createRow} store={store} blockID={blockID} databaseID={databaseID} readOnly={readOnly} onOpenPage={(id) => { location.hash = "page-" + id; }} asPage scope={scope} excludeRows={excludeRows} native={frame} />
    : undefined), [View, store, blockID, databaseID, readOnly, scope, excludeRows, frame, revision]);

  if (failed) return <p className="t-desc" role="alert">Couldn't open your tasks: {failed}</p>;
  if (tracker === null) return <p className="t-desc">Tasks can't be set up in this workspace.</p>;
  if (tracker && trashedNow) {
    return (
      <div className="tasks-trashed" data-testid="tasks-trashed">
        <p className="t-desc">Your task list is in the Trash.</p>
        {!readOnly && <BasedButton variant="secondary" label="Restore" onClick={() => {
          void client.command({ op: "restore", ids: [tracker.blockID] }).then(() => setTracker({ ...tracker, trashed: false }),
            (e: unknown) => setFailed(e instanceof Error ? e.message : String(e)));
        }} />}
      </div>
    );
  }
  if (!view) return <div className="screen-loading" role="status" aria-label="Loading tasks" {...(native && nativeScreens() ? nativeListPage(native.page) : {})} />;
  return (
    <div className="page-body" data-testid="tasks-tracker" ref={body} data-letters="free">
      {createError ? <p role="alert" className="t-desc">Switch to an editable task view to create a task.</p> : null}
      {assignError ? <p role="alert" className="t-desc">{assignError}</p> : null}
      {view}
      <AgentBadges root={body} snap={state.agents} nowMs={now} onOpenRun={(id) => { location.hash = "agent-" + id; }} />
      {/* Die Tasten des Bereichs (keymap.ts, Stelle „Tasks“), sichtbar unter der Ansicht */}
      <AreaKeys testID="tasks-keys" hints={[
        { keys: "J / K", label: "move" }, { keys: "Enter", label: readOnly ? "open" : "open or edit" },
        ...(readOnly ? [] : [
          { keys: ACTION_KEYS.edit, label: "rename" }, { keys: "S", label: "status" }, ...(assign ? [{ keys: ACTION_KEYS.assign, label: "assign" }] : []),
          { keys: ACTION_KEYS.done, label: "complete" }, { keys: ACTION_KEYS.select, label: "select" },
          { keys: ACTION_KEYS.selectAll, label: "select all" }, { keys: ACTION_KEYS.create, label: "new task" },
        ]),
        { keys: ACTION_KEYS.search, label: "search" }, { keys: "1–9", label: "switch view" },
      ]} />
    </div>
  );
}
