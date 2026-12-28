// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// App-Baukasten (Elijá 28.12.2026: „komplett fertig ausgebaut … trotzdem komplett für 'n Agent zugänglich“): eigene
// Apps aus Seiten und Bausteinen. Hier steht nur die Form; geändert wird sie in edit.ts, die fertigen Apps in presets.ts.
//
//   app                       { type: "app", parent: "w", text: Name, props: { app: { v: 1, icon, pages: […] } } }
//   ├─ databaseInline         verknüpfte Ansicht einer vorhandenen Datenbank (ein Baustein oder die Liste einer Seite)
//   └─ databaseInline …
//
// Eine App besitzt keine Daten: ihre Datenbank-Bausteine sind verknüpfte Ansichten mit eigenen Filtern und Spalten, das
// Original bleibt, wie es ist. Mail und Termine werden nie gespeichert, nur beim Ansehen geholt.
// Format: eine additive Blockart (docs/data-format.md). Unbekannte Felder und Bausteine bleiben beim Schreiben erhalten.
import { titleOf, trashedRoot, type Block, type Database, type FilterGroup, type PropertySchema, type WorkspaceStore } from "@based/core";

export const APP_TYPE = "app";

/** Arten von Bausteinen. Formular und Diagramm sind Datenbank-Bausteine mit dieser Ansicht. */
export const APP_BLOCK_KINDS = ["database", "details", "mail", "calendar", "tasks", "notes"] as const;
export type AppBlockKind = (typeof APP_BLOCK_KINDS)[number];

/** Ansichten, mit denen ein Datenbank-Baustein beginnen kann. */
export const APP_VIEWS = ["table", "board", "list", "gallery", "calendar", "timeline", "chart", "form"] as const;
export type AppView = (typeof APP_VIEWS)[number];

export const APP_WIDTHS = ["half", "full"] as const;
export type AppWidth = (typeof APP_WIDTHS)[number];

/** Zeichen einer App in der Leiste (Namen aus apps/web/src/icons.tsx). */
export const APP_ICONS = ["apps", "buildings", "teamspace", "person", "calendar", "mail", "tasks", "database", "board", "folder", "star", "flag", "phone", "bulb", "chat"] as const;

export interface AppList {
  databaseID: string;
  /** Verknüpfte Ansicht unter der App: holt die Zeilen und trägt Filter und Sortierung der Liste. */
  blockID: string;
}

export interface AppBlock {
  id: string;
  /** Offen: eine neuere App kann Arten kennen, die diese nicht zeigt. */
  kind: AppBlockKind | (string & {});
  title?: string;
  width?: AppWidth;
  /** `false`: zeigt immer alles. Sonst folgt der Baustein der gewählten Zeile, wenn die Seite eine Liste hat. */
  follow?: boolean;
  /** Relation der Datenbank, über die sie folgt; ohne: die erste, die auf die Liste zeigt. */
  via?: string;
  databaseID?: string;
  /** Verknüpfte Ansicht unter der App. */
  viewBlockID?: string;
}

export interface AppPage {
  id: string;
  name: string;
  /** Liste links; ihre gewählte Zeile bestimmt, was die Bausteine zeigen. */
  list?: AppList;
  blocks: AppBlock[];
}

export interface AppInfo {
  id: string;
  name: string;
  icon: string;
  pages: AppPage[];
}

/** Wie sie im Record steht (mit allem, was eine neuere App dazugeschrieben hat). */
export interface AppData {
  v: number;
  icon?: string;
  pages: AppPage[];
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** Der Aufbau einer App. Kaputte Einträge fallen beim Lesen weg, statt die ganze App unlesbar zu machen. */
export function appData(b: Block | undefined): AppData | undefined {
  if (b?.type !== APP_TYPE) return undefined;
  const raw = (b.props as Record<string, unknown> | undefined)?.app;
  if (!isObj(raw)) return { v: 1, pages: [] };
  const pages = (Array.isArray(raw.pages) ? raw.pages : []).filter((p): p is Record<string, unknown> => isObj(p) && typeof p.id === "string").map((p) => ({
    ...p,
    name: typeof p.name === "string" ? p.name : "Page",
    blocks: (Array.isArray(p.blocks) ? p.blocks : []).filter((x) => isObj(x) && typeof x.id === "string" && typeof x.kind === "string"),
  })) as unknown as AppPage[];
  for (const p of pages) if (p.list && (typeof p.list.databaseID !== "string" || typeof p.list.blockID !== "string")) delete p.list;
  return { ...raw, v: typeof raw.v === "number" ? raw.v : 1, pages };
}

export function appInfo(store: WorkspaceStore, id: string): AppInfo | undefined {
  const b = store.blocks.get(id), data = appData(b);
  if (!b || !data) return undefined;
  return { id, name: titleOf(store, id), icon: data.icon ?? "apps", pages: data.pages };
}

/** Alle Apps in der Reihenfolge der Leiste. */
export function listApps(store: WorkspaceStore): AppInfo[] {
  return store.children("w").flatMap((id) => {
    const b = store.blocks.get(id);
    const info = b?.type === APP_TYPE && b.trashedAt === undefined ? appInfo(store, id) : undefined;
    return info ? [info] : [];
  });
}

/** Gelöschte Apps, zuletzt gelöschte zuerst (sie stehen nicht im Papierkorb der Seiten). */
export function deletedApps(store: WorkspaceStore): AppInfo[] {
  return store.children("w").flatMap((id) => {
    const b = store.blocks.get(id);
    return b?.type === APP_TYPE && b.trashedAt !== undefined ? [b] : [];
  }).sort((a, b) => b.trashedAt! - a.trashedAt!).map((b) => appInfo(store, b.id)!);
}

/** Gibt es die Datenbank noch (und liegt sie nicht im Papierkorb)? */
export function liveDatabase(store: WorkspaceStore, id: string | undefined): Database | undefined {
  const db = id ? store.databases.get(id) : undefined;
  return db && store.blocks.has(db.blockID) && !trashedRoot(store, db.blockID) ? db : undefined;
}

/** Relationen von `db` auf `targetID`: über sie kann ein Baustein der Liste folgen. */
export const relationsTo = (db: Database | undefined, targetID: string): PropertySchema[] =>
  db?.properties.filter((p) => p.type === "relation" && p.relation?.databaseID === targetID) ?? [];

/** Die Relation, über die dieser Baustein der Liste folgt; `undefined`, wenn beide nichts verbindet. */
export function followRelation(db: Database | undefined, block: AppBlock, listID: string): PropertySchema | undefined {
  const all = relationsTo(db, listID);
  return all.find((p) => p.id === block.via) ?? all[0];
}

/** Filter „nur die gewählte Zeile“; neue Einträge bekommen sie als Wert mit. */
export const followScope = (relationID: string, rowID: string): FilterGroup =>
  ({ combinator: "and", items: [{ condition: { _0: { id: "app-follow", propertyID: relationID, op: "contains", value: { options: { _0: [rowID] } } } } }] });

const emailsIn = (b: Block | undefined, db: Database | undefined): string[] => (db?.properties ?? []).flatMap((p) => {
  const v = p.type === "email" ? (b?.values?.[p.id] as { email?: { _0?: unknown } } | undefined)?.email?._0 : undefined;
  return typeof v === "string" && v.includes("@") ? [v.trim().toLowerCase()] : [];
});

/** Mit wem es zu tun hat: eigene Adressen, sonst die der verbundenen Zeilen (Firma → ihre Personen). */
export function appContact(store: WorkspaceStore, rowID: string): { emails: string[]; names: string[] } {
  const row = store.blocks.get(rowID);
  const db = row?.parent.startsWith("d:") ? store.databases.get(row.parent.slice(2)) : undefined;
  if (!row || !db) return { emails: [], names: [] };
  const own = emailsIn(row, db);
  const related = own.length ? [] : db.properties.flatMap((p) => {
    const target = p.type === "relation" && p.relation ? store.databases.get(p.relation.databaseID) : undefined;
    if (!target || target.id === db.id) return [];
    const ids = (row.values?.[p.id] as { relation?: { _0?: unknown } } | undefined)?.relation?._0;
    return Array.isArray(ids) ? ids.flatMap((id) => { const b = store.blocks.get(String(id)); return b && b.trashedAt === undefined ? emailsIn(b, target) : []; }) : [];
  });
  return { emails: [...new Set([...own, ...related])], names: [titleOf(store, rowID)] };
}
