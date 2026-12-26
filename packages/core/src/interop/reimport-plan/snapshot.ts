// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Lesesicht auf einen Workspace für den Abgleich: Seiten, Zeilen und Datenbanken mit ihrem Inhalt als Textzeilen und
// ihren Werten als vergleichbare Zellen. Arbeitet auf den rohen Records, ohne Store (der würde migrieren und schreiben).
import { canonicalStringify } from "../../json.js";
import { localDay } from "../../model/calendar-day.js";
import { joinDatabase } from "../../model/property-records.js";
import type { Block, Database, DatabaseView, PropertyRecord, PropertySchema, PropertyValue, RichText, Workspace } from "../../model/records.js";
import { personLabel } from "../../model/people.js";
import { plainText } from "../../richtext.js";
import { notionIDInName } from "../importids.js";
import { parseCSVValue } from "../notion-import.js";
import type { EntityKind, PlanWorkspace } from "./types.js";

const REF = 978_307_200_000; // 2001-01-01T00:00:00Z in Unix-ms (Swift-Referenzdatum)
export const unixMs = (swift: number) => REF + swift * 1000;

/** Text zum genauen Vergleich: gleiche Unicode-Form, einfache Leerzeichen, gerade Anführungszeichen. */
export const strict = (s: string) => s.normalize("NFKC").replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d\u201e]/g, '"').replace(/\s+/g, " ").trim();
/** Nur Buchstaben und Ziffern, klein: übersteht Dateinamen, Markdown-Zeichen und Emojis. */
export const loose = (s: string) => {
  const t = s.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
  return t === "" ? strict(s) : t;
};

export interface Line {
  id: string;
  type: string;
  text: string;
  key: string;
  checked: boolean | undefined;
  block: Block;
}

export interface Cell {
  name: string;
  type: string;
  text: string;
  /** Vergleichsform; gleiche Schlüssel = gleicher Wert. */
  key: string;
}

export interface Entity {
  id: string;
  kind: EntityKind;
  block: Block;
  title: string;
  /** Notion-ID, die am Ende des Titels stehen blieb („Titel <32 hex>“). */
  titleID: string | undefined;
  key: string;
  loose: string;
  /** Nächste Seite oder Datenbank darüber. */
  parent: string | undefined;
  /** Datenbank: die eigene. Zeile: die, in der sie steht. */
  databaseID: string | undefined;
  lines: Line[];
  /** Spaltenname (lose) → Zelle, ohne leere und berechnete. */
  cells: Map<string, Cell>;
  trashed: boolean;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
/** `{fall: {_0: wert}}` → [fall, wert]. */
function caseOf(v: unknown): [string, unknown] | undefined {
  if (!isObject(v)) return undefined;
  const k = Object.keys(v)[0];
  const x = k === undefined ? undefined : v[k];
  return k !== undefined && isObject(x) ? [k, x._0] : undefined;
}

/** Rechnet die App selbst; ein alter Textwert davon ist eine Momentaufnahme aus Notion. */
export const COMPUTED: ReadonlySet<string> = new Set(["button", "createdBy", "createdTime", "formula", "lastEditedBy", "lastEditedTime", "rollup", "title", "verification"]);
/** Reine Hüllen: ihr Inhalt steht in den Blöcken darunter. */
const SHELLS = new Set(["columnList", "column", "table"]);
const PLAIN_TEXT = new Set(["text", "todo", "bulletedList", "numberedList", "toggle", "quote", "callout", "heading1", "heading2", "heading3", "heading4", "code", "syncedBlock", "equation"]);
const list = (names: string[]) => names.map(loose).filter((x) => x !== "").sort().join(",");

export class Snapshot {
  readonly blocks = new Map<string, Block>();
  readonly databases = new Map<string, Database>();
  readonly views: DatabaseView[] = [];
  readonly properties: PropertyRecord[] = [];
  workspace: Workspace | undefined;
  readonly entities = new Map<string, Entity>();
  /** Datenbank-ID → ID ihres Blocks. */
  readonly owner = new Map<string, string>();
  /** Blöcke außerhalb von Seiten (Aufgabenläufe, Dateien, Kommentare …). */
  readonly others: Block[] = [];
  readonly orphans: Block[] = [];
  readonly databasesWithoutBlock: string[] = [];
  records = 0;
  private kids = new Map<string, Block[]>();
  private paths = new Map<string, string>();

  constructor(input: PlanWorkspace) {
    const props = new Map<string, PropertyRecord[]>();
    for (const r of input.records) {
      this.records += 1;
      if (r.kind === "block") this.blocks.set(r.data.id, r.data);
      else if (r.kind === "database") this.databases.set(r.data.id, r.data);
      else if (r.kind === "view") this.views.push(r.data);
      else if (r.kind === "workspace") this.workspace = r.data;
      else {
        this.properties.push(r.data);
        const l = props.get(r.data.databaseID);
        if (l) l.push(r.data); else props.set(r.data.databaseID, [r.data]);
      }
    }
    for (const [id, records] of props) {
      const core = this.databases.get(id);
      if (core) this.databases.set(id, joinDatabase(core, records));
    }
    this.findOwners();
    for (const b of this.blocks.values()) {
      const l = this.kids.get(b.parent);
      if (l) l.push(b); else this.kids.set(b.parent, [b]);
    }
    for (const l of this.kids.values()) l.sort((a, b) => (a.sk < b.sk ? -1 : a.sk > b.sk ? 1 : a.id < b.id ? -1 : 1));
    this.build();
  }

  private findOwners() {
    const showing = new Map<string, Block>();
    for (const b of this.blocks.values()) {
      const id = b.props?.databaseID;
      if (id !== undefined && !showing.has(id)) showing.set(id, b);
    }
    for (const d of this.databases.values()) {
      const own = this.blocks.get(d.blockID) ?? showing.get(d.id);
      if (own) { this.owner.set(d.id, own.id); continue; }
      // Datenbank ohne Block: ihre Zeilen gibt es trotzdem. Ersatzblock nur in dieser Lesesicht.
      this.databasesWithoutBlock.push(d.id);
      const id = this.blocks.has(d.id) ? "database:" + d.id : d.id;
      this.blocks.set(id, { id, type: "databasePage", parent: "w", sk: "", props: { databaseID: d.id }, createdAt: d.createdAt, updatedAt: d.updatedAt, stamp: d.stamp });
      this.owner.set(d.id, id);
    }
  }

  private isEntity(b: Block): boolean {
    if (b.type === "page" || b.type === "databasePage") return true;
    return b.type === "databaseInline" && b.props?.databaseID !== undefined && this.owner.get(b.props.databaseID) === b.id;
  }

  private build() {
    for (const b of this.blocks.values()) {
      if (!this.isEntity(b)) continue;
      const row = b.type === "page" && b.parent.startsWith("d:");
      const databaseID = row ? b.parent.slice(2) : b.type === "page" ? undefined : b.props?.databaseID;
      const raw = b.type === "page" ? plainText(b.text) : plainText(b.text) || plainText(this.databases.get(databaseID ?? "")?.title);
      const titled = /^(.*?)\s+([0-9a-f]{32})$/is.exec(raw);
      const title = titled ? titled[1]! : raw;
      this.entities.set(b.id, {
        id: b.id, kind: b.type !== "page" ? "database" : b.props?.isTemplate === true ? "template" : row ? "row" : "page", block: b,
        title, titleID: titled ? notionIDInName(titled[2]!) : undefined, key: strict(title), loose: loose(title), parent: undefined, databaseID, lines: [], cells: new Map(), trashed: false,
      });
    }
    // Elternteil und Papierkorb: den Weg nach oben mit Merker, Kreise enden.
    const up = new Map<string, { parent: string | undefined; trashed: boolean; attached: boolean }>();
    const climb = (b: Block) => {
      const trail: Block[] = [];
      const seen = new Set<string>();
      let cur: Block | undefined = b;
      let end = { parent: undefined as string | undefined, trashed: false, attached: false };
      while (cur) {
        const known = up.get(cur.id);
        if (known) { end = this.entities.has(cur.id) ? { ...known, parent: cur.id } : known; break; }
        if (seen.has(cur.id)) break;
        seen.add(cur.id);
        trail.push(cur);
        if (cur.parent === "w") { end.attached = true; break; }
        const parentID: string | undefined = cur.parent.startsWith("d:") ? this.owner.get(cur.parent.slice(2)) : cur.parent.slice(2);
        cur = parentID === undefined ? undefined : this.blocks.get(parentID);
      }
      for (const x of trail.reverse()) {
        const own = { parent: end.parent, trashed: end.trashed || x.trashedAt !== undefined, attached: end.attached };
        up.set(x.id, own);
        end = this.entities.has(x.id) ? { ...own, parent: x.id } : own;
      }
    };
    for (const b of this.blocks.values()) {
      if (!up.has(b.id)) climb(b);
      const at = up.get(b.id)!;
      const e = this.entities.get(b.id);
      if (e) { e.parent = at.parent; e.trashed = at.trashed; }
      else if (at.parent === undefined) (at.attached ? this.others : this.orphans).push(b);
    }
    for (const e of this.entities.values()) {
      const stack = [...(this.kids.get("b:" + e.id) ?? [])].reverse();
      const seen = new Set<string>();
      while (stack.length) {
        const b = stack.pop()!;
        if (this.entities.has(b.id) || seen.has(b.id)) continue;
        seen.add(b.id);
        const l = b.trashedAt === undefined ? this.line(b) : undefined;
        if (l) e.lines.push(l);
        const below = this.kids.get("b:" + b.id);
        if (below) for (let i = below.length - 1; i >= 0; i--) stack.push(below[i]!);
      }
      if (e.kind === "row" || e.kind === "template") this.readCells(e);
    }
  }

  /** Text eines Blocks mit allem, was ein Mensch darin sieht; `undefined` für reine Hüllen. */
  line(b: Block): Line | undefined {
    const p = b.props ?? {};
    if (SHELLS.has(b.type) || (b.type === "syncedBlock" && p.syncSource === undefined)) return undefined;
    const parts = [plainText(b.text)];
    if (p.cells) parts.push(p.cells.map((c) => plainText(c)).join(" | "));
    if (p.caption !== undefined) parts.push(plainText(p.caption));
    for (const s of [p.expression, p.asset?.name, p.url, p.buttonLabel]) if (s !== undefined) parts.push(s);
    if (p.segments) parts.push(p.segments.map((s) => s.t).join(" "));
    if (p.linkTarget !== undefined) parts.push(this.entities.get(p.linkTarget)?.title ?? p.linkTarget);
    if (p.databaseID !== undefined) parts.push("[database] " + plainText(this.databases.get(p.databaseID)?.title));
    let text = [...new Set(parts)].filter((x) => x !== "").join(" "); // eine Bildunterschrift ist oft nur der Dateiname
    // Ohne Text: Trennlinien und Ähnliches zählen nach Art, Unbekanntes nach seinem ganzen Inhalt.
    if (text === "" && !PLAIN_TEXT.has(b.type) && b.type !== "tableRow") text = `[${b.type}]` + (b.props && Object.keys(b.props).length > 0 ? " " + canonicalStringify(b.props) : "");
    return { id: b.id, type: b.type, text, key: strict(text), checked: b.type === "todo" ? p.checked === true : undefined, block: b };
  }

  private readCells(e: Entity) {
    const db = this.databases.get(e.databaseID ?? "");
    for (const [id, v] of Object.entries(e.block.values ?? {})) {
      const p = db?.properties.find((x) => x.id === id);
      if (p && COMPUTED.has(p.type)) continue;
      const c = this.cell(v, p ?? { id, name: id, type: "text" });
      if (c && !e.cells.has(loose(c.name))) e.cells.set(loose(c.name), c);
    }
  }

  cell(v: PropertyValue, p: PropertySchema): Cell | undefined {
    const c = caseOf(v);
    if (!c) return undefined;
    const [k, x] = c;
    const option = (id: string) => p.options?.find((o) => o.id === id)?.name ?? id;
    const make = (text: string, key: string): Cell | undefined => (text === "" ? undefined : { name: p.name, type: k, text, key });
    const names = (l: string[]) => make(l.join(", "), list(l));
    switch (k) {
      case "text": { const t = plainText(x as RichText); return make(t, loose(t)); }
      case "number": return make(String(x), "n:" + Number((x as number).toPrecision(12)));
      case "checkbox": return x === true ? make("Yes", "yes") : undefined;
      case "select": case "status": return make(option(x as string), loose(option(x as string)));
      case "multiSelect": return names((x as string[]).map(option));
      case "person": return names((x as string[]).map((id) => personLabel(id)));
      case "relation": return names((x as string[]).map((id) => { const b = this.blocks.get(id); return b ? plainText(b.text) : id; }));
      case "files": return names((x as { name: string }[]).map((f) => f.name));
      case "date": {
        const d = x as { start: number; end?: number; includeTime: boolean; day?: string; endDay?: string };
        const point = (at: number, day?: string) => (d.includeTime ? new Date(unixMs(at)).toISOString().slice(0, 16) : day ?? localDay(at));
        const t = point(d.start, d.day) + (d.end === undefined ? "" : " – " + point(d.end, d.endDay));
        return make(t, "d:" + t);
      }
      case "uniqueID": return make((p.idPrefix ? p.idPrefix + "-" : "") + String(x), "n:" + String(x));
      default: { const t = typeof x === "string" ? x : canonicalStringify(v); return make(t, loose(t)); }
    }
  }

  propertyNamed(databaseID: string | undefined, name: string): PropertySchema | undefined {
    return this.databases.get(databaseID ?? "")?.properties.find((p) => loose(p.name) === name && p.type !== "title");
  }

  path(id: string | undefined): string {
    if (id === undefined) return "";
    const known = this.paths.get(id);
    if (known !== undefined) return known;
    const names: string[] = [];
    const seen = new Set([id]);
    for (let cur = this.entities.get(id)?.parent; cur !== undefined && !seen.has(cur); cur = this.entities.get(cur)?.parent) {
      seen.add(cur);
      names.unshift(this.entities.get(cur)?.title || "Untitled");
    }
    const out = names.join(" / ");
    this.paths.set(id, out);
    return out;
  }
}

/** Gleicher Wert? Der alte Import kennt viele Spalten nur als Text; dann zählt, wie die neue Spalte ihn läse. */
export function sameCell(old: Cell, fresh: Cell | undefined, prop: PropertySchema | undefined, into: Snapshot): boolean {
  // „Done: No“ steht im alten Text, ein leeres Kästchen hat in der neuen Zeile keinen Wert.
  if (!fresh) return prop?.type === "checkbox" && ["no", "false"].includes(old.key);
  if (old.key === fresh.key) return true;
  const text = old.text.replace(/\s*\([^()\s]*\.(?:md|csv|html)\)/gi, ""); // „Titel (Pfad.md)“ aus Relationsspalten
  if (loose(text) === loose(fresh.text) || list(text.split(",")) === list(fresh.text.split(","))) return true;
  if (old.type !== "text" || !prop) return false;
  const v = parseCSVValue(text, prop);
  const read = v === undefined ? undefined : into.cell(v, prop);
  return read !== undefined && read.key === fresh.key;
}

/**
 * Lose Zeilenseiten beginnen mit den Eigenschaften ihrer Zeile als Text („Status: Done“). `columns` sind die Spalten der
 * neuen Datenbank; gelesen wird, solange jede Zeile eine von ihnen nennt.
 */
export function propertyHead(lines: readonly Line[], columns: ReadonlySet<string>): { cells: Map<string, Cell>; from: Map<string, Line>; rest: number } {
  const cells = new Map<string, Cell>();
  const from = new Map<string, Line>();
  let rest = 0;
  for (const l of lines) {
    if (l.type !== "text" || l.key === "") break;
    const parts = l.text.split("\n").filter((x) => x.trim() !== "").map((x) => /^\s*([^:]{1,120}):(?:\s+(.*))?$/.exec(x));
    if (parts.some((m) => !m || !columns.has(loose(m[1]!)))) break;
    for (const m of parts) {
      const value = (m![2] ?? "").trim(), name = loose(m![1]!);
      from.set(name, l);
      if (value !== "") cells.set(name, { name: m![1]!.trim(), type: "text", text: value, key: loose(value) });
    }
    rest += 1;
  }
  return { cells, from, rest };
}
