// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Apps ändern: ein Weg für Oberfläche und Agenten (tools/app-tools.ts). Jeder Aufruf ist ein Undo-Schritt. Kleine
// Schritte statt „die ganze App speichern“: bauen Mensch und Agent gleichzeitig, überschreibt keiner den anderen.
import {
  ZERO_STAMP, canonicalStringify, dbops, keyBetween, keyOf, makeBlock, restorePages, trashPages,
  type Block, type DatabaseView, type Tx, type WorkspaceStore,
} from "@based/core";
import {
  APP_BLOCK_KINDS, APP_ICONS, APP_TYPE, APP_VIEWS, APP_WIDTHS, appData, appInfo, appContact, deletedApps, listApps, liveDatabase, relationsTo,
  type AppBlock, type AppData, type AppInfo, type AppPage,
} from "./model.js";
import { openTaskList } from "../home/due.js";
import { buildPreset, type AppPreset } from "./presets.js";
import { resolveDatabase } from "./sources.js";

export interface NewAppBlock {
  /** Vorher vergebene Kennung (damit „Wiederholen“ denselben Baustein anlegt). */
  id?: string;
  kind: string;
  title?: string;
  width?: string;
  follow?: boolean;
  /** Kennung einer Datenbank oder „companies“, „people“, „tasks“. */
  databaseID?: string;
  /** Womit die verknüpfte Ansicht beginnt; danach ändert man sie in der Ansicht selbst. */
  view?: string;
  via?: string;
}

export type AppEdit =
  | { do: "rename"; name: string }
  | { do: "icon"; icon: string }
  | { do: "addPage"; id?: string; name: string; list?: string; blocks?: NewAppBlock[]; at?: number }
  | { do: "page"; pageID: string; name?: string; /** `null`: ohne Liste. */ list?: string | null }
  | { do: "movePage"; pageID: string; to: number }
  | { do: "removePage"; pageID: string }
  | ({ do: "addBlock"; pageID: string; at?: number } & NewAppBlock)
  | { do: "block"; blockID: string; title?: string; width?: string; follow?: boolean; via?: string; databaseID?: string; view?: string }
  | { do: "moveBlock"; blockID: string; pageID?: string; to: number }
  | { do: "removeBlock"; blockID: string };

export type AppsQuery =
  | { op: "list" }
  | { op: "get"; id: string }
  /** Datenbanken zur Wahl, mit den Relationen auf `listID`. */
  | { op: "databases" }
  /** Mit wem die gewählte Zeile zu tun hat (für Mail und Termine). */
  | { op: "contact"; rowID: string }
  /** Offene Aufgaben: alle, oder nur die mit `rowID` verbundenen (die Verbindungen kennt der Worker und nennt sie als `ids`). */
  | { op: "tasks"; rowID?: string; ids?: string[] }
  | { op: "deleteForever"; id: string };

export type AppChange =
  | { op: "create"; id?: string; name?: string; icon?: string; preset?: AppPreset }
  | { op: "duplicate"; id: string; newID?: string }
  | { op: "edit"; id: string; edits: AppEdit[] }
  | { op: "move"; id: string; /** Vor diese App; ohne: ans Ende. */ before?: string }
  | { op: "remove"; id: string }
  | { op: "restore"; id: string };

export interface AppsOverview { apps: AppInfo[]; deleted: AppInfo[] }
export interface AppDatabase { id: string; title: string; relations: { id: string; name: string; databaseID: string }[] }

export const newID = () => crypto.randomUUID().toUpperCase();
const clean = (s: string | undefined, max: number) => (s ?? "").replace(/\s+/g, " ").trim().slice(0, max);
/** So viele passen sinnvoll nebeneinander; schützt auch vor einem Agenten, der sich im Kreis dreht. */
export const APP_LIMITS = { pages: 20, blocks: 24 } as const;

const isOneOf = <T extends string>(list: readonly T[], v: string | undefined): v is T => list.includes(v as T);

function own(store: WorkspaceStore, id: string): Block {
  const b = store.blocks.get(id);
  if (b?.type !== APP_TYPE || b.trashedAt !== undefined) throw new Error("This app no longer exists.");
  return b;
}

const write = (tx: Tx, id: string, data: AppData) => tx.update(id, (b) => { b.props = { ...b.props, app: data } as unknown as NonNullable<Block["props"]>; });

/** Verknüpfte Ansicht unter der App; ihre Startansicht richtet sich nach `view`. */
export function linkView(store: WorkspaceStore, appID: string, databaseID: string, view = "table", blockID = newID()): string {
  if (!liveDatabase(store, databaseID)) throw new Error("This database no longer exists.");
  const made = dbops.createLinkedView(store, databaseID, "b:" + appID, view, { blockID });
  if (!made) throw new Error("This database can’t be shown.");
  // `createLinkedView` legt anders als „Ansicht hinzufügen“ keine Spalten an: ein Kalender ohne Datum bliebe leer.
  const v = store.views.get(made.viewID)!, db = store.databases.get(databaseID)!;
  if ((view === "calendar" || view === "timeline") && !v.datePropertyID) throw new Error(`“${dbTitle(store, databaseID)}” has no date to place entries on.`);
  if (view === "board" && !v.groupBy?.propertyID) throw new Error(`“${dbTitle(store, databaseID)}” has no status or select to group a board by.`);
  // Ein Formular fragt anfangs alles, was man eintragen kann; was zu viel ist, nimmt man beim Bauen heraus.
  if (view === "form") dbops.updateView(store, made.viewID, (x) => { x.properties = db.properties.map((p) => ({ id: p.id, visible: p.type === "title" || (ASKED.has(p.type) && !KEPT.has(p.id)) })); });
  // Archivierte Firmen und Personen gehören nicht in eine App; der Filter steht sichtbar in der Ansicht.
  const archived = db.properties.find((p) => p.id === "crmArchived");
  if (archived && view !== "form") dbops.updateView(store, made.viewID, (x) => { x.filter = notArchived(archived.id); });
  return blockID;
}

/** Fragen eines neuen Formulars. Haken und Daten, die Based selbst führt, gehören nicht dazu. */
const ASKED: ReadonlySet<string> = new Set(["text", "number", "select", "multiSelect", "status", "date", "url", "email", "phone", "place"]);
const KEPT: ReadonlySet<string> = new Set(["crmLastInteraction", "crmLastContacted", "crmArchived", "crmOutcome"]);
const notArchived = (propertyID: string) => ({ combinator: "and", items: [{ condition: { _0: { id: newID(), propertyID, op: "equals", value: { bool: { _0: false } } } } }] }) as NonNullable<DatabaseView["filter"]>;
const dbTitle = (store: WorkspaceStore, id: string) => { const db = store.databases.get(id); return db ? (typeof db.title === "string" ? db.title : db.title.map((r) => r.t ?? "").join("")) || "Untitled" : "Untitled"; };

/** Die verknüpfte Ansicht wieder entfernen. Eine Datenbank, die ihr selbst gehört, gäbe es hier nie; zur Sicherheit bleibt sie stehen. */
function unlinkView(store: WorkspaceStore, tx: Tx, blockID: string | undefined) {
  const b = blockID ? store.blocks.get(blockID) : undefined;
  if (!b || store.isTrashable(b)) return;
  for (const v of [...store.views.values()]) if (v.blockID === b.id) tx.remove(keyOf("view", v.id));
  tx.remove(keyOf("block", b.id));
}

export function makeAppBlock(store: WorkspaceStore, appID: string, x: NewAppBlock): AppBlock {
  // „form“ und „chart“ sind Datenbank-Bausteine; wer sie als Art nennt, meint die Ansicht.
  const kind = x.kind === "form" || x.kind === "chart" ? "database" : x.kind;
  if (!isOneOf(APP_BLOCK_KINDS, kind)) throw new Error(`Unknown block “${x.kind}”. Use ${APP_BLOCK_KINDS.join(", ")}, form or chart.`);
  if (x.width !== undefined && !isOneOf(APP_WIDTHS, x.width)) throw new Error("Width is half or full.");
  const out: AppBlock = { id: x.id ?? newID(), kind };
  const title = clean(x.title, 80);
  if (title) out.title = title;
  if (x.width) out.width = x.width as AppBlock["width"] & string;
  if (x.follow === false) out.follow = false;
  if (kind === "database") {
    const view = x.kind === "form" || x.kind === "chart" ? x.kind : x.view ?? "table";
    if (!isOneOf(APP_VIEWS, view)) throw new Error(`Unknown view “${view}”. Use ${APP_VIEWS.join(", ")}.`);
    if (!x.databaseID) throw new Error("Choose a database for this block.");
    out.databaseID = resolveDatabase(store, x.databaseID);
    out.viewBlockID = linkView(store, appID, out.databaseID, view);
    if (x.via) out.via = x.via;
  }
  return out;
}

function makeList(store: WorkspaceStore, appID: string, source: string) {
  const databaseID = resolveDatabase(store, source);
  return { databaseID, blockID: linkView(store, appID, databaseID, "list") };
}

function makePage(store: WorkspaceStore, appID: string, x: { id?: string; name: string; list?: string; blocks?: NewAppBlock[] }): AppPage {
  if ((x.blocks?.length ?? 0) > APP_LIMITS.blocks) throw new Error(`A page holds up to ${APP_LIMITS.blocks} blocks.`);
  return { id: x.id ?? newID(), name: clean(x.name, 60) || "Page", ...(x.list ? { list: makeList(store, appID, x.list) } : {}), blocks: (x.blocks ?? []).map((b) => makeAppBlock(store, appID, b)) };
}

const at = (i: number | undefined, n: number) => (i === undefined || !Number.isFinite(i) ? n : Math.max(0, Math.min(n, Math.trunc(i))));

function applyEdit(store: WorkspaceStore, tx: Tx, appID: string, d: AppData, e: AppEdit) {
  const page = (id: string) => d.pages.find((p) => p.id === id) ?? (() => { throw new Error("This page is no longer in the app."); })();
  const home = (id: string) => {
    for (const p of d.pages) { const i = p.blocks.findIndex((b) => b.id === id); if (i >= 0) return { p, i, b: p.blocks[i]! }; }
    throw new Error("This block is no longer in the app.");
  };
  switch (e.do) {
    case "rename": {
      const name = clean(e.name, 60);
      if (!name) throw new Error("Enter a name.");
      tx.update(appID, (b) => { b.text = name; });
      return;
    }
    case "icon":
      if (!isOneOf(APP_ICONS, e.icon)) throw new Error(`Unknown icon. Use ${APP_ICONS.join(", ")}.`);
      d.icon = e.icon;
      return;
    case "addPage":
      if (d.pages.length >= APP_LIMITS.pages) throw new Error(`An app holds up to ${APP_LIMITS.pages} pages.`);
      d.pages.splice(at(e.at, d.pages.length), 0, makePage(store, appID, e));
      return;
    case "page": {
      const p = page(e.pageID);
      if (e.name !== undefined) { const name = clean(e.name, 60); if (!name) throw new Error("Enter a name."); p.name = name; }
      if (e.list !== undefined) {
        const next = e.list === null ? undefined : resolveDatabase(store, e.list);
        if (next !== p.list?.databaseID) {
          unlinkView(store, tx, p.list?.blockID);
          if (next) p.list = makeList(store, appID, next); else delete p.list;
          // Die gemerkte Relation zeigte auf die alte Liste.
          for (const b of p.blocks) if (b.via && !relationsTo(store.databases.get(b.databaseID ?? ""), next ?? "").some((r) => r.id === b.via)) delete b.via;
        }
      }
      return;
    }
    case "movePage": {
      const p = page(e.pageID);
      d.pages.splice(d.pages.indexOf(p), 1);
      d.pages.splice(at(e.to, d.pages.length), 0, p);
      return;
    }
    case "removePage": {
      const p = page(e.pageID);
      unlinkView(store, tx, p.list?.blockID);
      for (const b of p.blocks) unlinkView(store, tx, b.viewBlockID);
      d.pages.splice(d.pages.indexOf(p), 1);
      return;
    }
    case "addBlock": {
      const p = page(e.pageID);
      if (p.blocks.length >= APP_LIMITS.blocks) throw new Error(`A page holds up to ${APP_LIMITS.blocks} blocks.`);
      p.blocks.splice(at(e.at, p.blocks.length), 0, makeAppBlock(store, appID, e));
      return;
    }
    case "block": {
      const { b } = home(e.blockID);
      if (e.title !== undefined) { const t = clean(e.title, 80); if (t) b.title = t; else delete b.title; }
      if (e.width !== undefined) { if (!isOneOf(APP_WIDTHS, e.width)) throw new Error("Width is half or full."); b.width = e.width; }
      if (e.follow !== undefined) { if (e.follow) delete b.follow; else b.follow = false; }
      if (e.databaseID !== undefined || e.view !== undefined) {
        if (b.kind !== "database") throw new Error("Only a database block has a database and a view.");
        if (e.view !== undefined && !isOneOf(APP_VIEWS, e.view)) throw new Error(`Unknown view “${e.view}”. Use ${APP_VIEWS.join(", ")}.`);
        const next = e.databaseID === undefined ? b.databaseID! : resolveDatabase(store, e.databaseID);
        const now = dbops.viewsForBlock(store, b.viewBlockID ?? "")[0]?.type;
        if (next !== b.databaseID || !b.viewBlockID || (e.view !== undefined && e.view !== now)) {
          const made = linkView(store, appID, next, e.view ?? (isOneOf(APP_VIEWS, now) ? now : "table"));
          unlinkView(store, tx, b.viewBlockID);
          if (next !== b.databaseID) delete b.via;
          b.databaseID = next;
          b.viewBlockID = made;
        }
      }
      if (e.via !== undefined) { if (e.via) b.via = e.via; else delete b.via; }
      return;
    }
    case "moveBlock": {
      const { p, i, b } = home(e.blockID);
      const target = e.pageID === undefined ? p : page(e.pageID);
      if (target !== p && target.blocks.length >= APP_LIMITS.blocks) throw new Error(`A page holds up to ${APP_LIMITS.blocks} blocks.`);
      p.blocks.splice(i, 1);
      target.blocks.splice(at(e.to, target.blocks.length), 0, b);
      return;
    }
    case "removeBlock": {
      const { p, i, b } = home(e.blockID);
      unlinkView(store, tx, b.viewBlockID);
      p.blocks.splice(i, 1);
      return;
    }
    default: throw new Error(`Unknown edit “${(e as { do: string }).do}”.`);
  }
}

function insert(store: WorkspaceStore, id: string, name: string, icon: string): void {
  store.transact("New app", (tx) => {
    const last = listApps(store).at(-1);
    const sk = keyBetween(last ? store.blocks.get(last.id)!.sk : undefined, undefined);
    tx.put({ kind: "block", data: makeBlock({ id, type: APP_TYPE, parent: "w", sk, text: name, props: { app: { v: 1, icon, pages: [] } } as unknown as NonNullable<Block["props"]>, createdBy: store.userID ?? undefined }, store.now()) });
  });
}

/** Kopie mit eigenen Ansichten: Filter, Spalten und Gruppen der Bausteine wandern mit. */
function duplicate(store: WorkspaceStore, from: AppInfo, id: string) {
  insert(store, id, `${from.name} copy`, from.icon);
  store.transact("Duplicate app", (tx) => {
    const copyViews = (old: string | undefined): string | undefined => {
      const src = old ? store.blocks.get(old) : undefined;
      if (!src) return undefined;
      const blockID = newID(), ids = new Map<string, string>();
      const views = dbops.viewsForBlock(store, src.id), all = [...store.views.values()].filter((v) => v.blockID === src.id);
      for (const v of all) ids.set(v.id, newID());
      for (const v of all) {
        const swapped = JSON.parse(canonicalStringify(v).replace(/"([0-9A-Fa-f-]{36})"/g, (m, x: string) => (ids.has(x) ? `"${ids.get(x)}"` : m))) as DatabaseView;
        tx.put({ kind: "view", data: { ...swapped, blockID, stamp: { ...ZERO_STAMP } } });
      }
      tx.put({ kind: "block", data: makeBlock({ id: blockID, type: "databaseInline", parent: "b:" + id, sk: store.endKey("b:" + id), props: { ...src.props, viewIDs: views.map((v) => ids.get(v.id)!) }, createdBy: store.userID ?? undefined }, store.now()) });
      return blockID;
    };
    const data = structuredClone(appData(store.blocks.get(from.id))!);
    for (const p of data.pages) {
      p.id = newID();
      if (p.list) { const b = copyViews(p.list.blockID); if (b) p.list.blockID = b; else delete p.list; }
      for (const b of p.blocks) { b.id = newID(); if (b.viewBlockID) { const v = copyViews(b.viewBlockID); if (v) b.viewBlockID = v; else delete b.viewBlockID; } }
    }
    write(tx, id, data);
  });
}

export function changeApp(store: WorkspaceStore, c: AppChange): { id: string } {
  if (store.isReadOnly) throw new Error("This workspace is read-only.");
  switch (c.op) {
    case "create": {
      const id = c.id ?? newID();
      if (store.blocks.get(id)) throw new Error("This app already exists.");
      return store.atomic("New app", () => {
        const plan = buildPreset(store, c.preset ?? "blank");
        insert(store, id, clean(c.name, 60) || plan.name, isOneOf(APP_ICONS, c.icon) ? c.icon : plan.icon);
        store.transact("New app", (tx) => {
          const data = structuredClone(appData(store.blocks.get(id))!);
          data.pages = plan.pages.map((p) => makePage(store, id, p));
          write(tx, id, data);
        });
        plan.finish?.(appInfo(store, id)!);
        return { id };
      });
    }
    case "duplicate": {
      own(store, c.id);
      const id = c.newID ?? newID();
      store.atomic("Duplicate app", () => duplicate(store, appInfo(store, c.id)!, id));
      return { id };
    }
    case "edit": {
      const b = own(store, c.id);
      store.atomic("Edit app", () => store.transact("Edit app", (tx) => {
        const data = structuredClone(appData(b)!);
        for (const e of c.edits) applyEdit(store, tx, c.id, data, e);
        write(tx, c.id, data);
      }));
      return { id: c.id };
    }
    case "move": {
      own(store, c.id);
      const rest = listApps(store).filter((a) => a.id !== c.id).map((a) => a.id);
      const i = c.before ? rest.indexOf(c.before) : rest.length;
      const sk = (x: string | undefined) => (x ? store.blocks.get(x)?.sk : undefined);
      const n = i < 0 ? rest.length : i;
      store.transact("Move app", (tx) => tx.update(c.id, (b) => { b.sk = keyBetween(sk(rest[n - 1]), sk(rest[n])); }));
      return { id: c.id };
    }
    case "remove": own(store, c.id); trashPages(store, [c.id]); return { id: c.id };
    case "restore": {
      if (store.blocks.get(c.id)?.type !== APP_TYPE) throw new Error("This app no longer exists.");
      restorePages(store, [c.id]);
      return { id: c.id };
    }
  }
}

export function appsRequest(store: WorkspaceStore, q: AppsQuery): unknown {
  switch (q.op) {
    case "list": return { apps: listApps(store), deleted: deletedApps(store) } satisfies AppsOverview;
    case "get": return appInfo(store, q.id) ?? null;
    case "contact": return appContact(store, q.rowID);
    case "databases": return appDatabases(store);
    case "tasks": return openTaskList(store, q.ids ?? (q.rowID ? [] : undefined));
    case "deleteForever": {
      const b = store.blocks.get(q.id);
      if (b?.type !== APP_TYPE || b.trashedAt === undefined || store.isReadOnly) return false;
      store.transact("Delete app", (tx) => {
        for (const child of [...store.children("b:" + q.id)]) unlinkView(store, tx, child);
        tx.remove(keyOf("block", q.id));
      }, { undoable: false });
      return true;
    }
  }
}

/** Datenbanken, aus denen man Bausteine macht, nach Namen. */
export function appDatabases(store: WorkspaceStore): AppDatabase[] {
  const out: AppDatabase[] = [];
  for (const db of store.databases.values()) {
    if (!liveDatabase(store, db.id)) continue;
    out.push({ id: db.id, title: dbTitle(store, db.id), relations: db.properties.flatMap((p) => (p.type === "relation" && p.relation ? [{ id: p.id, name: p.name, databaseID: p.relation.databaseID }] : [])) });
  }
  return out.sort((a, b) => a.title.localeCompare(b.title) || (a.id < b.id ? -1 : 1));
}
