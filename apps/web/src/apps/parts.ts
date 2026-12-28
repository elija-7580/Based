// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Gemeinsames der eigenen Apps: Replik einer Seite, Breite der Fläche, Namen und Zeichen der Bausteine, Ändern mit ⌘Z.
import type { WorkspaceStore } from "@based/core";
import type { AppChange, AppPreset } from "@based/brain/apps";
import { followRelation, liveDatabase, type AppBlock, type AppPage } from "@based/brain/apps/model";
import { titleOf } from "@based/core";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import type { IconName } from "../icons.js";
import { runUndoable } from "../shell/pageUndo.js";
import type { PageReplica, StoreClient } from "../worker/client.js";

export const newID = () => crypto.randomUUID().toUpperCase();
export const reason = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Eine App ändern; jeder Aufruf ist ein Schritt für ⌘Z. `false`: es ging nicht, der Grund steht als Meldung da. */
export async function changeApp(client: StoreClient, change: AppChange, text?: string): Promise<boolean> {
  try { return await runUndoable(client, { op: "app", change }, text); }
  catch (e) { client.showNotice(reason(e)); return false; }
}

export const PRESETS: readonly { id: AppPreset; label: string; description: string; icon: IconName }[] = [
  { id: "sales", label: "Sales", description: "Companies, people and deals, with their mail, meetings and tasks", icon: "buildings" },
  { id: "team", label: "Team", description: "People, time off and check-ins", icon: "teamspace" },
  { id: "blank", label: "Blank app", description: "Start empty and add what you need", icon: "apps" },
];

/** Eben angelegte leere Apps öffnen gleich zum Bauen. */
export const openToBuild = new Set<string>();

/** Die Replik einer Seite (oder App), solange sie gezeigt wird; zeichnet bei jeder Änderung darin neu. */
export function useReplica(client: StoreClient, pageID: string | undefined): { store?: WorkspaceStore | undefined; failed?: boolean | undefined; retry: () => void } {
  const [state, setState] = useState<{ id?: string; store?: WorkspaceStore; failed?: boolean }>({});
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!pageID) return;
    let alive = true;
    let opened: PageReplica | undefined;
    client.openPage(pageID).then((r) => {
      if (alive) { opened = r; setState({ id: pageID, store: r.store }); } else r.close();
    }, () => { if (alive) setState({ id: pageID, failed: true }); });
    return () => { alive = false; opened?.close(); };
  }, [client, pageID, attempt]);
  const store = state.id === pageID ? state.store : undefined;
  useSyncExternalStore(useCallback((fn: () => void) => store?.observe(() => fn()) ?? (() => undefined), [store]), () => store?.revision ?? -1);
  return { store, failed: state.id === pageID && state.failed, retry: () => { setState({}); setAttempt((n) => n + 1); } };
}

/** Breite eines Elements in rem, auf ganze gerundet; `undefined`, bis gemessen ist. */
export function useWidth(): [(el: HTMLElement | null) => void, number | undefined] {
  const [el, setEl] = useState<HTMLElement | null>(null);
  const [width, setWidth] = useState<number>();
  useEffect(() => {
    if (!el) return;
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
    const measure = () => { if (el.clientWidth) setWidth(Math.floor(el.clientWidth / rem)); };
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, [el]);
  return [setEl, width];
}

/** Ein Wert, der erst gilt, wenn er kurz stehen bleibt: Durchblättern der Liste fragt nicht für jede Zeile Mail und Kalender. */
export function useSettled<T>(value: T, delay = 180): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    if (Object.is(settled, value)) return;
    const t = setTimeout(() => setSettled(() => value), delay);
    return () => clearTimeout(t);
  }, [settled, value, delay]);
  return settled;
}

/** Was man hinzufügen kann. Formular und Diagramm sind Datenbank-Bausteine mit dieser Ansicht. */
export const ADDABLE = [
  { key: "database", kind: "database", view: "table", label: "Database", icon: "database" },
  { key: "details", kind: "details", label: "Details", icon: "outline" },
  { key: "mail", kind: "mail", label: "Mail", icon: "mail" },
  { key: "calendar", kind: "calendar", label: "Calendar", icon: "calendar" },
  { key: "tasks", kind: "tasks", label: "Tasks", icon: "tasks" },
  { key: "notes", kind: "notes", label: "Notes", icon: "page" },
  { key: "form", kind: "database", view: "form", label: "Form", icon: "form" },
  { key: "chart", kind: "database", view: "chart", label: "Chart", icon: "chart" },
] as const satisfies readonly { key: string; kind: string; view?: string; label: string; icon: IconName }[];
export type Addable = (typeof ADDABLE)[number];
/** Zeigen etwas über die gewählte Zeile und brauchen deshalb eine Liste. */
export const NEEDS_LIST: ReadonlySet<string> = new Set(["details", "notes"]);

export const VIEW_LABELS: Record<string, string> = { table: "Table", board: "Board", list: "List", gallery: "Gallery", calendar: "Calendar", timeline: "Timeline", chart: "Chart", form: "Form" };

export const databaseName = (store: WorkspaceStore, id: string | undefined): string | undefined => {
  const db = liveDatabase(store, id);
  return db && (titleOf(store, db.blockID) || "Untitled");
};

export const blockLabel = (store: WorkspaceStore, b: AppBlock): string =>
  b.title || (b.kind === "database" ? databaseName(store, b.databaseID) : ADDABLE.find((a) => a.kind === b.kind)?.label) || "Block";

/** Folgt der Baustein der Zeile, die links gewählt ist? */
export const follows = (page: AppPage, b: AppBlock): boolean => !!page.list && b.follow !== false;

/** Welche Datenbank ein neuer Baustein zuerst zeigt: eine, die mit der Liste verbunden und noch nicht da ist, sonst irgendeine. */
export function firstDatabase(store: WorkspaceStore, page: AppPage, choices: readonly { id: string; relations: readonly { databaseID: string }[] }[]): string | undefined {
  const used = new Set(page.blocks.map((b) => b.databaseID));
  const linked = page.list ? choices.filter((d) => d.relations.some((r) => r.databaseID === page.list!.databaseID)) : [];
  return (linked.find((d) => !used.has(d.id)) ?? linked[0] ?? (page.list ? liveDatabase(store, page.list.databaseID) : undefined) ?? choices.find((d) => !used.has(d.id)) ?? choices[0])?.id;
}

/** Relation, über die der Baustein der Liste folgt (nur, wenn er folgt). */
export const relationOf = (store: WorkspaceStore, page: AppPage, b: AppBlock) =>
  follows(page, b) ? followRelation(liveDatabase(store, b.databaseID), b, page.list!.databaseID) : undefined;
