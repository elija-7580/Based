// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Eigenschaften einer Zeile, die das System zeichnet (iPhone-App, SwiftUI): dieselben Felder, Werte und Regeln wie in
// RowProperties.tsx und cells/CellEditor.tsx, als Beschreibung ohne Aussehen. Die Shell schickt sie an die Hülle
// (`renderSystemFields`, apps/web/src/mobile/NativeFields.tsx). Dateien wählt weiter der Editor aus dem Web.
import { useContext, useEffect, useRef, useState, type ReactNode } from "react";
import {
  addOption, formatNumber, personLabel, pv, rowsOf, setRelation, setValue, subtasksProperty, titleOf, valueCase, type Block, type Database, type PropertySchema, type QueryEngine, type WorkspaceStore,
} from "@based/core";
import type { CircleState } from "@based/ui";
import { CellEditor } from "../cells/CellEditor.js";
import { isEditable } from "../cells/editable.js";
import { isAppProperty } from "../logic/appRows.js";
import { ShellSlots, useDB, type Assignable, type RelationSource } from "../context.js";
import { editText, fromInputValue, hrefOf, parseTextInput, personSuggestions, storedDate, storedIDs, storedText, toInputValue, withDate } from "../logic/values.js";
import { circleOfOption } from "../ui.js";
import { fieldText, type SystemChoice } from "./SystemList.js";

/** `start` und `end` wie „2026-12-25“, mit `time` wie „2026-12-25T10:00“. */
export interface SystemDate { start: string; end?: string; time?: true }
export interface SystemFound { choices: SystemChoice[]; /** Lässt sich so neu anlegen („Create …“, „Add …“); zurück kommt es über `add`. */ add?: string; hint?: string }
export interface SystemField {
  id: string; label: string; type: string;
  /** Wert, wie er dasteht; leer, wenn nichts drinsteht. */
  text: string;
  /**
   * Womit er sich ändern lässt; fehlt es, ist er nur zu lesen. `line`/`text`: tippen, eine Zeile oder mehrere. `pick`: aus
   * `choices`, noch einmal gewählt hebt es auf. `find`: suchen und an- oder abwählen. `web`: im Fenster aus dem Browser.
   */
  edit?: "line" | "text" | "check" | "pick" | "find" | "date" | "web";
  /** Text, mit dem das Tippen beginnt. */
  source?: string;
  /** Währung oder „%“ einer Zahl, neben dem Feld beim Tippen. */
  unit?: string;
  on?: boolean; choices?: SystemChoice[]; many?: true; date?: SystemDate;
  /** Gewählte Optionen mit ihrer Farbe; bei einem Status steht stattdessen der Kreis davor. */
  pills?: { label: string; color: string }[]; state?: CircleState;
  /** Adresse, die ein Tipp öffnen kann (Link, Mail, Telefon). */
  link?: string;
  /** Verknüpfte Seiten, jede für sich zu öffnen. */
  pages?: { id: string; label: string }[];
  /** Die Unteraufgaben des Trackers: Sie stehen am Telefon als eigene Liste unter dem Text. Ein anderes Feld kann genauso heißen. */
  listed?: true;
}
export interface SystemFieldsProps {
  rowID: string; fields: SystemField[];
  /** `false`: So lässt es sich nicht speichern (keine Zahl); der alte Wert steht noch. */
  onText: (id: string, text: string) => boolean;
  onCheck: (id: string, on: boolean) => void;
  /** Auswahl oder verknüpfte Seite an- und abwählen. */
  onPick: (id: string, choice: string) => void;
  onAdd: (id: string, name: string) => void;
  onDate: (id: string, date: SystemDate | undefined) => void;
  onFind: (id: string, query: string) => Promise<SystemFound>;
  onWeb: (id: string) => void;
  onOpen: (pageID: string) => void;
}

const LIMIT = 50;
/** Bis dahin steht eine Auswahl gleich im Menü, darüber sucht man in ihr. */
const MENU = 20;
const TEXTS = new Set(["number", "url", "email", "phone", "place"]);

const chosen = (row: Block, p: PropertySchema): string[] => {
  if (p.type === "multiSelect" || p.type === "person" || p.type === "relation") return storedIDs(row, p, p.type);
  const c = valueCase(row.values?.[p.id]);
  return c && (c[0] === "select" || c[0] === "status") ? [c[1] as string] : [];
};

export function describeField(store: WorkspaceStore, engine: QueryEngine, db: Database, row: Block, p: PropertySchema, locked: boolean): SystemField {
  const raw = editText(row, p);
  const base: SystemField = { id: p.id, label: p.name, type: p.type, text: p.type === "checkbox" ? "" : fieldText(engine, db, row, p) };
  if (p.type === "select" || p.type === "multiSelect" || p.type === "status") {
    const picked = chosen(row, p).flatMap((id) => p.options?.find((o) => o.id === id) ?? []);
    if (p.type === "status") { if (picked[0]) base.state = circleOfOption(p, picked[0]); } else if (picked.length) base.pills = picked.map((o) => ({ label: o.name, color: o.color }));
  }
  if (p.type === "relation") {
    const pages = chosen(row, p).filter((id) => store.blocks.has(id)).map((id) => ({ id, label: titleOf(store, id) }));
    if (pages.length) base.pages = pages;
    if (subtasksProperty(db)?.id === p.id) base.listed = true;
  }
  if (raw && (p.type === "url" || p.type === "email" || p.type === "phone")) base.link = p.type === "url" ? hrefOf(raw) : p.type === "email" ? "mailto:" + raw : "tel:" + raw.replace(/[^\d+*#]/g, "");
  if (p.type === "checkbox") {
    const c = valueCase(row.values?.[p.id]);
    return { ...base, on: c?.[0] === "checkbox" && c[1] === true, ...(locked ? {} : { edit: "check" as const }) };
  }
  if (p.type === "date") {
    const d = storedDate(row, p);
    return { ...base, ...(d ? { date: { start: toInputValue(d.start, d.includeTime), ...(d.end === undefined ? {} : { end: toInputValue(d.end, d.includeTime) }), ...(d.includeTime ? { time: true as const } : {}) } } : {}), ...(locked ? {} : { edit: "date" as const }) };
  }
  if (locked || !isEditable(p.type)) return base;
  if (p.type === "text") return { ...base, edit: "text", source: raw };
  const unit = p.type === "number" ? formatNumber(0, p.numberFormat).replace(/[\d.,\s]/g, "") : "";
  if (TEXTS.has(p.type)) return { ...base, edit: "line", source: raw, ...(unit ? { unit } : {}) };
  if (p.type === "relation" || p.type === "person" || p.type === "multiSelect") return { ...base, edit: "find", many: true };
  if (p.type === "select" || p.type === "status") {
    const options = p.options ?? [], current = chosen(row, p)[0];
    return options.length && options.length <= MENU ? { ...base, edit: "pick", choices: options.map((o) => ({ id: o.id, label: o.name, on: o.id === current })) } : { ...base, edit: "find" };
  }
  return { ...base, edit: "web" };
}

/** Schreibt eine Auswahl: noch einmal gewählt hebt sie auf. */
export function pickField(store: WorkspaceStore, row: Block, p: PropertySchema, id: string) {
  const now = chosen(row, p), on = now.includes(id);
  if (p.type === "relation") return setRelation(store, row.id, p.id, on ? now.filter((x) => x !== id) : [...now, id]);
  if (p.type === "select" || p.type === "status") return setValue(store, row.id, p.id, on ? null : pv(p.type, id));
  const next = on ? now.filter((x) => x !== id) : [...now, id];
  setValue(store, row.id, p.id, next.length ? pv(p.type, next) : null);
}

/** Schreibt ein Datum. Was der Record sonst dazu weiß, bleibt; ein Ende vor dem Anfang gibt es nicht. */
export function dateField(store: WorkspaceStore, row: Block, p: PropertySchema, date: SystemDate | undefined) {
  if (!date) return setValue(store, row.id, p.id, null);
  const start = fromInputValue(date.start), end = date.end === undefined ? undefined : fromInputValue(date.end);
  if (start === undefined || (date.end !== undefined && end === undefined)) return;
  setValue(store, row.id, p.id, pv("date", withDate(storedDate(row, p), { start, end: end === undefined ? undefined : Math.max(start, end), includeTime: date.time === true })));
}

/** Was eine Suche in einem Feld zeigt: zuerst das Gewählte, dann die Treffer. */
export async function findInField(store: WorkspaceStore, db: Database, row: Block, p: PropertySchema, query: string,
  from: { people?: (() => Promise<string[]>) | undefined; assignees?: (() => readonly Assignable[]) | undefined; relations?: RelationSource | undefined }): Promise<SystemFound> {
  const now = chosen(row, p), text = query.trim(), q = text.toLocaleLowerCase();
  const fits = (label: string) => !q || label.toLocaleLowerCase().includes(q);
  if (p.type === "relation") {
    const target = p.relation ? store.databases.get(p.relation.databaseID) : undefined;
    if (!target) return { choices: [], hint: "Choose a database for this relation in the property settings." };
    // Der Store der Seite führt von der Ziel-Datenbank nur die verknüpften Zeilen (BSD-666).
    const ids = from.relations ? await from.relations.candidates(target.id, query, LIMIT, now)
      : rowsOf(store, target.id).filter((r) => !r.props?.isTemplate && !now.includes(r.id) && fits(titleOf(store, r.id))).slice(0, LIMIT).map((r) => r.id);
    const linked = now.map((id) => ({ id, label: titleOf(store, id), on: true })).filter((c) => fits(c.label));
    return { choices: [...linked, ...ids.filter((id) => store.blocks.has(id) && !now.includes(id)).map((id) => ({ id, label: titleOf(store, id), on: false }))] };
  }
  if (p.type === "person") {
    const known = await from.people?.().catch(() => []) ?? [];
    const agents = (from.assignees?.() ?? []).filter((a) => !now.includes(a.value));
    const others = [...(now.includes("me") ? [] : [{ id: "me", label: "Me" }]), ...agents.map((a) => ({ id: a.value, label: a.name })), ...personSuggestions(rowsOf(store, db.id), db.properties, known, text, now, LIMIT).map((n) => ({ id: n, label: n }))];
    const choices = [...now.map((id) => ({ id, label: personLabel(id), on: true })), ...others.map((o) => ({ ...o, on: false }))].filter((c) => fits(c.label));
    return { choices, ...(text && !choices.some((c) => c.label.toLocaleLowerCase() === q) ? { add: text } : {}) };
  }
  const options = p.options ?? [];
  return { choices: options.filter((o) => fits(o.name)).map((o) => ({ id: o.id, label: o.name, on: now.includes(o.id) })), ...(text && !options.some((o) => o.name.toLocaleLowerCase() === q) ? { add: text } : {}) };
}

export function SystemFields({ rowID }: { rowID: string }): ReactNode {
  const { store, db, engine, locked, onOpenPage } = useDB();
  const { renderSystemFields, people, assignees, relations } = useContext(ShellSlots);
  const [web, setWeb] = useState<string>();
  const anchor = useRef<HTMLSpanElement>(null);
  useEffect(() => setWeb(undefined), [rowID]);
  const row = store.blocks.get(rowID);
  if (!row || !renderSystemFields) return null;
  const props = db.properties.filter((p) => p.type !== "title" && p.type !== "button" && p.type !== "verification");
  // Frisch aus dem Store: Zwischen Zeichnen und Tippen kann sich die Zeile geändert haben.
  const live = (id: string) => { const p = store.databases.get(db.id)?.properties.find((x) => x.id === id), r = store.blocks.get(rowID); return p && r ? { p, r } : undefined; };
  const change = (id: string, run: (r: Block, p: PropertySchema) => void) => { const at = locked || isAppProperty(store, db, id) ? undefined : live(id); if (at) run(at.r, at.p); };
  const editing = web === undefined ? undefined : props.find((p) => p.id === web);
  return <>
    {renderSystemFields({
      rowID, fields: props.map((p) => describeField(store, engine, db, row, p, locked || isAppProperty(store, db, p.id))),
      onText: (id, text) => {
        const at = locked || isAppProperty(store, db, id) ? undefined : live(id);
        if (!at) return false;
        if (text === editText(at.r, at.p)) return true;
        const value = parseTextInput(at.p.type, text, at.p.numberFormat, storedText(at.r, at.p));
        if (value === undefined) return false;
        setValue(store, rowID, id, value);
        return true;
      },
      onCheck: (id, on) => change(id, () => setValue(store, rowID, id, pv("checkbox", on))),
      onPick: (id, choice) => change(id, (r, p) => pickField(store, r, p, choice)),
      onAdd: (id, name) => change(id, (r, p) => {
        const made = p.type === "person" ? name.trim() : addOption(store, db.id, id, name);
        if (made && !chosen(r, p).includes(made)) pickField(store, r, p, made);
      }),
      onDate: (id, date) => change(id, (r, p) => dateField(store, r, p, date)),
      onFind: async (id, query) => { const at = live(id); return at ? findInField(store, db, at.r, at.p, query, { people, assignees, relations }) : { choices: [] }; },
      onWeb: setWeb,
      onOpen: (id) => onOpenPage?.(id),
    })}
    <span ref={anchor} />
    {editing && anchor.current && !locked ? <CellEditor row={row} prop={editing} anchor={anchor.current} onClose={() => setWeb(undefined)} /> : null}
  </>;
}
