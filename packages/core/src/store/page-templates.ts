// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Vorlagen für ganze Seiten und Datenbanken (Elijá, 28.12.2026: „Templates. So ähnlich wie Notion Templates“).
// Eine eigene Vorlage ist EIN Record unter „w“, kein versteckter Seitenbaum:
//   { type: "pageTemplate", parent: "w", text: <Name>, props: { template: { v: 1, description?, body, assets? } } }
// `body` ist der Inhalt als JSON-Text (TemplateSnapshot). So taucht nichts daraus in Suche, Aufgaben, Kalender, Graph
// oder bei den Agenten auf, auch nicht in älteren Apps. Als Text und nicht als Objekt, weil Schemata und Optionen
// `{ id, name }` tragen und der Dateispeicher das für Dateien hielte; echte Dateien stehen deshalb eigens in `assets`.
// Datenformat (docs/data-format.md): nur additiv, eine neue Record-Art; nichts wird umgeschrieben.
import type { AssetRef } from "../interop/builder.js";
import { archiveAssetRefs } from "../interop/archive.js";
import { remapAssetRefs } from "../interop/asset-ids.js";
import { ENUMS } from "../model/enums.js";
import { parseRecordData, type Block, type Database, type DatabaseView, type PropertySchema, type WireRecord } from "../model/records.js";
import { formatDateShort, formatValue } from "../query/display.js";
import { cellText, QueryEngine, rowsOf, titleOf } from "../query/engine.js";
import { plainText } from "../richtext.js";
import { viewsForBlock, visiblePropertyIDs } from "./database-ops.js";
import { isPageLike, sortKeys, type SectionID } from "./pages.js";
import type { TemplateShape } from "./template-gallery-list.js";
import { keyOf, MemoryPersistence, WorkspaceStore } from "./store.js";

export const PAGE_TEMPLATE_TYPE = "pageTemplate";
export const TEMPLATE_NAME_MAX = 120;
export const TEMPLATE_DESCRIPTION_MAX = 300;
/** Ein Record geht als Ganzes durch den Sync: größer wird keine Vorlage. */
export const TEMPLATE_MAX_CHARS = 2_000_000;
const TEMPLATE_MAX_BLOCKS = 5_000;

export interface TemplateSnapshot {
  v: 1;
  /** Block-ID der Seite bzw. Datenbankseite, mit der die Vorlage beginnt. */
  root: string;
  blocks: Block[];
  databases: Database[];
  views: DatabaseView[];
  /** Titel von Seiten außerhalb der Vorlage, die ihr Text erwähnt: gibt es sie nicht (mehr), steht der Titel als Text da. */
  names?: Record<string, string>;
}

/** Eine Datei des Inhalts. Unter `asset`, damit Archiv, Sicherung und Dateispeicher sie finden; `was` = ihre Kennung im Inhalt. */
interface TemplateAsset { asset: AssetRef; was: string }
interface TemplateData { v: 1; description?: string; /** Form der ersten Ansicht, für das Bild auf der Karte. */ shape?: string; body: string; assets?: TemplateAsset[]; [key: string]: unknown }

export interface PreviewDatabase {
  title: string;
  view: string;
  views: string[];
  columns: { name: string; type: string }[];
  /** Spalten eines Boards bzw. Gruppen, mit den Titeln darin. */
  groups?: { name: string; color: string; rows: string[] }[];
  rows: { title: string; cells: { text: string; color?: string }[] }[];
  count: number;
}
export interface TemplateLine { type: string; text: string; depth: number; database?: PreviewDatabase }
export interface TemplatePreview { title: string; kind: "page" | "database"; lines: TemplateLine[]; more: boolean }

/** Nur Seiteninhalt. Records von Agenten, Kommentare und Aufnahmen gehören nie in eine Vorlage, auch nicht aus einer fremden Datei. */
const NOT_COPIED = new Set(["meeting", "meetingSection", "transcript"]);
const ALLOWED = new Set<string>(ENUMS.BlockType.filter((t) => !NOT_COPIED.has(t)));
const ZERO = { millis: 0, counter: 0, node: "" };
const UUID = /[0-9A-Fa-f]{8}-(?:[0-9A-Fa-f]{4}-){3}[0-9A-Fa-f]{12}/g;

const objectOf = (v: unknown): Record<string, unknown> | undefined => (v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined);
const caseValue = (v: unknown, name: string): unknown => objectOf(objectOf(v)?.[name])?._0;

/** Jeden Wert und Schlüssel im Baum ersetzen; gibt eine Kopie zurück. */
function mapDeep(v: unknown, text: (s: string) => string, object: (o: Record<string, unknown>) => Record<string, unknown> = (o) => o): unknown {
  if (typeof v === "string") return text(v);
  if (Array.isArray(v)) return v.map((x) => mapDeep(x, text, object));
  const o = objectOf(v);
  if (!o) return v;
  return Object.fromEntries(Object.entries(object(o)).map(([k, x]) => [text(k), mapDeep(x, text, object)]));
}

/** Was eine Vorlage von selbst in Gang setzen könnte oder an ihren Ursprung bindet, fällt weg. */
function cleanBlock(src: Block, root: boolean): Block {
  const b = structuredClone(src);
  delete b.createdBy; delete b.updatedBy; delete b.trashedAt; delete b.origin; delete b.author; delete b.stamp;
  const p = b.props as Record<string, unknown> | undefined;
  if (p) {
    delete p.teamspace;
    delete p.taskWorkflow;
    if (p.tracker === "runs") delete p.tracker;
    // Eine Vorlage fängt von vorn an: nichts ist abgehakt, nichts gesperrt.
    if (b.type === "todo") delete p.checked;
    const f = objectOf(p.format);
    if (f) delete f.locked;
    if (Object.keys(p).length === 0) delete b.props;
  }
  if (root) { b.parent = "w"; delete b.values; }
  return b;
}
function cleanDatabase(src: Database): Database {
  const d = structuredClone(src);
  d.stamp = { ...ZERO };
  delete d.locked;
  for (const p of d.properties) if (p.autofill) p.autofill = { ...p.autofill, auto: false };
  return d;
}

/** Inhalt einer Seite oder Datenbank als Vorlage. `entries`: auch die Zeilen der Datenbanken (Zeilen-Vorlagen kommen immer mit). */
export function captureTemplate(store: WorkspaceStore, id: string, opts: { entries: boolean }): TemplateSnapshot {
  const root = store.blocks.get(id);
  if (!root || !isPageLike(root) || root.trashedAt !== undefined) throw new Error("This page can’t be saved as a template.");
  const blocks: Block[] = [], databases: Database[] = [], views: DatabaseView[] = [];
  const add = (b: Block) => {
    if (b.trashedAt !== undefined || !ALLOWED.has(b.type)) return;
    if (blocks.length >= TEMPLATE_MAX_BLOCKS) throw new Error("This page is too large for a template. Save one of the pages inside it instead.");
    blocks.push(cleanBlock(b, b.id === id));
    if (b.props?.viewIDs) for (const v of store.views.values()) if (v.blockID === b.id) views.push({ ...structuredClone(v), stamp: { ...ZERO } });
    const db = b.props?.databaseID ? store.databases.get(b.props.databaseID) : undefined;
    if (db && db.blockID === b.id) {
      const d = cleanDatabase(db);
      if (!opts.entries) delete d.nextUniqueID;
      databases.push(d);
      for (const rid of store.children("d:" + db.id)) {
        const row = store.blocks.get(rid);
        if (row && (opts.entries || row.props?.isTemplate === true)) add(row);
      }
    }
    for (const kid of store.children("b:" + b.id)) { const k = store.blocks.get(kid); if (k) add(k); }
  };
  add(root);
  const inside = new Set(blocks.map((b) => b.id));
  const names: Record<string, string> = {};
  mapDeep(blocks, (s) => s, (o) => {
    const page = caseValue(o.mention, "page");
    if (typeof page === "string" && !inside.has(page) && store.blocks.has(page)) names[page] = titleOf(store, page);
    return o;
  });
  return { v: 1, root: id, blocks, databases, views, ...(Object.keys(names).length ? { names } : {}) };
}

/** Prüft einen Inhalt, auch einen fremden: gültige Records, erlaubte Arten, alles hängt an `root`. Wirft bei Unlesbarem. */
export function parseSnapshot(value: unknown): TemplateSnapshot {
  const o = objectOf(value);
  if (!o || o.v !== 1 || typeof o.root !== "string" || !Array.isArray(o.blocks) || !Array.isArray(o.databases) || !Array.isArray(o.views)) throw new Error("This template can’t be read.");
  if (o.blocks.length > TEMPLATE_MAX_BLOCKS) throw new Error("This template is too large.");
  const root = o.root;
  const all = o.blocks.map((b) => parseRecordData("block", b));
  const dbs = o.databases.map((d) => parseRecordData("database", d));
  const kids = new Map<string, Block[]>();
  for (const b of all) if (b.id !== root) kids.set(b.parent, [...(kids.get(b.parent) ?? []), b]);
  const start = all.find((b) => b.id === root);
  if (!start || !isPageLike(start)) throw new Error("This template can’t be read.");
  const blocks: Block[] = [], databases: Database[] = [], seen = new Set<string>();
  const walk = (b: Block) => {
    if (seen.has(b.id) || !ALLOWED.has(b.type)) return;
    seen.add(b.id);
    blocks.push(cleanBlock(b, b.id === root));
    const db = dbs.find((d) => d.id === b.props?.databaseID && d.blockID === b.id);
    if (db && !databases.some((d) => d.id === db.id)) { databases.push(cleanDatabase(db)); (kids.get("d:" + db.id) ?? []).forEach(walk); }
    (kids.get("b:" + b.id) ?? []).forEach(walk);
  };
  walk(start);
  const views = o.views.map((v) => parseRecordData("view", v)).filter((v) => seen.has(v.blockID));
  const names = Object.fromEntries(Object.entries(objectOf(o.names) ?? {}).filter((e): e is [string, string] => typeof e[1] === "string"));
  return { v: 1, root, blocks, databases, views, ...(Object.keys(names).length ? { names } : {}) };
}

export interface TemplateDestination { parent?: string; section?: SectionID }

/** Vorlage anlegen: neue Kennungen für alles darin, Verweise untereinander zeigen auf die Kopie. Ein Schritt, ⌘Z nimmt ihn zurück. */
export function applySnapshot(store: WorkspaceStore, snapshot: TemplateSnapshot, dest: TemplateDestination = {}): string | undefined {
  if (store.isReadOnly) return undefined;
  const ids = new Map<string, string>();
  for (const r of [...snapshot.blocks, ...snapshot.databases, ...snapshot.views]) if (!ids.has(r.id)) ids.set(r.id, crypto.randomUUID().toUpperCase());
  const swap = (s: string): string => {
    const whole = ids.get(s);
    if (whole) return whole;
    const inner = s.startsWith("b:") || s.startsWith("d:") ? ids.get(s.slice(2)) : undefined;
    return inner ? s.slice(0, 2) + inner : s.length < 36 ? s : s.replace(UUID, (m) => ids.get(m) ?? m);
  };
  const names = snapshot.names ?? {};
  // Erwähnte Seite weder in der Vorlage noch hier: ihr Titel bleibt als Text.
  const run = (o: Record<string, unknown>) => {
    const page = caseValue(o.mention, "page");
    if (typeof page !== "string" || ids.has(page) || store.blocks.has(page)) return o;
    const { mention: _gone, ...rest } = o;
    return { ...rest, t: names[page] || rest.t || "Untitled" };
  };
  const copy = <T>(v: T): T => mapDeep(v, swap, run) as T;
  const knownDB = (id: string | undefined) => id !== undefined && (snapshot.databases.some((d) => d.id === id) || store.databases.has(id));
  const knownBlock = (id: string | undefined) => id === undefined || ids.has(id) || store.blocks.has(id);
  const dropped = new Set<string>();
  const dead = (b: Block) => (b.props?.databaseID !== undefined && !knownDB(b.props.databaseID)) || !knownBlock(b.props?.linkTarget) || !knownBlock(b.props?.syncSource);
  const now = store.now();
  const parent = dest.parent ? "b:" + dest.parent : "w";
  return store.transact("Use template", (tx) => {
    const lost = new Set<string>();
    for (const src of snapshot.databases) {
      const d = copy(src);
      const relations = new Map(src.properties.filter((p) => p.relation).map((p) => [p.id, p.relation!]));
      for (const p of d.properties) {
        const from = relations.get(p.id);
        if (!from || !p.relation) continue;
        // Relation nach draußen: bleibt einseitig (der Spiegel gehört dem Original); gibt es das Ziel nicht, ist sie leer.
        if (!snapshot.databases.some((x) => x.id === from.databaseID)) delete p.relation.syncedPropertyID;
        if (!knownDB(from.databaseID)) { delete p.relation; lost.add(src.id + "/" + p.id); }
      }
      d.createdAt = now; d.updatedAt = now;
      tx.put({ kind: "database", data: d });
    }
    for (const src of snapshot.blocks) {
      if (dropped.has(src.parent) || (src.id !== snapshot.root && dead(src))) { dropped.add("b:" + src.id); continue; }
      const b = copy(src);
      b.createdAt = now; b.updatedAt = now;
      if (store.userID != null) b.createdBy = store.userID;
      if (src.id === snapshot.root) {
        b.parent = parent;
        b.sk = sortKeys(store, parent, { kind: "end" }, 1)[0]!;
        if (!dest.parent && dest.section?.kind === "teamspace") b.props = { ...b.props, teamspace: dest.section.id };
      }
      if (b.values && src.parent.startsWith("d:")) for (const key of Object.keys(b.values)) {
        const linked = caseValue(b.values[key], "relation");
        if (!Array.isArray(linked)) continue;
        const own = new Set(ids.values());
        const left = lost.has(src.parent.slice(2) + "/" + key) ? [] : linked.filter((x: unknown) => typeof x === "string" && (own.has(x) || store.blocks.has(x)));
        if (left.length) b.values[key] = { relation: { _0: left } } as NonNullable<Block["values"]>[string];
        else delete b.values[key];
      }
      tx.put({ kind: "block", data: b });
    }
    for (const src of snapshot.views) if (!dropped.has("b:" + src.blockID)) tx.put({ kind: "view", data: copy(src) });
    return ids.get(snapshot.root)!;
  });
}

// MARK: Vorschau

const PREVIEW_LINES = 60, PREVIEW_ROWS = 6, PREVIEW_COLUMNS = 5;

function previewDatabase(store: WorkspaceStore, block: Block, db: Database): PreviewDatabase {
  const views = viewsForBlock(store, block.id), first = views[0];
  const engine = new QueryEngine(store);
  const all = rowsOf(store, db.id).filter((r) => r.props?.isTemplate !== true);
  const shown = first ? visiblePropertyIDs(first, db) : db.properties.map((p) => p.id);
  const columns = db.properties.filter((p) => p.type !== "title" && shown.includes(p.id)).slice(0, PREVIEW_COLUMNS);
  const cell = (row: Block, p: PropertySchema) => {
    const v = row.values?.[p.id], many = caseValue(v, "multiSelect");
    const option = p.options?.find((o) => o.id === (caseValue(v, "status") ?? caseValue(v, "select") ?? (Array.isArray(many) ? many[0] : undefined)));
    const shownValue = engine.value(row, p, db);
    return { text: shownValue.t === "date" ? formatDateShort(shownValue.v, p) : formatValue(engine, shownValue, p), ...(option ? { color: option.color } : {}) };
  };
  const text = (row: Block, id: string) => { const p = db.properties.find((x) => x.id === id); return p ? cellText(store, engine.value(row, p, db)) : ""; };
  const group = first?.type === "board" ? db.properties.find((p) => p.id === first.groupBy?.propertyID) : undefined;
  return {
    title: plainText(db.title), view: first?.type ?? "table", views: views.map((v) => v.name),
    columns: columns.map((p) => ({ name: p.name, type: p.type })),
    ...(group?.options ? { groups: group.options.map((o) => ({ name: o.name, color: o.color, rows: all.filter((r) => text(r, group.id) === o.name).slice(0, PREVIEW_ROWS).map((r) => plainText(r.text) || "Untitled") })) } : {}),
    rows: all.slice(0, PREVIEW_ROWS).map((r) => ({ title: plainText(r.text) || "Untitled", cells: columns.map((p) => cell(r, p)) })),
    count: all.length,
  };
}

/** Was man bekommt: die Zeilen der Seite, Datenbanken mit Spalten und ersten Einträgen. Rechnet in einem eigenen, leeren Speicher. */
export function previewSnapshot(snapshot: TemplateSnapshot): TemplatePreview {
  const store = new WorkspaceStore({ persistence: new MemoryPersistence([]), node: "preview" });
  const id = applySnapshot(store, snapshot)!;
  const root = store.blocks.get(id)!;
  const lines: TemplateLine[] = [];
  let more = false;
  const add = (b: Block, depth: number) => {
    if (lines.length >= PREVIEW_LINES) { more = true; return; }
    const db = b.props?.databaseID ? store.databases.get(b.props.databaseID) : undefined;
    if (db) { lines.push({ type: b.type, text: plainText(db.title), depth, ...(db.blockID === b.id ? { database: previewDatabase(store, b, db) } : {}) }); return; }
    const box = b.type === "columnList" || b.type === "column" || b.type === "table";
    if (!box) lines.push({ type: b.type, text: b.type === "tableRow" ? (b.props?.cells ?? []).map((c) => plainText(c)).join(" · ") : plainText(b.text), depth });
    if (b.type !== "page") for (const kid of store.children("b:" + b.id)) add(store.blocks.get(kid)!, box ? depth : depth + 1);
  };
  const database = root.type === "databasePage";
  if (database) add(root, 0);
  for (const kid of store.children("b:" + id)) add(store.blocks.get(kid)!, 0);
  return { title: titleOf(store, id), kind: database ? "database" : "page", lines, more };
}

// MARK: Eigene Vorlagen

export interface SavedTemplate { id: string; name: string; description: string; shape: TemplateShape; createdAt: number; updatedAt: number }

const SHAPES: readonly TemplateShape[] = ["board", "table", "list", "calendar", "timeline", "gallery", "page"];
/** Eine Datenbank zeigt ihre erste Ansicht, eine Seite Zeilen. */
function shapeOf(s: TemplateSnapshot): TemplateShape {
  const root = s.blocks.find((b) => b.id === s.root);
  if (root?.type !== "databasePage") return "page";
  const first = root.props?.viewIDs?.[0] ?? s.views.find((v) => v.blockID === s.root)?.id;
  return SHAPES.find((x) => x === s.views.find((v) => v.id === first)?.type) ?? "table";
}

const clean = (s: string, max: number) => s.replace(/\s+/g, " ").trim().slice(0, max);
const assetRefs = (s: TemplateSnapshot): AssetRef[] => archiveAssetRefs(s.blocks.map((data) => ({ kind: "block" as const, data })));

function dataOf(b: Block | undefined): TemplateData | undefined {
  if (!b || b.type !== PAGE_TEMPLATE_TYPE || b.trashedAt !== undefined) return undefined;
  const d = objectOf((b.props as Record<string, unknown> | undefined)?.template);
  if (d?.v !== 1 || typeof d.body !== "string") return undefined;
  const assets = (Array.isArray(d.assets) ? d.assets : []).filter((a): a is TemplateAsset => typeof objectOf(a)?.was === "string" && typeof objectOf(objectOf(a)?.asset)?.id === "string");
  return { ...(d as unknown as TemplateData), assets };
}

/** Eigene Vorlagen nach Namen. */
export function savedTemplates(store: WorkspaceStore): SavedTemplate[] {
  const out: SavedTemplate[] = [];
  for (const id of store.children("w")) {
    const b = store.blocks.get(id), d = dataOf(b);
    if (b && d) out.push({ id, name: plainText(b.text) || "Untitled", description: typeof d.description === "string" ? d.description : "", shape: SHAPES.find((s) => s === d.shape) ?? "page", createdAt: b.createdAt, updatedAt: b.updatedAt });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

/** Inhalt einer eigenen Vorlage; Dateien stehen unter ihrer heutigen Kennung. */
export function savedSnapshot(store: WorkspaceStore, id: string): TemplateSnapshot {
  const d = dataOf(store.blocks.get(id));
  if (!d) throw new Error("This template no longer exists.");
  let body = d.body;
  for (const a of d.assets ?? []) if (a.was !== a.asset.id) body = body.replaceAll(JSON.stringify(a.was), JSON.stringify(a.asset.id));
  return parseSnapshot(JSON.parse(body));
}

export function savedAssets(store: WorkspaceStore, id: string): AssetRef[] {
  return (dataOf(store.blocks.get(id))?.assets ?? []).map((a) => a.asset);
}

function templateData(snapshot: TemplateSnapshot, description: string): TemplateData {
  const body = JSON.stringify(snapshot);
  if (body.length > TEMPLATE_MAX_CHARS) throw new Error("This page is too large for a template. Save one of the pages inside it instead.");
  const assets = assetRefs(snapshot).map((asset): TemplateAsset => ({ asset, was: asset.id }));
  return { v: 1, shape: shapeOf(snapshot), body, ...(description ? { description } : {}), ...(assets.length ? { assets } : {}) };
}

export function putTemplate(store: WorkspaceStore, snapshot: TemplateSnapshot, info: { name: string; description?: string }): string {
  if (store.isReadOnly) throw new Error("This workspace is read-only.");
  const name = clean(info.name, TEMPLATE_NAME_MAX);
  if (!name) throw new Error("Give the template a name.");
  const data = templateData(snapshot, clean(info.description ?? "", TEMPLATE_DESCRIPTION_MAX));
  const now = store.now(), id = crypto.randomUUID().toUpperCase();
  store.transact("Save template", (tx) => tx.put({ kind: "block", data: { id, type: PAGE_TEMPLATE_TYPE, parent: "w", sk: sortKeys(store, "w", { kind: "end" }, 1)[0]!, text: name, props: { template: data } as Block["props"], createdAt: now, updatedAt: now, ...(store.userID != null ? { createdBy: store.userID } : {}) } }));
  return id;
}

export const savePageTemplate = (store: WorkspaceStore, pageID: string, info: { name: string; description?: string; entries: boolean }): string =>
  putTemplate(store, captureTemplate(store, pageID, info), info);

export function describeTemplate(store: WorkspaceStore, id: string, info: { name: string; description: string }): void {
  if (!dataOf(store.blocks.get(id))) throw new Error("This template no longer exists.");
  const name = clean(info.name, TEMPLATE_NAME_MAX), description = clean(info.description, TEMPLATE_DESCRIPTION_MAX);
  if (!name) throw new Error("Give the template a name.");
  store.transact("Edit template", (tx) => tx.update(id, (b) => {
    b.text = name;
    const d = (b.props as unknown as { template: TemplateData }).template;
    if (description) d.description = description; else delete d.description;
  }));
}

export function deletePageTemplate(store: WorkspaceStore, id: string): void {
  if (dataOf(store.blocks.get(id))) store.transact("Delete template", (tx) => tx.remove(keyOf("block", id)));
}

/** Gibt es in der Seite Zeilen in Datenbanken? Nur dann fragt das Formular danach. */
export function templateEntryCount(store: WorkspaceStore, id: string): number {
  return captureTemplate(store, id, { entries: true }).blocks.filter((b) => b.parent.startsWith("d:") && b.props?.isTemplate !== true).length;
}

// MARK: Teilen als Datei

/**
 * Inhalt für andere: ohne Personen und ohne Verweise auf Seiten und Datenbanken, die nur hier liegen. Was im Text steht,
 * bleibt; eine erwähnte Seite wird zu ihrem Titel.
 */
export function shareableSnapshot(s: TemplateSnapshot): TemplateSnapshot {
  const inside = new Set([...s.blocks, ...s.databases, ...s.views].map((r) => r.id)), names = s.names ?? {};
  const run = (o: Record<string, unknown>) => {
    if (o.mention === undefined) return o;
    const page = caseValue(o.mention, "page"), user = caseValue(o.mention, "user");
    if (typeof user !== "string" && (typeof page !== "string" || inside.has(page))) return o;
    const { mention: _gone, ...rest } = o;
    return { ...rest, t: typeof page === "string" ? names[page] || rest.t || "Untitled" : "Someone" };
  };
  const copy = <T>(v: T): T => mapDeep(v, (x) => x, run) as T;
  const databases = s.databases.map((src) => {
    const d = copy(src);
    for (const p of d.properties) {
      delete p.autofill;
      if (p.relation && !inside.has(p.relation.databaseID)) delete p.relation;
    }
    return d;
  });
  const blocks = s.blocks.filter((b) => (b.props?.databaseID === undefined || databases.some((d) => d.id === b.props!.databaseID))
    && (b.props?.linkTarget === undefined || inside.has(b.props.linkTarget)) && (b.props?.syncSource === undefined || inside.has(b.props.syncSource))).map((src) => {
    const b = copy(src);
    for (const [key, v] of Object.entries(b.values ?? {})) {
      const linked = caseValue(v, "relation");
      if (caseValue(v, "person") !== undefined) delete b.values![key];
      else if (Array.isArray(linked)) {
        const left = linked.filter((x) => inside.has(x as string));
        if (left.length) b.values![key] = { relation: { _0: left } } as NonNullable<Block["values"]>[string];
        else delete b.values![key];
      }
    }
    return b;
  });
  // Einmal prüfen: was an einem weggefallenen Block hing, fällt mit.
  return parseSnapshot({ v: 1, root: s.root, blocks, databases, views: s.views });
}

/** Der eine Record, aus dem die Datei besteht. */
export function templateFileRecord(info: { name: string; description: string }, snapshot: TemplateSnapshot, now: number): WireRecord {
  const data = templateData(shareableSnapshot(snapshot), clean(info.description, TEMPLATE_DESCRIPTION_MAX));
  return { kind: "block", data: { id: crypto.randomUUID().toUpperCase(), type: PAGE_TEMPLATE_TYPE, parent: "w", sk: "", text: clean(info.name, TEMPLATE_NAME_MAX), props: { template: data } as Block["props"], createdAt: now, updatedAt: now } };
}

/** Vorlagen aus einer Datei. Alles andere darin wird nicht angefasst; jeder Inhalt wird geprüft. */
export function templatesInFile(records: readonly WireRecord[]): { name: string; description: string; snapshot: TemplateSnapshot }[] {
  const out: { name: string; description: string; snapshot: TemplateSnapshot }[] = [];
  for (const r of records) {
    if (r.kind !== "block") continue;
    const d = dataOf(r.data);
    if (!d) continue;
    if (d.body.length > TEMPLATE_MAX_CHARS) throw new Error("This template is too large.");
    out.push({ name: clean(plainText(r.data.text), TEMPLATE_NAME_MAX) || "Untitled", description: typeof d.description === "string" ? d.description : "", snapshot: parseSnapshot(JSON.parse(d.body)) });
  }
  return out;
}

/** Dateien eines Inhalts, die unter einer neuen Kennung abgelegt wurden, umschreiben. */
export function withAssets(snapshot: TemplateSnapshot, moved: ReadonlyMap<string, string>): TemplateSnapshot {
  return { ...snapshot, blocks: snapshot.blocks.map((b) => ({ ...b, ...(b.props ? { props: remapAssetRefs(b.props, moved) } : {}), ...(b.values ? { values: remapAssetRefs(b.values, moved) } : {}) })) };
}
