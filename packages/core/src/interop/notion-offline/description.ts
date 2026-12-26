// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Beschreibung der Datenbanken neben dem HTML-Export: eine Zeile JSON je Container, abgeschrieben aus dem, was Notions
// MCP-Server zeigt (Schema, Farben, Relationsziele, Ansichten). Hier wird sie gelesen, geprüft und in die Form der
// öffentlichen API gebracht, damit derselbe Mapper sie übersetzt wie beim Import mit Token. Was unbekannt ist, wird nie
// gedeutet: es steht mit seinem Pfad im Bericht.
//
// Kennungen: `state.schema` nennt keine Spalte bei ihrer eigenen Kennung. Die `propertyUrl` einer Relation meint die
// Gegenspalte in der Zielquelle. Die eigene steht in der `url` einer Zeile `"kind":"property"` (Einzelabfrage der Spalte).
import type { JSONValue } from "../../json.js";
import { derivedID, notionIDInName } from "../importids.js";
import { at, jarr, jobj, jstr } from "../notion-api/crawler.js";

type Obj = { [k: string]: JSONValue };

/** Befunde: Art → Einzelheit → wie oft. Einzelheiten können Titel enthalten und gehören nur in den privaten Bericht. */
export class OfflineFindings {
  private readonly all = new Map<string, Map<string, number>>();
  add(kind: string, detail: string) {
    const m = this.all.get(kind) ?? new Map<string, number>();
    m.set(detail, (m.get(detail) ?? 0) + 1);
    this.all.set(kind, m);
  }
  get kinds(): { kind: string; count: number; details: string[] }[] {
    return [...this.all].map(([kind, m]) => ({ kind, count: [...m.values()].reduce((a, b) => a + b, 0), details: [...m].map(([d, n]) => (n > 1 ? `${d} (${n}×)` : d)) }));
  }
  count(kind: string) { return this.kinds.find((k) => k.kind === kind)?.count ?? 0; }
}

export const FINDING = {
  unknownKey: "Keys in the description this importer doesn't know (not carried over)",
  notCarried: "Known settings Based has no place for (not carried over)",
  groups: "Group order or hidden groups that couldn't be carried over",
  columnLine: "Lines about a single column that don't match the schema",
  columnID: "Column addresses whose ID couldn't be read",
  filter: "Filter conditions that couldn't be carried over (the view may show more rows)",
  viewRef: "Views that name a property the schema doesn't have",
  viewDefault: "View settings that had to be assumed",
} as const;

export interface DescribedView { id: string; source: string; json: Obj }
/** Eine einzeln abgefragte Spalte: ihre eigene Kennung (Form der API) und ihr Schema mit Formel und Options-Adressen. */
export interface DescribedColumn { id: string; schema: Obj }
export interface DescribedSource { id: string; /** Container, dem die Quelle gehört. */ database: string; state: Obj; /** Einzelabfragen nach Spaltenname. */ columns: Map<string, DescribedColumn> }
export interface DescribedDatabase { id: string; title: string | undefined; inline: boolean | undefined; sources: string[]; views: DescribedView[] }

export interface NotionDescription {
  databases: Map<string, DescribedDatabase>;
  sources: Map<string, DescribedSource>;
  /** Zeilen, die so nicht zu gebrauchen sind (Zeilennummer und Grund, ohne Inhalt). */
  errors: string[];
  findings: OfflineFindings;
}

/** ID aus `collection://…`, `view://…` oder einer Notion-Adresse. */
export const describedID = (v: JSONValue | undefined): string | undefined => { const s = jstr(v); return s === undefined ? undefined : notionIDInName(s); };

/** Felder, die nicht in `known` stehen, melden. */
export function unknownKeys(o: JSONValue | undefined, known: readonly string[], path: string, findings: OfflineFindings): boolean {
  let any = false;
  for (const k of Object.keys(jobj(o) ?? {})) if (!known.includes(k)) { findings.add(FINDING.unknownKey, `${path}.${k}`); any = true; }
  return any;
}

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
/** Abschnitt einer Notion-Adresse → rohe Kennung. Er ist base64url („U3tnYg“ = „S{gb“); eine UUID steht für sich. */
function rawID(segment: string | undefined): string | undefined {
  if (segment === undefined) return undefined;
  if (UUID.test(segment)) return segment.toLowerCase();
  const b64 = segment.replace(/=+$/, "");
  if (!/^[\w-]+$/.test(b64)) return undefined;
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from(atob(b64.replaceAll("-", "+").replaceAll("_", "/")), (c) => c.charCodeAt(0)));
    // eslint-disable-next-line no-control-regex
    return text === "" || /[\u0000-\u001f\u007f]/.test(text) ? undefined : text;
  } catch { return undefined; }
}
/** `collectionProperty://<Quelle>/<Spalte>`. Die API nennt Spalten URL-kodiert („S%7Bgb“), so stehen sie auch hier. */
function columnAddress(v: JSONValue | undefined): { source: string; id: string } | undefined {
  const m = /^collectionProperty:\/\/([^/]+)\/([^/?#]+)$/.exec(jstr(v) ?? "");
  const source = m ? notionIDInName(m[1]!) : undefined, id = rawID(m?.[2]);
  return source === undefined || id === undefined ? undefined : { source, id: encodeURIComponent(id) };
}
/** `collectionPropertyOption://<Quelle>/<Spalte>/<Option>`. Optionen nennt die API roh, nicht kodiert. */
const optionAddress = (v: JSONValue | undefined) => rawID(/^collectionPropertyOption:\/\/[^/]+\/[^/]+\/([^/?#]+)$/.exec(jstr(v) ?? "")?.[1]);

/** `view://<Ansicht>`, oder die Adresse der Datenbank mit der Ansicht dahinter (`?v=…`). */
const describedViewID = (v: JSONValue | undefined) => describedID(/^https?:.*[?&]v=([0-9a-f-]+)/i.exec(jstr(v) ?? "")?.[1] ?? v);

const VIEW_KEYS = ["url", "dataSourceUrl", "name", "type", "icon", "displayProperties", "columnWidths", "simpleFilters", "advancedFilter", "sorts", "chartConfig", "groupBy"];

export function parseNotionDescription(text: string): NotionDescription {
  const out: NotionDescription = { databases: new Map(), sources: new Map(), errors: [], findings: new OfflineFindings() };
  const { errors, findings } = out;
  const without = new Map<string, number>();
  const columns = new Map<string, Map<string, DescribedColumn>>();
  const column = (j: JSONValue, n: number) => {
    unknownKeys(j, ["kind", "dataSourceUrl", "url", "schema"], "property", findings);
    const ds = describedID(at(j, "dataSourceUrl")), own = columnAddress(at(j, "url"));
    let schema = at(j, "schema");
    if (typeof schema === "string") { try { schema = JSON.parse(schema) as JSONValue; } catch { schema = undefined; } }
    const o = jobj(schema), name = jstr(o?.name);
    if (own === undefined) { errors.push(`Line ${n}: "url" is not the address of a column (collectionProperty://…)`); return; }
    if (ds !== undefined && ds !== own.source) { errors.push(`Line ${n}: "url" and "dataSourceUrl" name different data sources`); return; }
    if (o === undefined || name === undefined) { errors.push(`Line ${n}: "schema" with a "name" is missing`); return; }
    const of = columns.get(own.source) ?? new Map<string, DescribedColumn>();
    of.set(name, { id: own.id, schema: o });
    columns.set(own.source, of);
  };
  text.replace(/^\uFEFF/, "").split("\n").forEach((line, i) => {
    if (line.trim() === "") return;
    const n = i + 1;
    let j: JSONValue;
    try { j = JSON.parse(line) as JSONValue; } catch { errors.push(`Line ${n}: not valid JSON (cut off?)`); return; }
    if (at(j, "kind") === "property") { column(j, n); return; }
    if (jobj(j) === undefined || at(j, "kind") !== "database") { errors.push(`Line ${n}: "kind" must be "database" or "property"`); return; }
    const id = describedID(at(j, "id"));
    if (id === undefined) { errors.push(`Line ${n}: "id" is not a Notion ID`); return; }
    unknownKeys(j, ["kind", "id", "title", "inline", "dataSources", "views"], "line", findings);
    if (!Array.isArray(at(j, "dataSources"))) errors.push(`Line ${n}: "dataSources" is missing`);
    if (!Array.isArray(at(j, "views"))) errors.push(`Line ${n}: "views" is missing`);
    const inline = at(j, "inline");
    const db: DescribedDatabase = { id, title: jstr(at(j, "title")), inline: typeof inline === "boolean" ? inline : undefined, sources: [], views: [] };
    jarr(at(j, "dataSources")).forEach((s, k) => {
      const ds = describedID(at(s, "url")), owner = describedID(at(s, "databaseUrl"));
      if (ds === undefined || owner === undefined) { errors.push(`Line ${n}: dataSources[${k}] needs "url" and "databaseUrl"`); return; }
      unknownKeys(s, ["url", "databaseUrl", "state"], "dataSource", findings);
      if (!db.sources.includes(ds)) db.sources.push(ds);
      let state = at(s, "state");
      if (typeof state === "string") { try { state = JSON.parse(state) as JSONValue; } catch { state = undefined; } }
      const st = jobj(state);
      if (st === undefined || jobj(st.schema) === undefined) { without.set(ds, n); return; }
      const inner = describedID(st.url);
      if (inner !== undefined && inner !== ds) { errors.push(`Line ${n}: dataSources[${k}]: "url" and "state.url" name different data sources`); return; }
      const had = out.sources.get(ds);
      if (had !== undefined && had.database !== owner) errors.push(`Line ${n}: dataSources[${k}] names another owning database than an earlier line`);
      if (had !== undefined && JSON.stringify(had.state) !== JSON.stringify(st)) findings.add("Data sources described differently in several lines (the owning database's line counts)", ds);
      if (had === undefined || owner === id) out.sources.set(ds, { id: ds, database: owner, state: st, columns: new Map() });
    });
    jarr(at(j, "views")).forEach((v, k) => {
      const vid = describedViewID(at(v, "url")), source = describedID(at(v, "dataSourceUrl")) ?? (db.sources.length === 1 ? db.sources[0] : undefined);
      if (vid === undefined) { errors.push(`Line ${n}: views[${k}] has no "url"`); return; }
      if (source === undefined) { errors.push(`Line ${n}: views[${k}] has no "dataSourceUrl"`); return; }
      if (jstr(at(v, "type")) === undefined) errors.push(`Line ${n}: views[${k}] has no "type"`);
      if (db.views.some((x) => x.id === vid)) return;
      db.views.push({ id: vid, source, json: jobj(v)! });
    });
    if (out.databases.has(id)) findings.add("Databases with more than one line (the last one counts)", id);
    out.databases.set(id, db);
  });
  for (const [ds, n] of without) if (!out.sources.has(ds)) errors.push(`Line ${n}: a data source has no readable "state.schema"`);
  for (const [ds, of] of columns) {
    const s = out.sources.get(ds);
    if (s) s.columns = of; else findings.add(FINDING.columnLine, `${ds}: no database line has this data source`);
  }
  for (const d of out.databases.values()) for (const v of d.views) if (!out.sources.has(v.source)) findings.add("Views whose data source has no schema in the description", `${d.id} / view ${v.id}`);
  if (out.databases.size === 0 && errors.length === 0) errors.push("The description is empty");
  return out;
}

// MARK: Eigenschaften

/** Eine Spalte, wie die API sie nennt. */
export interface OfflineProperty {
  /** Kennung in der API: Notions eigene, wo die Beschreibung sie nennt, sonst aus dem Namen. */
  id: string;
  /** `id` ist sicher Notions eigene. */
  own?: boolean | undefined;
  name: string;
  /** Typ in der Sprache der API („rich_text“, „multi_select“ …). */
  type: string;
  options?: { id: string; name: string; color: string }[];
  groups?: { id: string; name: string; color: string; option_ids: string[] }[];
  /** Relation: Zielquelle und Gegenspalte. */
  target?: string | undefined;
  synced?: { id: string; name: string } | undefined;
  /** Zahlenformat laut Beschreibung, sonst laut Export. */
  format?: string | undefined;
  /** Datumsformat in der Schreibweise von Based. */
  dateFormat?: string | undefined;
  description?: string | undefined;
  /** Formel: Ausdruck mit Spaltennamen, die Art ihres Ergebnisses laut Notion, und ob Based sie selbst rechnet. */
  expression?: string | undefined;
  declared?: "string" | "number" | "boolean" | "date" | undefined;
  live?: boolean | undefined;
  /** Formel und Rollup: was aus den Werten im Export wurde. */
  result?: "string" | "number" | "boolean" | "date" | undefined;
  /** `propertyUrl`: bei einer Relation die Gegenspalte in der Zielquelle, sonst die Spalte selbst. */
  url?: { source: string; id: string } | undefined;
}

const TYPE: Record<string, string> = {
  title: "title", text: "rich_text", rich_text: "rich_text", number: "number", select: "select", multi_select: "multi_select", status: "status", date: "date",
  person: "people", people: "people", file: "files", files: "files", checkbox: "checkbox", url: "url", email: "email", phone_number: "phone_number", phone: "phone_number",
  formula: "formula", relation: "relation", rollup: "rollup", created_time: "created_time", created_by: "created_by", last_edited_time: "last_edited_time", last_edited_by: "last_edited_by",
  auto_increment_id: "unique_id", unique_id: "unique_id", button: "button", verification: "verification", place: "place", location: "place",
};
/** Typname aus Beschreibung oder Export → API. */
export const apiType = (t: string | undefined): string | undefined => (t !== undefined && Object.hasOwn(TYPE, t) ? TYPE[t] : undefined);

/** Kennung (Form der API) einer Spalte, deren eigene die Beschreibung nicht nennt. Der erneute Import erkennt sie daran wieder. */
export const columnFromName = (name: string) => "name:" + name;

const GROUPS: [string, string, string][] = [["to_do", "To-do", "gray"], ["in_progress", "In progress", "blue"], ["complete", "Complete", "green"]];
/** Leerraum wie im Export: zusammengefasst, ohne Rand. */
export const squash = (s: string) => s.replace(/\s+/g, " ").trim();

export const offlineOptionID = (ds: string, propertyID: string, name: string) => derivedID(ds, propertyID, name);

/** Rein technische Schlüssel: bekannt, ohne Bedeutung für den Import. */
const TECHNICAL = ["readOnly", "querySqlColumns", "notAvailableInQuerySql", "codeUrl"];
const STATE_KEYS = ["name", "url", "icon", "schema", "default_page_template", "page_templates", ...TECHNICAL];
const RESULT: Record<string, OfflineProperty["declared"]> = { number: "number", text: "string", string: "string", rich_text: "string", checkbox: "boolean", boolean: "boolean", date: "date" };
/** Formate, die Based für ein Datum kennt (Moment-Schreibweise). */
const DATE_FORMATS = ["MMM D, YYYY", "MM/DD/YYYY", "DD/MM/YYYY", "YYYY/MM/DD", "YYYY-MM-DD"];
const DATES = ["date", "created_time", "last_edited_time"];

export function describedProperties(src: DescribedSource, findings: OfflineFindings): OfflineProperty[] {
  unknownKeys(src.state, STATE_KEYS, "state", findings);
  const label = (n: string) => `${sourceName(src) || "Untitled"} / ${n}`;
  const seen = new Set<string>();
  const out = Object.entries(jobj(src.state.schema) ?? {}).map(([key, p]) => {
    const raw = jstr(at(p, "type"));
    const type = apiType(raw);
    const name = jstr(at(p, "name")) ?? key;
    seen.add(name);
    const line = src.columns.get(name);
    const known = ["name", "type", "description", "propertyUrl", ...TECHNICAL,
      ...(type === "status" ? ["groups", "options", "defaultOption"] : type === "select" || type === "multi_select" ? ["options"] : type === "relation" ? ["dataSourceUrl"] : []),
      ...(type === "formula" ? ["formula", "resultType"] : []), ...(type === "number" || type === "formula" || type === "rollup" ? ["number_format"] : []),
      ...(DATES.includes(type ?? "") || type === "formula" || type === "rollup" ? ["date_format"] : [])];
    unknownKeys(p, known, `schema[${raw ?? "?"}]`, findings);
    if (type === undefined) findings.add("Property types this importer doesn't know (values kept as text)", `${label(name)}: ${raw ?? "no type"}`);
    const prop: OfflineProperty = { id: type === "title" ? "title" : columnFromName(name), name, type: type ?? "rich_text" };
    let more: Obj | undefined;
    if (line) {
      if (type !== "title") { prop.id = line.id; prop.own = true; }
      const lineType = jstr(line.schema.type);
      if (apiType(lineType) === type) { more = line.schema; unknownKeys(more, known, `property[${raw ?? "?"}]`, findings); }
      else findings.add(FINDING.columnLine, `${label(name)}: “${lineType ?? "no type"}” there, “${raw ?? "no type"}” in the schema (only its ID was used)`);
    }
    // Die Einzelabfrage weiß mehr; was sie nicht nennt, steht im Schema.
    const get = (k: string) => at(more, k) ?? at(p, k);
    const url = get("propertyUrl");
    if (url !== undefined && url !== null) {
      prop.url = columnAddress(url);
      if (prop.url === undefined) findings.add(FINDING.columnID, label(name));
    }
    if (type === "relation") prop.target = describedID(get("dataSourceUrl"));
    const description = jstr(get("description")); if (description) prop.description = description;
    const format = jstr(get("number_format")); if (format !== undefined && known.includes("number_format")) prop.format = format;
    const date = jstr(get("date_format"));
    if (date !== undefined && known.includes("date_format")) {
      if (DATE_FORMATS.includes(date)) prop.dateFormat = date; else findings.add(FINDING.notCarried, `date format “${date}”`);
    }
    if (type === "formula") {
      const expression = jstr(get("formula")), result = jstr(get("resultType"));
      if (expression) prop.expression = expression;
      if (result !== undefined) {
        prop.declared = Object.hasOwn(RESULT, result) ? RESULT[result] : undefined;
        if (prop.declared === undefined) findings.add(FINDING.viewDefault, `${label(name)}: unknown formula result “${result}”, taken from the values`);
      }
    }
    const option = (o: JSONValue) => {
      unknownKeys(o, ["name", "color", "url"], `schema[${raw}].option`, findings);
      return { id: optionAddress(at(o, "url")) ?? "", name: jstr(at(o, "name")) ?? "", color: jstr(at(o, "color")) ?? "default" };
    };
    // Reihenfolge, Farben und Gruppen aus dem Schema, Kennungen aus der Einzelabfrage.
    const listed = (o: JSONValue | undefined) => [...jarr(at(o, "options")), ...GROUPS.flatMap(([k]) => jarr(at(o, "groups", k)))].map(option);
    const withIDs = (list: ReturnType<typeof option>[]) => { const by = new Map(listed(more).map((o) => [o.name, o.id])); return list.map((o) => ({ ...o, id: o.id || by.get(o.name) || "" })); };
    if (type === "select" || type === "multi_select") {
      const own = withIDs(jarr(at(p, "options")).map(option));
      prop.options = [...own, ...listed(more).filter((o) => !own.some((x) => x.name === o.name))];
    }
    if (type === "status") {
      if (at(p, "defaultOption") !== undefined) findings.add(FINDING.notCarried, "status default option");
      const groups = at(p, "groups") ?? at(more, "groups");
      unknownKeys(groups, GROUPS.map((g) => g[0]), "schema[status].groups", findings);
      prop.options = [];
      prop.groups = GROUPS.map(([k, groupName, color]) => {
        const list = withIDs(jarr(at(groups, k)).map(option));
        prop.options!.push(...list);
        // Vorläufig stehen hier Namen; die Kennungen folgen in `finishIDs`.
        return { id: k, name: groupName, color, option_ids: list.map((o) => o.name) };
      });
    }
    return prop;
  });
  for (const n of src.columns.keys()) if (!seen.has(n)) findings.add(FINDING.columnLine, `${label(n)}: no such column in the schema`);
  return out;
}

/** Kennungen der Optionen, sobald die der Eigenschaft feststeht: Notions eigene, wo bekannt, sonst aus dem Namen. */
export function finishIDs(ds: string, p: OfflineProperty) {
  for (const o of p.options ?? []) o.id ||= offlineOptionID(ds, p.id, o.name);
  const id = (name: string) => p.options?.find((o) => o.name === name)?.id ?? offlineOptionID(ds, p.id, name);
  for (const g of p.groups ?? []) { g.id = derivedID(ds, p.id, "group", g.id); g.option_ids = g.option_ids.map(id); }
}

export const sourceName = (s: DescribedSource | undefined) => { const n = jstr(at(s?.state, "name")); return n ?? ""; };

export function propertyJSON(p: OfflineProperty): JSONValue {
  const cfg = ((): JSONValue => {
    switch (p.type) {
      case "number": return p.format !== undefined ? { format: p.format } : {};
      case "select": case "multi_select": return { options: p.options ?? [] };
      case "status": return { options: p.options ?? [], groups: p.groups ?? [] };
      case "relation": return { ...(p.target !== undefined ? { data_source_id: p.target } : {}), ...(p.synced ? { type: "dual_property", dual_property: { synced_property_id: p.synced.id, synced_property_name: p.synced.name } } : { type: "single_property", single_property: {} }) };
      case "formula": return { expression: p.live ? p.expression ?? "" : "", ...(!p.live && p.expression !== undefined ? { kept_expression: p.expression } : {}), ...(p.live && p.format !== undefined ? { number_format: p.format } : {}), ...(p.live && p.dateFormat !== undefined ? { date_format: p.dateFormat } : {}) };
      case "date": case "created_time": case "last_edited_time": return p.dateFormat !== undefined ? { date_format: p.dateFormat } : {};
      default: return {};
    }
  })();
  return { id: p.id, name: p.name, type: p.type, ...(p.description !== undefined ? { description: p.description } : {}), [p.type]: cfg };
}

/** Eigenschaft nach Namen; Notion-Exporte fassen Leerraum zusammen, deshalb zählt der Name zur Not auch so. */
export function propertyNamed(props: readonly OfflineProperty[], name: string | undefined): OfflineProperty | undefined {
  if (name === undefined) return undefined;
  const exact = props.find((p) => p.name === name);
  if (exact) return exact;
  const loose = props.filter((p) => squash(p.name) === squash(name));
  return loose.length === 1 ? loose[0] : undefined;
}

/** Symbol einer Datenquelle: Emoji, Adresse oder Notions eigenes („/icons/run_gray.svg“). */
export function describedIcon(v: JSONValue | undefined, findings: OfflineFindings): JSONValue {
  const s = jstr(v);
  if (s === undefined || s === "") return null;
  const icon = /^\/?icons\/([\w-]+?)(?:\.svg)?(?:\?.*)?$/.exec(s);
  if (icon) return { type: "external", external: { url: `https://www.notion.so/icons/${icon[1]}.svg` } };
  if (/^https?:\/\//.test(s)) return { type: "external", external: { url: s } };
  if (/\p{Extended_Pictographic}|\p{Regional_Indicator}/u.test(s) && [...s].length <= 12) return { type: "emoji", emoji: s };
  findings.add("Database icons that couldn't be read", s.slice(0, 40));
  return null;
}

// MARK: Ansichten

export interface ViewContext {
  /** Spalten je Datenquelle. */
  properties: (source: string) => readonly OfflineProperty[];
  /** Titel einer Zeile, wenn er in ihrer Quelle nur einmal vorkommt: Based führt Gruppen einer Relation unter dem Titel. */
  pageTitle?: (id: string) => string | undefined;
  findings: OfflineFindings;
}

const LOST = "not_carried_over";

/** Eine Ansicht in der Form der API; der Mapper macht daraus die Based-Ansicht. */
export function viewJSON(v: DescribedView, container: string, c: ViewContext): JSONValue {
  const props = c.properties(v.source), f = c.findings;
  const type = jstr(v.json.type) ?? "table", name = jstr(v.json.name) ?? "";
  const label = `“${name}” (${type})`;
  const path = `view[${type}]`;
  unknownKeys(v.json, type === "calendar" ? [...VIEW_KEYS, "calendarBy"] : VIEW_KEYS, path, f);
  if (jstr(v.json.icon) !== undefined) f.add(FINDING.notCarried, "view icon");
  const ref = (n: JSONValue | undefined, where: string) => {
    const p = propertyNamed(props, jstr(n));
    if (!p) f.add(FINDING.viewRef, `${label}: ${where} “${jstr(n) ?? "?"}”`);
    return p;
  };
  const cfg: Obj = { type };
  // Sichtbar ist, was `displayProperties` nennt; alles andere ausdrücklich verborgen, sonst zeigt eine Tabelle es.
  if (Array.isArray(v.json.displayProperties)) {
    const shown = v.json.displayProperties.flatMap((n) => { const p = ref(n, "shows"); return p ? [p] : []; });
    const title = props.find((p) => p.type === "title");
    if (title && !shown.includes(title)) shown.unshift(title);
    const width = (p: OfflineProperty) => Object.entries(jobj(v.json.columnWidths) ?? {}).find(([n]) => propertyNamed(props, n) === p)?.[1];
    cfg.properties = [...new Set([...shown, ...props])].map((p) => {
      const w = width(p);
      return { property_id: p.id, visible: shown.includes(p), ...(typeof w === "number" ? { width: w } : {}) };
    });
  } else f.add(FINDING.viewDefault, `${label}: no displayProperties, all columns are shown`);
  const group = jobj(v.json.groupBy);
  if (group !== undefined) {
    const by = groups(group, type, label, path, ref(group.property, "groups by"), c);
    if (by !== undefined) cfg.group_by = by;
  } else if (type === "board") f.add(FINDING.viewDefault, `${label}: the description doesn't say what the board is grouped by`);
  if (type === "calendar" || type === "timeline") {
    const by = type === "calendar" && v.json.calendarBy !== undefined ? ref(v.json.calendarBy, "calendar by") : undefined;
    if (by) cfg.date_property_id = by.id;
    else {
      const d = props.find((p) => p.type === "date");
      f.add(FINDING.viewDefault, `${label}: the description doesn't say which date it uses, ${d ? `“${d.name}” was taken` : "and there is no date column"}`);
    }
  }
  if (type === "chart") chart(v.json.chartConfig, cfg, label, path, ref, f);
  else if (v.json.chartConfig !== undefined) f.add(FINDING.notCarried, `chartConfig of a ${type} view`);

  const conditions: JSONValue[] = [];
  const advanced = v.json.advancedFilter;
  const top = advanced === undefined || advanced === null ? undefined : filter(advanced, props, label, f);
  for (const s of jarr(v.json.simpleFilters)) {
    unknownKeys(s, ["id", "filter"], `${path}.simpleFilters`, f);
    const one = at(s, "filter") === undefined ? undefined : filter(at(s, "filter")!, props, label, f);
    if (one !== undefined) conditions.push(one);
  }
  const and = at(top, "and");
  const all = conditions.length === 0 ? top : { and: [...(top === undefined ? [] : Array.isArray(and) ? and : [top]), ...conditions] };
  const sorts = jarr(v.json.sorts).flatMap((s): JSONValue[] => {
    unknownKeys(s, ["property", "direction"], `${path}.sorts`, f);
    const p = ref(at(s, "property"), "sorts by"), dir = jstr(at(s, "direction"));
    if (dir !== "ascending" && dir !== "descending") f.add(FINDING.viewDefault, `${label}: unknown sort direction, ascending was taken`);
    return p ? [{ property: p.id, direction: dir === "descending" ? "descending" : "ascending" }] : [];
  });
  return { object: "view", id: v.id, name, type, data_source_id: v.source, parent: { type: "database_id", database_id: container }, filter: all ?? null, sorts, configuration: cfg };
}

const DATE_GROUPS = ["relative", "day", "week", "month", "year"];

/** Gruppen einer Ansicht: wonach, in welcher Reihenfolge, welche verborgen sind. `null` ist die Gruppe ohne Wert. */
function groups(g: Obj, type: string, label: string, path: string, p: OfflineProperty | undefined, c: ViewContext): JSONValue | undefined {
  const f = c.findings;
  unknownKeys(g, ["property", "propertyType", "groupBy", "sort", "hideEmptyGroups", "groupOrder", "hiddenGroups"], `${path}.groupBy`, f);
  unknownKeys(g.sort, ["type"], `${path}.groupBy.sort`, f);
  if (!["board", "table", "list", "gallery"].includes(type)) { f.add(FINDING.notCarried, `groups of a ${type} view`); return undefined; }
  if (p === undefined) return undefined;
  const by = jstr(g.groupBy), sort = jstr(at(g, "sort", "type")), date = DATES.includes(p.type), whole = p.type === "status" && by === "group";
  // Based gruppiert einen Status immer nach Optionen; deren Reihenfolge folgt dann den Gruppen.
  if (whole) f.add(FINDING.viewDefault, `${label}: grouped by status group in Notion, here by status`);
  else if (by !== undefined && !(date ? DATE_GROUPS.includes(by) : by === "option")) f.add(FINDING.viewDefault, `${label}: groups “${p.name}” by “${by}”, ${date ? "relative dates" : "single values"} were taken`);
  if (sort !== undefined && !["ascending", "descending", "manual"].includes(sort)) f.add(FINDING.groups, `${label}: groups sorted “${sort}”`);
  /** Schlüssel, unter denen Based die Gruppe führt; `undefined`: nicht bekannt. */
  const keys = (v: JSONValue): string[] | undefined => {
    if (v === null) return [""];
    if (whole) { const k = GROUPS.find(([id, name]) => id === v || name === v); return k === undefined ? undefined : p.groups?.find((x) => x.name === k[1])?.option_ids; }
    if (p.options !== undefined) { const o = p.options.find((x) => x.name === v); return o && [o.id]; }
    if (p.type === "checkbox") return v === true || v === "true" ? ["true"] : v === false || v === "false" ? ["false"] : undefined;
    if (typeof v !== "string") return undefined;
    if (p.type === "relation") { const id = notionIDInName(v), t = id === undefined ? undefined : c.pageTitle?.(id); return t === undefined ? undefined : [t]; }
    if (p.type === "people") return notionIDInName(v) === undefined ? [v] : undefined;
    return ["rich_text", "url", "email", "phone_number"].includes(p.type) ? [v] : undefined;
  };
  const list = (v: JSONValue | undefined, what: string) => [...new Set(jarr(v).flatMap((x) => {
    const k = keys(x);
    if (k === undefined) f.add(FINDING.groups, `${label}: ${what} “${typeof x === "string" ? x : JSON.stringify(x)}”`);
    return k ?? [];
  }))];
  const out: Obj = { property_id: p.id };
  if (date && by !== undefined) out.group_by = by;
  if (g.hideEmptyGroups === true) out.hide_empty_groups = true;
  if (whole && sort !== "manual" && (sort !== undefined || g.groupOrder === undefined)) {
    const all = (p.groups ?? []).map((x) => x.option_ids);
    out.group_order = ["", ...(sort === "descending" ? all.reverse() : all).flat()];
  } else if (sort === undefined || sort === "manual") {
    const order = list(g.groupOrder, "position of group");
    if (order.length > 0) out.group_order = order;
  } else if (p.options !== undefined) out.sort = { type: sort };
  else if (sort === "descending") f.add(FINDING.groups, `${label}: groups in descending order`);
  const hidden = list(g.hiddenGroups, "hidden group");
  if (hidden.length > 0) out.hidden_groups = hidden;
  return out;
}

function chart(j: JSONValue | undefined, cfg: Obj, label: string, path: string, ref: (n: JSONValue | undefined, where: string) => OfflineProperty | undefined, f: OfflineFindings) {
  const p = `${path}.chartConfig`;
  if (jobj(j) === undefined) { f.add(FINDING.viewDefault, `${label}: no chartConfig, a plain column chart was made`); return; }
  unknownKeys(j, ["type", "placeHolderType", "chartFormat", "dataConfig"], p, f);
  const kind = jstr(at(j, "type"));
  if (kind !== undefined && ["column", "bar", "line", "donut", "number"].includes(kind)) cfg.chart_type = kind;
  else f.add(FINDING.viewDefault, `${label}: unknown chart type “${kind ?? "none"}”, a column chart was made`);
  const format = at(j, "chartFormat");
  const lost = ["numberFormatOverride", "numberPrecisionOverride", "smoothLine"];
  unknownKeys(format, ["colorTheme", "height", ...lost], `${p}.chartFormat`, f);
  if (jstr(at(format, "colorTheme")) !== undefined) cfg.color_theme = at(format, "colorTheme")!;
  if (jstr(at(format, "height")) !== undefined) cfg.height = at(format, "height")!;
  const data = at(j, "dataConfig");
  unknownKeys(data, ["type", "groupBy", "aggregationConfig", "stackOptions"], `${p}.dataConfig`, f);
  if (at(data, "type") !== "groups_reducer") f.add(FINDING.viewDefault, `${label}: unknown chart data “${jstr(at(data, "type")) ?? "none"}”`);
  const by = at(data, "groupBy");
  if (jobj(by) !== undefined) {
    unknownKeys(by, ["property", "propertyType", "groupBy", "sort"], `${p}.dataConfig.groupBy`, f);
    const x = ref(at(by, "property"), "chart axis"), bucket = jstr(at(by, "groupBy")), sort = jstr(at(by, "sort", "type"));
    if (bucket !== undefined && x?.type === "date" && !["day", "week", "month", "quarter", "year"].includes(bucket)) f.add(FINDING.viewDefault, `${label}: groups dates by “${bucket}”, months were taken`);
    if (sort !== undefined && sort !== "ascending") f.add(FINDING.notCarried, `chart axis sorted “${sort}”`);
    if (x) cfg.x_axis = { property_id: x.id, ...(bucket !== undefined ? { group_by: bucket } : {}) };
  }
  const agg = at(data, "aggregationConfig");
  unknownKeys(agg, ["aggregation", "seriesFormat", "stackOptions"], `${p}.dataConfig.aggregationConfig`, f);
  unknownKeys(at(agg, "aggregation"), ["aggregator", "property"], `${p}.dataConfig.aggregationConfig.aggregation`, f);
  const how = jstr(at(agg, "aggregation", "aggregator")), on = at(agg, "aggregation", "property");
  if (how !== undefined && !["average", "count", "max", "median", "min", "sum"].includes(how)) f.add(FINDING.viewDefault, `${label}: unknown chart calculation “${how}”, rows are counted`);
  const y = on === undefined ? undefined : ref(on, "chart value");
  if (how !== undefined) cfg.y_axis = { aggregator: how, ...(y ? { property_id: y.id } : {}) };
  // Ein Diagramm in Based hat kein eigenes Zahlenformat: es zeigt das der Spalte. Gleich genügt, sonst steht es im Bericht.
  const number = jstr(at(format, "numberFormatOverride"));
  if (number !== undefined && number !== (y === undefined ? "number" : y.format ?? "number")) f.add(FINDING.notCarried, "chart numberFormatOverride");
  if (at(format, "numberPrecisionOverride") !== undefined) f.add(FINDING.notCarried, "chart numberPrecisionOverride");
  if (kind === "line" && at(format, "smoothLine") === true) f.add(FINDING.notCarried, "chart smoothLine");
  const series = jstr(at(agg, "seriesFormat", "displayType"));
  unknownKeys(at(agg, "seriesFormat"), ["displayType"], `${p}.dataConfig.aggregationConfig.seriesFormat`, f);
  if (series !== undefined && kind !== undefined && series !== kind) f.add(FINDING.notCarried, `chart series drawn as “${series}” in a ${kind} chart`);
  // Gesehen neben und in `aggregationConfig`; Based zeichnet eine Reihe, die Aufteilung steht im Bericht.
  const stack = at(data, "stackOptions") ?? at(agg, "stackOptions");
  unknownKeys(stack, ["groupBy"], `${p}.dataConfig.stackOptions`, f);
  if (at(stack, "groupBy") !== undefined) f.add(FINDING.notCarried, `chart ${label} split into series by “${jstr(at(stack, "groupBy", "property")) ?? "?"}”`);
}

/** Welche Spaltentypen ein Operator meint. */
const FAMILY: [string, string[]][] = [
  ["string_", ["title", "rich_text", "url", "email", "phone_number"]], ["number_", ["number", "unique_id"]], ["date_", ["date", "created_time", "last_edited_time"]],
  ["enum_", ["select", "multi_select"]], ["checkbox_", ["checkbox"]], ["relation_", ["relation"]], ["status_", ["status"]], ["person_", ["people", "created_by", "last_edited_by"]],
];
const OPERATOR: Record<string, string> = {
  is: "equals", equals: "equals", is_not: "does_not_equal", does_not_equal: "does_not_equal", contains: "contains", does_not_contain: "does_not_contain",
  starts_with: "starts_with", ends_with: "ends_with", greater_than: "greater_than", less_than: "less_than",
  greater_than_or_equal_to: "greater_than_or_equal_to", less_than_or_equal_to: "less_than_or_equal_to",
  is_before: "before", is_after: "after", is_on_or_before: "on_or_before", is_on_or_after: "on_or_after", is_within: "within", is_relative_to: "within",
};
const FAMILY_OPERATORS: Record<string, string[]> = {
  string_: ["is", "is_not", "contains", "does_not_contain", "starts_with", "ends_with"],
  number_: ["equals", "does_not_equal", "greater_than", "less_than", "greater_than_or_equal_to", "less_than_or_equal_to"],
  date_: ["is", "is_before", "is_after", "is_on_or_before", "is_on_or_after", "is_within", "is_relative_to"],
  enum_: ["is", "is_not", "contains", "does_not_contain"], checkbox_: ["is", "is_not"], relation_: ["contains", "does_not_contain"], status_: ["is", "is_not"], person_: ["contains", "does_not_contain"],
};
const RELATIVE_DAYS = ["today", "tomorrow", "yesterday", "one_week_ago", "one_week_from_now", "one_month_ago", "one_month_from_now"];

/**
 * Filter → API. Was sich nicht übertragen lässt, geht als unbekannte Bedingung an den Mapper: er lässt sie so weg, dass
 * die Ansicht dadurch nie weniger zeigt als in Notion, und zählt sie im Bericht. `undefined`: ohne Wirkung.
 */
function filter(j: JSONValue, props: readonly OfflineProperty[], label: string, f: OfflineFindings): JSONValue | undefined {
  if (at(j, "type") === "group" || Array.isArray(at(j, "filters"))) {
    const odd = unknownKeys(j, ["type", "operator", "filters", "id"], "filter[group]", f);
    const op = jstr(at(j, "operator"));
    if (odd || (op !== "and" && op !== "or")) { f.add(FINDING.filter, `${label}: a group joined by “${op ?? "?"}”`); return { property: "?", rich_text: { [LOST]: true } }; }
    return { [op]: jarr(at(j, "filters")).flatMap((x) => { const one = filter(x, props, label, f); return one === undefined ? [] : [one]; }) };
  }
  const p = propertyNamed(props, jstr(at(j, "property"))), op = jstr(at(j, "operator")) ?? "";
  const lost = (why: string): JSONValue => { f.add(FINDING.filter, `${label}: “${jstr(at(j, "property")) ?? "?"}” ${op}, ${why}`); return { property: p?.id ?? "?", rich_text: { [LOST]: true } }; };
  if (unknownKeys(j, ["type", "property", "propertyType", "operator", "value", "resultFilter"], "filter", f)) return lost("unknown keys");
  if (!p) return lost("no such property");
  if (op === "is_empty" || op === "is_not_empty") return { property: p.id, [p.type]: p.type === "formula" || p.type === "rollup" ? { rich_text: { [op]: true } } : { [op]: true } };
  const inner = at(j, "resultFilter");
  if (p.type === "formula" || p.type === "rollup") {
    if (p.type === "rollup" && op !== "any") return lost("Based can't express it for a rollup kept as text");
    const got = leaf(jstr(at(inner ?? j, "operator")) ?? "", at(inner ?? j, "value"), undefined, f);
    if (got === undefined) return undefined;
    if (typeof got === "string") return lost(got);
    // Verglichen wird nur, was zur Art des Ergebnisses passt. Ein Rollup steht als
    // Text mit allen Werten da, „ist einer davon“ heißt dort „enthält“.
    if (p.type === "rollup") {
      if (p.result !== "string" || !["string_", "enum_", "status_"].includes(got.family) || !["equals", "contains"].includes(got.op) || typeof got.raw !== "string") return lost("the rollup is kept as text");
      return { property: p.id, rollup: { rich_text: { contains: got.raw } } };
    }
    const fits = { string_: "string", number_: "number", checkbox_: "boolean", date_: "date" }[got.family];
    if (fits === undefined || fits !== (p.live ? p.declared ?? p.result : p.result ?? p.declared)) return lost("the formula is kept as another kind of value");
    return { property: p.id, formula: { [{ string: "rich_text", number: "number", boolean: "checkbox", date: "date" }[fits]!]: { [got.op]: got.raw } } };
  }
  const got = leaf(op, at(j, "value"), p, f);
  if (got === undefined) { f.add(FINDING.notCarried, "filter chip without a value"); return undefined; }
  if (typeof got === "string") return lost(got);
  return { property: p.id, [p.type]: { [got.op]: got.raw } };
}

interface Leaf { family: string; op: string; raw: JSONValue }

/** Operator und Wert einer Bedingung; ein Text sagt, warum es nicht geht, `undefined`: kein Wert gewählt. */
function leaf(operator: string, value: JSONValue | undefined, p: OfflineProperty | undefined, f: OfflineFindings): Leaf | string | undefined {
  const family = FAMILY.find(([k]) => operator.startsWith(k));
  const tail = family ? operator.slice(family[0].length) : "";
  if (!family || !FAMILY_OPERATORS[family[0]]!.includes(tail)) return "unknown operator";
  if (p && !family[1].includes(p.type)) return `the property is “${p.type}”`;
  const op = OPERATOR[tail]!, out = (raw: JSONValue, as = op): Leaf => ({ family: family[0], op: as, raw });
  const list = value === undefined || value === null ? [] : Array.isArray(value) ? value : [value];
  if (list.length === 0) return undefined;
  if (list.some((v) => unknownKeys(v, ["type", "value", "unit"], "filter.value", f))) return "unknown keys in the value";
  const values = list.map((v) => ({ type: jstr(at(v, "type")), value: at(v, "value"), unit: jstr(at(v, "unit")) }));
  const first = values[0]!;
  const texts = () => values.flatMap((v) => (v.type === "exact" ? (Array.isArray(v.value) ? v.value : [v.value]) : [undefined])).map((x) => (typeof x === "string" ? x : undefined));
  const joined = (names: (string | undefined)[]): Leaf | string => (names.length === 0 || names.some((n) => n === undefined) ? "unreadable value" : out(names.length === 1 ? names[0]! : (names as string[])));
  switch (family[0]) {
    case "string_": return values.length === 1 && first.type === "exact" && typeof first.value === "string" ? out(first.value) : "unreadable value";
    case "enum_": {
      const names = texts();
      if (p && names.some((n) => n !== undefined && !p.options?.some((o) => o.name === n))) return "the option isn't in the schema";
      return joined(names);
    }
    case "number_": return values.length === 1 && first.type === "exact" && typeof first.value === "number" ? out(first.value) : "unreadable value";
    case "checkbox_": return values.length === 1 && first.type === "exact" && typeof first.value === "boolean" ? out(first.value) : "unreadable value";
    case "relation_": return joined(texts().map((x) => (x === undefined ? undefined : notionIDInName(x))));
    case "person_": return joined(values.map((v) => (typeof v.value !== "string" || (v.type !== "exact" && v.value !== "me") ? undefined : notionIDInName(v.value) ?? v.value)));
    case "status_": {
      const known = (n: string) => p === undefined || p.options?.some((o) => o.name === n) === true;
      if (values.length === 1 && first.type === "is_group" && typeof first.value === "string") {
        const g = GROUPS.find(([k, l]) => k === first.value || l === first.value);
        return g === undefined ? "unknown status group" : out(g[1], op === "equals" ? "group_equals" : "group_does_not_equal");
      }
      const names = values.flatMap((v): (string | undefined)[] => {
        if (typeof v.value !== "string") return [undefined];
        if (v.type === "is_option" || v.type === "exact") return [known(v.value) ? v.value : undefined];
        const g = v.type === "is_group" ? GROUPS.find(([k, l]) => k === v.value || l === v.value) : undefined;
        return g === undefined ? [undefined] : (p?.groups?.find((x) => x.name === g[1])?.option_ids ?? []).map((id) => p?.options?.find((o) => o.id === id)?.name);
      });
      return joined(names);
    }
    case "date_": {
      if (values.length !== 1) return "unreadable value";
      if (first.type === "exact" && op !== "within") {
        const day = jstr(first.value) ?? jstr(at(first.value, "start_date"));
        return day !== undefined && /^\d{4}-\d{2}-\d{2}/.test(day) && Object.keys(jobj(first.value) ?? {}).every((k) => k === "type" || k === "start_date") ? out(day) : "unreadable date";
      }
      if (first.type !== "relative" || typeof first.value !== "string") return "unreadable date";
      if (first.unit === undefined) return op !== "within" && RELATIVE_DAYS.includes(first.value) ? out(first.value) : "unknown relative date";
      if (op !== "within") return "unknown relative date";
      if (first.value === "surrounding" && first.unit === "day") return out("today", "equals");
      if (first.value === "surrounding" && (first.unit === "week" || first.unit === "month")) return out({}, "this_" + first.unit);
      return "this period isn't available in Based";
    }
  }
  return "unknown operator";
}

/**
 * Beschreibung ohne Export durchsehen: Schema und Ansichten einmal übersetzen, damit unbekannte Schlüssel und verlorene
 * Bedingungen schon vor dem Import auffallen, und nennen, welche Kennungen noch fehlen.
 */
export function inspectNotionDescription(d: NotionDescription): { findings: OfflineFindings; views: number; missingSources: string[]; missingDatabases: string[];
  /** Quellen mit Spalten ohne eigene Zeile: wie viele, und wie viele davon Formeln sind (ohne sie ein fester Wert). */
  missingColumns: { source: string; columns: number; formulas: number }[] } {
  const props = new Map([...d.sources.values()].map((s) => { const list = describedProperties(s, d.findings); for (const p of list) finishIDs(s.id, p); return [s.id, list] as const; }));
  let views = 0;
  for (const db of d.databases.values()) for (const v of db.views) { views += 1; viewJSON(v, db.id, { properties: (ds) => props.get(ds) ?? [], findings: d.findings }); }
  const wanted = new Set([...props.values()].flatMap((l) => l.flatMap((p) => (p.target !== undefined ? [p.target] : []))));
  for (const db of d.databases.values()) for (const v of db.views) wanted.add(v.source);
  const missingColumns = [...props].flatMap(([source, list]) => {
    const open = list.filter((p) => p.type !== "title" && !p.own);
    return open.length === 0 ? [] : [{ source, columns: open.length, formulas: open.filter((p) => p.type === "formula" && p.expression === undefined).length }];
  }).sort((a, b) => (a.source < b.source ? -1 : 1));
  return { findings: d.findings, views, missingColumns, missingSources: [...wanted].filter((x) => !d.sources.has(x)).sort(),
    missingDatabases: [...new Set([...d.sources.values()].map((s) => s.database))].filter((x) => !d.databases.has(x)).sort() };
}
