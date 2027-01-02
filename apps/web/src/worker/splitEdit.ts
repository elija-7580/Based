// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Eine Bearbeitung eines Blocks Feld für Feld an den gespeicherten Stand legen: Text, jede Spalte, jede Eigenschaft und
// jede Tabellenzelle für sich. Was niemandem widerspricht, gilt. Beim Rest bleibt der gespeicherte Stand, und er steht in
// `rest`, damit er auf eine eigene Seite kann (recoveredPage.ts).
import { mergeBlockEdit, sameJSON, singleRelations, type Block, type RichText, type WireRecord, type WorkspaceStore } from "@based/core";
import { sameText, withEdit } from "./apart.js";

type Fields = Record<string, unknown>;
/** Verwaltung, die niemand eingibt. */
export const MANAGED: ReadonlySet<string> = new Set(["stamp", "updatedAt", "updatedBy", "origin", "author"]);

export interface Split {
  /** Der gespeicherte Stand mit allem, was niemandem widerspricht. */
  saved: Block;
  /** Der gespeicherte Stand, nur mit den widersprüchlichen Feldern aus der Bearbeitung. */
  rest: Block;
  /** Ausgangsstand für die nächste Eingabe desselben Fensters: Gespeichertes wie eingegeben, Widersprüchliches wie vorher. */
  base: Block;
  /** Der Text selbst widerspricht sich. */
  text: boolean;
}

const fieldsOf = (v: unknown): Fields => (v ?? {}) as Fields;
const keysOf = (...all: Fields[]) => new Set(all.flatMap((f) => Object.keys(f)));
/** `fields` mit `key` = `value`; `undefined` nimmt das Feld heraus. */
const having = (fields: Fields, key: string, value: unknown): Fields => {
  const { [key]: _, ...others } = fields;
  return value === undefined ? others : { ...others, [key]: value };
};

interface Three { before: Fields; ours: Fields; now: Fields }
interface Parts { saved: Fields; rest: Fields; base: Fields }

/** Ein Feld nach dem anderen; `merge` gibt das gemeinsame Ergebnis oder `undefined` bei einem Widerspruch. */
function each({ before, ours, now }: Three, keys: Iterable<string>, merge: (key: string) => { value: unknown } | undefined): Parts {
  let out: Parts = { saved: now, rest: now, base: ours };
  for (const key of keys) {
    if (sameJSON(ours[key], before[key])) continue;
    const both = merge(key);
    out = both ? { ...out, saved: having(out.saved, key, both.value) }
      : { ...out, rest: having(out.rest, key, ours[key]), base: having(out.base, key, before[key]) };
  }
  return out;
}

/** Zellen derselben Zeile einzeln. Kam inzwischen eine Spalte dazu oder fiel eine weg, zählt die Zeile als Ganzes. */
function eachCell(before: RichText[], ours: RichText[], now: RichText[]): { saved: RichText[]; rest: RichText[]; base: RichText[] } | undefined {
  if (before.length !== ours.length || before.length !== now.length) return undefined;
  const mine = ours.map((cell, i) => !sameJSON(cell, before[i])), clash = ours.map((cell, i) => mine[i]! && !sameJSON(now[i], before[i]) && !sameJSON(now[i], cell));
  return {
    saved: now.map((cell, i) => (mine[i] && !clash[i] ? ours[i]! : cell)),
    rest: now.map((cell, i) => (clash[i] ? ours[i]! : cell)),
    base: ours.map((cell, i) => (clash[i] ? before[i]! : cell)),
  };
}

export function splitEdit(store: WorkspaceStore, before: Block | undefined, ours: Block, now: Block): Split {
  const single = singleRelations(store, ours.id), was = fieldsOf(before), mine = fieldsOf(ours), there = fieldsOf(now);
  /** Dieselben Regeln wie beim Speichern, nur für dieses eine Feld. */
  const merged = (key: string, { before: b, ours: o, now: n }: Three, inside?: "values" | "props"): { value: unknown } | undefined => {
    const one = (f: Fields) => ({ kind: "block", data: inside ? { [inside]: having({}, key, f[key]) } : having({}, key, f[key]) }) as unknown as WireRecord;
    const both = mergeBlockEdit(one(b), one(o), one(n), single);
    return both && { value: (inside ? fieldsOf(fieldsOf(both.data)[inside]) : fieldsOf(both.data))[key] };
  };
  const top: Three = { before: was, ours: mine, now: there };
  let text = false;
  const outer = each(top, [...keysOf(was, mine)].filter((k) => !MANAGED.has(k) && !["values", "props", "parent", "sk"].includes(k)), (key) => {
    // Steht das Getippte schon darin, war es angekommen, und danach ging es weiter.
    const arrived = key === "text" && before && sameText(withEdit({ before: before.text, after: ours.text }, now.text), now.text);
    // Ohne Ausgangsstand lässt sich nicht sagen, was dazukam: Zwei Texte stünden hintereinander.
    const both = arrived ? { value: now.text } : key === "text" && !before && !sameText(now.text, undefined) ? undefined : merged(key, top);
    if (key === "text" && !both) text = true;
    return both;
  });
  let { saved, rest, base } = outer;
  const inner = (name: "values" | "props", parts: Parts) => {
    const put = (f: Fields, part: Fields) => having(f, name, Object.keys(part).length ? part : undefined);
    saved = put(saved, parts.saved);
    rest = put(rest, parts.rest);
    base = put(base, parts.base);
  };
  const values: Three = { before: fieldsOf(was.values), ours: fieldsOf(mine.values), now: fieldsOf(there.values) };
  inner("values", each(values, keysOf(values.before, values.ours), (key) => merged(key, values, "values")));
  const props: Three = { before: fieldsOf(was.props), ours: fieldsOf(mine.props), now: fieldsOf(there.props) };
  const cells = eachCell(before?.props?.cells ?? [], ours.props?.cells ?? [], now.props?.cells ?? []);
  const others = each(props, [...keysOf(props.before, props.ours)].filter((k) => k !== "cells" || !cells), (key) => merged(key, props, "props"));
  inner("props", cells && ours.props?.cells ? { saved: { ...others.saved, cells: cells.saved }, rest: { ...others.rest, cells: cells.rest }, base: { ...others.base, cells: cells.base } } : others);
  // Der Platz gilt als Ganzes: Mit dem Elternblock des einen und der Reihenfolge des anderen läge der Block irgendwo.
  const moved = (f: Fields) => before !== undefined && (f.parent !== was.parent || f.sk !== was.sk);
  if (moved(mine) && !moved(there)) saved = { ...saved, parent: mine.parent, sk: mine.sk };
  else if (moved(mine)) base = { ...base, parent: was.parent, sk: was.sk };
  const later = ours.updatedAt > now.updatedAt;
  return { saved: { ...saved, ...(later ? { updatedAt: ours.updatedAt, ...(ours.updatedBy ? { updatedBy: ours.updatedBy } : {}) } : {}) } as unknown as Block, rest: rest as unknown as Block, base: base as unknown as Block, text };
}
