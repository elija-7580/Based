// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Was wurde seit dem alten Import in Based geändert? `updatedAt` sagt nur, welche Records überhaupt in Frage kommen;
// ob wirklich etwas anders ist, entscheidet der Vergleich mit der neuen Fassung. Steht der alte Stand dort genauso,
// ist nichts zu retten. Was sich weder Based noch Notion sicher zuordnen lässt, landet in `uncertain`.
import { canonicalStringify } from "../../json.js";
import type { Block, DatabaseView } from "../../model/records.js";
import type { Matcher } from "./match.js";
import { COMPUTED, loose, sameCell, strict, unixMs, type Entity, type Line, type Snapshot } from "./snapshot.js";
import type { ChangeClass, ChangeItem } from "./types.js";

/** So viele Seiten in so kurzer Zeit ändert niemand von Hand. */
const BULK_ENTRIES = 25, BULK_MS = 60_000;
/** Eine Löschung so nah an einer anderen Änderung der Seite kann zu ihr gehören. */
const DELETION_MS = 10 * 60_000;
/** Obergrenze für die Suche nach der ähnlichsten Zeile (Vergleiche je Seite). */
const NEAR_BUDGET = 20_000;

export interface Changes { change: ChangeClass; items: ChangeItem[]; uncertain: ChangeItem[]; bulkOnly: boolean; oldLinesMissing: number }

type Stamped = { createdAt: number; updatedAt: number; stamp?: { millis: number } | undefined };
const iso = (ms: number) => new Date(ms).toISOString();

export class ChangeFinder {
  readonly bulk: { at: number; to: number; entries: number }[] = [];
  readonly stampsReliable: boolean;
  private deletions: number[];

  constructor(private old: Snapshot, private fresh: Snapshot, private matcher: () => Matcher, private window: { start: number; end: number }, deletions: number[]) {
    this.deletions = deletions.filter((x) => x > window.end).sort((a, b) => a - b);
    // Ein späterer Lauf kann alle Records neu gestempelt haben, ohne ihre Zeiten zu ändern: dann sagt der Stempel nichts.
    let imported = 0, late = 0;
    for (const b of old.blocks.values()) {
      if (!this.inWindow(b) || unixMs(b.updatedAt) > window.end) continue;
      imported += 1;
      if ((b.stamp?.millis ?? 0) > window.end) late += 1;
    }
    this.stampsReliable = imported === 0 || late / imported < 0.5;
    this.findBulk();
  }

  inWindow(r: { createdAt: number }): boolean {
    const t = unixMs(r.createdAt);
    return t >= this.window.start && t <= this.window.end;
  }

  /** Zeit der Änderung nach dem Import; `undefined` = seitdem unberührt. */
  touched(r: Stamped): number | undefined {
    const at = unixMs(r.updatedAt);
    if (at > this.window.end || !this.inWindow(r)) return at;
    const stamp = r.stamp?.millis ?? 0;
    if (this.stampsReliable && stamp > this.window.end) return stamp;
    // Noch im Fenster, aber nach dem Anlegen bearbeitet (der Import schreibt beide Zeiten gleich).
    return r.updatedAt - r.createdAt > 1 ? at : undefined;
  }

  private findBulk() {
    const touches: [number, string][] = [];
    for (const e of this.old.entities.values()) for (const b of [e.block, ...e.lines.map((l) => l.block)]) {
      const at = this.touched(b);
      if (at !== undefined) touches.push([at, e.id]);
    }
    touches.sort((a, b) => a[0] - b[0]);
    const seen = new Map<string, number>();
    let from = 0;
    for (const [at, id] of touches) {
      seen.set(id, (seen.get(id) ?? 0) + 1);
      while (touches[from]![0] < at - BULK_MS) {
        const gone = touches[from++]![1], n = seen.get(gone)! - 1;
        if (n === 0) seen.delete(gone); else seen.set(gone, n);
      }
      if (seen.size < BULK_ENTRIES) continue;
      const start = touches[from]![0], prev = this.bulk[this.bulk.length - 1];
      if (prev && start <= prev.to) { prev.to = at; prev.entries = Math.max(prev.entries, seen.size); }
      else this.bulk.push({ at: start, to: at, entries: seen.size });
    }
    for (const b of this.bulk) b.entries = new Set(touches.filter(([at]) => at >= b.at && at <= b.to).map((x) => x[1])).size;
  }

  private inBulk = (at: number) => this.bulk.some((b) => at >= b.at && at <= b.to);

  private deletedNear(times: number[]): boolean {
    return times.some((t) => {
      let lo = 0, hi = this.deletions.length;
      while (lo < hi) { const mid = (lo + hi) >> 1; if (this.deletions[mid]! < t - DELETION_MS) lo = mid + 1; else hi = mid; }
      return lo < this.deletions.length && this.deletions[lo]! <= t + DELETION_MS;
    });
  }

  /** `f` fehlt, wenn es kein (eindeutiges) Gegenstück gibt: dann bleiben alle berührten Blöcke offen. */
  of(o: Entity, f: Entity | undefined): Changes {
    const items: ChangeItem[] = [], uncertain: ChangeItem[] = [], times: number[] = [];
    const own = this.touched(o.block);
    if (own !== undefined) times.push(own);
    const head = f ? this.matcher().head(o, f) : undefined;
    const body = head ? o.lines.slice(head.rest) : o.lines;
    const lineAt = new Map<Line, number>();
    for (const l of o.lines) { const at = this.touched(l.block); if (at !== undefined) { lineAt.set(l, at); times.push(at); } }

    if (own !== undefined) this.page(o, f, own, items, uncertain);
    this.values(o, f, head, own, lineAt, items, uncertain);
    const missing = this.text(body, f, lineAt, items, uncertain);
    if (o.kind === "database") this.database(o, f, times, items, uncertain);

    // Gelöschte Blöcke hinterlassen nur eine Kennung. Fehlt der Seite etwas und wurde zur selben Zeit gelöscht, ist es offen.
    if (f && times.length > 0 && missing.fresh > 0 && this.deletedNear(times)) uncertain.push({ kind: "emptied", name: "deletedBlocks", fresh: `${missing.fresh}` });
    return { change: classOf(items, uncertain), items, uncertain, bulkOnly: times.length > 0 && times.every(this.inBulk), oldLinesMissing: missing.old };
  }

  private page(o: Entity, f: Entity | undefined, at: number, items: ChangeItem[], uncertain: ChangeItem[]) {
    const p = (o.block.props ?? {}) as Record<string, unknown>, q = (f?.block.props ?? {}) as Record<string, unknown>;
    const base = { id: o.id, at: iso(at) };
    if (f && o.kind !== "database" && o.key !== strict(f.title)) {
      // Abgeschnittener Dateiname oder abgelöstes Emoji sind Folgen des alten Imports, keine Umbenennung.
      const cut = o.loose === f.loose || (o.loose.length >= 16 && f.loose.startsWith(o.loose));
      if (!cut) (this.inBulk(at) ? uncertain : items).push({ ...base, kind: "title", old: o.title, fresh: f.title });
    }
    const show = (v: unknown) => (typeof v === "string" ? v : canonicalStringify(v));
    for (const [k, v] of Object.entries(p)) {
      if (v === undefined || ["databaseID", "viewIDs", "isTemplate"].includes(k)) continue;
      if (q[k] !== undefined && canonicalStringify(q[k]) === canonicalStringify(v)) continue;
      const kind = k === "icon" ? "icon" : k === "cover" ? "cover" : "pageSetting";
      const item: ChangeItem = { ...base, kind, name: k, old: show(v) };
      if (q[k] !== undefined) item.fresh = show(q[k]);
      // Ein Icon aus dem Titel („🍎 Obst“) kam mit dem alten Import; ein anderes in der neuen Fassung kann aus Notion sein.
      (kind === "icon" && (!f || q[k] !== undefined) ? uncertain : items).push(item);
    }
    const above = o.parent === undefined ? undefined : this.old.entities.get(o.parent);
    if (above && !this.inWindow(above.block)) items.push({ ...base, kind: "moved", old: this.old.path(o.id), ...(f ? { fresh: this.fresh.path(f.id) } : {}) });
    else if (above && f) {
      // Unter einer zugeordneten Seite, in Notion aber woanders: hier oder dort verschoben. Ganz oben sagt nichts (der
      // alte Import hat den Baum abgeflacht).
      const to = this.matcher().result.get(above.id)?.id;
      if (to !== undefined && f.parent !== to) uncertain.push({ ...base, kind: "moved", old: this.old.path(o.id), fresh: this.fresh.path(f.id) });
    }
  }

  private values(o: Entity, f: Entity | undefined, head: ReturnType<Matcher["head"]> | undefined, own: number | undefined, lineAt: Map<Line, number>, items: ChangeItem[], uncertain: ChangeItem[]) {
    if (head && f) for (const [name, l] of head.from) {
      const at = lineAt.get(l), c = head.cells.get(name);
      if (at === undefined || !c) continue;
      const x = f.cells.get(name), prop = this.fresh.propertyNamed(f.databaseID, name);
      if (COMPUTED.has(prop?.type ?? "")) continue;
      if (!sameCell(c, x, prop, this.fresh)) (this.inBulk(at) ? uncertain : items).push({ kind: "value", id: l.id, name: c.name, old: c.text, ...(x ? { fresh: x.text } : {}), at: iso(at) });
    }
    if (own === undefined || (o.kind !== "row" && o.kind !== "template")) return;
    for (const [name, c] of o.cells) {
      const x = f?.cells.get(name), prop = this.fresh.propertyNamed(f?.databaseID, name);
      if (f && (COMPUTED.has(prop?.type ?? "") || sameCell(c, x, prop, this.fresh))) continue;
      const item: ChangeItem = { kind: "value", id: o.id, name: c.name, old: c.text, ...(x ? { fresh: x.text } : {}), at: iso(own) };
      // Ohne Gegenstück lässt sich nicht sagen, welcher Wert sich geändert hat; in Sammeländerungen auch nicht.
      (f && !this.inBulk(own) ? items : uncertain).push(item);
    }
    if (!f) return;
    const db = this.old.databases.get(o.databaseID ?? "");
    for (const [name, x] of f.cells) {
      if (o.cells.has(name)) continue;
      const p = db?.properties.find((y) => loose(y.name) === name);
      // Spalten, die der alte Import nie hatte, und Relationen, die er verlor, sind keine Änderung.
      if (!p || p.type === "relation") continue;
      uncertain.push({ kind: "value", id: o.id, name: x.name, old: "", fresh: x.text, at: iso(own) });
    }
  }

  private text(lines: Line[], f: Entity | undefined, lineAt: Map<Line, number>, items: ChangeItem[], uncertain: ChangeItem[]): { old: number; fresh: number } {
    const touched = lines.filter((l) => lineAt.has(l));
    if (!f) {
      for (const l of touched) {
        if (l.key === "") continue;
        const made = !this.inWindow(l.block);
        (made ? items : uncertain).push({ kind: made ? "added" : l.checked !== undefined ? "todo" : "edited", id: l.id, type: l.type, old: shown(l), at: iso(lineAt.get(l)!) });
      }
      return { old: 0, fresh: 0 };
    }
    const pool = new Map<string, Line[]>();
    for (const l of f.lines) { const at = pool.get(l.key); if (at) at.push(l); else pool.set(l.key, [l]); }
    const left = new Set(f.lines);
    const take = (l: Line, sameState: boolean): Line | undefined => {
      const at = pool.get(l.key);
      if (!at) return undefined;
      const i = at.findIndex((x) => !sameState || x.checked === l.checked);
      if (i < 0) return undefined;
      const x = at.splice(i, 1)[0]!;
      left.delete(x);
      return x;
    };
    // Unberührtes zuerst: eine in Based verdoppelte Zeile darf nicht als „gibt es schon“ durchgehen.
    let whole: string | undefined;
    const within = (key: string) => key.length >= 12 && (whole ??= f.lines.map((l) => l.key).join(" ")).includes(key);
    let oldMissing = 0;
    const calm = lines.filter((l) => !lineAt.has(l) && l.key !== "");
    for (const l of calm.filter((x) => !take(x, true))) if (!take(l, false) && !within(l.key)) oldMissing += 1;

    const open: Line[] = [];
    for (const l of touched) {
      const x = take(l, true);
      if (!x) open.push(l);
      else this.format(l, x, lineAt.get(l)!, items);
    }
    const near = this.nearest(open, left);
    for (const l of open) {
      const at = lineAt.get(l)!, made = !this.inWindow(l.block);
      const base = { id: l.id, type: l.type, at: iso(at) };
      if (l.key === "") {
        // Leere neue Absätze tragen nichts; ein geleerter Block war vorher Text.
        if (!made) uncertain.push({ ...base, kind: "emptied" });
        continue;
      }
      const other = l.checked === undefined ? undefined : take(l, false);
      if (other) {
        if (other.checked !== undefined) (this.inBulk(at) && !made ? uncertain : items).push({ ...base, kind: "todo", old: shown(l), fresh: shown(other) });
        else items.push({ ...base, kind: "format", name: "type", old: shown(l), fresh: other.text });
        continue;
      }
      // Ein Bild kam im alten Import nur als Dateiname; der Export nennt es oft anders.
      if (!made && within(l.key)) continue;
      const like = near.get(l);
      const item: ChangeItem = { ...base, kind: made ? "added" : "edited", old: shown(l), ...(like ? { fresh: shown(like) } : {}) };
      (made || !this.inBulk(at) ? items : uncertain).push(item);
    }
    return { old: oldMissing, fresh: [...left].filter((l) => l.key !== "").length };
  }

  /** Auszeichnung, die nur die alte Fassung hat. Umgekehrt (die neue kann mehr) ist es ein Verlust des alten Imports. */
  private format(l: Line, x: Line, at: number, items: ChangeItem[]) {
    const a = formats(l.block), b = formats(x.block);
    const extra = [...a].filter((k) => !b.has(k));
    if (DISTINCT.has(l.type) && l.type !== x.type) extra.unshift("type " + l.type);
    if (extra.length > 0) items.push({ kind: "format", id: l.id, type: l.type, name: extra.join(", "), old: shown(l), at: iso(at) });
  }

  private nearest(open: Line[], left: Set<Line>): Map<Line, Line> {
    const out = new Map<Line, Line>();
    if (open.length === 0 || open.length * left.size > NEAR_BUDGET) return out;
    const words = (s: string) => new Set(s.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []);
    const targets = [...left].filter((x) => x.key !== "").map((x) => ({ x, w: words(x.text) }));
    for (const l of open) {
      const w = words(l.text);
      let best: Line | undefined, score = 0.4;
      for (const t of targets) {
        let n = 0;
        for (const k of w) if (t.w.has(k)) n += 1;
        const s = (2 * n) / (w.size + t.w.size || 1);
        if (s > score) { score = s; best = t.x; }
      }
      if (best) out.set(l, best);
    }
    return out;
  }

  private database(o: Entity, f: Entity | undefined, times: number[], items: ChangeItem[], uncertain: ChangeItem[]) {
    const db = this.old.databases.get(o.databaseID ?? "");
    if (!db) return;
    const now = this.fresh.databases.get(f?.databaseID ?? "");
    const at = this.touched(db);
    if (at !== undefined) times.push(at);
    if (f && at !== undefined && o.loose !== f.loose) uncertain.push({ kind: "databaseTitle", id: db.id, old: o.title, fresh: f.title, at: iso(at) });
    const late = new Map(this.props(db.id));
    for (const p of db.properties) {
      const changed = late.get(p.id) ?? at;
      if (changed === undefined || p.type === "title") continue;
      const x = now?.properties.find((y) => loose(y.name) === loose(p.name));
      if (!x) (now ? items : uncertain).push({ kind: "column", id: p.id, name: p.name, type: p.type, at: iso(changed) });
      else {
        // Optionen, die in Based dazukamen (vom Import bekannte stehen auch in der neuen Spalte).
        const has = new Set(x.options?.map((y) => loose(y.name)));
        const extra = x.options ? (p.options ?? []).filter((y) => !has.has(loose(y.name))) : [];
        if (extra.length > 0) uncertain.push({ kind: "column", id: p.id, name: p.name, type: p.type, old: extra.map((y) => y.name).join(", "), at: iso(changed) });
      }
    }
    for (const v of this.viewsOf(db.id)) {
      const t = this.touched(v);
      if (t === undefined) continue;
      times.push(t);
      const made = !this.inWindow(v);
      // Der alte Import legte je Datenbank eine Tabelle an; an ihr geänderte Spaltenbreiten oder Filter stehen nur hier.
      items.push({ kind: "view", id: v.id, name: v.name, type: v.type, old: made ? "added" : "changed", at: iso(t) });
    }
  }

  private viewIndex: Map<string, DatabaseView[]> | undefined;
  private viewsOf(databaseID: string): DatabaseView[] {
    if (!this.viewIndex) {
      this.viewIndex = new Map();
      for (const v of this.old.views) { const l = this.viewIndex.get(v.databaseID); if (l) l.push(v); else this.viewIndex.set(v.databaseID, [v]); }
    }
    return this.viewIndex.get(databaseID) ?? [];
  }

  private propIndex: Map<string, [string, number][]> | undefined;
  /** Spalten mit eigenem Record, die nach dem Import geschrieben wurden. */
  private props(databaseID: string): [string, number][] {
    if (!this.propIndex) {
      this.propIndex = new Map();
      if (this.stampsReliable) for (const p of this.old.properties) {
        if (p.stamp.millis <= this.window.end) continue;
        const l = this.propIndex.get(p.databaseID), x: [string, number] = [p.schema.id, p.stamp.millis];
        if (l) l.push(x); else this.propIndex.set(p.databaseID, [x]);
      }
    }
    return this.propIndex.get(databaseID) ?? [];
  }
}

const DISTINCT = new Set(["heading1", "heading2", "heading3", "heading4", "todo", "toggle", "callout", "code"]);
const shown = (l: Line) => (l.checked === undefined ? l.text : `[${l.checked ? "x" : " "}] ${l.text}`);

function formats(b: Block): Set<string> {
  const out = new Set<string>();
  if (b.props?.color !== undefined && b.props.color !== "default") out.add("color " + b.props.color);
  if (typeof b.text !== "string") for (const r of b.text ?? []) {
    const m = r.m;
    if (!m || !r.t?.trim()) continue;
    for (const k of ["b", "i", "u", "s", "c"] as const) if (m[k]) out.add({ b: "bold", i: "italic", u: "underline", s: "strikethrough", c: "code" }[k]);
    if (m.color !== undefined && m.color !== "default") out.add("color " + m.color);
    if (m.link !== undefined && /^https?:/i.test(m.link) && !/notion\.(?:so|site)/i.test(m.link)) out.add("link " + m.link);
  }
  return out;
}

const HANGING = new Set(["comment", "favorite", "home", "reference"]);
const STRUCTURE = new Set(["column", "view", "databaseTitle"]);
export function classOf(items: readonly ChangeItem[], uncertain: readonly ChangeItem[]): ChangeClass {
  const real = items.filter((i) => !HANGING.has(i.kind));
  if (real.length === 0) return uncertain.length > 0 ? "unclear" : items.length > 0 ? "attached" : "unchanged";
  if (real.every((i) => i.kind === "todo")) return "todo";
  if (real.every((i) => i.kind === "value")) return "values";
  if (real.every((i) => STRUCTURE.has(i.kind))) return "structure";
  return "text";
}
