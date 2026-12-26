// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Beschreibung der Datenbanken zum erfundenen Workspace aus notion-real-export.ts, in der Form, in der Notions
// MCP-Server sie nennt: Schema, Farben, Statusgruppen, Relationsziele, Ansichten. Die Tests ändern sie gezielt.
import type { JSONValue } from "../../src/index.js";
import { dashed, type PropType, type RBody, type RDatabase, type RWorld } from "./notion-real-export.js";

type Obj = { [k: string]: JSONValue };
export interface DLine { [k: string]: JSONValue; kind: string; id: string; title: string; inline: boolean; dataSources: Obj[]; views: Obj[] }

/** Datenquelle zu einer Datenbank, Ansicht zu einem Container: feste, erkennbare Kennungen. */
export const dsOf = (id: string) => dashed("d5" + id.replaceAll("-", "").slice(2));
export const viewOf = (id: string, n = 0) => dashed("e" + n.toString(16) + id.replaceAll("-", "").slice(2));

const TYPE: Record<PropType, string> = {
  title: "title", text: "text", status: "status", select: "select", multi: "multi_select", person: "person", date: "date", number: "number", checkbox: "checkbox",
  url: "url", email: "email", phone: "phone_number", relation: "relation", rollup: "rollup", formula: "formula", created: "created_time", files: "file",
};

export const dbNamed = (w: RWorld, title: string): RDatabase => [...w.dbs.values()].find((d) => d.title === title)!;
export const rowNamed = (d: RDatabase, title: string) => dashed(d.rows.find((r) => r.title === title)!.id);

export function sourceOf(d: RDatabase): Obj {
  const schema: Obj = {};
  for (const p of d.props) {
    const s: Obj = { name: p.name, type: TYPE[p.type] };
    const options = Object.entries(p.colors ?? {}).map(([name, color]) => ({ color, name }));
    if (p.type === "select" || p.type === "multi") s.options = options;
    if (p.type === "status") {
      const of = (...colors: string[]) => options.filter((o) => colors.includes(o.color));
      s.groups = { to_do: of("gray"), in_progress: of("blue"), complete: of("green") };
      s.defaultOption = options[0]?.name ?? "";
    }
    if (p.type === "relation") s.dataSourceUrl = "collection://" + dsOf(p.target!);
    schema[p.name] = s;
  }
  const url = "collection://" + dsOf(d.id);
  return { url, databaseUrl: "https://app.notion.com/p/" + d.id, state: { icon: "/icons/checklist_gray.svg", name: d.title, schema, url } };
}

export const view = (container: string, d: RDatabase, n: number, o: Obj): Obj => ({
  url: "view://" + viewOf(container, n), dataSourceUrl: "collection://" + dsOf(d.id), name: "All", type: "table", displayProperties: d.props.map((p) => p.name), ...o,
});
export const where = (property: string, propertyType: string, operator: string, type: string, value: JSONValue, more: Obj = {}): JSONValue =>
  ({ type: "property", property, propertyType, operator, value: { type, value, ...more } });

/** Eine Zeile je Container: jede Datenbank mit einer Tabelle, jeder Verweis mit seiner Ansicht. */
export function describeWorld(w: RWorld): DLine[] {
  const out: DLine[] = [];
  const bodies: RBody[][] = [...[...w.pages.values()].map((p) => p.body), ...[...w.dbs.values()].flatMap((d) => d.rows.map((r) => r.body))];
  const walk = (list: RBody[]): RBody[] => list.flatMap((b) => [b, ...(b.t === "toggle" ? walk(b.children) : [])]);
  const all = bodies.flatMap(walk);
  for (const d of w.dbs.values()) {
    out.push({ kind: "database", id: dashed(d.id), title: d.title, inline: all.some((b) => b.t === "db" && b.db === d.id), dataSources: [sourceOf(d)], views: [view(d.id, d, 0, { name: d.views?.[0] ?? "All" })] });
  }
  for (const b of all) {
    if (b.t !== "linked") continue;
    const d = w.dbs.get(b.db)!;
    out.push({ kind: "database", id: dashed(b.id), title: "", inline: true, dataSources: [sourceOf(d)], views: [view(b.id, d, 0, { name: b.view })] });
  }
  return out;
}
export const lineFor = (lines: DLine[], id: string) => lines.find((l) => l.id === dashed(id.replaceAll("-", "")))!;
export const schemaOf = (l: DLine, name: string) => ((l.dataSources[0]!.state as Obj).schema as Obj)[name] as Obj;
export const jsonl = (lines: readonly JSONValue[]) => lines.map((l) => JSON.stringify(l)).join("\n") + "\n";

/** Notion schreibt Kennungen in seinen Adressen als base64url der rohen Kennung. */
const segment = (raw: string) => Buffer.from(raw, "utf8").toString("base64url");
export const columnURL = (ds: string, raw: string) => `collectionProperty://${ds}/${segment(raw)}`;
export const optionURL = (ds: string, raw: string, option: string) => `collectionPropertyOption://${ds}/${segment(raw)}/${segment(option)}`;
/** Zeile einer einzeln abgefragten Spalte. */
export const columnLine = (ds: string, raw: string, schema: Obj) => ({ kind: "property", dataSourceUrl: "collection://" + ds, url: columnURL(ds, raw), schema }) as unknown as DLine;
